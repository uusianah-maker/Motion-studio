/**
 * Demo fake of the Motion Transfer v2 client: a whole project in memory (a character with 8 + 8 angles,
 * a location library, 4 products, 6 variations, scored clips, results). Nothing is saved, nothing calls
 * an AI: pictures are drawn as small SVGs, "making" is a short timer, keys are never kept (only the last
 * 4 letters). It follows the same rules as the server: no paid step without an approved estimate.
 */
import { ApiError } from '../api';
import type { EngineJob, TransferScene, TransferView } from '../api';
import {
  ARAH_BADAN,
  MT2_GAMBAR_KOSONG,
  MT2_LOKASI_PRESET,
  MT2_MAKS_CADANGAN,
  MT2_MAKS_VARIASI,
  MT2_NILAI_QC,
  SUDUT_MUKA,
  kunciAdegan,
  potonganUsang,
} from '../../../../packages/core/dist/storage/mt2.js';
import type {
  ArahBadan,
  JenisLokasi,
  Mt2Api,
  Mt2AtributBadan,
  Mt2CatatanKeputusan,
  Mt2Gambar,
  Mt2GambarAdegan,
  Mt2Hasil,
  Mt2JenisBiaya,
  Mt2JenisTugas,
  Mt2Karakter,
  Mt2KunciCadangan,
  Mt2Lokasi,
  Mt2MesinGambar,
  Mt2Musik,
  Mt2Perkiraan,
  Mt2Potongan,
  Mt2Produk,
  Mt2ProyekInti,
  Mt2ProyekRingkas,
  Mt2ProyekView,
  Mt2PustakaLokasi,
  Mt2Qc,
  Mt2SlotDaftar,
  Mt2SlotId,
  Mt2SlotView,
  Mt2StatusLangkah,
  Mt2Tugas,
  Mt2Variasi,
  Mt2VariasiInput,
  SudutMuka,
} from '../mt2Api';

// ------------------------------------------------------------------ small tools

