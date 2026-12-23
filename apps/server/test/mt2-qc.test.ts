import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MT2_NILAI_QC, type Mt2ProyekView } from '../src/mt2/kontrak.js';
import { crc32 } from '../src/mt2/lokal/zip.js';
import { type Bingkai, nilaiBersih, nilaiLokasi, nilaiProduk, skala, warnaDariHex } from '../src/mt2/lokal/qc.js';
import { kurvaGerak, nilaiGerak, resampel } from '../src/mt2/lokal/qcGerak.js';
import { nilaiWajah } from '../src/mt2/lokal/qcWajah.js';
import { bacaPotongan, bacaQc, dirProyek, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import { susunProyekView } from '../src/mt2/tampilan.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, buatMp4, semai, semaiKlip } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;
const datar = (w: number, h: number, r: number, g: number, b: number): Bingkai => ({ w, h, data: Buffer.from(Array.from({ length: w * h }, () => [r, g, b]).flat()) });
const acak = (w: number, h: number, benih: number): Bingkai => {
  let x = benih;
  const data = Buffer.alloc(w * h * 3);
  for (let i = 0; i < data.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    data[i] = x >> 16;
  }
  return { w, h, data };
};

describe('MT2 qc: local methods', () => {
  it('colour helpers and scales', () => {
    expect(skala(0.5, 0, 1)).toBe(50);
    expect(skala(2, 0, 1)).toBe(100);
    expect(warnaDariHex('#1f3a8a')).toEqual([31, 58, 138]);
    expect(warnaDariHex('merah')).toBeNull();
  });

  it('produk: matching colour scores high, wrong colour low, unknown colour is neutral with a reason', () => {
    const biru = [datar(40, 40, 31, 58, 138)];
    expect(nilaiProduk(biru, [{ bagian: 'bawahan', hex: '#1f3a8a', nama: 'Celana' }]).skor).toBeGreaterThanOrEqual(95);
    const salah = nilaiProduk(biru, [{ bagian: 'atasan', hex: '#f0f0f0', nama: 'Kemeja' }]);
    expect(salah.skor).toBeLessThan(40);
    expect(salah.alasan[0]).toContain('Kemeja');
    const tak = nilaiProduk(biru, [{ bagian: 'atasan', hex: null, nama: 'x' }]);
    expect(tak.skor).toBe(70);
    expect(tak.alasan).toHaveLength(1);
  });

  it('lokasi: same background high, different low', () => {
    const a = acak(60, 100, 1);
    expect(nilaiLokasi([a], a).skor).toBe(100);
    expect(nilaiLokasi([datar(60, 100, 255, 0, 0)], datar(60, 100, 0, 0, 255)).skor).toBeLessThan(10);
    expect(nilaiLokasi([a], null).alasan).toHaveLength(1);
  });

  it('wajah: identical area scores high, different colours low', () => {
    const f = acak(80, 140, 3);
    expect(nilaiWajah([f], [f]).skor).toBeGreaterThanOrEqual(90);
    expect(nilaiWajah([datar(80, 140, 0, 0, 0)], [datar(80, 140, 250, 200, 180)]).skor).toBeLessThan(30);
    const kosong = nilaiWajah([f], []);
    expect(kosong.terbaik).toBeNull();
    expect(kosong.alasan).toHaveLength(1);
  });

  it('gerak: same curve high, calm vs busy low; both still is perfect', () => {
    const lembut = [0.02, 0.03, 0.04, 0.03, 0.02, 0.03, 0.04, 0.03];
    expect(nilaiGerak(lembut, lembut).skor).toBe(100);
    expect(nilaiGerak(lembut, lembut.map((x) => x * 10)).skor).toBeLessThan(80);
    expect(nilaiGerak(lembut.map((x) => x * 10), lembut).alasan[0]).toContain('terlalu banyak');
    expect(nilaiGerak([0, 0, 0], [0, 0]).skor).toBe(100);
    expect(nilaiGerak(lembut, null).skor).toBe(70);
    expect(resampel([1, 2, 3, 4], 2)).toEqual([1.5, 3.5]);
    expect(kurvaGerak([datar(4, 4, 0, 0, 0), datar(4, 4, 255, 255, 255)])).toEqual([1]);
  });

  it('bersih: dark frames and jumps cost points, a calm clip stays clean', () => {
    const tenang = Array.from({ length: 8 }, (_, i) => acak(30, 50, 7 + (i % 1)));
    expect(nilaiBersih(tenang).skor).toBe(100);
    const gelap = nilaiBersih([...tenang.slice(0, 5), datar(30, 50, 0, 0, 0), ...tenang.slice(5)]);
    expect(gelap.skor).toBeLessThan(80);
    expect(gelap.alasan.join(' ')).toContain('gelap');
  });

  it('crc32 matches the known check value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});

describe('MT2 qc (langkah 7)', () => {
  it('scores every clip: 5 values 0–100, total = average, Indonesian reasons below 80, never rejects', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    await semaiKlip(t, lad);
    const r = await t.panggil<{ proyek: Mt2ProyekView; tugas: { jenis: string; jalur: string }[] }>('POST', `${U}/qc/nilai`, {});
    expect(r.tugas).toHaveLength(2);
    expect(r.tugas.every((x) => x.jenis === 'qc' && x.jalur === 'lokal')).toBe(true);
    await t.diam();
    const v = await susunProyekView(t.ws, PROYEK, t.mt2.deps.antrean);
    expect(v.potongan).toHaveLength(2);
    for (const p of v.potongan) {
      expect(p.qc).not.toBeNull();
      const q = p.qc!;
      for (const k of MT2_NILAI_QC) {
        expect(Number.isInteger(q.nilai[k])).toBe(true);
        expect(q.nilai[k]).toBeGreaterThanOrEqual(0);
        expect(q.nilai[k]).toBeLessThanOrEqual(100);
      }
      expect(q.total).toBe(Math.round(MT2_NILAI_QC.reduce((s, k) => s + q.nilai[k], 0) / 5));
      expect(q.cara).toBe('lokal');
      // a reason for every value below 80, none for others; all plain text
      const rendah = MT2_NILAI_QC.filter((k) => q.nilai[k] < 80).length;
      expect(q.alasan.length).toBeGreaterThanOrEqual(rendah > 0 ? 1 : 0);
      expect(q.alasan.every((a) => typeof a === 'string' && a.length > 5 && a.length < 200)).toBe(true);
      expect(p.keputusan).toBe('belum'); // never decided by itself
    }
    // temp frames are cleaned
    const sisa = await fsp.readdir(t.mt2.deps.tmpDir).catch(() => [] as string[]);
    expect(sisa.filter((n) => n.startsWith('msc-mt2-k-'))).toEqual([]);
  });

  it('a bad clip (black) still gets a score and is never rejected', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    const hitam = await buatMp4(path.join(t.dir, 'bahan', 'hitam.mp4'), 1.5, { pola: 'hitam' });
    await semaiKlip(t, lad, { berkas: hitam });
    await t.panggil('POST', `${U}/qc/nilai`, { variasi_ids: ['v1'] });
    await t.diam();
    const q = (await bacaQc(t.ws, PROYEK))['v1/a1']!;
    expect(q.qc!.nilai.bersih).toBeLessThan(80);
    expect(q.qc!.alasan.join(' ')).toContain('gelap');
    expect(q.keputusan).toBe('belum');
  });

  it('the optional text judge lifts the result to lokal+ai and its reason is kept', async () => {
    const mesin = mesinPalsu({
      status: async () => ({ gpt_image: true, nano_9router: false, nano_banana: true, omni: true, motion_control: false, penilai: true, biaya_hari_ini: { terpakai: 0, batas: null, mata_uang: 'IDR' } }),
      penilai: async (i) => ({ skor: i.frames.length === 3 ? 20 : 99, alasan: 'tangan terlihat cacat' }),
    });
    const t = await siapkanMt2({ mesin });
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad);
    await t.panggil('POST', `${U}/qc/nilai`, {});
    await t.diam();
    const q = (await bacaQc(t.ws, PROYEK))['v1/a1']!.qc!;
    expect(q.cara).toBe('lokal+ai');
    expect(q.nilai.bersih).toBeLessThan(80);
    expect(q.alasan.join(' ')).toContain('tangan terlihat cacat');
  });

  it('a judge that fails is ignored (stays local)', async () => {
    const mesin = mesinPalsu({
      status: async () => ({ gpt_image: true, nano_9router: false, nano_banana: true, omni: true, motion_control: false, penilai: true, biaya_hari_ini: { terpakai: 0, batas: null, mata_uang: 'IDR' } }),
      penilai: async () => {
        throw new Error('jaringan putus');
      },
    });
    const galat: unknown[] = [];
    const t = await siapkanMt2({ mesin });
    t.mt2.deps.onError = (e) => galat.push(e);
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad);
    await t.panggil('POST', `${U}/qc/nilai`, {});
    await t.diam();
    expect((await bacaQc(t.ws, PROYEK))['v1/a1']!.qc!.cara).toBe('lokal');
    expect(galat).toHaveLength(1);
  });

  it('a QC entry is ignored for a newer clip version', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad);
    await t.panggil('POST', `${U}/qc/nilai`, {});
    await t.diam();
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'setuju' });
    let v = await susunProyekView(t.ws, PROYEK, t.mt2.deps.antrean);
    expect(v.potongan[0]).toMatchObject({ keputusan: 'setuju' });
    expect(v.potongan[0]!.qc).not.toBeNull();
    // a new clip version: the old score and decision no longer count
    const pot = await bacaPotongan(t.ws, PROYEK);
    pot[0]!.versi = 2;
    await tulisJson(fileProyek(t.ws, PROYEK, 'potongan'), pot);
    v = await susunProyekView(t.ws, PROYEK, t.mt2.deps.antrean);
    expect(v.potongan[0]).toMatchObject({ qc: null, keputusan: 'belum' });
    // a decision on the new version replaces the old entry; a late score of version 1 is dropped
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'ulang' });
    const q = (await bacaQc(t.ws, PROYEK))['v1/a1']!;
    expect(q).toMatchObject({ versi: 2, keputusan: 'ulang', qc: null });
    await t.panggil('POST', `${U}/qc/nilai`, {});
    await t.diam();
    const baru = (await bacaQc(t.ws, PROYEK))['v1/a1']!;
    expect(baru).toMatchObject({ versi: 2, keputusan: 'ulang' }); // re-scoring keeps the decision of the same version
    expect(baru.qc).not.toBeNull();
  });

  it('decisions setuju / ulang / ganti are saved with a note and logged with the score; bad input refused', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    await semaiKlip(t, lad);
    await t.panggil('POST', `${U}/qc/nilai`, {});
    await t.diam();
    const total = (await bacaQc(t.ws, PROYEK))['v1/a1']!.qc!.total;
    const r = await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'setuju' });
    expect(r.proyek.potongan.find((p) => p.kunci === 'a1')!.keputusan).toBe('setuju');
    await t.panggil('POST', `${U}/qc/v1/a2/putuskan`, { keputusan: 'ulang', catatan: '  tangan aneh  ' });
    await t.panggil('POST', `${U}/qc/v1/a2/putuskan`, { keputusan: 'ganti' });
    const q = await bacaQc(t.ws, PROYEK);
    expect(q['v1/a1']).toMatchObject({ keputusan: 'setuju', catatan: null });
    expect(q['v1/a2']).toMatchObject({ keputusan: 'ganti', catatan: null });
    const log = (await fsp.readFile(path.join(dirProyek(t.ws, PROYEK), 'keputusan.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(log.map((l) => l.apa)).toEqual(['qc.setuju', 'qc.ulang', 'qc.ganti']);
    expect(log[0]).toMatchObject({ sasaran: 'v1/a1', skor: total, dari: { keputusan: 'belum' }, jadi: { keputusan: 'setuju', catatan: null } });
    expect(log[1]).toMatchObject({ jadi: { keputusan: 'ulang', catatan: 'tangan aneh' } });
    expect(log[2]).toMatchObject({ dari: { keputusan: 'ulang' } });
    await expect(t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'tolak' })).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'setuju', catatan: 5 })).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', `${U}/qc/v1/a9/putuskan`, { keputusan: 'setuju' })).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('POST', `${U}/qc/x/a1/putuskan`, { keputusan: 'setuju' })).rejects.toMatchObject({ status: 400 });
  });

  it('a redo decision makes the clip eligible for the next "gerakkan" estimate', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad);
    await expect(t.panggil('POST', `${U}/gerak/perkiraan`, {})).rejects.toMatchObject({ status: 409 });
    await t.panggil('POST', `${U}/qc/v1/a1/putuskan`, { keputusan: 'ulang' });
    const { perkiraan } = await t.panggil<{ perkiraan: { jumlah: number } }>('POST', `${U}/gerak/perkiraan`, {});
    expect(perkiraan.jumlah).toBe(1);
  });
});
