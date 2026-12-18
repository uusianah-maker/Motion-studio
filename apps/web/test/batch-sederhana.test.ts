// Batch Remix, layar sederhana (17 Des): satu tombol "Buat varian", unggah lalu susun otomatis, pengaturan dan riwayat dilipat.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  KET_PISAH_KOSONG,
  KET_PISAH_SELESAI,
  alasanHanyaGambar,
  batchMerek,
  batchSiapDisusun,
  aksiAntrean,
  alasanSusunMati,
  hitungDiubah,
  ketDiubah,
  ketRantaiLepas,
  langkahKemajuan,
  rantaiBatal,
  setelahPisah,
} from '../src/views/batchTeks';

const baca = (f: string) => readFileSync(new URL(`../src/views/${f}`, import.meta.url), 'utf8');
const st = (l: ReturnType<typeof langkahKemajuan>) => l.map((x) => `${x.id}:${x.status}`).join(' ');

describe('satu baris langkah: Unggah → Pisahkan → Susun → Selesai', () => {
  const dasar = { denganUnggah: true, mengunggah: false, pisah: null, menyusun: false, susun: null };
  it('batch yang sudah ada: hanya Susun dan Selesai', () => {
    expect(st(langkahKemajuan({ ...dasar, denganUnggah: false }))).toBe('susun:belum selesai:belum');
    expect(st(langkahKemajuan({ ...dasar, denganUnggah: false, menyusun: true }))).toBe('susun:jalan selesai:belum');
    expect(st(langkahKemajuan({ ...dasar, denganUnggah: false, susun: { state: 'siap' } }))).toBe('susun:selesai selesai:selesai');
  });
  it('video baru: mengunggah, memisah, menyusun, selesai berurutan', () => {
    expect(st(langkahKemajuan({ ...dasar, mengunggah: true }))).toBe('unggah:jalan pisah:belum susun:belum selesai:belum');
    expect(st(langkahKemajuan({ ...dasar, pisah: { state: 'berjalan' } }))).toBe('unggah:selesai pisah:jalan susun:belum selesai:belum');
    expect(st(langkahKemajuan({ ...dasar, pisah: { state: 'siap' }, menyusun: true }))).toBe('unggah:selesai pisah:selesai susun:jalan selesai:belum');
    expect(st(langkahKemajuan({ ...dasar, pisah: { state: 'siap' }, susun: { state: 'berjalan' } }))).toBe('unggah:selesai pisah:selesai susun:jalan selesai:belum');
    expect(st(langkahKemajuan({ ...dasar, pisah: { state: 'siap' }, susun: { state: 'siap' } }))).toBe('unggah:selesai pisah:selesai susun:selesai selesai:selesai');
  });
  it('gagal atau ditolak ditandai, dan Selesai tetap belum', () => {
    expect(st(langkahKemajuan({ ...dasar, pisah: { state: 'gagal' } }))).toContain('pisah:gagal');
    expect(st(langkahKemajuan({ ...dasar, pisah: { state: 'siap' }, susun: { state: 'ditolak' } }))).toBe('unggah:selesai pisah:selesai susun:gagal selesai:belum');
  });
});

describe('rantai: batch kosong dan Hanya gambar', () => {
  it('semua video dilewati mesin: batch tidak siap, rantai dilepas, tidak ada antrean', () => {
    const daftar = [{ batch: 'kosong', siap_batch: false }, { batch: 'ok', siap_batch: true }];
    expect(batchSiapDisusun(daftar, 'kosong')).toBe(false);
    expect(batchSiapDisusun(daftar, 'ok')).toBe(true);
    expect(batchSiapDisusun(null, 'ok')).toBe(false);
    expect(setelahPisah(true, 'kosong', false)).toEqual({ rantai: false, antrean: null });
    expect(setelahPisah(true, 'ok', true)).toEqual({ rantai: false, antrean: 'ok' });
    expect(KET_PISAH_KOSONG('kosong')).toContain('semua dilewati');
  });
  it('Hanya gambar tanpa narasi dari batch lain: tombol utama mati dengan satu kalimat', () => {
    expect(alasanHanyaGambar(true, '')).toContain('Narasi dari batch lain');
    expect(alasanHanyaGambar(true, 'B2')).toBeNull();
    expect(alasanHanyaGambar(false, '')).toBeNull();
  });
});

