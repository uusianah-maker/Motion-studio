import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Api } from '../src/api';
import type { Mt2SlotView } from '../src/mt2Api';
import { SlotBaris } from '../src/views/mt2/KunciApi';

const slot = (o: Partial<Mt2SlotView> = {}): Mt2SlotView => ({ slot: 'gpt_image', penyedia: 'openai', model: 'gpt-image-1', key_hint: null, asal_kunci: 'tidak_ada', status: 'belum_diisi', pesan: null, dites_at: null, harga: null, catatan: null, ...o });
const tampil = (s: Mt2SlotView) => renderToStaticMarkup(<SlotBaris api={{} as Api} s={s} onGanti={() => undefined} readOnly={false} />);

describe('Kunci API: pilihan 9router langsung di baris GPT Image', () => {
  it('pilihan penyedia tampil di baris GPT Image (tidak tersembunyi), ada 9router', () => {
    const html = tampil(slot());
    expect(html).toContain('aria-label="Penyedia GPT Image"');
    expect(html).toContain('9router (Codex lokal)');
    expect(html).not.toContain('Alamat 9router');
  });
  it('penyedia 9router: kolom alamat (URL), kunci, dan nama model kelihatan', () => {
    const html = tampil(slot({ penyedia: '9router', model: 'cx/gpt-image-2', alamat: 'http://127.0.0.1:20128' }));
    expect(html).toContain('aria-label="Alamat 9router"');
    expect(html).toContain('value="http://127.0.0.1:20128"');
    expect(html).toContain('aria-label="Nama model 9router"');
    expect(html).toContain('value="cx/gpt-image-2"');
    expect(html).toContain('tempel kunci API 9router di sini');
  });
  it('slot lain tidak punya pilihan penyedia', () => {
    expect(tampil(slot({ slot: 'nano_banana', penyedia: 'beliapi' }))).not.toContain('Penyedia GPT Image');
  });
});
