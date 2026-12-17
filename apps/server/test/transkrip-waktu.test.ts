import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STT_TIMEOUT_MS, createRouter } from '../src/ai/router.js';
import { openAiStore } from '../src/ai/store.js';
import { initWorkspace } from '../src/core.js';

/** Audit suara 17 Des (#13): transcription of a long video is not cut off after the 60 s text default. */
const cleanup: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanup.length) await fsp.rm(cleanup.pop()!, { recursive: true, force: true, maxRetries: 5 });
});

async function limits(adminMs?: number) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-stt-waktu-'));
  cleanup.push(dir);
  const ws = await initWorkspace(path.join(dir, 'ws'));
  const store = await openAiStore(path.join(dir, 'state'), undefined);
  await store.add({ provider: 'openai', label: 'Uji', model: 'whisper-1', api_key: 'sk-uji-0000', capabilities: ['transcription', 'planner'], base_url: null, priority: 1, enabled: true, prices: { input_per_mtok: 0, output_per_mtok: 0, per_audio_minute: 0 } });
  if (adminMs) await store.setSettings({ ...store.settings(), timeout_ms: adminMs });
  const router = createRouter({ ws, store });
  const spy = vi.spyOn(AbortSignal, 'timeout');
  const usage = { input_tokens: 0, output_tokens: 0, audio_seconds: 0 };
  const out: number[] = [];
  for (const cap of ['transcription', 'planner'] as const) {
    spy.mockClear();
    await router.call(cap, { project_id: null, estimate: () => 0 }, async () => ({ value: 1, usage, request_id: null }));
    out.push(spy.mock.calls[0]![0]);
  }
  return out;
}

describe('batas waktu panggilan AI', () => {
  it('transcription gets 5 minutes, other calls keep the setting', async () => {
    expect(STT_TIMEOUT_MS).toBe(300_000);
    expect(await limits()).toEqual([300_000, 60_000]);
  });
  it('a longer admin setting still wins', async () => {
    expect(await limits(600_000)).toEqual([600_000, 600_000]);
  });
});
