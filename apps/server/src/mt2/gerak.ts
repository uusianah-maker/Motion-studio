import { promises as fsp } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { Route } from '../app.js';
import { type Workspace, readTransferView } from '../core.js';
import { ApiError } from '../errors.js';
import { probeFile } from '../../../../packages/core/dist/storage/probe.js';
import {
  KUNCI_ADEGAN_RE,
  MT2_MAKS_VIDEO_BYTES,
  type Mt2Deps,
  type Mt2GambarAdegan,
  type Mt2ItemAdegan,
  type Mt2Potongan,
  type Mt2ProyekInti,
  type Mt2Tugas,
  Mt2MesinError,
  VARIASI_ID_RE,
  potonganUsang,
} from './kontrak.js';
import { antreQc } from './qc.js';
import {
  bacaAdegan,
  bacaInti,
  bacaKarakter,
  bacaPotongan,
  bacaPustakaLokasi,
  bacaQc,
  bacaUnggahanVideo,
  bacaVariasi,
  catatKeputusan,
  dirProyek,
  type Mt2QcFile,
  fileProyek,
  gambarAdeganPath,
  kirimBerkas,
  klipPath,
  kunciBiaya,
  kunciSatu,
  mimeGambar,
  sasaranItem,
  simpanBerkas,
  ubahJson,
} from './simpan.js';
import { susunProyekView } from './tampilan.js';

/**
 * Motion Transfer v2 step 6 — Penggerak Video (team gerak-qc-gabung; PRD §5, DESAIN-TEKNIS §4.8).
 * Approved scene picture + the scene's motion (TransferScene.prompt_gerak, length scaled to the
 * project's durasi_target) → mesin.gerakkan (Omni Flash 1.2) on the 'ai' lane (max 2 at once,
 * cancellable). Cost: konfirmasi 'gerak'. Clip → simpan.ts klipPath; a ready clip queues local QC
 * (qc.ts). Manual upload replaces a clip (sumber 'manual', logged). Writes ONLY potongan.json + klip/.
 */

// ------------------------------------------------------------------ small shared helpers (also used by qc.ts / gabung.ts)

/** JSON body that may be empty (= `{}`). */
export async function bodyJson(req: IncomingMessage, limit = 256 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Body terlalu besar');
    chunks.push(c as Buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', 'JSON tidak valid');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ApiError(400, 'BAD_REQUEST', 'Body harus objek JSON');
  if (Object.hasOwn(parsed, 'actor')) throw new ApiError(400, 'ACTOR_NOT_ALLOWED', 'Aktor ditentukan server, tidak boleh dikirim klien');
  return parsed as Record<string, unknown>;
}

/** The project's MT2 settings; 404 when the project is not a Motion Transfer v2 project. */
export async function wajibInti(ws: Workspace, projectId: string): Promise<Mt2ProyekInti> {
  const inti = await bacaInti(ws, projectId);
  if (!inti) throw new ApiError(404, 'NOT_FOUND', 'Proyek Motion Transfer tidak ada');
  return inti;
}

export function pilihanDariBody(body: Record<string, unknown>): { variasi_ids?: string[]; item?: Mt2ItemAdegan[] } {
  const out: { variasi_ids?: string[]; item?: Mt2ItemAdegan[] } = {};
  if (body.variasi_ids !== undefined) {
    if (!Array.isArray(body.variasi_ids) || body.variasi_ids.length > 50 || !body.variasi_ids.every((x) => typeof x === 'string' && VARIASI_ID_RE.test(x))) throw new ApiError(400, 'BAD_REQUEST', 'variasi_ids tidak valid');
    out.variasi_ids = [...new Set(body.variasi_ids as string[])];
  }
  if (body.item !== undefined) {
    if (!Array.isArray(body.item) || body.item.length > 600) throw new ApiError(400, 'BAD_REQUEST', 'item tidak valid');
    out.item = body.item.map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      if (typeof o.variasi_id !== 'string' || !VARIASI_ID_RE.test(o.variasi_id) || typeof o.kunci !== 'string' || !KUNCI_ADEGAN_RE.test(o.kunci)) throw new ApiError(400, 'BAD_REQUEST', 'item tidak valid');
      return { variasi_id: o.variasi_id, kunci: o.kunci };
    });
  }
  return out;
}

