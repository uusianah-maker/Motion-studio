import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LangkahQc } from '../src/views/mt2/LangkahQc';
import { LangkahLokasi } from '../src/views/mt2/LangkahLokasi';
import type { Mt2Ctx } from '../src/views/mt2/konteks';

const klip = (kunci: string, o: Record<string, unknown> = {}) => ({ variasi_id: 'v1', adegan_id: kunci.slice(1), kunci, status: 'siap', sumber: 'mesin', model: 'm', versi: 1, durasi: 1, alasan: null, qc: null, keputusan: 'setuju', diubah_at: 1, ...o });

function ctxQc(potongan: unknown[]): Mt2Ctx {
  const proyek = {
    variasi: [{ variasi_id: 'v1', aktif: true }],
    adegan: [],
    tugas: [],
    potongan,
  };
  return { mt2: {}, readOnly: false, busy: false, jalankan: async () => undefined, projectId: 'p1', proyek, transfer: null, frames: {}, pindah: () => undefined, setProyek: () => undefined } as unknown as Mt2Ctx;
}

describe('langkah 7: potongan yang sedang dibuat ulang', () => {
  it('kartunya tidak hilang: ada tulisan sedang dibuat ulang dan hitungannya', () => {
    const html = renderToStaticMarkup(<LangkahQc ctx={ctxQc([klip('a1'), klip('a2', { status: 'membuat' })])} />);
    expect(html).toContain('1 potongan jadi');
    expect(html).toContain('1 sedang dibuat ulang');
    expect(html).toContain('sedang dibuat ulang…');
    expect(html).toContain('data-potongan-ulang="v1/a2"');
  });
  it('potongan pertama kali dibuat (belum pernah jadi) tidak dihitung dibuat ulang', () => {
    const html = renderToStaticMarkup(<LangkahQc ctx={ctxQc([klip('a1', { status: 'membuat', versi: 0 })])} />);
    expect(html).not.toContain('dibuat ulang');
  });
  it('pembuatan ulang dibatalkan atau gagal: alasannya tampil di kartu potongan lama', () => {
    const html = renderToStaticMarkup(<LangkahQc ctx={ctxQc([klip('a1', { alasan: 'Buat ulang dibatalkan, potongan lama masih dipakai.' })])} />);
    expect(html).toContain('Buat ulang dibatalkan, potongan lama masih dipakai.');
    expect(html).toContain('✓ disetujui');
  });
});

function ctxLokasi(dipakaiProyek: string[], dipakaiBrand: number): Mt2Ctx {
  const l = { lokasi_id: 'l1', nama: 'Kamar hotel', jenis: 'dalam', asal: 'upload', preset_id: null, prompt: '', gambar: { status: 'siap', versi: 1, sumber: 'mesin', mesin: null, alasan: null }, favorit: false, created_at: 1, dipakai: dipakaiBrand };
  const proyek = { inti: { lokasi_ids: dipakaiProyek, revision: 1 }, variasi: [], tugas: [] };
  return { mt2: {}, brandId: 'b1', readOnly: false, busy: false, jalankan: async () => undefined, projectId: 'p1', proyek, pustaka: { revision: 1, lokasi: [l] }, preset: [], pindah: () => undefined, catat: () => undefined, setProyek: () => undefined, muatLokasi: async () => undefined } as unknown as Mt2Ctx;
}

describe('langkah 3: hapus lokasi', () => {
  const tombol = (html: string) => /<button[^>]*aria-label="Hapus Kamar hotel"[^>]*>/.exec(html)?.[0] ?? '';
  it('dipakai proyek ini: tombol hapus mati dengan keterangan', () => {
    const t = tombol(renderToStaticMarkup(<LangkahLokasi ctx={ctxLokasi(['l1'], 0)} />));
    expect(t).toContain('disabled');
    expect(t).toContain('Sudah dipakai proyek, tidak bisa dihapus');
  });
  it('dipakai proyek lain: tombol hapus mati juga', () => {
    expect(tombol(renderToStaticMarkup(<LangkahLokasi ctx={ctxLokasi([], 2)} />))).toContain('disabled');
  });
  it('tidak dipakai: tombol hapus aktif', () => {
    const t = tombol(renderToStaticMarkup(<LangkahLokasi ctx={ctxLokasi([], 0)} />));
    expect(t).not.toContain('disabled');
    expect(t).not.toContain('title=');
  });
});

describe('putaran 9: keterangan potongan dibuat ulang dan catatan langkah 6', () => {
  it('langkah 7 tidak bilang potongan lama dipakai sampai yang baru jadi (langkah 8 belum menggabungnya)', () => {
    const html = renderToStaticMarkup(<LangkahQc ctx={ctxQc([klip('a1'), klip('a2', { status: 'membuat' })])} />);
    expect(html).not.toContain('dipakai sampai yang baru jadi');
    expect(html).toContain('belum ikut digabung');
  });
});
