/**
 * Demo Beat Spot "ganti baju ikut video contoh": pembacaan video contoh, banding sistem vs AI, Pola tersimpan,
 * Katalog Produk dan Ganti Outfit dipalsukan di dalam browser. Gambar dan angkanya diambil dari hasil baca asli
 * video contoh Abang (120 ketukan per menit, 6 adegan, potongan semu di adegan 4). Tidak ada server, tidak ada AI,
 * tidak ada render, tidak ada yang tersimpan.
 */
import type { Api, ButirBanding, EditPlan, EngineJob, EngineQc, EngineRencana, Katalog, KatalogProduk, LogoPola, OutfitItem, OutfitView, PolaDaftarItem, PolaView, PlanReply } from '../api';
import data from './beatspot-demo.json';

const F = data.F as Record<string, string>;
const KAT = data.KAT as { nama: string; jenis: 'atasan' | 'bawahan'; warna: { nama: string; img: string }[] }[];
export const DEMO_LOGO = data.LOGO as string;

const BPM = 119.93; // sama dengan hasil baca video contoh (langkah 1) supaya angka tempo di semua langkah demo sama
const SPB = 60 / BPM;
const JALAN = [2, 4, 5, 5, 5, 4];
const DIAM = [4, 3, 3, 3, 4, 3];
const SOUND_DTK = 23.43;
/** Ketukan pertama video contoh (hasil baca asli): pola mulai di sini, jadi sound yang terpakai = 23,43 - 0,54 dtk. */
const KETUKAN_PERTAMA = 0.54;
const PENUTUP_BRAND_DTK = 1.37;
const SEMU = { id: 's1', ketukan: 22, detik: 11.67, adegan: 4 };
const kid = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const fotoNo = (n: number) => ((n - 1) % 6) + 1;

/** Alamat gambar contoh (data URL) menurut id versi media katalog / logo; dipakai `streamUrl` demo. */
export const demoUrl: Record<string, string> = { v_demo_logo: DEMO_LOGO };
const katalogAwal = (): KatalogProduk[] =>
  KAT.map((p) => ({
    id: kid(p.nama),
    nama: p.nama,
    jenis: p.jenis,
    deskripsi: p.nama === 'Kemeja' ? 'kemeja lengan panjang' : '',
    warna: p.warna.map((w, i) => {
      const vid = `v_kat_${kid(p.nama)}_${i}`;
      demoUrl[vid] = `data:image/jpeg;base64,${w.img}`;
      return { id: kid(w.nama), nama: w.nama, ref: { media_id: `m_kat_${kid(p.nama)}_${i}`, version_id: vid } };
    }),
  }));

interface Deps {
  fail: (status: number, code: string, message: string) => never;
  propose: (projectId: string, source: EditPlan['source'], prompt: string, ops: unknown, rationale: string, warnings: string[]) => PlanReply;
  now: () => number;
}

interface Tanda {
  id: string;
  jenis: 'ganti' | 'batas';
  k: number;
}
interface AdegBaris {
  jalan: number;
  diam: number;
}
/** Pola akhir (jumlah ketukan jalan / diam per adegan) sesudah pilihan potongan semu, geser, hapus dan tambah. */
function hitung(app: DemoApp): AdegBaris[] {
  let adegan: AdegBaris[] = JALAN.map((j, i) => ({ jalan: j, diam: DIAM[i]! }));
  if ((app.pilihan.s1 ?? 'ai') === 'sistem') {
    // dipecah di ketukan 22: adegan 4 jadi dua (jalan 1 tanpa diam, lalu jalan 4 + diam 3)
    const mulai = adegan.slice(0, 3).reduce((n, a) => n + a.jalan + a.diam, 0);
    const a4 = adegan[3]!;
    const potong = SEMU.ketukan - mulai;
    adegan = [...adegan.slice(0, 3), { jalan: potong, diam: 0 }, { jalan: a4.jalan - potong, diam: a4.diam }, ...adegan.slice(4)];
  }
  const tanda: Tanda[] = [];
  let k = 0;
  adegan.forEach((a, i) => {
    k += a.jalan;
    tanda.push({ id: `g${i + 1}`, jenis: 'ganti', k });
    k += a.diam;
    tanda.push({ id: `f${i + 1}`, jenis: 'batas', k });
  });
  for (const [id, d] of Object.entries(app.geser)) {
    const t = tanda.find((x) => x.id === id);
    if (t) t.k += d;
  }
  const hasil: AdegBaris[] = [];
  let cur = 0;
  for (let i = 0; i < adegan.length; i++) {
    const g = tanda[i * 2]!.k;
    const f = tanda[i * 2 + 1]!.k;
    if (adegan[i]!.diam === 0) {
      hasil.push({ jalan: Math.max(1, f - cur), diam: 0 });
    } else hasil.push({ jalan: Math.max(1, g - cur), diam: Math.max(1, f - g) });
    cur = f;
  }
  let out = hasil;
  const sisa = out.filter((_, i) => !app.hapus.includes(`a${i + 1}`));
  out = sisa.length ? sisa : out.slice(0, 1);
  for (let i = 0; i < app.tambah; i++) out.push({ ...out[out.length - 1]! });
  return out.slice(0, 15);
}

