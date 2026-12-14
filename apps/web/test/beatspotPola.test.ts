import { describe, expect, it } from 'vitest';
import type { ButirBanding, KatalogProduk } from '../src/api';
import { usulkanLook } from '../src/views/PilihProduk';
import { butirTeks } from '../src/views/PolaTimeline';
import { driveLinks, sourceIds } from '../src/views/beatspotLib';
import { posisiLogo } from '../src/views/BeatSpotPola';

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
  it('nama sumber unik dan link Drive dibersihkan', () => {
    expect(sourceIds(['a b.mp4', 'a b.mov', 'x.mp4'])).toEqual(['a-b', 'a-b-2', 'x']);
    expect(driveLinks('https://x/1  https://x/1\nhttps://x/2')).toEqual(['https://x/1', 'https://x/2']);
  });
});
