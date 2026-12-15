// Des 2026 (footage follows the VO): the owner's claim tags per shot, kept on the app side in
// `<ws>/.motionstudio/engine-batch/<batch>.json` (schema shot-kecuali/2, v1 still read) and sent to
// the engine as job.json `koreksi_shot`.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readEngineBatchView, validateEngineJob } from '../src/storage/engine.js';
import { KLAIM_IDS, isKlaimId, readShotExclusions, readShotTags, setShotExclusions, setShotTags, shotTagsForJob } from '../src/storage/engineLibrary.js';
import { isStorageError } from '../src/storage/errors.js';
import { createProject } from '../src/storage/workspace.js';
import { fixtureWorkspace } from './fixtures.js';

const code = async (fn: () => unknown) => {
  try {
    await fn();
    return 'OK';
  } catch (e) {
    return isStorageError(e) ? e.code : `RAW:${String(e)}`;
  }
};
const brief = { produk: '', varian: '', harga: '', placement: 'tiktok', catatan: '' };
const file = (root: string, b: string) => path.join(root, '.motionstudio', 'engine-batch', `${b}.json`);

describe('owner shot tags (shot-kecuali/2)', () => {
  it('shares the claim vocabulary with the engine', () => {
    expect([...KLAIM_IDS]).toEqual(['anti_kusut', 'adem', 'melar', 'jatuh_flowy', 'tebal_tidak_nerawang', 'high_waist', 'saku', 'warna', 'ukuran', 'styling', 'cta', 'harga']);
    for (const k of KLAIM_IDS) expect(k).toMatch(/^[a-z_]{1,40}$/);
    expect(isKlaimId('anti_kusut')).toBe(true);
    expect(isKlaimId('bahan')).toBe(false);
    expect(isKlaimId('Anti_kusut')).toBe(false);
  });

  it('reads a v1 file (exclusions only) and keeps exclusions when tags are written', async () => {
    const { ws } = await fixtureWorkspace();
    await fsp.mkdir(path.dirname(file(ws.root, 'b1')), { recursive: true });
    await fsp.writeFile(file(ws.root, 'b1'), JSON.stringify({ schema: 'shot-kecuali/1', batch: 'b1', shots: ['IN1#00'], updated_at: 1 }));
    expect(await readShotExclusions(ws, 'b1')).toEqual(['IN1#00']);
    expect(await readShotTags(ws, 'b1')).toEqual({});
    expect(await shotTagsForJob(ws, 'b1')).toBeNull();

    const tag = await setShotTags(ws, { batch: 'b1', set: { 'IN7#14': ['melar', 'anti_kusut', 'anti_kusut'], 'IN9#06': [] }, actor: 'user' });
    expect(tag['IN7#14']).toMatchObject({ klaim: ['anti_kusut', 'melar'], sumber: 'owner' });
    expect(tag['IN9#06']).toMatchObject({ klaim: [], sumber: 'owner' });
    expect(typeof tag['IN7#14']!.updated_at).toBe('number');
    const disk = JSON.parse(await fsp.readFile(file(ws.root, 'b1'), 'utf8'));
    expect(disk).toMatchObject({ schema: 'shot-kecuali/2', batch: 'b1', shots: ['IN1#00'] });
    expect(await readShotExclusions(ws, 'b1')).toEqual(['IN1#00']);

    // Exclusions written later keep the tags.
    await setShotExclusions(ws, { batch: 'b1', shots: ['IN2#01'], actor: 'user' });
    expect(Object.keys(await readShotTags(ws, 'b1')).sort()).toEqual(['IN7#14', 'IN9#06']);
    // What the engine gets: id → {klaim, sumber}; an empty list is kept (= shows nothing).
    expect(await shotTagsForJob(ws, 'b1')).toEqual({ 'IN7#14': { klaim: ['anti_kusut', 'melar'], sumber: 'owner' }, 'IN9#06': { klaim: [], sumber: 'owner' } });

    const log = await fsp.readFile(path.join(ws.root, '.motionstudio', 'audit.log.jsonl'), 'utf8');
    expect(log).toContain('engine.shot_tag');
  });

  it('bulk add / remove on many shots, null drops the owner tag, other batches untouched', async () => {
    const { ws } = await fixtureWorkspace();
    await setShotTags(ws, { batch: 'b1', set: { 'A#01': ['warna'] }, actor: 'user' });
    let t = await setShotTags(ws, { batch: 'b1', shots: ['A#01', 'A#02', 'A#02'], tambah: ['anti_kusut'], actor: 'user' });
    expect(t['A#01']!.klaim).toEqual(['anti_kusut', 'warna']);
    expect(t['A#02']!.klaim).toEqual(['anti_kusut']);
    t = await setShotTags(ws, { batch: 'b1', shots: ['A#01', 'A#03'], hapus: ['warna'], actor: 'user' });
    expect(t['A#01']!.klaim).toEqual(['anti_kusut']);
    expect(t['A#03']!.klaim).toEqual([]); // looked at by the owner: shows nothing
    t = await setShotTags(ws, { batch: 'b1', set: { 'A#03': null }, actor: 'user' });
    expect(Object.keys(t).sort()).toEqual(['A#01', 'A#02']);
    expect(await readShotTags(ws, 'b2')).toEqual({});
  });

  it('validates ids, claims, shapes and caps', async () => {
    const { ws } = await fixtureWorkspace();
    const bad = [
      { batch: '../b', set: { 'A#01': ['adem'] } },
      { batch: 'b1', set: { 'a b': ['adem'] } },
      { batch: 'b1', set: { 'A#01': ['bahan'] } }, // not in the shared list
      { batch: 'b1', set: { 'A#01': ['ADEM'] } },
      { batch: 'b1', set: { 'A#01': 'adem' } },
      { batch: 'b1', set: ['A#01'] },
      { batch: 'b1', shots: ['A#01'] }, // nothing to add or remove
      { batch: 'b1', shots: [], tambah: ['adem'] },
      { batch: 'b1', shots: ['../x'], tambah: ['adem'] },
      { batch: 'b1', shots: ['A#01'], tambah: ['x'.repeat(41)] },
      { batch: 'b1' },
      { batch: 'b1', shots: Array.from({ length: 5001 }, (_, i) => `A#${i}`), tambah: ['adem'] },
    ];
    for (const b of bad) expect(await code(() => setShotTags(ws, { ...b, actor: 'user' })), JSON.stringify(b).slice(0, 80)).toBe('EDIT_INVALID');
    expect(await readShotTags(ws, 'b1')).toEqual({}); // nothing half-written
    // At most 5000 tagged shots per batch.
    await setShotTags(ws, { batch: 'b1', shots: Array.from({ length: 5000 }, (_, i) => `A#${i}`), tambah: ['adem'], actor: 'user' });
    expect(await code(() => setShotTags(ws, { batch: 'b1', set: { 'B#1': ['adem'] }, actor: 'user' }))).toBe('EDIT_INVALID');
    expect(Object.keys(await readShotTags(ws, 'b1'))).toHaveLength(5000);
  });

  it('a broken tag entry on disk is dropped, never guessed; concurrent writers do not lose each other', async () => {
    const { ws } = await fixtureWorkspace();
    await fsp.mkdir(path.dirname(file(ws.root, 'b1')), { recursive: true });
    await fsp.writeFile(file(ws.root, 'b1'), JSON.stringify({ schema: 'shot-kecuali/2', shots: [], tag: { 'A#01': { klaim: ['adem', 'bahan'] }, 'A#02': { klaim: 'adem' }, '../x': { klaim: ['adem'] } } }));
    expect(await readShotTags(ws, 'b1')).toEqual({ 'A#01': { klaim: ['adem'], sumber: 'owner', updated_at: 0 } });
    await Promise.all([
      setShotTags(ws, { batch: 'b1', set: { 'C#1': ['saku'] }, actor: 'user' }),
      setShotExclusions(ws, { batch: 'b1', shots: ['C#9'], actor: 'user' }),
      setShotTags(ws, { batch: 'b1', set: { 'C#2': ['harga'] }, actor: 'user' }),
    ]);
    expect(Object.keys(await readShotTags(ws, 'b1')).sort()).toEqual(['A#01', 'C#1', 'C#2']);
    expect(await readShotExclusions(ws, 'b1')).toEqual(['C#9']);
  });

  it('the browser can never send koreksi_shot itself', () => {
    const koreksi = { 'IN1#00': { klaim: ['adem'], sumber: 'owner' } };
    expect(() => validateEngineJob({ project_id: 'f', mode: 'batch', sources: [], preset: 'p', brief, batch: { batch: 'b', jumlah: 2, koreksi_shot: koreksi } })).toThrow();
    expect(() => validateEngineJob({ project_id: 'f', mode: 'batch', sources: [], preset: 'p', brief, batch: { batch: 'b', jumlah: 2 }, koreksi_shot: koreksi })).toThrow();
    expect(() => validateEngineJob({ project_id: 'f', mode: 'beatspot', sources: [{ kunci: '$sumber:a', ref: { media_id: 'm_1', version_id: 'v_1' } }], beatspot: { koreksi_shot: koreksi } })).toThrow();
    expect(() => validateEngineJob({ project_id: 'f', mode: 'beatspot', sources: [{ kunci: '$sumber:a', ref: { media_id: 'm_1', version_id: 'v_1' } }], beatspot: {}, koreksi_shot: koreksi })).toThrow();
  });

  it('batch table: the engine claim report per sentence (klaim, cocok) reaches the browser, validated', async () => {
    const { ws } = await fixtureWorkspace();
    await createProject(ws, { project_id: 'b', name: 'Batch' });
    const jdir = path.join(ws.root, 'PROJECTS', 'b', '06_ENGINE', 'AYS-20261204-001');
    await fsp.mkdir(path.join(jdir, 'out'), { recursive: true });
    await fsp.writeFile(path.join(jdir, 'job.json'), JSON.stringify({ schema: 'engine-job/1', mode: 'batch', batch: 'b1' }));
    await fsp.writeFile(
      path.join(jdir, 'out', 'batch.json'),
      JSON.stringify({
        schema: 'batch-remix/1',
        media: { F1: 'C:/x/F1.mp4' },
        varian: [
          {
            id: 'varian-001',
            kalimat: [
              { teks: 'Anti kusut', dari: 0, sampai: 1, shot: ['IN7#14'], klaim: ['anti_kusut', 'BAD', 1], cocok: true },
              { teks: 'Melar', dari: 1, sampai: 2, shot: ['F1#00'], klaim: ['melar'], cocok: false },
              { teks: 'Halo', dari: 2, sampai: 3, shot: [], klaim: [], cocok: null },
              { teks: 'Lama', dari: 3, sampai: 4, shot: [], cocok: 'ya' },
            ],
          },
        ],
      }),
    );
    const view = await readEngineBatchView(ws, 'b', 'AYS-20261204-001');
    expect(view.media).toBeUndefined();
    const k = (view.varian as { kalimat: unknown[] }[])[0]!.kalimat;
    expect(k).toEqual([
      { teks: 'Anti kusut', dari: 0, sampai: 1, shot: ['IN7#14'], klaim: ['anti_kusut'], cocok: true },
      { teks: 'Melar', dari: 1, sampai: 2, shot: ['F1#00'], klaim: ['melar'], cocok: false },
      { teks: 'Halo', dari: 2, sampai: 3, shot: [], klaim: [], cocok: null },
      { teks: 'Lama', dari: 3, sampai: 4, shot: [] },
    ]);
  });
});
