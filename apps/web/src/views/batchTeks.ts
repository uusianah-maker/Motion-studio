import type { BatchPeringatan, BatchRow, BatchTable, EngineBatchInfo, EngineJob } from '../api';

/**
 * Batch Remix: kata-kata di layar dan aturan kecil yang bisa diuji tanpa layar.
 * Semua teks bahasa Indonesia sehari-hari (keputusan owner: tanpa istilah Inggris/teknis).
 */

/** Satu narasi paling banyak jadi 3 varian (aturan mesin). Dipakai untuk "perkiraan paling banyak". */
export const MAKS_VARIAN_PER_NARASI = 3;
export const MAKS_VARIAN = 50;
/** Pemilihan video bahan sekali unggah: lebih dari ini dibuang (mesin dan server membatasi). */
export const MAKS_VIDEO_UNGGAH = 50;

// ------------------------------------------------------------------ nama batch (A6)

/** Tanggal hari ini menurut jam Jakarta (WIB), bentuk 2026-12-16 (bukan jam internasional UTC). */
export function tanggalWib(d: Date = new Date()): string {
  const wib = new Date(d.getTime() + 7 * 3_600_000);
  return wib.toISOString().slice(0, 10);
}

/** Jam Susun (HH.MM) menurut jam Jakarta. */
export function jamWib(d: Date = new Date()): string {
  const wib = new Date(d.getTime() + 7 * 3_600_000);
  return wib.toISOString().slice(11, 16).replace(':', '.');
}

const KARAKTER_BOLEH = /[^A-Za-z0-9_.-]/g;

/** Kode merek yang aman untuk nama folder (huruf, angka, _ . -). */
export function kodeAman(kode: string | undefined | null): string {
  return (kode ?? '').replace(KARAKTER_BOLEH, '').slice(0, 20);
}

/** Nama batch bawaan: kode merek + tanggal Jakarta, mis. ALN_2026-12-16_footage. */
export function namaBatchBawaan(kode: string | undefined | null, d: Date = new Date()): string {
  const k = kodeAman(kode);
  return `${k ? `${k}_` : ''}${tanggalWib(d)}_footage`;
}

/** Batch milik merek: namanya diawali kode merek dan garis bawah (ALN_2026-12-16_footage). semua = tampilkan juga batch lama tanpa awalan; tetap = batch yang sedang terpilih selalu ikut. Merek tanpa kode: semua batch. */
export function batchMerek<T extends { batch: string }>(batches: T[], kode: string | undefined | null, semua: boolean, tetap = ''): T[] {
  const k = kodeAman(kode);
  if (semua || !k) return batches;
  return batches.filter((b) => b.batch.startsWith(`${k}_`) || (!!tetap && b.batch === tetap));
}

/** Nama batch yang diketik: karakter yang tidak boleh dibuang, tapi pemakai diberi tahu apa yang dibuang. */
export function bersihkanNama(mentah: string): { nama: string; dibuang: string[] } {
  const dibuang = [...new Set([...mentah].filter((c) => /[^A-Za-z0-9_.-]/.test(c)))];
  return { nama: mentah.replace(KARAKTER_BOLEH, ''), dibuang };
}

export function namaKarakter(c: string): string {
  return c === ' ' ? 'spasi' : `“${c}”`;
}

export function catatanKarakterDibuang(dibuang: string[]): string | null {
  if (!dibuang.length) return null;
  return `${dibuang.map(namaKarakter).join(', ')} tidak boleh dipakai di nama batch, jadi dihapus. Yang boleh: huruf, angka, garis bawah (_), titik, dan strip (-).`;
}

export function namaBatchSah(nama: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(nama) && !nama.includes('..');
}

/** Kenapa nama batch ditolak, dalam kalimat biasa; null kalau namanya sah. */
export function alasanNamaBatch(nama: string): string | null {
  if (namaBatchSah(nama)) return null;
  if (nama.includes('..')) return 'Nama batch tidak boleh memuat dua titik berurutan.';
  return 'Nama batch harus diawali huruf atau angka.';
}

/** Peringatan kalau nama batch baru sama dengan batch yang sudah ada (videonya DITAMBAHKAN, bukan batch baru). */
export function peringatanBatchAda(nama: string, daftar: EngineBatchInfo[] | undefined | null): string | null {
  const ada = (daftar ?? []).find((b) => b.batch === nama);
  if (!ada) return null;
  return `Batch ini sudah ada, video akan DITAMBAHKAN (sekarang ada ${ada.footage} video). Kalau ini batch merek lain, ganti namanya.`;
}

