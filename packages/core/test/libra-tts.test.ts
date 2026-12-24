import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { engineEnv } from '../src/storage/engine.js';
import { isStorageError } from '../src/storage/errors.js';
import { TTS_GAYA_CHATTERBOX, TTS_GAYA_LIBRA, TTS_LIMITS, TTS_MODELS, validateTtsJob } from '../src/storage/tts.js';
import { GAYA_LIBRA, MAKS_KALIMAT_VIDEO, SUARA_LIBRA, TEMPO_LIBRA, WAKTU_PROSES, WAKTU_UBAH_SUARA, bagiCerita, namaSuaraLibra, perkiraanSuara } from '../src/storage/voText.js';

/** KONTRAK-ENGINE §37 (DRAF): Libra, a reader next to Andika and Chatterbox. */
const pesan = (o: Record<string, unknown>) => {
  try {
    validateTtsJob(o);
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? `${e.code}:${e.message}` : `RAW:${String(e)}`;
  }
};
const job = (tts: Record<string, unknown>) => ({ project_id: 'p', mode: 'tts', tts });

describe('§37 Libra: the locked lists', () => {
  it('12 styles with Indonesian labels, 8 voices, 2 paces, Libra is a model', () => {
    expect(TTS_GAYA_LIBRA).toEqual(['warm', 'cheerful', 'excited', 'sad', 'frightened', 'calm', 'serious', 'wry', 'tender', 'whispering', 'dramatic', 'documentary']);
    expect(GAYA_LIBRA.map((g) => g.label)).toEqual(['Hangat', 'Ceria', 'Semangat', 'Sedih', 'Takut', 'Tenang', 'Serius', 'Sinis (menyindir)', 'Lembut', 'Berbisik', 'Dramatis', 'Dokumenter']);
    expect(GAYA_LIBRA.every((g) => g.ket.length > 10)).toBe(true);
    expect(SUARA_LIBRA).toEqual(['nina', 'sofia', 'aliya', 'omar', 'jon', 'bob', 'maya', 'sam']);
    expect(namaSuaraLibra('nina')).toBe('Nina');
    expect(TEMPO_LIBRA.map((t) => t.id)).toEqual(['', 'pelan', 'cepat']);
    expect(TTS_MODELS).toContain('libra');
    // The Chatterbox ids and the Libra ids never collide.
    expect(TTS_GAYA_CHATTERBOX.filter((g) => (TTS_GAYA_LIBRA as readonly string[]).includes(g))).toEqual([]);
  });
});