describe('rantai unggah → susun otomatis', () => {
  it('pemisahan selesai di halaman yang sama: batch itu langsung diantre untuk disusun', () => {
    expect(setelahPisah(true, 'ALN_2026-12-17_footage')).toEqual({ rantai: false, antrean: 'ALN_2026-12-17_footage' });
  });
  it('halaman dimuat ulang di tengah (tidak ada rantai): batch terpilih saja, tidak disusun sendiri', () => {
    expect(setelahPisah(false, 'ALN_2026-12-17_footage')).toEqual({ rantai: false, antrean: null });
    expect(KET_PISAH_SELESAI('B1')).toContain('klik “Buat varian”');
  });
  it('antrean menunggu sampai batch itu terpilih, lalu menyusun satu kali kalau syaratnya lengkap', () => {
    expect(aksiAntrean({ antrean: null, batchName: 'B1', alasanSusun: null })).toBe('diam');
    expect(aksiAntrean({ antrean: 'B1', batchName: 'lain', alasanSusun: null })).toBe('diam');
    expect(aksiAntrean({ antrean: 'B1', batchName: 'B1', alasanSusun: null })).toBe('susun');
  });
  it('syarat tidak lengkap (misalnya jumlah diubah jadi salah): dilepas dan diberi tahu, tidak menyusun belakangan', () => {
    const alasan = alasanSusunMati({ terpasang: true, adaMerek: true, kodeMerek: true, batch: 'B1', gaya: 'x', jumlahSah: false, sibuk: false, jobJalan: false });
    expect(aksiAntrean({ antrean: 'B1', batchName: 'B1', alasanSusun: alasan })).toBe('lepas');
    expect(ketRantaiLepas('B1', alasan)).toContain('batch B1 sudah terpilih');
    expect(ketRantaiLepas('B1', alasan)).toContain('1 dan 50');
  });
  it('pemisahan gagal membatalkan rantai; job lama dengan id berbeda tidak dihitung', () => {
    expect(rantaiBatal({ rantai: true, job: { job_id: 'j2', state: 'gagal' }, jobSekarang: 'j2' })).toBe(true);
    expect(rantaiBatal({ rantai: true, job: { job_id: 'j2', state: 'ditolak' }, jobSekarang: 'j2' })).toBe(true);
    expect(rantaiBatal({ rantai: true, job: { job_id: 'j1', state: 'gagal' }, jobSekarang: 'j2' })).toBe(false); // sisa job lama
    expect(rantaiBatal({ rantai: true, job: { job_id: 'j2', state: 'berjalan' }, jobSekarang: 'j2' })).toBe(false);
    expect(rantaiBatal({ rantai: false, job: { job_id: 'j2', state: 'gagal' }, jobSekarang: 'j2' })).toBe(false);
  });
  it('urutan lengkap: klik → pisah selesai → batch terpilih → susun satu kali', () => {
    let rantai = true; // tombol diklik, unggahan berhasil dimulai
    let antrean: string | null = null;
    let batchName = 'lama';
    const susun: string[] = [];
    const putar = () => {
      const a = aksiAntrean({ antrean, batchName, alasanSusun: null });
      if (a === 'diam') return;
      antrean = null;
      if (a === 'susun') susun.push(batchName);
    };
    putar();
    expect(susun).toEqual([]); // masih memisah
    ({ rantai, antrean } = setelahPisah(rantai, 'baru')); // pisah selesai
    putar();
    expect(susun).toEqual([]); // batch belum terpilih
    batchName = 'baru';
    putar();
    putar();
    expect(susun).toEqual(['baru']); // tepat satu kali
    expect(rantai).toBe(false);
  });
});

describe('ringkasan "Pengaturan lain"', () => {
  const bawaan = { namaSendiri: false, hanyaGambar: false, narasiLain: false, gayaLain: false, suaraPustaka: false, akunLain: false, hakPakai: false, buang: 0 };
  it('semua bawaan = 0 diubah; tiap yang diubah dihitung satu', () => {
    expect(hitungDiubah(bawaan)).toBe(0);
    expect(ketDiubah(0)).toBe('semua bawaan');
    expect(hitungDiubah({ ...bawaan, hakPakai: true, buang: 3 })).toBe(2);
    expect(ketDiubah(2)).toBe('2 diubah');
    expect(hitungDiubah({ namaSendiri: true, hanyaGambar: true, narasiLain: true, gayaLain: true, suaraPustaka: true, akunLain: true, hakPakai: true, buang: 1 })).toBe(8);
  });
});

