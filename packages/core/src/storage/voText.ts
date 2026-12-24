/**
 * R34 — the browser-safe part of "VO Gen" (no Node modules): sentence splitting and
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
 * Libra (KONTRAK-ENGINE §37, DRAF): 12 speaking styles, id = what the engine takes, `label` = what the
 * screen says, `ket` = one plain line about what it is for. One place for the screen, the tutorial and the checks.
 */
export const GAYA_LIBRA = [
  { id: 'warm', label: 'Hangat', ket: 'ramah, seperti ngobrol dengan teman' },
  { id: 'cheerful', label: 'Ceria', ket: 'riang dan ringan, cocok untuk ajakan belanja' },
  { id: 'excited', label: 'Semangat', ket: 'penuh tenaga, untuk promo dan diskon' },
  { id: 'sad', label: 'Sedih', ket: 'pelan dan murung, untuk cerita haru' },
  { id: 'frightened', label: 'Takut', ket: 'tegang dan cemas, untuk cerita seram' },
  { id: 'calm', label: 'Tenang', ket: 'santai dan stabil, untuk penjelasan' },
  { id: 'serious', label: 'Serius', ket: 'tegas dan berbobot, untuk peringatan' },
  { id: 'wry', label: 'Sinis (menyindir)', ket: 'nada menyindir, untuk konten lucu' },
  { id: 'tender', label: 'Lembut', ket: 'halus dan penuh perhatian' },
  { id: 'whispering', label: 'Berbisik', ket: 'seperti membisikkan rahasia' },
  { id: 'dramatic', label: 'Dramatis', ket: 'penuh tekanan, untuk pembukaan yang menggebrak' },
  { id: 'documentary', label: 'Dokumenter', ket: 'datar dan jelas, seperti narator film dokumenter' },
] as const;
export type GayaLibraId = (typeof GAYA_LIBRA)[number]['id'];
export const GAYA_LIBRA_AWAL: GayaLibraId = 'warm';
/** The 8 voices that come with Libra (job.tts.libra_suara). */
export const SUARA_LIBRA = ['nina', 'sofia', 'aliya', 'omar', 'jon', 'bob', 'maya', 'sam'] as const;
export type SuaraLibraId = (typeof SUARA_LIBRA)[number];
export const SUARA_LIBRA_AWAL: SuaraLibraId = 'nina';
export const namaSuaraLibra = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);
/** Pace of Libra (job.tts.tempo); no value = normal. */
export const TEMPO_LIBRA = [
  { id: '', label: 'Biasa' },
  { id: 'pelan', label: 'Pelan' },
  { id: 'cepat', label: 'Cepat' },
] as const;
/** job.tts.suara for "no voice swap, Libra's own voice as it is". */
export const SUARA_BAWAAN = 'bawaan';

/**
 * Making time per reader, in ONE place: seconds per part + seconds per second of speech.
 * Chatterbox (VPS without GPU, 23 Dec): about 10 minutes per 30 s of speech, longer when busy.
 * Libra (measured by the engine, contract 37, on the CPU the live site uses): about 4-5 s of work per second of
 * speech plus 7-10 s to load the model; on a graphics card about 1.6 s per second. The CPU figure is used.
 * Choosing "Ubah jadi suara" adds `WAKTU_UBAH_SUARA` (1 sentence to Grace: 86 s in total, Libra itself 2.7 s).
 */
export const WAKTU_PROSES = {
  neural: { perBagian: 45, perDetik: 20, terukur: true },
  libra: { perBagian: 15, perDetik: 5, terukur: true },
  profil: { perBagian: 40, perDetik: 1, terukur: true },
  andika: { perBagian: 5, perDetik: 0.1, terukur: true },
} as const;
export type CaraSuara = keyof typeof WAKTU_PROSES;
/** Extra time per part when the Libra voice is converted to a trained character voice. */
export const WAKTU_UBAH_SUARA = { perBagian: 70, perDetik: 2 } as const;

/** Rough making time in seconds (and the length of the speech). */
export function perkiraanSuara(parts: string[][], cara: CaraSuara, kecepatan = 1, ubahSuara = false): { suara: number; proses: number } {
  const suara = parts.flat().reduce((n, k) => n + k.length, 0) / 14 / (kecepatan || 1);
  const w = WAKTU_PROSES[cara];
  const u = ubahSuara && cara === 'libra' ? WAKTU_UBAH_SUARA : { perBagian: 0, perDetik: 0 };
  return { suara, proses: parts.length * (w.perBagian + u.perBagian) + suara * (w.perDetik + u.perDetik) };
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