describe('§37 Libra: the job', () => {
  it('Libra voice as it is: no suara = "bawaan", defaults warm + nina, no Chatterbox-only fields', () => {
    expect(validateTtsJob(job({ teks: 'Halo kak.', model: 'libra' })).tts).toEqual({ kalimat: ['Halo kak.'], suara: 'bawaan', kecepatan: 1, jeda_ms: 300, model: 'libra', gaya: 'warm', libra_suara: 'nina' });
    // "bawaan" and "" mean the same as absent
    for (const s of ['bawaan', '']) expect(validateTtsJob(job({ teks: 'a', model: 'libra', suara: s })).tts).toMatchObject({ suara: 'bawaan' });
  });
  it('every style, every voice and both paces pass; pace is left out when normal', () => {
    for (const g of TTS_GAYA_LIBRA) expect(validateTtsJob(job({ teks: 'a', model: 'libra', gaya: g })).tts).toMatchObject({ gaya: g });
    for (const v of SUARA_LIBRA) expect(validateTtsJob(job({ teks: 'a', model: 'libra', libra_suara: v })).tts).toMatchObject({ libra_suara: v });
    expect(validateTtsJob(job({ teks: 'a', model: 'libra', tempo: 'pelan' })).tts).toMatchObject({ tempo: 'pelan' });
    expect(validateTtsJob(job({ teks: 'a', model: 'libra', tempo: 'cepat' })).tts).toMatchObject({ tempo: 'cepat' });
    expect(validateTtsJob(job({ teks: 'a', model: 'libra' })).tts).not.toHaveProperty('tempo');
  });
  it('turned into a trained voice: suara = the profile, no "perkuat_warna"', () => {
    const t = validateTtsJob(job({ teks: 'a', model: 'libra', suara: 'grace:Suara Grace', gaya: 'sad', tempo: 'pelan', libra_suara: 'maya', seed: 5, bagian: true })).tts!;
    expect(t).toEqual({ kalimat: ['a'], suara: 'grace:Suara Grace', kecepatan: 1, jeda_ms: 300, model: 'libra', gaya: 'sad', tempo: 'pelan', libra_suara: 'maya', seed: 5, bagian: true });
    expect(validateTtsJob(job({ teks: 'a', model: 'libra', suara: 'owner:Suara owner' })).tts).toMatchObject({ suara: 'owner:Suara owner' });
  });
  it('styles are checked per reader', () => {
    // a Chatterbox style for Libra and a Libra style for Chatterbox are refused
    for (const bad of [job({ teks: 'a', model: 'libra', gaya: 'jualan' }), job({ teks: 'a', model: 'libra', gaya: 'natural' }), job({ teks: 'a', model: 'chatterbox', suara: 'grace:x', gaya: 'warm' })]) expect(pesan(bad), JSON.stringify(bad)).toMatch(/^EDIT_INVALID/);
    // Chatterbox keeps working with its own styles
    expect(validateTtsJob(job({ teks: 'a', model: 'chatterbox', suara: 'grace:x', gaya: 'heboh' })).tts).toMatchObject({ model: 'chatterbox', gaya: 'heboh', perkuat_warna: true });
  });
  it('refuses wrong pace / voice / computer voice / fields of another reader', () => {
    for (const bad of [
      job({ teks: 'a', model: 'libra', tempo: 'sedang' }),
      job({ teks: 'a', model: 'libra', tempo: 'normal' }),
      job({ teks: 'a', model: 'libra', libra_suara: 'budi' }),
      job({ teks: 'a', model: 'libra', suara: 'windows:Andika' }),
      job({ teks: 'a', model: 'libra', suara: '../x' }),
      job({ teks: 'a', model: 'chatterbox', suara: 'grace:x', tempo: 'pelan' }),
      job({ teks: 'a', suara: 'grace:x', libra_suara: 'nina' }),
      job({ teks: 'a', tempo: 'cepat' }),
      job({ teks: 'a', model: 'chatterbox', suara: 'bawaan' }),
      job({ teks: 'a', suara: 'bawaan' }),
      job({ teks: 'a', model: 'libra', kecepatan: 9 }),
    ]) expect(pesan(bad), JSON.stringify(bad)).toMatch(/^EDIT_INVALID/);
  });
  it('limits: 25 sentences per job like the other neural readers, 60 overall, the sentence length', () => {
    expect(TTS_LIMITS.kalimat_neural).toBe(25);
    expect(pesan(job({ kalimat: Array.from({ length: 25 }, () => 'a.'), model: 'libra' }))).toBe('OK');
    expect(pesan(job({ kalimat: Array.from({ length: 26 }, () => 'a.'), model: 'libra' }))).toMatch(/^EDIT_INVALID:.*maksimal 25 kalimat/);
    expect(pesan(job({ kalimat: ['x'.repeat(1001)], model: 'libra' }))).toMatch(/terlalu panjang/);
    expect(pesan(job({ teks: 'a', model: 'libra', seed: -1 }))).toMatch(/^EDIT_INVALID/);
  });
  it('Ubah suara (a recording) does not turn into Libra', () => {
    const ref = { media_id: 'm1', version_id: 'v1' };
    expect(pesan({ project_id: 'p', mode: 'tts', sources: [{ kunci: '$sumber', ref }], tts: { audio: '$sumber', model: 'libra' } })).toMatch(/^EDIT_INVALID/);
  });
});

