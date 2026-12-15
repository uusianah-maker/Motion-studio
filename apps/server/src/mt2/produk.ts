import { promises as fsp } from 'node:fs';
import type { Route } from '../app.js';
import { type Workspace, readKatalog } from '../core.js';
import { ApiError } from '../errors.js';
import { readJsonBody } from '../http.js';
import { onlyKeys } from '../routes.js';
import { MT2_MAKS_PRODUK, type Mt2Deps, type Mt2JenisProduk, type Mt2Produk } from './kontrak.js';
import { analisaGambar, kenaliProduk } from './lokal/produk.js';
import { bacaProduk, bacaUnggahanGambar, baruId, catatKeputusan, cekId, fileProyek, gambarProdukPath, kirimBerkas, mimeGambar, simpanBerkas, ubahJson } from './simpan.js';
import { bungkusStorage, denganBerkasMedia, muatInti, olehDari, periksaMedia, susunProyekView } from './tampilan.js';
import { sesuaikanVariasi, variasiBerhasilDipakai } from './variasi.js';

/**
 * Motion Transfer v2 step 4a — Produk (team produk-variasi-adegan; PRD §4.4, DESAIN-TEKNIS §4.4).
 * Many product photos (upload, max MT2_MAKS_PRODUK) or from the Brand Kit katalog (core readKatalog:
 * its jenis atasan/bawahan is trusted, yakin 1). Upload: guess jenis locally (file name words +
 * picture shape / colour split), yakin 0–1; the team fixes it (jenis_sumber 'manual', catatKeputusan
 * "produk.jenis"). warna_utama measured locally. Writes ONLY produk.json + produk/*.img.
 */

const JENIS: readonly Mt2JenisProduk[] = ['atasan', 'bawahan', 'terusan', 'lain'];
const PENUH = `Maksimal ${MT2_MAKS_PRODUK} produk per proyek. Hapus yang tidak dipakai dulu.`;
const nomorV = (id: string) => `Variasi ${id.slice(1)}`;
const bad = (m: string) => new ApiError(400, 'BAD_REQUEST', m);

/** "Kemeja-putih_01.jpg" → "Kemeja putih 01" (a readable name from the file name). */
const namaDariFile = (f: string, no: number): string => {
  const dasar = f.replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return !dasar || dasar.toLowerCase() === 'gambar' || dasar.toLowerCase() === 'berkas' ? `Produk ${no}` : dasar;
};

const GAMBAR_SIAP = (now: number): Mt2Produk['gambar'] => ({ status: 'siap', sumber: 'manual', mesin: null, model: null, versi: 1, alasan: null, diubah_at: now });

