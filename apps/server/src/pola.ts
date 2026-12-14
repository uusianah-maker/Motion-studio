import { Readable } from 'node:stream';
import fsp from 'node:fs/promises';
import {
  type EngineStatus,
  type PolaAiStatus,
  type PolaBaca,
  type PolaUbah,
  type PolaView,
  type Workspace,
  audit,
  bacaPolaTersimpan,
  daftarPola,
  hapusPolaTersimpan,
  isJobId,
  loadRegistry,
  pilihPola,
  POLA_AI_ULANG_MAKS,
  polaGambarFile,
  prepareEngineJob,
  readPolaApp,
  readPolaBaca,
  readPolaView,
  scrubPaths,
  updatePolaApp,
  validateEngineJob,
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
import type { PolaAi } from './ai/polaAi.js';
import { ApiError } from './errors.js';
import { readJsonBody } from './http.js';
import { onlyKeys } from './routes.js';
import { sendBytes } from './stream.js';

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

/** Yang dibutuhkan pembacaan video contoh + AI pemeriksa; semuanya opsional supaya rute Pola tersimpan tetap bisa dipakai sendiri. */
export interface PolaDeps {
  /** Antrean mesin (satu job pada satu waktu) dan apakah mesin terpasang di server ini. */
  engine?: { enqueue: (projectId: string, prepare: () => Promise<EngineStatus>) => Promise<EngineStatus>; tersedia: boolean };
  ai?: PolaAi;
  onError?: (e: unknown) => void;
  now?: () => number;
}

export function polaRoutes(ws: Workspace, deps: PolaDeps = {}): Route[] {
  return createPola(ws, deps).routes;
}

/** Di atas durasi ini 4 gambar per detik menghasilkan lebih dari 7 lembar (7 lembar x 24 gambar / 4 = 42 dtk). */
export const POLA_LEMBAR_PANJANG_DTK = 42;
/** Durasi video contoh dari data media (detik); 0 bila tidak diketahui. */
async function durasiSumber(ws: Workspace, input: { sources?: { ref: { version_id: string } }[] }): Promise<number> {
  const v = input.sources?.[0]?.ref.version_id;
  if (!v) return 0;
  const reg = await loadRegistry(ws).catch(() => null);
  const ms = reg?.versions[v]?.probe?.duration_ms;
  return typeof ms === 'number' && Number.isFinite(ms) ? ms / 1000 : 0;
}

const jobParam = (j: string | undefined): string => {
  if (!isJobId(j)) throw new ApiError(404, 'NOT_FOUND', 'Job pembacaan video contoh tidak ditemukan');
  return j;
};

/**
 * Pembacaan video contoh + AI pemeriksa (PRD A1-A3, RANCANGAN 4.2 / 4.3):
 *  POST /api/projects/:p/pola               mulai baca (mesin, tanpa AI)
 *  GET  /api/projects/:p/pola/:job          tampilan: hasil sistem, banding dengan AI, pola akhir
 *  GET  /api/projects/:p/pola/:job/gambar/:nama   gambar kecil (nama dibatasi daftar, tanpa .jpg)
 *  POST /api/projects/:p/pola/:job/pilih    pilihan tim (butir kuning, geser, hapus, tambah)
 *  POST /api/projects/:p/pola/:job/periksa-ai   periksa (ulang) dengan AI, maks 2 kali ulang
 * AI mati / gagal / batas biaya habis TIDAK menghentikan alur: hasil sistem dipakai dan tampilan memuat
 * pesan "AI tidak memeriksa". Satu pemeriksaan AI pada satu waktu untuk seluruh server.
 */
export function createPola(ws: Workspace, deps: PolaDeps = {}): { routes: Route[]; onSettled: (s: EngineStatus) => void; idle: () => Promise<void> } {
  const now = deps.now ?? Date.now;
  /** Pemeriksaan yang sedang jalan di server ini (job -> janji); sisanya yang tertulis 'memeriksa' di berkas = terputus. */
  const aktif = new Map<string, Promise<void>>();
  let antre: Promise<void> = Promise.resolve();
  const kunci = (p: string, j: string) => `${p}/${j}`;

  /** Status 'memeriksa' di berkas tanpa pemeriksaan yang hidup = server mati di tengah jalan. */
  const pulihkanGantung = async (p: string, j: string) => {
    if (aktif.has(kunci(p, j))) return;
    const a = await readPolaApp(ws, p, j);
    if (a.ai.status !== 'memeriksa') return;
    await updatePolaApp(ws, p, j, (s) => {
      if (s.ai.status !== 'memeriksa') return;
      s.ai.status = 'gagal';
      s.ai.alasan = 'terputus, periksa ulang';
      s.ai.selesai_at = now();
    });
  };

  const muatGambar = async (p: string, j: string, baca: PolaBaca) => {
    const nama = [...baca.lembar.map((l) => l.file), 'lembar_titik'];
    const out: { nama: string; bytes: Buffer }[] = [];
    for (const n of nama) {
      const file = await polaGambarFile(ws, p, j, n).catch(() => null);
      if (!file) continue;
      const bytes = await fsp.readFile(file).catch(() => null);
      if (bytes) out.push({ nama: n, bytes });
    }
    return out;
  };

  /** Satu pemeriksaan. Tidak pernah melempar: apa pun yang salah jadi status AI + alasan. */
  const periksa = async (p: string, j: string, opts: { ulang: boolean }): Promise<void> => {
    const mati = async (alasan: string, status: PolaAiStatus = 'mati') =>
      void (await updatePolaApp(ws, p, j, (s) => {
        s.ai.status = status;
        s.ai.alasan = scrubPaths(alasan).slice(0, 300);
        s.ai.selesai_at = now();
      }));
    try {
      const ai = deps.ai;
      if (!ai) return await mati('belum ada AI pemeriksa di server ini');
      const { baca } = await readPolaBaca(ws, p, j);
      if (!baca) return;
      const why = ai.unavailable();
      if (why) return await mati(why);
      await updatePolaApp(ws, p, j, (s) => {
        s.ai.status = 'memeriksa';
        s.ai.alasan = null;
        s.ai.percobaan += 1;
        s.ai.mulai_at = now();
        s.ai.selesai_at = null;
      });
      let hasil: Awaited<ReturnType<PolaAi['periksa']>>;
      try {
        hasil = await ai.periksa({ project_id: p, baca, gambar: await muatGambar(p, j, baca) });
      } catch (e) {
        // Batas biaya / koneksi gagal: tidak ada yang dikirim atau biaya sudah dicatat router.
        const kode = e instanceof ApiError ? e.code : '';
        const spent = e instanceof ApiError ? e.spent_usd : 0;
        const teks = kode === 'BUDGET_EXCEEDED' ? `batas biaya AI: ${e instanceof Error ? e.message : ''}` : e instanceof Error ? e.message : 'AI gagal';
        await updatePolaApp(ws, p, j, (s) => {
          // Biaya panggilan yang gagal tapi mungkin tertagih (500 / timeout) sudah masuk buku biaya: jumlahkan juga di sini.
          if (spent > 0) s.ai.biaya_usd = Math.round((s.ai.biaya_usd + spent) * 1e6) / 1e6;
          if (kode === 'BUDGET_EXCEEDED' && spent === 0) s.ai.percobaan = Math.max(0, s.ai.percobaan - 1); // tidak ada yang dikirim
          s.ai.status = 'gagal';
          s.ai.alasan = scrubPaths(teks).slice(0, 300);
          s.ai.selesai_at = now();
        });
        return;
      }
      await updatePolaApp(ws, p, j, (s) => {
        s.ai.biaya_usd = Math.round((s.ai.biaya_usd + hasil.cost_usd) * 1e6) / 1e6;
        s.ai.selesai_at = now();
        if (hasil.provider) {
          s.ai.provider = hasil.provider.provider;
          s.ai.model = hasil.provider.model;
        }
        if (hasil.ok) {
          s.ai.status = 'selesai';
          s.ai.alasan = null;
          s.ai_jawaban = hasil.ai;
          s.ai.gambar_dibuang = hasil.gambar_dibuang;
          s.ai.terlihat_sampai = hasil.terlihat_sampai;
        } else {
          s.ai.status = 'gagal';
          s.ai.alasan = scrubPaths(hasil.alasan).slice(0, 300);
        }
      }, baca.durasi);
      await audit(ws, { op: 'pola.periksa_ai', actor: 'ai', outcome: hasil.ok ? 'ok' : 'failed', project_id: p, job_id: j, cost_usd: hasil.cost_usd, ulang: opts.ulang }).catch(() => undefined);
    } catch (e) {
      deps.onError?.(e);
      await mati(e instanceof Error ? e.message : 'AI gagal', 'gagal').catch(() => undefined);
    }
  };

  /** Masuk antrean server: satu pemeriksaan pada satu waktu. */
  const jalankan = (p: string, j: string, opts: { ulang: boolean }): Promise<void> => {
    const k = kunci(p, j);
    const run = antre.then(() => periksa(p, j, opts));
    antre = run.catch(() => undefined);
    const tracked = run.finally(() => aktif.delete(k));
    aktif.set(k, tracked);
    return tracked;
  };

  const onSettled = (s: EngineStatus) => {
    if (s.mode !== 'pola' || s.state !== 'siap') return;
    void (async () => {
      const a = await readPolaApp(ws, s.project_id, s.job_id);
      if (a.ai.status !== 'menunggu') return; // 'mati' = tim mematikan AI untuk job ini
      await jalankan(s.project_id, s.job_id, { ulang: false });
    })().catch((e: unknown) => deps.onError?.(e));
  };

  /** Tampilan; pemeriksaan yang sudah antre / jalan di server ini terlihat 'memeriksa' walau berkas belum ditulis. */
  const lihat = async (p: string, j: string): Promise<PolaView> => {
    const v = await readPolaView(ws, p, j);
    if (aktif.has(kunci(p, j)) && v.ai.status !== 'memeriksa') return { ...v, ai: { ...v.ai, status: 'memeriksa', alasan: null, sisa_periksa: 0, sisa_ulang: 0, pesan: 'AI sedang memeriksa' } };
    return v;
  };
  const user = (actor: string) => {
    if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin atau AI');
  };

  const routes: Route[] = [
    {
      method: 'POST',
      path: '/api/projects/:project_id/pola',
      handle: async ({ req, params, actor }) => {
        user(actor);
        if (!deps.engine?.tersedia) throw new ApiError(409, 'ENGINE_MISSING', 'Mesin belum dipasang di server ini (set MOTION_ENGINE_ROOT ke folder repo mesin)');
        const body = await readJsonBody(req);
        onlyKeys(body, ['sources', 'ai', 'lembar_hz']);
        if (body.ai !== undefined && typeof body.ai !== 'boolean') throw bad('ai harus true atau false');
        const input0 = validateEngineJob({ mode: 'pola', project_id: params.project_id, sources: body.sources, pola: body.lembar_hz === undefined ? {} : { lembar_hz: body.lembar_hz } });
        // Video panjang: 4 gambar per detik berarti lebih dari 7 lembar kontak dan AI tidak melihat bagian akhir.
        // Bila tim tidak memilih sendiri, pakai 2 gambar per detik supaya semuanya muat sampai 60 dtk.
        const input = body.lembar_hz === undefined && (await durasiSumber(ws, input0)) > POLA_LEMBAR_PANJANG_DTK ? { ...input0, pola: { lembar_hz: 2 as const } } : input0;
        const job = await deps.engine.enqueue(input.project_id, async () => {
          const st = await prepareEngineJob(ws, input);
          // Pilihan tim "tanpa AI" ditulis SEBELUM job masuk antrean, supaya tidak pernah terlambat.
          if (body.ai === false) {
            await updatePolaApp(ws, st.project_id, st.job_id, (s) => {
              s.ai.status = 'mati';
              s.ai.alasan = 'dimatikan tim';
              s.ai.selesai_at = now();
            });
          }
          return st;
        });
        return { job };
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:project_id/pola/:job_id',
      handle: async ({ params }) => {
        const j = jobParam(params.job_id);
        await pulihkanGantung(params.project_id!, j);
        return { pola: await lihat(params.project_id!, j) };
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:project_id/pola/:job_id/gambar/:nama',
      handle: async ({ req, res, params }) => {
        const file = await polaGambarFile(ws, params.project_id!, jobParam(params.job_id), params.nama ?? '');
        const bytes = await fsp.readFile(file);
        await sendBytes(req, res, { size: bytes.length, mime: 'image/jpeg', open: async (r) => Readable.from(r ? bytes.subarray(r.start, r.end + 1) : bytes) });
        return undefined;
      },
    },
    {
      method: 'POST',
      path: '/api/projects/:project_id/pola/:job_id/pilih',
      handle: async ({ req, params, actor }) => {
        user(actor);
        const body = await readJsonBody(req);
        onlyKeys(body, ['pilihan', 'geser', 'hapus', 'tambah', 'expected_revisi']);
        const j = jobParam(params.job_id);
        const rev = revisi(body.expected_revisi);
        const pilihan = body.pilihan === undefined ? undefined : pilihanMap(body.pilihan);
        const geser = body.geser === undefined ? undefined : geserMap(body.geser);
        if (body.hapus !== undefined && (!Array.isArray(body.hapus) || body.hapus.length > 15 || body.hapus.some((h) => typeof h !== 'string' || !/^a\d{1,2}$/.test(h)))) throw bad('hapus harus daftar id adegan (a1, a2, …)');
        if (body.tambah !== undefined && (typeof body.tambah !== 'number' || !Number.isSafeInteger(body.tambah) || body.tambah < 0 || body.tambah > 5)) throw bad('tambah harus bilangan bulat 0–5');
        return { pola: await pilihPola(ws, params.project_id!, j, { ...(pilihan ? { pilihan } : {}), ...(geser ? { geser } : {}), ...(body.hapus ? { hapus: body.hapus as string[] } : {}), ...(body.tambah !== undefined ? { tambah: body.tambah as number } : {}), expected_revisi: rev }) };
      },
    },
    {
      method: 'POST',
      path: '/api/projects/:project_id/pola/:job_id/periksa-ai',
      handle: async ({ req, params, actor }) => {
        user(actor);
        const body = await readJsonBody(req);
        onlyKeys(body, []);
        const p = params.project_id!;
        const j = jobParam(params.job_id);
        const { baca } = await readPolaBaca(ws, p, j);
        if (!baca) throw new ApiError(409, 'NOT_READY', 'Pembacaan video contoh belum selesai');
        await pulihkanGantung(p, j);
        const a = await readPolaApp(ws, p, j);
        if (a.ai.status === 'memeriksa' || aktif.has(kunci(p, j))) throw new ApiError(409, 'BUSY', 'AI sedang memeriksa video ini');
        if (a.ai.percobaan >= 1 + POLA_AI_ULANG_MAKS) throw new ApiError(409, 'BUSY', `Periksa ulang dengan AI paling banyak ${POLA_AI_ULANG_MAKS} kali (biaya)`);
        const why = deps.ai ? deps.ai.unavailable() : 'belum ada AI pemeriksa di server ini';
        if (why) throw new ApiError(503, 'AI_UNAVAILABLE', why);
        // Pemeriksaan jalan di latar; tampilan menunjukkan status 'memeriksa' lalu hasilnya.
        void jalankan(p, j, { ulang: true }).catch((e: unknown) => deps.onError?.(e));
        return { pola: await lihat(p, j) };
      },
    },
    ...tersimpanRoutes(ws),
  ];
  return { routes, onSettled, idle: async () => void (await Promise.all([...aktif.values()])) };
}

function pihak(x: unknown, what: string): 'sistem' | 'ai' {
  if (x === 'sistem' || x === 'ai') return x;
  throw bad(`${what} harus sistem atau ai`);
}
function pilihanMap(x: unknown): Record<string, 'sistem' | 'ai'> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw bad('pilihan harus objek {id: sistem | ai}');
  const e = Object.entries(x);
  if (e.length > 100) throw bad('pilihan terlalu banyak');
  return Object.fromEntries(
    e.map(([k, v]) => {
      if (!/^(?:[gfs]\d{1,2}|ai-(?:ganti_baju|ganti_footage)-\d{1,2})$/.test(k)) throw bad(`pilihan: id ${k.slice(0, 30)} tidak dikenal`);
      return [k, pihak(v, `pilihan.${k}`)];
    }),
  );
}
function geserMap(x: unknown): Record<string, -1 | 0 | 1> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw bad('geser harus objek {id: -1 | 0 | 1}');
  const e = Object.entries(x);
  if (e.length > 64) throw bad('geser terlalu banyak');
  return Object.fromEntries(
    e.map(([k, v]) => {
      if (!/^[gf]\d{1,2}$/.test(k) || (v !== -1 && v !== 0 && v !== 1)) throw bad('geser harus {g1: -1 | 0 | 1, …}');
      return [k, v as -1 | 0 | 1];
    }),
  );
}

function tersimpanRoutes(ws: Workspace): Route[] {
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
        onlyKeys(body, ['dari_job', 'nama', 'catatan', 'pecah', 'ubah', 'pakai_pilihan', 'expected_revision']);
        const dj = dariJob(body.dari_job);
        if (body.pakai_pilihan !== undefined && typeof body.pakai_pilihan !== 'boolean') throw bad('pakai_pilihan harus true atau false');
        if (body.pakai_pilihan === true && body.pecah !== undefined) throw bad('pakai_pilihan tidak bisa digabung dengan pecah (pilihan tim sudah memuat pecah)');
        const rev = revisi(body.expected_revision);
        const ubah: PolaUbah = validateUbah(body.ubah);
        // Angka pola dibaca server dari hasil mesin; browser hanya memilih (pecah / ubah).
        const dasar = await polaDariJob(ws, dj.project_id, dj.job_id, { pecah: pecah(body.pecah), denganSampul: true });
        // `pakai_pilihan`: simpan pola AKHIR yang dilihat tim (pilihan sistem / AI, geser, hapus, tambah), bukan hasil sistem mentah.
        if (body.pakai_pilihan === true) {
          const v = await readPolaView(ws, dj.project_id, dj.job_id);
          if (!v.pola_akhir) throw new ApiError(409, 'NOT_READY', v.masalah[0] ?? 'Pola akhir belum sah, selesaikan pilihan dulu');
          dasar.pola = v.pola_akhir;
        }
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
