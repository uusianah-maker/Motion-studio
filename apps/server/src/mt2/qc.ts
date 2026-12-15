import { promises as fsp } from 'node:fs';
import type { Route } from '../app.js';
import { type Workspace, readTransferView } from '../core.js';
import { ApiError } from '../errors.js';
import { probeFile } from '../../../../packages/core/dist/storage/probe.js';
import { bodyJson, pilihanDariBody, sedangJalan, urutItem, wajibInti } from './gerak.js';
import { type Mt2Deps, type Mt2Keputusan, type Mt2Potongan, type Mt2Qc, MT2_NILAI_QC, SUDUT_MUKA, VARIASI_ID_RE, KUNCI_ADEGAN_RE } from './kontrak.js';
import {
  type Bingkai,
  ambilBingkai,
  ambilJpeg,
  bingkaiDariGambar,
  denganBerkasMedia,
  folderKerja,
  nilaiBersih,
  nilaiLokasi,
  nilaiProduk,
} from './lokal/qc.js';
import { nilaiGerak, kurvaGerak } from './lokal/qcGerak.js';
import { nilaiWajah } from './lokal/qcWajah.js';
import {
  type Mt2QcEntri,
  type Mt2QcFile,
  bacaKarakter,
  bacaPotongan,
  bacaProduk,
  bacaVariasi,
  catatKeputusan,
  fileProyek,
  gambarKarakterPath,
  gambarLokasiPath,
  klipPath,
  mimeGambar,
  sasaranItem,
  ubahJson,
} from './simpan.js';
import { susunProyekView } from './tampilan.js';

/**
 * Motion Transfer v2 step 7 — Cek Mutu (team gerak-qc-gabung; PRD §6, DESAIN-TEKNIS §4.9).
 * Score 0–100 per clip from 5 values (wajah, produk, gerak, bersih, lokasi), local methods first
 * (FFmpeg frames + pixel statistics), optional text-AI judge (mesin.penilai) when its slot works.
 * Never rejects by itself. Decisions setuju / ulang / ganti are recorded (catatKeputusan "qc.*").
 * Writes ONLY qc.json. An entry belongs to ONE clip version: a newer clip ignores it.
 */

const LEBAR = 108;
const TINGGI = 192;
const JUMLAH_BINGKAI = 17;
const rata = (a: number[]) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);