interface DemoApp {
  revisi: number;
  pilihan: Record<string, 'sistem' | 'ai'>;
  geser: Record<string, -1 | 0 | 1>;
  hapus: string[];
  tambah: number;
  periksa: number;
}
interface BacaJob {
  project_id: string;
  job_id: string;
  mulai: number;
  app: DemoApp;
  ai: boolean;
  soundVersion: string;
}
interface OutJob {
  project_id: string;
  job_id: string;
  mulai: number;
  adegan: { id: string; jalan: number; diam: number; footage: string }[];
  bpm: number;
  look: Record<string, { atasan: string | null; bawahan: string | null }>;
  kunci: string[];
  logo_pola: string;
  penutup: 'brand' | 'katalog' | 'tanpa';
  /** §33.10: ketukan jalan yang diputar pelan sebelum berhenti; tidak ada di job lama = 0 (mati). */
  lambat_ketukan: number;
  mulaiGambar: boolean;
  gambarMulai: number;
  ulang: Record<string, number>;
  lama: boolean;
  teks_atas: string | null;
}

export const POLA_DEMO_KEYS = ['engineInfo', 'polaStart', 'polaView', 'polaPilih', 'polaPeriksaAi', 'polaGambar', 'polaDaftar', 'polaSimpan', 'polaUbahTersimpan', 'polaHapus', 'katalog', 'saveKatalog', 'outfitStart', 'outfit', 'outfitBuatGambar', 'outfitUlang', 'outfitBerhenti', 'outfitUbah', 'outfitKlipUrl', 'outfitImage', 'enginePlan'] as const;
export type PolaDemoKeys = (typeof POLA_DEMO_KEYS)[number];

