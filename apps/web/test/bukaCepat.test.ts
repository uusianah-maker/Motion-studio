import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Media } from '../src/api';
import { cachedMedia, createApi, prefetchProject, proxyStatus, takePrefetchedMedia, takePrefetchedProject } from '../src/api';
import { mergeMediaRows, proxyChanged, proxyVersionsToWatch, throttleTrailing } from '../src/bukaCepat';

const m = (id: string, proxy: Media['proxy'] = null, preview = true): Media =>
  ({ media_id: id, display_name: id, scope: { kind: 'shared' }, created_at: 0, current_version_id: `v_${id}`, proxy, versions: [{ version_id: `v_${id}`, preview, probe: { video_codec: 'hevc' } }] }) as unknown as Media;

describe('throttleTrailing (rencana tertunda once per 2 s)', () => {
  it('runs at once, folds a burst into one trailing call', () => {
    let now = 0;
    const later: (() => void)[] = [];
    const fn = vi.fn();
    const t = throttleTrailing(fn, 2000, { now: () => now, later: (f) => later.push(f) });
    t();
    expect(fn).toHaveBeenCalledTimes(1);
    now = 100;
    t();
    t();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(later).toHaveLength(1);
    now = 2000;
    later[0]!();
    expect(fn).toHaveBeenCalledTimes(2);
    now = 5000;
    t();
    expect(fn).toHaveBeenCalledTimes(3);
  });
});

describe('media rows of the open project', () => {
  it('mergeMediaRows replaces by id and appends new rows', () => {
    const out = mergeMediaRows([m('a'), m('b')], [m('b', 'siap'), m('c')]);
    expect(out.map((x) => x.media_id)).toEqual(['a', 'b', 'c']);
    expect(out[1]!.proxy).toBe('siap');
  });
  it('only media the project uses are watched for a light copy', () => {
    const list = [m('a', 'proses', false), m('b', 'proses', false), m('c', null, true)];
    expect(proxyVersionsToWatch(list, new Set(['a', 'c']))).toEqual(['v_a']);
    expect(proxyVersionsToWatch(list, new Set())).toEqual([]);
  });
  it('proxyChanged only when the server state differs from the row', () => {
    const list = [m('a', 'proses', false)];
    expect(proxyChanged(list, { v_a: 'proses' })).toBe(false);
    expect(proxyChanged(list, { v_a: 'siap' })).toBe(true);
    expect(proxyChanged(list, { v_x: 'siap' })).toBe(false);
  });
});

describe('api: prefetch, shared in-flight media, cache', () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        const body = url.startsWith('/api/projects/') ? { project: { project_id: 'p1' } } : url.startsWith('/api/media/proxy-status') ? { proxy: { v1: 'siap' } } : { media: [m(url.includes('used_by') ? 'u' : 'all')] };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    return calls;
  };
  it('a prefetch is taken once by the editor; the media query is shared, not repeated', async () => {
    const calls = stub();
    const api = createApi('tok');
    prefetchProject(api, 'p1');
    prefetchProject(api, 'p1'); // second hover: nothing new
    expect(calls.filter((c) => c.startsWith('/api/projects/'))).toHaveLength(1);
    const all = api.media({ scope: 'all' }); // the editor asks while the warm-up is in flight
    expect(calls.filter((c) => c === '/api/media?scope=all')).toHaveLength(1);
    const p = takePrefetchedProject(api, 'p1');
    expect(p).not.toBeNull();
    expect((await p!).project_id).toBe('p1');
    expect(takePrefetchedProject(api, 'p1')).toBeNull(); // taken once
    expect((await takePrefetchedMedia(api, 'p1')!).map((x) => x.media_id)).toEqual(['u']);
    expect(calls.some((c) => c.includes('used_by=p1'))).toBe(true);
    await all;
    expect(cachedMedia(api)?.map((x) => x.media_id)).toEqual(['all']);
  });
  it('proxyStatus asks only for the given versions; a client without it rejects', async () => {
    const calls = stub();
    const api = createApi('tok');
    expect(await proxyStatus(api, ['v1', 'v2'])).toEqual({ v1: 'siap' });
    expect(calls.at(-1)).toBe('/api/media/proxy-status?version_ids=v1%2Cv2');
    await expect(proxyStatus({} as never, ['v1'])).rejects.toThrow();
    expect(takePrefetchedProject({} as never, 'p1')).toBeNull();
  });
});
