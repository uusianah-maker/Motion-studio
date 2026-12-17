// Audit suara 17 Des, temuan 1 dan 4 (batas waktu juga temuan 5): tiga pemilik suara, mengembalikan
// salinan suara lama, dan batas waktu latihan / pembaca ekspresif yang dihitung dari kemajuan.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type EngineConfig, type EngineMode, type EngineStatus, readEngineStatus, runEngineJob, validateEngineJob } from '../src/storage/engine.js';
import { writeJsonAtomic } from '../src/storage/jsonStore.js';
import { clearSuaraOwnerRemovals, readSuaraOwner } from '../src/storage/suaraOwner.js';
import { createProject, projectRel } from '../src/storage/workspace.js';
import { fixtureWorkspace } from './fixtures.js';
import { tempDir } from './helpers.js';

const minta = (suara_profil: Record<string, unknown>, sources: unknown[] = []) => ({ project_id: 'g', mode: 'suara_profil', sources, suara_profil });
const contoh = [{ kunci: '$media:m_1', ref: { media_id: 'm_1', version_id: 'v_1' } }];

describe('suara siapa (temuan 1)', () => {
  it('profil diteruskan ke mesin dengan nama tetapnya; tanpa profil = Ayu seperti dulu', () => {
    expect(validateEngineJob(minta({ latih: false }, contoh)).suara_profil).toMatchObject({ profil: 'owner', nama: 'Suara owner' });
    expect(validateEngineJob(minta({ latih: false, profil: 'grace' }, contoh)).suara_profil).toMatchObject({ profil: 'grace', nama: 'Suara Grace' });
    expect(validateEngineJob(minta({ latih: true, profil: 'julia' }, contoh)).suara_profil).toMatchObject({ profil: 'julia', nama: 'Suara Julia' });
    for (const profil of ['niar', 'talent', '__proto__', 3]) expect(() => validateEngineJob(minta({ latih: false, profil }, contoh))).toThrow(/suara siapa/);
  });

  it('mengembalikan suara lama dijalankan sendiri', () => {
    expect(validateEngineJob(minta({ latih: false, profil: 'owner', pulihkan: 'm20261124020928' })).suara_profil).toMatchObject({ pulihkan: 'm20261124020928', tambah_contoh: [], latih: false });
    expect(() => validateEngineJob(minta({ latih: true, pulihkan: 'm1' }, contoh))).toThrow(/sendiri/);
    expect(() => validateEngineJob(minta({ latih: false, pulihkan: 'm1' }, contoh))).toThrow(/sendiri/);
    expect(() => validateEngineJob(minta({ latih: false, pulihkan: '../../x' }))).toThrow(/tidak dikenal/);
  });

  it('daftar rekaman tiap orang terpisah', async () => {
    const { ws } = await fixtureWorkspace();
    await fsp.mkdir(path.join(ws.root, '.motionstudio'), { recursive: true });
    await writeJsonAtomic(path.join(ws.root, '.motionstudio', 'suara-owner.json'), { contoh: contoh.map((c) => c.ref), dihapus: ['$media:m_9'] });
    expect((await readSuaraOwner(ws)).contoh).toHaveLength(1);
    expect((await readSuaraOwner(ws, 'grace')).contoh).toEqual([]);
    await clearSuaraOwnerRemovals(ws, ['$media:m_9'], 'grace');
    expect((await readSuaraOwner(ws, 'owner')).dihapus).toEqual(['$media:m_9']);
    await expect(readSuaraOwner(ws, '../x')).rejects.toThrow();
  });
});

describe('batas waktu latihan dan pembaca ekspresif mengikuti kemajuan (temuan 4 dan 5)', () => {
  async function jalankan(mode: EngineMode, job: Record<string, unknown>, opts: { lama: number; timeout: number; hening?: boolean }) {
    const { ws } = await fixtureWorkspace();
    await createProject(ws, { project_id: 'g', name: 'Suara' });
    const id = 'AYS-20261217-001';
    const jdir = path.join(ws.root, ...projectRel('g').split('/'), '06_ENGINE', id);
    await fsp.mkdir(path.join(jdir, 'out'), { recursive: true });
    const status: EngineStatus = { schema: 'engine-status/1', job_id: id, project_id: 'g', mode, state: 'menunggu', tahap: 'mulai', persen: 0, pesan: '', created_at: 1, started_at: null, finished_at: null, exit_code: null, alasan: null, lease_id: 'lease-tak-ada' };
    await writeJsonAtomic(path.join(jdir, 'status.json'), status);
    await writeJsonAtomic(path.join(jdir, 'job.json'), { schema: 'engine-job/1', job_id: id, mode, ...job });
    const dir = await tempDir();
    const script = path.join(dir, 'mesin.mjs');
    await fsp.writeFile(
      script,
      `import fs from 'node:fs'; import path from 'node:path';
const [, jdir] = process.argv.slice(2);
const tulis = (i) => process.stdout.write(JSON.stringify({ tahap: 'latih', persen: 75, pesan: 'epoch ' + i }) + '\\n');
const t0 = Date.now(); let i = 0;
if (${opts.hening === true}) { tulis(1); await new Promise((r) => setTimeout(r, ${opts.lama})); }
while (Date.now() - t0 < ${opts.lama}) { tulis(++i); await new Promise((r) => setTimeout(r, 150)); }
fs.mkdirSync(path.join(jdir, 'out'), { recursive: true });
fs.writeFileSync(path.join(jdir, 'out', '${mode}.json'), '{}');
`,
    );
    const cfg: EngineConfig = { root: dir, command: process.execPath, script, timeout_ms: opts.timeout };
    await runEngineJob(ws, cfg, 'g', id);
    return readEngineStatus(ws, 'g', id);
  }
  const lewat = { lama: 2000, timeout: 900 };

  it('latihan suara dan Chatterbox/ZONOS yang masih maju tidak dihentikan', async () => {
    expect((await jalankan('suara_profil', {}, lewat)).state).toBe('siap');
    expect((await jalankan('tts', { tts: { model: 'chatterbox' } }, lewat)).state).toBe('siap');
  }, 30_000);

  it('pembaca cepat tetap dibatasi seperti dulu', async () => {
    expect((await jalankan('tts', { tts: {} }, lewat)).state).toBe('gagal');
  }, 30_000);

  it('yang berhenti maju tetap dihentikan, dengan kalimat biasa', async () => {
    const s = await jalankan('suara_profil', {}, { lama: 4000, timeout: 700, hening: true });
    expect(s.state).toBe('gagal');
    expect(s.alasan).toMatch(/tidak ada kemajuan.*Latih suara/);
  }, 30_000);
});
