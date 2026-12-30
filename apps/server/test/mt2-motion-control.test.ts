import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openAiStore } from '../src/ai/store.js';
import { openImageAiStore } from '../src/ai/imageAi.js';
import { Mt2MesinError } from '../src/mt2/kontrak.js';
import { alasanMc, createMt2Mesin, teksProsesMc } from '../src/mt2/mesin.js';
import { openMt2Slot, rapikanAlamatMc } from '../src/mt2/slot.js';
import { createTautanPublik } from '../src/mt2/tautan.js';
import { argsPotongContoh, tandaiTerhentiProyek } from '../src/mt2/gerak.js';
import { bacaPotongan, fileProyek, tulisJson } from '../src/mt2/simpan.js';
import type { Mt2Potongan, Mt2SlotDaftar, Mt2SlotView } from '../src/mt2/kontrak.js';
import { mesinPalsu, siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, ambil, semai } from './mt2/bantu-gerak.js';
import { MP4_UJI, fetchPalsu, jawabBytes, jawabJson } from './mt2/gambar-uji.js';

const KUNCI = 'sk_RAHASIAmotioncontrol-9999';
const U = `/api/mt2/proyek/${PROYEK}`;

async function siapkanMesin(fetchImpl: typeof fetch, isi = true) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-mc-'));
  const secret = '77'.repeat(32);
  const imageAi = await openImageAiStore(dir, secret);
  const aiStore = await openAiStore(dir, secret);
  const slots = await openMt2Slot({ stateDir: dir, secretKeyEnv: secret, imageAi, aiStore });
  if (isi) await slots.setKunci('motion_control', KUNCI);
  const tidur: number[] = [];
  const mesin = createMt2Mesin({ slots, imageAi, aiStore, fetchImpl, sleep: async (ms) => void tidur.push(ms) });
  return { slots, mesin, tidur };
}
const masukan = { gambarUrl: 'https://situs.contoh/api/mt2/publik/a.b/gambar.png', videoUrl: 'https://situs.contoh/api/mt2/publik/c.d/video.mp4', kunciUlang: 'mt2-abc' };

