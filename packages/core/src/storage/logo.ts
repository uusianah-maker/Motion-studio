/**
 * Logo merek (saklar "Logo"): kapan tampil dan di mana. Modul murni (tanpa kode Node): pratinjau dan
 * render memakai aturan yang sama, jadi "pratinjau = render".
 */
import { OVERLAY_DEFAULT, type Overlay } from './overlay.js';

/** Pojok, atau `custom` = posisi bebas (x, y = titik tengah logo, pecahan kanvas 0..1). */
export const LOGO_CORNERS = ['tl', 'tr', 'bl', 'br', 'custom'] as const;
export type LogoCorner = (typeof LOGO_CORNERS)[number];
export const LOGO_CORNER_LABEL: Record<LogoCorner, string> = { tl: 'Kiri atas', tr: 'Kanan atas', bl: 'Kiri bawah', br: 'Kanan bawah', custom: 'Bebas (geser sendiri)' };

export const LOGO_SHOW = ['sepanjang', 'penutup', 'sepanjang+penutup', 'hingga_footage'] as const;
export type LogoShow = (typeof LOGO_SHOW)[number];
export const LOGO_SHOW_LABEL: Record<LogoShow, string> = { sepanjang: 'Sepanjang video', penutup: 'Hanya penutup', 'sepanjang+penutup': 'Sepanjang + penutup', hingga_footage: 'Hingga footage terakhir' };

/** Jarak logo dari tepi di pojok: 4 % sisi pendek kanvas. */
export const LOGO_MARGIN = 0.04;
/** Tanpa klip penutup, "Hanya penutup" = 2 detik terakhir (sama dengan template Batch Remix). */
export const LOGO_AKHIR_MS = 2000;

export interface LogoPlace {
  corner: LogoCorner;
  /** Lebar logo, % lebar kanvas. */
  size: number;
  x?: number;
  y?: number;
}

type Ref = { version_id: string };
type TrackLike = { kind: string; clips: readonly { media?: Ref | null | undefined; start_ms: number; end_ms: number }[] };

/** Berkas yang dianggap penutup: penutup default merek + aset kategori Penutup. */
export const penutupIds = (kit: { outro: { ref: Ref | null }; aset: readonly { jenis: string; ref: Ref }[] }): string[] => [
  ...new Set([...(kit.outro.ref ? [kit.outro.ref.version_id] : []), ...kit.aset.filter((a) => a.jenis === 'penutup').map((a) => a.ref.version_id)]),
];

/** Awal penutup di ujung video (potongan penutup yang bersambung dihitung satu); null = tidak ada penutup. */
export function penutupMulai(tracks: readonly TrackLike[], ids: readonly string[]): number | null {
  const set = new Set(ids);
  const clips = tracks
    .filter((t) => t.kind === 'video' || t.kind === 'broll')
    .flatMap((t) => t.clips)
    .filter((c) => c.media && set.has(c.media.version_id))
    .sort((a, b) => b.start_ms - a.start_ms);
  if (!clips.length) return null;
  // Footage lagi sesudahnya = klip itu dipakai di tengah, bukan penutup.
  const habis = Math.max(...clips.map((c) => c.end_ms));
  if (tracks.some((t) => (t.kind === 'video' || t.kind === 'broll') && t.clips.some((c) => c.media && !set.has(c.media.version_id) && c.start_ms >= habis - 50))) return null;
  let start = clips[0]!.start_ms;
  for (const c of clips.slice(1)) if (c.end_ms >= start - 50) start = Math.min(start, c.start_ms);
  return start;
}

/** Rentang tampil logo [dari, sampai) dalam ms; null = tidak tampil. */
export function logoSpan(show: LogoShow, total_ms: number, mulai: number | null): [number, number] | null {
  const m = mulai !== null && mulai < total_ms ? mulai : null;
  const [a, b] = show === 'penutup' ? [m ?? Math.max(0, total_ms - LOGO_AKHIR_MS), total_ms] : show === 'hingga_footage' ? [0, m ?? total_ms] : [0, total_ms];
  return b > a ? [a, b] : null;
}

/** Pojok terdekat (kontrak mesin hanya mengenal empat pojok). */
export const pojokTerdekat = (l: LogoPlace): 'tl' | 'tr' | 'bl' | 'br' =>
  l.corner === 'custom' ? (`${(l.y ?? 0.5) < 0.5 ? 't' : 'b'}${(l.x ?? 0.5) < 0.5 ? 'l' : 'r'}` as 'tl') : l.corner;

/**
 * Titik tengah logo (pecahan kanvas), ditahan supaya seluruh logo tetap di dalam layar.
 * `rasio` = lebar/tinggi kanvas, `aspek` = tinggi/lebar gambar logo.
 */
export function logoTengah(l: LogoPlace, rasio: number, aspek: number): { x: number; y: number } {
  const w = l.size / 100;
  const h = w * rasio * aspek;
  const mx = LOGO_MARGIN * Math.min(1, 1 / rasio);
  const my = LOGO_MARGIN * Math.min(1, rasio);
  const tahan = (v: number, s: number) => (s >= 1 ? 0.5 : Math.max(s / 2, Math.min(1 - s / 2, v)));
  if (l.corner === 'custom') return { x: tahan(l.x ?? 0.5, w), y: tahan(l.y ?? 0.5, h) };
  return { x: l.corner.endsWith('l') ? mx + w / 2 : 1 - mx - w / 2, y: l.corner.startsWith('t') ? my + h / 2 : 1 - my - h / 2 };
}

/** Posisi logo untuk overlay FFmpeg (W/H = kanvas, w/h = logo). */
export function logoXY(l: LogoPlace, W: number, H: number): { x: string; y: string } {
  const m = Math.round(Math.min(W, H) * LOGO_MARGIN);
  if (l.corner === 'custom') return { x: `'max(0,min(W-w,round(W*${(l.x ?? 0.5).toFixed(4)}-w/2)))'`, y: `'max(0,min(H-h,round(H*${(l.y ?? 0.5).toFixed(4)}-h/2)))'` };
  return { x: l.corner.endsWith('l') ? `${m}` : `W-w-${m}`, y: l.corner.startsWith('t') ? `${m}` : `H-h-${m}` };
}

/** Logo merek sebagai klip overlay ("pasang logo otomatis"). */
export const logoOverlay = (l: LogoPlace & { opacity: number }): Overlay => ({
  ...OVERLAY_DEFAULT,
  ...(l.corner === 'custom' ? { pos: 'c' as const, dx: Math.round(((l.x ?? 0.5) - 0.5) * 1e4) / 1e4, dy: Math.round(((l.y ?? 0.5) - 0.5) * 1e4) / 1e4 } : { pos: l.corner }),
  skala: l.size,
  opasitas: l.opacity,
  layer: 999,
});
