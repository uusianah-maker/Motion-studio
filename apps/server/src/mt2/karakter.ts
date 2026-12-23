import { promises as fsp } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import type { Route } from '../app.js';
import type { Workspace } from '../core.js';
import { ApiError } from '../errors.js';
import { readJsonBody } from '../http.js';
import { onlyKeys } from '../routes.js';
import {
  ARAH_BADAN,
  ARAH_BADAN_LABEL,
  type ArahBadan,
  BENTUK_BADAN,
  type BagianKarakter,
  MT2_ATRIBUT_BAWAAN,
  MT2_GAMBAR_KOSONG,
  MT2_MAKS_KARAKTER,
  MT2_MESIN_GAMBAR_LABEL,
  type Mt2AtributBadan,
  type Mt2Berkas,
  type Mt2Deps,
  type Mt2Gambar,
  type Mt2Karakter,
  type Mt2MesinGambar,
  type Mt2Perkiraan,
  type Mt2SudutMuka,
  type Mt2Tugas,
  Mt2MesinError,
  RAMBUT,
  SUDUT_MUKA,
  SUDUT_MUKA_LABEL,
  type SudutMuka,
} from './kontrak.js';
import { type Sidik, bandingkanSidik, sidikWajah } from './lokal/wajah.js';
import { baruId, bacaKarakter, bacaUnggahanGambar, catatKeputusan, cekId, daftarKarakter, dirKarakter, fileKarakter, gambarKarakterPath, kirimBerkas, mimeGambar, kunciBiaya, kunciSatu, pemakaianBrand, simpanBerkas, ubahJson } from './simpan.js';

/**
 * Motion Transfer v2 step 2 — Pembuat Karakter (team kunci-karakter-lokasi; PRD §4.2, DESAIN-TEKNIS §4.1).
 * 1 face photo (persetujuan_talent must be true) → 8 face angles (+ local likeness score 0–100, redo
 * one angle) → 8 body directions from the face angles + atribut → saved per brand
 * (simpan.ts fileKarakter / gambarKarakterPath). Costly steps: konfirmasi.terbit('muka'|'badan') then
 * /buat with the token. Each picture = one antrean task (jalur 'ai', sasaran
 * "karakter/<id>/muka/<sudut>"). Manual upload replaces any angle (sumber 'manual', logged).
 * Writes ONLY karakter.json + img/ of its characters.
 */
const bad = (msg: string) => new ApiError(422, 'EDIT_INVALID', msg);
const cekBagian = (x: unknown): BagianKarakter => {
  if (x !== 'muka' && x !== 'badan') throw bad('bagian harus muka atau badan');
  return x;
};

// ------------------------------------------------------------------ pure helpers

const kosongMuka = (): Record<SudutMuka, Mt2SudutMuka> => Object.fromEntries(SUDUT_MUKA.map((s) => [s, { ...MT2_GAMBAR_KOSONG, kemiripan: null }])) as Record<SudutMuka, Mt2SudutMuka>;
const kosongBadan = (): Record<ArahBadan, Mt2Gambar> => Object.fromEntries(ARAH_BADAN.map((s) => [s, { ...MT2_GAMBAR_KOSONG }])) as Record<ArahBadan, Mt2Gambar>;

/** draf → muka_siap (8 faces ready) → terkunci (8 bodies ready too); average likeness of ready faces. */
export function hitungKarakter(k: Mt2Karakter): void {
  const mukaSiap = SUDUT_MUKA.every((s) => k.muka[s].status === 'siap');
  const badanSiap = ARAH_BADAN.every((s) => k.badan[s].status === 'siap');
  k.status = mukaSiap && badanSiap ? 'terkunci' : mukaSiap ? 'muka_siap' : 'draf';
  const nilai = SUDUT_MUKA.map((s) => k.muka[s]).filter((m) => m.status === 'siap' && m.kemiripan !== null).map((m) => m.kemiripan!);
  k.kemiripan_rata = nilai.length ? Math.round(nilai.reduce((a, b) => a + b, 0) / nilai.length) : null;
}

const sasaranOf = (id: string, bagian: BagianKarakter, sudut: string) => `karakter/${id}/${bagian}/${sudut}`;