describe('Motion Control (alatkreator) — fetch palsu, tanpa biaya', () => {
  it('sends picture + video links with the retry key, waits, downloads the MP4; progress text in Indonesian', async () => {
    let cek = 0;
    const f = fetchPalsu((p) => {
      if (p.url.endsWith('/api/v1/mc/generate')) return jawabJson({ job_id: 'mcj_1', status: 'processing', cost: 1, balance: 49 }, 202);
      if (p.url.endsWith('/api/v1/mc/status/mcj_1')) {
        cek++;
        if (cek === 1) return jawabJson({ status: 'processing', phase: 'queued', queue_position: 3, eta_seconds: 2400 });
        if (cek === 2) return jawabJson({ status: 'processing', phase: 'processing', eta_seconds: 600 });
        return jawabJson({ status: 'completed', result_url: 'https://cdn.contoh/hasil.mp4' });
      }
      if (p.url === 'https://cdn.contoh/hasil.mp4') return jawabBytes(MP4_UJI, 'video/mp4');
      return jawabJson({ error: 'tidak dikenal' }, 404);
    });
    const { mesin, tidur } = await siapkanMesin(f.fetch);
    const status: string[] = [];
    let job = '';
    const r = await mesin.gerakPersis({ ...masukan, onStatus: (t) => status.push(t), onJob: (j) => (job = j) });
    expect(r.bytes.equals(MP4_UJI)).toBe(true);
    expect(r.model).toBe('motion-control');
    expect(job).toBe('mcj_1');
    const kirim = f.calls[0]!;
    expect(kirim).toMatchObject({ url: 'https://api.alatkreator.com/api/v1/mc/generate', method: 'POST' });
    expect(kirim.headers.authorization).toBe(`Bearer ${KUNCI}`);
    expect(kirim.headers['idempotency-key']).toBe('mt2-abc');
    expect(kirim.json).toEqual({ image_url: masukan.gambarUrl, video_url: masukan.videoUrl });
    expect(status).toEqual(['antre ke-3 di Motion Control · ± 40 menit lagi', 'sedang dibuat Motion Control · ± 10 menit lagi']);
    expect(tidur.every((ms) => ms === 10_000)).toBe(true);
    // the key never goes to the download host
    expect(f.calls.find((c) => c.url.startsWith('https://cdn.'))!.headers.authorization).toBeUndefined();
  });

  it('fast model: own address, full slots wait and resend the same key, progress text says gerak cepat', async () => {
    let kirim = 0;
    let cek = 0;
    const f = fetchPalsu((p) => {
      if (p.url.endsWith('/api/v1/video/generate')) return ++kirim <= 10 ? jawabJson({ error: 'at capacity' }, 503) : jawabJson({ job_id: 'i2v_1' }, 202);
      if (p.url.endsWith('/api/v1/video/status/i2v_1')) return ++cek === 1 ? jawabJson({ status: 'processing', eta_seconds: 120 }) : jawabJson({ status: 'completed', result_url: 'https://cdn.contoh/hasil.mp4' });
      if (p.url === 'https://cdn.contoh/hasil.mp4') return jawabBytes(MP4_UJI, 'video/mp4');
      return jawabJson({}, 404);
    });
    const { mesin } = await siapkanMesin(f.fetch);
    const status: string[] = [];
    const r = await mesin.gerakPersis({ ...masukan, cepat: true, onStatus: (t) => status.push(t) });
    expect(r.model).toBe('vidref-to-video');
    const k = f.calls.filter((c) => c.url.endsWith('/generate'));
    expect(k).toHaveLength(11);
    expect(new Set(k.map((c) => c.headers['idempotency-key']))).toEqual(new Set(['mt2-abc']));
    expect(k[0]!.json).toMatchObject({ model: 'vidref-to-video', image_url: masukan.gambarUrl, video_url: masukan.videoUrl, aspect_ratio: '9:16', resolution: 720 });
    expect(status.at(-1)).toBe('sedang dibuat gerak cepat · ± 2 menit lagi');
    // always full → stops with a clear message, never a job
    const penuh = await siapkanMesin(fetchPalsu(() => jawabJson({}, 503)).fetch);
    await expect(penuh.mesin.gerakPersis({ ...masukan, cepat: true })).rejects.toMatchObject({ message: expect.stringContaining('penuh') });
  });

  it('refusals become plain Indonesian; the key never shows', async () => {
    for (const [status, pesan, kind] of [
      [401, 'Kunci Motion Control ditolak', 'key'],
      [402, 'Kredit Motion Control habis', 'quota'],
      [429, 'Batas harian Motion Control', 'quota'],
    ] as const) {
      const f = fetchPalsu(() => jawabJson({ error: 'nope' }, status));
      const { mesin } = await siapkanMesin(f.fetch);
      const e = await mesin.gerakPersis(masukan).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(Mt2MesinError);
      expect((e as Mt2MesinError).message).toContain(pesan);
      expect((e as Mt2MesinError).kind).toBe(kind);
      expect(JSON.stringify(e)).not.toContain('RAHASIA');
    }
  });

  it('a failed job gives the reason in Indonesian; 409 waits and sends the same key again (no second charge)', async () => {
    let kirim = 0;
    const f = fetchPalsu((p) => {
      if (p.url.endsWith('/generate')) return ++kirim === 1 ? jawabJson({ error: 'still registering' }, 409) : jawabJson({ job_id: 'mcj_2', idempotent: true }, 200);
      return jawabJson({ status: 'failed', error: 'no subject detected in image' });
    });
    const { mesin } = await siapkanMesin(f.fetch);
    await expect(mesin.gerakPersis(masukan)).rejects.toMatchObject({ kind: 'ditolak', message: expect.stringContaining('Orang di gambar') });
    const kunci = f.calls.filter((c) => c.url.endsWith('/generate')).map((c) => c.headers['idempotency-key']);
    expect(kunci).toEqual(['mt2-abc', 'mt2-abc']);
  });

  it('result that is not an MP4 is refused; without a key the engine says so', async () => {
    const f = fetchPalsu((p) => {
      if (p.url.endsWith('/generate')) return jawabJson({ job_id: 'mcj_3' }, 202);
      if (p.url.includes('/status/')) return jawabJson({ status: 'completed', result_url: 'https://cdn.contoh/x' });
      return jawabBytes(Buffer.from('<html>bukan video</html>'), 'text/html');
    });
    const { mesin } = await siapkanMesin(f.fetch);
    await expect(mesin.gerakPersis(masukan)).rejects.toMatchObject({ message: expect.stringContaining('bukan video MP4') });
    const kosong = await siapkanMesin(fetchPalsu(() => jawabJson({})).fetch, false);
    await expect(kosong.mesin.gerakPersis(masukan)).rejects.toMatchObject({ kind: 'config' });
    expect((await kosong.mesin.status()).motion_control).toBe(false);
  });

  it('helper texts', () => {
    expect(teksProsesMc({ phase: 'queued' })).toBe('antre di Motion Control');
    expect(teksProsesMc({ status: 'completed' })).toBeNull();
    expect(alasanMc('content rejected by provider (nsfw)')).toContain('tidak pantas');
    expect(alasanMc('xyz')).toContain('kredit dikembalikan');
  });
});

