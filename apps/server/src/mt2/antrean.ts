import { randomBytes } from 'node:crypto';
import { ApiError } from '../errors.js';
import { MT2_MAKS_PARALEL_AI, MT2_MAKS_PARALEL_LOKAL, MT2_MAKS_PARALEL_LUAR, type Mt2Antrean, Mt2MesinError, type Mt2Tugas } from './kontrak.js';

/**
 * Motion Transfer v2 background queue (owner team: gerak-qc-gabung). Two lanes for the whole server:
 * 'ai' = paid AI calls (max MT2_MAKS_PARALEL_AI = 2 at once, PC server rule), 'lokal' = FFmpeg / QC
 * on this PC (max 1). Every task gets an AbortSignal (Batalkan / server stop). Tasks live in memory:
 * a server restart forgets queued work; each module marks its own JSON items left 'antre'/'membuat'
 * as 'gagal' ("terhenti karena server mulai ulang") when it reads them and no task runs for them.
 */
export function createMt2Antrean(opts: { now?: () => number; onError?: (e: unknown) => void; simpan?: number } = {}): Mt2Antrean {
  const now = opts.now ?? Date.now;
  const simpan = opts.simpan ?? 300;
  type Item = { t: Mt2Tugas; jalan: (signal: AbortSignal) => Promise<void>; ac: AbortController; selesai: Promise<void> | null; harga: number };
  const items: Item[] = [];
  const tunggu = new Set<() => void>();
  let berhenti = false;

  const aktif = (i: Item) => i.t.state === 'antre' || i.t.state === 'jalan';
  const jalanDi = (jalur: Mt2Tugas['jalur']) => items.filter((i) => i.t.jalur === jalur && i.t.state === 'jalan').length;
  const batasJalur = (jalur: Mt2Tugas['jalur']) => (jalur === 'ai' ? MT2_MAKS_PARALEL_AI : jalur === 'luar' ? MT2_MAKS_PARALEL_LUAR : MT2_MAKS_PARALEL_LOKAL);

  const rapikan = () => {
    const selesai = items.filter((i) => !aktif(i));
    for (let n = selesai.length - simpan; n > 0; n--) {
      const idx = items.indexOf(selesai.shift()!);
      if (idx >= 0) items.splice(idx, 1);
    }
    if (!items.some(aktif)) for (const f of [...tunggu]) f();
  };

  const pompa = () => {
    if (berhenti) return;
    for (const jalur of ['ai', 'luar', 'lokal'] as const) {
      while (jalanDi(jalur) < batasJalur(jalur)) {
        const i = items.find((x) => x.t.jalur === jalur && x.t.state === 'antre');
        if (!i) break;
        i.t.state = 'jalan';
        i.t.mulai_at = now();
        i.selesai = (async () => {
          try {
            await i.jalan(i.ac.signal);
            if (i.ac.signal.aborted) {
              i.t.state = 'batal';
              i.t.alasan = 'Dibatalkan';
            } else i.t.state = 'siap';
          } catch (e) {
            if (i.ac.signal.aborted) {
              i.t.state = 'batal';
              i.t.alasan = 'Dibatalkan';
            } else {
              i.t.state = 'gagal';
              const known = e instanceof Mt2MesinError || e instanceof ApiError;
              i.t.alasan = known ? (e as Error).message.slice(0, 300) : 'Gagal (kesalahan di server, lihat log)';
              if (!known) opts.onError?.(e);
            }
          } finally {
            i.t.selesai_at = now();
            rapikan();
            pompa();
          }
        })();
      }
    }
  };

  const cocok = (t: Mt2Tugas, f: { project_id?: string; brand_id?: string; jenis?: Mt2Tugas['jenis'] }) =>
    (f.project_id === undefined || t.project_id === f.project_id) && (f.brand_id === undefined || t.brand_id === f.brand_id) && (f.jenis === undefined || t.jenis === f.jenis);

  const batalItem = (i: Item): boolean => {
    if (!aktif(i)) return false;
    if (i.t.state === 'antre') {
      i.t.state = 'batal';
      i.t.alasan = 'Dibatalkan';
      i.t.selesai_at = now();
    }
    i.ac.abort();
    return true;
  };

  return {
    tambah(x) {
      if (berhenti) throw new ApiError(503, 'BUSY', 'Server sedang berhenti');
      const t: Mt2Tugas = {
        tugas_id: `t-${now().toString(36)}-${randomBytes(3).toString('hex')}`,
        jenis: x.jenis,
        jalur: x.jalur,
        project_id: x.project_id,
        brand_id: x.brand_id,
        label: x.label,
        sasaran: x.sasaran,
        state: 'antre',
        alasan: null,
        dibuat_at: now(),
        mulai_at: null,
        selesai_at: null,
      };
      items.push({ t, jalan: x.jalan, ac: new AbortController(), selesai: null, harga: x.harga ?? 0 });
      queueMicrotask(pompa);
      return t;
    },
    daftar(filter = {}) {
      return items.filter((i) => cocok(i.t, filter)).map((i) => ({ ...i.t }));
    },
    biayaAktif() {
      let total = 0;
      for (const i of items) if (aktif(i)) total += i.harga;
      return total;
    },
    sedangDibuat(sasaran) {
      return items.some((i) => aktif(i) && i.t.sasaran === sasaran);
    },
    batal(tugasId) {
      const i = items.find((x) => x.t.tugas_id === tugasId);
      const ok = i ? batalItem(i) : false;
      rapikan();
      return ok;
    },
    batalSemua(filter) {
      let n = 0;
      for (const i of items) if (cocok(i.t, filter) && (filter.sasaranAwalan === undefined || i.t.sasaran.startsWith(filter.sasaranAwalan)) && batalItem(i)) n++;
      rapikan();
      return n;
    },
    diam() {
      if (!items.some(aktif)) return Promise.resolve();
      return new Promise<void>((r) => {
        const f = () => {
          tunggu.delete(f);
          r();
        };
        tunggu.add(f);
      });
    },
    async stopAll() {
      berhenti = true;
      for (const i of items) batalItem(i);
      await Promise.all(items.map((i) => i.selesai).filter(Boolean));
    },
  };
}
