import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Track } from '../src/api';
import { opsKeTimeline } from '../src/views/mt2/helpers';
import { LangkahGerak } from '../src/views/mt2/LangkahGerak';
import type { Mt2Ctx } from '../src/views/mt2/konteks';

const ref = { media_id: 'm1', version_id: 'v2' };
const video = (clips: unknown[]) => [{ kind: 'video', clips }] as unknown as Track[];

describe('Buka di Editor: video langsung ada di timeline', () => {
  it('timeline kosong diisi; versi lama diganti; isi lain tidak disentuh', () => {
    expect(opsKeTimeline(video([]), ref, 14_066)).toEqual([{ op: 'add_clip', track_kind: 'video', media: ref, start_ms: 0, duration_ms: 14_066 }]);
    expect(opsKeTimeline([], ref, 0)).toEqual([]);
    expect(opsKeTimeline(video([{ clip_id: 'a', media: { media_id: 'm1', version_id: 'v1' } }, { clip_id: 'b', media: { media_id: 'x', version_id: 'y' } }]), ref, 14_066)).toEqual([{ op: 'set_media', clip_id: 'a', media: ref }]);
    expect(opsKeTimeline(video([{ clip_id: 'a', media: ref }]), ref, 14_066)).toEqual([]);
    expect(opsKeTimeline(video([{ clip_id: 'b', media: { media_id: 'x', version_id: 'y' } }]), ref, 14_066)).toEqual([]);
  });
});

describe('Langkah 6: pilihan cara menggerakkan', () => {
  const buka = (mesin_gerak: string) =>
    renderToStaticMarkup(
      <LangkahGerak
        ctx={{ mt2: {}, readOnly: false, busy: false, jalankan: async () => undefined, projectId: 'p1', mesin: { motion_control: true }, proyek: { inti: { revision: 1, mesin_gerak }, variasi: [], produk: [], adegan: [], potongan: [], hasil: [], tugas: [] }, pindah: () => undefined, setProyek: () => undefined } as unknown as Mt2Ctx}
      />,
    );
  it('gerak cepat dipilih: tidak dianggap mesin pensiun, waktunya 1–4 menit', () => {
    const html = buka('mc_cepat');
    expect(html).not.toContain('data-mesin-pensiun');
    expect(html).toMatch(/aria-checked="true"[^>]*>Gerak cepat/);
    expect(html).toContain('periksa wajah dan bajunya');
  });
  it('bawaan tetap Motion Control', () => expect(buka('motion_control')).toMatch(/aria-checked="true"[^>]*>Motion Control/));
});
