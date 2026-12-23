import { mkdtempSync, promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runFfmpeg } from '../src/core.js';
import { videoRingan } from '../src/mt2/putar.js';
import { klipPath } from '../src/mt2/simpan.js';
import { siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, ambil, semai, semaiKlip } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;

describe('MT2 putar video langsung (22 Des: "memuat…" hampir satu menit)', () => {
  it('tautan bertanda tangan mengalirkan klip dengan Range; tanda tangan salah / klip lain ditolak', async () => {
    const t = await siapkanMt2();
    await semaiKlip(t, await semai(t, { variasi: 1, adegan: 2 }), { setuju: true });
    const { url } = await t.panggil<{ url: string }>('GET', `${U}/gerak/v1/a1/putar`);
    const asli = await fsp.readFile(klipPath(t.ws, PROYEK, 'v1', 'a1'));
    const r = await ambil(t, url, { range: 'bytes=0-99' });
    expect(r.status).toBe(206);
    expect(r.bytes.equals(asli.subarray(0, 100))).toBe(true);
    expect((await ambil(t, url)).bytes.equals(asli)).toBe(true);
    await expect(ambil(t, url.replace('k=a1', 'k=a2'))).rejects.toMatchObject({ status: 401 });
    await expect(ambil(t, url.replace(/sig=[0-9a-f]{8}/, 'sig=00000000'))).rejects.toMatchObject({ status: 401 });
    await expect(ambil(t, url.replace('&k=a1', ''))).rejects.toMatchObject({ status: 401 });
  }, 60_000);

  it('klip atau hasil yang belum ada: 404', async () => {
    const t = await siapkanMt2();
    await semai(t, { variasi: 1, adegan: 1 });
    await expect(t.panggil('GET', `${U}/gerak/v1/a1/putar`)).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('GET', `${U}/hasil/v1/putar`)).rejects.toMatchObject({ status: 404 });
  }, 60_000);

  it('klip besar: salinan 540 px yang lebih kecil, dibuat sekali; gagal = file asli', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mt2-putar-'));
    const asli = path.join(dir, 'klip.mp4');
    await runFfmpeg(['-hide_banner', '-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=24:d=2,noise=alls=40:allf=t', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-b:v', '12M', '-pix_fmt', 'yuv420p', asli], { cwd: dir });
    const st = await fsp.stat(asli);
    expect(st.size).toBeGreaterThan(1_500_000);
    expect(await videoRingan(asli, st, async () => false, path.join(dir, 'gagal'))).toBeNull();
    const k = await videoRingan(asli, st, undefined, path.join(dir, 'ok'));
    expect(k).not.toBeNull();
    expect((await fsp.stat(k!)).size).toBeLessThan(st.size / 2);
    const b = await fsp.readFile(k!);
    expect(b.indexOf('moov')).toBeLessThan(b.indexOf('mdat')); // can start before it is all there
    let lagi = 0;
    expect(await videoRingan(asli, st, async () => (lagi++, false), path.join(dir, 'ok'))).toBe(k);
    expect(lagi).toBe(0);
  }, 60_000);
});