// ------------------------------------------------------------------ jumlah varian (B5)

/** Jumlah yang diketik: kosong atau sedang diketik boleh; hasil null kalau belum sah. */
export function bacaJumlah(teks: string): number | null {
  if (!/^\d{1,3}$/.test(teks.trim())) return null;
  const n = Number(teks.trim());
  return n >= 1 && n <= MAKS_VARIAN ? n : null;
}

/** Perkiraan paling banyak varian dari sejumlah narasi (satu narasi paling banyak 3 varian). */
export function perkiraanMaks(narasi: number): number {
  return Math.min(MAKS_VARIAN, Math.max(0, narasi) * MAKS_VARIAN_PER_NARASI);
}

export function ketJumlah(narasi: number | null, diminta: number | null, suaraPustaka = false): { teks: string; kurang: boolean } {
  if (suaraPustaka) return { teks: `Paling banyak ${MAKS_VARIAN} varian sekali susun (memakai suara dari Pustaka).`, kurang: false };
  if (narasi === null) return { teks: `Paling banyak ${MAKS_VARIAN} varian sekali susun.`, kurang: false };
  if (narasi <= 0) return { teks: 'Batch ini belum punya narasi (suara orang bicara) yang bisa dipakai, jadi belum ada varian yang bisa dibuat.', kurang: true };
  const maks = perkiraanMaks(narasi);
  const dasar = `Perkiraan paling banyak ${maks} varian (${narasi} narasi, satu narasi paling banyak ${MAKS_VARIAN_PER_NARASI} varian).`;
  if (diminta !== null && diminta > maks) return { teks: `${dasar} Kamu minta ${diminta}, jadi yang jadi bisa lebih sedikit. Tambah video narasi kalau perlu lebih banyak.`, kurang: true };
  return { teks: dasar, kurang: false };
}

// ------------------------------------------------------------------ alasan tombol mati (B1)

export interface SyaratSusun {
  terpasang: boolean | null;
  adaMerek: boolean;
  kodeMerek: boolean;
  batch: string;
  gaya: string;
  jumlahSah: boolean;
  sibuk: boolean;
  jobJalan: boolean;
}

/** Alasan tombol utama mati saat "Hanya gambar" dicentang: Batch selalu narasi saja, jadi narasi harus datang dari batch lain. */
export function alasanHanyaGambar(hanyaGambar: boolean, narasiLain: string): string | null {
  return hanyaGambar && !narasiLain.trim() ? 'Hanya gambar berarti tidak ada suara orang. Pilih “Narasi dari batch lain” di Pengaturan lain, atau hilangkan centang Hanya gambar.' : null;
}

/** Satu kalimat alasan kenapa tombol Susun mati, atau null kalau boleh ditekan. */
export function alasanSusunMati(s: SyaratSusun): string | null {
  if (s.terpasang === false) return 'Mesin belum terpasang di server ini. Hubungi tim teknis.';
  if (s.terpasang === null) return 'Sebentar, memeriksa mesin…';
  if (!s.adaMerek) return 'Pilih merek dulu.';
  if (!s.kodeMerek) return 'Merek ini belum punya kode. Isi dulu di pengaturan merek, lalu susun lagi.';
  if (!s.batch.trim()) return 'Pilih video bahan dulu: unggah video baru, atau pakai video bahan yang sudah diunggah.';
  if (!s.gaya) return 'Pilih gaya edit dulu.';
  if (!s.jumlahSah) return `Isi jumlah varian antara 1 dan ${MAKS_VARIAN}.`;
  if (s.jobJalan) return 'Penyusunan sebelumnya masih berjalan. Tunggu selesai atau batalkan dulu.';
  if (s.sibuk) return 'Sedang memproses…';
  return null;
}

export interface SyaratBuat {
  sibuk: boolean;
  dipilih: number;
  belum: number | null;
  sedang: number;
  diubah: number;
  semuaSudah: boolean;
  menunggu: number;
}

/** Alasan tombol "buat video" mati, atau null kalau boleh. */
export function alasanBuatMati(s: SyaratBuat): string | null {
  if (s.sibuk) return 'Sedang memproses…';
  if (!s.dipilih) return 'Pilih dulu varian yang mau dibuat jadi video (tombol ✓ Pilih di tabel).';
  if (s.semuaSudah) return 'Semua varian yang dipilih sudah jadi video. Ambil videonya di menu Hasil.';
  if (s.sedang > 0 && !s.belum && !s.menunggu) return `${s.sedang} video sedang dibuat. Tunggu sampai selesai.`;
  if (s.diubah > 0 && !s.belum && !s.menunggu) return `${s.diubah} varian diubah di Edit setelah dipilih. Setujui ulang dulu di Edit (tombol “✎ Buka di Edit”), baru bisa dibuat videonya.`;
  return null;
}

