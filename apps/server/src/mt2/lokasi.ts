import { promises as fsp } from 'node:fs';
import type { Route } from '../app.js';
import type { Workspace } from '../core.js';
import { ApiError } from '../errors.js';
import { readJsonBody } from '../http.js';
import { onlyKeys } from '../routes.js';
import {
  type JenisLokasi,
  MT2_GAMBAR_KOSONG,
  MT2_LOKASI_PRESET,
  MT2_MAKS_LOKASI_PUSTAKA,
  MT2_MESIN_GAMBAR_LABEL,
  type Mt2Deps,
  type Mt2Gambar,
  type Mt2Lokasi,
  type Mt2LokasiTeks,
  type Mt2MesinGambar,
  Mt2MesinError,
  type Mt2PustakaLokasi,
  type Mt2Tugas,
} from './kontrak.js';
import { PUSTAKA_KOSONG, baruId, bacaPustakaLokasi, bacaUnggahanGambar, catatKeputusan, cekId, fileLokasi, gambarLokasiPath, kirimBerkas, kunciBiaya, kunciSatu, pemakaianBrand, simpanBerkas, ubahJson } from './simpan.js';

/**
 * Motion Transfer v2 step 3 — Pustaka Lokasi (team kunci-karakter-lokasi; PRD §4.3, DESAIN-TEKNIS §4.2).
 * Per brand: presets (MT2_LOKASI_PRESET, dalam/luar ruangan), made from the team's words, or an own
 * photo (free). Making pictures costs: konfirmasi.terbit('lokasi') then /buat with the token.
 * Writes ONLY lokasi.json + img/ of the brand (simpan.ts fileLokasi / gambarLokasiPath).
 * The library `revision` guards structure changes (add / rename / favourite / delete / replace);
 * a picture finishing in the background does not move it, so a rename never conflicts with a running job.
 */
const bad = (msg: string) => new ApiError(422, 'EDIT_INVALID', msg);
const MAKS_BARU_SEKALI = 20;
const sasaranOf = (lokasiId: string) => `lokasi/${lokasiId}`;
const JENIS: readonly JenisLokasi[] = ['dalam', 'luar'];

const cekJenis = (x: unknown): JenisLokasi => {
  if (!(JENIS as readonly unknown[]).includes(x)) throw bad('jenis harus dalam atau luar');
  return x as JenisLokasi;
};
const cekNama = (x: unknown): string => {
  const n = typeof x === 'string' ? x.trim() : '';
  if (n.length < 1 || n.length > 60) throw bad('Nama lokasi 1–60 karakter');
  return n;
};

/** The team's own words → the prompt for the picture engine (English is fine: never shown to the team). */
export const promptDariTeks = (jenis: JenisLokasi, teks: string): string =>
  `Photorealistic ${jenis === 'dalam' ? 'indoor' : 'outdoor'} location photo used as the background of a fashion video, described in Indonesian by the team: "${teks.trim()}". Vertical 9:16 photo, natural lighting, empty scene with no people, no text, no watermark.`;

