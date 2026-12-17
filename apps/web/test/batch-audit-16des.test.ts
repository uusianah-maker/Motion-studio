// Batch Remix, audit 15 Des / keputusan owner 16 Des: kata di layar, alasan ⚠, "Pilih semua", nama batch WIB, alasan tombol mati.
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BatchRow, EngineBatchInfo } from '../src/api';
import { SuaraPilihan } from '../src/views/SuaraPilihan';
import { PanelPeringatan, ProsesSusun, RincianPenolakan, ketRender, pantauJob } from '../src/views/BatchBagian';
import { sudahDiberitahu, tandaiDiberitahu, ubahKecuali } from '../src/views/BatchLibrary';
import { shotWord } from '../src/lib';
import {
  alasanBuatMati,
  alasanNamaBatch,
  galatTidakAda,
  alasanCadangan,
  alasanSusunMati,
  bacaJumlah,
  bersihkanNama,
  catatanKarakterDibuang,
  ikutPilihSemua,
  jamWib,
  ketJumlah,
  ketRingkasRiwayat,
  labelBuat,
  labelStatusSusun,
  namaBatchBawaan,
  namaBatchSah,
  namaTahap,
  perkiraanMaks,
  perluTanda,
  peringatanBatchAda,
  peringatanUrut,
  pesanGalat,
  pisahNarasiTolak,
  proyekUnggahan,
  tanggalWib,
} from '../src/views/batchTeks';

const baca = (f: string) => readFileSync(new URL(`../src/views/${f}`, import.meta.url), 'utf8');
const info = (o: Partial<EngineBatchInfo>): EngineBatchInfo => ({ batch: 'b', upload: 0, footage: 3, vo: 2, musik: 0, dipisah: true, dipisah_pada: 1, shot_library: true, jumlah_shot: 10, siap_batch: true, diubah_pada: 1, pustaka_rusak: false, beku_dicek: 10, peringatan: [], ...o });

describe('A6 nama batch: kode merek + tanggal Jakarta', () => {
  it('memakai tanggal WIB, bukan UTC (unggah 00.00–07.00 WIB tidak mundur sehari)', () => {
    const d = new Date('2026-12-15T20:30:00Z'); // 16 Des 03.30 WIB
    expect(tanggalWib(d)).toBe('2026-12-16');
    expect(jamWib(d)).toBe('03.30');
    expect(namaBatchBawaan('ALN', d)).toBe('ALN_2026-12-16_footage');
    expect(namaBatchBawaan('', d)).toBe('2026-12-16_footage');
    expect(namaBatchBawaan('A l/n!', d)).toBe('Aln_2026-12-16_footage');
  });
  it('karakter yang tidak boleh dibuang, tapi pemakai diberi tahu apa yang dibuang', () => {
    const h = bersihkanNama('batch baru/1');
    expect(h.nama).toBe('batchbaru1');
    expect(h.dibuang).toEqual([' ', '/']);
    const c = catatanKarakterDibuang(h.dibuang)!;
    expect(c).toContain('spasi');
    expect(c).toContain('“/”');
    expect(catatanKarakterDibuang([])).toBeNull();
    expect(namaBatchSah('ALN_2026-12-16_footage')).toBe(true);
    expect(namaBatchSah('_x')).toBe(false);
    expect(namaBatchSah('a..b')).toBe(false);
  });
  it('batch yang sudah ada: video DITAMBAHKAN, dengan jumlah video sekarang', () => {
    expect(peringatanBatchAda('b', [info({ batch: 'b', footage: 7 })])).toContain('video akan DITAMBAHKAN (sekarang ada 7 video)');
    expect(peringatanBatchAda('baru', [info({ batch: 'b' })])).toBeNull();
    expect(peringatanBatchAda('baru', undefined)).toBeNull();
  });
});