/** Score one clip now (local methods + optional judge). Throws when the clip is not there. */
export async function nilaiKlip(ws: Workspace, deps: Mt2Deps, projectId: string, variasiId: string, kunci: string, signal?: AbortSignal): Promise<{ versi: number; qc: Mt2Qc }> {
  const inti = await wajibInti(ws, projectId);
  const pot = (await bacaPotongan(ws, projectId)).find((p) => p.variasi_id === variasiId && p.kunci === kunci);
  if (!pot || pot.status !== 'siap') throw new ApiError(409, 'PRECONDITION', 'Potongan ini belum siap dinilai');
  const file = klipPath(ws, projectId, variasiId, kunci);
  if (!(await fsp.stat(file).then((s) => s.isFile(), () => false))) throw new ApiError(404, 'NOT_FOUND', 'File potongan tidak ada');
  const variasi = (await bacaVariasi(ws, projectId)).find((v) => v.variasi_id === variasiId);
  const produk = await bacaProduk(ws, projectId);
  const kerja = await folderKerja(deps.tmpDir);
  const sg = signal ? { signal } : {};
  try {
    const detik = pot.durasi ?? ((await probeFile(file))?.duration_ms ?? 2000) / 1000;
    const klip = await ambilBingkai(file, { jumlah: JUMLAH_BINGKAI, durasi: detik, w: LEBAR, h: TINGGI, dir: kerja.dir, ...sg });

    // wajah: the character's face pictures
    const foto: Bingkai[] = [];
    if (variasi) {
      const k = await bacaKarakter(ws, inti.brand_id, variasi.karakter_id).catch(() => null);
      if (k) {
        const sumber: { status: string; file: string }[] = [{ status: k.foto_asli.status, file: gambarKarakterPath(ws, inti.brand_id, k.karakter_id, 'asli') }, ...SUDUT_MUKA.map((s) => ({ status: k.muka[s].status, file: gambarKarakterPath(ws, inti.brand_id, k.karakter_id, 'muka', s) }))];
        for (const s of sumber) {
          if (s.status !== 'siap') continue;
          const b = await fsp.readFile(s.file).catch(() => null);
          const mime = b ? mimeGambar(b) : null;
          if (!b || !mime) continue;
          const g = await bingkaiDariGambar(b, mime, { w: 96, h: 96, dir: kerja.dir, ...sg }).catch(() => null);
          if (g) foto.push(g);
        }
      }
    }
    const wajah = nilaiWajah(klip, foto);

    // produk: colours of the chosen products
    const target: { bagian: 'atasan' | 'bawahan' | 'utuh'; hex: string | null; nama: string }[] = [];
    if (variasi) {
      const cari = (id: string | null) => (id ? produk.find((p) => p.produk_id === id) : undefined);
      const a = cari(variasi.atasan_id);
      const bw = cari(variasi.bawahan_id);
      const l = cari(variasi.lain_id);
      if (a) target.push({ bagian: 'atasan', hex: a.warna_utama, nama: a.nama });
      if (bw) target.push({ bagian: 'bawahan', hex: bw.warna_utama, nama: bw.nama });
      if (l) target.push({ bagian: 'utuh', hex: l.warna_utama, nama: l.nama });
    }
    const hasilProduk = nilaiProduk(klip, target);

    // lokasi: the location picture
    let gLokasi: Bingkai | null = null;
    if (variasi) {
      const b = await fsp.readFile(gambarLokasiPath(ws, inti.brand_id, variasi.lokasi_id)).catch(() => null);
      const mime = b ? mimeGambar(b) : null;
      if (b && mime) gLokasi = await bingkaiDariGambar(b, mime, { w: LEBAR, h: TINGGI, dir: kerja.dir, ...sg }).catch(() => null);
    }
    const hasilLokasi = nilaiLokasi(klip, gLokasi);

    // gerak: the same span of the reference video
    let kurvaContoh: number[] | null = null;
    if (inti.referensi && inti.transfer_job_id) {
      try {
        const scene = (await readTransferView(ws, projectId, inti.transfer_job_id)).adegan.find((s) => s.id === pot.adegan_id);
        if (scene && scene.sampai > scene.dari) {
          const span = scene.sampai - scene.dari;
          const frames = await denganBerkasMedia(ws, inti.referensi, (abs) => ambilBingkai(abs, { jumlah: JUMLAH_BINGKAI, durasi: span, dari: scene.dari, w: LEBAR, h: TINGGI, dir: kerja.dir, ...sg }));
          kurvaContoh = kurvaGerak(frames);
        }
      } catch (e) {
        if (signal?.aborted) throw e;
        kurvaContoh = null;
      }
    }
    const hasilGerak = nilaiGerak(kurvaGerak(klip), kurvaContoh);

    // bersih: local, plus the optional judge
    const hasilBersih = nilaiBersih(klip);
    let cara: Mt2Qc['cara'] = 'lokal';
    let bersih = hasilBersih.skor;
    const alasanBersih = [...hasilBersih.alasan];
    if ((await deps.mesin.status().catch(() => null))?.penilai) {
      try {
        const jpg = await ambilJpeg(file, { jumlah: 3, durasi: detik, dir: kerja.dir, ...sg });
        const frames = jpg.map((bytes, i) => ({ name: `bingkai-${i + 1}.jpg`, bytes, mime: 'image/jpeg' }));
        const j = frames.length ? await deps.mesin.penilai({ frames, konteks: 'Klip iklan fashion 9:16 dari satu gambar yang digerakkan. Nilai kebersihan gambar: tidak ada wajah/tangan rusak, kedipan, atau lompatan.', ...(signal ? { signal } : {}) }) : null;
        if (j && Number.isFinite(j.skor)) {
          const sk = Math.min(100, Math.max(0, Math.round(j.skor)));
          bersih = Math.round((hasilBersih.skor + sk) / 2);
          cara = 'lokal+ai';
          if (sk < 80 && j.alasan) alasanBersih.push(`Penilai AI: ${String(j.alasan).slice(0, 160)}`);
        }
      } catch (e) {
        if (signal?.aborted) throw e;
        deps.onError?.(e);
      }
    }

    const nilai = { wajah: wajah.skor, produk: hasilProduk.skor, gerak: hasilGerak.skor, bersih, lokasi: hasilLokasi.skor };
    const alasan = [...(nilai.wajah < 80 ? wajah.alasan : []), ...(nilai.produk < 80 ? hasilProduk.alasan : []), ...(nilai.gerak < 80 ? hasilGerak.alasan : []), ...(nilai.bersih < 80 ? alasanBersih : []), ...(nilai.lokasi < 80 ? hasilLokasi.alasan : [])];
    const total = rata(MT2_NILAI_QC.map((k) => nilai[k]));
    return { versi: pot.versi, qc: { total, nilai, alasan, cara, dinilai_at: deps.now() } };
  } finally {
    await kerja.selesai();
  }
}

