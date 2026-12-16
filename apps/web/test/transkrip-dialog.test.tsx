import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SttJob } from '../src/api';
import { GagalTranskrip, secToMs, toDraft } from '../src/views/TranscriptDialog';

const job = (o: Partial<SttJob>) => ({ status: 'failed', error: { code: 'AI_UNAVAILABLE', message: 'waktu habis' }, ...o }) as SttJob;

describe('Kotak transkrip (audit suara 17 Des)', () => {
  it('a failed re-run is shown even while the old transcript is on screen', () => {
    const lama = renderToStaticMarkup(<GagalTranskrip job={job({})} adaLama />);
    expect(lama).toContain('Transkripsi gagal: waktu habis');
    expect(lama).toContain('masih transkrip yang lama');
    expect(renderToStaticMarkup(<GagalTranskrip job={job({})} adaLama={false} />)).not.toContain('yang lama');
    expect(renderToStaticMarkup(<GagalTranskrip job={job({ status: 'completed', error: null })} adaLama />)).toBe('');
    expect(renderToStaticMarkup(<GagalTranskrip job={null} adaLama />)).toBe('');
  });
  it('saving an untouched cue keeps its milliseconds', () => {
    const d = toDraft({ cue_id: 'cue_a', start_ms: 1234, end_ms: 5678, text: 'halo' });
    expect([secToMs(d.start), secToMs(d.end)]).toEqual([1234, 5678]);
  });
});
