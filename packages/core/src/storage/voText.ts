/**
 * R34 — the browser-safe part of "Suara dari Teks" (no Node modules): sentence splitting and
 * subtitles from a VO's known text + word times (no Whisper).
 */
import type { EditOp } from './timeline.js';

/** Longest sentence handed to a reader (Chatterbox cuts a longer take off around 40 seconds). */
export const MAKS_HURUF_KALIMAT = 250;
/** "Rp." / "No." / "Jl." never end a sentence; the second list only when the text clearly goes on. */
const SINGKATAN_SAMBUNG = /(^|\s)(rp|no|jl|dr|bpk|sdr|hj|kh|ir|prof|a\.n)\.$/i;
const SINGKATAN_AKHIR = /(^|\s)(dll|dsb|dst|kak|yth|tsb|min|maks)\.$/i;

function potongPanjang(s: string): string[] {
  const out: string[] = [];
  while (s.length > MAKS_HURUF_KALIMAT) {
    const jendela = s.slice(0, MAKS_HURUF_KALIMAT + 1);
    let pos = Math.max(...[', ', '; ', ': '].map((t) => jendela.lastIndexOf(t) + 1));
    if (pos < MAKS_HURUF_KALIMAT / 3) pos = jendela.lastIndexOf(' ');
    if (pos <= 0) pos = MAKS_HURUF_KALIMAT;
    out.push(s.slice(0, pos).trim());
    s = s.slice(pos).trim();
  }
  return s ? [...out, s] : out;
}

/**
 * Paragraph → sentences (ends at . ! ? … or a new line); empty pieces dropped. The dot of an
 * abbreviation or of a list number ("1. Buka") does not end one; very long sentences are cut at a comma.
 */
export function splitKalimat(teks: string): string[] {
  const out: string[] = [];
  for (const baris of teks.replace(/\r/g, '').split(/\n+/)) {
    let sisa = '';
    const bagian = baris.split(/(?<=[.!?…])\s+/);
    bagian.forEach((b, i) => {
      sisa = sisa ? `${sisa} ${b}` : b;
      const lanjut = bagian[i + 1];
      if (lanjut !== undefined && (SINGKATAN_SAMBUNG.test(sisa) || (SINGKATAN_AKHIR.test(sisa) && /^[\p{Ll}\d]/u.test(lanjut)) || /^\s*\d{1,2}\.$/.test(sisa))) return;
      const k = sisa.replace(/\s+/g, ' ').trim();
      if (k) out.push(...potongPanjang(k));
      sisa = '';
    });
  }
  return out;
}

/** One engine job's share of a long story. Neural readers are slow and the server stops a job after 30 minutes. */
export const BAGIAN_SUARA = { neural: { kalimat: 25, huruf: 600 }, cepat: { kalimat: 60, huruf: 3000 } } as const;

/** Sentences → parts that each fit in one engine job. */
export function bagiCerita(kalimat: string[], neural: boolean): string[][] {
  const batas = neural ? BAGIAN_SUARA.neural : BAGIAN_SUARA.cepat;
  const out: string[][] = [];
  let isi: string[] = [];
  let huruf = 0;
  for (const k of kalimat) {
    if (isi.length && (isi.length >= batas.kalimat || huruf + k.length > batas.huruf)) {
      out.push(isi);
      isi = [];
      huruf = 0;
    }
    isi.push(k);
    huruf += k.length;
  }
  if (isi.length) out.push(isi);
  return out;
}

/**
 * Rough making time in seconds (and the length of the speech). Neural: about 4 minutes per 30 s of
 * speech (measured on the office PC, can be much longer when busy); Andika is quick.
 */
export function perkiraanSuara(parts: string[][], cara: 'neural' | 'profil' | 'andika', kecepatan = 1): { suara: number; proses: number } {
  const suara = parts.flat().reduce((n, k) => n + k.length, 0) / 14 / (kecepatan || 1);
  const [perBagian, perDetik] = cara === 'neural' ? [60, 8] : cara === 'profil' ? [40, 1] : [5, 0.1];
  return { suara, proses: parts.length * perBagian + suara * perDetik };
}

/**
 * Longest VO that Video iklan / Batch Remix accept: the same number as the check in `jobVoFiles`
 * (storage/engine.ts). A test keeps the two together.
 */
export const MAKS_KALIMAT_VIDEO = 60;

/** The name people know a voice by: the profile called "owner" on the engine is Ayu. */
export function namaKarakter(v: { nama: string; backend: string }): string {
  if (v.backend === 'windows') return `Suara komputer (${v.nama.replace('Microsoft ', '')})`;
  return v.backend === 'owner' ? 'Ayu' : v.nama.replace(/^Suara /, '');
}

/** A failed job's reason for the screen: a plain sentence stays, a technical log tail does not. */
export function pesanGagal(alasan: string | null | undefined): string {
  const teknis = /Mesin gagal \(kode|Mesin selesai tanpa|Traceback|Error|Exception|errno|\.py\b|[\\{}\n]/i;
  return alasan && !teknis.test(alasan) ? alasan : 'mesin suara berhenti sebelum selesai. Coba lagi; kalau tetap begitu, kabari admin.';
}

export interface VoWord {
  teks: string;
  mulai: number;
  akhir: number;
}
/** What a VO media carries for subtitles without Whisper. */
export interface VoIndex {
  schema: 'vo-index/1';
  job_id: string;
  teks: string;
  /** Sentences with their position in THIS file (seconds) and word times relative to the sentence. */
  kalimat: { teks: string; mulai: number; akhir: number; kata: VoWord[] }[];
}

/**
 * Subtitle clips for a VO clip placed at `startMs` (timeline) that starts `inMs` into the VO media:
 * one clip per sentence with its words (no Whisper — the text is known). Only what falls inside
 * [inMs, inMs + lenMs) is kept.
 */
export function voSubtitleOps(index: VoIndex, startMs: number, inMs = 0, lenMs = Infinity): EditOp[] {
  const ops: EditOp[] = [];
  for (const k of index.kalimat) {
    const a = Math.max(Math.round(k.mulai * 1000), inMs);
    const b = Math.min(Math.round(k.akhir * 1000), inMs + lenMs);
    if (b - a < 200 || !k.teks.trim()) continue;
    const base = Math.round(k.mulai * 1000);
    const ws = k.kata
      .map((w) => ({ text: w.teks, start_ms: base + Math.round(w.mulai * 1000) - a, end_ms: base + Math.round(w.akhir * 1000) - a }))
      .filter((w) => w.end_ms > 0 && w.start_ms < b - a)
      .map((w) => ({ text: w.text, start_ms: Math.max(0, w.start_ms), end_ms: Math.min(b - a, Math.max(w.end_ms, w.start_ms + 1)) }));
    ops.push({ op: 'add_clip', track_kind: 'subtitle', text: k.teks.slice(0, 500), ...(ws.length ? { words: ws } : {}), start_ms: startMs + (a - inMs), duration_ms: b - a } as EditOp);
  }
  return ops;
}

