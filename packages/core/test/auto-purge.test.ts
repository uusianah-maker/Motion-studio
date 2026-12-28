import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readAudit } from '../src/storage/audit.js';
import { TRASH_HARI, runAutoPurge } from '../src/storage/autoPurge.js';
import { DAY_MS } from '../src/storage/clock.js';
import { restoreProject, trashProject } from '../src/storage/projectAdmin.js';
import { loadRegistry, setProtection } from '../src/storage/registry.js';
import { GcScheduler, type Timers } from '../src/storage/scheduler.js';
import { runAutoTrash } from '../src/storage/trash.js';
import { createProject, listProjectIds } from '../src/storage/workspace.js';
import { fixtureWorkspace, oldVersion } from './fixtures.js';

const exists = (p: string) => fsp.access(p).then(() => true, () => false);
const timers: Timers = { setInterval: () => 1, clearInterval: () => undefined };

/** One media version in Trash and one deleted project, both put there now. */
async function setup() {
  const fx = await fixtureWorkspace();
  const media = await oldVersion(fx.ws, fx.src, 'pemakai');
  fx.clock.advance(30 * DAY_MS);
  const moved = (await runAutoTrash(fx.ws, { actor: 'scheduler' })).moved;
  if (moved.length !== 1) throw new Error('fixture');
  const p = await createProject(fx.ws, { project_id: 'lama', name: 'Lama' });
  await trashProject(fx.ws, { project_id: 'lama', expected_revision: p.revision, actor: 'user' });
  return { ...fx, id: media.version_id, file: path.join(fx.ws.root, moved[0]!.to) };
}

describe('Trash emptied automatically after TRASH_HARI days', () => {
  it('keeps everything before the 7th day, deletes it on the 7th', async () => {
    const fx = await setup();
    expect(TRASH_HARI).toBe(7);
    fx.clock.advance(TRASH_HARI * DAY_MS - 1000);
    expect(await runAutoPurge(fx.ws)).toEqual({ projects: [], versions: [], held: 0, freed_bytes: 0 });
    expect(await exists(fx.file)).toBe(true);
    fx.clock.advance(1000);
    const r = await runAutoPurge(fx.ws);
    expect(r).toMatchObject({ projects: ['lama'], versions: [fx.id], held: 0 });
    expect(r.freed_bytes).toBeGreaterThan(0);
    expect(await exists(fx.file)).toBe(false);
    expect(await listProjectIds(fx.ws)).not.toContain('lama');
    expect(await listProjectIds(fx.ws)).toContain('pemakai');
    expect((await loadRegistry(fx.ws)).versions[fx.id]!.lifecycle).toBe('purged');
    expect(await readAudit(fx.ws, (e) => e.op === 'purge.item' && e.actor === 'scheduler' && e.outcome === 'ok')).toHaveLength(1);
  });

  it('a restored project and protected media are left alone', async () => {
    const fx = await setup();
    await restoreProject(fx.ws, { project_id: 'lama', actor: 'user' });
    await setProtection(fx.ws, { version_id: fx.id, legal_hold: true, actor: 'user' });
    fx.clock.advance(TRASH_HARI * DAY_MS);
    expect(await runAutoPurge(fx.ws)).toMatchObject({ projects: [], versions: [], held: 1 });
    expect(await exists(fx.file)).toBe(true);
    expect(await listProjectIds(fx.ws)).toContain('lama');
  });

  it('the scheduler purges only when asked to', async () => {
    const off = await setup();
    off.clock.advance(TRASH_HARI * DAY_MS);
    expect((await new GcScheduler(off.ws, { timers }).runCycle()).purge).toBeUndefined();
    expect(await exists(off.file)).toBe(true);
    const c = await new GcScheduler(off.ws, { timers, autoPurge: true }).runCycle();
    expect(c).toMatchObject({ status: 'ok', purge: { projects: ['lama'], versions: [off.id] } });
  });
});
