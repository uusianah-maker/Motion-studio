import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isStorageError } from '../src/storage/errors.js';
import { validateTtsJob } from '../src/storage/tts.js';
import { MAKS_HURUF_KALIMAT, MAKS_KALIMAT_VIDEO, bagiCerita, namaKarakter, perkiraanSuara, pesanGagal, splitKalimat } from '../src/storage/voText.js';

/** §36 (audit suara 17 Des): abbreviations do not split, long sentences and long stories are cut. */
describe('§36 suara', () => {
  it('abbreviations and list numbers do not end a sentence', () => {
    expect(splitKalimat('Harganya Rp. 99.000 aja. Cek no. 5 ya.')).toEqual(['Harganya Rp. 99.000 aja.', 'Cek no. 5 ya.']);
    expect(splitKalimat('Ada hitam, navy, dll. dan cream. Toko di Jl. Mawar.')).toEqual(['Ada hitam, navy, dll. dan cream.', 'Toko di Jl. Mawar.']);
    expect(splitKalimat('1. Buka keranjang.\n2. Pilih ukuran.')).toEqual(['1. Buka keranjang.', '2. Pilih ukuran.']);
    // A real end after those words still splits.
    expect(splitKalimat('Halo kak. Ada biru, merah, dll. Cek ya.')).toEqual(['Halo kak.', 'Ada biru, merah, dll.', 'Cek ya.']);
  });
  it('a very long sentence is cut at commas, nothing lost', () => {
    const s = 'bahannya adem sekali, jahitannya rapi, '.repeat(20).trim();
    const p = splitKalimat(s);
    expect(p.length).toBeGreaterThan(1);
    expect(p.every((x) => x.length <= MAKS_HURUF_KALIMAT)).toBe(true);
    expect(p.join(' ')).toBe(s);
  });
  it('a 20,000 character story becomes parts that fit one job each', () => {
    const k = splitKalimat('Celana ini adem banget dipakai seharian kak. '.repeat(450).slice(0, 20000));
    for (const [neural, maksK, maksH] of [[true, 25, 600], [false, 60, 3000]] as const) {
      const parts = bagiCerita(k, neural);
      expect(parts.flat()).toEqual(k);
      expect(parts.length).toBeLessThanOrEqual(100);
      expect(parts.every((p) => p.length <= maksK && p.join('').length <= maksH)).toBe(true);
    }
    expect(bagiCerita(['Halo.'], true)).toEqual([['Halo.']]);
    expect(perkiraanSuara(bagiCerita(k, true), 'neural').proses).toBeGreaterThan(perkiraanSuara(bagiCerita(k, false), 'andika').proses);
  });
  it('job: only write down a recording, random number, part of a story', () => {
    const ref = { media_id: 'm1', version_id: 'v1' };
    const sources = [{ kunci: '$sumber', ref }];
    expect(validateTtsJob({ project_id: 'p', mode: 'tts', sources, tts: { audio: '$sumber', hanya_tulis: true } }).tts).toMatchObject({ audio: '$sumber', hanya_tulis: true });
    expect(validateTtsJob({ project_id: 'p', mode: 'tts', tts: { teks: 'a', seed: 7, bagian: true } }).tts).toMatchObject({ seed: 7, bagian: true });
    for (const bad of [{ teks: 'a', seed: -1 }, { teks: 'a', seed: 1.5 }, { teks: 'a', bagian: 'ya' }, { teks: 'a', hanya_tulis: true }]) {
      let pesan = '';
      try {
        validateTtsJob({ project_id: 'p', mode: 'tts', tts: bad });
      } catch (e) {
        pesan = isStorageError(e) ? e.code : String(e);
      }
      expect(pesan, JSON.stringify(bad)).toBe('EDIT_INVALID');
    }
  });
});

describe('§36 layar suara (temuan auditor)', () => {
  it('the video limit on the voice screen is the one Video iklan / Batch Remix really check', () => {
    const src = readFileSync(new URL('../src/storage/engine.ts', import.meta.url), 'utf8');
    const batas = /index!\.kalimat\.length > (\w+)\)/.exec(src)?.[1];
    expect(batas === 'MAKS_KALIMAT_VIDEO' ? MAKS_KALIMAT_VIDEO : Number(batas)).toBe(MAKS_KALIMAT_VIDEO);
  });
  it('the profile "owner" is called Ayu', () => {
    expect(namaKarakter({ nama: 'Suara owner', backend: 'owner' })).toBe('Ayu');
    expect(namaKarakter({ nama: 'Suara Grace', backend: 'grace' })).toBe('Grace');
    expect(namaKarakter({ nama: 'Microsoft Andika', backend: 'windows' })).toBe('Suara komputer (Andika)');
  });
  it('a technical failure reason becomes a plain sentence, a plain one stays', () => {
    for (const t of ['Mesin gagal (kode 1)', 'Traceback (most recent call last):\n  File "tts.py"', 'RuntimeError: CUDA out of memory', 'at C:\\x\\y', '', null]) expect(pesanGagal(t)).toMatch(/^mesin suara berhenti/);
    expect(pesanGagal('Profil suara belum siap: latih dulu.')).toBe('Profil suara belum siap: latih dulu.');
  });
});
