import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { StorageService, saveKatalog } from '../src/core.js';
import { kenaliProduk, tebakDariNama } from '../src/mt2/lokal/produk.js';
import type { Mt2CatatanKeputusan, Mt2Produk, Mt2ProyekView } from '../src/mt2/kontrak.js';
import { fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { PNG_KECIL, siapkanMt2 } from './mt2/bantu.js';

/** A real PNG (RGB) built in memory: `px(x, y)` gives the colour of each pixel. */
function png(w: number, h: number, px: (x: number, y: number) => [number, number, number]): Buffer {
  const chunk = (tipe: string, data: Buffer) => {
    const kepala = Buffer.alloc(4);
    kepala.writeUInt32BE(data.length);
    const isi = Buffer.concat([Buffer.from(tipe, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(isi));
    return Buffer.concat([kepala, isi, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = px(x, y);
      raw[y * (w * 3 + 1) + 1 + x * 3] = r;
      raw[y * (w * 3 + 1) + 2 + x * 3] = g;
      raw[y * (w * 3 + 1) + 3 + x * 3] = b;
    }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const PUTIH: [number, number, number] = [255, 255, 255];
const MERAH: [number, number, number] = [200, 20, 30];
/** A wide top lying on white. */
const atasanFoto = () => png(240, 200, (x, y) => (x >= 20 && x < 220 && y >= 40 && y < 170 ? MERAH : PUTIH));
/** Trousers lying on white: tall, two legs at the bottom. */
const celanaFoto = () => png(160, 320, (x, y) => (y >= 20 && y < 300 && x >= 40 && x < 120 && (y < 150 || x < 70 || x >= 90) ? [30, 60, 160] : PUTIH));
/** One tall piece (no legs). */
const terusanFoto = () => png(140, 340, (x, y) => (x >= 30 && x < 110 && y >= 15 && y < 325 ? [20, 140, 60] : PUTIH));

async function proyekBaru(t: Awaited<ReturnType<typeof siapkanMt2>>) {
  const r = await t.panggil<{ proyek: Mt2ProyekView }>('POST', '/api/mt2/proyek', { nama: 'Uji produk', brand_id: 'b1' });
  return r.proyek.inti.project_id;
}

describe('MT2 produk: pengenalan lokal', () => {
  it('kata di nama file menebak jenis (kata pendek hanya sebagai kata utuh)', () => {
    expect(tebakDariNama('Kemeja-Putih_01.jpg')).toBe('atasan');
    expect(tebakDariNama('celana kulot hitam.png')).toBe('bawahan');
    expect(tebakDariNama('rok-plisket.webp')).toBe('bawahan');
    expect(tebakDariNama('GAMIS_navy.png')).toBe('terusan');
    expect(tebakDariNama('tas-tangan.png')).toBe('lain');
    expect(tebakDariNama('stasiun.png')).toBeNull(); // "tas" inside a longer word does not count
    expect(tebakDariNama('IMG_2031.jpg')).toBeNull();
  });

  it('bentuk gambar + warna: atasan lebar, celana dua kaki, terusan tinggi', async () => {
    const a = await kenaliProduk('foto1.png', atasanFoto());
    expect(a.jenis).toBe('atasan');
    expect(a.yakin).toBeGreaterThan(0.4);
    const warna = a.warna_utama!;
    expect(warna).toMatch(/^#[0-9a-f]{6}$/);
    expect(parseInt(warna.slice(1, 3), 16)).toBeGreaterThan(150); // red-ish
    expect(parseInt(warna.slice(3, 5), 16)).toBeLessThan(80);

    const c = await kenaliProduk('foto2.png', celanaFoto());
    expect(c.jenis).toBe('bawahan');
    const b = parseInt(c.warna_utama!.slice(5, 7), 16);
    expect(b).toBeGreaterThan(120); // blue-ish

    const t = await kenaliProduk('foto3.png', terusanFoto());
    expect(t.jenis).toBe('terusan');
  });

  it('nama dan bentuk sama = yakin tinggi; nama melawan bentuk = nama menang tapi kurang yakin; tak terbaca = ragu', async () => {
    const sama = await kenaliProduk('kemeja-merah.png', atasanFoto());
    expect(sama).toMatchObject({ jenis: 'atasan', yakin: 0.97 });
    const lawan = await kenaliProduk('celana-merah.png', atasanFoto());
    expect(lawan).toMatchObject({ jenis: 'bawahan', yakin: 0.75 });
    const rusak = await kenaliProduk('gamis.png', PNG_KECIL);
    expect(rusak).toMatchObject({ jenis: 'terusan', yakin: 0.9, warna_utama: null });
    const asing = await kenaliProduk('IMG_1.png', PNG_KECIL);
    expect(asing).toMatchObject({ jenis: 'lain', yakin: 0.2 });
  });
});

describe('MT2 produk: rute', () => {
  it('unggah banyak foto, tebakan jenis, ubah manual tercatat, hapus, gambar dilayani', async () => {
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    const base = `/api/mt2/proyek/${pid}/produk`;
    await t.panggil('POST', `${base}/unggah`, atasanFoto(), 'Kemeja Putih.png');
    await t.panggil('POST', `${base}/unggah`, celanaFoto(), 'foto-b.png');
    const v = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/unggah`, PNG_KECIL, 'IMG_9.png')).proyek;
    expect(v.produk).toHaveLength(3);
    const [p1, p2, p3] = v.produk as [Mt2Produk, Mt2Produk, Mt2Produk];
    expect(p1).toMatchObject({ nama: 'Kemeja Putih', jenis: 'atasan', jenis_sumber: 'mesin', asal: 'upload', katalog: null });
    expect(p1.gambar).toMatchObject({ status: 'siap', versi: 1 });
    expect(p2).toMatchObject({ jenis: 'bawahan', jenis_sumber: 'mesin' });
    expect(p3).toMatchObject({ jenis: 'lain', yakin: 0.2, nama: 'IMG 9' });
    // Three uncertain / unchecked guesses → the product step asks for a check (p3 is a weak guess).
    expect(v.langkah.produk).toBe('perlu_dicek');

    // The picture is served.
    const g = await t.panggil<{ status: number; headers: Record<string, unknown>; bytes: Buffer }>('GET', `${base}/${p1.produk_id}/gambar`);
    expect(g.bytes.equals(atasanFoto())).toBe(true);

    // Manual fix: jenis becomes manual, yakin 1, and the correction is logged.
    const fix = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/${p3.produk_id}/atur`, { jenis: 'terusan', nama: 'Gamis polos' })).proyek;
    expect(fix.produk.find((p) => p.produk_id === p3.produk_id)).toMatchObject({ jenis: 'terusan', jenis_sumber: 'manual', yakin: 1, nama: 'Gamis polos' });
    const log = (await t.panggil<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `/api/mt2/proyek/${pid}/keputusan`)).keputusan;
    const baris = log.find((l) => l.apa === 'produk.jenis');
    expect(baris).toMatchObject({ sasaran: p3.produk_id, project_id: pid, brand_id: 'b1' });
    expect(baris!.dari).toMatchObject({ jenis: 'lain', jenis_sumber: 'mesin' });
    expect(baris!.jadi).toMatchObject({ jenis: 'terusan', jenis_sumber: 'manual' });

    await expect(t.panggil('POST', `${base}/${p3.produk_id}/atur`, { jenis: 'sepatu' })).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', `${base}/${p3.produk_id}/atur`, {})).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', `${base}/pr-tidak-ada/atur`, { jenis: 'atasan' })).rejects.toMatchObject({ status: 404 });

    // Delete.
    const sisa = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/${p2.produk_id}/hapus`, {})).proyek;
    expect(sisa.produk.map((p) => p.produk_id)).toEqual([p1.produk_id, p3.produk_id]);
    await expect(t.panggil('GET', `${base}/${p2.produk_id}/gambar`)).rejects.toMatchObject({ status: 404 });
  });

  it('bukan gambar ditolak 415; batas 20 produk ditolak 422', async () => {
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    const base = `/api/mt2/proyek/${pid}/produk`;
    await expect(t.panggil('POST', `${base}/unggah`, Buffer.from('bukan gambar'), 'x.png')).rejects.toMatchObject({ status: 415 });
    const dua_puluh: Mt2Produk[] = Array.from({ length: 20 }, (_, i) => ({
      produk_id: `pr-isi-${i}`,
      nama: `P${i}`,
      jenis: 'atasan',
      jenis_sumber: 'manual',
      yakin: 1,
      asal: 'upload',
      katalog: null,
      warna_utama: null,
      gambar: { status: 'siap', sumber: 'manual', mesin: null, model: null, versi: 1, alasan: null, diubah_at: 1 },
      created_at: 1,
    }));
    await tulisJson(fileProyek(t.ws, pid, 'produk'), dua_puluh);
    await expect(t.panggil('POST', `${base}/unggah`, PNG_KECIL, 'kaos.png')).rejects.toMatchObject({ status: 422 });
  });

  it('ambil dari katalog Brand Kit: jenis dipercaya (yakin 1), gambar disalin, dobel ditolak', async () => {
    const t = await siapkanMt2();
    const pid = await proyekBaru(t);
    const svc = new StorageService(t.ws);
    const foto = path.join(t.dir, 'kat.png');
    await fsp.writeFile(foto, celanaFoto());
    const m = await svc.importMedia({ sourcePath: foto, scope: { kind: 'shared' }, actor: 'user' });
    await saveKatalog(t.ws, 'b1', { produk: [{ nama: 'Celana Korset', jenis: 'bawahan', deskripsi: '', warna: [{ nama: 'Hitam', ref: { media_id: m.media.media_id, version_id: m.version.version_id } }] }] }, 0);
    const base = `/api/mt2/proyek/${pid}/produk`;
    const v = (await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${base}/katalog`, { produk_id: 'celana-korset', warna_id: 'hitam' })).proyek;
    expect(v.produk).toHaveLength(1);
    expect(v.produk[0]).toMatchObject({ nama: 'Celana Korset · Hitam', jenis: 'bawahan', yakin: 1, asal: 'katalog', katalog: { produk_id: 'celana-korset', warna_id: 'hitam' } });
    expect(v.produk[0]!.warna_utama).toMatch(/^#[0-9a-f]{6}$/);
    const g = await t.panggil<{ bytes: Buffer }>('GET', `${base}/${v.produk[0]!.produk_id}/gambar`);
    expect(g.bytes.equals(celanaFoto())).toBe(true);
    await expect(t.panggil('POST', `${base}/katalog`, { produk_id: 'celana-korset', warna_id: 'hitam' })).rejects.toMatchObject({ status: 409 });
    await expect(t.panggil('POST', `${base}/katalog`, { produk_id: 'tidak-ada', warna_id: 'hitam' })).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('POST', `${base}/katalog`, { produk_id: 'celana-korset' })).rejects.toMatchObject({ status: 400 });
  });
});