describe('§37 Libra: long stories and time', () => {
  it('a long story is cut into parts of 25 sentences / 600 letters, same as the other neural readers', () => {
    const k = Array.from({ length: 70 }, (_, i) => `Kalimat ke ${i + 1} ya.`);
    const parts = bagiCerita(k, true);
    expect(parts.map((p) => p.length)).toEqual([25, 25, 20]);
    expect(parts.flat()).toEqual(k);
    expect(parts.every((p) => p.join('').length <= 600)).toBe(true);
    expect(MAKS_KALIMAT_VIDEO).toBe(60); // unchanged limit for use in videos
  });
  it('the time estimate has one place and Libra uses the engine-measured CPU figures', () => {
    expect(WAKTU_PROSES.libra).toEqual({ perBagian: 15, perDetik: 5, terukur: true });
    expect(WAKTU_PROSES.neural.terukur).toBe(true);
    const parts = [['Halo kak ini Aysilla.']];
    expect(perkiraanSuara(parts, 'libra').proses).toBeLessThan(perkiraanSuara(parts, 'neural').proses);
    // 6.2 s of speech measured at 24 s in total on the CPU: the estimate is cautious (never below the measurement, at most about 2x)
    const enamDetik = [['x'.repeat(87)]]; // 87 chars / 14 = 6.2 s
    const e = perkiraanSuara(enamDetik, 'libra').proses;
    expect(e).toBeGreaterThanOrEqual(24);
    expect(e).toBeLessThan(24 * 2.2);
    // voice swap adds time, and only for Libra
    const ubah = perkiraanSuara(parts, 'libra', 1, true).proses;
    expect(ubah).toBeCloseTo(perkiraanSuara(parts, 'libra').proses + WAKTU_UBAH_SUARA.perBagian + (21 / 14) * WAKTU_UBAH_SUARA.perDetik, 5);
    expect(ubah).toBeGreaterThan(70);
    expect(perkiraanSuara(parts, 'neural', 1, true).proses).toBe(perkiraanSuara(parts, 'neural').proses);
    // the old readers still give the old figures
    expect(perkiraanSuara(parts, 'neural').proses).toBeCloseTo(45 + (21 / 14) * 20, 5);
    expect(perkiraanSuara(parts, 'andika').proses).toBeCloseTo(5 + (21 / 14) * 0.1, 5);
  });
});

describe('§37 Libra: server settings reach the engine, fake engine follows the contract', () => {
  it('engineEnv passes the MOTION_LIBRA_* settings and still drops secrets', () => {
    const env = engineEnv({ MOTION_LIBRA_PERANGKAT: 'cpu', MOTION_LIBRA_ONNX_VENV: '/a', MOTION_LIBRA_VENV: '/b', MOTION_LIBRA_MODEL: '/c', MOTION_LIBRA_KODE: '/d', MOTION_LIBRA_GPU_MIN_MB: '2048', MOTION_SECRET_KEY: 'k', MOTION_LIBRA_RAHASIA: 'x' });
    expect(env).toMatchObject({ MOTION_LIBRA_PERANGKAT: 'cpu', MOTION_LIBRA_ONNX_VENV: '/a', MOTION_LIBRA_VENV: '/b', MOTION_LIBRA_MODEL: '/c', MOTION_LIBRA_KODE: '/d', MOTION_LIBRA_GPU_MIN_MB: '2048' });
    expect(env).not.toHaveProperty('MOTION_SECRET_KEY');
    expect(env).not.toHaveProperty('MOTION_LIBRA_RAHASIA');
  });
  const jalankan = (tts: Record<string, unknown>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libra-fake-'));
    fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ tts: { kalimat: ['Halo kak ini Aysilla.'], kecepatan: 1, jeda_ms: 300, model: 'libra', ...tts } }));
    const fake = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-engine.mjs');
    const r = spawnSync(process.execPath, [fake, 'tts', dir], { cwd: dir, encoding: 'utf8' });
    expect(r.status).toBe(0);
    return JSON.parse(fs.readFileSync(path.join(dir, 'out', 'tts.json'), 'utf8'));
  };
  it('built-in voice: suara libra:<nama>, no swap, device and work seconds written', () => {
    const t = jalankan({ suara: 'bawaan', libra_suara: 'omar', gaya: 'wry', tempo: 'pelan' });
    expect(t).toMatchObject({ model: 'libra', backend: 'libra', suara: 'libra:omar', tukar_suara: false, perangkat: 'cpu-onnx', gaya: 'wry', tempo: 'pelan', libra_suara: 'omar' });
    expect(typeof t.dtk_bikin).toBe('number');
    expect(t).not.toHaveProperty('ubah_suara');
  });
  it('character voice: suara <profil>:<nama>, swap flag true', () => {
    const t = jalankan({ suara: 'grace:Suara Grace', libra_suara: 'nina', gaya: 'warm' });
    expect(t).toMatchObject({ backend: 'grace', suara: 'grace:Suara Grace', tukar_suara: true });
  });
});
