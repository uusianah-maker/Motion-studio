import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MT2_LOKASI_PRESET, type Mt2Perkiraan, type Mt2PustakaLokasi, Mt2MesinError, type Mt2Tugas } from '../src/mt2/kontrak.js';
import { dirBrand } from '../src/mt2/simpan.js';
import { siapkanMt2, mesinPalsu } from './mt2/bantu.js';
import { polosPng } from './mt2/gambar-uji.js';

const B = '/api/mt2/brand/b1/lokasi';
type Panggilan = { mesin: string; prompt: string; acuan: number; ukuran: string };

function mesinLokasi(catatan: Panggilan[], ubah: Parameters<typeof mesinPalsu>[0] = {}) {
  return mesinPalsu({
    buatGambar: async (i) => {
      catatan.push({ mesin: i.mesin, prompt: i.prompt, acuan: i.acuan.length, ukuran: i.ukuran });
      return { bytes: polosPng(40 + catatan.length, 80, 120), mime: 'image/png', model: 'gpt-image-1' };
    },
    ...ubah,
  });
}
type T = Awaited<ReturnType<typeof siapkanMt2>>;
const setuju = async (t: T, pilihan: Record<string, unknown>) => {
  const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${B}/perkiraan`, pilihan);
  const r = await t.panggil<{ pustaka: Mt2PustakaLokasi; tugas: Mt2Tugas[] }>('POST', `${B}/buat`, { ...pilihan, token: perkiraan.token });
  return { perkiraan, ...r };
};
const pustaka = async (t: T) => (await t.panggil<{ pustaka: Mt2PustakaLokasi }>('GET', B)).pustaka;
const keputusan = async (t: T) => (await fsp.readFile(path.join(dirBrand(t.ws, 'b1'), 'keputusan.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { apa: string; sasaran: string });

describe('MT2 pustaka lokasi', () => {
  it('starts empty and lists the 10 presets (dalam / luar) of the PRD', async () => {
    const t = await siapkanMt2();
    const r = await t.panggil<{ pustaka: Mt2PustakaLokasi; preset: typeof MT2_LOKASI_PRESET }>('GET', B);
    expect(r.pustaka).toMatchObject({ schema: 'mt2-lokasi/1', brand_id: 'b1', revision: 0, lokasi: [] });
    expect(r.preset).toHaveLength(10);
    expect(r.preset.filter((p) => p.jenis === 'dalam')).toHaveLength(5);
    expect(r.preset.filter((p) => p.jenis === 'luar')).toHaveLength(5);
  });

  it('presets: estimate = count × price, server refuses without / with a reused or changed token, then makes them (free of references)', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinLokasi(catatan) });
    const pilihan = { preset_ids: ['kafe', 'kamar_hotel', 'pantai'] };
    const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${B}/perkiraan`, pilihan);
    expect(perkiraan).toMatchObject({ jenis: 'lokasi', jumlah: 3, biaya: 2100, mesin: 'gpt_image' });
    expect(perkiraan.rincian).toMatch(/3 lokasi bawaan/);
    expect(catatan).toHaveLength(0);

    await expect(t.panggil('POST', `${B}/buat`, pilihan)).rejects.toMatchObject({ status: 428, code: 'NOT_APPROVED' });
    await expect(t.panggil('POST', `${B}/buat`, { preset_ids: ['kafe', 'kamar_hotel'], token: perkiraan.token })).rejects.toMatchObject({ status: 428 }); // changed
    expect(catatan).toHaveLength(0);
    const r = await t.panggil<{ pustaka: Mt2PustakaLokasi; tugas: Mt2Tugas[] }>('POST', `${B}/buat`, { ...pilihan, token: perkiraan.token });
    expect(r.tugas).toHaveLength(3);
    expect(r.tugas.every((x) => x.jenis === 'lokasi' && x.jalur === 'ai' && x.sasaran.startsWith('lokasi/'))).toBe(true);
    expect(r.pustaka.lokasi.every((l) => l.gambar.status === 'antre')).toBe(true);
    await t.diam();

    const p = await pustaka(t);
    expect(p.lokasi.map((l) => l.nama).sort()).toEqual(['Kafe', 'Kamar hotel', 'Pantai']);
    expect(p.lokasi.find((l) => l.nama === 'Pantai')).toMatchObject({ asal: 'preset', preset_id: 'pantai', jenis: 'luar', favorit: false, gambar: { status: 'siap', sumber: 'mesin', mesin: 'gpt_image', model: 'gpt-image-1', versi: 1 } });
    expect(catatan).toHaveLength(3);
    expect(catatan.every((c) => c.acuan === 0 && c.ukuran === '1024x1536')).toBe(true);
    expect(catatan.map((c) => c.prompt).sort()).toEqual(MT2_LOKASI_PRESET.filter((x) => ['kafe', 'kamar_hotel', 'pantai'].includes(x.preset_id)).map((x) => x.prompt).sort());
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { jenis: string; biaya: number });
    expect(buku).toEqual([{ at: expect.any(Number), jenis: 'lokasi', project_id: null, brand_id: 'b1', mesin: 'gpt_image', model: 'gpt-image-1', ok: true, biaya: 700 }, expect.anything(), expect.anything()]);

    // a picture can be fetched; the same presets cannot be ordered twice
    const g = await t.panggil<{ bytes: Buffer }>('GET', `${B}/${p.lokasi[0]!.lokasi_id}/gambar`);
    expect(g.bytes.subarray(1, 4).toString()).toBe('PNG');
    await expect(t.panggil('POST', `${B}/perkiraan`, pilihan)).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/sudah ada/) });
    await expect(t.panggil('POST', `${B}/perkiraan`, { preset_ids: ['bulan'] })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', `${B}/perkiraan`, {})).rejects.toMatchObject({ status: 422 });
  });

  it('from the team\'s words: name + jenis + text become an engine prompt (kept on the entry)', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinLokasi(catatan) });
    const h = await setuju(t, { teks: [{ nama: 'Teras rumah', jenis: 'luar', teks: 'teras rumah sederhana dengan banyak tanaman hijau' }] });
    await t.diam();
    expect(h.perkiraan.jumlah).toBe(1);
    const l = (await pustaka(t)).lokasi[0]!;
    expect(l).toMatchObject({ nama: 'Teras rumah', jenis: 'luar', asal: 'teks', preset_id: null, gambar: { status: 'siap' } });
    expect(catatan[0]!.prompt).toBe(l.prompt);
    expect(l.prompt).toContain('teras rumah sederhana dengan banyak tanaman hijau');
    expect(l.prompt).toMatch(/outdoor/);
    expect(l.prompt).toMatch(/no people/);
    for (const salah of [[{ nama: 'X', jenis: 'luar', teks: 'ab' }], [{ nama: '', jenis: 'luar', teks: 'teras rumah' }], [{ nama: 'X', jenis: 'bulan', teks: 'teras rumah' }], 'teras']) await expect(t.panggil('POST', `${B}/perkiraan`, { teks: salah })).rejects.toMatchObject({ status: 422 });
  });

  it('upload own photo: free (no estimate, no engine call), saved as asal upload', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinLokasi(catatan) });
    const r = await t.panggil<{ pustaka: Mt2PustakaLokasi }>('POST', `${B}/unggah?nama=Studio%20Sendiri&jenis=dalam`, polosPng(200, 200, 200, 120, 200), 'foto.png');
    expect(r.pustaka.revision).toBe(1);
    expect(r.pustaka.lokasi[0]).toMatchObject({ nama: 'Studio Sendiri', jenis: 'dalam', asal: 'upload', preset_id: null, favorit: false, gambar: { status: 'siap', sumber: 'manual', versi: 1 } });
    expect(catatan).toHaveLength(0);
    // name falls back to the file name; bad kind / not a picture are refused
    const r2 = await t.panggil<{ pustaka: Mt2PustakaLokasi }>('POST', `${B}/unggah?jenis=luar`, polosPng(10, 200, 10), 'Halaman Belakang.jpg');
    expect(r2.pustaka.lokasi[1]).toMatchObject({ nama: 'Halaman Belakang', jenis: 'luar' });
    await expect(t.panggil('POST', `${B}/unggah?jenis=bulan`, polosPng(1, 1, 1))).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', `${B}/unggah?nama=Ok`, Buffer.from('bukan gambar'))).rejects.toMatchObject({ status: 415 });
    const g = await t.panggil<{ bytes: Buffer }>('GET', `${B}/${r.pustaka.lokasi[0]!.lokasi_id}/gambar`);
    expect(g.bytes.equals(polosPng(200, 200, 200, 120, 200))).toBe(true);
    // an own photo cannot be "made again" by the engine
    await expect(t.panggil('POST', `${B}/perkiraan`, { ulang_ids: [r.pustaka.lokasi[0]!.lokasi_id] })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/foto sendiri/) });
  });

  it('rename / favourite / kind with expected_revision (409 when stale), delete removes the picture', async () => {
    const t = await siapkanMt2();
    const a = (await t.panggil<{ pustaka: Mt2PustakaLokasi }>('POST', `${B}/unggah?nama=Satu&jenis=dalam`, polosPng(1, 2, 3))).pustaka;
    const b = (await t.panggil<{ pustaka: Mt2PustakaLokasi }>('POST', `${B}/unggah?nama=Dua&jenis=dalam`, polosPng(4, 5, 6))).pustaka;
    expect(b.revision).toBe(2);
    const id = a.lokasi[0]!.lokasi_id;
    const f = await t.panggil<{ pustaka: Mt2PustakaLokasi }>('POST', `${B}/${id}/atur`, { expected_revision: 2, favorit: true, nama: 'Satu ⭐', jenis: 'luar' });
    expect(f.pustaka.revision).toBe(3);
    expect(f.pustaka.lokasi.find((l) => l.lokasi_id === id)).toMatchObject({ nama: 'Satu ⭐', favorit: true, jenis: 'luar' });
    // the other tab still holds revision 2
    await expect(t.panggil('POST', `${B}/${id}/atur`, { expected_revision: 2, favorit: false })).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    await expect(t.panggil('POST', `${B}/${id}/hapus`, { expected_revision: 2 })).rejects.toMatchObject({ status: 409 });
    await expect(t.panggil('POST', `${B}/${id}/atur`, { favorit: false })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', `${B}/${id}/atur`, { expected_revision: 3, favorit: 'ya' })).rejects.toMatchObject({ status: 422 });
    await expect(t.panggil('POST', `${B}/l-tidak-ada/atur`, { expected_revision: 3, favorit: true })).rejects.toMatchObject({ status: 404 });
    // the library (not just the name) is guarded: a delete with the latest revision works, a second one is 404
    const h = await t.panggil<{ pustaka: Mt2PustakaLokasi }>('POST', `${B}/${id}/hapus`, { expected_revision: 3 });
    expect(h.pustaka.lokasi.map((l) => l.nama)).toEqual(['Dua']);
    await expect(t.panggil('GET', `${B}/${id}/gambar`)).rejects.toMatchObject({ status: 404 });
    await expect(t.panggil('POST', `${B}/${id}/hapus`, { expected_revision: 4 })).rejects.toMatchObject({ status: 404 });
  });

  it('redo a made location (new version) and replace any picture by hand (logged, no cost)', async () => {
    const catatan: Panggilan[] = [];
    const t = await siapkanMt2({ mesin: mesinLokasi(catatan) });
    await setuju(t, { preset_ids: ['rooftop'] });
    await t.diam();
    const id = (await pustaka(t)).lokasi[0]!.lokasi_id;
    const ulang = await setuju(t, { ulang_ids: [id] });
    expect(ulang.perkiraan).toMatchObject({ jumlah: 1, biaya: 700 });
    expect(ulang.perkiraan.rincian).toMatch(/dibuat ulang/);
    await t.diam();
    expect((await pustaka(t)).lokasi[0]!.gambar).toMatchObject({ status: 'siap', versi: 2, sumber: 'mesin' });
    expect(catatan).toHaveLength(2);

    const baru = polosPng(7, 7, 7, 90, 150);
    const r = await t.panggil<{ pustaka: Mt2PustakaLokasi }>('POST', `${B}/${id}/gambar`, baru);
    expect(r.pustaka.lokasi[0]!.gambar).toMatchObject({ status: 'siap', sumber: 'manual', mesin: null, model: null, versi: 3 });
    expect(catatan).toHaveLength(2);
    expect((await t.panggil<{ bytes: Buffer }>('GET', `${B}/${id}/gambar`)).bytes.equals(baru)).toBe(true);
    expect(await keputusan(t)).toEqual([expect.objectContaining({ apa: 'lokasi.ganti', sasaran: `lokasi/${id}` })]);
    await expect(t.panggil('POST', `${B}/${id}/gambar`, Buffer.from('bukan gambar'))).rejects.toMatchObject({ status: 415 });
  });

  it('cancel: running + queued stop, none stays "antre/membuat", nothing is billed for the stopped ones', async () => {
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
    await setuju(t, { preset_ids: ['kafe', 'balkon', 'taman', 'rooftop'] });
    for (let i = 0; i < 100 && mulai < 2; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 30));
    expect(mulai).toBe(2);
    const id0 = (await pustaka(t)).lokasi[0]!.lokasi_id;
    await expect(t.panggil('POST', `${B}/${id0}/gambar`, polosPng(1, 1, 1))).rejects.toMatchObject({ status: 409 }); // being made now
    const r = await t.panggil<{ pustaka: Mt2PustakaLokasi; dibatalkan: number }>('POST', `${B}/batal`, {});
    expect(r.dibatalkan).toBe(4);
    await t.diam();
    const p = await pustaka(t);
    // Batalkan bukan kegagalan: entri yang baru dibuat hilang lagi dari pustaka, tanpa pesan gagal.
    expect(p.lokasi).toHaveLength(0);
    expect(mulai).toBe(2);
    expect((await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8').catch(() => '')).trim()).toBe('');
    // the same places can be chosen again straight away (nothing is left behind or counted against the library)
    const lagi = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${B}/perkiraan`, { preset_ids: ['kafe'] });
    expect(lagi.perkiraan.jumlah).toBe(1);
  });

  it('cancel of a redo keeps the old picture and writes no failure text; cancel of a retry on an empty entry leaves it empty', async () => {
    let mulai = 0;
    let panggilan = 0;
    const t = await siapkanMt2({
      mesin: mesinPalsu({
        buatGambar: (i) => {
          panggilan++;
          if (panggilan === 1) return Promise.resolve({ bytes: polosPng(1, 2, 3), mime: 'image/png', model: 'gpt-image-1' });
          return new Promise((_res, rej) => {
            mulai++;
            i.signal?.addEventListener('abort', () => rej(new Mt2MesinError('Dibatalkan', 'batal')));
          });
        },
      }),
    });
    await setuju(t, { preset_ids: ['kafe'] });
    await t.diam();
    const id = (await pustaka(t)).lokasi[0]!.lokasi_id;
    expect((await pustaka(t)).lokasi[0]!.gambar).toMatchObject({ status: 'siap', versi: 1 });
    await setuju(t, { ulang_ids: [id] });
    for (let i = 0; i < 100 && mulai < 1; i++) await new Promise((r) => setTimeout(r, 20));
    await t.panggil('POST', `${B}/batal`, {});
    await t.diam();
    const l = (await pustaka(t)).lokasi[0]!;
    expect(l.gambar).toMatchObject({ status: 'siap', versi: 1, alasan: null });
    expect(l.baru).toBeUndefined();
  });

  it('daily cap refuses the approval (402); an engine failure marks the entry "gagal" with the reason', async () => {
    const t = await siapkanMt2({ mesin: mesinPalsu({ buatGambar: async () => { throw new Mt2MesinError('Saldo apimart habis', 'quota'); } }) });
    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: 1000 });
    const { perkiraan } = await t.panggil<{ perkiraan: Mt2Perkiraan }>('POST', `${B}/perkiraan`, { preset_ids: ['kafe', 'taman'] });
    expect(perkiraan.dalam_batas).toBe(false);
    await expect(t.panggil('POST', `${B}/buat`, { preset_ids: ['kafe', 'taman'], token: perkiraan.token })).rejects.toMatchObject({ status: 402, code: 'BUDGET_EXCEEDED' });
    expect((await pustaka(t)).lokasi).toEqual([]);

    await t.panggil('POST', '/api/ai/mt2-slot/batas', { batas_harian: null });
    await setuju(t, { preset_ids: ['kafe'] });
    await t.diam();
    expect((await pustaka(t)).lokasi[0]!.gambar).toMatchObject({ status: 'gagal', alasan: 'Saldo apimart habis', versi: 0 });
    const buku = (await fsp.readFile(path.join(t.stateDir, 'mt2-pakai.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { ok: boolean; biaya: number });
    expect(buku).toEqual([expect.objectContaining({ ok: false, biaya: 0 })]);
  });

  it('libraries are per brand', async () => {
    const t = await siapkanMt2();
    await t.panggil('POST', `${B}/unggah?nama=Satu`, polosPng(1, 2, 3));
    expect((await t.panggil<{ pustaka: Mt2PustakaLokasi }>('GET', '/api/mt2/brand/b2/lokasi')).pustaka.lokasi).toEqual([]);
    expect((await pustaka(t)).lokasi).toHaveLength(1);
  });
});