/** Write a score for clip version `versi`; dropped when the clip got a newer version meanwhile. */
async function simpanNilai(ws: Workspace, deps: Mt2Deps, projectId: string, variasiId: string, kunci: string, versi: number, qc: Mt2Qc): Promise<boolean> {
  const sekarang = (await bacaPotongan(ws, projectId)).find((p) => p.variasi_id === variasiId && p.kunci === kunci);
  if (!sekarang || sekarang.versi !== versi || sekarang.status !== 'siap') return false;
  await ubahJson<Mt2QcFile>(fileProyek(ws, projectId, 'qc'), {}, (f) => {
    const k = sasaranItem(variasiId, kunci);
    const lama = f[k];
    const sama = lama && lama.versi === versi;
    f[k] = { versi, qc, keputusan: sama ? lama.keputusan : 'belum', catatan: sama ? lama.catatan : null, diubah_at: deps.now() };
  });
  return true;
}

function antreItem(ws: Workspace, deps: Mt2Deps, projectId: string, brandId: string | null, variasiId: string, kunci: string) {
  return deps.antrean.tambah({
    jenis: 'qc',
    jalur: 'lokal',
    project_id: projectId,
    brand_id: brandId,
    label: `${variasiId.toUpperCase()} · cek mutu ${kunci.slice(1).replace(/-/g, '+')}`,
    sasaran: sasaranItem(variasiId, kunci),
    jalan: async (signal) => {
      const h = await nilaiKlip(ws, deps, projectId, variasiId, kunci, signal);
      if (signal.aborted) return;
      await simpanNilai(ws, deps, projectId, variasiId, kunci, h.versi, h.qc);
    },
  });
}

/**
 * Queue local QC of one clip version (called by gerak.ts when a clip is ready). Free: no AI cost.
 * With `brandId` the task is queued at once (so a caller waiting for the queue to go quiet sees it).
 */
export function antreQc(ws: Workspace, deps: Mt2Deps, projectId: string, variasiId: string, kunci: string, brandId?: string | null): void {
  if (sedangJalan(deps, projectId, 'qc', sasaranItem(variasiId, kunci))) return;
  if (brandId !== undefined) {
    antreItem(ws, deps, projectId, brandId, variasiId, kunci);
    return;
  }
  void wajibInti(ws, projectId)
    .then((inti) => antreItem(ws, deps, projectId, inti.brand_id, variasiId, kunci))
    .catch((e) => deps.onError?.(e));
}

const KEPUTUSAN = new Set<string>(['setuju', 'ulang', 'ganti', 'belum']);

