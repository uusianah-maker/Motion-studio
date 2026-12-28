import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/errors.js';
import { ImageGenError } from '../src/ai/imageAi.js';
import { Mt2MesinError } from '../src/mt2/kontrak.js';
import { createMt2Antrean } from '../src/mt2/antrean.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';

/** Motion Transfer v2 skeleton: shared infrastructure every team builds on. */
describe('MT2 kerangka', () => {
  it('every route is unique and registered', async () => {
    const t = await siapkanMt2();
    const keys = t.mt2.routes.map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('GET /api/mt2/proyek/:project_id');
    expect(keys).toContain('POST /api/mt2/proyek/:project_id/gerak/buat');
    expect(keys).toContain('GET /api/ai/mt2-slot');
  });

  it('engine status comes from the (fake) engines', async () => {
    const t = await siapkanMt2();
    const r = await t.panggil<{ mesin: { omni: boolean } }>('GET', '/api/mt2/mesin');
    expect(r.mesin.omni).toBe(true);
  });

  it('GPT Image for Ganti Outfit: same engine, errors in that module\'s own type; a new project starts with Motion Control', async () => {
    const minta: { mesin: string; ukuran: string; acuan: number }[] = [];
    let gagal = false;
    const t = await siapkanMt2({
      mesin: mesinPalsu({
        buatGambar: async (i) => {
          minta.push({ mesin: i.mesin, ukuran: i.ukuran, acuan: i.acuan.length });
          if (gagal) throw new Mt2MesinError('Akun ditolak', 'key');
          return { bytes: Buffer.from('x'), mime: 'image/png', model: 'cx/gpt-image-2' };
        },
      }),
    });
    expect(await t.mt2.gambar.siap()).toBe(false);
    const i = { images: [{ name: 'a.png', bytes: Buffer.from('a'), mime: 'image/png' }], prompt: 'p', size: '1024x1536' };
    expect((await t.mt2.gambar.buat(i)).model).toBe('cx/gpt-image-2');
    expect(minta).toEqual([{ mesin: 'gpt_image', ukuran: '1024x1536', acuan: 1 }]);
    gagal = true;
    const e = await t.mt2.gambar.buat(i).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ImageGenError);
    expect(e).toMatchObject({ message: 'Akun ditolak', kind: 'key' });
    const p = await t.panggil<{ proyek: { inti: { mesin_gerak: string } } }>('POST', '/api/mt2/proyek', { nama: 'Baru', brand_id: 'b1' });
    expect(p.proyek.inti.mesin_gerak).toBe('motion_control');
  });

  it('antrean: at most 2 AI tasks at once, cancel stops a running one', async () => {
    const q = createMt2Antrean();
    let jalan = 0;
    let puncak = 0;
    const lepas: (() => void)[] = [];
    const tugas = Array.from({ length: 5 }, (_, i) =>
      q.tambah({
        jenis: 'gerak',
        jalur: 'ai',
        project_id: 'p1',
        brand_id: null,
        label: `t${i}`,
        sasaran: `v1/a${i}`,
        jalan: (signal) =>
          new Promise<void>((res, rej) => {
            jalan++;
            puncak = Math.max(puncak, jalan);
            const f = () => {
              jalan--;
              res();
            };
            lepas.push(f);
            signal.addEventListener('abort', () => {
              jalan--;
              rej(new Error('batal'));
            });
          }),
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(puncak).toBe(2);
    expect(q.sedangDibuat('v1/a4')).toBe(true);
    expect(q.batal(tugas[0]!.tugas_id)).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(q.daftar().find((t) => t.tugas_id === tugas[0]!.tugas_id)?.state).toBe('batal');
    while (lepas.length) lepas.shift()!();
    for (let i = 0; i < 5 && q.daftar().some((t) => t.state === 'antre' || t.state === 'jalan'); i++) {
      await new Promise((r) => setTimeout(r, 5));
      while (lepas.length) lepas.shift()!();
    }
    await q.diam();
    expect(puncak).toBe(2);
    expect(q.daftar().filter((t) => t.state === 'siap')).toHaveLength(4);
  });

  it('konfirmasi: token is single-use, bound to the selection, priced from the slots', async () => {
    const t = await siapkanMt2();
    const k = t.mt2.deps.konfirmasi;
    const lingkup = { item: ['v1/a1', 'v1/a2'] };
    const p = await k.terbit({ jenis: 'adegan', lingkup, jumlah: 2, rincian: '1 variasi × 2 adegan', mesin: 'gpt_image' });
    expect(p).toMatchObject({ jumlah: 2, biaya: 1400, satuan: 'gambar', dalam_batas: true });
    await expect(k.pakai(p.token, 'adegan', { item: ['v1/a1'] })).rejects.toMatchObject({ status: 428 });
    await expect(k.pakai(p.token, 'adegan', { item: ['v1/a1', 'v1/a2'] })).resolves.toMatchObject({ token: p.token });
    await expect(k.pakai(p.token, 'adegan', lingkup)).rejects.toBeInstanceOf(ApiError);
    await expect(k.pakai(undefined, 'adegan', lingkup)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
  });

  it('every registered route is built (none answers 501 NOT_IMPLEMENTED anymore)', async () => {
    const t = await siapkanMt2();
    await expect(t.panggil('POST', '/api/mt2/proyek/p1/gabung', {})).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('GET', '/api/mt2/proyek/p1')).rejects.not.toMatchObject({ code: 'NOT_IMPLEMENTED' });
  });
});