describe('A1 peringatan per varian dan "Pilih semua"', () => {
  const aman: BatchRow = { id: 'v1', qc_lulus: true };
  it('⚠ untuk cek tidak lulus (termasuk blokir) dan varian uji; ✓ selain itu', () => {
    expect(perluTanda(aman)).toBe(false);
    expect(perluTanda({ id: 'v', qc_lulus: false })).toBe(true);
    expect(perluTanda({ id: 'v', qc_lulus: true, bukan_iklan: true })).toBe(true);
    expect(perluTanda({ id: 'v', status_cek: 'gagal' })).toBe(true);
    expect(perluTanda({ id: 'v', status_cek: 'perhatian', qc_lulus: true })).toBe(false);
  });
  it('"Pilih semua" melewati ⚠, uji coba, rusak, dan yang ditandai server; batch lama tanpa field tetap ikut', () => {
    expect(ikutPilihSemua(aman)).toBe(true);
    expect(ikutPilihSemua({ id: 'v' })).toBe(true);
    expect(ikutPilihSemua({ id: 'v', qc_lulus: false })).toBe(false);
    expect(ikutPilihSemua({ id: 'v', bukan_iklan: true })).toBe(false);
    expect(ikutPilihSemua({ id: 'v', ikut_pilih_semua: false })).toBe(false);
    expect(ikutPilihSemua(aman, 'timeline rusak')).toBe(false);
  });
  it('peringatan diurutkan: yang paling penting di atas', () => {
    const r: BatchRow = {
      id: 'v',
      peringatan: [
        { level: 'info', jenis: 'a', pesan: 'catatan' },
        { level: 'block', jenis: 'logo_akun_lain', pesan: 'Ada video bahan berlogo akun lain (@x).' },
        { level: 'warn', jenis: 'b', pesan: 'cek ini' },
      ],
    };
    expect(peringatanUrut(r).map((p) => p.level)).toEqual(['block', 'warn', 'info']);
  });
  it('klik ⚠ menampilkan kalimat apa adanya, dan kalimat narasi yang dibuang beserta teks aslinya (A4)', () => {
    const html = renderToStaticMarkup(
      createElement(PanelPeringatan, {
        row: {
          id: 'v3',
          qc_lulus: false,
          peringatan: [
            { level: 'warn', jenis: 'x', pesan: 'Ada kata terlarang di detik 5.' },
            { level: 'block', jenis: 'logo_akun_lain', pesan: 'Ada video bahan berlogo akun lain (@toko). Pastikan akun itu milik merek ini, atau jangan pilih varian ini.' },
          ],
          kalimat_dibuang: [{ teks: 'Beli di Toko Sebelah ya', pesan: 'menyebut toko lain', kelompok: 'brand_lain', dari: 1, sampai: 2 }],
        },
      }),
    );
    expect(html.indexOf('berlogo akun lain')).toBeLessThan(html.indexOf('kata terlarang')); // blokir dulu
    expect(html).toContain('Penting');
    expect(html).toContain('Perlu dicek');
    expect(html).toContain('Kalimat dibuang (menyebut merek lain):');
    expect(html).toContain('Beli di Toko Sebelah ya');
    expect(html).not.toContain('brand_lain');
    expect(html).not.toContain('logo_akun_lain');
  });
  it('varian ⚠ dari batch lama tanpa daftar alasan tetap punya kalimat yang bisa dibaca', () => {
    expect(alasanCadangan({ qc_lulus: false })).toContain('Susun ulang');
    expect(alasanCadangan({ bukan_iklan: true })).toContain('uji coba');
    expect(alasanCadangan({ qc_lulus: true })).toBeNull();
    const html = renderToStaticMarkup(createElement(PanelPeringatan, { row: { id: 'v', qc_lulus: false } }));
    expect(html).toContain('Susun ulang');
  });
});

describe('A2 mesin menolak: sebab dan saran dalam kalimat biasa', () => {
  const narasi = [
    { id: 'IN1', pesan: 'Video IN1: tidak punya suara orang bicara yang bisa dibaca, jadi hanya dipakai sebagai gambar, bukan narasi.', tindakan: '' },
    { id: 'IN2', pesan: 'Video IN2: narasinya tidak menyebut produk, jadi tidak dipakai.', tindakan: 'Kosongkan kolom produk.' },
  ];
  it('narasi hanya-gambar dikelompokkan, yang punya saran ditampilkan', () => {
    const p = pisahNarasiTolak(narasi);
    expect(p.penting.map((x) => x.id)).toEqual(['IN2']);
    expect(p.hanyaGambar.map((x) => x.id)).toEqual(['IN1']);
  });
  it('layar memuat "Narasi yang tidak dipakai beserta sebabnya", "Kenapa calon varian ditolak", dan tidak menampilkan baris saran bila tindakan kosong', () => {
    const html = renderToStaticMarkup(
      createElement(RincianPenolakan, {
        alasan: 'Tidak ada varian yang jadi.',
        narasi,
        calon: [{ jumlah: 4, pesan: 'Potongan pembukanya sama dengan varian lain.', tindakan: 'Tambah video bahan baru.' }],
        saran: ['Tambah video bahan.'],
      }),
    );
    expect(html).toContain('Narasi yang tidak dipakai beserta sebabnya');
    expect(html).toContain('Kenapa calon varian ditolak');
    expect(html).toContain('Saran: Kosongkan kolom produk.');
    expect(html).toContain('Potongan pembukanya sama');
    expect(html).toContain('1 video hanya dipakai sebagai gambar');
    expect((html.match(/Saran:/g) ?? []).length).toBe(2); // IN1 (tindakan kosong) tidak punya baris saran
    expect(html).not.toContain('batch.json');
    expect(html).not.toContain('abaikan_riwayat');
  });
  it('tidak menampilkan apa-apa bila tidak ada rincian', () => {
    expect(renderToStaticMarkup(createElement(RincianPenolakan, {}))).toBe('');
  });
});

