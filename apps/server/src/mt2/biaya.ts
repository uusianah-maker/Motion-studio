import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { ApiError } from '../errors.js';
import type { Mt2Biaya, Mt2JenisBiaya } from './kontrak.js';

/**
 * Motion Transfer v2 spend ledger (owner team: kunci-karakter-lokasi): one JSON line per paid AI
 * attempt in `<stateDir>/mt2-pakai.jsonl` — numbers and ids only, never prompts or keys. The daily cap
 * comes from the key slots (`batasHarian`, IDR, null = none). Day = local calendar day of the server.
 */
interface Baris {
  at: number;
  jenis: Mt2JenisBiaya;
  project_id: string | null;
  brand_id: string | null;
  mesin: string;
  model: string | null;
  ok: boolean;
  biaya: number | null;
}

const hari = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** Sum of today's successful paid attempts in the ledger of `stateDir` (IDR). Also used by the key slots view. */
export async function terpakaiHariIniFile(stateDir: string, now: () => number = Date.now): Promise<number> {
  const raw = await fsp.readFile(path.join(stateDir, 'mt2-pakai.jsonl'), 'utf8').catch(() => '');
  const ini = hari(now());
  let total = 0;
  for (const l of raw.split('\n')) {
    if (!l) continue;
    try {
      const b = JSON.parse(l) as Baris;
      if (b.ok && hari(b.at) === ini) total += b.biaya ?? 0;
    } catch {
      // a torn last line after a crash: ignore
    }
  }
  return total;
}

export function createMt2Biaya(opts: { stateDir: string; batasHarian: () => Promise<number | null>; batasPermintaan?: () => Promise<number | null>; menunggu?: () => number; now?: () => number }): Mt2Biaya {
  const now = opts.now ?? Date.now;
  const file = path.join(opts.stateDir, 'mt2-pakai.jsonl');
  let menulis: Promise<void> = Promise.resolve();

  const terpakaiHariIni = async (): Promise<number> => {
    await menulis;
    return terpakaiHariIniFile(opts.stateDir, now);
  };

  return {
    async catat(e) {
      const baris: Baris = { at: now(), jenis: e.jenis, project_id: e.project_id, brand_id: e.brand_id, mesin: e.mesin, model: e.model, ok: e.ok, biaya: e.ok ? e.biaya : 0 };
      // A failed write must not poison the chain for the next entries.
      const tulis = menulis.then(async () => {
        await fsp.mkdir(opts.stateDir, { recursive: true, mode: 0o700 });
        await fsp.appendFile(file, `${JSON.stringify(baris)}\n`, 'utf8');
      });
      menulis = tulis.catch(() => undefined);
      await tulis;
    },
    async hariIni() {
      return { terpakai: await terpakaiHariIni(), batas: await opts.batasHarian() };
    },
    menunggu() {
      return opts.menunggu ? opts.menunggu() : 0;
    },
    async batasPermintaan() {
      return opts.batasPermintaan ? opts.batasPermintaan() : null;
    },
    async cekSatu(biaya) {
      if (biaya === null) throw new ApiError(409, 'PRECONDITION', 'Harga per item belum diisi di Kunci API, jadi biaya tidak bisa diperkirakan. Isi harganya dulu.');
      const batas = await opts.batasHarian();
      if (batas === null) return;
      const terpakai = await terpakaiHariIni();
      if (terpakai + biaya > batas) throw new ApiError(402, 'BUDGET_EXCEEDED', `Batas biaya harian Motion Transfer tercapai (${terpakai} dari ${batas} rupiah). Naikkan batas di Kunci API atau lanjutkan besok.`);
    },
  };
}