describe('Motion Control — kunci di menu AI', () => {
  it('slot test only reads the balance; address accepts a pasted full door and keeps the https origin', async () => {
    const f = fetchPalsu((p) => (p.url.endsWith('/api/v1/balance') ? jawabJson({ balance: 49 }) : jawabJson({}, 404)));
    const t = await siapkanMt2({ fetchImpl: f.fetch });
    const v = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/motion_control/kunci', { api_key: KUNCI });
    expect(v.slot).toMatchObject({ status: 'tersambung', penyedia: 'alatkreator', alamat: 'https://api.alatkreator.com' });
    expect(v.slot.pesan).toContain('saldo 49 kredit');
    expect(f.calls.map((c) => c.url)).toEqual(['https://api.alatkreator.com/api/v1/balance']);
    const a = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/motion_control/atur', { alamat: 'https://api.adenlabs.id/api/v1/mc/generate' });
    expect(a.slot.alamat).toBe('https://api.adenlabs.id');
    await expect(t.panggil('POST', '/api/ai/mt2-slot/motion_control/atur', { alamat: 'http://jahat.contoh' })).rejects.toMatchObject({ status: 422 });
    // a paste glued onto old text keeps the real address; a foreign https host is refused (the key would go there)
    const g = await t.panggil<{ slot: Mt2SlotView }>('POST', '/api/ai/mt2-slot/motion_control/atur', { alamat: 'https://ahttps://api.alatkreator.com/api/v1/mc/generate' });
    expect(g.slot.alamat).toBe('https://api.alatkreator.com');
    await expect(t.panggil('POST', '/api/ai/mt2-slot/motion_control/atur', { alamat: 'https://jahat.contoh' })).rejects.toMatchObject({ status: 422 });
    expect(rapikanAlamatMc('https://ahttps')).toBeNull();
    await expect(t.panggil('POST', '/api/ai/mt2-slot/motion_control/atur', { penyedia: 'beliapi' })).rejects.toMatchObject({ status: 422 });
    const d = await t.panggil<Mt2SlotDaftar>('GET', '/api/ai/mt2-slot');
    expect(JSON.stringify(d)).not.toContain('RAHASIA');
  });
});

