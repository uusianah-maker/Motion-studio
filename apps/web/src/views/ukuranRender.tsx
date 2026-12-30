/** Pilihan ukuran unduhan video. Angkanya = sisi pendek (9:16 → lebar). */
export type UkuranRender = 720 | 1080 | 1440 | 2160;

export const PILIHAN_UKURAN = (
  <>
    <option value={720}>HD (720p)</option>
    <option value={1080}>Full HD (1080p)</option>
    <option value={1440}>2K (1440p)</option>
    <option value={2160}>4K (2160p)</option>
  </>
);
