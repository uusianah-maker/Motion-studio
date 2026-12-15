import { describe, expect, it } from 'vitest';
import { AiCallError, testConnection } from '../src/ai/adapters.js';

const jawab = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('Tes koneksi router lokal (9router, LM Studio …)', () => {
  it('daftar model tanpa cek kunci → tetap minta 1 jawaban kecil, kunci salah = gagal', async () => {
    const calls: string[] = [];
    const f = (async (u: string | URL | Request) => {
      const url = String(u);
      calls.push(url);
      return url.endsWith('/v1/models') ? jawab(200, { data: [{ id: 'cx/gpt-6.2-sol' }] }) : jawab(401, { error: 'unauthorized' });
    }) as typeof fetch;
    const e = await testConnection({ provider: 'openai_compatible', base_url: 'http://127.0.0.1:20128', model: 'cx/gpt-6.2-sol', api_key: 'salah-12345678' }, AbortSignal.timeout(5000), f).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AiCallError);
    expect((e as AiCallError).cls).toBe('auth');
    expect(calls).toEqual(['http://127.0.0.1:20128/v1/models', 'http://127.0.0.1:20128/v1/chat/completions']);
  });
  it('kunci + model benar → berhasil', async () => {
    const f = (async (u: string | URL | Request) => (String(u).endsWith('/v1/models') ? jawab(200, { data: [{ id: 'm1' }] }) : jawab(200, { choices: [{ message: { content: 'o' } }] }))) as typeof fetch;
    const r = await testConnection({ provider: 'openai_compatible', base_url: 'http://127.0.0.1:20128', model: 'm1', api_key: 'benar-12345678' }, AbortSignal.timeout(5000), f);
    expect(r).toEqual({ models: 1, model_listed: true });
  });
});
