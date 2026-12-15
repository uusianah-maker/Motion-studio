// Open lag (Des): read-only registry cache (stat-keyed, frozen) and the one-listing proxy check.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ManualClock } from '../src/storage/clock.js';
import { proxyPath, proxyReady, proxyReadySet } from '../src/storage/proxy.js';
import { importMedia, loadRegistry, loadRegistryRO, saveRegistry, setProtection } from '../src/storage/registry.js';
import { META_FILES, initWorkspace, metaPath } from '../src/storage/workspace.js';
import { tempDir } from './helpers.js';

async function setup() {
  const clock = new ManualClock(Date.UTC(2026, 11, 4));
  const ws = await initWorkspace(path.join(await tempDir(), 'ws'), { clock });
  const src = await tempDir('src-');
  const file = async (name: string, content: string) => {
    const p = path.join(src, name);
    await fsp.writeFile(p, content);
    return p;
  };
  return { ws, file };
}

describe('loadRegistryRO', () => {
  it('returns the same frozen object while registry.json is unchanged', async () => {
    const { ws, file } = await setup();
    await importMedia(ws, { sourcePath: await file('a.txt', 'aaa'), scope: { kind: 'shared' }, actor: 'user' });
    const a = await loadRegistryRO(ws);
    const b = await loadRegistryRO(ws);
    expect(b).toBe(a);
    expect(Object.isFrozen(a)).toBe(true);
    const v = Object.values(a.versions)[0]!;
    expect(Object.isFrozen(v)).toBe(true);
    expect(() => {
      (v as { keep: boolean }).keep = true;
    }).toThrow();
    // Same content as a fresh read.
    expect(JSON.parse(JSON.stringify(a))).toEqual(await loadRegistry(ws));
  });

  it('mutating callers still get a fresh, mutable registry', async () => {
    const { ws, file } = await setup();
    await importMedia(ws, { sourcePath: await file('a.txt', 'aaa'), scope: { kind: 'shared' }, actor: 'user' });
    const ro = await loadRegistryRO(ws);
    const fresh = await loadRegistry(ws);
    expect(fresh).not.toBe(ro);
    expect(Object.isFrozen(fresh)).toBe(false);
    Object.values(fresh.versions)[0]!.keep = true; // allowed
  });

  it('sees every write: saveRegistry, core operations and an outside rewrite', async () => {
    const { ws, file } = await setup();
    const r = await importMedia(ws, { sourcePath: await file('a.txt', 'aaa'), scope: { kind: 'shared' }, actor: 'user' });
    const a = await loadRegistryRO(ws);
    expect(a.versions[r.version.version_id]!.keep).toBe(false);

    // A core operation (writes through saveRegistry).
    await setProtection(ws, { version_id: r.version.version_id, keep: true, actor: 'user' });
    const b = await loadRegistryRO(ws);
    expect(b).not.toBe(a);
    expect(b.versions[r.version.version_id]!.keep).toBe(true);

    // saveRegistry directly.
    const m = await loadRegistry(ws);
    m.media[r.media.media_id]!.display_name = 'baru';
    await saveRegistry(ws, m);
    expect((await loadRegistryRO(ws)).media[r.media.media_id]!.display_name).toBe('baru');

    // Another process (engine, second server) rewriting the file in place.
    const f = metaPath(ws, META_FILES.registry);
    const raw = JSON.parse(await fsp.readFile(f, 'utf8'));
    raw.media[r.media.media_id].display_name = 'luar';
    await fsp.writeFile(f, JSON.stringify(raw, null, 2) + '\n');
    expect((await loadRegistryRO(ws)).media[r.media.media_id]!.display_name).toBe('luar');
  });

  it('a broken registry still fails closed (not served from the cache)', async () => {
    const { ws, file } = await setup();
    await importMedia(ws, { sourcePath: await file('a.txt', 'aaa'), scope: { kind: 'shared' }, actor: 'user' });
    await loadRegistryRO(ws);
    await fsp.writeFile(metaPath(ws, META_FILES.registry), '{ rusak');
    await expect(loadRegistryRO(ws)).rejects.toMatchObject({ code: 'INDEX_INVALID' });
  });
});

describe('proxyReadySet', () => {
  it('lists finished proxies only (temp files skipped), same answer as proxyReady', async () => {
    const { ws } = await setup();
    expect((await proxyReadySet(ws)).size).toBe(0); // no proxy folder yet
    const done = proxyPath(ws, 'v-selesai');
    await fsp.mkdir(path.dirname(done), { recursive: true });
    await fsp.writeFile(done, 'x');
    await fsp.writeFile(`${proxyPath(ws, 'v-proses')}.abcd1234.tmp.mp4`, 'x');
    const set = await proxyReadySet(ws);
    expect([...set]).toEqual(['v-selesai']);
    expect(await proxyReady(ws, 'v-selesai')).toBe(true);
    expect(await proxyReady(ws, 'v-proses')).toBe(false);
  });
});
