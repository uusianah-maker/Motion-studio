import path from 'node:path';
import type { Route } from '../app.js';
import type { Workspace } from '../core.js';
import { ApiError } from '../errors.js';
import { readJsonBody } from '../http.js';
import { onlyKeys } from '../routes.js';
import { MT2_MAKS_VARIASI, type Mt2Deps, type Mt2GambarAdegan, type Mt2Produk, type Mt2Variasi, type Mt2VariasiInput } from './kontrak.js';
import { bacaAdegan, bacaHasil, bacaJson, bacaVariasi, bacaKarakter, bacaPotongan, bacaProduk, bacaPustakaLokasi, catatKeputusan, dirProyek, fileProyek, tulisJson, ubahJson } from './simpan.js';
import { muatInti, olehDari, susunProyekView } from './tampilan.js';

/**
 * Motion Transfer v2 step 4c — Penyusun Variasi (team produk-variasi-adegan; PRD §4.6, DESAIN-TEKNIS §4.6).
 * karakter × (atasan + bawahan | terusan/lain) × lokasi → list, at most MT2_MAKS_VARIASI active.
 * `susun` (re)mixes the engine's rows (asal 'mesin', optional `acak` seed), keeps the team's own rows
 * (asal 'manual'); saving the list = the team's edit (logged). Ids v1, v2, … are never reused: the
 * next id is above every id the project ever made (variation, picture, clip or result files).
 * Writes ONLY variasi.json.
 */

/** Rows kept in the list (active or not) — a sanity cap for the saved list. */
const MAKS_BARIS = MT2_MAKS_VARIASI * 5;
const bad = (m: string) => new ApiError(400, 'BAD_REQUEST', m);
const nomor = (id: string) => Number(id.slice(1));
const urutId = (a: Mt2Variasi, b: Mt2Variasi) => nomor(a.variasi_id) - nomor(b.variasi_id);

/** What a row makes (two rows with the same key are the same video). */
const kunciIsi = (x: Pick<Mt2Variasi, 'karakter_id' | 'atasan_id' | 'bawahan_id' | 'lain_id' | 'lokasi_id'>) => [x.karakter_id, x.atasan_id ?? '-', x.bawahan_id ?? '-', x.lain_id ?? '-', x.lokasi_id].join('|');

