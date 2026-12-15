import { mkdtempSync, promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gambarKecil } from '../src/mt2/simpan.js';
import { polosPng } from './mt2/gambar-uji.js';

/** Width and height from a JPEG's SOF0/SOF2 marker. */
function ukuranJpeg(b: Buffer): { w: number; h: number } | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1]!;
    if (m === 0xc0 || m === 0xc2) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

describe('MT2 gambar kecil untuk layar (15 Des: muka 2 MB lambat tampil)', () => {
  it('ffmpeg membuat JPEG maks 512 px sekali, lalu dipakai ulang', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mt2-kecil-'));
    const asli = path.join(dir, 'muka-depan.img');
    await fsp.writeFile(asli, polosPng(200, 120, 80, 1024, 1536));
    const st = await fsp.stat(asli);
    const k1 = await gambarKecil(asli, st, undefined, path.join(dir, 'kecil'));
    expect(k1).not.toBeNull();
    const b = await fsp.readFile(k1!);
    expect(b.subarray(0, 2).toString('hex')).toBe('ffd8');
    expect(ukuranJpeg(b)).toEqual({ w: 512, h: 768 });
    let dipanggil = 0;
    const k2 = await gambarKecil(asli, st, async () => (dipanggil++, false), path.join(dir, 'kecil'));
    expect(k2).toBe(k1);
    expect(dipanggil).toBe(0);
  }, 60_000);

  it('gagal membuat → null (gambar asli yang dikirim), tanpa sisa file setengah jadi', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mt2-kecil-'));
    const asli = path.join(dir, 'x.img');
    await fsp.writeFile(asli, Buffer.from('bukan gambar'));
    const kecil = path.join(dir, 'kecil');
    expect(await gambarKecil(asli, await fsp.stat(asli), undefined, kecil)).toBeNull();
    expect(await fsp.readdir(kecil)).toEqual([]);
  }, 60_000);
});
