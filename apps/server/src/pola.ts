import {
  type PolaUbah,
  type Workspace,
  bacaPolaTersimpan,
  daftarPola,
  hapusPolaTersimpan,
  polaDariJob,
  polaDetik,
  polaKeTanda,
  polaKetukan,
  polaTampil,
  simpanPola,
  terapkanUbah,
  ubahPolaTersimpan,
  validateUbah,
} from './core.js';
import type { Route } from './app.js';
import { ApiError } from './errors.js';
import { readJsonBody } from './http.js';
import { onlyKeys } from './routes.js';

/**
 * Pola tersimpan per brand (Beat Spot "ganti baju ikut video contoh", PRD P1–P3, KONTRAK-ENGINE §33.3).
 *
 *  GET    /api/beatspot-pola/:brand_id         daftar: "Pola 4-4-4 (lama)" paling atas + pola tersimpan
 *  POST   /api/beatspot-pola/:brand_id         simpan dari job `pola` yang selesai (angka pola dibaca SERVER)
 *  POST   /api/beatspot-pola/:brand_id/:id     ganti nama / catatan, geser ±1 ketukan, hapus / tambah adegan
 *  DELETE /api/beatspot-pola/:brand_id/:id     hapus
 *  POST   /api/beatspot-pola-hitung            pratinjau ubahan (geser / hapus / tambah) tanpa menyimpan
 *
 * Browser tidak pernah mengirim angka pola: hanya pilihan (geser id g1/f2 ±1, hapus id a3, tambah N,
 * pecah potongan semu s1). Menulis butuh peran Owner/Editor (tabel peran di roles.ts), Reviewer hanya membaca.
 */

const bad = (msg: string) => new ApiError(400, 'BAD_REQUEST', msg);

function revisi(x: unknown): number {
  if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < 0) throw bad('expected_revision harus bilangan bulat');
  return x;
}
function dariJob(x: unknown): { project_id: string; job_id: string } {
  const o = (x ?? {}) as Record<string, unknown>;
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw bad('dari_job harus {project_id, job_id}');
  const extra = Object.keys(o).filter((k) => k !== 'project_id' && k !== 'job_id');
  if (extra.length || typeof o.project_id !== 'string' || typeof o.job_id !== 'string') throw bad('dari_job harus {project_id, job_id}');
  return { project_id: o.project_id, job_id: o.job_id };
}
function pecah(x: unknown): string[] {
  if (x === undefined) return [];
  if (!Array.isArray(x) || x.length > 15 || x.some((s) => typeof s !== 'string' || !/^s\d{1,2}$/.test(s))) throw bad('pecah harus daftar id potongan semu (s1, s2, …)');
  return x as string[];
}
const ringkasan = (p: Parameters<typeof polaTampil>[0], peringatan: string[]) => ({ pola: p, adegan: polaTampil(p), tanda: polaKeTanda(p), ketukan: polaKetukan(p), detik: polaDetik(p), peringatan });

export function polaRoutes(ws: Workspace): Route[] {
  const tulis = (actor: string) => {
    if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh mengubah pola tersimpan');
  };
  return [
    {
      method: 'GET',
      path: '/api/beatspot-pola/:brand_id',
      handle: async ({ params }) => ({ ...(await daftarPola(ws, params.brand_id!)) }),
    },
    {
      method: 'POST',
      path: '/api/beatspot-pola/:brand_id',
      handle: async ({ req, params, actor }) => {
        tulis(actor);
        const body = await readJsonBody(req);
        onlyKeys(body, ['dari_job', 'nama', 'catatan', 'pecah', 'ubah', 'expected_revision']);
        const dj = dariJob(body.dari_job);
        const rev = revisi(body.expected_revision);
        const ubah: PolaUbah = validateUbah(body.ubah);
        // Angka pola dibaca server dari hasil mesin; browser hanya memilih (pecah / ubah).
        const dasar = await polaDariJob(ws, dj.project_id, dj.job_id, { pecah: pecah(body.pecah), denganSampul: true });
        const hasil = terapkanUbah(dasar.pola, ubah, { durasi_sound: dasar.durasi });
        const s = await simpanPola(ws, params.brand_id!, { nama: body.nama, catatan: body.catatan, pola: hasil.pola, sound: dasar.sound, sampul: dasar.sampul, dari_job: dj }, rev);
        return { id: s.entri.id, peringatan: hasil.peringatan, ...(await daftarPola(ws, params.brand_id!)) };
      },
    },
    {
      method: 'POST',
      path: '/api/beatspot-pola/:brand_id/:id',
      handle: async ({ req, params, actor }) => {
        tulis(actor);
        const body = await readJsonBody(req);
        onlyKeys(body, ['nama', 'catatan', 'ubah', 'expected_revision']);
        const rev = revisi(body.expected_revision);
        const r = await ubahPolaTersimpan(ws, params.brand_id!, params.id!, { nama: body.nama, catatan: body.catatan, ubah: validateUbah(body.ubah) }, rev);
        return { id: r.entri.id, peringatan: r.peringatan, ...(await daftarPola(ws, params.brand_id!)) };
      },
    },
    {
      method: 'DELETE',
      path: '/api/beatspot-pola/:brand_id/:id',
      handle: async ({ url, params, actor }) => {
        tulis(actor);
        const raw = url.searchParams.get('expected_revision');
        if (raw === null || !/^\d{1,9}$/.test(raw)) throw bad('expected_revision wajib (bilangan bulat) di alamat');
        await hapusPolaTersimpan(ws, params.brand_id!, params.id!, Number(raw));
        return { ...(await daftarPola(ws, params.brand_id!)) };
      },
    },
    {
      // Pratinjau: hasil geser / hapus / tambah dihitung di server dari pola yang SUDAH ada (job mesin atau pola tersimpan).
      method: 'POST',
      path: '/api/beatspot-pola-hitung',
      handle: async ({ req, actor }) => {
        tulis(actor);
        const body = await readJsonBody(req);
        onlyKeys(body, ['dari_job', 'pecah', 'brand_id', 'id', 'ubah']);
        const ubah = validateUbah(body.ubah);
        if (body.dari_job !== undefined) {
          if (body.brand_id !== undefined || body.id !== undefined) throw bad('Pilih salah satu: dari_job atau brand_id + id');
          const dj = dariJob(body.dari_job);
          const dasar = await polaDariJob(ws, dj.project_id, dj.job_id, { pecah: pecah(body.pecah) });
          const hasil = terapkanUbah(dasar.pola, ubah, { durasi_sound: dasar.durasi });
          return ringkasan(hasil.pola, hasil.peringatan);
        }
        if (typeof body.brand_id !== 'string' || typeof body.id !== 'string') throw bad('Isi dari_job, atau brand_id dan id pola tersimpan');
        if (body.pecah !== undefined) throw bad('pecah hanya untuk pola dari job mesin');
        const e = await bacaPolaTersimpan(ws, body.brand_id, body.id);
        const hasil = terapkanUbah(e.pola, ubah, { durasi_sound: e.durasi_sound });
        return ringkasan(hasil.pola, hasil.peringatan);
      },
    },
  ];
}
