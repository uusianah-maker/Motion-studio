import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/errors.js';
import { ARAH_BADAN, type Mt2Karakter, type Mt2Perkiraan, Mt2MesinError, SUDUT_MUKA } from '../src/mt2/kontrak.js';
import { dirBrand } from '../src/mt2/simpan.js';
import { bandingkanSidik, dekodePng, kemiripanWajah, sidikWajah } from '../src/mt2/lokal/wajah.js';
import type { Mt2Tugas } from '../src/mt2/kontrak.js';
import { siapkanMt2, mesinPalsu } from './mt2/bantu.js';
import { polosPng, wajahPng } from './mt2/gambar-uji.js';

const B = '/api/mt2/brand/b1/karakter';
type Panggilan = { mesin: string; prompt: string; acuan: number; ukuran: string };

/** Fake engine that answers from the prompt: front view = same picture as the original photo, others differ. */
function mesinWajah(catatan: Panggilan[], ubah: Parameters<typeof mesinPalsu>[0] = {}) {
  return mesinPalsu({
    buatGambar: async (i) => {
      catatan.push({ mesin: i.mesin, prompt: i.prompt, acuan: i.acuan.length, ukuran: i.ukuran });
      const depan = /facing the camera straight on/.test(i.prompt);
      const samping = /side profile/.test(i.prompt);
      return { bytes: wajahPng(depan ? 0 : samping ? 3 : 1), mime: 'image/png', model: i.mesin === 'gpt_image' ? 'gpt-image-1' : 'nano-banana-2.1' };
    },
    ...ubah,
  });
}

