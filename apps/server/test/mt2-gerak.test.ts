import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/errors.js';
import type { Mt2Potongan, Mt2ProyekView } from '../src/mt2/kontrak.js';
import { Mt2MesinError } from '../src/mt2/kontrak.js';
import { tandaiTerhentiProyek } from '../src/mt2/gerak.js';
import { bacaPotongan, bacaQc, dirProyek, fileProyek, klipPath, tulisJson } from '../src/mt2/simpan.js';
import { type Mt2Uji, mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, ambil, buatMp4, semai, tunggu } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;

/** An engine fake whose clip is a real MP4 and whose calls can be held back by the test. */
async function mesinGerak(mp4: Buffer, o: { tahan?: boolean } = {}) {
  let jalan = 0;
  const stat = { puncak: 0, panggilan: 0, durasi: [] as number[], prompt: [] as string[] };
  const lepas: (() => void)[] = [];
  const mesin = mesinPalsu({
    gerakkan: async (i) => {
      stat.panggilan++;
      stat.durasi.push(i.durasi_detik);
      stat.prompt.push(i.prompt);
      jalan++;
      stat.puncak = Math.max(stat.puncak, jalan);
      try {
        if (o.tahan) await new Promise<void>((res) => lepas.push(res));
        return { bytes: mp4, model: 'omni-1.2' };
      } finally {
        jalan--;
      }
    },
  });
  return { mesin, stat, lepaskan: () => lepas.splice(0).forEach((f) => f()) };
}

async function siap(o: { tahan?: boolean; variasi?: number; adegan?: number; durasiTarget?: number | null } = {}) {
  // the engine needs the real clip bytes, which come from seeding, so seed once to learn them
  const seed = await buatMp4(path.join((await fsp.mkdtemp(path.join((await import('node:os')).tmpdir(), 'msc-mt2-g-'))), 'x.mp4'), 1.5);
  const m = await mesinGerak(seed, o);
  const t = await siapkanMt2({ mesin: m.mesin });
  const lad = await semai(t, o);
  return { t, lad, ...m };
}

const perkiraanLalu = async (t: Mt2Uji, body: Record<string, unknown> = {}) => {
  const { perkiraan } = await t.panggil<{ perkiraan: { token: string; jumlah: number; biaya: number | null; jenis: string; rincian: string } }>('POST', `${U}/gerak/perkiraan`, body);
  return perkiraan;
};
const mulai = async (t: Mt2Uji, body: Record<string, unknown> = {}) => {
  const p = await perkiraanLalu(t, body);
  return t.panggil<{ proyek: Mt2ProyekView; tugas: { tugas_id: string; state: string; sasaran: string }[] }>('POST', `${U}/gerak/buat`, { ...body, token: p.token });
};

