// Des 2026: owner claim tags in the Shot Library + the per-sentence "cocok" badge in the batch table.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KLAIM_IDS } from '../../../packages/core/dist/storage/engineLibrary.js';
import { KLAIM, klaimLabel, lineMatch, matchesTagFilter, tagCoverage } from '../src/views/BatchLibrary';

const t = (klaim: string[]) => ({ klaim, sumber: 'owner' as const, updated_at: 1 });

describe('owner shot tags (web)', () => {
  it('the web list mirrors the core list (and the engine klaim.py), with Indonesian labels', () => {
    expect(KLAIM.map((k) => k.id)).toEqual([...KLAIM_IDS]);
    expect(KLAIM.map((k) => k.label)).toEqual(['anti kusut', 'adem', 'melar', 'jatuh/flowy', 'tebal tidak nerawang', 'high waist', 'saku', 'warna', 'ukuran', 'styling', 'ajakan beli', 'harga']);
    expect(klaimLabel('cta')).toBe('ajakan beli');
    expect(klaimLabel('baru_brand')).toBe('baru brand');
    // The engine's list, when the engine sits in this repo (subtree), is the same too.
    let py = '';
    try {
      py = readFileSync(new URL('../../../engine/pipeline/batch/klaim.py', import.meta.url), 'utf8');
    } catch {
      return;
    }
    const m = /KLAIM_IDS = \[([^\]]*)\]/.exec(py);
    if (m) expect([...m[1]!.matchAll(/"([a-z_]+)"/g)].map((x) => x[1])).toEqual([...KLAIM_IDS]);
  });

  it('tag filter: all / tagged / untagged / one claim', () => {
    expect(matchesTagFilter(undefined, '')).toBe(true);
    expect(matchesTagFilter(undefined, 'bertag')).toBe(false);
    expect(matchesTagFilter(t([]), 'bertag')).toBe(true); // "bukan demo" is a decision too
    expect(matchesTagFilter(undefined, 'tanpa')).toBe(true);
    expect(matchesTagFilter(t(['adem']), 'tanpa')).toBe(false);
    expect(matchesTagFilter(t(['adem', 'melar']), 'k:melar')).toBe(true);
    expect(matchesTagFilter(t(['adem']), 'k:melar')).toBe(false);
    expect(matchesTagFilter(undefined, 'k:melar')).toBe(false);
  });

  it('coverage counts only shots of this library', () => {
    expect(tagCoverage(['a', 'b', 'c'], { a: t(['adem']), b: t([]), z: t(['saku']) })).toEqual({ total: 3, ditandai: 2, berklaim: 1 });
    expect(tagCoverage([], {})).toEqual({ total: 0, ditandai: 0, berklaim: 0 });
  });

  it('sentence badge: cocok / belum ada shot demo; nothing for old reports, no claim, or only CTA/price', () => {
    expect(lineMatch({ klaim: ['anti_kusut'], cocok: true })).toEqual({ text: 'cocok: anti kusut', kind: 'ok' });
    expect(lineMatch({ klaim: ['melar', 'adem'], cocok: false })).toEqual({ text: 'belum ada potongan yang memperlihatkan: melar, adem', kind: 'warn' });
    expect(lineMatch({})).toBeNull();
    expect(lineMatch({ klaim: [], cocok: null })).toBeNull();
    expect(lineMatch({ klaim: ['cta', 'harga'], cocok: false })).toBeNull();
    expect(lineMatch({ klaim: ['adem'] })).toBeNull();
  });
});