describe('B1/B5 alasan tombol mati dan batas jumlah', () => {
  const siap = { terpasang: true, adaMerek: true, kodeMerek: true, batch: 'b', gaya: 'standar', jumlahSah: true, sibuk: false, jobJalan: false };
  it('Susun: setiap syarat yang belum ada punya satu kalimat; semua terpenuhi = tidak ada alasan', () => {
    expect(alasanSusunMati(siap)).toBeNull();
    expect(alasanSusunMati({ ...siap, terpasang: false })).toContain('Mesin belum terpasang');
    expect(alasanSusunMati({ ...siap, adaMerek: false })).toContain('merek');
    expect(alasanSusunMati({ ...siap, kodeMerek: false })).toContain('kode');
    expect(alasanSusunMati({ ...siap, batch: ' ' })).toContain('video bahan');
    expect(alasanSusunMati({ ...siap, gaya: '' })).toContain('gaya edit');
    expect(alasanSusunMati({ ...siap, jumlahSah: false })).toContain('1 dan 50');
    expect(alasanSusunMati({ ...siap, jobJalan: true })).toContain('masih berjalan');
  });
  it('buat video: satu langkah simpan lalu buat; tombol mati selalu punya alasan', () => {
    const dasar = { sibuk: false, dipilih: 5, belum: null, sedang: 0, diubah: 0, semuaSudah: false, menunggu: 5 };
    expect(alasanBuatMati(dasar)).toBeNull();
    expect(labelBuat(dasar)).toBe('▶ Simpan 5 perubahan lalu buat video');
    expect(alasanBuatMati({ ...dasar, dipilih: 0, menunggu: 0 })).toContain('Pilih dulu');
    expect(alasanBuatMati({ ...dasar, menunggu: 0, semuaSudah: true })).toContain('menu Hasil');
    expect(alasanBuatMati({ ...dasar, menunggu: 0, sedang: 3, belum: 0 })).toContain('3 video sedang dibuat');
    expect(alasanBuatMati({ ...dasar, menunggu: 0, diubah: 2, belum: 0 })).toContain('Setujui ulang');
    expect(alasanBuatMati({ ...dasar, sibuk: true })).toContain('Sedang memproses');
    expect(labelBuat({ ...dasar, menunggu: 0, belum: 4 })).toBe('▶ Buat 4 video yang belum dibuat');
  });
  it('kolom jumlah bisa diketik normal (kosong boleh sementara) dan batasnya diberi tahu', () => {
    expect(bacaJumlah('')).toBeNull();
    expect(bacaJumlah('5')).toBe(5);
    expect(bacaJumlah('15')).toBe(15);
    expect(bacaJumlah('0')).toBeNull();
    expect(bacaJumlah('51')).toBeNull();
    expect(bacaJumlah('abc')).toBeNull();
    expect(perkiraanMaks(2)).toBe(6);
    expect(perkiraanMaks(40)).toBe(50);
    expect(ketJumlah(2, 10).teks).toContain('paling banyak 6 varian');
    expect(ketJumlah(2, 10).teks).toContain('Kamu minta 10');
    expect(ketJumlah(2, 5).kurang).toBe(false);
    expect(ketJumlah(null, 5).teks).toContain('50');
    expect(ketJumlah(0, 5).kurang).toBe(true);
  });
});