export function labelBuat(s: { dipilih: number; menunggu: number; belum: number | null; sedang: number; diubah: number; semuaSudah: boolean }): string {
  if (!s.dipilih) return '▶ Buat video dari varian yang dipilih';
  if (s.menunggu > 0) return `▶ Simpan ${s.menunggu} perubahan lalu buat video`;
  if (s.semuaSudah) return '✓ Semua sudah jadi video';
  if (s.belum !== null && s.belum > 0) return `▶ Buat ${s.belum} video yang belum dibuat`;
  if (s.sedang > 0) return `⏳ ${s.sedang} video sedang dibuat`;
  if (s.diubah > 0) return `⚠ ${s.diubah} varian diubah setelah dipilih`;
  return `▶ Buat ${s.dipilih} video dari varian yang dipilih`;
}

// ------------------------------------------------------------------ peringatan per varian (A1, A4)

export const LEVEL_TEKS: Record<BatchPeringatan['level'], string> = { block: 'Penting', warn: 'Perlu dicek', info: 'Catatan' };
const URUT: Record<BatchPeringatan['level'], number> = { block: 0, warn: 1, info: 2 };

/** Peringatan varian, yang paling penting di atas. Pesan dari mesin sudah kalimat biasa: ditampilkan apa adanya. */
export function peringatanUrut(row: Partial<BatchRow>): BatchPeringatan[] {
  return [...(row.peringatan ?? [])].sort((a, b) => (URUT[a.level] ?? 1) - (URUT[b.level] ?? 1));
}

/** Tanda ⚠ di tabel: cek otomatis tidak lulus, atau varian uji (musik tanpa lisensi). */
export function perluTanda(row: Partial<BatchRow>): boolean {
  return row.qc_lulus === false || row.bukan_iklan === true || row.status_cek === 'gagal';
}

/** "Pilih semua" hanya memilih varian yang aman: bukan ⚠, bukan uji, tidak rusak. */
export function ikutPilihSemua(row: Partial<BatchRow>, rusak?: string): boolean {
  if (rusak || row.rusak) return false;
  if (row.ikut_pilih_semua === false) return false;
  return !perluTanda(row);
}

export function adaIsiTanda(row: Partial<BatchRow>): boolean {
  return (row.peringatan?.length ?? 0) + (row.kalimat_dibuang?.length ?? 0) > 0;
}

/** Alasan varian ⚠ tanpa daftar dari mesin (batch lama): tetap ada kalimat yang bisa dibaca. */
export function alasanCadangan(row: Partial<BatchRow>): string | null {
  if (row.bukan_iklan) return 'Varian ini hanya untuk uji coba (memakai musik tanpa lisensi iklan), bukan untuk iklan.';
  if (row.qc_lulus === false) return 'Cek otomatis menandai varian ini bermasalah, tetapi batch lama ini tidak menyimpan alasannya. Susun ulang batch untuk melihat alasannya.';
  return null;
}

export function ketKalimatDibuang(k: { teks: string; pesan: string }): string {
  return `${k.teks} — ${k.pesan}`;
}

// ------------------------------------------------------------------ penolakan mesin (A2)

export interface NarasiTolak {
  id: string;
  pesan: string;
  tindakan: string;
}

/** Narasi yang ditolak: yang punya saran tindakan ditampilkan; yang kosong tindakannya (hanya jadi gambar) dikelompokkan. */
export function pisahNarasiTolak(daftar: NarasiTolak[] | undefined | null): { penting: NarasiTolak[]; hanyaGambar: NarasiTolak[] } {
  const penting: NarasiTolak[] = [];
  const hanyaGambar: NarasiTolak[] = [];
  for (const n of daftar ?? []) (n.tindakan?.trim() ? penting : hanyaGambar).push(n);
  return { penting, hanyaGambar };
}

export function adaRincianTabel(t: Pick<BatchTable, 'vo_ditolak' | 'calon_ditolak_pesan' | 'saran_tindakan' | 'alasan_kurang'>): boolean {
  const p = pisahNarasiTolak(t.vo_ditolak);
  return p.penting.length + p.hanyaGambar.length + (t.calon_ditolak_pesan?.length ?? 0) + (t.saran_tindakan?.length ?? 0) > 0 || !!t.alasan_kurang;
}