const angkaKunci = (k: string) => k.slice(1).split('-').map(Number);
/** v1/a2 before v1/a10 before v2/a1 (the order shown to the team and used as the approved scope). */
export function urutItem(a: Mt2ItemAdegan, b: Mt2ItemAdegan): number {
  const dv = Number(a.variasi_id.slice(1)) - Number(b.variasi_id.slice(1));
  if (dv) return dv;
  const x = angkaKunci(a.kunci);
  const y = angkaKunci(b.kunci);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

const potonganBaru = (variasi_id: string, adegan_id: string, kunci: string): Mt2Potongan => ({
  variasi_id,
  adegan_id,
  kunci,
  status: 'kosong',
  sumber: null,
  model: null,
  versi: 0,
  durasi: null,
  alasan: null,
  qc: null,
  keputusan: 'belum',
  diubah_at: null,
});

/** Change (or create) one clip entry in potongan.json. */
function ubahPotongan(ws: Workspace, projectId: string, adegan: { variasi_id: string; adegan_id: string; kunci: string }, ubah: (p: Mt2Potongan) => void): Promise<Mt2Potongan[]> {
  return ubahJson<Mt2Potongan[]>(fileProyek(ws, projectId, 'potongan'), [], (daftar) => {
    let p = daftar.find((x) => x.variasi_id === adegan.variasi_id && x.kunci === adegan.kunci);
    if (!p) {
      p = potonganBaru(adegan.variasi_id, adegan.adegan_id, adegan.kunci);
      daftar.push(p);
    }
    ubah(p);
  });
}

/**
 * A run that did not finish (cancelled / failed / server restarted) goes back to what it was: an older
 * clip that was already made and paid for (versi > 0, file still on disk) stays 'siap' with its QC and
 * decision, so the team can still keep it or replace it by hand. Only a first-time clip becomes
 * 'batal' / 'gagal'.
 */
function kembaliSemulaKlip(p: Mt2Potongan, hasil: 'batal' | 'gagal', alasan: string): void {
  if (p.versi > 0) {
    p.status = 'siap';
    p.alasan = hasil === 'batal' ? 'Buat ulang dibatalkan, potongan lama masih dipakai.' : `Buat ulang gagal, potongan lama masih dipakai. ${alasan}`.slice(0, 300);
  } else {
    p.status = hasil;
    p.alasan = alasan;
  }
}

/**
 * A redo that did not finish leaves the old clip in use, so the team's earlier decision on it comes back
 * (the 'ulang' written when they approved the cost would otherwise keep a good clip out of the join).
 */
async function pulihkanKeputusanUlang(ws: Workspace, projectId: string, item: { variasi_id: string; kunci: string }[]): Promise<void> {
  if (!item.length) return;
  await ubahJson<Mt2QcFile>(fileProyek(ws, projectId, 'qc'), {}, (f) => {
    for (const it of item) {
      const e = f[sasaranItem(it.variasi_id, it.kunci)];
      if (e && e.keputusan === 'ulang' && e.dulu) {
        e.keputusan = e.dulu;
        delete e.dulu;
      }
    }
  }).catch(() => undefined);
}

const aktifDi = (deps: Mt2Deps, projectId: string, jenis: 'gerak' | 'qc' | 'gabung', sasaran: string) => deps.antrean.daftar({ project_id: projectId, jenis }).some((t) => (t.state === 'antre' || t.state === 'jalan') && t.sasaran === sasaran);
export const sedangJalan = aktifDi;

// ------------------------------------------------------------------ restart cleanup

/**
 * Clips left 'antre' / 'membuat' after a restart (the queue is in memory) become 'gagal' with a plain
 * reason, so the team can see and redo them. Only when no task of this project runs for the item.
 */
export async function tandaiTerhentiProyek(ws: Workspace, deps: Mt2Deps, projectId: string): Promise<void> {
  const file = fileProyek(ws, projectId, 'potongan');
  const ada = await fsp.stat(file).then(() => true, () => false);
  if (!ada) return;
  const lama: { variasi_id: string; kunci: string }[] = [];
  await ubahJson<Mt2Potongan[]>(file, [], (daftar) => {
    for (const p of daftar) {
      if ((p.status === 'antre' || p.status === 'membuat') && !aktifDi(deps, projectId, 'gerak', sasaranItem(p.variasi_id, p.kunci))) {
        if (p.versi > 0) lama.push({ variasi_id: p.variasi_id, kunci: p.kunci });
        // Potongan lama tetap dipakai: jangan suruh buat ulang (itu berbiaya); hanya potongan pertama yang perlu dibuat ulang.
        kembaliSemulaKlip(p, 'gagal', p.versi > 0 ? 'Terhenti karena server mulai ulang.' : 'Terhenti karena server mulai ulang. Buat ulang potongan ini.');
      }
    }
  });
  await pulihkanKeputusanUlang(ws, projectId, lama);
}
/** Sweep every project once (server start). Never throws. */
export async function tandaiTerhentiSemua(ws: Workspace, deps: Mt2Deps): Promise<void> {
  try {
    const root = path.dirname(path.dirname(path.dirname(dirProyek(ws, 'x'))));
    for (const id of await fsp.readdir(root).catch(() => [] as string[])) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) continue;
      await tandaiTerhentiProyek(ws, deps, id).catch(() => undefined);
    }
  } catch (e) {
    deps.onError?.(e);
  }
}

