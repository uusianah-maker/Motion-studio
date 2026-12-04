/**
 * Text style for text/subtitle clips (plan v3 X01, PRD §7 P0 "text overlay" + presets). Pure
 * module (no Node APIs): the web preview imports it too, so preview and render compute the same
 * line breaks and placement from the same numbers.
 *
 * Geometry is relative to the output canvas, so one style works for every ratio/resolution:
 *  - x, y: centre of the text block (0..1 of canvas width / height);
 *  - size: font size in % of the canvas SHORT side;
 *  - width: max line width (0..1 of canvas width) used for word wrapping.
 */
import { StorageError } from './errors.js';

export type TextAlign = 'left' | 'center' | 'right';
export interface TextStyle {
  x: number;
  y: number;
  size: number;
  width: number;
  color: string;
  /** Background box colour, or null for no box. */
  bg: string | null;
  bg_opacity: number;
  bold: boolean;
  /** Dark outline + shadow for legibility on busy footage. */
  outline: boolean;
  align: TextAlign;
  /** X06/U1: 'brand' = the brand's title font, 'caption' = its caption font (default font if missing). */
  font: TextFont;
  /** U3c: frosted-glass box — blur of the picture behind the text box (0 = off, max 30). */
  bg_blur: number;
  /** U3b: how text (or each word of a caption with word timings) appears. */
  anim: 'none' | 'pop' | 'fade';
  anim_ms: number;
  /** U3b: keywords drawn bigger / in another colour; `current` also marks the word being spoken. */
  highlight: TextHighlight | null;
}

export interface TextHighlight {
  words: string[];
  color: string;
  /** 1 = same size, 1.3 = 30 % bigger. */
  scale: number;
  current: boolean;
  /** U3c: draw a box in the highlight colour behind the word (text then black/white for contrast). */
  box: boolean;
}

/** Black or white, whichever reads better on `hex`. */
export const contrastText = (hex: string): string => {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]! > 0.55 ? '#000000' : '#ffffff';
};

export type TextKind = 'text' | 'subtitle';

/**
 * Des 2026 (keputusan owner "posisi font default"): default place of EVERY caption / subtitle — the
 * centre of the text block at 47 % of the width and 75 % of the height. Same numbers as the engine
 * (pipeline/ops.py CAPTION_X / CAPTION_Y). A clip's own x/y and a brand preset still win; the hook
 * / title text default (y 0.2) is not a caption and stays.
 */
export const CAPTION_POS = { x: 0.47, y: 0.75 } as const;

export const DEFAULT_STYLES: Record<TextKind, TextStyle> = {
  text: { x: 0.5, y: 0.2, size: 6.2, width: 0.84, color: '#ffffff', bg: null, bg_opacity: 0.6, bold: true, outline: true, align: 'center', font: 'default', bg_blur: 0, anim: 'none', anim_ms: 120, highlight: null },
  subtitle: { ...CAPTION_POS, size: 4.5, width: 0.76, color: '#ffffff', bg: '#000000', bg_opacity: 0.62, bold: true, outline: false, align: 'center', font: 'default', bg_blur: 0, anim: 'none', anim_ms: 120, highlight: null },
};

export const STYLE_LIMITS = { size: [2, 20], width: [0.2, 1] } as const;
const HEX = /^#[0-9a-f]{6}$/;
const KEYS: readonly (keyof TextStyle)[] = ['x', 'y', 'size', 'width', 'color', 'bg', 'bg_opacity', 'bold', 'outline', 'align', 'font', 'bg_blur', 'anim', 'anim_ms', 'highlight'];

const bad = (msg: string): never => {
  throw new StorageError('EDIT_INVALID', msg);
};