// ------------------------------------------------------------------ status susun & riwayat (B6, B10)

export const STATUS_SUSUN: Record<EngineJob['state'], string> = {
  menunggu: 'Menunggu giliran',
  berjalan: 'Sedang disusun',
  siap: 'Selesai disusun',
  ditolak: 'Tidak ada varian yang jadi',
  gagal: 'Gagal',
};

/** Status pemisahan video bahan (bukan penyusunan varian). */
export const STATUS_PISAH: Record<EngineJob['state'], string> = {
  menunggu: 'Menunggu giliran',
  berjalan: 'Sedang dipisah',
  siap: 'Selesai dipisah',
  ditolak: 'Tidak bisa dipisah',
  gagal: 'Gagal dipisah',
};

export function labelStatusSusun(job: Pick<EngineJob, 'state' | 'dibatalkan'>, jenis: 'susun' | 'pisah' = 'susun'): string {
  if (job.dibatalkan) return 'Dibatalkan';
  return (jenis === 'pisah' ? STATUS_PISAH : STATUS_SUSUN)[job.state];
}

/** Pekerjaan yang proyek atau job-nya sudah tidak ada (dihapus ke Sampah): bertanya lagi tidak akan menolong. */
export const galatTidakAda = (e: unknown): boolean => !!e && typeof e === 'object' && (e as { status?: unknown }).status === 404;

/** Nama tahap kerja mesin dalam bahasa sehari-hari. */
export const TAHAP_SUSUN: Record<string, string> = {
  antre: 'Menunggu giliran',
  mulai: 'Memulai',
  cek_gambar_diam: 'Memeriksa gambar diam di video bahan lama',
  cek_input: 'Memeriksa bahan',
  gabung: 'Menggabungkan video',
  transkrip: 'Membaca ucapan',
  rencana: 'Menyusun varian',
  susun: 'Menyusun potongan',
  tulis: 'Menulis hasil',
  pisah: 'Memisah suara',
  shot_library: 'Membaca potongan gambar',
  stem_splitter: 'Memisah suara',
  video_gagal: 'Melewati video yang rusak',
  qc: 'Memeriksa hasil',
  selesai: 'Selesai',
};

export function namaTahap(tahap: string): string {
  return TAHAP_SUSUN[tahap] ?? 'Sedang bekerja';
}

/** Pesan galat tanpa kode teknis (kode seperti BUSY atau PRECONDITION tidak berguna bagi pemakai). */
export function pesanGalat(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string' && (e as { message: string }).message) return (e as { message: string }).message;
  return 'Terjadi masalah yang tidak dikenal. Coba lagi sebentar lagi.';
}

export function tanggalRiwayat(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(/\./g, '.');
}

export interface RingkasRiwayat {
  varian: number | null;
  disetujui: number | null;
  dibuat: number | null;
}

export function ketRingkasRiwayat(r: RingkasRiwayat | undefined): string {
  if (!r) return 'memuat…';
  const bagian: string[] = [];
  bagian.push(r.varian === null ? 'jumlah varian belum terbaca' : `${r.varian} varian`);
  if (r.disetujui !== null) bagian.push(`${r.disetujui} dipilih`);
  if (r.dibuat !== null) bagian.push(`${r.dibuat} jadi video`);
  return bagian.join(', ');
}

/** Proyek "Video bahan …" (dulu "Footage …", unggahan video bahan) bukan batch susunan: tidak ikut daftar Batch sebelumnya. */
export function proyekUnggahan(nama: string | undefined): boolean {
  return /^(Footage|Video bahan)\s/i.test(nama ?? '');
}

/** Pesan untuk panel Susun yang butuh mesin lebih baru. */
export function pesanMesinBelumMendukung(): string {
  return 'Mesin di server ini belum bisa mengerjakan langkah ini. Hubungi tim teknis supaya mesinnya diperbarui.';
}

// ------------------------------------------------------------------ kemajuan satu baris & ringkasan pengaturan (17 Des)

export type StatusLangkah = 'belum' | 'jalan' | 'selesai' | 'gagal';
export interface LangkahKemajuan {
  id: 'unggah' | 'pisah' | 'susun' | 'selesai';
  label: string;
  status: StatusLangkah;
}

const hidup = (j: Pick<EngineJob, 'state'> | null | undefined) => j?.state === 'menunggu' || j?.state === 'berjalan';
const gagalJob = (j: Pick<EngineJob, 'state'> | null | undefined) => j?.state === 'gagal' || j?.state === 'ditolak';