// ------------------------------------------------------------------ what to make

interface ItemGerak extends Mt2ItemAdegan {
  adegan_id: string;
}

async function pilihItem(ws: Workspace, deps: Mt2Deps, projectId: string, pilihan: { variasi_ids?: string[]; item?: Mt2ItemAdegan[] }): Promise<ItemGerak[]> {
  const [variasi, adegan, potongan, qc] = await Promise.all([bacaVariasi(ws, projectId), bacaAdegan(ws, projectId), bacaPotongan(ws, projectId), bacaQc(ws, projectId)]);
  const aktif = new Set(variasi.filter((v) => v.aktif).map((v) => v.variasi_id));
  const siap = (a: Mt2GambarAdegan) => aktif.has(a.variasi_id) && a.keputusan === 'setuju' && a.gambar.status === 'siap';
  const nama = (it: Mt2ItemAdegan) => `${it.variasi_id.toUpperCase()} adegan ${Number(/\d+/.exec(it.kunci)?.[0] ?? 0)}`;
  const berjalan = (v: string, k: string) => sedangJalan(deps, projectId, 'gerak', sasaranItem(v, k));

  let hasil: Mt2GambarAdegan[];
  if (pilihan.item) {
    hasil = [];
    for (const it of pilihan.item) {
      const a = adegan.find((x) => x.variasi_id === it.variasi_id && x.kunci === it.kunci);
      if (!a || !aktif.has(a.variasi_id)) throw new ApiError(400, 'BAD_REQUEST', `${nama(it)} tidak ada di variasi yang aktif`);
      if (!siap(a)) throw new ApiError(409, 'PRECONDITION', `Gambar ${nama(it)} belum disetujui, jadi belum bisa digerakkan. Setujui dulu gambarnya di langkah 5.`);
      if (!hasil.includes(a)) hasil.push(a);
    }
  } else {
    hasil = adegan.filter((a) => siap(a) && (!pilihan.variasi_ids || pilihan.variasi_ids.includes(a.variasi_id)));
    hasil = hasil.filter((a) => {
      const p = potongan.find((x) => x.variasi_id === a.variasi_id && x.kunci === a.kunci);
      if (!p || p.status !== 'siap') return true;
      if (potonganUsang(p, a)) return true; // the scene picture was redone after this clip was made
      const q = qc[sasaranItem(a.variasi_id, a.kunci)];
      return q?.versi === p.versi && q.keputusan === 'ulang'; // the team asked to redo it
    });
  }
  return hasil
    .filter((a) => !berjalan(a.variasi_id, a.kunci))
    .map((a) => ({ variasi_id: a.variasi_id, kunci: a.kunci, adegan_id: a.adegan_id }))
    .sort(urutItem);
}