describe('Tautan publik sementara', () => {
  it('serves only signed, unexpired files inside the allowed folders', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-mt2-tp-'));
    const boleh = path.join(dir, 'ws');
    await fsp.mkdir(boleh, { recursive: true });
    const file = path.join(boleh, 'a.mp4');
    await fsp.writeFile(file, MP4_UJI);
    let kini = 1_000_000;
    const tp = await createTautanPublik({ stateDir: path.join(dir, 'state'), publicOrigin: 'https://situs.contoh', akar: [boleh], now: () => kini });
    expect(await tp.buat(path.join(dir, 'luar.mp4'), 'video/mp4')).toBeNull();
    expect(await tp.buat(file, 'text/html')).toBeNull();
    const url = (await tp.buat(file, 'video/mp4'))!;
    expect(url).toMatch(/^https:\/\/situs\.contoh\/api\/mt2\/publik\/[0-9a-f]{48}\/video\.mp4$/);
    expect(url).not.toContain(boleh.replace(/\\/g, '/'));
    expect(url).not.toContain('a.mp4');
    const route = tp.routes.find((r) => r.path.endsWith('/video.mp4'))!;
    expect(route.public).toBe(true);
    const token = url.split('/')[6]!;
    const jalan = async (tok: string) => {
      const sent = { status: 0, chunks: [] as Buffer[] };
      const { Writable, Readable } = await import('node:stream');
      const res = Object.assign(new Writable({ write: (c, _e, cb) => (sent.chunks.push(Buffer.from(c as Buffer)), cb()) }), {
        headersSent: false,
        writeHead(s: number) {
          sent.status = s;
          (this as { headersSent: boolean }).headersSent = true;
          return this;
        },
        setHeader() {},
      });
      await route.handle({ req: Object.assign(Readable.from([]), { headers: {} }), res, params: { kode: tok, nama: 'video.mp4' }, url: new URL(url) } as never);
      await new Promise((r) => setTimeout(r, 20));
      return { status: sent.status, bytes: Buffer.concat(sent.chunks) };
    };
    const ok = await jalan(token);
    expect(ok.status).toBe(200);
    expect(ok.bytes.equals(MP4_UJI)).toBe(true);
    // another code / a wrong-shaped code → 404
    await expect(jalan(`${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`)).rejects.toMatchObject({ status: 404 });
    await expect(jalan('pendek')).rejects.toMatchObject({ status: 404 });
    // the list survives a restart
    const lagi = await createTautanPublik({ stateDir: path.join(dir, 'state'), publicOrigin: 'https://situs.contoh', akar: [boleh], now: () => kini });
    expect(lagi.routes[0]).toBeDefined();
    // expired → 404
    kini += 7 * 60 * 60_000;
    await expect(jalan(token)).rejects.toMatchObject({ status: 404 });
    // every code is a valid route segment (300 links, all matched by the real router)
    const { matchPath } = await import('../src/app.js');
    for (let i = 0; i < 300; i++) {
      const u = new URL((await tp.buat(file, 'video/mp4'))!);
      expect(tp.routes.some((r) => matchPath(r.path, u.pathname))).toBe(true);
    }
    // no public https address → no link at all
    const lokal = await createTautanPublik({ stateDir: path.join(dir, 'state'), publicOrigin: 'http://127.0.0.1:4317', akar: [boleh] });
    expect(await lokal.buat(file, 'video/mp4')).toBeNull();
  });
});