/** Small seeded random numbers (mulberry32): the same `acak` always gives the same mix. */
function acakDari(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function kocok<T>(x: readonly T[], rnd: () => number): T[] {
  const a = [...x];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export interface Pakaian {
  atasan_id: string | null;
  bawahan_id: string | null;
  lain_id: string | null;
}
export interface Kombinasi extends Pakaian {
  lokasi_id: string;
}

/** The outfits that can be mixed: atasan × bawahan pairs, else the one kind there is; terusan / lain each alone. */
export function susunPakaian(produk: readonly Pick<Mt2Produk, 'produk_id' | 'jenis'>[]): Pakaian[] {
  const atasan = produk.filter((p) => p.jenis === 'atasan');
  const bawahan = produk.filter((p) => p.jenis === 'bawahan');
  const out: Pakaian[] = [];
  if (atasan.length && bawahan.length) for (const a of atasan) for (const b of bawahan) out.push({ atasan_id: a.produk_id, bawahan_id: b.produk_id, lain_id: null });
  else {
    for (const a of atasan) out.push({ atasan_id: a.produk_id, bawahan_id: null, lain_id: null });
    for (const b of bawahan) out.push({ atasan_id: null, bawahan_id: b.produk_id, lain_id: null });
  }
  for (const p of produk) if (p.jenis === 'terusan' || p.jenis === 'lain') out.push({ atasan_id: null, bawahan_id: null, lain_id: p.produk_id });
  return out;
}

/**
 * Every outfit × location, ordered so the first N cover different outfits AND different locations
 * (a diagonal walk). `acak` (a number) shuffles outfits and locations first: another seed, another mix.
 */
export function urutkanKombinasi(pakaian: readonly Pakaian[], lokasi: readonly string[], acak?: number): Kombinasi[] {
  const rnd = acak === undefined ? null : acakDari(acak);
  const P = rnd ? kocok(pakaian, rnd) : [...pakaian];
  const L = rnd ? kocok(lokasi, rnd) : [...lokasi];
  const out: Kombinasi[] = [];
  const lihat = new Set<string>();
  for (let putaran = 0; putaran < Math.max(P.length, L.length); putaran++)
    for (let i = 0; i < P.length; i++) {
      const j = (i + putaran) % L.length;
      const k = `${i}|${j}`;
      if (lihat.has(k)) continue;
      lihat.add(k);
      out.push({ ...P[i]!, lokasi_id: L[j]! });
    }
  // The walk above reaches every pair when it runs max(P, L) rounds; fill any left over (uneven sizes).
  for (let i = 0; i < P.length; i++)
    for (let j = 0; j < L.length; j++) if (!lihat.has(`${i}|${j}`)) out.push({ ...P[i]!, lokasi_id: L[j]! });
  return out;
}

/**
 * The next free id: above every id this project ever used (the list, pictures, clips, results, and
 * `variasi-id.json`, the highest id handed out so far — so even a removed row's id stays used up).
 */
async function idBerikut(ws: Workspace, pid: string, variasi: readonly Mt2Variasi[]): Promise<{ baru: () => string; simpan: () => Promise<void> }> {
  const file = path.join(dirProyek(ws, pid), 'variasi-id.json');
  const [adegan, potongan, hasil, tersimpan] = await Promise.all([bacaAdegan(ws, pid), bacaPotongan(ws, pid), bacaHasil(ws, pid), bacaJson<{ terakhir: number }>(file, { terakhir: 0 })]);
  const semua = [...variasi.map((v) => v.variasi_id), ...adegan.map((a) => a.variasi_id), ...potongan.map((p) => p.variasi_id), ...hasil.map((h) => h.variasi_id)];
  const awal = Math.max(Number(tersimpan.terakhir) || 0, ...semua.filter((x) => /^v\d{1,3}$/.test(x)).map(nomor));
  let n = awal;
  return { baru: () => `v${++n}`, simpan: () => (n > awal ? tulisJson(file, { terakhir: n }) : Promise.resolve()) };
}

const sudahDibuat = (adegan: readonly Mt2GambarAdegan[], vid: string) => adegan.some((a) => a.variasi_id === vid && a.gambar.status === 'siap');

/** Is a row consistent with the products it names? (role of each product + they still exist) */
function barisSah(x: Mt2Variasi, produk: ReadonlyMap<string, Mt2Produk>): boolean {
  const a = x.atasan_id ? produk.get(x.atasan_id) : null;
  const b = x.bawahan_id ? produk.get(x.bawahan_id) : null;
  const l = x.lain_id ? produk.get(x.lain_id) : null;
  if (x.atasan_id && a?.jenis !== 'atasan') return false;
  if (x.bawahan_id && b?.jenis !== 'bawahan') return false;
  if (x.lain_id && l?.jenis !== 'terusan' && l?.jenis !== 'lain') return false;
  return true;
}

/**
 * Variasi yang memakai produk ini dan sudah punya hasil kerja (gambar adegan, potongan video atau
 * video gabungan yang jadi, sebagian sudah dibayar). `jenisBaru`: hanya hitung baris yang JADI TIDAK
 * COCOK bila jenis produk diganti (null = produknya dibuang, semua baris pemakai dihitung).
 */
export async function variasiBerhasilDipakai(ws: Workspace, deps: Mt2Deps, pid: string, produkId: string, jenisBaru: Mt2Produk['jenis'] | null): Promise<{ jadi: string[]; berjalan: string[] }> {
  const [produk, variasi, adegan, potongan, hasil] = await Promise.all([bacaProduk(ws, pid), bacaVariasi(ws, pid), bacaAdegan(ws, pid), bacaPotongan(ws, pid), bacaHasil(ws, pid)]);
  const peta = new Map(produk.map((p) => [p.produk_id, p]));
  if (jenisBaru) {
    const lama = peta.get(produkId);
    if (lama) peta.set(produkId, { ...lama, jenis: jenisBaru });
  }
  // Tugas yang masih antre/jalan (gambar adegan, gerak, QC, gabung) ikut dihitung: hasilnya akan tetap dibayar.
  const tugasAktif = deps.antrean.daftar({ project_id: pid }).filter((t) => t.state === 'antre' || t.state === 'jalan');
  const sedangDikerjakan = (vid: string) => tugasAktif.some((t) => t.sasaran === vid || t.sasaran.startsWith(`${vid}/`));
  const kena = variasi
    .filter((x) => [x.atasan_id, x.bawahan_id, x.lain_id].includes(produkId))
    .filter((x) => (jenisBaru ? !barisSah(x, peta) : true));
  const berjalan = kena.filter((x) => sedangDikerjakan(x.variasi_id)).map((x) => x.variasi_id);
  const jadi = kena
    .filter((x) => !berjalan.includes(x.variasi_id))
    .filter((x) => sudahDibuat(adegan, x.variasi_id) || potongan.some((q) => q.variasi_id === x.variasi_id && q.status === 'siap') || hasil.some((h) => h.variasi_id === x.variasi_id && h.status === 'siap'))
    .map((x) => x.variasi_id);
  return { jadi, berjalan };
}

/**
 * Called by produk.ts after a product was removed or its type changed: rows that no longer make
 * sense are dropped, or only unticked when they already have pictures / are the team's own rows.
 */
export async function sesuaikanVariasi(ws: Workspace, _deps: Mt2Deps, pid: string): Promise<void> {
  const [produk, adegan] = await Promise.all([bacaProduk(ws, pid), bacaAdegan(ws, pid)]);
  const peta = new Map(produk.map((p) => [p.produk_id, p]));
  await ubahJson<Mt2Variasi[]>(fileProyek(ws, pid, 'variasi'), [], (daftar) => {
    const sisa: Mt2Variasi[] = [];
    for (const x of daftar) {
      if (barisSah(x, peta)) {
        sisa.push(x);
        continue;
      }
      if (x.asal === 'manual' || sudahDibuat(adegan, x.variasi_id)) sisa.push({ ...x, aktif: false });
    }
    return sisa;
  });
}

export const variasiRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/proyek/:project_id/variasi';
  return [
    {
      method: 'POST',
      path: `${b}/susun`,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const inti = await muatInti(ws, pid);
        const body = await readJsonBody(ctx.req);
        onlyKeys(body, ['jumlah', 'acak']);
        let jumlah = MT2_MAKS_VARIASI;
        if (body.jumlah !== undefined) {
          if (typeof body.jumlah !== 'number' || !Number.isInteger(body.jumlah) || body.jumlah < 1 || body.jumlah > MT2_MAKS_VARIASI) throw bad(`jumlah harus angka bulat 1 sampai ${MT2_MAKS_VARIASI}`);
          jumlah = body.jumlah;
        }
        let acak: number | undefined;
        if (body.acak !== undefined) {
          if (typeof body.acak !== 'number' || !Number.isFinite(body.acak)) throw bad('acak harus angka');
          acak = Math.floor(body.acak);
        }
        if (!inti.karakter_id) throw new ApiError(422, 'PRECONDITION', 'Pilih karakter dulu sebelum menyusun variasi');
        if (!(await bacaKarakter(ws, inti.brand_id, inti.karakter_id))) throw new ApiError(404, 'NOT_FOUND', 'Karakter tidak ada di pustaka brand ini');
        const pustaka = await bacaPustakaLokasi(ws, inti.brand_id);
        const ada = new Set(pustaka.lokasi.map((l) => l.lokasi_id));
        const lokasi = inti.lokasi_ids.filter((l) => ada.has(l));
        if (!lokasi.length) throw new ApiError(422, 'PRECONDITION', 'Pilih lokasi dulu sebelum menyusun variasi');
        const produk = (await bacaProduk(ws, pid)).filter((p) => p.gambar.status === 'siap');
        const pakaian = susunPakaian(produk);
        if (!pakaian.length) throw new ApiError(422, 'PRECONDITION', 'Unggah produk dulu sebelum menyusun variasi');

        const adegan = await bacaAdegan(ws, pid);
        const karakterId = inti.karakter_id;
        let lama = 0;
        let baru = 0;
        await ubahJson<Mt2Variasi[]>(fileProyek(ws, pid, 'variasi'), [], async (daftar) => {
          lama = daftar.length;
          const manual = daftar.filter((x) => x.asal === 'manual');
          const kunciManual = new Set(manual.map(kunciIsi));
          const slot = Math.max(0, MT2_MAKS_VARIASI - manual.filter((x) => x.aktif).length);
          const pilih = urutkanKombinasi(pakaian, lokasi, acak)
            .map((k) => ({ ...k, karakter_id: karakterId }))
            .filter((k) => !kunciManual.has(kunciIsi(k)))
            .slice(0, Math.min(jumlah, slot));
          const lamaMesin = new Map(daftar.filter((x) => x.asal === 'mesin').map((x) => [kunciIsi(x), x]));
          const ids = await idBerikut(ws, pid, daftar);
          const hasil: Mt2Variasi[] = [...manual];
          const dipakai = new Set<string>();
          for (const k of pilih) {
            const key = kunciIsi(k);
            const ada = lamaMesin.get(key);
            dipakai.add(key);
            hasil.push(ada ? { ...ada, aktif: true } : { variasi_id: ids.baru(), karakter_id: k.karakter_id, atasan_id: k.atasan_id, bawahan_id: k.bawahan_id, lain_id: k.lain_id, lokasi_id: k.lokasi_id, aktif: true, asal: 'mesin' });
          }
          // Old engine rows that were not picked again: dropped, unless pictures were already made for them.
          for (const x of lamaMesin.values()) if (!dipakai.has(kunciIsi(x)) && sudahDibuat(adegan, x.variasi_id)) hasil.push({ ...x, aktif: false });
          baru = hasil.length;
          await ids.simpan();
          return hasil.sort(urutId);
        });
        await catatKeputusan(ws, { oleh: olehDari(ctx), project_id: pid, brand_id: inti.brand_id, apa: 'variasi.susun', sasaran: 'variasi', dari: { baris: lama }, jadi: { baris: baru, jumlah, acak: acak ?? null }, skor: null });
        return { proyek: await susunProyekView(ws, pid, deps.antrean) };
      },
    },
    {
      method: 'POST',
      path: b,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const inti = await muatInti(ws, pid);
        const body = await readJsonBody(ctx.req);
        onlyKeys(body, ['variasi']);
        if (!Array.isArray(body.variasi) || body.variasi.length > MAKS_BARIS) throw bad(`variasi harus daftar (maksimal ${MAKS_BARIS} baris)`);
        const masuk = (body.variasi as unknown[]).map((r, i) => bacaBaris(r, i));
        const ids = masuk.map((r) => r.variasi_id).filter((x): x is string => !!x);
        if (new Set(ids).size !== ids.length) throw bad('Ada variasi dengan id kembar');
        const aktif = masuk.filter((r) => r.aktif);
        if (aktif.length > MT2_MAKS_VARIASI) throw new ApiError(422, 'EDIT_INVALID', `Maksimal ${MT2_MAKS_VARIASI} variasi aktif sekali jalan. Matikan centang sebagian dulu.`);

        const [produk, pustaka] = await Promise.all([bacaProduk(ws, pid), bacaPustakaLokasi(ws, inti.brand_id)]);
        const peta = new Map(produk.map((p) => [p.produk_id, p]));
        const adaLokasi = new Set(pustaka.lokasi.map((l) => l.lokasi_id));
        const kunciAktif = new Set<string>();
        for (const [i, r] of masuk.entries()) {
          if (!r.aktif) continue; // an unticked row only has to be well-formed (it may name a product removed since)
          const no = `Variasi ${i + 1}`;
          if (!r.atasan_id && !r.bawahan_id && !r.lain_id) throw new ApiError(422, 'EDIT_INVALID', `${no}: pilih produknya`);
          if (r.lain_id && (r.atasan_id || r.bawahan_id)) throw new ApiError(422, 'EDIT_INVALID', `${no}: terusan atau produk lain tidak dipadukan dengan atasan atau bawahan`);
          for (const pid2 of [r.atasan_id, r.bawahan_id, r.lain_id]) if (pid2 && !peta.has(pid2)) throw new ApiError(404, 'NOT_FOUND', `${no}: produk tidak ada`);
          if (!barisSah({ ...r, variasi_id: 'v0', asal: 'manual' }, peta)) throw new ApiError(422, 'EDIT_INVALID', `${no}: jenis produk tidak cocok (atasan, bawahan, terusan atau lain)`);
          if (!adaLokasi.has(r.lokasi_id)) throw new ApiError(404, 'NOT_FOUND', `${no}: lokasi tidak ada di pustaka brand`);
          if (!(await bacaKarakter(ws, inti.brand_id, r.karakter_id))) throw new ApiError(404, 'NOT_FOUND', `${no}: karakter tidak ada di pustaka brand`);
          const k = kunciIsi({ ...r, atasan_id: r.atasan_id, bawahan_id: r.bawahan_id, lain_id: r.lain_id });
          if (kunciAktif.has(k)) throw new ApiError(422, 'EDIT_INVALID', `${no}: sama persis dengan variasi lain yang aktif`);
          kunciAktif.add(k);
        }

        let tambah: string[] = [];
        let hapus: string[] = [];
        let nyala: string[] = [];
        let mati: string[] = [];
        await ubahJson<Mt2Variasi[]>(fileProyek(ws, pid, 'variasi'), [], async (daftar) => {
          const lama = new Map(daftar.map((x) => [x.variasi_id, x]));
          for (const id of ids) if (!lama.has(id)) throw new ApiError(404, 'NOT_FOUND', `Variasi ${id} tidak dikenal`);
          const ids2 = await idBerikut(ws, pid, daftar);
          tambah = [];
          nyala = [];
          mati = [];
          const hasil: Mt2Variasi[] = masuk.map((r) => {
            const sebelumnya = r.variasi_id ? lama.get(r.variasi_id)! : null;
            const isi = { karakter_id: r.karakter_id, atasan_id: r.atasan_id, bawahan_id: r.bawahan_id, lain_id: r.lain_id, lokasi_id: r.lokasi_id };
            if (sebelumnya) {
              if (r.aktif && !sebelumnya.aktif) nyala.push(sebelumnya.variasi_id);
              if (!r.aktif && sebelumnya.aktif) mati.push(sebelumnya.variasi_id);
              const sama = kunciIsi(sebelumnya) === kunciIsi(isi);
              return { variasi_id: sebelumnya.variasi_id, ...isi, aktif: r.aktif, asal: sama ? sebelumnya.asal : 'manual' };
            }
            const id = ids2.baru();
            tambah.push(id);
            return { variasi_id: id, ...isi, aktif: r.aktif, asal: 'manual' };
          });
          hapus = daftar.filter((x) => !ids.includes(x.variasi_id)).map((x) => x.variasi_id);
          await ids2.simpan();
          return hasil.sort(urutId);
        });
        if (tambah.length || hapus.length || nyala.length || mati.length)
          await catatKeputusan(ws, { oleh: olehDari(ctx), project_id: pid, brand_id: inti.brand_id, apa: 'variasi.simpan', sasaran: 'variasi', dari: { dihapus: hapus, dimatikan: mati }, jadi: { ditambah: tambah, dinyalakan: nyala }, skor: null });
        return { proyek: await susunProyekView(ws, pid, deps.antrean) };
      },
    },
  ];
};