function cekAtribut(x: unknown, dasar: Mt2AtributBadan): Mt2AtributBadan {
  if (x === undefined) return { ...dasar };
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw bad('atribut harus objek');
  const o = x as Record<string, unknown>;
  onlyKeys(o, ['bentuk', 'tinggi_cm', 'rambut', 'catatan']);
  const a = { ...dasar };
  if (o.bentuk !== undefined) {
    if (!(BENTUK_BADAN as readonly unknown[]).includes(o.bentuk)) throw bad(`bentuk badan: ${BENTUK_BADAN.join(' | ')}`);
    a.bentuk = o.bentuk as Mt2AtributBadan['bentuk'];
  }
  if (o.tinggi_cm !== undefined) {
    if (typeof o.tinggi_cm !== 'number' || !Number.isFinite(o.tinggi_cm) || o.tinggi_cm < 140 || o.tinggi_cm > 190) throw bad('tinggi badan 140–190 cm');
    a.tinggi_cm = Math.round(o.tinggi_cm);
  }
  if (o.rambut !== undefined) {
    if (!(RAMBUT as readonly unknown[]).includes(o.rambut)) throw bad(`rambut / hijab: ${RAMBUT.join(' | ')}`);
    a.rambut = o.rambut as Mt2AtributBadan['rambut'];
  }
  if (o.catatan !== undefined) {
    if (typeof o.catatan !== 'string' || o.catatan.length > 200) throw bad('catatan maks 200 karakter');
    a.catatan = o.catatan.trim();
  }
  return a;
}

const RAMBUT_TEKS: Record<Mt2AtributBadan['rambut'], string> = {
  panjang_lurus: 'long straight hair',
  panjang_ikal: 'long wavy hair',
  sebahu: 'shoulder-length hair',
  pendek: 'short hair',
  hijab: 'wearing a simple hijab covering the hair',
};
const BENTUK_TEKS: Record<Mt2AtributBadan['bentuk'], string> = { langsing: 'slim build', sedang: 'average build', berisi: 'curvy, fuller build' };

const SUDUT_MUKA_TEKS: Record<SudutMuka, string> = {
  depan: 'facing the camera straight on with a neutral relaxed expression',
  serong_kiri: 'head turned about 35 degrees toward the left side of the picture (three-quarter view)',
  serong_kanan: 'head turned about 35 degrees toward the right side of the picture (three-quarter view)',
  samping_kiri: 'full side profile, looking toward the left side of the picture',
  samping_kanan: 'full side profile, looking toward the right side of the picture',
  dongak: 'chin slightly raised, face tilted up about 20 degrees',
  menunduk: 'face tilted down about 20 degrees, eyes looking slightly downward',
  senyum: 'facing the camera with a natural gentle smile',
};
const ARAH_BADAN_TEKS: Record<ArahBadan, string> = {
  depan: 'standing and facing the camera',
  serong_kiri: 'body turned about 45 degrees toward the left side of the picture',
  samping_kiri: 'side view, looking toward the left side of the picture',
  belakang_serong: 'seen from behind at about 45 degrees',
  belakang: 'seen directly from behind',
  samping_kanan: 'side view, looking toward the right side of the picture',
  serong_kanan: 'body turned about 45 degrees toward the right side of the picture',
  badan_penuh: 'relaxed standing pose facing the camera, the whole body from head to toe with both feet visible',
};

export const promptMuka = (k: Pick<Mt2Karakter, 'atribut'>, sudut: SudutMuka): string =>
  `Photorealistic studio portrait of the exact same person as in the reference photo: identity must match (face shape, eyes, nose, lips, skin tone). ${SUDUT_MUKA_TEKS[sudut]}. ${RAMBUT_TEKS[k.atribut.rambut]}.${k.atribut.catatan ? ` ${k.atribut.catatan}.` : ''} Head and shoulders, plain light grey seamless background, soft even studio lighting, sharp focus, natural skin texture. No text, no watermark.`;

export const promptBadan = (k: Pick<Mt2Karakter, 'atribut'>, arah: ArahBadan): string =>
  `Full-length photorealistic photo of the exact same person as in the reference pictures (identity must match the face). ${BENTUK_TEKS[k.atribut.bentuk]}, height about ${k.atribut.tinggi_cm} cm, ${RAMBUT_TEKS[k.atribut.rambut]}.${k.atribut.catatan ? ` ${k.atribut.catatan}.` : ''} Wearing a plain simple fitted neutral outfit (plain white t-shirt and plain light jeans) so the clothes can be swapped later. ${ARAH_BADAN_TEKS[arah]}. Whole body visible, plain light grey seamless background, soft even studio lighting. No text, no watermark.`;