export function createPolaDemo(d: Deps): Pick<Api, PolaDemoKeys> {
  const { fail, now } = d;
  let seq = 0;
  const jobId = () => `AYS-20261215-${String(++seq).padStart(3, '0')}`;
  let katalog: Katalog = { brand_id: '', revision: 1, produk: katalogAwal() };
  const bacaJobs = new Map<string, BacaJob>();
  const outJobs = new Map<string, OutJob>();
  const key = (p: string, j: string) => `${p}/${j}`;
  let daftarRev = 1;
  const lamaItem: PolaDaftarItem = { id: 'lama-444', nama: 'Pola 4-4-4 (lama)', catatan: 'Tiap footage jalan 4 ketukan, diam 4 ketukan, penutup 4 ketukan.', bawaan: true, pola: null, adegan: [], ketukan: 0, detik: 0, sound: null, nama_sound: null, durasi_sound: null, sampul: null, dibuat_at: null, ringkas: 'Bawaan' };
  const polaItem = (id: string, nama: string, jalan: number[], diam: number[]): PolaDaftarItem => {
    const adegan = jalan.map((j, i) => ({ id: `a${i + 1}`, jalan_ketukan: j, diam_ketukan: diam[i]! }));
    let k = 0;
    const tampil = adegan.map((a, i) => {
      const m = k;
      k += a.jalan_ketukan + a.diam_ketukan;
      return { id: a.id, no: i + 1, jalan_ketukan: a.jalan_ketukan, diam_ketukan: a.diam_ketukan, ketukan_mulai: m, ketukan_ganti: m + a.jalan_ketukan, ketukan_akhir: k, detik_ganti: Math.round((KETUKAN_PERTAMA + (m + a.jalan_ketukan) * SPB) * 1000) / 1000 };
    });
    return { id, nama, catatan: '', bawaan: false, pola: { schema: 'beatspot-pola/1', asal: 'tersimpan', bpm: BPM, ketukan_mulai: 0, adegan }, adegan: tampil, ketukan: k, detik: Math.round(k * SPB * 1000) / 1000, sound: { media_id: 'm_00000000000000a1', version_id: 'v_00000000000000a1' }, nama_sound: 'kata siapa cowok item.mp4', durasi_sound: 23.43, sampul: null, dibuat_at: Date.now() - 86_400_000, ringkas: `${adegan.length} adegan` };
  };
  let tersimpan: PolaDaftarItem[] = [polaItem('p-demo-kemeja', 'Kemeja + Kulot (24 Nov)', [3, 4, 4, 4, 4], [4, 4, 3, 3, 4])];
  const daftarOut = () => ({ daftar: [lamaItem, ...tersimpan].map((x) => structuredClone(x)), revision: daftarRev });

  // ------------------------------------------------------------ pembacaan video contoh
  const tampilBaca = (b: BacaJob): PolaView => {
    const t = now() - b.mulai;
    const jobSiap = t > 1600;
    const aiStatus = !b.ai ? 'mati' : !jobSiap ? 'menunggu' : t < 3600 ? 'memeriksa' : 'selesai';
    const aiBerjalan = aiStatus === 'selesai';
    const adeg = hitung(b.app);
    let k = 0;
    const baris = adeg.map((a, i) => {
      const m = k;
      k += a.jalan + a.diam;
      return { id: `a${i + 1}`, no: i + 1, jalan_ketukan: a.jalan, diam_ketukan: a.diam, ketukan_mulai: m, ketukan_ganti: m + a.jalan, ketukan_akhir: k, detik_ganti: Math.round((KETUKAN_PERTAMA + (m + a.jalan) * SPB) * 1000) / 1000, gambar: null as { sebelum: string; sesudah: string } | null };
    });
    const dipecahAtauUbah = b.app.hapus.length > 0 || b.app.tambah > 0 || (b.app.pilihan.s1 ?? 'ai') === 'sistem';
    if (!dipecahAtauUbah) baris.forEach((a) => (a.gambar = { sebelum: `titik_g${a.no}_sebelum`, sesudah: `titik_g${a.no}_sesudah` }));
    else baris.forEach((a) => (a.gambar = a.no <= 6 && a.diam_ketukan > 0 ? { sebelum: `titik_g${fotoNo(a.no)}_sebelum`, sesudah: `titik_g${fotoNo(a.no)}_sesudah` } : null));
    const starts = [0, 6, 13, 21, 29, 38];
    const butir: ButirBanding[] = JALAN.map((j, i): ButirBanding => {
      const kk = starts[i]! + j;
      return { id: `g${i + 1}`, jenis: 'ganti_baju', status: aiBerjalan ? 'sepakat' : 'tanpa_ai', warna: aiBerjalan ? 'hijau' : 'abu', sistem: { detik: Math.round((KETUKAN_PERTAMA + kk * SPB) * 100) / 100, k: kk }, ai: aiBerjalan ? { detik: Math.round((KETUKAN_PERTAMA + kk * SPB + 0.01) * 100) / 100, k: kk, alasan: 'orangnya diam seperti foto, bajunya sudah beda' } : null, bawaan: 'sistem', pilihan: b.app.pilihan[`g${i + 1}`] ?? 'sistem', adegan: i + 1, gambar: { sebelum: `titik_g${i + 1}_sebelum`, sesudah: `titik_g${i + 1}_sesudah` } };
    });
    butir.push({ id: 's1', jenis: 'potongan_semu', status: aiBerjalan ? 'hanya_sistem' : 'tanpa_ai', warna: aiBerjalan ? 'kuning' : 'abu', sistem: { detik: SEMU.detik, k: SEMU.ketukan }, ai: null, bawaan: 'ai', pilihan: b.app.pilihan.s1 ?? 'ai', adegan: SEMU.adegan, gambar: { sebelum: 'titik_g4_sebelum', sesudah: 'titik_g4_sesudah' } });
    const view: PolaView = {
      job: { schema: 'engine-status/1', job_id: b.job_id, project_id: b.project_id, mode: 'pola', state: jobSiap ? 'siap' : 'berjalan', tahap: 'baca', persen: jobSiap ? 100 : Math.min(95, Math.round((t / 1600) * 100)), pesan: jobSiap ? 'selesai' : 'membaca ketukan dan bagian diam', created_at: b.mulai, started_at: b.mulai, finished_at: jobSiap ? b.mulai + 1600 : null, exit_code: jobSiap ? 0 : null, alasan: null, lease_id: null },
      baca: jobSiap ? { durasi: 23.43, bpm: 119.93, ketukan_pertama: KETUKAN_PERTAMA, jumlah_adegan: 6, jumlah_ganti_baju: 6, ketukan_mulai: 0, ketukan_akhir: 45, peringatan: [], lembar: [], sampul: false, diam: [] } : null,
      ai: { status: aiStatus, alasan: !b.ai ? 'dimatikan tim' : null, provider: null, model: null, biaya_usd: 0, percobaan: b.ai ? 1 + b.app.periksa : 0, mulai_at: null, selesai_at: null, gambar_dibuang: 0, terlihat_sampai: null, sisa_periksa: aiStatus === 'memeriksa' ? 0 : Math.max(0, 3 - (b.ai ? 1 + b.app.periksa : 0)), sisa_ulang: aiStatus === 'memeriksa' ? 0 : Math.max(0, 2 - b.app.periksa), pesan: !b.ai ? 'AI tidak memeriksa: dimatikan tim' : null },
      gabungan: jobSiap ? { ai_aktif: aiBerjalan, butir, ringkasan: { sepakat: aiBerjalan ? 6 : 0, perlu_dipilih: aiBerjalan ? 1 : 0, total_titik_ganti: 6 }, terlihat_sampai: null, teks: aiBerjalan ? 'Sepakat di 6 titik ganti baju · 1 potongan lain perlu dipilih' : 'AI tidak memeriksa; memakai hasil sistem' } : null,
      adegan: jobSiap ? baris : [],
      pola_akhir: jobSiap ? { schema: 'beatspot-pola/1', asal: 'video_contoh', bpm: 119.93, ketukan_mulai: 0, adegan: adeg.map((a, i) => ({ id: `a${i + 1}`, jalan_ketukan: a.jalan, diam_ketukan: a.diam })) } : null,
      sah: jobSiap,
      masalah: [],
      peringatan: [],
      revisi: b.app.revisi,
      tim: { pilihan: { ...b.app.pilihan }, geser: { ...b.app.geser }, hapus: [...b.app.hapus], tambah: b.app.tambah },
    };
    return structuredClone(view);
  };

  // ------------------------------------------------------------ Ganti Outfit (pola)
  const proposal = (adegan: OutJob['adegan']): OutJob['look'] => {
    const at = katalog.produk.filter((p) => p.jenis === 'atasan').flatMap((p) => p.warna.map((w) => `${p.id}/${w.id}`));
    const bw = katalog.produk.filter((p) => p.jenis === 'bawahan').flatMap((p) => p.warna.map((w) => `${p.id}/${w.id}`));
    const out: OutJob['look'] = {};
    adegan.forEach((a, i) => {
      if (a.diam > 0) out[a.id] = { atasan: at[(i * 2) % Math.max(1, at.length)] ?? null, bawahan: bw[(i * 3 + 1) % Math.max(1, bw.length)] ?? null };
    });
    return out;
  };
  const lookDari = (id: string | null) => {
    if (!id) return null;
    const [pid, wid] = id.split('/');
    const p = katalog.produk.find((x) => x.id === pid);
    const w = p?.warna.find((x) => x.id === wid);
    return p && w ? { id, produk: p.id, nama_produk: p.nama, warna: w.nama } : null;
  };
  const tampilOut = (o: OutJob): OutfitView => {
    const t = now() - o.mulai;
    const siapMenyiapkan = t > 1800;
    const tg = o.mulaiGambar ? now() - o.gambarMulai : 0;
    const perlu = o.adegan.filter((a) => a.diam > 0);
    const per = 1400;
    const banyakSiap = o.mulaiGambar ? Math.min(perlu.length, Math.floor(tg / per)) : 0;
    const semuaGambar = o.mulaiGambar && banyakSiap >= perlu.length;
    const rakitSelesai = semuaGambar && tg > perlu.length * per + 1600;
    const tahap: OutfitView['tahap'] = !siapMenyiapkan ? 'menyiapkan' : !o.mulaiGambar ? 'menunggu_gambar' : !semuaGambar ? 'membuat_gambar' : !rakitSelesai ? 'merakit' : 'siap';
    const logoPos = (i: number): 'kiri' | 'tengah' | 'kanan' | null => {
      const m: Record<string, ('kiri' | 'tengah' | 'kanan')[]> = { kiri_tengah_kanan: ['kiri', 'tengah', 'kanan'], kiri_kanan: ['kiri', 'kanan'], tetap_kanan: ['kanan'], mati: [] };
      const p = m[o.logo_pola] ?? [];
      return p.length ? p[i % p.length]! : null;
    };
    // Penutup pas ketukan: kelipatan ketukan terbesar yang tidak melebihi panjangnya (ending2 1,37 dtk = 2 ketukan).
    // Total harus muat di dalam sound (23,43 dtk): kalau lebih, diam adegan terakhir dipangkas (tidak di bawah 1 ketukan).
    const brandKetukan = o.penutup === 'brand' ? Math.floor(PENUTUP_BRAND_DTK / SPB + 1e-6) : o.penutup === 'katalog' ? 4 : 0;
    const kapasitas = Math.floor((SOUND_DTK - KETUKAN_PERTAMA) / SPB + 1e-6);
    const sebelumTotal = o.adegan.reduce((n, a) => n + a.jalan + a.diam, 0);
    let lebih = Math.max(0, sebelumTotal + brandKetukan - kapasitas);
    const adegSesuai = o.adegan.map((a, i) => {
      if (i !== o.adegan.length - 1 || lebih <= 0 || a.diam === 0) return a;
      const diam = Math.max(Math.min(a.diam, 1), a.diam - lebih);
      lebih -= a.diam - diam;
      return { ...a, diam };
    });
    let kum = 0;
    const items: OutfitItem[] = adegSesuai.map((a, i) => {
      const idxPerlu = perlu.findIndex((p) => p.id === a.id);
      const st: OutfitItem['gambar']['status'] = a.diam === 0 ? 'siap' : !o.mulaiGambar ? 'menunggu' : idxPerlu < banyakSiap ? 'siap' : idxPerlu === banyakSiap ? 'membuat' : 'menunggu';
      const lk = o.look[a.id] ?? { atasan: null, bawahan: null };
      const item: OutfitItem = {
        footage: a.id,
        nama: `Adegan ${i + 1} · ${a.footage}`,
        orang: 1,
        target: 'utama',
        jalan: { ketukan: a.jalan, mulai: Math.round(kum * SPB * 1000) / 1000 },
        look: { atasan: a.diam ? lookDari(lk.atasan) : null, bawahan: a.diam ? lookDari(lk.bawahan) : null, dipilih: o.kunci.includes(a.id) ? 'tim' : 'otomatis' },
        gambar: { status: st, ulang: o.ulang[a.id] ?? 0, ulang_sisa: 2 - (o.ulang[a.id] ?? 0), alasan: null, dipakai_ulang: false },
        // Adegan 3 sengaja "perlu dicek" supaya kalimat peringatannya (bukan kode mesin) ikut diuji di halaman.
        qc:
          st === 'siap' && a.diam > 0
            ? a.id === 'a3'
              ? { lulus: false, cek: [{ cek: 'baju_berubah', lulus: false, ket: 'perubahan 3,2' }, { cek: 'latar_tetap', lulus: false, ket: 'korelasi 0,81, selisih 12' }] }
              : { lulus: true, cek: [{ cek: 'orang sama', lulus: true, ket: 'wajah dan pose sama' }] }
            : null,
        adegan: a.id,
        sumber_footage: a.footage,
        diam_ketukan: a.diam,
        perlu_gambar: a.diam > 0,
        terkunci: o.kunci.includes(a.id),
        logo_posisi: o.logo_pola === 'mati' ? null : logoPos(i),
      };
      kum += a.jalan + a.diam;
      return item;
    });
    const total = kum + brandKetukan;
    const job = (id: string, state: EngineJob['state'], persen: number): EngineJob => ({ job_id: id, project_id: o.project_id, mode: 'outfit', state, tahap: 'siapkan', persen, pesan: state === 'siap' ? 'siap' : 'menyiapkan klip jalan', created_at: o.mulai, started_at: o.mulai, finished_at: state === 'siap' ? o.mulai + 1800 : null, exit_code: state === 'siap' ? 0 : null, alasan: null });
    return {
      job_id: o.job_id,
      siapkan: job(o.job_id, siapMenyiapkan ? 'siap' : 'berjalan', siapMenyiapkan ? 100 : Math.round((t / 1800) * 100)),
      rakit: tahap === 'siap' ? { ...job(`${o.job_id}-R`, 'siap', 100), mode: 'outfit' } : tahap === 'merakit' ? job(`${o.job_id}-R`, 'berjalan', 50) : null,
      bpm: o.bpm,
      durasi: Math.round(total * SPB * 100) / 100,
      teks_atas: o.teks_atas,
      peringatan: [],
      items: siapMenyiapkan ? items : [],
      tahap,
      pengaturan: o.lama ? null : { model_sendiri: true, look: o.look, target: {}, lambat_ketukan: o.lambat_ketukan },
      pola: { asal: o.lama ? null : 'video_contoh', adegan: o.adegan.length, bpm: o.bpm },
      penutup: { jenis: o.penutup, ketukan: brandKetukan, detik: o.penutup === 'brand' ? PENUTUP_BRAND_DTK : brandKetukan ? Math.round(brandKetukan * SPB * 100) / 100 : null, peringatan: [] },
      logo: { pola: o.logo_pola as LogoPola, posisi: items.map((x) => x.logo_posisi) },
      mulai_gambar: o.mulaiGambar,
      perkiraan_gambar: perlu.length,
      perkiraan_biaya: { jumlah_gambar: perlu.length, harga_per_gambar: 350, total: perlu.length * 350, mata_uang: 'IDR', batas: null, terpakai: 0 },
    };
  };
  const blobDari = (dataUrl: string): Blob => {
    const [h, b64] = dataUrl.split(',');
    const mime = /data:([^;]+)/.exec(h ?? '')?.[1] ?? 'image/jpeg';
    const bin = atob(b64 ?? '');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  };

  const api: Pick<Api, PolaDemoKeys> = {
    engineInfo: async () => ({ installed: false, running: 0, waiting: 0, demo: true }),
    polaStart: async (id, _sources, opts = {}) => {
      const j = jobId();
      bacaJobs.set(key(id, j), { project_id: id, job_id: j, mulai: now(), ai: opts.ai !== false, soundVersion: 'v_00000000000000a1', app: { revisi: 0, pilihan: {}, geser: {}, hapus: [], tambah: 0, periksa: 0 } });
      return { job_id: j, project_id: id, mode: 'pola', state: 'berjalan', tahap: 'baca', persen: 0, pesan: '', created_at: now(), started_at: now(), finished_at: null, exit_code: null, alasan: null };
    },
    polaView: async (id, j) => tampilBaca(bacaJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job pembacaan video contoh tidak ditemukan')),
    polaPilih: async (id, j, body) => {
      const b = bacaJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job pembacaan video contoh tidak ditemukan');
      if (body.expected_revisi !== b.app.revisi) fail(409, 'CONFLICT', 'Pilihan sudah diubah orang lain; muat ulang dulu');
      const next: DemoApp = { ...b.app, pilihan: { ...b.app.pilihan, ...(body.pilihan ?? {}) }, geser: { ...b.app.geser, ...(body.geser ?? {}) }, hapus: body.hapus ?? b.app.hapus, tambah: body.tambah ?? b.app.tambah };
      if (hitung(next).length < 1) fail(422, 'EDIT_INVALID', 'Pilihan ini membuat pola tidak sah');
      b.app = { ...next, revisi: b.app.revisi + 1 };
      return tampilBaca(b);
    },
    polaPeriksaAi: async (id, j) => {
      const b = bacaJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job pembacaan video contoh tidak ditemukan');
      if (b.app.periksa >= 2) fail(409, 'BUSY', 'Periksa ulang dengan AI paling banyak 2 kali (biaya)');
      b.ai = true;
      b.app.periksa += 1;
      b.mulai = now() - 1700;
      return tampilBaca(b);
    },
    polaGambar: async (_id, _j, nama) => {
      const m = /^titik_[gfs](\d+)_(sebelum|sesudah)$/.exec(nama);
      if (!m) return fail(404, 'NOT_FOUND', 'Gambar tidak bisa dimuat');
      return blobDari(`data:image/jpeg;base64,${F[`${m[2] === 'sebelum' ? 'a' : 'b'}${fotoNo(Number(m[1]))}`] ?? F.a1}`);
    },
    polaDaftar: async () => daftarOut(),
    polaSimpan: async (_brand, body) => {
      const b = bacaJobs.get(key(body.dari_job.project_id, body.dari_job.job_id)) ?? fail(404, 'NOT_FOUND', 'Job pembacaan video contoh tidak ditemukan');
      if (body.expected_revision !== daftarRev) fail(409, 'CONFLICT', 'Daftar pola sudah berubah; muat ulang dulu');
      const nama = body.nama.trim();
      if (!nama || nama.length > 60) fail(422, 'EDIT_INVALID', 'Nama pola 1–60 huruf');
      if (tersimpan.some((x) => x.nama.toLowerCase() === nama.toLowerCase())) fail(422, 'EDIT_INVALID', `Sudah ada pola bernama "${nama}"`);
      const a = hitung(b.app);
      const item = polaItem(`p-demo-${++seq}`, nama, a.map((x) => x.jalan), a.map((x) => x.diam));
      tersimpan = [...tersimpan, item];
      daftarRev += 1;
      return { id: item.id, peringatan: [], ...daftarOut() };
    },
    polaUbahTersimpan: async (_brand, id, body) => {
      if (body.expected_revision !== daftarRev) fail(409, 'CONFLICT', 'Daftar pola sudah berubah; muat ulang dulu');
      tersimpan = tersimpan.map((x) => (x.id === id ? { ...x, nama: body.nama?.trim() || x.nama } : x));
      daftarRev += 1;
      return { id, peringatan: [], ...daftarOut() };
    },
    polaHapus: async (_brand, id, rev) => {
      if (rev !== daftarRev) fail(409, 'CONFLICT', 'Daftar pola sudah berubah; muat ulang dulu');
      tersimpan = tersimpan.filter((x) => x.id !== id);
      daftarRev += 1;
      return daftarOut();
    },
    katalog: async (brandId) => ({ ...structuredClone(katalog), brand_id: brandId }),
    saveKatalog: async (brandId, produk, rev) => {
      if (rev !== katalog.revision) fail(409, 'CONFLICT', 'Katalog sudah berubah; muat ulang dulu');
      katalog = { brand_id: brandId, revision: katalog.revision + 1, produk: structuredClone(produk) };
      return structuredClone(katalog);
    },
    outfitStart: async (id, sources, outfit) => {
      const j = jobId();
      const lama = !outfit.pola_dari;
      let adegan: OutJob['adegan'];
      if (lama) adegan = sources.filter((s) => s.kunci !== outfit.sound).map((s, i) => ({ id: `${s.kunci.replace('$sumber:', '')}`, jalan: 4, diam: 4, footage: s.kunci.replace('$sumber:', '') || `f${i}` }));
      else {
        const dasar: { jalan: number; diam: number }[] = 'tersimpan' in outfit.pola_dari!
          ? (tersimpan.find((x) => x.id === (outfit.pola_dari as { tersimpan: string }).tersimpan)?.adegan ?? []).map((a) => ({ jalan: a.jalan_ketukan, diam: a.diam_ketukan }))
          : hitung((bacaJobs.get(key(id, (outfit.pola_dari as { job_id: string }).job_id)) ?? fail(404, 'NOT_FOUND', 'Job pola tidak ditemukan')).app);
        adegan = (outfit.adegan ?? []).map((a, i) => ({ id: a.id, jalan: dasar[i]?.jalan ?? 4, diam: dasar[i]?.diam ?? 4, footage: a.footage }));
      }
      const o: OutJob = { project_id: id, job_id: j, mulai: now(), adegan, bpm: BPM, look: {}, kunci: outfit.kunci ?? [], logo_pola: outfit.logo_pola ?? 'kiri_tengah_kanan', penutup: outfit.penutup ?? 'brand', lambat_ketukan: lama ? 0 : outfit.lambat_ketukan ?? 0, mulaiGambar: outfit.mulai_gambar !== false, gambarMulai: now(), ulang: {}, lama, teks_atas: outfit.teks_atas ?? null };
      o.look = { ...proposal(adegan), ...(outfit.look as OutJob['look'] | undefined) };
      outJobs.set(key(id, j), o);
      return { job_id: j, project_id: id, mode: 'outfit', state: 'berjalan', tahap: 'siapkan', persen: 0, pesan: '', created_at: now(), started_at: now(), finished_at: null, exit_code: null, alasan: null };
    },
    outfit: async (id, j) => ({ outfit: tampilOut(outJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job tidak ditemukan')), ulang_maks: 2 }),
    outfitBuatGambar: async (id, j, change = {}) => {
      const o = outJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job tidak ditemukan');
      if (change.look) o.look = { ...o.look, ...(change.look as OutJob['look']) };
      if (change.kunci) o.kunci = change.kunci;
      if (change.logo_pola) o.logo_pola = change.logo_pola;
      if (change.penutup) o.penutup = change.penutup;
      if (typeof change.lambat_ketukan === 'number' && !o.lama) o.lambat_ketukan = change.lambat_ketukan;
      if (change.teks_atas !== undefined) o.teks_atas = change.teks_atas ?? null;
      const dulu = o.mulaiGambar;
      o.mulaiGambar = true;
      if (!dulu) o.gambarMulai = now();
      else o.gambarMulai = now() - 0;
      return { job: { job_id: o.job_id, project_id: id, mode: 'outfit', state: 'siap', tahap: 'siapkan', persen: 100, pesan: '', created_at: o.mulai, started_at: o.mulai, finished_at: now(), exit_code: 0, alasan: null }, baru: false };
    },
    outfitUlang: async (id, j, footage) => {
      const o = outJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job tidak ditemukan');
      o.ulang[footage] = (o.ulang[footage] ?? 0) + 1;
      return tampilOut(o);
    },
    outfitBerhenti: async (id, j) => tampilOut(outJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job tidak ditemukan')),
    outfitUbah: async (id, j, change = {}) => {
      const o = outJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job tidak ditemukan');
      if (typeof change.lambat_ketukan === 'number' && !o.lama) o.lambat_ketukan = change.lambat_ketukan;
      return { job_id: o.job_id, project_id: id, mode: 'outfit', state: 'siap', tahap: 'siapkan', persen: 100, pesan: '', created_at: o.mulai, started_at: o.mulai, finished_at: now(), exit_code: 0, alasan: null };
    },
    outfitKlipUrl: () => '',
    outfitImage: async (id, j, footage, jenis) => {
      const o = outJobs.get(key(id, j)) ?? fail(404, 'NOT_FOUND', 'Job tidak ditemukan');
      const n = fotoNo(o.adegan.findIndex((a) => a.id === footage) + 1 || 1);
      return blobDari(`data:image/jpeg;base64,${F[`${jenis === 'frame' ? 'a' : 'b'}${n}`] ?? F.a1}`);
    },
    enginePlan: async (id, jobIdRakit) => {
      if (!/-R$/.test(jobIdRakit)) fail(409, 'ENGINE_MISSING', 'Mesin tidak tersedia di demo browser');
      const r = d.propose(id, 'local', 'Draf Beat Spot (demo)', [{ op: 'add_clip', track_kind: 'text', text: 'Beat Spot (demo)', start_ms: 0, duration_ms: 2000 }], 'Draf contoh dari demo Beat Spot.', ['Demo: draf ini hanya contoh, tidak ada video yang dirender.']);
      const rencana: EngineRencana = { status: 'siap', durasi: { mentah: 23.43, akhir: 23.43, target: null } };
      const qc: EngineQc = { butir: [{ butir: 'potong_di_ketukan', lulus: true }] };
      return { ...r, rencana, qc };
    },
  };
  return api;
}