export const qcRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/proyek/:project_id/qc';
  return [
    {
      method: 'POST',
      path: `${b}/nilai`,
      handle: async ({ req, params }) => {
        const projectId = params.project_id!;
        const inti = await wajibInti(ws, projectId);
        const pilihan = pilihanDariBody(await bodyJson(req));
        const [variasi, pot] = await Promise.all([bacaVariasi(ws, projectId), bacaPotongan(ws, projectId)]);
        const aktif = new Set(variasi.filter((v) => v.aktif && (!pilihan.variasi_ids || pilihan.variasi_ids.includes(v.variasi_id))).map((v) => v.variasi_id));
        const sasaran = pot
          .filter((p) => p.status === 'siap' && aktif.has(p.variasi_id))
          .map((p) => ({ variasi_id: p.variasi_id, kunci: p.kunci }))
          .sort(urutItem);
        const tugas = [];
        for (const s of sasaran) {
          const kunci = sasaranItem(s.variasi_id, s.kunci);
          if (sedangJalan(deps, projectId, 'qc', kunci)) continue;
          tugas.push(antreItem(ws, deps, projectId, inti.brand_id, s.variasi_id, s.kunci));
        }
        return { proyek: await susunProyekView(ws, projectId, deps.antrean), tugas };
      },
    },
    {
      method: 'POST',
      path: `${b}/:variasi_id/:kunci/putuskan`,
      handle: async ({ req, params, user }) => {
        const projectId = params.project_id!;
        const variasiId = params.variasi_id!;
        const kunci = params.kunci!;
        if (!VARIASI_ID_RE.test(variasiId) || !KUNCI_ADEGAN_RE.test(kunci)) throw new ApiError(400, 'BAD_REQUEST', 'variasi / adegan tidak valid');
        const inti = await wajibInti(ws, projectId);
        const body = await bodyJson(req);
        if (typeof body.keputusan !== 'string' || !KEPUTUSAN.has(body.keputusan)) throw new ApiError(400, 'BAD_REQUEST', 'keputusan harus setuju, ulang, ganti, atau belum');
        if (body.catatan !== undefined && (typeof body.catatan !== 'string' || body.catatan.length > 500)) throw new ApiError(400, 'BAD_REQUEST', 'catatan harus teks (maks 500 huruf)');
        const keputusan = body.keputusan as Mt2Keputusan;
        const catatan = typeof body.catatan === 'string' && body.catatan.trim() ? body.catatan.trim() : null;
        const pot = (await bacaPotongan(ws, projectId)).find((p) => p.variasi_id === variasiId && p.kunci === kunci);
        if (!pot) throw new ApiError(404, 'NOT_FOUND', 'Potongan ini belum ada');
        if (pot.status !== 'siap') throw new ApiError(409, 'PRECONDITION', 'Potongan ini belum siap, jadi belum bisa diputuskan');
        let dari: Mt2Keputusan = 'belum';
        let skor: number | null = null;
        await ubahJson<Mt2QcFile>(fileProyek(ws, projectId, 'qc'), {}, (f) => {
          const k = sasaranItem(variasiId, kunci);
          const lama: Mt2QcEntri | undefined = f[k]?.versi === pot.versi ? f[k] : undefined;
          dari = lama?.keputusan ?? 'belum';
          skor = lama?.qc?.total ?? null;
          const dulu = keputusan === 'ulang' ? (lama?.keputusan === 'ulang' ? lama.dulu : (lama?.keputusan ?? 'belum')) : undefined;
          f[k] = { versi: pot.versi, qc: lama?.qc ?? null, keputusan, catatan, diubah_at: deps.now(), ...(dulu && dulu !== 'ulang' ? { dulu } : {}) };
        });
        // Approving a clip means the team accepted it as it is: the note of an earlier redo that did not finish is no longer news.
        if (keputusan === 'setuju' && pot.alasan) {
          await ubahJson<Mt2Potongan[]>(fileProyek(ws, projectId, 'potongan'), [], (daftar) => {
            const q = daftar.find((x) => x.variasi_id === variasiId && x.kunci === kunci);
            if (q && q.status === 'siap' && q.versi === pot.versi) q.alasan = null;
          });
        }
        await catatKeputusan(ws, { oleh: user?.email ?? null, project_id: projectId, brand_id: inti.brand_id, apa: `qc.${keputusan}`, sasaran: sasaranItem(variasiId, kunci), dari: { keputusan: dari }, jadi: { keputusan, catatan }, skor });
        return { proyek: await susunProyekView(ws, projectId, deps.antrean) };
      },
    },
  ];
};