// ------------------------------------------------------------------ routes

export const karakterRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/brand/:brand_id/karakter';
  const now = deps.now;

  const berkas = async (file: string, nama: string): Promise<Mt2Berkas | null> => {
    const bytes = await fsp.readFile(file).catch(() => null);
    if (!bytes) return null;
    const mime = mimeGambar(bytes) ?? 'image/png';
    return { name: `${nama}.${mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'}`, bytes, mime };
  };

  /** Read + write one karakter.json (serialised); 404 when the character is gone (a task finishing late). */
  const ubahK = (brandId: string, id: string, fn: (k: Mt2Karakter) => void): Promise<Mt2Karakter | null> =>
    ubahJson<Mt2Karakter | null>(fileKarakter(ws, brandId, id), null, (k) => {
      if (!k) throw new ApiError(404, 'NOT_FOUND', 'Karakter tidak ada');
      fn(k);
      k.updated_at = now();
      hitungKarakter(k);
    });

  /** An item left antre/membuat with no running task (restart / cancel) goes back: old picture stays 'siap', else 'gagal'. */
  const pulihkanMacet = (k: Mt2Karakter, dibatalkan = false): boolean => {
    let ubah = false;
    const cek = (g: Mt2Gambar, sasaran: string) => {
      if ((g.status === 'antre' || g.status === 'membuat') && !deps.antrean.sedangDibuat(sasaran)) {
        if (dibatalkan) {
          // Batalkan oleh tim bukan kegagalan: kembali seperti semula, tanpa pesan gagal.
          g.status = g.versi > 0 ? 'siap' : 'kosong';
          g.alasan = null;
          ubah = true;
          return;
        }
        g.status = g.versi > 0 ? 'siap' : 'gagal';
        g.alasan = g.versi > 0 ? 'Pembuatan ulang terhenti (dibatalkan atau server mulai ulang); gambar lama dipakai' : 'Pembuatan terhenti (dibatalkan atau server mulai ulang)';
        ubah = true;
      }
    };
    for (const s of SUDUT_MUKA) cek(k.muka[s], sasaranOf(k.karakter_id, 'muka', s));
    for (const a of ARAH_BADAN) cek(k.badan[a], sasaranOf(k.karakter_id, 'badan', a));
    return ubah;
  };

  const muat = async (brandId: string, id: string): Promise<Mt2Karakter> => {
    cekId(brandId, 'brand_id');
    cekId(id, 'karakter_id');
    let k = await bacaKarakter(ws, brandId, id);
    if (!k) throw new ApiError(404, 'NOT_FOUND', 'Karakter tidak ada');
    if (pulihkanMacet(structuredClone(k))) k = (await ubahK(brandId, id, (x) => void pulihkanMacet(x))) ?? k;
    // `dipakai` is derived from the projects (not a stored counter), so it is always current.
    return { ...k, dipakai: (await pemakaianBrand(ws, brandId)).karakter.get(id) ?? 0 };
  };

  const cekRevisi = (k: Mt2Karakter, expected: unknown) => {
    if (typeof expected !== 'number' || !Number.isInteger(expected)) throw bad('expected_revision wajib (angka)');
    if (expected !== k.revision) throw new ApiError(409, 'CONFLICT', 'Karakter sudah diubah orang lain. Muat ulang lalu coba lagi.');
  };

  const harusSetuju = (k: Mt2Karakter) => {
    if (!k.persetujuan_talent) throw bad('Talent belum setuju wajahnya dipakai. Centang persetujuan talent dulu.');
  };

  /** Picture engine: GPT Image when ready, else Nano Banana (backup). */
  const pilihMesin = async (): Promise<Mt2MesinGambar> => {
    const s = await deps.mesin.status();
    if (s.gpt_image) return 'gpt_image';
    if (s.nano_banana) return 'nano_banana';
    if (s.nano_9router) return 'nano_9router';
    throw bad('Belum ada kunci AI gambar yang siap. Isi di menu AI → Motion Transfer — Kunci API.');
  };

  const sudutDari = (bagian: BagianKarakter, sudut: unknown): string[] | null => {
    if (sudut === undefined) return null;
    const daftar: readonly string[] = bagian === 'muka' ? SUDUT_MUKA : ARAH_BADAN;
    if (!Array.isArray(sudut) || !sudut.length || sudut.length > daftar.length || !sudut.every((x) => typeof x === 'string' && daftar.includes(x))) throw bad(`sudut harus daftar dari: ${daftar.join(', ')}`);
    return daftar.filter((x) => sudut.includes(x)); // canonical order, no duplicates
  };

  /** What a "perkiraan" / "buat" would make. Same code for both, so the token binds to exactly this list. */
  async function rencana(brandId: string, id: string, body: Record<string, unknown>) {
    const k = await muat(brandId, id);
    harusSetuju(k);
    const bagian = cekBagian(body.bagian);
    const eksplisit = sudutDari(bagian, body.sudut);
    if (bagian === 'muka' && k.foto_asli.status !== 'siap') throw bad('Unggah foto muka dulu.');
    if (bagian === 'badan' && !SUDUT_MUKA.every((s) => k.muka[s].status === 'siap')) throw bad('Selesaikan dulu 8 sudut muka, baru bisa membuat badan.');
    const semua: readonly string[] = bagian === 'muka' ? SUDUT_MUKA : ARAH_BADAN;
    const gambarDari = (s: string): Mt2Gambar => (bagian === 'muka' ? k.muka[s as SudutMuka] : k.badan[s as ArahBadan]);
    let items: string[];
    if (eksplisit) {
      const sibuk = eksplisit.find((s) => deps.antrean.sedangDibuat(sasaranOf(id, bagian, s)));
      if (sibuk) throw new ApiError(409, 'BUSY', 'Sudut itu sedang dibuat. Tunggu selesai atau batalkan dulu.');
      items = eksplisit;
    } else items = semua.filter((s) => gambarDari(s).status !== 'siap' && !deps.antrean.sedangDibuat(sasaranOf(id, bagian, s)));
    if (!items.length) throw bad(bagian === 'muka' ? 'Semua sudut muka sudah ada atau sedang dibuat.' : 'Semua arah badan sudah ada atau sedang dibuat.');
    const mesin = await pilihMesin();
    const lingkup = { brand_id: brandId, karakter_id: id, bagian, items, mesin, ...(bagian === 'badan' ? { atribut: k.atribut } : {}) };
    return { k, bagian, items, mesin, lingkup };
  }

  const rincianOf = (bagian: BagianKarakter, n: number, mesin: Mt2MesinGambar) => `${n} ${bagian === 'muka' ? 'sudut muka' : 'arah badan'} = ${n} gambar dengan ${MT2_MESIN_GAMBAR_LABEL[mesin]}`;

  // ---- making one picture (one antrean task)

  const tulisHasil = async (brandId: string, id: string, bagian: BagianKarakter, sudut: string, ubah: (g: Mt2Gambar & { kemiripan?: number | null }) => void) =>
    ubahK(brandId, id, (k) => ubah((bagian === 'muka' ? k.muka[sudut as SudutMuka] : k.badan[sudut as ArahBadan]) as Mt2Gambar & { kemiripan?: number | null }));

  const kerjakan = (brandId: string, id: string, bagian: BagianKarakter, sudut: string, mesin: Mt2MesinGambar, harga: number | null) => async (signal: AbortSignal) => {
    const pulih = async (alasan: string, dibatalkan = false) =>
      tulisHasil(brandId, id, bagian, sudut, (g) => {
        if (dibatalkan) {
          // Batalkan oleh tim bukan kegagalan: kembali seperti semula (gambar lama tetap, atau kosong), tanpa pesan gagal.
          g.status = g.versi > 0 ? 'siap' : 'kosong';
          g.alasan = null;
          return;
        }
        g.status = g.versi > 0 ? 'siap' : 'gagal';
        g.alasan = g.versi > 0 ? `Buat ulang gagal: ${alasan}` : alasan;
      }).catch(() => undefined);
    try {
      const k = await bacaKarakter(ws, brandId, id);
      if (!k) throw new ApiError(404, 'NOT_FOUND', 'Karakter sudah dihapus');
      await tulisHasil(brandId, id, bagian, sudut, (g) => {
        g.status = 'membuat';
        g.alasan = null;
      });
      await deps.biaya.cekSatu(harga);
      // References, most important first: the original face, the front face, then the rest of what exists.
      const acuan: Mt2Berkas[] = [];
      const tambah = async (file: string, nama: string) => {
        const f = await berkas(file, nama);
        if (f) acuan.push(f);
      };
      if (bagian === 'muka') {
        await tambah(gambarKarakterPath(ws, brandId, id, 'asli'), 'foto-asli');
        if (sudut !== 'depan' && k.muka.depan.status === 'siap') await tambah(gambarKarakterPath(ws, brandId, id, 'muka', 'depan'), 'muka-depan');
      } else {
        await tambah(gambarKarakterPath(ws, brandId, id, 'muka', 'depan'), 'muka-depan');
        await tambah(gambarKarakterPath(ws, brandId, id, 'asli'), 'foto-asli');
        if (sudut !== 'depan' && k.badan.depan.status === 'siap') await tambah(gambarKarakterPath(ws, brandId, id, 'badan', 'depan'), 'badan-depan');
      }
      const prompt = bagian === 'muka' ? promptMuka(k, sudut as SudutMuka) : promptBadan(k, sudut as ArahBadan);
      let hasil;
      try {
        hasil = await deps.mesin.buatGambar({ mesin, prompt, acuan, ukuran: bagian === 'muka' ? '1024x1024' : '1024x1536', signal });
      } catch (e) {
        if (!(e instanceof Mt2MesinError && e.kind === 'batal')) await deps.biaya.catat({ jenis: bagian, project_id: null, brand_id: brandId, mesin, model: null, ok: false, biaya: 0 });
        throw e;
      }
      if (signal.aborted) {
        // Batalkan came too late to stop the call: it was paid for, but the team asked to stop, so the picture is not put in place.
        await deps.biaya.catat({ jenis: bagian, project_id: null, brand_id: brandId, mesin, model: hasil.model, ok: true, biaya: harga }).catch((e) => deps.onError?.(e));
        throw new Mt2MesinError('Dibatalkan', 'batal');
      }
      await simpanBerkas(gambarKarakterPath(ws, brandId, id, bagian, sudut as SudutMuka | ArahBadan), hasil.bytes);
      await deps.biaya.catat({ jenis: bagian, project_id: null, brand_id: brandId, mesin, model: hasil.model, ok: true, biaya: harga });
      const sidikAsli = bagian === 'muka' ? await sidikWajah((await fsp.readFile(gambarKarakterPath(ws, brandId, id, 'asli')).catch(() => Buffer.alloc(0)))) : null;
      const sidikIni = sidikAsli ? await sidikWajah(hasil.bytes) : null;
      const kemiripan = sidikAsli && sidikIni ? bandingkanSidik(sidikAsli, sidikIni) : null;
      await tulisHasil(brandId, id, bagian, sudut, (g) => {
        g.status = 'siap';
        g.sumber = 'mesin';
        g.mesin = mesin;
        g.model = hasil.model;
        g.versi += 1;
        g.alasan = null;
        g.diubah_at = now();
        if (bagian === 'muka') g.kemiripan = kemiripan;
      });
    } catch (e) {
      const batal = signal.aborted || (e instanceof Mt2MesinError && e.kind === 'batal');
      await pulih(batal ? 'Dibatalkan' : e instanceof ApiError || e instanceof Mt2MesinError ? e.message : 'Gagal karena kesalahan di server', batal);
      throw e;
    }
  };

  /** Likeness of every ready face angle against the (new) original photo. */
  async function hitungUlangKemiripan(brandId: string, id: string): Promise<void> {
    const asli = await fsp.readFile(gambarKarakterPath(ws, brandId, id, 'asli')).catch(() => null);
    const sidikAsli: Sidik | null = asli ? await sidikWajah(asli) : null;
    const nilai: Partial<Record<SudutMuka, number | null>> = {};
    for (const s of SUDUT_MUKA) {
      const bytes = await fsp.readFile(gambarKarakterPath(ws, brandId, id, 'muka', s)).catch(() => null);
      const sidik = bytes && sidikAsli ? await sidikWajah(bytes) : null;
      nilai[s] = sidik && sidikAsli ? bandingkanSidik(sidikAsli, sidik) : null;
    }
    await ubahK(brandId, id, (k) => {
      for (const s of SUDUT_MUKA) if (k.muka[s].status === 'siap') k.muka[s].kemiripan = nilai[s] ?? null;
    });
  }

  /** Put an uploaded picture into one slot (face photo, face angle or body direction). */
  async function ganti(ctx: { req: IncomingMessage; user: { email: string } | null }, brandId: string, id: string, bagian: 'asli' | BagianKarakter, sudut: string): Promise<Mt2Karakter> {
    const k = await muat(brandId, id);
    harusSetuju(k);
    const kunci = bagian === 'asli' ? null : (sudut as SudutMuka | ArahBadan);
    if (bagian !== 'asli' && deps.antrean.sedangDibuat(sasaranOf(id, bagian, sudut))) throw new ApiError(409, 'BUSY', 'Gambar itu sedang dibuat mesin. Tunggu selesai atau batalkan dulu.');
    const up = await bacaUnggahanGambar(ctx.req, deps.maxUploadBytes);
    const sebelum = bagian === 'asli' ? k.foto_asli : bagian === 'muka' ? k.muka[sudut as SudutMuka] : k.badan[sudut as ArahBadan];
    const dari = { sumber: sebelum.sumber, mesin: sebelum.mesin, model: sebelum.model, status: sebelum.status, ...(bagian === 'muka' ? { kemiripan: (sebelum as Mt2SudutMuka).kemiripan } : {}) };
    await simpanBerkas(bagian === 'asli' ? gambarKarakterPath(ws, brandId, id, 'asli') : gambarKarakterPath(ws, brandId, id, bagian, kunci as SudutMuka | ArahBadan), up.bytes);
    let kemiripan: number | null = null;
    if (bagian === 'muka') {
      const asli = await fsp.readFile(gambarKarakterPath(ws, brandId, id, 'asli')).catch(() => null);
      const sa = asli ? await sidikWajah(asli) : null;
      const si = sa ? await sidikWajah(up.bytes) : null;
      kemiripan = sa && si ? bandingkanSidik(sa, si) : null;
    }
    const hasil = await ubahK(brandId, id, (x) => {
      const g = (bagian === 'asli' ? x.foto_asli : bagian === 'muka' ? x.muka[sudut as SudutMuka] : x.badan[sudut as ArahBadan]) as Mt2Gambar & { kemiripan?: number | null };
      g.status = 'siap';
      g.sumber = 'manual';
      g.mesin = null;
      g.model = null;
      g.versi += 1;
      g.alasan = null;
      g.diubah_at = now();
      if (bagian === 'muka') g.kemiripan = kemiripan;
      x.revision += 1;
    });
    if (bagian === 'asli') await hitungUlangKemiripan(brandId, id);
    else await catatKeputusan(ws, { oleh: ctx.user?.email ?? null, project_id: null, brand_id: brandId, apa: `karakter.${bagian}.ganti`, sasaran: sasaranOf(id, bagian, sudut), dari, jadi: { sumber: 'manual', ...(bagian === 'muka' ? { kemiripan } : {}) }, skor: null });
    return (await bacaKarakter(ws, brandId, id)) ?? hasil!;
  }

  const cekSudutBagian = (bagian: string, sudut: string): 'asli' | BagianKarakter => {
    if (bagian === 'asli') return 'asli';
    if (bagian === 'muka' && (SUDUT_MUKA as readonly string[]).includes(sudut)) return 'muka';
    if (bagian === 'badan' && (ARAH_BADAN as readonly string[]).includes(sudut)) return 'badan';
    throw new ApiError(404, 'NOT_FOUND', 'Gambar karakter tidak dikenal');
  };

  return [
    {
      method: 'GET',
      path: b,
      handle: async ({ params }) => {
        const brandId = cekId(params.brand_id, 'brand_id');
        const daftar = await daftarKarakter(ws, brandId);
        const keluar: Mt2Karakter[] = [];
        for (const k of daftar) keluar.push(await muat(brandId, k.karakter_id));
        return { karakter: keluar.sort((a, c) => a.created_at - c.created_at) };
      },
    },
    {
      method: 'POST',
      path: b,
      handle: async ({ req, params }) => {
        const brandId = cekId(params.brand_id, 'brand_id');
        const body = await readJsonBody(req);
        onlyKeys(body, ['nama', 'persetujuan_talent', 'atribut']);
        const nama = typeof body.nama === 'string' ? body.nama.trim() : '';
        if (nama.length < 1 || nama.length > 80) throw bad('Nama karakter 1–80 karakter');
        if (body.persetujuan_talent !== true) throw bad('Karakter hanya boleh dibuat dari talent yang sudah setuju wajahnya dipakai. Centang persetujuan talent.');
        const atribut = cekAtribut(body.atribut, MT2_ATRIBUT_BAWAAN);
        if ((await daftarKarakter(ws, brandId)).length >= MT2_MAKS_KARAKTER) throw new ApiError(409, 'CONFLICT', `Maksimal ${MT2_MAKS_KARAKTER} karakter per brand`);
        const id = baruId('k', now());
        const t = now();
        const k: Mt2Karakter = {
          schema: 'mt2-karakter/1',
          karakter_id: id,
          brand_id: brandId,
          nama,
          persetujuan_talent: true,
          foto_asli: { ...MT2_GAMBAR_KOSONG },
          muka: kosongMuka(),
          badan: kosongBadan(),
          atribut,
          kemiripan_rata: null,
          status: 'draf',
          dipakai: 0,
          revision: 1,
          created_at: t,
          updated_at: t,
        };
        await ubahJson<Mt2Karakter | null>(fileKarakter(ws, brandId, id), null, () => k);
        return { karakter: k };
      },
    },
    { method: 'GET', path: `${b}/:karakter_id`, handle: async ({ params }) => ({ karakter: await muat(params.brand_id!, params.karakter_id!) }) },
    {
      method: 'POST',
      path: `${b}/:karakter_id/atur`,
      handle: async ({ req, params }) => {
        const brandId = params.brand_id!;
        const id = params.karakter_id!;
        const body = await readJsonBody(req);
        onlyKeys(body, ['expected_revision', 'nama', 'atribut', 'persetujuan_talent']);
        const k = await muat(brandId, id);
        cekRevisi(k, body.expected_revision);
        let nama: string | undefined;
        if (body.nama !== undefined) {
          nama = typeof body.nama === 'string' ? body.nama.trim() : '';
          if (nama.length < 1 || nama.length > 80) throw bad('Nama karakter 1–80 karakter');
        }
        const atribut = body.atribut === undefined ? undefined : cekAtribut(body.atribut, k.atribut);
        if (body.persetujuan_talent !== undefined && typeof body.persetujuan_talent !== 'boolean') throw bad('persetujuan_talent harus true atau false');
        const baru = await ubahK(brandId, id, (x) => {
          // Re-check inside the serialised update: another change may have come in meanwhile.
          cekRevisi(x, body.expected_revision);
          if (nama !== undefined) x.nama = nama;
          if (atribut) x.atribut = atribut;
          if (body.persetujuan_talent !== undefined) x.persetujuan_talent = body.persetujuan_talent as boolean;
          x.revision += 1;
        });
        return { karakter: baru };
      },
    },
    {
      method: 'POST',
      path: `${b}/:karakter_id/hapus`,
      handle: async ({ req, params }) => {
        const brandId = params.brand_id!;
        const id = params.karakter_id!;
        const body = await readJsonBody(req);
        onlyKeys(body, ['expected_revision']);
        const k = await muat(brandId, id);
        cekRevisi(k, body.expected_revision);
        if (k.dipakai > 0) throw new ApiError(409, 'CONFLICT', `Karakter ini dipakai ${k.dipakai} proyek. Lepas dari proyek dulu sebelum dihapus.`);
        deps.antrean.batalSemua({ brand_id: brandId, sasaranAwalan: `karakter/${id}/` });
        await fsp.rm(dirKarakter(ws, brandId, id), { recursive: true, force: true });
        return { ok: true };
      },
    },
    {
      method: 'POST',
      path: `${b}/:karakter_id/foto`,
      handle: async ({ req, params, user }) => ({ karakter: await ganti({ req, user }, params.brand_id!, params.karakter_id!, 'asli', 'asli') }),
    },
    {
      method: 'POST',
      path: `${b}/:karakter_id/perkiraan`,
      handle: async ({ req, params }) => {
        const body = await readJsonBody(req);
        onlyKeys(body, ['bagian', 'sudut']);
        const r = await rencana(params.brand_id!, params.karakter_id!, body);
        const perkiraan: Mt2Perkiraan = await deps.konfirmasi.terbit({ jenis: r.bagian, lingkup: r.lingkup, jumlah: r.items.length, rincian: rincianOf(r.bagian, r.items.length, r.mesin), mesin: r.mesin });
        return { perkiraan };
      },
    },
    {
      method: 'POST',
      path: `${b}/:karakter_id/buat`,
      handle: async ({ req, params, user }) => {
        const brandId = params.brand_id!;
        const id = params.karakter_id!;
        const body = await readJsonBody(req);
        onlyKeys(body, ['bagian', 'sudut', 'token']);
        // One at a time per character: two approvals for the same angle must not both pass the "already being made?" check before the first has queued its task (double payment).
        return kunciSatu(`karakter:${brandId}/${id}`, async () => {
          const r = await rencana(brandId, id, { bagian: body.bagian, sudut: body.sudut });
          // Approval check + queueing as one step for the whole server (the daily cap counts queued work).
          const tugas: Mt2Tugas[] = [];
          const karakter = await kunciBiaya(async () => {
            await deps.konfirmasi.pakai(body.token, r.bagian, r.lingkup);
            const harga = (await deps.mesin.harga()).per_gambar[r.mesin];
            // Mark + queue inside one serialised update: a concurrent read never sees an 'antre' item without its task.
            return ubahK(brandId, id, (x) => {
              for (const s of r.items) {
                const g = (r.bagian === 'muka' ? x.muka[s as SudutMuka] : x.badan[s as ArahBadan]) as Mt2Gambar;
                g.status = 'antre';
                g.alasan = null;
                const label = r.bagian === 'muka' ? `${x.nama} · muka ${SUDUT_MUKA_LABEL[s as SudutMuka]}` : `${x.nama} · badan ${ARAH_BADAN_LABEL[s as ArahBadan]}`;
                tugas.push(deps.antrean.tambah({ jenis: r.bagian, jalur: 'ai', project_id: null, brand_id: brandId, label, sasaran: sasaranOf(id, r.bagian, s), harga, jalan: kerjakan(brandId, id, r.bagian, s, r.mesin, harga) }));
              }
            });
          });
          // Redoing a picture that was ready = a correction the engine should learn from.
          if (Array.isArray(body.sudut))
            for (const s of r.items) {
              const lama = (r.bagian === 'muka' ? r.k.muka[s as SudutMuka] : r.k.badan[s as ArahBadan]) as Mt2Gambar & { kemiripan?: number | null };
              if (lama.status === 'siap') await catatKeputusan(ws, { oleh: user?.email ?? null, project_id: null, brand_id: brandId, apa: `karakter.${r.bagian}.ulang`, sasaran: sasaranOf(id, r.bagian, s), dari: { sumber: lama.sumber, mesin: lama.mesin, versi: lama.versi, ...(r.bagian === 'muka' ? { kemiripan: lama.kemiripan ?? null } : {}) }, jadi: null, skor: r.bagian === 'muka' ? (lama.kemiripan ?? null) : null });
            }
          return { karakter, tugas };
        });
      },
    },
    {
      method: 'POST',
      path: `${b}/:karakter_id/batal`,
      handle: async ({ req, params }) => {
        const brandId = params.brand_id!;
        const id = params.karakter_id!;
        onlyKeys(await readJsonBody(req), []);
        await muat(brandId, id);
        const dibatalkan = deps.antrean.batalSemua({ brand_id: brandId, sasaranAwalan: `karakter/${id}/` });
        // Yang masih antre tidak pernah jalan: kembalikan sekarang sebagai dibatalkan (bukan "terhenti"/gagal).
        await ubahK(brandId, id, (k) => void pulihkanMacet(k, true));
        return { karakter: await muat(brandId, id), dibatalkan };
      },
    },
    {
      method: 'GET',
      path: `${b}/:karakter_id/gambar/:bagian/:sudut`,
      handle: async ({ req, res, params }) => {
        const brandId = cekId(params.brand_id, 'brand_id');
        const id = cekId(params.karakter_id, 'karakter_id');
        const bagian = cekSudutBagian(params.bagian!, params.sudut!);
        const file = bagian === 'asli' ? gambarKarakterPath(ws, brandId, id, 'asli') : gambarKarakterPath(ws, brandId, id, bagian, params.sudut as SudutMuka | ArahBadan);
        return kirimBerkas(req, res, file);
      },
    },
    {
      method: 'POST',
      path: `${b}/:karakter_id/gambar/:bagian/:sudut`,
      handle: async ({ req, params, user }) => ({ karakter: await ganti({ req, user }, params.brand_id!, params.karakter_id!, cekSudutBagian(params.bagian!, params.sudut!), params.sudut!) }),
    },
  ];
};