async function buatKarakter(t: Awaited<ReturnType<typeof siapkanMt2>>, ekstra: Record<string, unknown> = {}) {
  const r = await t.panggil<{ karakter: Mt2Karakter }>('POST', B, { nama: 'Ayu', persetujuan_talent: true, ...ekstra });
  return r.karakter;
}
const unggahFoto = (t: Awaited<ReturnType<typeof siapkanMt2>>, id: string) => t.panggil<{ karakter: Mt2Karakter }>('POST', `${B}/${id}/foto`, wajahPng(0));
const setuju = async (t: Awaited<ReturnType<typeof siapkanMt2>>, id: string, pilihan: Record<string, unknown>) => {
  const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${B}/${id}/perkiraan`, pilihan);
  const r = await t.panggil<{ karakter: Mt2Karakter; tugas: Mt2Tugas[] }>('POST', `${B}/${id}/buat`, { ...pilihan, token: perkiraan.token });
  return { perkiraan, ...r };
};
const ambil = async (t: Awaited<ReturnType<typeof siapkanMt2>>, id: string) => (await t.panggil<{ karakter: Mt2Karakter }>('GET', `${B}/${id}`)).karakter;
const keputusan = async (t: Awaited<ReturnType<typeof siapkanMt2>>) => (await fsp.readFile(path.join(dirBrand(t.ws, 'b1'), 'keputusan.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { apa: string; sasaran: string; dari: Record<string, unknown>; jadi: Record<string, unknown> | null });

describe('MT2 kemiripan wajah lokal', () => {
  it('decodes PNG; identical pictures score 100, a different one lower, garbage gives null', async () => {
    const a = wajahPng(0);
    expect(dekodePng(a)).toMatchObject({ w: 96, h: 120 });
    expect(await kemiripanWajah(a, wajahPng(0))).toBe(100);
    const lain = (await kemiripanWajah(a, wajahPng(3)))!;
    const beda = (await kemiripanWajah(a, polosPng(10, 40, 200, 96, 120)))!;
    expect(lain).toBeLessThan(100);
    expect(lain).toBeGreaterThan(beda);
    expect(beda).toBeLessThan(45);
    expect(await kemiripanWajah(a, Buffer.from('bukan gambar sama sekali, hanya teks'))).toBeNull();
    const s = (await sidikWajah(a))!;
    expect(bandingkanSidik(s, s)).toBe(100);
  });
});

describe('MT2 karakter', () => {
  it('refuses to make a character without talent consent (and bad input)', async () => {
    const t = await siapkanMt2();
    for (const body of [{ nama: 'Ayu' }, { nama: 'Ayu', persetujuan_talent: false }, { nama: 'Ayu', persetujuan_talent: 'ya' }]) {
      await expect(t.panggil('POST', B, body)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/setuju/) });
    }
    await expect(t.panggil('POST', B, { nama: '  ', persetujuan_talent: true })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', B, { nama: 'Ayu', persetujuan_talent: true, atribut: { tinggi_cm: 230 } })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', B, { nama: 'Ayu', persetujuan_talent: true, atribut: { rambut: 'botak' } })).rejects.toMatchObject({ status: 422 });
    expect((await t.panggil<{ karakter: unknown[] }>('GET', B)).karakter).toEqual([]);
  });

  it('creates a draft with 8 empty face angles + 8 empty body directions, atribut merged over defaults', async () => {
    const t = await siapkanMt2();
    const k = await buatKarakter(t, { atribut: { tinggi_cm: 165, rambut: 'hijab', catatan: 'kulit sawo matang' } });
    expect(k).toMatchObject({ nama: 'Ayu', persetujuan_talent: true, status: 'draf', revision: 1, dipakai: 0, kemiripan_rata: null, atribut: { bentuk: 'sedang', tinggi_cm: 165, rambut: 'hijab', catatan: 'kulit sawo matang' } });
    expect(Object.keys(k.muka)).toEqual([...SUDUT_MUKA]);
    expect(Object.keys(k.badan)).toEqual([...ARAH_BADAN]);
    expect(Object.values(k.muka).every((m) => m.status === 'kosong' && m.kemiripan === null)).toBe(true);
    expect(k.foto_asli.status).toBe('kosong');
    // nothing can be estimated before the photo is there
    await expect(t.panggil('POST', `${B}/${k.karakter_id}/perkiraan`, { bagian: 'muka' })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/foto/) });
  });

  it('face photo upload → estimate (8 angles, price from the slot) → approve → 8 angles with likeness 0–100', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinWajah(catatan) });
    const k0 = await buatKarakter(t);
    const foto = await unggahFoto(t, k0.karakter_id);
    expect(foto.karakter.foto_asli).toMatchObject({ status: 'siap', sumber: 'manual', versi: 1 });
    expect(foto.karakter.revision).toBe(2);

    const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${B}/${k0.karakter_id}/perkiraan`, { bagian: 'muka' });
    expect(perkiraan).toMatchObject({ jenis: 'muka', jumlah: 8, biaya: 5600, mesin: 'gpt_image', satuan: 'gambar' });
    expect(perkiraan.rincian).toMatch(/8 sudut muka/);
    expect(catatan).toHaveLength(0); // an estimate costs nothing

    // server refuses without the approval
    await expect(t.panggil('POST', `${B}/${k0.karakter_id}/buat`, { bagian: 'muka' })).rejects.toMatchObject({ status: 428, code: 'NOT_APPROVED' });
    await expect(t.panggil('POST', `${B}/${k0.karakter_id}/buat`, { bagian: 'muka', token: 'ngawur' })).rejects.toMatchObject({ status: 428 });
    await expect(t.panggil('POST', `${B}/${k0.karakter_id}/buat`, { bagian: 'muka', sudut: ['depan'], token: perkiraan.token })).rejects.toMatchObject({ status: 428 }); // other selection
    expect(catatan).toHaveLength(0);

    const r = await t.panggil<{ karakter: Mt2Karakter; tugas: Mt2Tugas[] }>('POST', `${B}/${k0.karakter_id}/buat`, { bagian: 'muka', token: perkiraan.token });
    expect(r.tugas).toHaveLength(8);
    expect(r.tugas.every((x) => x.jenis === 'muka' && x.jalur === 'ai' && x.brand_id === 'b1' && x.sasaran.startsWith(`karakter/${k0.karakter_id}/muka/`))).toBe(true);
    expect(Object.values(r.karakter.muka).every((m) => m.status === 'antre')).toBe(true);
    await t.diam();

    const k = await ambil(t, k0.karakter_id);
    expect(k.status).toBe('muka_siap');
    expect(catatan).toHaveLength(8);
    expect(catatan.every((c) => c.mesin === 'gpt_image' && c.ukuran === '1024x1024')).toBe(true);
    // the original photo goes first; angles other than the front also get the finished front view
    expect(catatan.find((c) => /straight on/.test(c.prompt))!.acuan).toBe(1);
    expect(catatan.filter((c) => !/straight on/.test(c.prompt)).every((c) => c.acuan >= 1)).toBe(true);
    for (const s of SUDUT_MUKA) {
      const m = k.muka[s];
      expect(m).toMatchObject({ status: 'siap', sumber: 'mesin', mesin: 'gpt_image', model: 'gpt-image-1', versi: 1 });
      expect(m.kemiripan).toBeGreaterThanOrEqual(0);
      expect(m.kemiripan).toBeLessThanOrEqual(100);
    }
    expect(k.muka.depan.kemiripan).toBe(100);
    expect(k.muka.samping_kiri.kemiripan!).toBeLessThan(k.muka.depan.kemiripan!); // a side view reads lower, shown as is
    expect(k.kemiripan_rata).toBeGreaterThan(0);
    // one ledger line per picture
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { jenis: string; ok: boolean; biaya: number; brand_id: string });
    expect(buku).toHaveLength(8);
    expect(buku.every((x) => x.jenis === 'muka' && x.ok && x.biaya === 700 && x.brand_id === 'b1')).toBe(true);
    // the token cannot be used a second time (everything is made, so there is nothing left to approve either)
    await expect(t.panggil('POST', `${B}/${k0.karakter_id}/buat`, { bagian: 'muka', token: perkiraan.token })).rejects.toBeInstanceOf(ApiError);
    // nothing left to make
    await expect(t.panggil('POST', `${B}/${k0.karakter_id}/perkiraan`, { bagian: 'muka' })).rejects.toMatchObject({ status: 422 });
    // a picture can be fetched
    const g = await t.panggil<{ status: number; bytes: Buffer }>('GET', `${B}/${k0.karakter_id}/gambar/muka/depan`);
    expect(g.bytes.equals(wajahPng(0))).toBe(true);
    const asli = await t.panggil<{ bytes: Buffer }>('GET', `${B}/${k0.karakter_id}/gambar/asli/asli`);
    expect(asli.bytes.equals(wajahPng(0))).toBe(true);
    await expect(t.panggil('GET', `${B}/${k0.karakter_id}/gambar/muka/tidak_ada`)).rejects.toMatchObject({ status: 404 });
  });

  it('redo ONE angle: estimate with sudut:[x] = 1 picture, only that angle changes, correction is logged', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinWajah(catatan) });
    const { karakter_id: id } = await buatKarakter(t);
    await unggahFoto(t, id);
    await setuju(t, id, { bagian: 'muka' });
    await t.diam();
    const sebelum = await ambil(t, id);
    expect(catatan).toHaveLength(8);

    const hasil = await setuju(t, id, { bagian: 'muka', sudut: ['samping_kiri'] });
    expect(hasil.perkiraan).toMatchObject({ jumlah: 1, biaya: 700 });
    expect(hasil.tugas).toHaveLength(1);
    // while it runs the old picture is not lost: the item shows as being made, then a new version
    await t.diam();
    const k = await ambil(t, id);
    expect(catatan).toHaveLength(9);
    expect(k.muka.samping_kiri.versi).toBe(2);
    for (const s of SUDUT_MUKA) if (s !== 'samping_kiri') expect(k.muka[s]).toEqual(sebelum.muka[s]);
    const log = await keputusan(t);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ apa: 'karakter.muka.ulang', sasaran: `karakter/${id}/muka/samping_kiri`, dari: { versi: 1, sumber: 'mesin' } });
    // unknown / duplicate angle values are refused
    await expect(t.panggil('POST', `${B}/${id}/perkiraan`, { bagian: 'muka', sudut: ['miring'] })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', `${B}/${id}/perkiraan`, { bagian: 'muka', sudut: [] })).rejects.toMatchObject({ status: 422 });
  });

  it('manual replace of any angle: no AI call, no cost, sumber manual, likeness recomputed, decision logged', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinWajah(catatan) });
    const { karakter_id: id } = await buatKarakter(t);
    await unggahFoto(t, id);
    await setuju(t, id, { bagian: 'muka' });
    await t.diam();
    const dongakLama = (await ambil(t, id)).muka.dongak;
    const r = await t.panggil<{ karakter: Mt2Karakter }>('POST', `${B}/${id}/gambar/muka/dongak`, wajahPng(0));
    expect(r.karakter.muka.dongak).toMatchObject({ status: 'siap', sumber: 'manual', mesin: null, model: null, versi: dongakLama.versi + 1, kemiripan: 100 });
    expect(catatan).toHaveLength(8); // no new engine call
    const log = await keputusan(t);
    expect(log).toEqual([expect.objectContaining({ apa: 'karakter.muka.ganti', sasaran: `karakter/${id}/muka/dongak`, dari: expect.objectContaining({ sumber: 'mesin', kemiripan: dongakLama.kemiripan }), jadi: { sumber: 'manual', kemiripan: 100 } })]);
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n');
    expect(buku).toHaveLength(8);
    // not a picture → refused
    await expect(t.panggil('POST', `${B}/${id}/gambar/muka/dongak`, Buffer.from('bukan gambar'))).rejects.toMatchObject({ status: 415 });
    await expect(t.panggil('POST', `${B}/${id}/gambar/muka/dongak_kanan`, wajahPng(0))).rejects.toMatchObject({ status: 404 });
    // a new original photo recomputes every angle's likeness against it
    await t.panggil('POST', `${B}/${id}/foto`, wajahPng(3));
    const baru = await ambil(t, id);
    expect(baru.muka.depan.kemiripan).toBeLessThan(100);
    expect(baru.muka.samping_kiri.kemiripan).toBe(100); // that angle's picture is wajahPng(3)
  });

  it('body only after the 8 faces; then 8 directions from face + atribut → status terkunci', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinWajah(catatan) });
    const { karakter_id: id } = await buatKarakter(t, { atribut: { bentuk: 'langsing', tinggi_cm: 170, rambut: 'sebahu' } });
    await unggahFoto(t, id);
    await expect(t.panggil('POST', `${B}/${id}/perkiraan`, { bagian: 'badan' })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/8 sudut muka/) });
    await setuju(t, id, { bagian: 'muka', sudut: ['depan', 'senyum'] }); // only some faces
    await t.diam();
    await expect(t.panggil('POST', `${B}/${id}/perkiraan`, { bagian: 'badan' })).rejects.toMatchObject({ status: 422 });
    await setuju(t, id, { bagian: 'muka' }); // the remaining 6
    await t.diam();
    expect((await ambil(t, id)).status).toBe('muka_siap');
    catatan.length = 0;

    const hasil = await setuju(t, id, { bagian: 'badan' });
    expect(hasil.perkiraan).toMatchObject({ jenis: 'badan', jumlah: 8, biaya: 5600 });
    expect(hasil.tugas.every((x) => x.jenis === 'badan')).toBe(true);
    await t.diam();
    const k = await ambil(t, id);
    expect(k.status).toBe('terkunci');
    for (const a of ARAH_BADAN) expect(k.badan[a]).toMatchObject({ status: 'siap', sumber: 'mesin', versi: 1 });
    expect(catatan).toHaveLength(8);
    expect(catatan.every((c) => c.ukuran === '1024x1536' && c.acuan >= 2)).toBe(true);
    expect(catatan.every((c) => /langsing|slim/.test(c.prompt) || /slim build/.test(c.prompt))).toBe(true);
    expect(catatan.every((c) => /height about 170 cm/.test(c.prompt) && /shoulder-length/.test(c.prompt))).toBe(true);
    // replacing one body picture by hand keeps it locked (still 8 ready) and is logged
    await t.panggil('POST', `${B}/${id}/gambar/badan/belakang`, polosPng(90, 90, 90, 80, 120));
    expect((await ambil(t, id)).badan.belakang).toMatchObject({ sumber: 'manual', versi: 2 });
    expect((await keputusan(t)).some((x) => x.apa === 'karakter.badan.ganti')).toBe(true);
  });

  it('falls back to Nano Banana when GPT Image is not ready; refuses when no engine is ready', async () => {
    const catatan: Panggilan[] = [];
    const nano = mesinWajah(catatan, { status: async () => ({ gpt_image: false, nano_9router: false, nano_banana: true, omni: false, motion_control: false, penilai: false, biaya_hari_ini: { terpakai: 0, batas: null, mata_uang: 'IDR' } }) });
    const t = await siapkanMt2({ mesin: nano });
    const { karakter_id: id } = await buatKarakter(t);
    await unggahFoto(t, id);
    const h = await setuju(t, id, { bagian: 'muka', sudut: ['depan'] });
    expect(h.perkiraan).toMatchObject({ mesin: 'nano_banana', biaya: 300 });
    await t.diam();
    expect(catatan[0]!.mesin).toBe('nano_banana');
    expect((await ambil(t, id)).muka.depan).toMatchObject({ mesin: 'nano_banana', model: 'nano-banana-2.1' });

    const mati = await siapkanMt2({ mesin: mesinPalsu({ status: async () => ({ gpt_image: false, nano_9router: false, nano_banana: false, omni: false, motion_control: false, penilai: false, biaya_hari_ini: { terpakai: 0, batas: null, mata_uang: 'IDR' } }) }) });
    const k = await buatKarakter(mati);
    await unggahFoto(mati, k.karakter_id);
    await expect(mati.panggil('POST', `${B}/${k.karakter_id}/perkiraan`, { bagian: 'muka' })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/kunci/i) });
  });

  it('daily cap: approval is refused (402) and nothing is called', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinWajah(catatan) });
    const { karakter_id: id } = await buatKarakter(t);
    await unggahFoto(t, id);
    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: 2000 });
    const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${B}/${id}/perkiraan`, { bagian: 'muka' });
    expect(perkiraan.dalam_batas).toBe(false);
    await expect(t.panggil('POST', `${B}/${id}/buat`, { bagian: 'muka', token: perkiraan.token })).rejects.toMatchObject({ status: 402, code: 'BUDGET_EXCEEDED' });
    expect(catatan).toHaveLength(0);
    expect((await ambil(t, id)).muka.depan.status).toBe('kosong');
  });

  it('engine failure: item "gagal" with the Indonesian reason, ledger line with cost 0, other pictures still made', async () => {
    let n = 0;
    const t = await siapkanMt2({
      mesin: mesinPalsu({
        buatGambar: async () => {
          n++;
          if (n === 2) throw new Mt2MesinError('Kunci GPT Image ditolak penyedia (HTTP 401)', 'key');
          return { bytes: wajahPng(1), mime: 'image/png', model: 'gpt-image-1' };
        },
      }),
    });
    const { karakter_id: id } = await buatKarakter(t);
    await unggahFoto(t, id);
    await setuju(t, id, { bagian: 'muka', sudut: ['depan', 'senyum', 'dongak'] });
    await t.diam();
    const k = await ambil(t, id);
    const siap = SUDUT_MUKA.filter((s) => k.muka[s].status === 'siap');
    const gagal = SUDUT_MUKA.filter((s) => k.muka[s].status === 'gagal');
    expect(siap).toHaveLength(2);
    expect(gagal).toHaveLength(1);
    expect(k.muka[gagal[0]!]).toMatchObject({ alasan: 'Kunci GPT Image ditolak penyedia (HTTP 401)', versi: 0 });
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { ok: boolean; biaya: number });
    expect(buku.filter((x) => x.ok)).toHaveLength(2);
    expect(buku.filter((x) => !x.ok).every((x) => x.biaya === 0)).toBe(true);
    // the failed angle is offered again by default; the ready ones are not
    const again = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${B}/${id}/perkiraan`, { bagian: 'muka' });
    expect(again.perkiraan.jumlah).toBe(8 - 2);
  });

  it('cancel: running + queued pictures stop, nothing stays "membuat/antre", finished ones are kept', async () => {
    let mulai = 0;
    const t = await siapkanMt2({
      mesin: mesinPalsu({
        buatGambar: (i) =>
          new Promise((_res, rej) => {
            mulai++;
            i.signal?.addEventListener('abort', () => rej(new Mt2MesinError('Dibatalkan', 'batal')));
          }),
      }),
    });
    const { karakter_id: id } = await buatKarakter(t);
    await unggahFoto(t, id);
    await setuju(t, id, { bagian: 'muka' });
    for (let i = 0; i < 100 && mulai < 2; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 30));
    expect(mulai).toBe(2); // max 2 AI calls at once
    // while pictures are being made, the same angle cannot be redone and a manual replace is refused
    await expect(t.panggil('POST', `${B}/${id}/perkiraan`, { bagian: 'muka', sudut: ['depan'] })).rejects.toMatchObject({ status: 409 });
    await expect(t.panggil('POST', `${B}/${id}/gambar/muka/depan`, wajahPng(0))).rejects.toMatchObject({ status: 409 });
    const b = await t.panggil<{ karakter: Mt2Karakter; dibatalkan: number }>('POST', `${B}/${id}/batal`, {});
    expect(b.dibatalkan).toBe(8);
    await t.diam();
    const k = await ambil(t, id);
    // Batalkan oleh tim bukan kegagalan: kembali kosong, tanpa pesan gagal
    expect(Object.values(k.muka).every((m) => m.status === 'kosong' && m.alasan === null)).toBe(true);
    expect(mulai).toBe(2);
    expect((await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8').catch(() => '')).trim()).toBe(''); // nothing billed
  });

  it('Batalkan saat buat ulang: gambar lama dan versinya tetap, tanpa pesan gagal', async () => {
    let tahan = false;
    let mulai = 0;
    const t = await siapkanMt2({
      mesin: mesinWajah([], {
        buatGambar: (i) => {
          if (!tahan) return Promise.resolve({ bytes: wajahPng(0), mime: 'image/png', model: 'gpt-image-1' });
          mulai++;
          return new Promise((_res, rej) => i.signal?.addEventListener('abort', () => rej(new Mt2MesinError('Dibatalkan', 'batal'))));
        },
      }),
    });
    const { karakter_id: id } = await buatKarakter(t);
    await unggahFoto(t, id);
    await setuju(t, id, { bagian: 'muka', sudut: ['depan'] });
    await t.diam();
    const sebelum = (await ambil(t, id)).muka.depan;
    expect(sebelum.status).toBe('siap');
    tahan = true;
    await setuju(t, id, { bagian: 'muka', sudut: ['depan'] });
    for (let i = 0; i < 100 && mulai < 1; i++) await new Promise((r) => setTimeout(r, 20));
    await t.panggil('POST', `${B}/${id}/batal`, {});
    await t.diam();
    const sesudah = (await ambil(t, id)).muka.depan;
    expect(sesudah).toMatchObject({ status: 'siap', versi: sebelum.versi, alasan: null });
  });

  it('after a server restart an item left "membuat" is not stuck: back to ready (old picture) or failed', async () => {
    const t = await siapkanMt2({ mesin: mesinWajah([]) });
    const { karakter_id: id } = await buatKarakter(t);
    await unggahFoto(t, id);
    await setuju(t, id, { bagian: 'muka', sudut: ['depan'] });
    await t.diam();
    // simulate a crash: edit the file so two items look "being made" while no task exists
    const file = path.join(dirBrand(t.ws, 'b1'), 'karakter', id, 'karakter.json');
    const k = JSON.parse(await fsp.readFile(file, 'utf8')) as Mt2Karakter;
    k.muka.depan.status = 'membuat';
    k.muka.senyum.status = 'antre';
    await fsp.writeFile(file, JSON.stringify(k));
    const baca = await ambil(t, id);
    expect(baca.muka.depan).toMatchObject({ status: 'siap', alasan: expect.stringMatching(/terhenti/) });
    expect(baca.muka.senyum).toMatchObject({ status: 'gagal', alasan: expect.stringMatching(/terhenti/) });
    expect(baca.status).toBe('draf');
  });

  it('list per brand, rename with revision (409 on a stale one), withdraw consent blocks making, delete', async () => {
    const t = await siapkanMt2();
    const a = await buatKarakter(t);
    await t.panggil('POST', '/api/mt2/brand/b2/karakter', { nama: 'Brand lain', persetujuan_talent: true });
    const daftar = (await t.panggil<{ karakter: Mt2Karakter[] }>('GET', B)).karakter;
    expect(daftar.map((k) => k.karakter_id)).toEqual([a.karakter_id]);
    expect((await t.panggil<{ karakter: Mt2Karakter[] }>('GET', '/api/mt2/brand/b2/karakter')).karakter).toHaveLength(1);

    const r = await t.panggil<{ karakter: Mt2Karakter }>('POST', `${B}/${a.karakter_id}/atur`, { expected_revision: 1, nama: 'Ayu Baru', atribut: { tinggi_cm: 158 } });
    expect(r.karakter).toMatchObject({ nama: 'Ayu Baru', revision: 2, atribut: { tinggi_cm: 158, bentuk: 'sedang' } });
    await expect(t.panggil('POST', `${B}/${a.karakter_id}/atur`, { expected_revision: 1, nama: 'Telat' })).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    await expect(t.panggil('POST', `${B}/${a.karakter_id}/atur`, { nama: 'Tanpa revisi' })).rejects.toMatchObject({ status: 422 });

    await unggahFoto(t, a.karakter_id);
    const k2 = await ambil(t, a.karakter_id);
    await t.panggil('POST', `${B}/${a.karakter_id}/atur`, { expected_revision: k2.revision, persetujuan_talent: false });
    await expect(t.panggil('POST', `${B}/${a.karakter_id}/perkiraan`, { bagian: 'muka' })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/setuju/) });
    await expect(unggahFoto(t, a.karakter_id)).rejects.toMatchObject({ status: 422 });

    const k3 = await ambil(t, a.karakter_id);
    await expect(t.panggil('POST', `${B}/${a.karakter_id}/hapus`, { expected_revision: k3.revision - 1 })).rejects.toMatchObject({ status: 409 });
    expect(await t.panggil('POST', `${B}/${a.karakter_id}/hapus`, { expected_revision: k3.revision })).toEqual({ ok: true });
    await expect(t.panggil('GET', `${B}/${a.karakter_id}`)).rejects.toMatchObject({ status: 404 });
    expect((await t.panggil<{ karakter: unknown[] }>('GET', B)).karakter).toEqual([]);
    await expect(t.panggil('GET', `${B}/..%2Fx`)).rejects.toBeTruthy();
  });
});