export const produkRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/proyek/:project_id/produk';
  const jawab = async (pid: string) => ({ proyek: await susunProyekView(ws, pid, deps.antrean) });

  /** Add one product row (and its picture) — the 20-product cap is checked inside the lock. */
  const tambahProduk = async (pid: string, p: Mt2Produk, bytes: Buffer): Promise<void> => {
    const file = gambarProdukPath(ws, pid, p.produk_id);
    await simpanBerkas(file, bytes);
    try {
      await ubahJson<Mt2Produk[]>(fileProyek(ws, pid, 'produk'), [], (daftar) => {
        if (daftar.length >= MT2_MAKS_PRODUK) throw new ApiError(422, 'EDIT_INVALID', PENUH);
        daftar.push(p);
      });
    } catch (e) {
      await fsp.rm(file, { force: true }).catch(() => undefined);
      throw e;
    }
  };

  return [
    {
      method: 'POST',
      path: `${b}/unggah`,
      handle: async ({ params, req }) => {
        const pid = params.project_id!;
        await muatInti(ws, pid);
        const up = await bacaUnggahanGambar(req, deps.maxUploadBytes);
        const sudah = await bacaProduk(ws, pid);
        if (sudah.length >= MT2_MAKS_PRODUK) throw new ApiError(422, 'EDIT_INVALID', PENUH);
        const tebak = await kenaliProduk(up.nama, up.bytes);
        const now = deps.now();
        await tambahProduk(
          pid,
          {
            produk_id: baruId('pr', now),
            nama: namaDariFile(up.nama, sudah.length + 1),
            jenis: tebak.jenis,
            jenis_sumber: 'mesin',
            yakin: tebak.yakin,
            asal: 'upload',
            katalog: null,
            warna_utama: tebak.warna_utama,
            gambar: GAMBAR_SIAP(now),
            created_at: now,
          },
          up.bytes,
        );
        return jawab(pid);
      },
    },
    {
      method: 'POST',
      path: `${b}/katalog`,
      handle: async ({ params, req }) => {
        const pid = params.project_id!;
        const inti = await muatInti(ws, pid);
        const body = await readJsonBody(req);
        onlyKeys(body, ['produk_id', 'warna_id']);
        if (typeof body.produk_id !== 'string' || typeof body.warna_id !== 'string') throw bad('produk_id dan warna_id wajib');
        const kat = await bungkusStorage(() => readKatalog(ws, inti.brand_id));
        const kp = kat.produk.find((x) => x.id === body.produk_id);
        const warna = kp?.warna.find((w) => w.id === body.warna_id);
        if (!kp || !warna) throw new ApiError(404, 'NOT_FOUND', 'Produk atau warna tidak ada di katalog Brand Kit');
        const sudah = await bacaProduk(ws, pid);
        if (sudah.some((x) => x.katalog?.produk_id === kp.id && x.katalog.warna_id === warna.id)) throw new ApiError(409, 'CONFLICT', 'Produk ini sudah ada di proyek');
        if (sudah.length >= MT2_MAKS_PRODUK) throw new ApiError(422, 'EDIT_INVALID', PENUH);
        await periksaMedia(ws, warna.ref);
        const bytes = await denganBerkasMedia(ws, warna.ref, async (abs) => {
          const st = await fsp.stat(abs);
          if (st.size > deps.maxUploadBytes) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Foto katalog terlalu besar');
          return fsp.readFile(abs);
        });
        if (!mimeGambar(bytes)) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Foto katalog harus PNG, JPG, atau WebP');
        const a = await analisaGambar(bytes).catch(() => null);
        const now = deps.now();
        await tambahProduk(
          pid,
          {
            produk_id: baruId('pr', now),
            nama: `${kp.nama} · ${warna.nama}`.slice(0, 80),
            jenis: kp.jenis,
            // The Brand Kit label was written by the team: trusted like a manual choice.
            jenis_sumber: 'manual',
            yakin: 1,
            asal: 'katalog',
            katalog: { produk_id: kp.id, warna_id: warna.id },
            warna_utama: a?.warna ?? null,
            gambar: GAMBAR_SIAP(now),
            created_at: now,
          },
          bytes,
        );
        return jawab(pid);
      },
    },
    {
      method: 'POST',
      path: `${b}/:produk_id/atur`,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const produkId = cekId(ctx.params.produk_id, 'produk_id');
        const inti = await muatInti(ws, pid);
        const body = await readJsonBody(ctx.req);
        onlyKeys(body, ['jenis', 'nama']);
        if (body.jenis === undefined && body.nama === undefined) throw bad('Isi jenis atau nama');
        if (body.jenis !== undefined && !JENIS.includes(body.jenis as Mt2JenisProduk)) throw bad('Jenis produk: atasan, bawahan, terusan, atau lain');
        const nama = body.nama === undefined ? undefined : typeof body.nama === 'string' ? body.nama.trim() : '';
        if (nama !== undefined && (!nama || nama.length > 80)) throw bad('Nama produk wajib diisi (maksimal 80 huruf)');
        let jenisBerubah = false;
        if (body.jenis !== undefined) {
          const sekarang = (await bacaProduk(ws, pid)).find((x) => x.produk_id === produkId);
          if (sekarang && sekarang.jenis !== body.jenis) {
            const { jadi, berjalan } = await variasiBerhasilDipakai(ws, deps, pid, produkId, body.jenis as Mt2JenisProduk);
            if (berjalan.length > 0) throw new ApiError(409, 'BUSY', `Produk "${sekarang.nama}" sedang dipakai variasi yang gambar atau videonya masih dibuat (${berjalan.map(nomorV).join(', ')}) dan biayanya sudah ditagih. Tunggu selesai atau batalkan dulu, baru jenisnya boleh diganti.`);
            const pakai = jadi;
            if (pakai.length > 0) throw new ApiError(409, 'CONFLICT', `Produk "${sekarang.nama}" sudah dipakai variasi yang gambar atau videonya sudah jadi (${pakai.map(nomorV).join(', ')}). Mengganti jenisnya membuat variasi itu tidak cocok lagi dan hasilnya hilang, jadi jenisnya dibiarkan seperti sekarang.`);
          }
        }
        let dari: { jenis: Mt2JenisProduk; jenis_sumber: Mt2Produk['jenis_sumber']; yakin: number } | null = null;
        await ubahJson<Mt2Produk[]>(fileProyek(ws, pid, 'produk'), [], (daftar) => {
          const p = daftar.find((x) => x.produk_id === produkId);
          if (!p) throw new ApiError(404, 'NOT_FOUND', 'Produk tidak ada');
          if (nama !== undefined) p.nama = nama;
          if (body.jenis !== undefined) {
            const jenis = body.jenis as Mt2JenisProduk;
            if (jenis !== p.jenis || p.jenis_sumber !== 'manual') dari = { jenis: p.jenis, jenis_sumber: p.jenis_sumber, yakin: p.yakin };
            jenisBerubah = jenis !== p.jenis;
            p.jenis = jenis;
            p.jenis_sumber = 'manual';
            p.yakin = 1;
          }
        });
        if (dari) await catatKeputusan(ws, { oleh: olehDari(ctx), project_id: pid, brand_id: inti.brand_id, apa: 'produk.jenis', sasaran: produkId, dari, jadi: { jenis: body.jenis, jenis_sumber: 'manual' }, skor: null });
        if (jenisBerubah) await sesuaikanVariasi(ws, deps, pid);
        return jawab(pid);
      },
    },
    {
      method: 'POST',
      path: `${b}/:produk_id/hapus`,
      handle: async ({ params, req }) => {
        const pid = params.project_id!;
        const produkId = cekId(params.produk_id, 'produk_id');
        await muatInti(ws, pid);
        await readJsonBody(req);
        const ada = (await bacaProduk(ws, pid)).find((x) => x.produk_id === produkId);
        if (!ada) throw new ApiError(404, 'NOT_FOUND', 'Produk tidak ada');
        const { jadi, berjalan } = await variasiBerhasilDipakai(ws, deps, pid, produkId, null);
        if (berjalan.length > 0) throw new ApiError(409, 'BUSY', `Produk "${ada.nama}" sedang dipakai variasi yang gambar atau videonya masih dibuat (${berjalan.map(nomorV).join(', ')}) dan biayanya sudah ditagih. Tunggu selesai atau batalkan dulu, baru produknya boleh dibuang.`);
        const pakai = jadi;
        if (pakai.length > 0) throw new ApiError(409, 'CONFLICT', `Produk "${ada.nama}" sudah dipakai variasi yang gambar atau videonya sudah jadi (${pakai.map(nomorV).join(', ')}). Produk ini dibiarkan supaya hasilnya tidak hilang. Kalau variasinya tidak dipakai lagi, cukup hilangkan centangnya di langkah 4.`);
        await ubahJson<Mt2Produk[]>(fileProyek(ws, pid, 'produk'), [], (daftar) => {
          const i = daftar.findIndex((x) => x.produk_id === produkId);
          if (i < 0) throw new ApiError(404, 'NOT_FOUND', 'Produk tidak ada');
          daftar.splice(i, 1);
        });
        await fsp.rm(gambarProdukPath(ws, pid, produkId), { force: true });
        await sesuaikanVariasi(ws, deps, pid);
        return jawab(pid);
      },
    },
    {
      method: 'GET',
      path: `${b}/:produk_id/gambar`,
      handle: async ({ params, req, res }) => {
        const pid = params.project_id!;
        const produkId = cekId(params.produk_id, 'produk_id');
        await muatInti(ws, pid);
        if (!(await bacaProduk(ws, pid)).some((x) => x.produk_id === produkId)) throw new ApiError(404, 'NOT_FOUND', 'Produk tidak ada');
        return kirimBerkas(req, res, gambarProdukPath(ws, pid, produkId));
      },
    },
  ];
};