/**
 * Satu baris langkah: Unggah → Pisahkan → Susun → Selesai. Dua langkah pertama hanya ada kalau video bahan baru
 * diunggah lewat tombol yang sama; batch yang sudah ada langsung mulai dari Susun.
 */
export function langkahKemajuan(s: { denganUnggah: boolean; mengunggah: boolean; pisah: Pick<EngineJob, 'state'> | null; menyusun: boolean; susun: Pick<EngineJob, 'state'> | null }): LangkahKemajuan[] {
  const out: LangkahKemajuan[] = [];
  if (s.denganUnggah) {
    out.push({ id: 'unggah', label: 'Unggah', status: s.mengunggah ? 'jalan' : s.pisah ? 'selesai' : 'belum' });
    out.push({ id: 'pisah', label: 'Pisahkan', status: !s.pisah ? 'belum' : hidup(s.pisah) ? 'jalan' : gagalJob(s.pisah) ? 'gagal' : 'selesai' });
  }
  out.push({ id: 'susun', label: 'Susun', status: s.menyusun || hidup(s.susun) ? 'jalan' : gagalJob(s.susun) ? 'gagal' : s.susun?.state === 'siap' ? 'selesai' : 'belum' });
  out.push({ id: 'selesai', label: 'Selesai', status: s.susun?.state === 'siap' ? 'selesai' : 'belum' });
  return out;
}

/** Berapa pengaturan di "Pengaturan lain" yang bukan nilai bawaan (untuk judul lipatan). */
export function hitungDiubah(s: { namaSendiri: boolean; hanyaGambar: boolean; narasiLain: boolean; gayaLain: boolean; suaraPustaka: boolean; akunLain: boolean; hakPakai: boolean; buang: number }): number {
  return [s.namaSendiri, s.hanyaGambar, s.narasiLain, s.gayaLain, s.suaraPustaka, s.akunLain, s.hakPakai, s.buang > 0].filter(Boolean).length;
}

export function ketDiubah(n: number): string {
  return n > 0 ? `${n} diubah` : 'semua bawaan';
}

// ------------------------------------------------------------------ unggah lalu susun otomatis (17 Des)

/** Setelah pemisahan selesai: batch mana yang langsung disusun? Hanya kalau tombol "Buat varian" yang memulai unggahnya di halaman ini (muat ulang di tengah = tidak otomatis). */
export function setelahPisah(rantai: boolean, batch: string, siap = true): { rantai: boolean; antrean: string | null } {
  return { rantai: false, antrean: rantai && siap ? batch : null };
}

/** Batch yang baru dipisah ada di daftar mesin dan siap disusun (punya video bahan)? Kalau semua video dilewati mesin, jawabannya tidak. */
export function batchSiapDisusun(daftar: { batch: string; siap_batch: boolean }[] | null | undefined, batch: string): boolean {
  return !!daftar?.some((b) => b.batch === batch && b.siap_batch);
}

export const KET_PISAH_KOSONG = (batch: string) =>
  `Video sudah diproses tapi tidak ada yang bisa dipakai (semua dilewati), jadi batch ${batch} belum bisa disusun. Lihat alasannya di bawah, lalu unggah video lain.`;

/** Giliran susun otomatis: tunggu sampai batch itu terpilih; susun kalau syaratnya lengkap; kalau tidak, lepas dan beri tahu (jangan menyusun belakangan tanpa diminta). */
export function aksiAntrean(s: { antrean: string | null; batchName: string; alasanSusun: string | null }): 'diam' | 'susun' | 'lepas' {
  if (!s.antrean || s.batchName !== s.antrean) return 'diam';
  return s.alasanSusun ? 'lepas' : 'susun';
}

/** Pemisahan yang ditunggu gagal atau ditolak: tidak ada yang disusun otomatis. Job lama (id berbeda) tidak dihitung. */
export function rantaiBatal(s: { rantai: boolean; job: { job_id: string; state: EngineJob['state'] } | null; jobSekarang: string | null | undefined }): boolean {
  return s.rantai && !!s.job && s.job.job_id === s.jobSekarang && (s.job.state === 'gagal' || s.job.state === 'ditolak');
}

export function ketRantaiLepas(batch: string, alasan: string | null): string {
  return `Video sudah dipisah dan batch ${batch} sudah terpilih, tapi belum bisa disusun otomatis${alasan ? `: ${alasan}` : '.'} Klik “Buat varian” kalau sudah siap.`;
}
export const KET_PISAH_SELESAI = (batch: string) => `Video sudah dipisah. Batch ${batch} sudah terpilih; klik “Buat varian” untuk menyusunnya.`;