describe('susunan layar Batch Remix', () => {
  const v = baca('BatchView.tsx');
  it('satu kartu utama berisi empat langkah bernomor lalu SATU tombol "Buat varian"', () => {
    const kartu = v.slice(v.indexOf('aria-label="Susun batch"'), v.indexOf('aria-label="Kemajuan"'));
    for (const k of ['<Langkah no={1} judul="Merek">', '<Langkah no={2} judul="Video bahan">', '<BatchTemplate', 'nomor={3}', '<Langkah no={4} judul="Jumlah varian">', '{labelUtama}', 'Unggah video baru', 'Pakai video bahan yang sudah diunggah']) expect(kartu, k).toContain(k);
    expect((kartu.match(/onClick=\{\(\) => void buatVarian\(\)\}/g) ?? []).length).toBe(1);
    expect(kartu).not.toContain('Susun {');
  });
  it('"Pengaturan lain" dilipat (tidak open) dan memuat semua isian lain beserta tautan ke menu Potongan', () => {
    const lipat = v.slice(v.indexOf('<details className="lipatan pengaturanLain"'), v.indexOf('</details>', v.indexOf('<details className="lipatan pengaturanLain"')));
    expect(lipat).not.toMatch(/<details[^>]*\bopen\b/);
    expect(lipat).toContain('ketDiubah(diubah)');
    for (const k of ['<PengaturanUnggah', 'Narasi dari batch lain', 'Gaya edit', '<SuaraPilihan', 'Akun TikTok milik merek ini', 'Video bahan jelas milik merek', 'Buang kalimat narasi jenis ini', 'Buka menu Potongan']) expect(lipat, k).toContain(k);
    // isian jarang diubah tidak lagi ada di layar utama
    const luar = v.slice(v.indexOf('aria-label="Susun batch"'), v.indexOf('<details className="lipatan pengaturanLain"'));
    for (const k of ['Akun TikTok', 'Gaya edit', 'Narasi dari batch lain', 'Buang kalimat']) expect(luar, k).not.toContain(k);
  });
  it('jumlah varian bawaan 5', () => {
    expect(v).toContain("useSessionState('batch.jumlah', 5)");
    expect(v).toContain("setJumlahTeks('5')");
  });
  it('daftar varian: tombol "Buat video" dan "Pilih semua yang aman" di atas tabel, "Buat video" tetap di bawah', () => {
    const tabel = v.slice(v.indexOf('aria-label="Tabel batch"'), v.indexOf('aria-label="Batch sebelumnya"'));
    const atas = tabel.indexOf('batchAksiAtas');
    const tbl = tabel.indexOf('<table');
    const bawah = tabel.lastIndexOf('onClick={() => void buatVideo()}');
    expect(atas).toBeGreaterThan(0);
    expect(atas).toBeLessThan(tbl);
    expect(tabel.indexOf('Pilih semua yang aman')).toBeLessThan(tbl);
    expect(tabel.indexOf('onClick={() => void buatVideo()}')).toBeLessThan(tbl);
    expect(bawah).toBeGreaterThan(tbl);
    // perilaku lama tetap ada
    for (const k of ['Simpan pilihan saja', '✎ Buka di Edit', 'uji coba', 'rusak', 'rincian', 'Alasan peringatan', 'Hasil pembuatan video']) expect(tabel, k).toContain(k);
    expect(v).toContain("'▦ Buat varian'");
    expect(v).toContain('tandaiMulaiDisini(j.job_id)'); // unduh otomatis tetap
  });
  it('"Batch sebelumnya" dilipat bawaan dengan jumlah di judul', () => {
    const r = v.slice(v.indexOf('aria-label="Batch sebelumnya"'));
    expect(r).toMatch(/<details className="lipatan riwayatLipat">/);
    expect(r).toContain('({jobs.length})');
  });
  it('"Mulai dari awal" tetap ada tetapi kecil, dan tetap tanya sebelum membuang pilihan', () => {
    expect(v).toMatch(/className="linkBtn small"[^>]*\n?[^>]*onClick=\{\(\) => mulaiBaru\(\)\}/);
    expect(v).toContain('const lepasPilihan');
  });
  it('kemajuan satu kartu: satu baris langkah, bisa dibatalkan, alasan ditolak tetap tampil', () => {
    const k = v.slice(v.indexOf('aria-label="Kemajuan"'), v.indexOf('aria-label="Memuat tabel"'));
    for (const k2 of ['<BarisLangkah', "jenis=\"pisah\"", 'Batalkan pemisahan ini?', 'Batalkan penyusunan ini?', '<RincianPenolakan', 'Catatan susun otomatis']) expect(k, k2).toContain(k2);
  });
  it('tidak ada pembatasan peran dan tetap narasi saja; data ke mesin tidak berubah', () => {
    expect(v).not.toMatch(/role\s*[!=]==/);
    expect(v).toContain("tujuan: 'konversi'");
    expect(v).toContain("mode_ops: 'u3'");
    expect(v).toContain('hak_pakai_jelas: hak');
    expect(v).toContain('buang_otomatis: buang');
    expect(v).not.toMatch(/audio_pilihan|izinkan_musik|PisahPanel/);
  });
  it('layar HP: kolom Potongan dan Durasi diringkas, tanpa geser ke samping', () => {
    const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
    expect(css).toMatch(/@media \(max-width: 700px\)[^}]*\{[^@]*\.kolomRinci \{ display: none/);
    expect(v).toContain('className="kolomRinci"');
  });
  it('kalimat tombol mati untuk video bahan menyebut dua pilihan, bukan kartu yang sudah tidak ada', () => {
    const a = alasanSusunMati({ terpasang: true, adaMerek: true, kodeMerek: true, batch: '', gaya: 'x', jumlahSah: true, sibuk: false, jobJalan: false });
    expect(a).toContain('unggah video baru');
    expect(a).not.toContain('di atas');
  });
});

describe('batch hanya milik merek yang dipilih', () => {
  const daftar = [{ batch: 'ALN_2026-12-16_footage' }, { batch: 'AYS_2026-12-17_footage' }, { batch: '2026-11-13_video-winning' }, { batch: 'ALN_2026-12-10_footage' }];
  it('hanya yang diawali kode merek dan garis bawah', () => {
    expect(batchMerek(daftar, 'ALN', false).map((b) => b.batch)).toEqual(['ALN_2026-12-16_footage', 'ALN_2026-12-10_footage']);
    expect(batchMerek(daftar, 'AYS', false).map((b) => b.batch)).toEqual(['AYS_2026-12-17_footage']);
  });
  it('awalan mirip tidak ikut (ALNX_ bukan ALN_)', () => {
    expect(batchMerek([{ batch: 'ALNX_2026-12-16_footage' }], 'ALN', false)).toEqual([]);
  });
  it('tautan "tampilkan batch lain" membuka semua, termasuk batch lama tanpa awalan', () => {
    expect(batchMerek(daftar, 'ALN', true)).toHaveLength(4);
  });
  it('batch yang sedang terpilih tetap ada di daftar; merek tanpa kode melihat semua', () => {
    expect(batchMerek(daftar, 'ALN', false, '2026-11-13_video-winning').map((b) => b.batch)).toContain('2026-11-13_video-winning');
    expect(batchMerek(daftar, '', false)).toHaveLength(4);
  });
  it('layar memakai saringan itu untuk daftar, pilihan otomatis, dan narasi batch lain', () => {
    const v = baca('BatchView.tsx');
    expect(v).toContain('batchMerek(batchSiap, kodeMerek, semuaMerek, batchName)');
    expect(v.replace(/\s+/g, ' ')).toContain('batchMerek( (batchList?.batches ?? []).filter((b) => b.siap_batch), kodeMerek, semuaMerek, )');
    expect(v).toContain('Tampilkan batch lain');
    expect(v).toContain('b.batch !== (modeBaru ? pisah.nama : batchName)');
  });
  it('judul daftar varian tanpa nomor yang bentrok dengan langkah 3', () => {
    expect(baca('BatchView.tsx')).not.toContain('3 · Daftar varian');
  });
  it('rantai dilepas kalau job pemisahan hilang', () => {
    expect(baca('BatchView.tsx')).toContain('(!pisah.current || galatTidakAda(pisah.jobError))');
  });
});

describe('perbaikan QC 17 Des', () => {
  it('unggah video baru punya tombol "Pilih video" berbahasa Indonesia dan kalimat alasan memakai nama yang sama', () => {
    const lib = baca('BatchLibrary.tsx');
    expect(lib).toContain("'Pilih video'");
    expect(lib).toContain('dropZone');
    expect(lib).toContain('klik “Pilih video”');
  });
  it('baris langkah tetap empat setelah susun otomatis mulai, tabel lama disembunyikan, catatan riwayat di luar lipatan', () => {
    const v = baca('BatchView.tsx');
    expect(v).toContain('dariUnggah ||');
    expect(v).toContain('table && current && !susunLama');
    expect(v.indexOf('aria-label="Hasil ubah riwayat"')).toBeLessThan(v.indexOf('className="lipatan riwayatLipat"'));
  });
});

describe('perbaikan QC 18 Des', () => {
  it('memuat tabel varian tidak pernah memulai unggah/pisah; hanya tombol "Buat varian" yang boleh', () => {
    const v = baca('BatchView.tsx');
    const a = v.indexOf('const loadTable = useCallback(');
    const b = v.indexOf('const [ulangTabel');
    expect(a).toBeGreaterThan(0);
    const blok = v.slice(a, b);
    expect(blok).not.toContain('pisah.mulai');
    expect(blok).not.toContain('setRantai');
    expect(blok).toContain('setLibrary(null);');
    const semua = v.match(/pisah\.mulai\(\)/g) ?? [];
    expect(semua).toHaveLength(1);
    expect(v.slice(v.indexOf('const buatVarian'))).toContain('pisah.mulai()');
  });
  it('teks bantuan seret video ada di dalam area yang menerima seretan', () => {
    const lib = baca('BatchLibrary.tsx');
    const a = lib.indexOf('export function PilihVideoBaru');
    const blok = lib.slice(a, lib.indexOf('</label>', a));
    expect(blok).toContain('seret video ke sini');
  });
});
