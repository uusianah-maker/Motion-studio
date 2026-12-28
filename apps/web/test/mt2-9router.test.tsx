import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Api } from '../src/api';
import type { Mt2SlotView } from '../src/mt2Api';
import { SlotBaris } from '../src/views/mt2/KunciApi';

const slot = (o: Partial<Mt2SlotView> = {}): Mt2SlotView => ({ slot: 'gpt_image', penyedia: 'openai', model: 'gpt-image-1', key_hint: null, asal_kunci: 'tidak_ada', status: 'belum_diisi', pesan: null, dites_at: null, harga: null, catatan: null, ...o });
const tampil = (s: Mt2SlotView) => renderToStaticMarkup(<SlotBaris api={{} as Api} s={s} onGanti={() => undefined} readOnly={false} />);

describe('Kunci API: baris ringkas, isian teknis di Pengaturan lanjutan', () => {
  it('yang terlihat cuma nama AI, status, dan tombol; isian teknis ada di dalam lipatan tertutup', () => {
    const html = tampil(slot({ penyedia: '9router', model: 'cx/gpt-image-2', alamat: 'http://127.0.0.1:20128', asal_kunci: 'sendiri', key_hint: '…WXYZ', status: 'tersambung', pesan: 'Koneksi 9router berhasil · model gambar: cx/gpt-image-2' }));
    const luar = html.replace(/<details[\s\S]*<\/details>/, '');
    expect(html).toContain('<details class="mt2Lanjut"><summary>');
    for (const t of ['Pembuat gambar utama: ChatGPT', '✓ tersambung', 'Tes', 'Ganti kunci']) expect(luar).toContain(t);
    for (const t of ['9router', 'cx/', 'WXYZ', '<input', '<select', 'Hapus kunci']) expect(luar).not.toContain(t);
  });
  it('kunci gagal: alasannya terlihat tanpa membuka lipatan; belum ada kunci: tombolnya Pasang kunci', () => {
    expect(tampil(slot({ status: 'gagal', pesan: 'Kunci ditolak', asal_kunci: 'sendiri' })).replace(/<details[\s\S]*<\/details>/, '')).toContain('Kunci ditolak');
    expect(tampil(slot())).toContain('Pasang kunci');
  });
  it('pilihan penyedia ada di baris GPT Image, termasuk 9router', () => {
    const html = tampil(slot());
    expect(html).toContain('aria-label="Penyedia GPT Image"');
    expect(html).toContain('<option value="9router">9router</option>');
    expect(html).not.toContain('Alamat 9router');
  });
  it('penyedia 9router: kolom alamat (URL), kunci, dan nama model kelihatan', () => {
    const html = tampil(slot({ penyedia: '9router', model: 'cx/gpt-image-2', alamat: 'http://127.0.0.1:20128' }));
    expect(html).toContain('aria-label="Alamat 9router"');
    expect(html).toContain('value="http://127.0.0.1:20128"');
    expect(html).toContain('aria-label="Nama model 9router"');
    expect(html).toContain('value="cx/gpt-image-2"');
  });
  it('slot lain tidak punya pilihan penyedia', () => {
    expect(tampil(slot({ slot: 'nano_banana', penyedia: 'beliapi' }))).not.toContain('Penyedia GPT Image');
  });
});