/** Validate a (partial) style from an edit, a plan or a stored manifest. Unknown keys are refused. */
export function validateStyle(raw: unknown, where = 'style'): Partial<TextStyle> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad(`${where} harus objek`);
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !KEYS.includes(k as keyof TextStyle));
  if (extra.length) bad(`${where}: field tidak dikenal ${extra.join(', ')}`);
  const out: Partial<TextStyle> = {};
  const num = (k: 'x' | 'y' | 'size' | 'width' | 'bg_opacity' | 'anim_ms' | 'bg_blur', min: number, max: number) => {
    if (o[k] === undefined) return;
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) bad(`${where}.${k} harus angka ${min}–${max}`);
    out[k] = k === 'anim_ms' ? Math.round(v as number) : Math.round((v as number) * 1000) / 1000;
  };
  num('x', 0, 1);
  num('y', 0, 1);
  num('size', STYLE_LIMITS.size[0], STYLE_LIMITS.size[1]);
  num('width', STYLE_LIMITS.width[0], STYLE_LIMITS.width[1]);
  num('bg_opacity', 0, 1);
  if (o.color !== undefined) {
    if (typeof o.color !== 'string' || !HEX.test(o.color.toLowerCase())) bad(`${where}.color harus warna #rrggbb`);
    out.color = (o.color as string).toLowerCase();
  }
  if (o.bg !== undefined) {
    if (o.bg !== null && (typeof o.bg !== 'string' || !HEX.test(o.bg.toLowerCase()))) bad(`${where}.bg harus warna #rrggbb atau null`);
    out.bg = o.bg === null ? null : (o.bg as string).toLowerCase();
  }
  for (const k of ['bold', 'outline'] as const) {
    if (o[k] === undefined) continue;
    if (typeof o[k] !== 'boolean') bad(`${where}.${k} harus true/false`);
    out[k] = o[k] as boolean;
  }
  if (o.align !== undefined) {
    if (o.align !== 'left' && o.align !== 'center' && o.align !== 'right') bad(`${where}.align harus left | center | right`);
    out.align = o.align as TextAlign;
  }
  if (o.font !== undefined) {
    if (o.font !== 'default' && o.font !== 'brand' && o.font !== 'caption' && !fontRef(o.font)) bad(`${where}.font harus default | brand | caption | ref:<media>/<versi> (font dari Aset)`);
    out.font = o.font as TextStyle['font'];
  }
  if (o.anim !== undefined) {
    if (o.anim !== 'none' && o.anim !== 'pop' && o.anim !== 'fade') bad(`${where}.anim harus none | pop | fade`);
    out.anim = o.anim as TextStyle['anim'];
  }
  num('anim_ms', 0, 2000);
  num('bg_blur', 0, 30);
  if (o.highlight !== undefined) {
    if (o.highlight === null) out.highlight = null;
    else {
      const h = o.highlight as Record<string, unknown>;
      if (typeof h !== 'object' || Array.isArray(h) || Object.keys(h).some((k) => !['words', 'color', 'scale', 'current', 'box'].includes(k))) bad(`${where}.highlight tidak valid`);
      const words = h.words === undefined ? [] : Array.isArray(h.words) ? (h.words as unknown[]) : bad(`${where}.highlight.words harus daftar`);
      if (words.length > 30) bad(`${where}.highlight.words maksimal 30`);
      const color = h.color === undefined ? '#ffd23f' : typeof h.color === 'string' && HEX.test(h.color.toLowerCase()) ? h.color.toLowerCase() : bad(`${where}.highlight.color harus #rrggbb`);
      const scale = h.scale === undefined ? 1.15 : typeof h.scale === 'number' && h.scale >= 1 && h.scale <= 2 ? Math.round(h.scale * 100) / 100 : bad(`${where}.highlight.scale harus 1–2`);
      const current = h.current === undefined ? false : typeof h.current === 'boolean' ? h.current : bad(`${where}.highlight.current harus true/false`);
      const boxed = h.box === undefined ? false : typeof h.box === 'boolean' ? h.box : bad(`${where}.highlight.box harus true/false`);
      out.highlight = {
        box: boxed,
        words: [...new Set(words.map((w, i) => (typeof w === 'string' && w.trim() && w.length <= 40 ? w.trim() : bad(`${where}.highlight.words[${i}] tidak valid`))))],
        color,
        scale,
        current,
      };
    }
  }
  return out;
}

/** The style actually used: track default + the clip's own overrides. */
export const effectiveStyle = (kind: TextKind, style?: Partial<TextStyle> | null): TextStyle => ({ ...DEFAULT_STYLES[kind], ...(style ?? {}) });

/** Width / short side of a canvas ratio "a:b". */
export function aspectOverShort(ratio: string): number {
  const [a, b] = ratio.split(':').map(Number) as [number, number];
  return a >= b ? a / b : 1;
}

/** Greedy word wrap; words longer than a line are broken. */
export function wrapText(text: string, maxChars: number): string {
  const lines: string[] = [];
  for (const para of text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n')) {
    let line = '';
    for (let word of para.split(/ +/).filter(Boolean)) {
      while (word.length > maxChars) {
        if (line) {
          lines.push(line);
          line = '';
        }
        lines.push(word.slice(0, maxChars));
        word = word.slice(maxChars);
      }
      if (!word) continue;
      if (!line) line = word;
      else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines.join('\n').replace(/^\n+|\n+$/g, '');
}

/**
 * Characters per line for a style on a canvas ratio: line width / (≈0.56 × font size), from the
 * unrounded geometry so the preview (any pixel size) and the render (720/1080) break identically.
 */
export function wrapCharsFor(style: TextStyle, ratio: string): number {
  return Math.max(4, Math.floor((style.width * aspectOverShort(ratio)) / ((style.size / 100) * 0.56)));
}

/** The exact lines both preview and render draw. */
export const layoutText = (text: string, style: TextStyle, ratio: string) => wrapText(text.trim(), wrapCharsFor(style, ratio));

/**
 * R38a: the font of a text — default, the brand's title / caption font, or any uploaded font from
 * the Aset library (`ref:<media_id>/<version_id>`), so a project keeps its exact font version.
 */
export type TextFont = 'default' | 'brand' | 'caption' | `ref:${string}`;
const FONT_REF = /^ref:([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9_-]{1,64})$/;
/** The media of an Aset font (`null` for default / brand / caption). */
export function fontRef(font: unknown): { media_id: string; version_id: string } | null {
  const m = typeof font === 'string' ? FONT_REF.exec(font) : null;
  return m ? { media_id: m[1]!, version_id: m[2]! } : null;
}
export const fontOfRef = (r: { media_id: string; version_id: string }): TextFont => `ref:${r.media_id}/${r.version_id}`;