/** Why there is nothing to make: no approved scene picture at all, or every clip is already made / being made. */
async function pesanKosong(ws: Workspace, deps: Mt2Deps, projectId: string, pilihan: { variasi_ids?: string[]; item?: Mt2ItemAdegan[] }): Promise<string> {
  const [variasi, adegan, potongan] = await Promise.all([bacaVariasi(ws, projectId), bacaAdegan(ws, projectId), bacaPotongan(ws, projectId)]);
  const aktif = new Set(variasi.filter((v) => v.aktif).map((v) => v.variasi_id));
  const diLingkup = (a: Mt2GambarAdegan) => aktif.has(a.variasi_id) && (!pilihan.variasi_ids || pilihan.variasi_ids.includes(a.variasi_id));
  const klipDari = (a: Mt2GambarAdegan) => potongan.find((x) => x.variasi_id === a.variasi_id && x.kunci === a.kunci);
  const belumSetuju = (a: Mt2GambarAdegan) => diLingkup(a) && a.gambar.status === 'siap' && a.keputusan !== 'setuju';
  // A clip made from an old scene picture whose NEW picture is not approved yet: the user must approve it in step 5 first.
  const menungguBaru = adegan.filter((a) => belumSetuju(a) && !!klipDari(a) && potonganUsang(klipDari(a)!, a));
  const ada = adegan.filter((a) => diLingkup(a) && a.keputusan === 'setuju' && a.gambar.status === 'siap');
  const pesanLangkah5 = 'Ada gambar adegan yang belum disetujui, jadi belum bisa digerakkan. Setujui gambarnya di langkah 5 dulu, lalu gerakkan di sini.';
  if (menungguBaru.length) return pesanLangkah5;
  if (!ada.length) return 'Tidak ada gambar adegan yang disetujui dan siap digerakkan';
  if (ada.some((a) => sedangJalan(deps, projectId, 'gerak', sasaranItem(a.variasi_id, a.kunci)))) return 'Potongan yang tersisa sedang dibuat. Tunggu sampai selesai.';
  // Something is approved and already done, but another scene picture (a variation added later) still waits for approval: do not say "all done".
  if (adegan.some((a) => belumSetuju(a) && klipDari(a)?.status !== 'siap')) return pesanLangkah5;
  return 'Semua potongan sudah selesai dibuat, tidak ada yang perlu digerakkan lagi. Untuk membuat ulang satu potongan, pakai Ulang di Cek mutu.';
}

/** The scenes of the reference video's transfer job (motion prompt, length). */
async function adeganContoh(ws: Workspace, projectId: string, inti: Mt2ProyekInti) {
  if (!inti.transfer_job_id) throw new ApiError(409, 'PRECONDITION', 'Video contoh belum dipilih (langkah 1)');
  try {
    const v = await readTransferView(ws, projectId, inti.transfer_job_id);
    return new Map(v.adegan.map((s) => [s.id, s]));
  } catch {
    throw new ApiError(409, 'PRECONDITION', 'Hasil pecah adegan dari video contoh tidak bisa dibaca. Ulangi langkah 1.');
  }
}

const label = (i: Mt2ItemAdegan) => `${i.variasi_id.toUpperCase()} · adegan ${i.kunci.slice(1).replace(/-/g, '+')}`;

/** Seconds the clip should last: the scene length scaled by (durasi_target / durasi_contoh). */
export function durasiKlip(durasiAdegan: number, inti: Pick<Mt2ProyekInti, 'durasi_contoh' | 'durasi_target'>): number {
  const skala = inti.durasi_target && inti.durasi_contoh && inti.durasi_contoh > 0 ? inti.durasi_target / inti.durasi_contoh : 1;
  return Math.min(15, Math.max(1, Math.round(durasiAdegan * skala * 10) / 10));
}

const KUNCI_TETAP = 'Pertahankan wajah dan rambut karakter, badan, pakaian, dan lokasi persis seperti gambar awal. Jangan ganti orang, jangan tambah teks, logo, atau orang lain.';

// ------------------------------------------------------------------ routes