/** One row of the saved list from the browser (untrusted). */
function bacaBaris(x: unknown, i: number): Mt2VariasiInput & { atasan_id: string | null; bawahan_id: string | null; lain_id: string | null; aktif: boolean } {
  const o = (x ?? {}) as Record<string, unknown>;
  const no = `Variasi ${i + 1}`;
  const extra = Object.keys(o).filter((k) => !['variasi_id', 'karakter_id', 'atasan_id', 'bawahan_id', 'lain_id', 'lokasi_id', 'aktif'].includes(k));
  if (extra.length) throw bad(`${no}: field tidak dikenal ${extra.join(', ')}`);
  const id = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  const teks = (v: unknown, apa: string): string => {
    if (typeof v !== 'string' || !id.test(v)) throw bad(`${no}: ${apa} tidak valid`);
    return v;
  };
  const opsi = (v: unknown, apa: string): string | null => (v === undefined || v === null ? null : teks(v, apa));
  if (o.variasi_id !== undefined && (typeof o.variasi_id !== 'string' || !/^v\d{1,3}$/.test(o.variasi_id))) throw bad(`${no}: variasi_id tidak valid`);
  if (typeof o.aktif !== 'boolean') throw bad(`${no}: aktif harus true atau false`);
  return {
    ...(o.variasi_id !== undefined ? { variasi_id: o.variasi_id as string } : {}),
    karakter_id: teks(o.karakter_id, 'karakter_id'),
    atasan_id: opsi(o.atasan_id, 'atasan_id'),
    bawahan_id: opsi(o.bawahan_id, 'bawahan_id'),
    lain_id: opsi(o.lain_id, 'lain_id'),
    lokasi_id: teks(o.lokasi_id, 'lokasi_id'),
    aktif: o.aktif,
  };
}
