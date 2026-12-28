import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FOTO_KECIL_SISI, ensureFotoKecil, fotoKecilPath, initWorkspace, runFfmpeg } from '../src/core.js';
import { createStreamSigner } from '../src/stream.js';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';

describe('small product pictures', () => {
  it('makes a light copy of a photo on white, and leaves other files alone', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'foto-'));
    const ws = await initWorkspace(path.join(root, 'ws'));
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=black@0.0:s=900x1200,format=rgba', '-frames:v', '1', path.join(ws.root, 'a.png')], { cwd: ws.root });
    expect(await ensureFotoKecil(ws, 'v_a', 'a.png')).toBe(true);
    const out = fotoKecilPath(ws, 'v_a');
    expect((await fsp.stat(out)).size).toBeLessThan(20_000);
    const raw = path.join(root, 'px.gray');
    await runFfmpeg(['-y', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'gray', raw], { cwd: root });
    const px = await fsp.readFile(raw);
    expect(px.length).toBe((FOTO_KECIL_SISI * 3) / 4 * FOTO_KECIL_SISI);
    expect(px[0]).toBeGreaterThan(245); // transparent became white
    expect(await ensureFotoKecil(ws, 'v_b', 'clip.mp4')).toBe(false);
    await fsp.writeFile(path.join(ws.root, 'rusak.jpg'), 'bukan gambar');
    expect(await ensureFotoKecil(ws, 'v_c', 'rusak.jpg')).toBe(false);
  });

  it('a small-picture link does not open the original, and the other way round', () => {
    const s = createStreamSigner(() => 1000);
    const q = (u: string) => new URL(u, 'http://x').searchParams;
    const k = q(s.signKecil('v_a').url);
    expect(() => s.verifyKecil('v_a', k.get('exp'), k.get('sig'))).not.toThrow();
    expect(() => s.verify('v_a', k.get('exp'), k.get('sig'))).toThrow();
    const asli = q(s.sign('v_a').url);
    expect(() => s.verifyKecil('v_a', asli.get('exp'), asli.get('sig'))).toThrow();
  });
});
