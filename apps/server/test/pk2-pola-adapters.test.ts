// PK-2: gambar di permintaan AI (adapters) dan pemilihan gambar untuk AI pemeriksa. Jalur teks lama tidak berubah.
import { describe, expect, it } from 'vitest';
import { type CallTarget, completeJson } from '../src/ai/adapters.js';
import { GAMBAR_BYTE_MAKS, GAMBAR_MAKS, pilihGambar } from '../src/ai/polaAi.js';

const sent: { url: string; body: Record<string, unknown> }[] = [];
const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
  sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
  const u = String(url);
  const body = u.includes('/v1/messages')
    ? { content: [{ type: 'text', text: '{}' }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' }
    : u.includes('generateContent')
      ? { candidates: [{ content: { parts: [{ text: '{}' }] }, finishReason: 'STOP' }], usageMetadata: {} }
      : { choices: [{ message: { content: '{}' }, finish_reason: 'stop' }], usage: {} };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
const target = (provider: CallTarget['provider']): CallTarget => ({ provider, model: 'm', base_url: 'http://127.0.0.1:1', api_key: 'sk-test-12345678' });
const sig = AbortSignal.timeout(5000);

describe('completeJson: gambar opsional', () => {
  it('tanpa gambar: isi pesan tetap teks biasa di ketiga penyedia (jalur lama tidak berubah)', async () => {
    sent.length = 0;
    for (const p of ['anthropic', 'openai', 'gemini'] as const) await completeJson(target(p), { system: 's', user: 'halo', max_output_tokens: 10 }, sig, fetchImpl);
    expect((sent[0]!.body.messages as { content: unknown }[])[0]!.content).toBe('halo');
    expect((sent[1]!.body.messages as { content: unknown }[])[1]!.content).toBe('halo');
    expect(((sent[2]!.body.contents as { parts: unknown[] }[])[0]!.parts)).toEqual([{ text: 'halo' }]);
    sent.length = 0;
    await completeJson(target('openai'), { system: 's', user: 'halo', max_output_tokens: 10, images: [] }, sig, fetchImpl);
    expect((sent[0]!.body.messages as { content: unknown }[])[1]!.content).toBe('halo');
  });
  it('dengan gambar: format Anthropic, OpenAI, dan Gemini; gambar sebelum teks', async () => {
    sent.length = 0;
    const images = [{ mime: 'image/jpeg' as const, base64: 'QUJD' }];
    for (const p of ['anthropic', 'openai', 'gemini'] as const) await completeJson(target(p), { system: 's', user: 'halo', max_output_tokens: 10, images }, sig, fetchImpl);
    expect((sent[0]!.body.messages as { content: unknown }[])[0]!.content).toEqual([{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } }, { type: 'text', text: 'halo' }]);
    expect((sent[1]!.body.messages as { content: unknown }[])[1]!.content).toEqual([{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }, { type: 'text', text: 'halo' }]);
    expect((sent[2]!.body.contents as { parts: unknown[] }[])[0]!.parts).toEqual([{ inline_data: { mime_type: 'image/jpeg', data: 'QUJD' } }, { text: 'halo' }]);
  });
});

describe('pilihGambar', () => {
  const g = (nama: string, n = 10) => ({ nama, bytes: Buffer.alloc(n) });
  it('lembar menurut waktu, lembar titik paling akhir; berkas lain tidak ikut', () => {
    const r = pilihGambar([g('lembar_titik'), g('lembar_02'), g('sampul'), g('lembar_01'), g('titik_g1_sebelum')]);
    expect(r.dipakai.map((x) => x.nama)).toEqual(['lembar_01', 'lembar_02', 'lembar_titik']);
    expect(r.dibuang).toBe(0);
  });
  it('lebih dari 8 gambar: lembar dari belakang dibuang, lembar titik dipertahankan', () => {
    const lembar = Array.from({ length: 10 }, (_, i) => g(`lembar_${String(i + 1).padStart(2, '0')}`));
    const r = pilihGambar([...lembar, g('lembar_titik')]);
    expect(r.dipakai).toHaveLength(GAMBAR_MAKS);
    expect(r.dipakai[r.dipakai.length - 1]!.nama).toBe('lembar_titik');
    expect(r.dipakai[r.dipakai.length - 2]!.nama).toBe('lembar_07');
    expect(r.dibuang).toBe(3);
  });
  it('lebih dari 6 MB: lembar dari belakang dibuang sampai muat', () => {
    const besar = Math.floor(GAMBAR_BYTE_MAKS / 3);
    const r = pilihGambar([g('lembar_01', besar), g('lembar_02', besar), g('lembar_03', besar), g('lembar_titik', 1000)]);
    expect(r.dipakai.map((x) => x.nama)).toEqual(['lembar_01', 'lembar_02', 'lembar_titik']);
    expect(r.dibuang).toBe(1);
  });
});
