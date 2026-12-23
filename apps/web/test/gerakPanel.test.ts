import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KF_EASES } from '../../../packages/core/dist/storage/keyframes.js';
import { ZOOM_THROUGH_MS, ZT_PEAK, zoomAt, zoomThroughStart } from '../../../packages/core/dist/storage/effects.js';

const src = (f: string) => readFileSync(fileURLToPath(new URL(`../src/views/${f}`, import.meta.url)), 'utf8');

describe('KeyframePanel: every keyframe movement the engine knows can be picked', () => {
  const panel = src('KeyframePanel.tsx');
  it('has an option for each KF_EASES value (incl. kurva + mulus)', () => {
    for (const e of KF_EASES) expect(panel).toContain(`<option value="${e}">`);
    expect(panel).toContain('<option value="kurva">Mengalir (lintasan)</option>');
    expect(panel).toContain('<option value="mulus">Mulus (mulai &amp; berhenti lembut)</option>');
  });
});

describe('ClipLookPanel: zoom-through peak lands on the cut', () => {
  it('uses the shared zoomThroughStart helper instead of a fixed −200 ms', () => {
    const panel = src('ClipLookPanel.tsx');
    expect(panel).toContain('zoomThroughStart(clip.start_ms, ZOOM_THROUGH_MS)');
    expect(panel).not.toContain('at - 200');
  });
  it('start = cut − round(ZT_PEAK · duration) and the bell is at its peak exactly at the cut', () => {
    const cut = 5000;
    const start = zoomThroughStart(cut, ZOOM_THROUGH_MS);
    expect(start).toBe(cut - Math.round(ZT_PEAK * ZOOM_THROUGH_MS));
    const fx = { type: 'zoom_through' as const, scale: 1.4, x: 0.5, y: 0.42 };
    const peak = zoomAt(fx, cut - start, ZOOM_THROUGH_MS);
    expect(peak).toBeCloseTo(1.4, 2);
    expect(zoomAt(fx, cut - start - 50, ZOOM_THROUGH_MS)).toBeLessThan(peak);
    expect(zoomAt(fx, cut - start + 50, ZOOM_THROUGH_MS)).toBeLessThan(peak);
    expect(zoomThroughStart(100, ZOOM_THROUGH_MS)).toBe(0);
  });
});

describe('MotionPanel: gerak lambat halus (owner 23 Des)', () => {
  it('is offered only for slowed clips and says it shows in the render', () => {
    const panel = src('MotionPanel.tsx');
    expect(panel).toMatch(/speed < 1 && \(\s*<label[\s\S]{0,700}aria-label="Gerak lambat halus"/);
    expect(panel).toContain('set({ gerak_halus: e.target.checked })');
    expect(panel).toContain('terlihat di hasil render, bukan di pratinjau');
  });
});