const now = () => Date.now();
const clone = <T>(x: T): T => structuredClone(x);
const must = <T>(x: T | undefined | null, msg = 'Data tidak ditemukan'): T => {
  if (x === undefined || x === null) throw new ApiError(404, 'NOT_FOUND', msg);
  return x;
};
const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function gambarSvg(judul: string, sub: string, hue: number, emoji: string, w = 270, h = 480): Blob {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 42% 30%)"/><stop offset="1" stop-color="hsl(${(hue + 55) % 360} 48% 16%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="46%" text-anchor="middle" font-size="${Math.round(h / 5)}">${emoji}</text><text x="50%" y="66%" text-anchor="middle" font-size="${Math.round(h / 22)}" fill="#fff" font-family="sans-serif">${esc(judul)}</text><text x="50%" y="73%" text-anchor="middle" font-size="${Math.round(h / 28)}" fill="#cfc6ef" font-family="sans-serif">${esc(sub)}</text></svg>`;
  return new Blob([svg], { type: 'image/svg+xml' });
}
/** 0.6 s of silence as a WAV, so the music "play" button really plays something. */
function wavSunyi(): Blob {
  const rate = 8000;
  const n = Math.round(rate * 0.6);
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const tulis = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  tulis(0, 'RIFF');
  v.setUint32(4, 36 + n, true);
  tulis(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  tulis(36, 'data');
  v.setUint32(40, n, true);
  new Uint8Array(buf, 44).fill(128);
  return new Blob([buf], { type: 'audio/wav' });
}

const siapGambar = (mesin: Mt2MesinGambar = 'gpt_image', versi = 1): Mt2Gambar => ({ status: 'siap', sumber: 'mesin', mesin, model: mesin === 'gpt_image' ? 'gpt-image-1' : 'nano-banana-2.1', versi, alasan: null, diubah_at: now() });
const manualGambar = (versi: number): Mt2Gambar => ({ status: 'siap', sumber: 'manual', mesin: null, model: null, versi, alasan: null, diubah_at: now() });
const kosong = (): Mt2Gambar => ({ ...MT2_GAMBAR_KOSONG });

// ------------------------------------------------------------------ the demo transfer job (step 1, the old engine feature)

const DEMO_JOB_ID = 'job-demo';
const SCENE_ASLI: TransferScene[] = [
  { id: '1', nos: [1], dari: 0, sampai: 3.1, durasi: 3.1, gambar_no: 1, prompt_gambar: 'Perempuan berjalan ke arah kamera di kamar yang terang, memakai atasan dan celana produk, full body, 9:16.', prompt_gerak: 'Berjalan perlahan ke arah kamera, kamera diam, gerak natural.', sumber: 'mesin' },
  { id: '2', nos: [2], dari: 3.1, sampai: 5.8, durasi: 2.7, gambar_no: 2, prompt_gambar: 'Perempuan memutar badan setengah putaran, memperlihatkan potongan baju dari samping, full body, 9:16.', prompt_gerak: 'Memutar badan pelan ke kanan, tangan di pinggang.', sumber: 'mesin' },
  { id: '3', nos: [3], dari: 5.8, sampai: 8.4, durasi: 2.6, gambar_no: 3, prompt_gambar: 'Close up tangan memegang kain bawahan untuk menunjukkan bahan, 9:16.', prompt_gerak: 'Tangan menarik kain pelan lalu melepasnya.', sumber: 'mesin' },
  { id: '4', nos: [4], dari: 8.4, sampai: 11.6, durasi: 3.2, gambar_no: 4, prompt_gambar: 'Pose samping berdiri tegak, satu kaki di depan, full body, 9:16.', prompt_gerak: 'Berdiri pose samping, rambut bergerak tertiup angin lembut.', sumber: 'mesin' },
  { id: '5', nos: [5], dari: 11.6, sampai: 14.2, durasi: 2.6, gambar_no: 5, prompt_gambar: 'Tersenyum ke kamera sambil menunjuk ke arah bawah layar, medium shot, 9:16.', prompt_gerak: 'Tersenyum lalu menunjuk ke bawah layar.', sumber: 'mesin' },
];
let sceneNow: TransferScene[] = clone(SCENE_ASLI);
let sceneVersi = 1;
let sceneDiubah = false;
let sceneUtuh = false;
const jobDemo = (projectId: string): EngineJob => ({ job_id: DEMO_JOB_ID, project_id: projectId, mode: 'transfer', state: 'siap', tahap: 'selesai', persen: 100, pesan: '', created_at: now() - 60_000, started_at: now() - 59_000, finished_at: now() - 5_000, exit_code: 0, alasan: null });
const viewDemo = (): TransferView => ({ job_id: DEMO_JOB_ID, referensi: 'video-contoh-lebaran.mp4', durasi: 14.2, produk: 'Set Kulot', catatan: '', adegan: clone(sceneNow), jumlah_mesin: SCENE_ASLI.length, diubah: sceneDiubah, versi: sceneVersi, ...(sceneUtuh ? { utuh: true, ganti_adegan: false } : {}) });

/** Pieces of the OLD transfer API that the wizard's step 1 calls (mockApi.ts wires them). */
export const demoTransfer = {
  job: async (projectId: string) => ({ job: jobDemo(projectId), log: 'Demo: video contoh sudah dipecah jadi 5 adegan.' }),
  start: async (projectId: string): Promise<EngineJob> => {
    // The video is used whole: one scene (the seeded project keeps its older five).
    sceneNow = [{ ...clone(SCENE_ASLI[0]!), sampai: 14.2, durasi: 14.2 }];
    sceneUtuh = true;
    sceneDiubah = false;
    sceneVersi++;
    return jobDemo(projectId);
  },
  view: async (): Promise<TransferView> => viewDemo(),
  image: async (_p: string, _j: string, no: number): Promise<Blob> => gambarSvg(`Adegan ${no}`, 'video contoh', 210 + no * 12, '🎞'),
  edit: async (aksi: 'hapus' | 'gabung' | 'pulihkan', versi: number, sceneId?: string): Promise<TransferView> => {
    if (versi !== sceneVersi) throw new ApiError(409, 'CONFLICT', 'Daftar adegan sudah diubah orang lain.');
    if (aksi === 'pulihkan') sceneNow = clone(SCENE_ASLI);
    else {
      const i = sceneNow.findIndex((s) => s.id === sceneId);
      const s = sceneNow[i];
      if (!s) throw new ApiError(404, 'NOT_FOUND', 'Adegan tidak ditemukan');
      if (aksi === 'hapus') sceneNow.splice(i, 1);
      else {
        const n = sceneNow[i + 1];
        if (!n) throw new ApiError(422, 'VALIDATION', 'Tidak ada adegan berikutnya untuk digabung.');
        sceneNow.splice(i, 2, { ...s, id: `${s.id}+${n.id}`, nos: [...s.nos, ...n.nos], sampai: n.sampai, durasi: Math.round((s.durasi + n.durasi) * 10) / 10, sumber: 'tim' });
      }
    }
    sceneDiubah = JSON.stringify(sceneNow) !== JSON.stringify(SCENE_ASLI);
    sceneVersi++;
    return viewDemo();
  },
};

// ------------------------------------------------------------------ state

const BRAND = 'b-demo';
interface Proj {
  inti: Mt2ProyekInti;
  nama: string;
  produk: Mt2Produk[];
  musik: Mt2Musik;
  variasi: Mt2Variasi[];
  adegan: Mt2GambarAdegan[];
  potongan: Mt2Potongan[];
  hasil: Mt2Hasil[];
  vCounter: number;
  catatan: Mt2CatatanKeputusan[];
}
const emptyKar = (id: string, brand: string, nama: string, atribut?: Partial<Mt2AtributBadan>): Mt2Karakter => ({
  schema: 'mt2-karakter/1',
  karakter_id: id,
  brand_id: brand,
  nama,
  persetujuan_talent: true,
  foto_asli: kosong(),
  muka: Object.fromEntries(SUDUT_MUKA.map((s) => [s, { ...kosong(), kemiripan: null }])) as Mt2Karakter['muka'],
  badan: Object.fromEntries(ARAH_BADAN.map((a) => [a, kosong()])) as Mt2Karakter['badan'],
  atribut: { bentuk: 'sedang', tinggi_cm: 160, rambut: 'panjang_lurus', catatan: '', ...atribut },
  kemiripan_rata: null,
  status: 'draf',
  dipakai: 0,
  revision: 1,
  created_at: now(),
  updated_at: now(),
});
const hitungKar = (k: Mt2Karakter): void => {
  const siap = SUDUT_MUKA.map((s) => k.muka[s]).filter((m) => m.status === 'siap' && m.kemiripan !== null);
  k.kemiripan_rata = siap.length ? Math.round(siap.reduce((a, m) => a + (m.kemiripan ?? 0), 0) / siap.length) : null;
  const mukaSiap = SUDUT_MUKA.every((s) => k.muka[s].status === 'siap');
  const badanSiap = ARAH_BADAN.every((a) => k.badan[a].status === 'siap');
  k.status = mukaSiap && badanSiap ? 'terkunci' : mukaSiap ? 'muka_siap' : 'draf';
  k.updated_at = now();
};
const karLengkap = (id: string, nama: string, dipakai: number, lengkapBadan: boolean): Mt2Karakter => {
  const k = emptyKar(id, BRAND, nama);
  k.foto_asli = siapGambar();
  for (const s of SUDUT_MUKA) k.muka[s] = { ...siapGambar(), kemiripan: Math.round(s.startsWith('samping') ? 86 + hash(id + s) * 4 : 92 + hash(id + s) * 6) };
  if (lengkapBadan) for (const a of ARAH_BADAN) k.badan[a] = siapGambar();
  k.dipakai = dipakai;
  hitungKar(k);
  return k;
};
const buatKar = (): Mt2Karakter[] => [karLengkap('sinta', 'Sinta', 4, true), karLengkap('rara', 'Rara', 2, false), karLengkap('nisa', 'Nisa', 7, true)];

const lokasiSiap = (id: string, nama: string, jenis: JenisLokasi, preset: string | null, favorit = false): Mt2Lokasi => ({ lokasi_id: id, nama, jenis, asal: preset ? 'preset' : 'teks', preset_id: preset, prompt: '', gambar: siapGambar(), favorit, created_at: now() });
const buatPustaka = (): Mt2PustakaLokasi => ({
  schema: 'mt2-lokasi/1',
  brand_id: BRAND,
  revision: 1,
  lokasi: [lokasiSiap('kamar_hotel', 'Kamar hotel', 'dalam', 'kamar_hotel', true), lokasiSiap('balkon', 'Balkon', 'luar', 'balkon', true), lokasiSiap('kafe', 'Kafe', 'dalam', 'kafe'), lokasiSiap('ruang_tamu', 'Ruang tamu minimalis', 'dalam', 'ruang_tamu'), lokasiSiap('walk_in_closet', 'Walk-in closet', 'dalam', 'walk_in_closet'), lokasiSiap('taman', 'Taman', 'luar', 'taman')],
});

const produkDemo = (id: string, nama: string, jenis: Mt2Produk['jenis'], warna: string, sumber: 'mesin' | 'manual' = 'mesin', yakin = 0.93): Mt2Produk => ({ produk_id: id, nama, jenis, jenis_sumber: sumber, yakin, asal: 'upload', katalog: null, warna_utama: warna, gambar: siapGambar(), created_at: now() });

function mulaiProyekContoh(): Proj {
  const produk = [produkDemo('p1', 'Atasan Putih', 'atasan', '#f3f3ee'), produkDemo('p2', 'Atasan Sage', 'atasan', '#9caf88'), produkDemo('p3', 'Kulot Hitam', 'bawahan', '#1b1b1f'), produkDemo('p4', 'Kulot Krem', 'bawahan', '#e8dcc2', 'manual', 1)];
  const combos: [string, string, string][] = [
    ['p1', 'p3', 'kamar_hotel'],
    ['p2', 'p4', 'balkon'],
    ['p1', 'p4', 'kafe'],
    ['p2', 'p3', 'kamar_hotel'],
    ['p1', 'p3', 'balkon'],
    ['p2', 'p4', 'kafe'],
    ['p1', 'p4', 'kamar_hotel'],
  ];
  const variasi: Mt2Variasi[] = combos.map(([a, b, l], i) => ({ variasi_id: `v${i + 1}`, karakter_id: 'sinta', atasan_id: a, bawahan_id: b, lain_id: null, lokasi_id: l, aktif: i < 6, asal: 'mesin' }));
  const adegan: Mt2GambarAdegan[] = [];
  const potongan: Mt2Potongan[] = [];
  const hasil: Mt2Hasil[] = [];
  for (const v of variasi.filter((x) => x.aktif)) {
    const vi = Number(v.variasi_id.slice(1));
    for (const s of SCENE_ASLI) {
      const kunci = kunciAdegan(s.id);
      const perluCek = v.variasi_id === 'v1' && s.id === '3';
      adegan.push({ variasi_id: v.variasi_id, adegan_id: s.id, kunci, gambar: siapGambar(), keputusan: perluCek ? 'belum' : 'setuju', prompt: `${s.prompt_gambar} Karakter: Sinta. Lokasi: ${v.lokasi_id.replace('_', ' ')}.` });
      // V1–V3 clips are done and scored, V4 is half way, V5–V6 wait in the queue.
      const status: Mt2Potongan['status'] = vi <= 3 ? 'siap' : vi === 4 ? (Number(s.id) <= 3 ? 'siap' : Number(s.id) === 4 ? 'membuat' : 'antre') : 'antre';
      potongan.push({ variasi_id: v.variasi_id, adegan_id: s.id, kunci, status, sumber: status === 'siap' ? 'mesin' : null, model: status === 'siap' ? 'omni-1.2' : null, versi: status === 'siap' ? 1 : 0, durasi: status === 'siap' ? s.durasi : null, alasan: null, qc: status === 'siap' ? nilaiQc(v.variasi_id, s.id, v.variasi_id === 'v1' && s.id === '3' ? true : v.variasi_id === 'v3' && s.id === '4' ? 'merah' : false) : null, keputusan: status === 'siap' && !(v.variasi_id === 'v1' && s.id === '3') && vi <= 2 ? 'setuju' : 'belum', diubah_at: now() });
    }
    if (vi <= 2) hasil.push({ variasi_id: v.variasi_id, status: 'siap', durasi: 14.2, skor_rata: 84, ref: { media_id: `m_hasil_${v.variasi_id}`, version_id: `v_hasil_${v.variasi_id}` }, nama_file: `motion-transfer-${v.variasi_id}.mp4`, alasan: null, dibuat_at: now() - 120_000 });
  }
  return {
    nama: 'Motion Transfer Lebaran',
    inti: { schema: 'mt2-proyek/1', project_id: 'mt2-demo', brand_id: BRAND, revision: 1, transfer_job_id: DEMO_JOB_ID, referensi: { media_id: 'm_ref', version_id: 'v_ref' }, durasi_contoh: 14.2, durasi_target: null, karakter_id: 'sinta', lokasi_ids: ['kamar_hotel', 'balkon', 'kafe'], mesin_gambar: 'gpt_image', created_at: now() - 3_600_000, updated_at: now() },
    produk,
    musik: { pilihan: 'contoh', status: 'siap', durasi: 14.2, ref: null, alasan: null, diubah_at: now() - 30_000 },
    variasi,
    adegan,
    potongan,
    hasil,
    vCounter: 7,
    catatan: [],
  };
}

function nilaiQc(v: string, a: string, rendah: boolean | 'merah'): Mt2Qc {
  const dasar = rendah === 'merah' ? [40, 70, 55, 38, 60] : rendah ? [58, 80, 70, 55, 78] : MT2_NILAI_QC.map((k) => Math.round(80 + hash(v + a + k) * 17));
  const nilai = Object.fromEntries(MT2_NILAI_QC.map((k, i) => [k, dasar[i] ?? 80])) as Mt2Qc['nilai'];
  const total = Math.round(Object.values(nilai).reduce((x, y) => x + y, 0) / MT2_NILAI_QC.length);
  return { total, nilai, alasan: rendah === 'merah' ? ['Wajah berbeda jauh dari karakter', 'ada kedip di tengah potongan'] : rendah ? ['Wajah agak beda di detik 1,2–1,8', 'jari tangan kiri tidak wajar'] : [], cara: 'lokal', dinilai_at: now() };
}

// ------------------------------------------------------------------ key slots + estimates

const slotAwal = (): Mt2SlotView[] => [
  { slot: 'gpt_image', penyedia: 'openai', model: 'gpt-image-1', key_hint: '3fA9', asal_kunci: 'sendiri', status: 'tersambung', pesan: 'Tes berhasil (demo)', dites_at: now() - 3_600_000, harga: 1300, catatan: null },
  { slot: 'nano_9router', penyedia: '9router', model: 'ag/gemini-nano-banana-3', key_hint: '3fA9', asal_kunci: 'pinjam', status: 'tersambung', pesan: 'Tes berhasil (demo)', dites_at: now() - 3_600_000, harga: 0, catatan: null, alamat: 'http://127.0.0.1:20128' },
  { slot: 'nano_banana', penyedia: 'beliapi', model: 'nano-banana-2.1', key_hint: 'Qx2k', asal_kunci: 'sendiri', status: 'tersambung', pesan: 'Tes berhasil (demo)', dites_at: now() - 3_600_000, harga: 900, catatan: null },
  { slot: 'omni', penyedia: 'beliapi', model: 'omni-1.2', key_hint: null, asal_kunci: 'pinjam', status: 'tersambung', pesan: 'Memakai kunci beliapi dari slot Nano Banana', dites_at: now() - 3_600_000, harga: 0, catatan: 'Paket unlimited s/d 24 Des 2026' },
  { slot: 'motion_control', penyedia: 'alatkreator', model: 'motion-control', key_hint: null, asal_kunci: 'tidak_ada', status: 'belum_diisi', pesan: null, dites_at: null, harga: null, catatan: null, alamat: 'https://api.alatkreator.com' },
  { slot: 'penilai', penyedia: null, model: null, key_hint: null, asal_kunci: 'tidak_ada', status: 'belum_diisi', pesan: null, dites_at: null, harga: null, catatan: null },
];
const cadanganAwal = (): Mt2KunciCadangan[] => [
  { id: 'cad1', nama: '9router kantor', alamat: 'http://192.168.1.20:20128', model: 'cx/gpt-image-2', key_hint: '…7kQm', aktif: true, status: 'tersambung', pesan: 'Tes berhasil (demo)', dites_at: now() - 3_600_000, sama_utama: true },
  { id: 'cad2', nama: '9router rumah', alamat: 'http://192.168.1.30:20128', model: 'cx/gpt-image-2', key_hint: '…p2Zd', aktif: false, status: 'belum_dites', pesan: null, dites_at: null },
];
const HARGA_GAMBAR = 1300;

export function createDemoMt2(): Mt2Api {
  // Every client starts from the same sample data (a test or a reload gets a clean copy).
  const kar = buatKar();
  const pustaka = buatPustaka();
  const proyekMap = new Map<string, Proj>([['mt2-demo', mulaiProyekContoh()]]);
  const slots = slotAwal();
  const cadangan = cadanganAwal();
  let cadSeq = cadangan.length;
  let batasHarian: number | null = 300_000;
  let batasPermintaan: number | null = 50_000;
  let terpakai = 12_000;
  const tokens = new Map<string, { jenis: Mt2JenisBiaya; lingkup: string }>();
  let tugasSeq = 0;
  let karSeq = 0;
  let lokSeq = 0;
  const tugas: Mt2Tugas[] = [];
  const kerja: { tugas: Mt2Tugas; mulai: () => void; selesai: () => void; batal: () => void }[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tugasBaru = (jenis: Mt2JenisTugas, projectId: string | null, brandId: string | null, label: string, sasaran: string, jalur: 'ai' | 'lokal' = 'ai'): Mt2Tugas => {
    const t: Mt2Tugas = { tugas_id: `t${++tugasSeq}`, jenis, jalur, project_id: projectId, brand_id: brandId, label, sasaran, state: 'antre', alasan: null, dibuat_at: now(), mulai_at: null, selesai_at: null };
    tugas.push(t);
    return t;
  };
  const putar = () => {
    timer = null;
    for (const k of kerja.filter((x) => x.tugas.state === 'jalan')) {
      k.tugas.state = 'siap';
      k.tugas.selesai_at = now();
      k.selesai();
    }
    for (const k of kerja.filter((x) => x.tugas.state === 'antre').slice(0, 2)) {
      k.tugas.state = 'jalan';
      k.tugas.mulai_at = now();
      k.mulai();
    }
    for (let i = kerja.length - 1; i >= 0; i--) if (kerja[i]?.tugas.state !== 'antre' && kerja[i]?.tugas.state !== 'jalan') kerja.splice(i, 1);
    if (kerja.length) timer = setTimeout(putar, 1500);
  };
  const antreKerja = (k: (typeof kerja)[number]) => {
    kerja.push(k);
    if (!timer) timer = setTimeout(putar, 600);
  };
  const batalKerja = (cocok: (t: Mt2Tugas) => boolean): number => {
    let n = 0;
    for (const k of kerja) {
      if (!cocok(k.tugas) || (k.tugas.state !== 'antre' && k.tugas.state !== 'jalan')) continue;
      k.tugas.state = 'batal';
      k.tugas.selesai_at = now();
      k.batal();
      n++;
    }
    return n;
  };

  // ---- estimate + token (the server refuses without them)
  const perkiraan = (jenis: Mt2JenisBiaya, lingkup: string[], rincian: string, satuan: 'gambar' | 'potongan', mesin: Mt2Perkiraan['mesin'], harga: number): Mt2Perkiraan => {
    const token = `tok-${Math.random().toString(36).slice(2, 10)}`;
    tokens.set(token, { jenis, lingkup: lingkup.join('|') });
    const biaya = lingkup.length * harga;
    return { token, jenis, jumlah: lingkup.length, satuan, rincian, mesin, biaya, mata_uang: 'IDR', hari_ini: { terpakai, batas: batasHarian }, batas_permintaan: batasPermintaan, dalam_batas: (batasHarian === null || terpakai + biaya <= batasHarian) && (batasPermintaan === null || biaya <= batasPermintaan), catatan: satuan === 'potongan' ? 'Paket beliapi unlimited s/d 24 Des · antre maks 2 sekaligus' : null, berlaku_sampai: now() + 15 * 60_000 };
  };
  const pakai = (token: string, jenis: Mt2JenisBiaya, lingkup: string[]): void => {
    const t = tokens.get(token);
    if (!t || t.jenis !== jenis || t.lingkup !== lingkup.join('|')) throw new ApiError(428, 'NOT_APPROVED', 'Biaya belum disetujui. Hitung perkiraan lalu tekan Setuju dulu.');
    tokens.delete(token);
    const m = { gambar: HARGA_GAMBAR, potongan: 0 };
    terpakai += lingkup.length * (jenis === 'gerak' ? m.potongan : m.gambar);
    if (batasHarian !== null && terpakai > batasHarian) throw new ApiError(402, 'BUDGET_EXCEEDED', 'Melewati batas biaya harian.');
  };
  const wajibSetuju = (k: Mt2Karakter) => {
    if (!k.persetujuan_talent) throw new ApiError(422, 'VALIDATION', 'Talent belum tercatat setuju wajahnya dipakai.');
  };

  // ---- character helpers
  const getKar = (id: string): Mt2Karakter => must(kar.find((k) => k.karakter_id === id), 'Karakter tidak ditemukan');
  const cekRev = (rev: number, expected: number) => {
    if (rev !== expected) throw new ApiError(409, 'CONFLICT', 'Data sudah diubah orang lain. Muat ulang dulu.');
  };
  const lingkupKar = (k: Mt2Karakter, bagian: 'muka' | 'badan', sudut?: string[]): string[] => {
    const semua: string[] = bagian === 'muka' ? [...SUDUT_MUKA] : [...ARAH_BADAN];
    const pilih = sudut ? semua.filter((s) => sudut.includes(s)) : semua.filter((s) => (bagian === 'muka' ? k.muka[s as SudutMuka].status : k.badan[s as ArahBadan].status) !== 'siap');
    return pilih.map((s) => `karakter/${k.karakter_id}/${bagian}/${s}`);
  };

  // ---- project view
  const getP = (id: string): Proj => must(proyekMap.get(id), 'Proyek tidak ditemukan');
  const langkahDari = (p: Proj): Mt2ProyekView['langkah'] => {
    const k = kar.find((x) => x.karakter_id === p.inti.karakter_id);
    const aktif = p.variasi.filter((v) => v.aktif);
    const ad = p.adegan.filter((a) => aktif.some((v) => v.variasi_id === a.variasi_id));
    const po = p.potongan.filter((x) => aktif.some((v) => v.variasi_id === x.variasi_id));
    const sibukAd = ad.some((a) => a.gambar.status === 'antre' || a.gambar.status === 'membuat');
    const sibukPo = po.some((x) => x.status === 'antre' || x.status === 'membuat');
    const st = (x: Mt2StatusLangkah) => x;
    const karSibuk = !!k && [...Object.values(k.muka), ...Object.values(k.badan)].some((g) => g.status === 'antre' || g.status === 'membuat');
    const siapPo = po.filter((x) => x.status === 'siap');
    return {
      video: st(p.inti.transfer_job_id ? 'selesai' : 'belum'),
      karakter: karSibuk ? 'berjalan' : k ? (k.status === 'terkunci' || ((p.inti.wajah ?? 'pakai') === 'tanpa' && (k.foto_asli.status === 'siap' || Object.values(k.badan).some((g) => g.status === 'siap'))) ? 'selesai' : 'perlu_dicek') : 'belum',
      lokasi: p.inti.lokasi_ids.length ? 'selesai' : 'belum',
      produk: aktif.length ? 'selesai' : p.produk.length ? 'perlu_dicek' : 'belum',
      adegan: sibukAd ? 'berjalan' : ad.some((a) => a.gambar.status === 'gagal') ? 'gagal' : ad.length && ad.every((a) => a.keputusan === 'setuju') ? 'selesai' : ad.length ? 'perlu_dicek' : 'belum',
      gerak: sibukPo ? 'berjalan' : po.length && siapPo.length === po.length ? 'selesai' : siapPo.length ? 'perlu_dicek' : 'belum',
      qc: siapPo.length && siapPo.every((x) => x.keputusan === 'setuju') ? 'selesai' : siapPo.length ? 'perlu_dicek' : 'belum',
      gabung: p.hasil.some((h) => h.status === 'menggabung') ? 'berjalan' : aktif.length && aktif.every((v) => p.hasil.find((h) => h.variasi_id === v.variasi_id)?.status === 'siap') ? 'selesai' : 'belum',
    };
  };
  const tampil = (p: Proj): Mt2ProyekView => ({
    inti: clone(p.inti),
    produk: clone(p.produk),
    musik: clone(p.musik),
    variasi: clone(p.variasi),
    adegan: clone(p.adegan),
    potongan: clone(p.potongan),
    hasil: clone(p.hasil),
    langkah: langkahDari(p),
    tugas: clone(tugas.filter((t) => t.project_id === p.inti.project_id).slice(-40)),
  });
  const sentuh = (p: Proj) => {
    p.inti.revision++;
    p.inti.updated_at = now();
  };
  const catat = (p: Proj | null, apa: string, sasaran: string, dari: unknown, jadi: unknown, skor: number | null = null) => {
    p?.catatan.push({ at: now(), oleh: 'owner@contoh.com', project_id: p?.inti.project_id ?? null, brand_id: BRAND, apa, sasaran, dari, jadi, skor });
  };
  const aktifV = (p: Proj) => p.variasi.filter((v) => v.aktif);
  const lingkupAdegan = (p: Proj, pil: { variasi_ids?: string[] | undefined; item?: { variasi_id: string; kunci: string }[] | undefined }): string[] => {
    if (pil.item) return pil.item.map((i) => `${i.variasi_id}/${i.kunci}`);
    const ids = pil.variasi_ids ?? aktifV(p).map((v) => v.variasi_id);
    const out: string[] = [];
    for (const vid of ids) for (const s of sceneNow) {
      const a = p.adegan.find((x) => x.variasi_id === vid && x.kunci === kunciAdegan(s.id));
      if (!a || a.gambar.status !== 'siap') out.push(`${vid}/${kunciAdegan(s.id)}`);
    }
    return out;
  };
  const lingkupGerak = (p: Proj, pil: { variasi_ids?: string[] | undefined; item?: { variasi_id: string; kunci: string }[] | undefined }): string[] => {
    if (pil.item) return pil.item.map((i) => `${i.variasi_id}/${i.kunci}`);
    const ids = pil.variasi_ids ?? aktifV(p).map((v) => v.variasi_id);
    return p.adegan.filter((a) => ids.includes(a.variasi_id) && a.keputusan === 'setuju' && a.gambar.status === 'siap').filter((a) => {
      const x = p.potongan.find((q) => q.variasi_id === a.variasi_id && q.kunci === a.kunci);
      return !['siap', 'antre', 'membuat'].includes(x?.status ?? '') || (!!x && potonganUsang(x, a));
    }).map((a) => `${a.variasi_id}/${a.kunci}`);
  };
  const adeganDari = (p: Proj, vid: string, kunci: string): Mt2GambarAdegan => {
    let a = p.adegan.find((x) => x.variasi_id === vid && x.kunci === kunci);
    if (!a) {
      const s = sceneNow.find((x) => kunciAdegan(x.id) === kunci);
      a = { variasi_id: vid, adegan_id: s?.id ?? kunci.slice(1), kunci, gambar: kosong(), keputusan: 'belum', prompt: s?.prompt_gambar ?? '' };
      p.adegan.push(a);
    }
    return a;
  };
  const potonganDari = (p: Proj, vid: string, kunci: string): Mt2Potongan => {
    let x = p.potongan.find((q) => q.variasi_id === vid && q.kunci === kunci);
    if (!x) {
      x = { variasi_id: vid, adegan_id: kunci.slice(1).replace('-', '+'), kunci, status: 'kosong', sumber: null, model: null, versi: 0, durasi: null, alasan: null, qc: null, keputusan: 'belum', diubah_at: null };
      p.potongan.push(x);
    }
    return x;
  };

  // ---- the client
  const ringkas = (p: Proj): Mt2ProyekRingkas => ({ project_id: p.inti.project_id, nama: p.nama, brand_id: p.inti.brand_id, karakter_id: p.inti.karakter_id, variasi_aktif: aktifV(p).length, hasil_siap: p.hasil.filter((h) => h.status === 'siap').length, langkah: langkahDari(p), updated_at: p.inti.updated_at });
  const gambarDariFile = (_f: File) => manualGambar(1);
  const slotView = (id: Mt2SlotId): Mt2SlotView => must(slots.find((s) => s.slot === id));
  const daftarSlot = (): Mt2SlotDaftar => ({ slot: clone(slots), batas_harian: batasHarian, batas_permintaan: batasPermintaan, hari_ini: { terpakai, batas: batasHarian }, cadangan: clone(cadangan) });
  const cad = (id: string): Mt2KunciCadangan => must(cadangan.find((c) => c.id === id), 'Kunci cadangan tidak ditemukan');
  const petunjuk = (key: string): string => {
    const k = key.trim();
    if (k.length < 8) throw new ApiError(422, 'VALIDATION', 'Kunci terlalu pendek. Tempel kunci lengkap dari penyedia.');
    return `…${k.slice(-4)}`;
  };
  const tesCad = (c: Mt2KunciCadangan) => {
    c.status = 'tersambung';
    c.dites_at = now();
    c.pesan = 'Tes berhasil (demo: tidak ada panggilan sungguhan)';
  };
  const rapiAlamat = (a: string | null | undefined): string => {
    const u = slotView('gpt_image');
    return (a?.trim() || (u.penyedia === '9router' && u.alamat) || 'http://127.0.0.1:20128').replace(/\/+$/, '').replace(/\/v1$/, '');
  };
  const rapiModel = (m: string | null | undefined): string => {
    const u = slotView('gpt_image');
    if (m?.trim() && !m.includes('/')) throw new ApiError(422, 'VALIDATION', 'Nama model harus memakai awalan, misalnya cx/gpt-image-2');
    return m?.trim() || (u.penyedia === '9router' && u.model) || 'cx/gpt-image-2';
  };
  const mesinOk = (id: Mt2SlotId) => slotView(id).status === 'tersambung';

  const api: Mt2Api = {
    mesin: async () => ({ gpt_image: mesinOk('gpt_image') || cadangan.some((c) => c.aktif && c.status !== 'gagal'), nano_9router: mesinOk('nano_9router'), nano_banana: mesinOk('nano_banana'), omni: mesinOk('omni'), motion_control: mesinOk('motion_control'), penilai: mesinOk('penilai'), biaya_hari_ini: { terpakai, batas: batasHarian, mata_uang: 'IDR' } }),
    slot: async () => daftarSlot(),
    slotBatas: async (b, p) => {
      if (b !== null && (!Number.isFinite(b) || b < 0)) throw new ApiError(422, 'VALIDATION', 'Batas biaya harus angka 0 atau lebih.');
      if (p !== undefined && p !== null && (!Number.isFinite(p) || p < 0)) throw new ApiError(422, 'VALIDATION', 'Batas sekali jalan harus angka 0 atau lebih.');
      batasHarian = b;
      if (p !== undefined) batasPermintaan = p;
      return daftarSlot();
    },
    slotKunci: async (slot, key) => {
      const s = slotView(slot);
      if (key === null) {
        s.key_hint = null;
        s.asal_kunci = slot === 'omni' || slot === 'nano_banana' || slot === 'nano_9router' ? 'pinjam' : 'tidak_ada';
        s.status = s.asal_kunci === 'pinjam' ? 'tersambung' : 'belum_diisi';
        s.pesan = null;
        return clone(s);
      }
      const k = key.trim();
      if (k.length < 8) throw new ApiError(422, 'VALIDATION', 'Kunci terlalu pendek. Tempel kunci lengkap dari penyedia.');
      // The key itself is dropped here: only its last 4 letters are kept (like the real server).
      s.key_hint = k.slice(-4);
      s.asal_kunci = 'sendiri';
      s.status = 'tersambung';
      s.pesan = 'Tes berhasil (demo: tidak ada panggilan sungguhan)';
      s.dites_at = now();
      return clone(s);
    },
    slotTes: async (slot) => {
      const s = slotView(slot);
      if (s.status === 'belum_diisi') throw new ApiError(422, 'VALIDATION', 'Slot ini belum punya kunci.');
      s.status = 'tersambung';
      s.dites_at = now();
      s.pesan = 'Tes berhasil (demo)';
      return clone(s);
    },
    slotAtur: async (slot, a) => {
      const s = slotView(slot);
      if (a.penyedia !== undefined) s.penyedia = a.penyedia;
      if (a.model !== undefined) s.model = a.model;
      if (a.harga !== undefined) s.harga = a.harga;
      if (a.catatan !== undefined) s.catatan = a.catatan;
      return clone(s);
    },
    cadanganBaru: async (b) => {
      if (cadangan.length >= MT2_MAKS_CADANGAN) throw new ApiError(422, 'VALIDATION', `Paling banyak ${MT2_MAKS_CADANGAN} kunci cadangan.`);
      // The key itself is dropped here too.
      const key_hint = petunjuk(b.api_key);
      const n = ++cadSeq;
      const c: Mt2KunciCadangan = { id: `cad${n}`, nama: b.nama?.trim() || `Cadangan ${n}`, alamat: rapiAlamat(b.alamat), model: rapiModel(b.model), key_hint, aktif: true, status: 'belum_dites', pesan: null, dites_at: null };
      tesCad(c);
      cadangan.push(c);
      return daftarSlot();
    },
    cadanganAtur: async (id, a) => {
      const c = cad(id);
      if (a.api_key !== undefined) {
        c.key_hint = petunjuk(a.api_key);
        c.sama_utama = false;
      }
      if (a.nama !== undefined) c.nama = a.nama.trim() || c.nama;
      if (a.alamat !== undefined) c.alamat = rapiAlamat(a.alamat);
      if (a.model !== undefined) c.model = rapiModel(a.model);
      if (a.aktif !== undefined) c.aktif = a.aktif;
      if (a.api_key !== undefined || a.alamat !== undefined || a.model !== undefined) tesCad(c);
      if (a.geser) {
        const i = cadangan.indexOf(c);
        const j = i + (a.geser === 'naik' ? -1 : 1);
        const lain = cadangan[j];
        if (lain) {
          cadangan[j] = c;
          cadangan[i] = lain;
        }
      }
      return daftarSlot();
    },
    cadanganTes: async (id) => {
      tesCad(cad(id));
      return daftarSlot();
    },
    cadanganHapus: async (id) => {
      cadangan.splice(cadangan.indexOf(cad(id)), 1);
      return daftarSlot();
    },
    tugas: async (q = {}) => clone(tugas.filter((t) => (!q.project_id || t.project_id === q.project_id) && (!q.brand_id || t.brand_id === q.brand_id)).slice(-60)),
    batalTugas: async (id) => batalKerja((t) => t.tugas_id === id) > 0,

    // ---- characters
    karakterDaftar: async (b) => clone(kar.filter((k) => k.brand_id === b)),
    karakterBaru: async (b, input) => {
      if (!input.persetujuan_talent) throw new ApiError(422, 'VALIDATION', 'Talent harus setuju wajahnya dipakai.');
      if (!input.nama.trim()) throw new ApiError(422, 'VALIDATION', 'Nama karakter wajib diisi.');
      const k = emptyKar(`kar${++karSeq}`, b, input.nama.trim(), input.atribut);
      kar.push(k);
      return clone(k);
    },
    karakter: async (_b, id) => clone(getKar(id)),
    karakterAtur: async (_b, id, rev, patch) => {
      const k = getKar(id);
      cekRev(k.revision, rev);
      if (patch.nama !== undefined) k.nama = patch.nama;
      if (patch.atribut) k.atribut = { ...patch.atribut };
      if (patch.persetujuan_talent !== undefined) k.persetujuan_talent = patch.persetujuan_talent;
      k.revision++;
      k.updated_at = now();
      return clone(k);
    },
    karakterHapus: async (_b, id, rev) => {
      const k = getKar(id);
      cekRev(k.revision, rev);
      if (k.dipakai > 0) throw new ApiError(409, 'CONFLICT', 'Karakter sudah dipakai proyek, tidak bisa dihapus.');
      kar.splice(kar.indexOf(k), 1);
      return { ok: true };
    },
    karakterFoto: async (_b, id, f) => {
      const k = getKar(id);
      k.foto_asli = { ...gambarDariFile(f), versi: k.foto_asli.versi + 1 };
      k.revision++;
      return clone(k);
    },
    karakterPerkiraan: async (_b, id, pil) => {
      const k = getKar(id);
      wajibSetuju(k);
      if (pil.bagian === 'muka' && k.foto_asli.status !== 'siap') throw new ApiError(422, 'VALIDATION', 'Unggah foto muka depan dulu.');
      const l = lingkupKar(k, pil.bagian, pil.sudut);
      return perkiraan(pil.bagian, l, `${l.length} ${pil.bagian === 'muka' ? 'sudut muka' : 'arah badan'} = ${l.length} gambar`, 'gambar', 'gpt_image', HARGA_GAMBAR);
    },
    karakterBuat: async (b, id, pil, token) => {
      const k = getKar(id);
      wajibSetuju(k);
      const l = lingkupKar(k, pil.bagian, pil.sudut);
      pakai(token, pil.bagian, l);
      const out: Mt2Tugas[] = [];
      for (const sasaran of l) {
        const sudut = sasaran.split('/').pop() ?? '';
        const g = pil.bagian === 'muka' ? k.muka[sudut as SudutMuka] : k.badan[sudut as ArahBadan];
        const sebelum = { ...g };
        Object.assign(g, { status: 'antre', sumber: 'mesin', mesin: 'gpt_image', model: 'gpt-image-1', alasan: null });
        const t = tugasBaru(pil.bagian, null, b, `${k.nama} · ${pil.bagian} ${sudut}`, sasaran);
        out.push(t);
        antreKerja({
          tugas: t,
          mulai: () => void (g.status = 'membuat'),
          selesai: () => {
            Object.assign(g, { status: 'siap', versi: sebelum.versi + 1, diubah_at: now() });
            if (pil.bagian === 'muka') (g as unknown as { kemiripan: number | null }).kemiripan = Math.round(86 + hash(sasaran + now()) * 11);
            hitungKar(k);
          },
          batal: () => Object.assign(g, sebelum),
        });
      }
      return { karakter: clone(k), tugas: clone(out) };
    },
    karakterBatal: async (_b, id) => {
      const k = getKar(id);
      return { karakter: clone(k), dibatalkan: batalKerja((t) => t.sasaran.startsWith(`karakter/${id}/`)) };
    },
    karakterGambar: async (_b, id, bagian, sudut) => {
      const k = getKar(id);
      const hue = Math.round(hash(k.karakter_id) * 360);
      if (bagian === 'asli') return gambarSvg(`Foto asli · ${k.nama}`, 'depan', hue, '👩', 300, 300);
      if (bagian === 'muka') return gambarSvg(`${k.nama}`, sudut.replace('_', ' '), hue, '👩', 300, 300);
      return gambarSvg(`${k.nama}`, `badan ${sudut.replace('_', ' ')}`, hue, '🧍‍♀️', 270, 360);
    },
    karakterGanti: async (_b, id, bagian, sudut, f) => {
      const k = getKar(id);
      if (bagian === 'muka') {
        const m = k.muka[sudut as SudutMuka];
        k.muka[sudut as SudutMuka] = { ...manualGambar(m.versi + 1), kemiripan: null };
      } else {
        const g = k.badan[sudut as ArahBadan];
        k.badan[sudut as ArahBadan] = manualGambar(g.versi + 1);
      }
      void f;
      hitungKar(k);
      k.revision++;
      return clone(k);
    },

    // ---- locations
    lokasi: async () => ({ pustaka: clone(pustaka), preset: clone([...MT2_LOKASI_PRESET]) }),
    lokasiPerkiraan: async (_b, pil) => {
      const l = lingkupLokasi(pil);
      return perkiraan('lokasi', l, `${l.length} lokasi = ${l.length} gambar`, 'gambar', 'gpt_image', HARGA_GAMBAR);
    },
    lokasiBuat: async (b, pil, token) => {
      const l = lingkupLokasi(pil);
      pakai(token, 'lokasi', l);
      const out: Mt2Tugas[] = [];
      const baru: Mt2Lokasi[] = [];
      for (const id of pil.ulang_ids ?? []) {
        const x = must(pustaka.lokasi.find((q) => q.lokasi_id === id));
        baru.push(x);
      }
      for (const pid of pil.preset_ids ?? []) {
        const pr = must(MT2_LOKASI_PRESET.find((q) => q.preset_id === pid), 'Lokasi bawaan tidak dikenal');
        if (pustaka.lokasi.some((q) => q.preset_id === pid)) continue;
        const x: Mt2Lokasi = { lokasi_id: pid, nama: pr.nama, jenis: pr.jenis, asal: 'preset', preset_id: pid, prompt: pr.prompt, gambar: kosong(), favorit: false, created_at: now() };
        pustaka.lokasi.push(x);
        baru.push(x);
      }
      for (const t of pil.teks ?? []) {
        const x: Mt2Lokasi = { lokasi_id: `lok${++lokSeq}`, nama: t.nama, jenis: t.jenis, asal: 'teks', preset_id: null, prompt: t.teks, gambar: kosong(), favorit: false, created_at: now() };
        pustaka.lokasi.push(x);
        baru.push(x);
      }
      for (const x of baru) {
        const sebelum = { ...x.gambar };
        x.gambar = { ...x.gambar, status: 'antre', sumber: 'mesin', mesin: 'gpt_image', model: 'gpt-image-1', alasan: null };
        const t = tugasBaru('lokasi', null, b, `Lokasi · ${x.nama}`, `lokasi/${x.lokasi_id}`);
        out.push(t);
        antreKerja({ tugas: t, mulai: () => void (x.gambar.status = 'membuat'), selesai: () => void (x.gambar = siapGambar('gpt_image', sebelum.versi + 1)), batal: () => void (x.gambar = sebelum) });
      }
      pustaka.revision++;
      return { pustaka: clone(pustaka), tugas: clone(out) };
    },
    lokasiBatal: async () => {
      const n = batalKerja((t) => t.sasaran.startsWith('lokasi/'));
      return { pustaka: clone(pustaka), dibatalkan: n };
    },
    lokasiUnggah: async (_b, f, nama, jenis) => {
      if (!nama.trim()) throw new ApiError(422, 'VALIDATION', 'Nama lokasi wajib diisi.');
      void f;
      pustaka.lokasi.push({ lokasi_id: `lok${++lokSeq}`, nama: nama.trim(), jenis, asal: 'upload', preset_id: null, prompt: '', gambar: manualGambar(1), favorit: false, created_at: now() });
      pustaka.revision++;
      return clone(pustaka);
    },
    lokasiAtur: async (_b, id, rev, patch) => {
      cekRev(pustaka.revision, rev);
      const x = must(pustaka.lokasi.find((q) => q.lokasi_id === id));
      if (patch.nama !== undefined) x.nama = patch.nama;
      if (patch.jenis !== undefined) x.jenis = patch.jenis;
      if (patch.favorit !== undefined) x.favorit = patch.favorit;
      pustaka.revision++;
      return clone(pustaka);
    },
    lokasiHapus: async (_b, id, rev) => {
      cekRev(pustaka.revision, rev);
      pustaka.lokasi = pustaka.lokasi.filter((q) => q.lokasi_id !== id);
      for (const p of proyekMap.values()) p.inti.lokasi_ids = p.inti.lokasi_ids.filter((x) => x !== id);
      pustaka.revision++;
      return clone(pustaka);
    },
    lokasiGambar: async (_b, id) => {
      const x = must(pustaka.lokasi.find((q) => q.lokasi_id === id));
      return gambarSvg(x.nama, `${x.jenis} ruangan`, Math.round(hash(id) * 360), x.jenis === 'luar' ? '🌤' : '🛋', 270, 360);
    },
    lokasiGanti: async (_b, id, f) => {
      const x = must(pustaka.lokasi.find((q) => q.lokasi_id === id));
      void f;
      x.gambar = manualGambar(x.gambar.versi + 1);
      pustaka.revision++;
      return clone(pustaka);
    },

    // ---- project
    proyekDaftar: async () => [...proyekMap.values()].map(ringkas),
    proyekBaru: async (nama, brand_id) => {
      const id = `mt2-${nama.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'baru'}-${proyekMap.size + 1}`;
      const p: Proj = { nama: nama.trim() || 'Motion Transfer', inti: { schema: 'mt2-proyek/1', project_id: id, brand_id, revision: 1, transfer_job_id: null, referensi: null, durasi_contoh: null, durasi_target: null, karakter_id: null, lokasi_ids: [], mesin_gambar: 'gpt_image', created_at: now(), updated_at: now() }, produk: [], musik: { pilihan: 'contoh', status: 'kosong', durasi: null, ref: null, alasan: null, diubah_at: null }, variasi: [], adegan: [], potongan: [], hasil: [], vCounter: 0, catatan: [] };
      proyekMap.set(id, p);
      return tampil(p);
    },
    proyek: async (id) => {
      const p = getP(id);
      // Like the server: a finished transfer job fills in the reference, the length and starts the music.
      if (p.inti.transfer_job_id && !p.inti.referensi) {
        p.inti.referensi = { media_id: 'm_ref', version_id: 'v_ref' };
        p.inti.durasi_contoh = 14.2;
        p.musik = { ...p.musik, status: 'mengambil' };
        setTimeout(() => void (p.musik = { ...p.musik, status: 'siap', durasi: 14.2, diubah_at: now() }), 2200);
      }
      return tampil(p);
    },
    proyekAtur: async (id, a) => {
      const p = getP(id);
      cekRev(p.inti.revision, a.expected_revision);
      if (a.transfer_job_id !== undefined) {
        p.inti.transfer_job_id = a.transfer_job_id;
        p.inti.referensi = null;
      }
      if (a.karakter_id !== undefined) {
        const lama = p.inti.karakter_id;
        if (a.karakter_id && a.karakter_id !== lama) getKar(a.karakter_id).dipakai++;
        p.inti.karakter_id = a.karakter_id;
      }
      if (a.lokasi_ids) p.inti.lokasi_ids = [...a.lokasi_ids];
      if (a.mesin_gambar) p.inti.mesin_gambar = a.mesin_gambar;
      if (a.mesin_gerak) p.inti.mesin_gerak = a.mesin_gerak;
      if (a.wajah) p.inti.wajah = a.wajah;
      if (a.perintah_tambahan !== undefined) p.inti.perintah_tambahan = a.perintah_tambahan?.trim() || null;
      if (a.durasi_target !== undefined) {
        if (a.durasi_target !== null && (a.durasi_target < 3 || a.durasi_target > 180)) throw new ApiError(422, 'VALIDATION', 'Durasi harus antara 3 dan 180 detik.');
        p.inti.durasi_target = a.durasi_target;
      }
      sentuh(p);
      return tampil(p);
    },
    keputusan: async (id) => clone(getP(id).catatan.slice(-200)),

    // ---- products, music, variations
    produkUnggah: async (id, f) => {
      const p = getP(id);
      if (p.produk.length >= 20) throw new ApiError(422, 'VALIDATION', 'Produk sudah terlalu banyak (maks 20).');
      const nama = f.name.replace(/\.[a-z0-9]+$/i, '') || `Produk ${p.produk.length + 1}`;
      const bawah = /celana|kulot|rok|pants|bawah/i.test(nama);
      p.produk.push(produkDemo(`p${p.produk.length + 1 + Math.floor(hash(nama + now()) * 1000)}`, nama, bawah ? 'bawahan' : 'atasan', '#888888', 'mesin', 0.72));
      return tampil(p);
    },
    produkKatalog: async (id, produk_id, warna_id) => {
      const p = getP(id);
      const x = produkDemo(`k${p.produk.length + 1}`, `Katalog ${produk_id}`, 'atasan', '#cccccc', 'mesin', 1);
      x.asal = 'katalog';
      x.katalog = { produk_id, warna_id };
      p.produk.push(x);
      return tampil(p);
    },
    produkAtur: async (id, produkId, patch) => {
      const p = getP(id);
      const x = must(p.produk.find((q) => q.produk_id === produkId), 'Produk tidak ditemukan');
      if (patch.jenis && patch.jenis !== x.jenis) {
        catat(p, 'produk.jenis', produkId, x.jenis, patch.jenis);
        x.jenis = patch.jenis;
        x.jenis_sumber = 'manual';
        x.yakin = 1;
      }
      if (patch.nama) x.nama = patch.nama;
      return tampil(p);
    },
    produkHapus: async (id, produkId) => {
      const p = getP(id);
      p.produk = p.produk.filter((x) => x.produk_id !== produkId);
      p.variasi = p.variasi.filter((v) => v.atasan_id !== produkId && v.bawahan_id !== produkId && v.lain_id !== produkId);
      return tampil(p);
    },
    produkGambar: async (id, produkId) => {
      const x = must(getP(id).produk.find((q) => q.produk_id === produkId));
      return gambarSvg(x.nama, x.jenis, Math.round(hash(produkId) * 360), x.jenis === 'bawahan' ? '👖' : '👕', 300, 300);
    },
    musikPilih: async (id, pilihan, ref) => {
      const p = getP(id);
      p.musik = { pilihan, status: pilihan === 'tanpa' ? 'siap' : pilihan === 'contoh' ? p.musik.status === 'kosong' ? 'kosong' : 'siap' : 'siap', durasi: p.musik.durasi ?? 14.2, ref: ref ?? null, alasan: null, diubah_at: now() };
      return tampil(p);
    },
    musikAmbil: async (id) => {
      const p = getP(id);
      p.musik = { ...p.musik, status: 'mengambil', alasan: null };
      setTimeout(() => void (p.musik = { ...p.musik, status: 'siap', durasi: 14.2, diubah_at: now() }), 1800);
      return { proyek: tampil(p), tugas: [] };
    },
    musikDengar: async () => wavSunyi(),
    variasiSusun: async (id, opts = {}) => {
      const p = getP(id);
      const kar0 = p.inti.karakter_id;
      const atasan = p.produk.filter((x) => x.jenis === 'atasan');
      const bawahan = p.produk.filter((x) => x.jenis === 'bawahan');
      if (!kar0 || !p.inti.lokasi_ids.length || !(atasan.length || bawahan.length)) throw new ApiError(422, 'VALIDATION', 'Perlu karakter, minimal satu lokasi, dan satu atasan atau bawahan.');
      const semua: Mt2VariasiInput[] = [];
      for (const a of atasan.length ? atasan : [null]) for (const b of bawahan.length ? bawahan : [null]) for (const l of p.inti.lokasi_ids) semua.push({ karakter_id: kar0, atasan_id: a?.produk_id ?? null, bawahan_id: b?.produk_id ?? null, lain_id: null, lokasi_id: l, aktif: true });
      const seed = String(opts.acak ?? 0);
      semua.sort((x, y) => hash(seed + JSON.stringify(x)) - hash(seed + JSON.stringify(y)));
      const n = Math.max(1, Math.min(MT2_MAKS_VARIASI, opts.jumlah ?? 6, semua.length));
      const manual = p.variasi.filter((v) => v.asal === 'manual');
      p.variasi = [...manual, ...semua.slice(0, n).map((v): Mt2Variasi => ({ ...v, variasi_id: `v${++p.vCounter}`, lain_id: null, asal: 'mesin' }))];
      const ada = new Set(p.variasi.map((v) => v.variasi_id));
      p.adegan = p.adegan.filter((a) => ada.has(a.variasi_id));
      p.potongan = p.potongan.filter((x) => ada.has(x.variasi_id));
      p.hasil = p.hasil.filter((h) => ada.has(h.variasi_id));
      return tampil(p);
    },
    variasiSimpan: async (id, masuk) => {
      const p = getP(id);
      if (masuk.filter((v) => v.aktif).length > MT2_MAKS_VARIASI) throw new ApiError(422, 'VALIDATION', `Paling banyak ${MT2_MAKS_VARIASI} video sekali jalan.`);
      p.variasi = masuk.map((v): Mt2Variasi => {
        const lama = v.variasi_id ? p.variasi.find((q) => q.variasi_id === v.variasi_id) : undefined;
        return { variasi_id: v.variasi_id ?? `v${++p.vCounter}`, karakter_id: v.karakter_id, atasan_id: v.atasan_id, bawahan_id: v.bawahan_id, lain_id: v.lain_id ?? null, lokasi_id: v.lokasi_id, aktif: v.aktif, asal: lama?.asal ?? 'manual' };
      });
      return tampil(p);
    },

    // ---- scene pictures
    adeganPerkiraan: async (id, pil = {}) => {
      const p = getP(id);
      const mesin = pil.mesin ?? p.inti.mesin_gambar;
      const l = lingkupAdegan(p, pil);
      const v = new Set(l.map((x) => x.split('/')[0])).size;
      return perkiraan('adegan', l, !l.length ? 'Semua gambar adegan sudah dibuat' : pil.item ? `${l.length} gambar dibuat ulang` : `${v} variasi × ${sceneNow.length} adegan = ${l.length} gambar`, 'gambar', mesin, mesin === 'gpt_image' ? HARGA_GAMBAR : 900);
    },
    adeganBuat: async (id, pil, token) => {
      const p = getP(id);
      const l = lingkupAdegan(p, pil);
      pakai(token, 'adegan', l);
      const out: Mt2Tugas[] = [];
      for (const s of l) {
        const [vid = '', kunci = ''] = s.split('/');
        const a = adeganDari(p, vid, kunci);
        const sebelum = clone(a);
        const mesin = pil.mesin ?? p.inti.mesin_gambar;
        a.gambar = { ...a.gambar, status: 'antre', sumber: 'mesin', mesin, alasan: null };
        a.keputusan = 'belum';
        const t = tugasBaru('adegan', id, p.inti.brand_id, `${vid.toUpperCase()} · adegan ${kunci.slice(1)}`, s);
        out.push(t);
        antreKerja({ tugas: t, mulai: () => void (a.gambar.status = 'membuat'), selesai: () => void (a.gambar = siapGambar(mesin, sebelum.gambar.versi + 1)), batal: () => void Object.assign(a, sebelum) });
      }
      return { proyek: tampil(p), tugas: clone(out) };
    },
    adeganBatal: async (id) => ({ proyek: tampil(getP(id)), dibatalkan: batalKerja((t) => t.project_id === id && t.jenis === 'adegan') }),
    adeganSetujuiSemua: async (id, ids) => {
      const p = getP(id);
      for (const a of p.adegan) if (a.gambar.status === 'siap' && (!ids || ids.includes(a.variasi_id))) a.keputusan = 'setuju';
      return tampil(p);
    },
    adeganGambar: async (id, vid, kunci) => {
      const a = must(getP(id).adegan.find((x) => x.variasi_id === vid && x.kunci === kunci), 'Gambar belum ada');
      return gambarSvg(`${vid.toUpperCase()} · adegan ${kunci.slice(1)}`, 'Sinta', Math.round(hash(vid) * 360), '🧍‍♀️', 270, 480 + 0 * a.gambar.versi);
    },
    adeganGanti: async (id, vid, kunci, f) => {
      const p = getP(id);
      const a = adeganDari(p, vid, kunci);
      void f;
      a.gambar = manualGambar(a.gambar.versi + 1);
      a.keputusan = 'setuju';
      catat(p, 'adegan.ganti', `${vid}/${kunci}`, 'mesin', 'manual');
      return tampil(p);
    },
    adeganPutuskan: async (id, vid, kunci, keputusan) => {
      const p = getP(id);
      adeganDari(p, vid, kunci).keputusan = keputusan;
      return tampil(p);
    },

    // ---- motion
    gerakPerkiraan: async (id, pil = {}) => {
      const p = getP(id);
      const l = lingkupGerak(p, pil);
      const v = new Set(l.map((x) => x.split('/')[0])).size;
      return perkiraan('gerak', l, pil.item ? `${l.length} potongan dibuat ulang` : `${l.length} potongan video (${v} variasi)`, 'potongan', p.inti.mesin_gerak ?? 'motion_control', 0);
    },
    gerakBuat: async (id, pil, token) => {
      const p = getP(id);
      const l = lingkupGerak(p, pil);
      pakai(token, 'gerak', l);
      const out: Mt2Tugas[] = [];
      for (const s of l) {
        const [vid = '', kunci = ''] = s.split('/');
        const x = potonganDari(p, vid, kunci);
        const sebelum = clone(x);
        x.status = 'antre';
        x.alasan = null;
        const t = tugasBaru('gerak', id, p.inti.brand_id, `${vid.toUpperCase()} · potongan ${kunci.slice(1)}`, s);
        out.push(t);
        antreKerja({
          tugas: t,
          mulai: () => {
            x.status = 'membuat';
            if (p.inti.mesin_gerak === 'mc_cepat') {
              x.luar = { kunci: `demo-${s}`, job_id: 'i2v_demo', mulai_at: now(), cepat: true };
              x.proses = 'sedang dibuat gerak cepat · ± 2 menit lagi';
            } else if (p.inti.mesin_gerak === 'motion_control') {
              x.luar = { kunci: `demo-${s}`, job_id: 'mcj_demo', mulai_at: now() };
              x.proses = 'antre ke-2 di Motion Control · ± 45 menit lagi';
            }
          },
          selesai: () => {
            const sc = sceneNow.find((q) => kunciAdegan(q.id) === kunci);
            x.proses = null;
            x.luar = null;
            Object.assign(x, { status: 'siap', sumber: 'mesin', model: p.inti.mesin_gerak === 'mc_cepat' ? 'vidref-to-video' : p.inti.mesin_gerak === 'motion_control' ? 'motion-control' : 'omni-1.2', versi: sebelum.versi + 1, adegan_versi: p.adegan.find((q) => q.variasi_id === vid && q.kunci === kunci)?.gambar.versi ?? null, durasi: sc?.durasi ?? 3, qc: nilaiQc(vid, kunci + x.versi, false), keputusan: 'belum', diubah_at: now() });
            if (sceneUtuh) {
              x.keputusan = 'setuju';
              void api.gabung(id, [vid]);
            }
          },
          batal: () => void Object.assign(x, sebelum, { status: sebelum.status === 'siap' ? 'siap' : 'batal' }),
        });
      }
      return { proyek: tampil(p), tugas: clone(out) };
    },
    gerakBatal: async (id, hanyaUlang) => {
      const lama = new Set(getP(id).potongan.filter((q) => q.versi > 0).map((q) => `${q.variasi_id}/${q.kunci}`));
      const n = batalKerja((t) => t.project_id === id && t.jenis === 'gerak' && (!hanyaUlang || lama.has(t.sasaran)));
      return { proyek: tampil(getP(id)), dibatalkan: n };
    },
    gerakPutar: async (id, vid, kunci) => {
      const x = must(getP(id).potongan.find((q) => q.variasi_id === vid && q.kunci === kunci && q.status === 'siap'), 'Potongan belum jadi');
      return { url: URL.createObjectURL(gambarSvg(`${vid.toUpperCase()} · potongan ${kunci.slice(1)}`, 'cuplikan (demo)', Math.round(hash(vid + kunci) * 360), '🎬', 270, 480 + 0 * x.versi)), gambar: true };
    },
    gerakGanti: async (id, vid, kunci, f) => {
      const p = getP(id);
      const x = potonganDari(p, vid, kunci);
      void f;
      Object.assign(x, { status: 'siap', sumber: 'manual', model: null, versi: x.versi + 1, durasi: 3, qc: null, keputusan: 'ganti', diubah_at: now() });
      catat(p, 'gerak.ganti', `${vid}/${kunci}`, 'mesin', 'manual');
      return tampil(p);
    },

    // ---- quality check
    qcNilai: async (id, ids) => {
      const p = getP(id);
      for (const x of p.potongan) if (x.status === 'siap' && (!ids || ids.includes(x.variasi_id))) x.qc = nilaiQc(x.variasi_id, x.kunci + x.versi, false);
      return { proyek: tampil(p), tugas: [] };
    },
    qcPutuskan: async (id, vid, kunci, keputusan) => {
      const p = getP(id);
      const x = must(p.potongan.find((q) => q.variasi_id === vid && q.kunci === kunci), 'Potongan tidak ditemukan');
      catat(p, `qc.${keputusan}`, `${vid}/${kunci}`, x.keputusan, keputusan, x.qc?.total ?? null);
      x.keputusan = keputusan;
      return tampil(p);
    },

    // ---- join + download
    gabung: async (id, ids) => {
      const p = getP(id);
      const out: Mt2Tugas[] = [];
      for (const v of aktifV(p).filter((q) => !ids || ids.includes(q.variasi_id))) {
        const klip = p.potongan.filter((x) => x.variasi_id === v.variasi_id && x.keputusan === 'setuju' && x.status === 'siap');
        if (!klip.length || klip.some((x) => potonganUsang(x, p.adegan.find((a) => a.variasi_id === x.variasi_id && a.kunci === x.kunci)))) continue; // clips made from an old scene picture are refused, like the server
        let h = p.hasil.find((q) => q.variasi_id === v.variasi_id);
        if (!h) {
          h = { variasi_id: v.variasi_id, status: 'belum', durasi: null, skor_rata: null, ref: null, nama_file: null, alasan: null, dibuat_at: null };
          p.hasil.push(h);
        }
        h.status = 'menggabung';
        const hh = h;
        const t = tugasBaru('gabung', id, p.inti.brand_id, `Gabung ${v.variasi_id.toUpperCase()}`, `hasil/${v.variasi_id}`, 'lokal');
        out.push(t);
        antreKerja({
          tugas: t,
          mulai: () => undefined,
          selesai: () => {
            const skor = klip.filter((x) => x.qc).map((x) => x.qc?.total ?? 0);
            Object.assign(hh, { status: 'siap', durasi: p.inti.durasi_target ?? p.inti.durasi_contoh ?? 14.2, skor_rata: skor.length ? Math.round(skor.reduce((a, b) => a + b, 0) / skor.length) : null, ref: { media_id: `m_hasil_${v.variasi_id}`, version_id: `v_hasil_${v.variasi_id}` }, nama_file: `motion-transfer-${v.variasi_id}.mp4`, dibuat_at: now(), klip_versi: Object.fromEntries(klip.map((x) => [x.kunci, x.versi])) });
          },
          batal: () => void (hh.status = hh.ref ? 'siap' : 'belum'),
        });
      }
      return { proyek: tampil(p), tugas: clone(out) };
    },
    hasilUnduh: async (id, vid) => {
      const h = must(getP(id).hasil.find((q) => q.variasi_id === vid && q.status === 'siap'), 'Hasil belum jadi');
      return gambarSvg(`Hasil ${vid.toUpperCase()}`, `${(h.durasi ?? 0).toFixed(1)} dtk · demo`, Math.round(hash(vid) * 360), '▶', 270, 480);
    },
    hasilPutar: async (id, vid) => {
      const h = must(getP(id).hasil.find((q) => q.variasi_id === vid && q.status === 'siap'), 'Hasil belum jadi');
      return { url: URL.createObjectURL(gambarSvg(`Hasil ${vid.toUpperCase()}`, `${(h.durasi ?? 0).toFixed(1)} dtk · demo`, Math.round(hash(vid) * 360), '▶', 270, 480)), gambar: true };
    },
    hasilZip: async (id) => new Blob([`demo zip ${id}`], { type: 'application/zip' }),
  };

  // The sample project starts with some clips still in the queue: they move on while the page is open.
  for (const p of proyekMap.values()) {
    for (const x of p.potongan.filter((q) => q.status === 'antre' || q.status === 'membuat')) {
      const t = tugasBaru('gerak', p.inti.project_id, p.inti.brand_id, `${x.variasi_id.toUpperCase()} · potongan ${x.kunci.slice(1)}`, `${x.variasi_id}/${x.kunci}`);
      if (x.status === 'membuat') {
        t.state = 'jalan';
        t.mulai_at = now();
      }
      antreKerja({ tugas: t, mulai: () => void (x.status = 'membuat'), selesai: () => void Object.assign(x, { status: 'siap', sumber: 'mesin', model: 'omni-1.2', versi: 1, durasi: sceneNow.find((q) => kunciAdegan(q.id) === x.kunci)?.durasi ?? 3, qc: nilaiQc(x.variasi_id, x.kunci, false), diubah_at: now() }), batal: () => void (x.status = 'batal') });
    }
  }

  function lingkupLokasi(pil: { preset_ids?: string[] | undefined; teks?: { nama: string }[] | undefined; ulang_ids?: string[] | undefined }): string[] {
    return [...(pil.preset_ids ?? []).filter((x) => !pustaka.lokasi.some((q) => q.preset_id === x)).map((x) => `lokasi/${x}`), ...(pil.teks ?? []).map((t) => `lokasi/teks/${t.nama}`), ...(pil.ulang_ids ?? []).map((x) => `lokasi/${x}`)];
  }
  return api;
}
