/**
 * Des 2026 (keluhan "masih lag saat buka varian Batch di editor"): pure helpers for a fast editor
 * open (no DOM, no network) so they can be unit-tested in Node.
 */
import { waitingForProxy } from './proxyWait';
import type { Media } from './api';

/** "Rencana tertunda" is re-read at most this often (it scans every project's jobs on the server). */
export const TERTUNDA_MIN_MS = 2000;

/**
 * Throttle with one trailing call: the first call runs at once; calls within `ms` after a run are
 * folded into ONE call when the window ends (so the last change is never lost).
 */
export function throttleTrailing(fn: () => void, ms: number, clock: { now: () => number; later: (f: () => void, ms: number) => unknown } = { now: () => Date.now(), later: (f, d) => setTimeout(f, d) }): () => void {
  let last = -Infinity;
  let pending = false;
  const run = () => {
    last = clock.now();
    fn();
  };
  return () => {
    const wait = ms - (clock.now() - last);
    if (wait <= 0) return run();
    if (pending) return;
    pending = true;
    clock.later(() => {
      pending = false;
      run();
    }, wait);
  };
}

/** Rows (e.g. a project's `used_by` answer) put into a media list: same media_id replaced, new ones added. */
export function mergeMediaRows(list: readonly Media[], rows: readonly Media[]): Media[] {
  if (!rows.length) return [...list];
  const byId = new Map(rows.map((m) => [m.media_id, m]));
  const out = list.map((m) => byId.get(m.media_id) ?? m);
  const have = new Set(list.map((m) => m.media_id));
  for (const m of rows) if (!have.has(m.media_id)) out.push(m);
  return out;
}

/**
 * Current versions (sorted) of the media THIS project's clips use that still wait for their light
 * preview copy. Only these are polled — an unrelated upload elsewhere in the workspace no longer starts
 * a whole-media-list poll in every open editor.
 */
export function proxyVersionsToWatch(media: readonly Media[], usedMediaIds: ReadonlySet<string>): string[] {
  return media
    .filter((m) => usedMediaIds.has(m.media_id) && waitingForProxy([m]))
    .map((m) => m.current_version_id)
    .sort();
}

/** True when the server's proxy state of some watched version differs from what the media rows say. */
export function proxyChanged(media: readonly Media[], status: Readonly<Record<string, 'siap' | 'proses' | null>>): boolean {
  return media.some((m) => m.current_version_id in status && (status[m.current_version_id] ?? null) !== (m.proxy ?? null));
}