export const gerakRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/proyek/:project_id/gerak';
  void tandaiTerhentiSemua(ws, deps);

  const tampil = (projectId: string) => susunProyekView(ws, projectId, deps.antrean);
  const pesanAman = (e: unknown): string => (e instanceof Mt2MesinError || e instanceof ApiError ? e.message.slice(0, 300) : 'Gagal membuat potongan (kesalahan di server)');

  async function hitung(projectId: string, body: Record<string, unknown>) {
    const inti = await wajibInti(ws, projectId);
    await tandaiTerhentiProyek(ws, deps, projectId);
    const pilihan = pilihanDariBody(body);
    const items = await pilihItem(ws, deps, projectId, pilihan);
    if (!items.length) throw new ApiError(409, 'PRECONDITION', await pesanKosong(ws, deps, projectId, pilihan));
    const lingkup = items.map((i) => sasaranItem(i.variasi_id, i.kunci));
    return { inti, items, lingkup };
  }

  async function jalankan(projectId: string, inti: Mt2ProyekInti, it: ItemGerak, signal: AbortSignal): Promise<void> {
    const adegan = { variasi_id: it.variasi_id, adegan_id: it.adegan_id, kunci: it.kunci };
    const batal = new Promise<never>((_, tolak) => {
      if (signal.aborted) tolak(new Mt2MesinError('Dibatalkan', 'batal'));
      signal.addEventListener('abort', () => tolak(new Mt2MesinError('Dibatalkan', 'batal')), { once: true });
    });
    batal.catch(() => undefined);
    let hargaPotongan: number | null = null;
    let dipanggil = false;
    try {
      await Promise.race([Promise.resolve(), batal]);
      await ubahPotongan(ws, projectId, adegan, (p) => {
        p.status = 'membuat';
        p.alasan = null;
        p.diubah_at = deps.now();
      });
      const gambarFile = gambarAdeganPath(ws, projectId, it.variasi_id, it.kunci);
      const versiGambar = (await bacaAdegan(ws, projectId)).find((x) => x.variasi_id === it.variasi_id && x.kunci === it.kunci)?.gambar.versi ?? null;
      const bytes = await fsp.readFile(gambarFile).catch(() => null);
      const mime = bytes ? mimeGambar(bytes) : null;
      if (!bytes || !mime) throw new ApiError(409, 'PRECONDITION', 'Gambar adegan tidak ditemukan');
      const adegans = await adeganContoh(ws, projectId, inti);
      const scene = adegans.get(it.adegan_id);
      if (!scene) throw new ApiError(409, 'PRECONDITION', `Adegan ${it.adegan_id} tidak ada lagi di video contoh`);
      const variasi = (await bacaVariasi(ws, projectId)).find((v) => v.variasi_id === it.variasi_id);
      const lokasi = variasi ? (await bacaPustakaLokasi(ws, inti.brand_id)).lokasi.find((l) => l.lokasi_id === variasi.lokasi_id) : undefined;
      const karakter = variasi ? await bacaKarakter(ws, inti.brand_id, variasi.karakter_id).catch(() => null) : null;
      const prompt = [scene.prompt_gerak, KUNCI_TETAP, lokasi ? `Lokasi tetap: ${lokasi.nama}.` : '', karakter ? `Karakter tetap: ${karakter.nama}.` : ''].filter(Boolean).join('\n');
      const durasi = durasiKlip(scene.durasi, inti);

      hargaPotongan = (await deps.mesin.harga()).per_potongan;
      await deps.biaya.cekSatu(hargaPotongan);
      dipanggil = true;
      const panggilan = deps.mesin.gerakkan({ gambar: { name: `${it.variasi_id}-${it.kunci}.${mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'}`, bytes, mime }, prompt, durasi_detik: durasi, signal });
      panggilan.catch(() => undefined);
      const out = await Promise.race([panggilan, batal]);
      if (signal.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      await deps.biaya.catat({ jenis: 'gerak', project_id: projectId, brand_id: inti.brand_id, mesin: 'omni', model: out.model, ok: true, biaya: hargaPotongan }).catch((e) => deps.onError?.(e));

      const tujuan = klipPath(ws, projectId, it.variasi_id, it.kunci);
      // Probe a temp copy first so an unreadable result never destroys an older clip that is still in use.
      const sementara = `${tujuan}.baru-${Date.now().toString(36)}.tmp`;
      await simpanBerkas(sementara, out.bytes);
      const probe = await probeFile(sementara);
      if (probe === null || (probe && !probe.video_codec)) {
        await fsp.rm(sementara, { force: true });
        throw new Mt2MesinError('Hasil dari mesin gerak bukan video yang bisa dibaca. Coba buat ulang.', 'lain');
      }
      await fsp.rename(sementara, tujuan);
      await ubahPotongan(ws, projectId, adegan, (p) => {
        p.status = 'siap';
        p.sumber = 'mesin';
        p.model = out.model;
        p.versi += 1;
        p.adegan_versi = versiGambar;
        p.durasi = probe ? Math.round(probe.duration_ms / 10) / 100 : null;
        p.alasan = null;
        p.qc = null;
        p.keputusan = 'belum';
        p.diubah_at = deps.now();
      });
      antreQc(ws, deps, projectId, it.variasi_id, it.kunci, inti.brand_id);
    } catch (e) {
      const dibatalkan = signal.aborted || (e instanceof Mt2MesinError && e.kind === 'batal');
      // A failed call costs nothing; it is written down only when the engine was actually asked.
      if (dipanggil && !dibatalkan) await deps.biaya.catat({ jenis: 'gerak', project_id: projectId, brand_id: inti.brand_id, mesin: 'omni', model: null, ok: false, biaya: 0 }).catch(() => undefined);
      let adaKlipLama = false;
      await ubahPotongan(ws, projectId, adegan, (p) => {
        adaKlipLama = p.versi > 0;
        if (dibatalkan) kembaliSemulaKlip(p, 'batal', 'Dibatalkan');
        else kembaliSemulaKlip(p, 'gagal', pesanAman(e));
        p.diubah_at = deps.now();
      }).catch(() => undefined);
      if (adaKlipLama) await pulihkanKeputusanUlang(ws, projectId, [{ variasi_id: adegan.variasi_id, kunci: adegan.kunci }]);
      if (dibatalkan) return;
      throw e;
    }
  }

  return [
    {
      method: 'POST',
      path: `${b}/perkiraan`,
      handle: async ({ req, params }) => {
        const { items, lingkup } = await hitung(params.project_id!, await bodyJson(req));
        const variasiN = new Set(items.map((i) => i.variasi_id)).size;
        const perkiraan = await deps.konfirmasi.terbit({ jenis: 'gerak', lingkup, jumlah: items.length, rincian: `${variasiN} variasi, ${items.length} potongan video`, mesin: 'omni', catatan: (await deps.mesin.harga()).catatan_video });
        return { perkiraan };
      },
    },
    {
      method: 'POST',
      path: `${b}/buat`,
      handle: async ({ req, params }) => {
        const projectId = params.project_id!;
        const body = await bodyJson(req);
        // One at a time per project: two approvals for the same clip must not both pass the check before the first has queued its task.
        return kunciSatu(`gerak:${dirProyek(ws, projectId)}`, async () => {
          const { inti, items, lingkup } = await hitung(projectId, body);
          // Approval check + queueing as one step for the whole server (the daily cap counts queued work).
          const tugas: Mt2Tugas[] = [];
          await kunciBiaya(async () => {
            await deps.konfirmasi.pakai(body.token, 'gerak', lingkup);
            const hargaPotongan = (await deps.mesin.harga()).per_potongan;
            for (const it of items) {
              await ubahPotongan(ws, projectId, { variasi_id: it.variasi_id, adegan_id: it.adegan_id, kunci: it.kunci }, (p) => {
                p.status = 'antre';
                p.alasan = null;
                p.diubah_at = deps.now();
              });
              tugas.push(
                deps.antrean.tambah({
                  jenis: 'gerak',
                  jalur: 'ai',
                  project_id: projectId,
                  brand_id: inti.brand_id,
                  label: label(it),
                  sasaran: sasaranItem(it.variasi_id, it.kunci),
                  harga: hargaPotongan,
                  jalan: (signal) => jalankan(projectId, inti, it, signal),
                }),
              );
            }
          });
          return { proyek: await tampil(projectId), tugas };
        });
      },
    },
    {
      method: 'POST',
      path: `${b}/batal`,
      handle: async ({ req, params }) => {
        const projectId = params.project_id!;
        await wajibInti(ws, projectId);
        // `hanya_ulang`: batalkan HANYA pembuatan ulang potongan yang sudah pernah jadi (kotak di langkah 7);
        // pembuatan pertama dari langkah 6 tidak disentuh.
        const hanyaUlang = (await bodyJson(req)).hanya_ulang === true;
        let sasaranUlang: Set<string> | null = null;
        if (hanyaUlang) {
          const daftar = await bacaPotongan(ws, projectId);
          sasaranUlang = new Set(daftar.filter((p) => p.versi > 0 && (p.status === 'antre' || p.status === 'membuat')).map((p) => sasaranItem(p.variasi_id, p.kunci)));
        }
        let dibatalkan = 0;
        if (sasaranUlang) {
          for (const t of deps.antrean.daftar({ project_id: projectId, jenis: 'gerak' })) {
            if ((t.state === 'antre' || t.state === 'jalan') && sasaranUlang.has(t.sasaran) && deps.antrean.batal(t.tugas_id)) dibatalkan++;
          }
        } else dibatalkan = deps.antrean.batalSemua({ project_id: projectId, jenis: 'gerak' });
        const lama: { variasi_id: string; kunci: string }[] = [];
        await ubahJson<Mt2Potongan[]>(fileProyek(ws, projectId, 'potongan'), [], (daftar) => {
          for (const p of daftar) {
            if (sasaranUlang && !sasaranUlang.has(sasaranItem(p.variasi_id, p.kunci))) continue;
            if (p.status === 'antre' || p.status === 'membuat') {
              if (p.versi > 0) lama.push({ variasi_id: p.variasi_id, kunci: p.kunci });
              kembaliSemulaKlip(p, 'batal', 'Dibatalkan');
              p.diubah_at = deps.now();
            }
          }
        }).catch(() => undefined);
        await pulihkanKeputusanUlang(ws, projectId, lama);
        return { proyek: await tampil(projectId), dibatalkan };
      },
    },
    {
      method: 'GET',
      path: `${b}/:variasi_id/:kunci/video`,
      handle: async ({ req, res, params }) => {
        await wajibInti(ws, params.project_id!);
        return kirimBerkas(req, res, klipPath(ws, params.project_id!, params.variasi_id!, params.kunci!), 'video/mp4');
      },
    },
    {
      method: 'POST',
      path: `${b}/:variasi_id/:kunci/video`,
      handle: async ({ req, params, user }) => {
        const projectId = params.project_id!;
        const { variasi_id, kunci } = params as { variasi_id: string; kunci: string };
        const tujuan = klipPath(ws, projectId, variasi_id, kunci); // also validates the ids
        const inti = await wajibInti(ws, projectId);
        const a = (await bacaAdegan(ws, projectId)).find((x) => x.variasi_id === variasi_id && x.kunci === kunci);
        if (!a) throw new ApiError(404, 'NOT_FOUND', 'Adegan ini tidak ada di proyek');
        if (sedangJalan(deps, projectId, 'gerak', sasaranItem(variasi_id, kunci))) throw new ApiError(409, 'BUSY', 'Potongan ini sedang dibuat. Batalkan dulu bila mau mengganti sendiri.');
        const up = await bacaUnggahanVideo(req, deps.tmpDir, MT2_MAKS_VIDEO_BYTES);
        try {
          const probe = await probeFile(up.file);
          if (probe === null || (probe && !probe.video_codec)) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'File itu bukan video yang bisa dibaca');
          await fsp.mkdir(path.dirname(tujuan), { recursive: true });
          const sementara = `${tujuan}.${Date.now().toString(36)}.tmp`;
          await fsp.copyFile(up.file, sementara);
          await fsp.rename(sementara, tujuan);
          let dari: Mt2Potongan | undefined;
          const daftar = await ubahPotongan(ws, projectId, a, (p) => {
            dari = { ...p };
            p.status = 'siap';
            p.sumber = 'manual';
            p.model = null;
            p.versi += 1;
            p.adegan_versi = a.gambar.versi;
            p.durasi = probe ? Math.round(probe.duration_ms / 10) / 100 : null;
            p.alasan = null;
            p.qc = null;
            p.keputusan = 'belum';
            p.diubah_at = deps.now();
          });
          const baru = daftar.find((x) => x.variasi_id === variasi_id && x.kunci === kunci)!;
          await catatKeputusan(ws, {
            oleh: user?.email ?? null,
            project_id: projectId,
            brand_id: inti.brand_id,
            apa: 'gerak.ganti_manual',
            sasaran: sasaranItem(variasi_id, kunci),
            dari: { sumber: dari?.sumber ?? null, versi: dari?.versi ?? 0 },
            jadi: { sumber: 'manual', versi: baru.versi },
            skor: null,
          });
          antreQc(ws, deps, projectId, variasi_id, kunci, inti.brand_id);
        } finally {
          await fsp.rm(up.file, { force: true }).catch(() => undefined);
        }
        return tampil(projectId).then((proyek) => ({ proyek }));
      },
    },
  ];
};