describe('MT2 gerak (langkah 6)', () => {
  it('estimate lists exactly the approved pictures without a clip, with cost; buat refuses without a token (428)', async () => {
    const { t, stat } = await siap();
    const p = await perkiraanLalu(t);
    expect(p).toMatchObject({ jenis: 'gerak', jumlah: 4, biaya: 4 * 2500 });
    expect(p.rincian).toContain('4 potongan');
    for (const body of [{}, { token: 'palsu' }, { token: 12 }]) await expect(t.panggil('POST', `${U}/gerak/buat`, body)).rejects.toMatchObject({ status: 428, code: 'NOT_APPROVED' });
    expect(stat.panggilan).toBe(0);
    // a token of a different selection is refused too
    await expect(t.panggil('POST', `${U}/gerak/buat`, { variasi_ids: ['v1'], token: p.token })).rejects.toMatchObject({ status: 428 });
    await t.panggil('POST', `${U}/gerak/buat`, { token: p.token });
    await t.diam();
    expect(stat.panggilan).toBe(4);
    // a used token cannot be used twice (explicit item: same scope again)
    const satu = { item: [{ variasi_id: 'v1', kunci: 'a1' }] };
    const p2 = await perkiraanLalu(t, satu);
    await t.panggil('POST', `${U}/gerak/buat`, { ...satu, token: p2.token });
    await t.diam();
    await expect(t.panggil('POST', `${U}/gerak/buat`, { ...satu, token: p2.token })).rejects.toMatchObject({ status: 428, code: 'NOT_APPROVED' });
    expect(stat.panggilan).toBe(5);
  }, 60_000);

  it('nothing to move → 409; a picture not approved cannot be named', async () => {
    const { t } = await siap({ variasi: 1, adegan: 1 });
    const adeganFile = fileProyek(t.ws, PROYEK, 'adegan');
    const a = JSON.parse(await fsp.readFile(adeganFile, 'utf8'));
    a[0].keputusan = 'belum';
    await tulisJson(adeganFile, a);
    await expect(t.panggil('POST', `${U}/gerak/perkiraan`, {})).rejects.toMatchObject({ status: 409 });
    await expect(t.panggil('POST', `${U}/gerak/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] })).rejects.toMatchObject({ status: 409 });
    await expect(t.panggil('POST', `${U}/gerak/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'zz' }] })).rejects.toMatchObject({ status: 400 });
    await expect(t.panggil('POST', `${U}/gerak/perkiraan`, { variasi_ids: ['x'] })).rejects.toMatchObject({ status: 400 });
  });

  it('makes one clip per picture, at most 2 AI tasks at once, saves the file, scales the length, logs the cost, queues QC', async () => {
    const { t, stat, lad } = await siap({ durasiTarget: 8 });
    const r = await mulai(t);
    expect(r.tugas).toHaveLength(4);
    expect(r.tugas.every((x) => x.state === 'antre' || x.state === 'jalan')).toBe(true);
    await t.diam();
    expect(stat.puncak).toBeLessThanOrEqual(2);
    expect(stat.panggilan).toBe(4);
    // scene length 2 s × (target 8 / contoh 4) = 4 s
    expect(stat.durasi.every((d) => d === 4)).toBe(true);
    expect(stat.prompt[0]).toContain('Gerakkan pelan adegan');
    const pot = await bacaPotongan(t.ws, PROYEK);
    expect(pot).toHaveLength(4);
    for (const p of pot) {
      expect(p).toMatchObject({ status: 'siap', sumber: 'mesin', model: 'omni-1.2', versi: 1 });
      expect(p.durasi).toBeGreaterThan(1);
      expect((await fsp.stat(klipPath(t.ws, PROYEK, p.variasi_id, p.kunci))).size).toBe(lad.mp4.length);
    }
    // local QC queued for every clip
    const qc = await bacaQc(t.ws, PROYEK);
    expect(Object.keys(qc).sort()).toEqual(['v1/a1', 'v1/a2', 'v2/a1', 'v2/a2']);
    expect(t.mt2.deps.antrean.daftar({ project_id: PROYEK, jenis: 'qc' })).toHaveLength(4);
    // spend ledger: 4 lines, numbers only
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(buku).toHaveLength(4);
    expect(buku.every((b) => b.jenis === 'gerak' && b.ok && b.biaya === 2500 && b.mesin === 'omni')).toBe(true);
    // nothing left to make now
    await expect(t.panggil('POST', `${U}/gerak/perkiraan`, {})).rejects.toMatchObject({ status: 409 });
  });

  it('never runs more than 2 AI tasks at once, even held back', async () => {
    const { t, stat, lepaskan } = await siap({ tahan: true });
    await mulai(t);
    await tunggu(() => stat.panggilan === 2);
    await new Promise((r) => setTimeout(r, 80));
    expect(stat.panggilan).toBe(2);
    expect(stat.puncak).toBe(2);
    lepaskan();
    await tunggu(() => stat.panggilan === 4);
    lepaskan();
    await t.diam();
    expect(stat.puncak).toBe(2);
  });

  it('cancel marks items batal, frees the lane, and a new run works', async () => {
    const { t, stat, lepaskan } = await siap({ tahan: true });
    await mulai(t);
    await tunggu(() => stat.panggilan === 2);
    const r = await t.panggil<{ proyek: Mt2ProyekView; dibatalkan: number }>('POST', `${U}/gerak/batal`, {});
    expect(r.dibatalkan).toBe(4);
    expect(r.proyek.potongan.every((p) => p.status === 'batal')).toBe(true);
    await t.diam();
    expect(t.mt2.deps.antrean.daftar({ project_id: PROYEK, jenis: 'gerak' }).every((x) => x.state === 'batal')).toBe(true);
    expect(stat.panggilan).toBe(2); // the 2 queued ones never reached the engine
    // the late answer of a cancelled call is thrown away
    lepaskan();
    await new Promise((r2) => setTimeout(r2, 60));
    expect((await bacaPotongan(t.ws, PROYEK)).every((p) => p.status === 'batal' && p.versi === 0)).toBe(true);
    await expect(fsp.stat(klipPath(t.ws, PROYEK, 'v1', 'a1'))).rejects.toThrow();
    // lane is free: a fresh run works (cancelled items count as not made)
    const baru = await mulai(t);
    expect(baru.tugas).toHaveLength(4);
    await tunggu(() => stat.panggilan === 4);
    lepaskan();
    await tunggu(() => stat.panggilan === 6);
    lepaskan();
    await t.diam();
    expect((await bacaPotongan(t.ws, PROYEK)).every((p) => p.status === 'siap' && p.versi === 1)).toBe(true);
  });

  it('a clip made again gets versi + 1; an item already running is skipped; explicit items work', async () => {
    const { t, stat, lepaskan } = await siap({ variasi: 1, adegan: 1, tahan: true });
    await mulai(t);
    await tunggu(() => stat.panggilan === 1);
    // same item while running: nothing left to select
    await expect(t.panggil('POST', `${U}/gerak/perkiraan`, { item: [{ variasi_id: 'v1', kunci: 'a1' }] })).rejects.toMatchObject({ status: 409 });
    lepaskan();
    await t.diam();
    let p = (await bacaPotongan(t.ws, PROYEK))[0]!;
    expect(p.versi).toBe(1);
    const lagi = mulai(t, { item: [{ variasi_id: 'v1', kunci: 'a1' }] });
    await tunggu(() => stat.panggilan === 2);
    lepaskan();
    await lagi;
    await t.diam();
    p = (await bacaPotongan(t.ws, PROYEK))[0]!;
    expect(p).toMatchObject({ versi: 2, status: 'siap', sumber: 'mesin' });
  });

  it('batal dengan hanya_ulang: pembuatan ulang dibatalkan, pembuatan pertama potongan lain tetap jalan', async () => {
    const { t, stat, lepaskan } = await siap({ tahan: true });
    // v1/a1 sudah pernah jadi (versi 1)
    const satu = { item: [{ variasi_id: 'v1', kunci: 'a1' }] };
    const pertama = await mulai(t, satu);
    expect(pertama.tugas).toHaveLength(1);
    await tunggu(() => stat.panggilan === 1);
    lepaskan();
    await t.diam();
    expect((await bacaPotongan(t.ws, PROYEK)).find((p) => p.variasi_id === 'v1' && p.kunci === 'a1')).toMatchObject({ versi: 1, status: 'siap' });
    // v1/a1 diulang, sementara pembuatan pertama v2 berjalan
    await mulai(t, satu);
    await mulai(t, { variasi_ids: ['v2'] });
    await tunggu(() => stat.panggilan === 3); // ulang + v2/a1 berjalan (terkirim ke mesin), v2/a2 antre
    const r = await t.panggil<{ proyek: Mt2ProyekView; dibatalkan: number }>('POST', `${U}/gerak/batal`, { hanya_ulang: true });
    expect(r.dibatalkan).toBe(1);
    const sesudah = await bacaPotongan(t.ws, PROYEK);
    expect(sesudah.find((p) => p.variasi_id === 'v1' && p.kunci === 'a1')).toMatchObject({ versi: 1, status: 'siap' });
    for (const p of sesudah.filter((x) => x.variasi_id === 'v2')) expect(['antre', 'membuat']).toContain(p.status);
    // the cancelled task is marked once its run has stopped (later when the PC is busy)
    await tunggu(() => t.mt2.deps.antrean.daftar({ project_id: PROYEK, jenis: 'gerak' }).some((x) => x.state === 'batal'));
    const tugas = t.mt2.deps.antrean.daftar({ project_id: PROYEK, jenis: 'gerak' });
    expect(tugas.filter((x) => x.state === 'batal').map((x) => x.sasaran)).toEqual(['v1/a1']);
    lepaskan();
    await tunggu(() => stat.panggilan === 4);
    lepaskan();
    await t.diam();
    const akhir = await bacaPotongan(t.ws, PROYEK);
    for (const p of akhir.filter((x) => x.variasi_id === 'v2')) expect(p).toMatchObject({ status: 'siap', versi: 1 });
  }, 60_000);

  it('streams the clip with Range support', async () => {
    const { t, lad } = await siap({ variasi: 1, adegan: 1 });
    await mulai(t);
    await t.diam();
    const penuh = await ambil(t, `${U}/gerak/v1/a1/video`);
    expect(penuh.status).toBe(200);
    expect(penuh.headers['Content-Type']).toBe('video/mp4');
    expect(penuh.headers['Accept-Ranges']).toBe('bytes');
    expect(penuh.bytes.equals(lad.mp4)).toBe(true);
    const sebagian = await ambil(t, `${U}/gerak/v1/a1/video`, { range: 'bytes=0-99' });
    expect(sebagian.status).toBe(206);
    expect(sebagian.bytes).toHaveLength(100);
    expect(sebagian.headers['Content-Range']).toBe(`bytes 0-99/${lad.mp4.length}`);
    await expect(ambil(t, `${U}/gerak/v1/a1x/video`)).rejects.toBeInstanceOf(ApiError);
    await expect(ambil(t, `${U}/gerak/v1/a2/video`)).rejects.toMatchObject({ status: 404 });
  });

  it('replace by uploading your own video: sumber manual, versi + 1, logged, bad files refused', async () => {
    const { t } = await siap({ variasi: 1, adegan: 1 });
    await mulai(t);
    await t.diam();
    const sendiri = await buatMp4(path.join(t.dir, 'bahan', 'sendiri.mp4'), 1);
    const r = await t.panggil<{ proyek: Mt2ProyekView }>('POST', `${U}/gerak/v1/a1/video`, sendiri, 'punyaku.mp4');
    const p = r.proyek.potongan[0]!;
    expect(p).toMatchObject({ status: 'siap', sumber: 'manual', versi: 2, model: null });
    expect(p.durasi).toBeGreaterThan(0.5);
    expect((await fsp.readFile(klipPath(t.ws, PROYEK, 'v1', 'a1'))).equals(sendiri)).toBe(true);
    const log = (await fsp.readFile(path.join(dirProyek(t.ws, PROYEK), 'keputusan.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(log.at(-1)).toMatchObject({ apa: 'gerak.ganti_manual', sasaran: 'v1/a1', dari: { sumber: 'mesin', versi: 1 }, jadi: { sumber: 'manual', versi: 2 } });
    // QC of the new version queued
    await t.diam();
    expect((await bacaQc(t.ws, PROYEK))['v1/a1']?.versi).toBe(2);
    // not a video / unknown scene
    await expect(t.panggil('POST', `${U}/gerak/v1/a1/video`, Buffer.from('bukan video sama sekali, hanya teks biasa'), 'x.mp4')).rejects.toMatchObject({ status: 415 });
    await expect(t.panggil('POST', `${U}/gerak/v1/a9/video`, sendiri, 'x.mp4')).rejects.toMatchObject({ status: 404 });
    // the temp upload is gone
    const sisa = await fsp.readdir(t.mt2.deps.tmpDir).catch(() => [] as string[]);
    expect(sisa.filter((n) => n.startsWith('msc-mt2-up-'))).toEqual([]);
  });

  it('items left antre/membuat after a restart become gagal', async () => {
    const { t } = await siap({ variasi: 1, adegan: 2 });
    const baru = (kunci: string, status: Mt2Potongan['status']): Mt2Potongan => ({ variasi_id: 'v1', adegan_id: kunci.slice(1), kunci, status, sumber: null, model: null, versi: 0, durasi: null, alasan: null, qc: null, keputusan: 'belum', diubah_at: 1 });
    await tulisJson(fileProyek(t.ws, PROYEK, 'potongan'), [baru('a1', 'membuat'), baru('a2', 'antre')]);
    await tandaiTerhentiProyek(t.ws, t.mt2.deps, PROYEK);
    const pot = await bacaPotongan(t.ws, PROYEK);
    expect(pot.map((p) => p.status)).toEqual(['gagal', 'gagal']);
    expect(pot[0]!.alasan).toContain('mulai ulang');
  });

  it('a restart during a redo keeps the old clip and does not tell the team to redo it (that costs money)', async () => {
    const { t } = await siap({ variasi: 1, adegan: 1 });
    const lama: Mt2Potongan = { variasi_id: 'v1', adegan_id: '1', kunci: 'a1', status: 'membuat', sumber: 'mesin', model: 'm', versi: 1, durasi: 5, alasan: null, qc: null, keputusan: 'ulang', diubah_at: 1 };
    await tulisJson(fileProyek(t.ws, PROYEK, 'potongan'), [lama]);
    await tandaiTerhentiProyek(t.ws, t.mt2.deps, PROYEK);
    const p = (await bacaPotongan(t.ws, PROYEK))[0]!;
    expect(p.status).toBe('siap');
    expect(p.alasan).toContain('potongan lama masih dipakai');
    expect(p.alasan).toContain('mulai ulang');
    expect(p.alasan).not.toContain('Buat ulang potongan ini');
  });

  it('engine failure → clip gagal with the Indonesian message, cost 0, no key in answers; budget stop calls nothing', async () => {
    let n = 0;
    const mesin = mesinPalsu({
      gerakkan: async () => {
        n++;
        throw new Mt2MesinError('Kuota habis di penyedia video. Isi saldo lalu coba lagi.', 'quota');
      },
    });
    const t = await siapkanMt2({ mesin });
    await semai(t, { variasi: 1, adegan: 1 });
    const r = await mulai(t);
    await t.diam();
    const tg = t.mt2.deps.antrean.daftar({ project_id: PROYEK, jenis: 'gerak' })[0]!;
    expect(tg.state).toBe('gagal');
    expect(tg.alasan).toContain('Kuota habis');
    expect(r.tugas).toHaveLength(1);
    const pot = (await bacaPotongan(t.ws, PROYEK))[0]!;
    expect(pot).toMatchObject({ status: 'gagal', alasan: 'Kuota habis di penyedia video. Isi saldo lalu coba lagi.', versi: 0 });
    const buku = JSON.parse((await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim());
    expect(buku).toMatchObject({ jenis: 'gerak', ok: false, biaya: 0 });
    // budget stop: cekSatu refuses → the engine is never asked again
    t.mt2.deps.biaya.cekSatu = async () => {
      throw new ApiError(402, 'BUDGET_EXCEEDED', 'Batas biaya harian terlewati');
    };
    await mulai(t);
    await t.diam();
    expect(n).toBe(1);
    expect((await bacaPotongan(t.ws, PROYEK))[0]).toMatchObject({ status: 'gagal', alasan: 'Batas biaya harian terlewati' });
  });

  it('an engine that returns something that is not a video marks the clip gagal (no file left)', async () => {
    const t = await siapkanMt2(); // default fake: tiny bogus MP4 bytes
    await semai(t, { variasi: 1, adegan: 1 });
    await mulai(t);
    await t.diam();
    const pot = (await bacaPotongan(t.ws, PROYEK))[0]!;
    expect(pot.status).toBe('gagal');
    expect(pot.alasan).toContain('bukan video');
    await expect(fsp.stat(klipPath(t.ws, PROYEK, 'v1', 'a1'))).rejects.toThrow();
  });
});
