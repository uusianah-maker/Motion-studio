import { describe, expect, it } from 'vitest';
import type { ButirBanding, KatalogProduk } from '../src/api';
import { usulkanLook } from '../src/views/PilihProduk';
import { butirTeks } from '../src/views/PolaTimeline';
import { driveLinks, ketCek, sourceIds, tempoTeks } from '../src/views/beatspotLib';
import { posisiLogo, uang } from '../src/views/BeatSpotPola';
import { katalogDariDrive } from '../src/views/katalogDrive';

const ref = (n: string) => ({ media_id: `m_${n}`, version_id: `v_${n}` });
const produk: KatalogProduk[] = [
  { id: 'kemeja', nama: 'Kemeja', jenis: 'atasan', deskripsi: '', warna: ['a', 'b', 'c', 'd'].map((w) => ({ id: w, nama: w, ref: ref(w) })) },
  { id: 'kulot', nama: 'Kulot', jenis: 'bawahan', deskripsi: '', warna: ['x', 'y'].map((w) => ({ id: w, nama: w, ref: ref(w) })) },
];
const kartu = [1, 2, 3, 4, 5, 6].map((n) => ({ id: `a${n}`, no: n, perluGambar: true }));

describe('usulkanLook', () => {
  it('adegan terkunci tidak berubah, dan atasan tidak sama dengan adegan sebelumnya', () => {
    const pilih = { a1: { atasan: 'kemeja/a', bawahan: 'kulot/x' } };
    for (let seed = 0; seed < 20; seed++) {
      let s = seed + 1;
      const acak = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      const out = usulkanLook(produk, kartu, pilih, new Set(['a1']), acak);
      expect(out.a1).toEqual(pilih.a1);
      for (let i = 1; i < kartu.length; i++) expect(out[`a${i + 1}`]!.atasan).not.toBe(out[`a${i}`]!.atasan);
      for (const k of kartu.slice(1)) expect(out[k.id]!.atasan).toMatch(/^kemeja\//);
    }
  });
  it('adegan tanpa ganti baju tidak diberi produk', () => {
    const out = usulkanLook(produk, [{ id: 'a1', no: 1, perluGambar: false }], {}, new Set());
    expect(out.a1).toBeUndefined();
  });
});

describe('posisi logo dan teks butir', () => {
  it('pola posisi mengulang per adegan', () => {
    expect([0, 1, 2, 3].map((i) => posisiLogo('kiri_tengah_kanan', i))).toEqual(['kiri', 'tengah', 'kanan', 'kiri']);
    expect([0, 1, 2].map((i) => posisiLogo('kiri_kanan', i))).toEqual(['kiri', 'kanan', 'kiri']);
    expect(posisiLogo('tetap_kanan', 5)).toBe('kanan');
    expect(posisiLogo('mati', 0)).toBeNull();
  });
  it('butir potongan semu menawarkan satu adegan atau dipecah', () => {
    const b = { id: 's1', jenis: 'potongan_semu', status: 'hanya_sistem', warna: 'kuning', sistem: { detik: 11.67, k: 22 }, ai: null, bawaan: 'ai', pilihan: 'ai', adegan: 4, gambar: null } as ButirBanding;
    const t = butirTeks(b);
    expect(t.judul).toContain('Adegan 4');
    expect(t.sistem).toContain('2 adegan');
    expect(t.ai).toContain('1 adegan');
  });
  it('pilihan "ikut AI" menyebut panjang jalan adegan; tanpa angka bila belum diketahui', () => {
    const b = { id: 's1', jenis: 'potongan_semu', status: 'hanya_sistem', warna: 'kuning', sistem: { detik: 11.67, k: 22 }, ai: null, bawaan: 'ai', pilihan: 'ai', adegan: 4, gambar: null } as ButirBanding;
    expect(butirTeks(b, 5).ai).toBe('Ikut AI: 1 adegan (jalan 5 ketukan)');
    expect(butirTeks(b).ai).toBe('Ikut AI: 1 adegan');
  });
  it('kode pemeriksa gambar jadi kalimat sehari-hari, tanpa kode, garis bawah, atau angka teknis', () => {
    const t = ketCek([
      { cek: 'baju_berubah', lulus: false },
      { cek: 'latar_tetap', lulus: false },
      { cek: 'warna_bawahan', lulus: false },
      { cek: 'ukuran', lulus: false },
      { cek: 'ukuran', lulus: true },
      { cek: 'kode_baru_entah', lulus: false },
    ]);
    expect(t).toBe('baju belum berubah; latar ikut berubah; warna celana belum sesuai; ukuran gambar belum sesuai; ada yang perlu dicek tim');
    expect(t).not.toMatch(/[a-z]+_[a-z_]+|korelasi|\d/);
    expect(ketCek([{ cek: 'ukuran', lulus: true }])).toBe('');
  });
  it('tempo tampil satu angka di belakang koma (119,9), bukan dibulatkan', () => {
    expect(tempoTeks(119.93)).toBe('119,9');
    expect(tempoTeks(120)).toBe('120,0');
  });
  it('nama sumber unik dan link Drive dibersihkan', () => {
    expect(sourceIds(['a b.mp4', 'a b.mov', 'x.mp4'])).toEqual(['a-b', 'a-b-2', 'x']);
    expect(driveLinks('https://x/1  https://x/1\nhttps://x/2')).toEqual(['https://x/1', 'https://x/2']);
  });
});

describe('katalog dari folder Google Drive', () => {
  const buatId = (nama: string, pakai: Set<string>) => {
    const dasar = nama.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
    let id = dasar;
    for (let n = 2; pakai.has(id); n++) id = `${dasar}-${n}`;
    return id;
  };
  const jenis = (n: string) => (/celana|kulot|rok/i.test(n) ? ('bawahan' as const) : ('atasan' as const));
  const palsu = (pohon: Record<string, { id: string; name: string; jenis: string }[]>) => {
    const diimpor: string[] = [];
    return {
      diimpor,
      api: {
        driveFolder: async (link: string) => {
          const id = link.split('/').pop() ?? '';
          return { folder_id: id, files: pohon[id] ?? [] };
        },
        importDriveLink: async (link: string) => {
          diimpor.push(link);
          const id = /\/d\/([^/]+)/.exec(link)?.[1] ?? 'x';
          return { media_id: `m_${id}`, version: { version_id: `v_${id}` } };
        },
      },
    };
  };

  it('2 subfolder berisi foto jadi 2 produk dengan warna dari nama file', async () => {
    const { api, diimpor } = palsu({
      root: [{ id: 'f1', name: 'Kemeja Linen', jenis: 'folder' }, { id: 'f2', name: 'Celana Kulot', jenis: 'folder' }],
      f1: [{ id: 'i1', name: '1_Sage.jpg', jenis: 'gambar' }, { id: 'i2', name: 'Putih.png', jenis: 'gambar' }, { id: 'v', name: 'catatan.txt', jenis: 'lain' }],
      f2: [{ id: 'i3', name: 'Hitam.webp', jenis: 'gambar' }],
    });
    const r = await katalogDariDrive(api, 'https://drive.google.com/drive/folders/root', [], buatId, jenis);
    expect(r.baru).toBe(2);
    expect(r.produk.map((p) => [p.nama, p.jenis, p.warna.map((w) => w.nama)])).toEqual([
      ['Kemeja Linen', 'atasan', ['Sage', 'Putih']],
      ['Celana Kulot', 'bawahan', ['Hitam']],
    ]);
    expect(diimpor).toHaveLength(3);
  });

  it('folder tanpa subfolder memunculkan pesan', async () => {
    const { api } = palsu({ root: [{ id: 'i1', name: 'a.jpg', jenis: 'gambar' }] });
    await expect(katalogDariDrive(api, 'https://drive.google.com/drive/folders/root', [], buatId, jenis)).rejects.toThrow(/tidak punya subfolder/);
  });

  it('subfolder tanpa foto semua memunculkan pesan, produk lama tidak berubah', async () => {
    const { api } = palsu({ root: [{ id: 'f1', name: 'Kosong', jenis: 'folder' }], f1: [] });
    await expect(katalogDariDrive(api, 'https://drive.google.com/drive/folders/root', [], buatId, jenis)).rejects.toThrow(/Tidak ada foto/);
  });

  it('produk bernama sama ditambah warnanya, foto yang sama tidak dobel', async () => {
    const ada: KatalogProduk[] = [{ id: 'kemeja-linen', nama: 'kemeja linen', jenis: 'atasan', deskripsi: '', warna: [{ id: 'sage', nama: 'Sage', ref: { media_id: 'm_i1', version_id: 'v_i1' } }] }];
    const { api } = palsu({
      root: [{ id: 'f1', name: 'Kemeja Linen', jenis: 'folder' }],
      f1: [{ id: 'i1', name: 'Sage.jpg', jenis: 'gambar' }, { id: 'i9', name: 'Navy.jpg', jenis: 'gambar' }],
    });
    const r = await katalogDariDrive(api, 'https://drive.google.com/drive/folders/root', ada, buatId, jenis);
    expect(r.baru).toBe(0);
    expect(r.produk).toHaveLength(1);
    expect(r.produk[0]!.warna.map((w) => w.nama)).toEqual(['Sage', 'Navy']);
    expect(ada[0]!.warna).toHaveLength(1);
  });
});

describe('teks butir potongan semu tanpa jawaban AI', () => {
  it('menjelaskan pendapat AI dan konsisten dengan pilihan "Ikut AI"', () => {
    const b = { id: 's1', jenis: 'potongan_semu', status: 'hanya_sistem', warna: 'kuning', sistem: { detik: 11.67, k: 22 }, ai: null, bawaan: 'ai', pilihan: 'ai', adegan: 4, gambar: null } as ButirBanding;
    const t = butirTeks(b);
    expect(t.isi).toContain('AI tidak melihat ganti baju di sini');
    expect(t.isi).toContain('kamera');
    expect(t.ai).toBe('Ikut AI: 1 adegan');
  });
});

describe('panjang footage minimal (sama dengan mesin)', () => {
  it('jalan 5 ketukan di 120 BPM butuh 2,6 dtk: 2,48 ditolak, 2,6 diterima', async () => {
    const { butuhDetik, cukupPanjang } = await import('../src/views/beatspotLib');
    expect(butuhDetik(5, 0.5)).toBeCloseTo(2.6, 6);
    expect(cukupPanjang(2.48, 5, 0.5)).toBe(false);
    expect(cukupPanjang(2.5, 5, 0.5)).toBe(false);
    expect(cukupPanjang(2.6, 5, 0.5)).toBe(true);
    expect(cukupPanjang(undefined, 5, 0.5)).toBe(true);
  });
  it('footage pinjaman 1,8 dtk tidak cukup untuk adegan jalan 5 ketukan', async () => {
    const { cukupPanjang } = await import('../src/views/beatspotLib');
    expect(cukupPanjang(1.8, 5, 0.5)).toBe(false);
    expect(cukupPanjang(1.8, 2, 0.5)).toBe(true);
  });
});

describe('uang untuk perkiraan biaya', () => {
  it('rupiah dengan pemisah ribuan Indonesia, dolar sebagai US$, tanpa kode mata uang', () => {
    expect(uang(2100, 'IDR')).toBe('Rp 2.100');
    expect(uang(350, 'IDR')).toBe('Rp 350');
    expect(uang(0.5, 'USD')).toBe('US$ 0,5');
    expect(uang(1234567, 'IDR')).toBe('Rp 1.234.567');
  });
});


describe('§33.10 melambat sebelum berhenti', () => {
  it('pilihan: Mati, 1, 2 (bawaan), 3 ketukan; bawaan untuk job baru 2', async () => {
    const { LAMBAT_BAWAAN, LAMBAT_PILIHAN, LAMBAT_KECEPATAN } = await import('../src/views/beatspotLib');
    expect(LAMBAT_PILIHAN.map((p) => p.label)).toEqual(['Mati', '1 ketukan', '2 ketukan (bawaan)', '3 ketukan']);
    expect(LAMBAT_PILIHAN.map((p) => p.id)).toEqual([0, 1, 2, 3]);
    expect(LAMBAT_BAWAAN).toBe(2);
    expect(LAMBAT_KECEPATAN).toBe(0.5);
    for (const p of LAMBAT_PILIHAN) expect(p.label).not.toMatch(/slow|motion|freeze|[0-9],[0-9]\s*x/i);
  });
  it('jalan pendek: 1 ketukan tidak diperlambat, 2 ketukan hanya 1, sisanya mengikuti pilihan (sama dengan mesin)', async () => {
    const { lambatEfektif } = await import('../src/views/beatspotLib');
    expect([1, 2, 3, 4, 8].map((j) => lambatEfektif(j, 2))).toEqual([0, 1, 2, 2, 2]);
    expect([1, 2, 3, 4, 8].map((j) => lambatEfektif(j, 3))).toEqual([0, 1, 2, 3, 3]);
    expect(lambatEfektif(6, 0)).toBe(0);
  });
  it('kebutuhan footage: bagian pelan memakai footage lebih pendek (sama dengan mesin); tanpa pelan tetap seperti dulu', async () => {
    const { butuhDetik, cukupPanjang } = await import('../src/views/beatspotLib');
    expect(butuhDetik(4, 0.5)).toBeCloseTo(2.1, 6); // tanpa argumen ketiga: persis seperti sebelum fitur ini
    expect(butuhDetik(4, 0.5, 0)).toBeCloseTo(2.1, 6);
    expect(butuhDetik(4, 0.5, 2)).toBeCloseTo(1.6, 6); // 2 ketukan pelan = 1 ketukan footage
    expect(butuhDetik(1, 0.5, 2)).toBeCloseTo(0.6, 6); // jalan 1 ketukan: tanpa pelan
    expect(butuhDetik(2, 0.5, 3)).toBeCloseTo(0.85, 6); // jalan 2 ketukan: hanya 1 pelan
    expect(cukupPanjang(1.8, 4, 0.5)).toBe(false);
    expect(cukupPanjang(1.8, 4, 0.5, 2)).toBe(true);
  });
  it('demo: pilihan dikirim, disimpan bersama job, dan job tanpa isian dianggap mati', async () => {
    const { createDemoApi } = await import('../src/demo/mockApi');
    const api = createDemoApi();
    const sources = [{ kunci: '$sumber:f1', ref: ref('f1') }, { kunci: '$sumber:sound', ref: ref('s') }];
    const adegan = [{ id: 'a1', footage: 'f1' }];
    const mulai = async (extra: Record<string, unknown>) => {
      const pj = await api.polaStart('p', sources, {});
      const j = await api.outfitStart('p', sources, { model_sendiri: true, pola_dari: { job_id: pj.job_id }, adegan, mulai_gambar: false, ...extra });
      return (await api.outfit('p', j.job_id)).outfit;
    };
    expect((await mulai({ lambat_ketukan: 2 })).pengaturan?.lambat_ketukan).toBe(2);
    expect((await mulai({})).pengaturan?.lambat_ketukan).toBe(0); // job lama / tanpa isian = mati
    const baru = await api.outfitStart('p', sources, { model_sendiri: true, pola_dari: { job_id: (await api.polaStart('p', sources, {})).job_id }, adegan, mulai_gambar: false, lambat_ketukan: 2 });
    await api.outfitBuatGambar('p', baru.job_id, { lambat_ketukan: 3 });
    expect((await api.outfit('p', baru.job_id)).outfit.pengaturan?.lambat_ketukan).toBe(3);
  });
});