describe('B4/B6/B10 kata sehari-hari', () => {
  it('hasil render: tanpa "otomatis terunduh" yang belum tentu benar, dan alasan tertahan memuat kalimat penyebab', () => {
    expect(ketRender({ status: 'completed' })).toContain('Cek folder Unduhan; kalau tidak ada, ambil di menu Hasil');
    expect(ketRender({ status: 'completed' })).not.toContain('otomatis terunduh');
    expect(ketRender({ status: 'failed', error: { message: 'disk penuh' } })).toContain('disk penuh');
    const b = ketRender({ status: 'blocked', problems: [{ code: 'BRAND_GUARD', issues: [{ match: 'dijamin sembuh', text: 'x' }] }] });
    expect(b).toContain('“dijamin sembuh”');
    expect(ketRender({ status: 'blocked', problems: [] })).toContain('Buka di Edit');
    expect(ketRender(null)).toBe('belum dibuat');
  });
  it('status susun: dibatalkan bukan "gagal"; tahap tidak dikenal tidak membocorkan kode', () => {
    expect(labelStatusSusun({ state: 'gagal', dibatalkan: true })).toBe('Dibatalkan');
    expect(labelStatusSusun({ state: 'gagal' })).toBe('Gagal');
    expect(labelStatusSusun({ state: 'ditolak' })).toBe('Tidak ada varian yang jadi');
    expect(namaTahap('cek_gambar_diam')).toContain('gambar diam');
    expect(namaTahap('tahap_aneh')).toBe('Sedang bekerja');
    expect(namaTahap('pisah')).not.toMatch(/demucs/i);
  });
  it('pesan galat tanpa kode teknis', () => {
    expect(pesanGalat({ code: 'BUSY', message: 'Batch ini sedang disusun, tunggu selesai.' })).toBe('Batch ini sedang disusun, tunggu selesai.');
    expect(pesanGalat(null)).toContain('tidak dikenal');
  });
  it('riwayat: ringkasan varian, dipilih, jadi video; proyek unggahan tidak ikut daftar', () => {
    expect(ketRingkasRiwayat({ varian: 10, disetujui: 6, dibuat: 4 })).toBe('10 varian, 6 dipilih, 4 jadi video');
    expect(ketRingkasRiwayat(undefined)).toBe('memuat…');
    expect(ketRingkasRiwayat({ varian: null, disetujui: null, dibuat: null })).toBe('jumlah varian belum terbaca');
    expect(proyekUnggahan('Footage 2026-12-16_footage')).toBe(true);
    expect(proyekUnggahan('Video bahan 2026-12-16_footage')).toBe(true);
    expect(proyekUnggahan('Batch 2026-12-16_footage · 2026-12-16 10.00')).toBe(false);
  });
  it('pisah nama dipakai: perincian narasi tanpa tindakan tidak mengubah daftar kosong', () => {
    expect(pisahNarasiTolak(undefined)).toEqual({ penting: [], hanyaGambar: [] });
  });
});

describe('keputusan owner 16 Des: terkunci narasi saja, tanpa tingkatan peran', () => {
  const sumber = baca('BatchView.tsx') + baca('BatchBagian.tsx') + baca('batchTeks.ts') + baca('BatchLibrary.tsx').split('// ------------------------------------------------------------------ Shot Library page')[0];
  it('layar Batch tidak punya pilihan musik/suara dan tidak mengirim izin musik', () => {
    expect(sumber).not.toMatch(/AudioPilihanSelect/);
    expect(sumber).not.toMatch(/audio_pilihan/);
    expect(sumber).not.toMatch(/izinkan_musik/);
    expect(sumber).not.toMatch(/musikUji/);
    expect(baca('BatchView.tsx')).not.toMatch(/'keduanya'/);
  });
  it('tidak ada pembatasan tombol berdasarkan peran di Batch', () => {
    const v = baca('BatchView.tsx');
    expect(v).not.toMatch(/role\s*[!=]==/);
    expect(v).not.toMatch(/Owner \/ Reviewer|Persetujuan oleh/);
    expect(baca('BatchLibrary.tsx').split('// ------------------------------------------------------------------ Shot Library page')[0]).not.toMatch(/role\s*[!=]==/);
  });
  it('tidak ada istilah Inggris/teknis di teks layar Batch', () => {
    const teks = [...sumber.matchAll(/>([^<>{}\n]{3,})</g)].map((m) => m[1]!).join('\n') + [...sumber.matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)].map((m) => m[1]!).join('\n');
    for (const kata of [/\bjob\b/i, /batch\.json/i, /\bHook\b/, /\bQC\b/, /\bRender\b/, /\bUpload\b/, /\bShot Library\b/, /\bPreset\b/, /\bAwareness\b/, /\bDemucs\b/, /\bWhisper\b/, /\bUJI\b/, /MOTION_ENGINE_ROOT/]) {
      expect(teks, String(kata)).not.toMatch(kata);
    }
  });
  it('gulir ke tabel, peringatan sebelum pilihan hilang, dan satu pemantau render (bukan per varian)', () => {
    const v = baca('BatchView.tsx');
    expect(v).toContain('scrollIntoView');
    expect(v).toContain('belum disimpan dan akan hilang');
    expect(v).toContain('beforeunload');
    expect(v).not.toMatch(/pantauDanUnduh/);
    expect(baca('BatchBagian.tsx')).toContain('variantRenderStatus');
    expect(baca('BatchBagian.tsx')).toMatch(/setInterval\([\s\S]*4000\)/);
  });
});