describe('Langkah 6 memakai Motion Control', () => {
  it('cuts each scene from the reference (≤15 s), sends public links, own lane, logs the Motion Control cost', async () => {
    const dapat: { gambarUrl: string; videoUrl: string; kunciUlang: string }[] = [];
    const t = await siapkanMt2({
      publicOrigin: 'https://situs.contoh',
      mesin: mesinPalsu({
        gerakkan: async () => {
          throw new Error('Omni tidak boleh dipanggil');
        },
        gerakPersis: async (i) => {
          dapat.push({ gambarUrl: i.gambarUrl, videoUrl: i.videoUrl, kunciUlang: i.kunciUlang });
          i.onJob?.('mcj_x');
          i.onStatus?.('antre ke-1 di Motion Control');
          return { bytes: lad.mp4, model: 'motion-control' };
        },
      }),
    });
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    const p0 = await t.panggil<{ proyek: { inti: { revision: number } } }>('GET', U);
    await t.panggil('POST', `${U}/atur`, { expected_revision: p0.proyek.inti.revision, mesin_gerak: 'motion_control' });
    const { perkiraan } = await t.panggil<{ perkiraan: { token: string; biaya: number; mesin: string; rincian: string } }>('POST', `${U}/gerak/perkiraan`, {});
    expect(perkiraan).toMatchObject({ mesin: 'motion_control', biaya: 2000 });
    expect(perkiraan.rincian).toContain('Motion Control');
    const r = await t.panggil<{ tugas: { jalur: string }[] }>('POST', `${U}/gerak/buat`, { token: perkiraan.token });
    expect(r.tugas.every((x) => x.jalur === 'luar')).toBe(true);
    await t.diam();
    expect(dapat).toHaveLength(2);
    for (const d of dapat) {
      expect(d.gambarUrl).toMatch(/^https:\/\/situs\.contoh\/api\/mt2\/publik\/.+\/gambar\.(png|jpg|webp)$/);
      expect(d.videoUrl).toMatch(/^https:\/\/situs\.contoh\/api\/mt2\/publik\/.+\/video\.mp4$/);
      // the public link really serves the cut scene
      const isi = await ambil(t, d.videoUrl.replace('https://situs.contoh', ''));
      expect(isi.status).toBe(200);
      expect(isi.bytes.toString('latin1', 4, 8)).toBe('ftyp');
    }
    expect(new Set(dapat.map((d) => d.kunciUlang)).size).toBe(2);
    const pot = await bacaPotongan(t.ws, PROYEK);
    expect(pot.every((p) => p.status === 'siap' && p.model === 'motion-control' && !p.luar && !p.proses)).toBe(true);
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(buku.every((b) => b.mesin === 'motion_control' && b.biaya === 1000)).toBe(true);
  }, 60_000);

  it('fast engine: same price and lane; a normal estimate cannot start it; a scene over 10 s goes to Motion Control', async () => {
    const dapat: (boolean | undefined)[] = [];
    const t = await siapkanMt2({
      publicOrigin: 'https://situs.contoh',
      mesin: mesinPalsu({
        gerakPersis: async (i) => {
          dapat.push(i.cepat);
          return { bytes: lad.mp4, model: i.cepat ? 'vidref-to-video' : 'motion-control' };
        },
      }),
    });
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    // scene 2 becomes longer than the fast engine takes
    const semua = await fsp.readdir(t.ws.root, { recursive: true });
    const tj = path.join(t.ws.root, semua.find((x) => x.endsWith(path.join('out', 'transfer.json')))!);
    const isi = JSON.parse(await fsp.readFile(tj, 'utf8')) as { adegan: { sampai: number }[] };
    isi.adegan[1]!.sampai = 12;
    await fsp.writeFile(tj, JSON.stringify(isi));
    const atur = async (mesin_gerak: string) => {
      const p = await t.panggil<{ proyek: { inti: { revision: number } } }>('GET', U);
      await t.panggil('POST', `${U}/atur`, { expected_revision: p.proyek.inti.revision, mesin_gerak });
    };
    type P = { perkiraan: { token: string; biaya: number; mesin: string } };
    await atur('motion_control');
    const biasa = await t.panggil<P>('POST', `${U}/gerak/perkiraan`, {});
    await atur('mc_cepat');
    await expect(t.panggil('POST', `${U}/gerak/buat`, { token: biasa.perkiraan.token })).rejects.toMatchObject({ status: 428 });
    const { perkiraan } = await t.panggil<P>('POST', `${U}/gerak/perkiraan`, {});
    expect(perkiraan).toMatchObject({ mesin: 'mc_cepat', biaya: 2000 });
    const r = await t.panggil<{ tugas: { jalur: string }[] }>('POST', `${U}/gerak/buat`, { token: perkiraan.token });
    expect(r.tugas.every((x) => x.jalur === 'luar')).toBe(true);
    await t.diam();
    expect((await bacaPotongan(t.ws, PROYEK)).map((p) => [p.status, p.model])).toEqual([
      ['siap', 'vidref-to-video'],
      ['siap', 'motion-control'],
    ]);
    expect(dapat).toHaveLength(2);
  }, 60_000);

  it('an Omni estimate cannot start Motion Control (engine switched after approval)', async () => {
    const t = await siapkanMt2({ publicOrigin: 'https://situs.contoh', mesin: mesinPalsu() });
    await semai(t, { variasi: 1, adegan: 1 });
    const { perkiraan } = await t.panggil<{ perkiraan: { token: string; mesin: string } }>('POST', `${U}/gerak/perkiraan`, {});
    expect(perkiraan.mesin).toBe('omni');
    const p0 = await t.panggil<{ proyek: { inti: { revision: number } } }>('GET', U);
    await t.panggil('POST', `${U}/atur`, { expected_revision: p0.proyek.inti.revision, mesin_gerak: 'motion_control' });
    await expect(t.panggil('POST', `${U}/gerak/buat`, { token: perkiraan.token })).rejects.toMatchObject({ status: 428, code: 'NOT_APPROVED' });
    await t.diam();
    expect((t.mesin as ReturnType<typeof mesinPalsu>).panggilan).toEqual([]);
    await expect(t.panggil('POST', `${U}/atur`, { expected_revision: p0.proyek.inti.revision + 1, mesin_gerak: 'lain' })).rejects.toMatchObject({ status: 400 });
  }, 60_000);

  it('without a public https address the clip fails with a clear message (nothing paid)', async () => {
    const t = await siapkanMt2({ mesin: mesinPalsu() });
    await semai(t, { variasi: 1, adegan: 1 });
    const p0 = await t.panggil<{ proyek: { inti: { revision: number } } }>('GET', U);
    await t.panggil('POST', `${U}/atur`, { expected_revision: p0.proyek.inti.revision, mesin_gerak: 'motion_control' });
    const { perkiraan } = await t.panggil<{ perkiraan: { token: string } }>('POST', `${U}/gerak/perkiraan`, {});
    await t.panggil('POST', `${U}/gerak/buat`, { token: perkiraan.token });
    await t.diam();
    const [p] = await bacaPotongan(t.ws, PROYEK);
    expect(p).toMatchObject({ status: 'gagal' });
    expect(p!.alasan).toContain('alamat situs publik');
    expect((t.mesin as ReturnType<typeof mesinPalsu>).panggilan).not.toContain('gerak-persis');
  }, 60_000);

  it('after a restart a Motion Control wait resumes with the same key instead of failing', async () => {
    const kunciDipakai: string[] = [];
    const t = await siapkanMt2({
      publicOrigin: 'https://situs.contoh',
      mesin: mesinPalsu({
        gerakPersis: async (i) => {
          kunciDipakai.push(i.kunciUlang);
          return { bytes: lad.mp4, model: 'motion-control' };
        },
      }),
    });
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    const file = fileProyek(t.ws, PROYEK, 'potongan');
    const p: Mt2Potongan = { variasi_id: 'v1', adegan_id: lad.kunci[0]!.replace('a', ''), kunci: 'a1', status: 'membuat', sumber: null, model: null, versi: 0, durasi: null, alasan: null, qc: null, keputusan: 'belum', diubah_at: 1, luar: { kunci: 'mt2-lama', job_id: 'mcj_lama', mulai_at: Date.now(), gambar_url: 'https://situs.contoh/g', video_url: 'https://situs.contoh/v' } };
    const adegan = JSON.parse(await fsp.readFile(fileProyek(t.ws, PROYEK, 'adegan'), 'utf8')) as { adegan_id: string }[];
    p.adegan_id = adegan[0]!.adegan_id;
    await tulisJson(file, [p]);
    const lanjut: string[] = [];
    await tandaiTerhentiProyek(t.ws, t.mt2.deps, PROYEK, (_pid, x) => lanjut.push(x.luar!.kunci));
    expect(lanjut).toEqual(['mt2-lama']);
    expect((await bacaPotongan(t.ws, PROYEK))[0]!.status).toBe('membuat');
    // the real wiring (through the route module) resumes and finishes it
    await t.panggil('POST', `${U}/gerak/perkiraan`, {}).catch(() => undefined);
    await t.diam();
    expect(kunciDipakai).toEqual(['mt2-lama']);
    expect((await bacaPotongan(t.ws, PROYEK))[0]).toMatchObject({ status: 'siap', model: 'motion-control' });
  }, 60_000);

  it('cut arguments keep the sound, limit the size and start at the scene', () => {
    const a = argsPotongContoh({ masuk: 'in.mp4', dari: 1.25, detik: 3, keluar: 'out.mp4', crf: 26 });
    expect(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 2)).toEqual(['-ss', '1.250']);
    expect(a).toContain('aac');
    expect(a.join(' ')).toContain("scale='min(720,iw)'");
  });
});