export const lokasiRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/brand/:brand_id/lokasi';
  const now = deps.now;

  const ubahP = (brandId: string, fn: (p: Mt2PustakaLokasi) => void): Promise<Mt2PustakaLokasi> =>
    ubahJson<Mt2PustakaLokasi>(fileLokasi(ws, brandId), PUSTAKA_KOSONG(brandId), (p) => {
      fn(p);
    });

  /**
   * An item left antre/membuat with no running task (restart / cancel).
   * Cancelled by the team (`dibatalkan`) is not a failure: back to how it was (old picture stays, a brand-new entry disappears, no error text).
   * After a restart: old picture stays 'siap', else 'gagal'.
   */
  const pulihkanMacet = (p: Mt2PustakaLokasi, dibatalkan = false): boolean => {
    let ubah = false;
    for (const l of [...p.lokasi]) {
      const g = l.gambar;
      if ((g.status === 'antre' || g.status === 'membuat') && !deps.antrean.sedangDibuat(sasaranOf(l.lokasi_id))) {
        ubah = true;
        if (dibatalkan) {
          if (g.versi > 0) {
            g.status = 'siap';
            g.alasan = null;
          } else if (l.baru) {
            p.lokasi.splice(p.lokasi.indexOf(l), 1);
          } else {
            g.status = 'kosong';
            g.alasan = null;
          }
          delete l.baru;
          continue;
        }
        g.status = g.versi > 0 ? 'siap' : 'gagal';
        g.alasan = g.versi > 0 ? 'Pembuatan ulang terhenti (dibatalkan atau server mulai ulang); gambar lama dipakai' : 'Pembuatan terhenti (dibatalkan atau server mulai ulang)';
        delete l.baru;
      }
    }
    if (ubah) p.revision += 1;
    return ubah;
  };

  const muat = async (brandId: string): Promise<Mt2PustakaLokasi> => {
    cekId(brandId, 'brand_id');
    const p = await bacaPustakaLokasi(ws, brandId);
    if (pulihkanMacet(structuredClone(p))) return ubahP(brandId, (x) => void pulihkanMacet(x));
    return p;
  };

  /** How many projects use each location (derived, never stored), so the screen can switch the delete button off like for characters. */
  const denganPemakaian = async (brandId: string, p: Mt2PustakaLokasi): Promise<Mt2PustakaLokasi> => {
    const pakai = (await pemakaianBrand(ws, brandId)).lokasi;
    return { ...p, lokasi: p.lokasi.map((l) => ({ ...l, dipakai: pakai.get(l.lokasi_id) ?? 0 })) };
  };

  const cekRevisi = (p: Mt2PustakaLokasi, expected: unknown) => {
    if (typeof expected !== 'number' || !Number.isInteger(expected)) throw bad('expected_revision wajib (angka)');
    if (expected !== p.revision) throw new ApiError(409, 'CONFLICT', 'Pustaka lokasi sudah diubah orang lain. Muat ulang lalu coba lagi.');
  };
  const cari = (p: Mt2PustakaLokasi, id: string): Mt2Lokasi => {
    const l = p.lokasi.find((x) => x.lokasi_id === id);
    if (!l) throw new ApiError(404, 'NOT_FOUND', 'Lokasi tidak ada');
    return l;
  };

  const pilihMesin = async (): Promise<Mt2MesinGambar> => {
    const s = await deps.mesin.status();
    if (s.gpt_image) return 'gpt_image';
    if (s.nano_banana) return 'nano_banana';
    if (s.nano_9router) return 'nano_9router';
    throw bad('Belum ada kunci AI gambar yang siap. Isi di menu AI → Motion Transfer — Kunci API.');
  };

  const idList = (x: unknown, apa: string): string[] => {
    if (x === undefined) return [];
    if (!Array.isArray(x) || x.length > 80 || !x.every((v) => typeof v === 'string' && v.length <= 64)) throw bad(`${apa} harus daftar teks`);
    return [...new Set(x as string[])];
  };

  /** What a "perkiraan" / "buat" would make (same code for both, so the token binds to exactly this). */
  async function rencana(brandId: string, body: Record<string, unknown>) {
    const p = await muat(brandId);
    const presetMinta = idList(body.preset_ids, 'preset_ids');
    for (const id of presetMinta) if (!MT2_LOKASI_PRESET.some((x) => x.preset_id === id)) throw bad(`Lokasi bawaan "${id}" tidak dikenal`);
    const sudahAda = new Set(p.lokasi.filter((l) => l.asal === 'preset').map((l) => l.preset_id));
    const preset = MT2_LOKASI_PRESET.map((x) => x.preset_id).filter((id) => presetMinta.includes(id) && !sudahAda.has(id));
    if (presetMinta.length && !preset.length && body.teks === undefined && body.ulang_ids === undefined) throw bad('Lokasi bawaan yang dipilih sudah ada di pustaka. Pakai "buat ulang" kalau mau menggantinya.');

    let teks: Mt2LokasiTeks[] = [];
    if (body.teks !== undefined) {
      if (!Array.isArray(body.teks) || body.teks.length > MAKS_BARU_SEKALI) throw bad(`teks harus daftar (maks ${MAKS_BARU_SEKALI})`);
      teks = body.teks.map((t: unknown) => {
        if (!t || typeof t !== 'object' || Array.isArray(t)) throw bad('Tiap teks lokasi harus berisi nama, jenis, dan teks');
        const o = t as Record<string, unknown>;
        onlyKeys(o, ['nama', 'jenis', 'teks']);
        const kata = typeof o.teks === 'string' ? o.teks.trim() : '';
        if (kata.length < 3 || kata.length > 400) throw bad('Deskripsi lokasi 3–400 karakter');
        return { nama: cekNama(o.nama), jenis: cekJenis(o.jenis), teks: kata };
      });
    }

    const ulang = idList(body.ulang_ids, 'ulang_ids').sort();
    for (const id of ulang) {
      const l = cari(p, id);
      if (l.asal === 'upload') throw bad(`"${l.nama}" adalah foto sendiri, tidak bisa dibuat ulang oleh mesin. Ganti fotonya saja.`);
      if (deps.antrean.sedangDibuat(sasaranOf(id))) throw new ApiError(409, 'BUSY', `"${l.nama}" sedang dibuat. Tunggu selesai atau batalkan dulu.`);
    }

    const baru = preset.length + teks.length;
    const jumlah = baru + ulang.length;
    if (!jumlah) throw bad('Pilih lokasi bawaan, tulis deskripsi lokasi, atau pilih lokasi yang mau dibuat ulang.');
    if (jumlah > MAKS_BARU_SEKALI) throw bad(`Maksimal ${MAKS_BARU_SEKALI} lokasi sekali jalan`);
    if (p.lokasi.length + baru > MT2_MAKS_LOKASI_PUSTAKA) throw new ApiError(409, 'CONFLICT', `Pustaka lokasi penuh (maks ${MT2_MAKS_LOKASI_PUSTAKA}). Hapus yang tidak dipakai dulu.`);
    const mesin = await pilihMesin();
    const lingkup = { brand_id: brandId, preset, teks, ulang, mesin };
    const rincian = [preset.length ? `${preset.length} lokasi bawaan` : '', teks.length ? `${teks.length} dari tulisan` : '', ulang.length ? `${ulang.length} dibuat ulang` : ''].filter(Boolean).join(' + ');
    return { p, preset, teks, ulang, mesin, lingkup, jumlah, rincian: `${rincian} = ${jumlah} gambar dengan ${MT2_MESIN_GAMBAR_LABEL[mesin]}` };
  }

  const kerjakan = (brandId: string, lokasiId: string, mesin: Mt2MesinGambar, harga: number | null) => async (signal: AbortSignal) => {
    const tulis = (fn: (g: Mt2Gambar, l: Mt2Lokasi, p: Mt2PustakaLokasi) => void) =>
      ubahP(brandId, (p) => {
        const l = p.lokasi.find((x) => x.lokasi_id === lokasiId);
        if (!l) throw new ApiError(404, 'NOT_FOUND', 'Lokasi sudah dihapus');
        fn(l.gambar, l, p);
      });
    const pulih = (alasan: string, dibatalkan = false) =>
      tulis((g, l, p) => {
        if (dibatalkan) {
          // Batalkan oleh tim bukan kegagalan: gambar lama tetap, entri yang baru dibuat hilang lagi, tanpa pesan gagal.
          if (g.versi > 0) {
            g.status = 'siap';
            g.alasan = null;
          } else if (l.baru) {
            p.lokasi.splice(p.lokasi.indexOf(l), 1);
            p.revision += 1;
          } else {
            g.status = 'kosong';
            g.alasan = null;
          }
          delete l.baru;
          return;
        }
        g.status = g.versi > 0 ? 'siap' : 'gagal';
        g.alasan = g.versi > 0 ? `Buat ulang gagal: ${alasan}` : alasan;
        delete l.baru;
      }).catch(() => undefined);
    try {
      let prompt = '';
      await tulis((g) => {
        g.status = 'membuat';
        g.alasan = null;
      });
      prompt = cari(await bacaPustakaLokasi(ws, brandId), lokasiId).prompt;
      await deps.biaya.cekSatu(harga);
      let hasil;
      try {
        hasil = await deps.mesin.buatGambar({ mesin, prompt, acuan: [], ukuran: '1024x1536', signal });
      } catch (e) {
        if (!(e instanceof Mt2MesinError && e.kind === 'batal')) await deps.biaya.catat({ jenis: 'lokasi', project_id: null, brand_id: brandId, mesin, model: null, ok: false, biaya: 0 });
        throw e;
      }
      if (signal.aborted) {
        // Batalkan came too late to stop the call: it was paid for, but the team asked to stop, so the picture is not put in place.
        await deps.biaya.catat({ jenis: 'lokasi', project_id: null, brand_id: brandId, mesin, model: hasil.model, ok: true, biaya: harga }).catch((e) => deps.onError?.(e));
        throw new Mt2MesinError('Dibatalkan', 'batal');
      }
      await simpanBerkas(gambarLokasiPath(ws, brandId, lokasiId), hasil.bytes);
      await deps.biaya.catat({ jenis: 'lokasi', project_id: null, brand_id: brandId, mesin, model: hasil.model, ok: true, biaya: harga });
      await tulis((g, l) => {
        g.status = 'siap';
        g.sumber = 'mesin';
        g.mesin = mesin;
        g.model = hasil.model;
        g.versi += 1;
        g.alasan = null;
        g.diubah_at = now();
        delete l.baru;
      });
    } catch (e) {
      const batal = signal.aborted || (e instanceof Mt2MesinError && e.kind === 'batal');
      await pulih(batal ? 'Dibatalkan' : e instanceof ApiError || e instanceof Mt2MesinError ? e.message : 'Gagal karena kesalahan di server', batal);
      throw e;
    }
  };

  return [
    { method: 'GET', path: b, handle: async ({ params }) => ({ pustaka: await denganPemakaian(params.brand_id!, await muat(params.brand_id!)), preset: MT2_LOKASI_PRESET }) },
    {
      method: 'POST',
      path: `${b}/perkiraan`,
      handle: async ({ req, params }) => {
        const body = await readJsonBody(req);
        onlyKeys(body, ['preset_ids', 'teks', 'ulang_ids']);
        const r = await rencana(params.brand_id!, body);
        return { perkiraan: await deps.konfirmasi.terbit({ jenis: 'lokasi', lingkup: r.lingkup, jumlah: r.jumlah, rincian: r.rincian, mesin: r.mesin }) };
      },
    },
    {
      method: 'POST',
      path: `${b}/buat`,
      handle: async ({ req, params }) => {
        const brandId = params.brand_id!;
        const body = await readJsonBody(req);
        onlyKeys(body, ['preset_ids', 'teks', 'ulang_ids', 'token']);
        // One at a time per brand: two approvals for the same places must not both pass the "already there / being made?" check before the first has queued its tasks (double payment, twin library entries).
        return kunciSatu(`lokasi:${brandId}`, async () => {
          const r = await rencana(brandId, { preset_ids: body.preset_ids, teks: body.teks, ulang_ids: body.ulang_ids });
          const tugas: Mt2Tugas[] = [];
          // Approval check + queueing as one step for the whole server (the daily cap counts queued work).
          const pustaka = await kunciBiaya(async () => {
            await deps.konfirmasi.pakai(body.token, 'lokasi', r.lingkup);
            const harga = (await deps.mesin.harga()).per_gambar[r.mesin];
            // Entries + tasks in one serialised update: a concurrent read never sees an 'antre' entry without its task.
            return ubahP(brandId, (p) => {
              const antre = (l: Mt2Lokasi) => {
                l.gambar.status = 'antre';
                l.gambar.alasan = null;
                tugas.push(deps.antrean.tambah({ jenis: 'lokasi', jalur: 'ai', project_id: null, brand_id: brandId, label: `Lokasi · ${l.nama}`, sasaran: sasaranOf(l.lokasi_id), harga, jalan: kerjakan(brandId, l.lokasi_id, r.mesin, harga) }));
              };
              const t = now();
              for (const id of r.preset) {
                const pr = MT2_LOKASI_PRESET.find((x) => x.preset_id === id)!;
                const l: Mt2Lokasi = { lokasi_id: baruId('l', t), nama: pr.nama, jenis: pr.jenis, asal: 'preset', preset_id: pr.preset_id, prompt: pr.prompt, gambar: { ...MT2_GAMBAR_KOSONG }, favorit: false, created_at: t, baru: true };
                p.lokasi.push(l);
                antre(l);
              }
              for (const x of r.teks) {
                const l: Mt2Lokasi = { lokasi_id: baruId('l', t), nama: x.nama, jenis: x.jenis, asal: 'teks', preset_id: null, prompt: promptDariTeks(x.jenis, x.teks), gambar: { ...MT2_GAMBAR_KOSONG }, favorit: false, created_at: t, baru: true };
                p.lokasi.push(l);
                antre(l);
              }
              for (const id of r.ulang) antre(cari(p, id));
              p.revision += 1;
            });
          });
          return { pustaka: await denganPemakaian(brandId, pustaka), tugas };
        });
      },
    },
    {
      method: 'POST',
      path: `${b}/batal`,
      handle: async ({ req, params }) => {
        const brandId = params.brand_id!;
        onlyKeys(await readJsonBody(req), []);
        await muat(brandId);
        const dibatalkan = deps.antrean.batalSemua({ brand_id: brandId, jenis: 'lokasi' });
        // Yang masih antre tidak pernah jalan: kembalikan sekarang sebagai dibatalkan (bukan "terhenti"/gagal).
        await ubahP(brandId, (p) => void pulihkanMacet(p, true));
        return { pustaka: await denganPemakaian(brandId, await muat(brandId)), dibatalkan };
      },
    },
    {
      // Own photo: free, no confirmation. ?nama=&jenis=dalam|luar
      method: 'POST',
      path: `${b}/unggah`,
      handle: async ({ req, params, url }) => {
        const brandId = cekId(params.brand_id, 'brand_id');
        const jenis = url.searchParams.get('jenis') === null ? 'dalam' : cekJenis(url.searchParams.get('jenis'));
        const namaQuery = url.searchParams.get('nama');
        if (namaQuery !== null) cekNama(namaQuery);
        if ((await muat(brandId)).lokasi.length >= MT2_MAKS_LOKASI_PUSTAKA) throw new ApiError(409, 'CONFLICT', `Pustaka lokasi penuh (maks ${MT2_MAKS_LOKASI_PUSTAKA}). Hapus yang tidak dipakai dulu.`);
        const up = await bacaUnggahanGambar(req, deps.maxUploadBytes);
        const nama = namaQuery !== null ? cekNama(namaQuery) : cekNama(up.nama.replace(/\.[A-Za-z0-9]{2,5}$/, '') || 'Lokasi sendiri');
        const t = now();
        const id = baruId('l', t);
        await simpanBerkas(gambarLokasiPath(ws, brandId, id), up.bytes);
        const pustaka = await ubahP(brandId, (p) => {
          p.lokasi.push({ lokasi_id: id, nama, jenis, asal: 'upload', preset_id: null, prompt: '', gambar: { ...MT2_GAMBAR_KOSONG, status: 'siap', sumber: 'manual', versi: 1, diubah_at: t }, favorit: false, created_at: t });
          p.revision += 1;
        });
        return { pustaka: await denganPemakaian(brandId, pustaka) };
      },
    },
    {
      method: 'POST',
      path: `${b}/:lokasi_id/atur`,
      handle: async ({ req, params }) => {
        const brandId = cekId(params.brand_id, 'brand_id');
        const id = params.lokasi_id!;
        const body = await readJsonBody(req);
        onlyKeys(body, ['expected_revision', 'nama', 'jenis', 'favorit']);
        const nama = body.nama === undefined ? undefined : cekNama(body.nama);
        const jenis = body.jenis === undefined ? undefined : cekJenis(body.jenis);
        if (body.favorit !== undefined && typeof body.favorit !== 'boolean') throw bad('favorit harus true atau false');
        cari(await muat(brandId), id);
        const pustaka = await ubahP(brandId, (p) => {
          cekRevisi(p, body.expected_revision);
          const l = cari(p, id);
          if (nama !== undefined) l.nama = nama;
          if (jenis !== undefined) l.jenis = jenis;
          if (body.favorit !== undefined) l.favorit = body.favorit as boolean;
          p.revision += 1;
        });
        return { pustaka: await denganPemakaian(brandId, pustaka) };
      },
    },
    {
      method: 'POST',
      path: `${b}/:lokasi_id/hapus`,
      handle: async ({ req, params }) => {
        const brandId = cekId(params.brand_id, 'brand_id');
        const id = cekId(params.lokasi_id, 'lokasi_id');
        const body = await readJsonBody(req);
        onlyKeys(body, ['expected_revision']);
        const lama = cari(await muat(brandId), id);
        const pakai = (await pemakaianBrand(ws, brandId)).lokasi.get(id) ?? 0;
        if (pakai > 0) throw new ApiError(409, 'CONFLICT', `Lokasi "${lama.nama}" dipakai ${pakai} proyek. Lepas dari proyek dulu sebelum dihapus.`);
        deps.antrean.batalSemua({ brand_id: brandId, jenis: 'lokasi', sasaranAwalan: sasaranOf(id) });
        const pustaka = await ubahP(brandId, (p) => {
          cekRevisi(p, body.expected_revision);
          cari(p, id);
          p.lokasi = p.lokasi.filter((l) => l.lokasi_id !== id);
          p.revision += 1;
        });
        await fsp.rm(gambarLokasiPath(ws, brandId, id), { force: true });
        return { pustaka: await denganPemakaian(brandId, pustaka) };
      },
    },
    {
      method: 'GET',
      path: `${b}/:lokasi_id/gambar`,
      handle: async ({ req, res, params }) => kirimBerkas(req, res, gambarLokasiPath(ws, cekId(params.brand_id, 'brand_id'), params.lokasi_id!)),
    },
    {
      method: 'POST',
      path: `${b}/:lokasi_id/gambar`,
      handle: async ({ req, params, user }) => {
        const brandId = cekId(params.brand_id, 'brand_id');
        const id = cekId(params.lokasi_id, 'lokasi_id');
        const lama = cari(await muat(brandId), id);
        if (deps.antrean.sedangDibuat(sasaranOf(id))) throw new ApiError(409, 'BUSY', 'Gambar itu sedang dibuat mesin. Tunggu selesai atau batalkan dulu.');
        const up = await bacaUnggahanGambar(req, deps.maxUploadBytes);
        const dari = { sumber: lama.gambar.sumber, mesin: lama.gambar.mesin, model: lama.gambar.model, status: lama.gambar.status };
        await simpanBerkas(gambarLokasiPath(ws, brandId, id), up.bytes);
        const pustaka = await ubahP(brandId, (p) => {
          const g = cari(p, id).gambar;
          g.status = 'siap';
          g.sumber = 'manual';
          g.mesin = null;
          g.model = null;
          g.versi += 1;
          g.alasan = null;
          g.diubah_at = now();
          p.revision += 1;
        });
        await catatKeputusan(ws, { oleh: user?.email ?? null, project_id: null, brand_id: brandId, apa: 'lokasi.ganti', sasaran: sasaranOf(id), dari, jadi: { sumber: 'manual' }, skor: null });
        return { pustaka: await denganPemakaian(brandId, pustaka) };
      },
    },
  ];
};