describe('pantauJob: pindah tab lalu kembali', () => {
  afterEach(() => vi.useRealTimers());
  it('tetap bertanya sampai siap setelah tab disembunyikan di tengah job', async () => {
    vi.useFakeTimers();
    let tampil: 'visible' | 'hidden' = 'visible';
    const pendengar: (() => void)[] = [];
    const doc = {
      get visibilityState() {
        return tampil;
      },
      addEventListener: (_: string, f: () => void) => void pendengar.push(f),
      removeEventListener: () => undefined,
    } as unknown as Document;
    let n = 0;
    const engineJob = vi.fn(async () => ({ job: { state: n++ < 2 ? 'berjalan' : 'siap' }, log: null }) as never);
    const hasil: string[] = [];
    pantauJob({ engineJob } as never, 'p', 'j', { hasil: (r) => hasil.push(r.job.state), galat: () => undefined }, doc);
    await vi.advanceTimersByTimeAsync(0);
    expect(engineJob).toHaveBeenCalledTimes(1);
    tampil = 'hidden';
    await vi.advanceTimersByTimeAsync(2600); // timer berjalan, tab tersembunyi: keluar tanpa bertanya
    expect(engineJob).toHaveBeenCalledTimes(1);
    tampil = 'visible';
    pendengar.forEach((f) => f());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(hasil.at(-1)).toBe('siap');
    expect(engineJob.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Batch: suara dan batas varian dalam kata sehari-hari', () => {
  it('ketJumlah memakai batas 50 bila suara dari Pustaka dipilih', () => {
    expect(ketJumlah(0, 10, true)).toEqual({ teks: expect.stringContaining('Paling banyak 50 varian'), kurang: false });
    expect(ketJumlah(0, 10).kurang).toBe(true);
  });
  it('SuaraPilihan versi Batch tanpa istilah Inggris dan tanpa musik/Whisper', () => {
    const html = renderToStaticMarkup(
      createElement(SuaraPilihan, { api: {} as never, kit: null, value: { aset: 'a', suara_footage: 'mati', subtitle: true }, onChange: () => undefined, audio: 'vo', setAudio: () => undefined, sehari: true }),
    );
    for (const kata of [/footage/i, /\bVO\b/, /Whisper/, /musik/i, /Subtitle/]) expect(html.replaceAll('VO Gen', ''), String(kata)).not.toMatch(kata);
    expect(html).toContain('dari video bahan');
  });
});

describe('perbaikan halaman audit 16 Des', () => {
  it('pengecualian potongan: hanya perubahan orang ini yang dikirim (tidak menimpa orang lain)', () => {
    expect(ubahKecuali(['a', 'b'], new Set(['b', 'c']))).toEqual({ tambah: ['c'], hapus: ['a'] });
    expect(ubahKecuali([], new Set())).toEqual({ tambah: [], hapus: [] });
    expect(baca('BatchLibrary.tsx')).toContain('api.engineUbahKecuali(');
    expect(baca('BatchLibrary.tsx')).not.toContain('engineSetExcluded');
  });
  it('layar Potongan tanpa istilah Inggris/teknis dan tanpa batas peran', () => {
    const src = baca('BatchLibrary.tsx');
    const teks = [...src.matchAll(/>([^<>{}\n]{3,})</g)].map((m) => m[1]!).join('\n') + [...src.matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)].map((m) => m[1]!).join('\n');
    for (const kata of [/Shot Library/i, /\bshot\b/i, /\bfootage\b/i, /\bUpload\b/i, /\btag\b/i, /bukan demo/i, /MOTION_ENGINE_ROOT/, /\bFilter\b/]) expect(teks, String(kata)).not.toMatch(kata);
    expect(src).not.toMatch(/role\s*[!=]==/);
    expect(shotWord('closeup')).toBe('dekat sekali');
    expect(shotWord('closeup_produk')).toBe('produk dari dekat');
  });
  it('nama batch: alasan terpisah untuk dua titik berurutan', () => {
    expect(alasanNamaBatch('ALN_2026-12-16_footage')).toBeNull();
    expect(alasanNamaBatch('a..b')).toContain('dua titik');
    expect(alasanNamaBatch('_mulai')).toContain('diawali huruf atau angka');
    expect(alasanNamaBatch('')).toContain('diawali huruf atau angka');
  });
  it('lencana pisah beda dari susun; yang dibatalkan bukan galat merah; Tutup untuk yang gagal', () => {
    const job = (o: object) => ({ job_id: 'j', state: 'berjalan', persen: 10, tahap: 'pisah', pesan: '', alasan: null, mesin_belum_mendukung: false, ...o }) as never;
    const pisah = renderToStaticMarkup(createElement(ProsesSusun, { job: job({}), log: null, jenis: 'pisah' }));
    expect(pisah).toContain('Sedang dipisah');
    expect(pisah).toContain('Status pemisahan');
    expect(renderToStaticMarkup(createElement(ProsesSusun, { job: job({}), log: null }))).toContain('Sedang disusun');
    const batal = renderToStaticMarkup(createElement(ProsesSusun, { job: job({ state: 'gagal', dibatalkan: true, alasan: 'Dibatalkan oleh pemakai.' }), log: 'log teknis', jenis: 'pisah', onTutup: () => undefined }));
    expect(batal).toContain('Dibatalkan oleh pemakai.');
    expect(batal).not.toContain('notice err');
    expect(batal).not.toContain('Catatan teknis');
    expect(batal).toContain('Tutup');
    const gagal = renderToStaticMarkup(createElement(ProsesSusun, { job: job({ state: 'gagal', alasan: 'Rusak.' }), log: 'log teknis', jenis: 'pisah', onTutup: () => undefined }));
    expect(gagal).toContain('Gagal dipisah');
    expect(gagal).toContain('Tutup');
    expect(gagal).toContain('Catatan teknis');
  });
  it('level peringatan tak dikenal tidak merusak urutan atau lencana', () => {
    const row = { peringatan: [{ level: 'aneh', jenis: 'lain', pesan: 'X' }, { level: 'block', jenis: 'lain', pesan: 'Y' }] } as unknown as BatchRow;
    expect(peringatanUrut(row).map((p) => p.pesan)).toEqual(['Y', 'X']);
    expect(renderToStaticMarkup(createElement(PanelPeringatan, { row }))).toContain('Catatan');
  });
  it('pemantau berhenti bertanya bila pekerjaannya sudah tidak ada (404)', async () => {
    vi.useFakeTimers();
    try {
      const engineJob = vi.fn(async () => {
        throw Object.assign(new Error('Tidak ada'), { status: 404 });
      });
      const galat: unknown[] = [];
      pantauJob({ engineJob } as never, 'p', 'j', { hasil: () => undefined, galat: (e) => galat.push(e) }, null);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(engineJob).toHaveBeenCalledTimes(1);
      expect(galat).toHaveLength(1);
      expect(galatTidakAda(galat[0])).toBe(true);
      expect(galatTidakAda(new Error('x'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it('muat ulang setelah pisah selesai: induk hanya diberi tahu sekali per pekerjaan', () => {
    const simpan = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => simpan.get(k) ?? null, setItem: (k: string, v: string) => void simpan.set(k, v) });
    try {
      expect(sudahDiberitahu('job-1')).toBe(false);
      tandaiDiberitahu('job-1');
      expect(sudahDiberitahu('job-1')).toBe(true); // muat ulang: tidak memanggil onDone lagi
      expect(sudahDiberitahu('job-2')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
