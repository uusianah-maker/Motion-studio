import { type AiPola, type PolaBaca, validateAiPola } from '../core.js';
import { AiCallError, type JsonImage, completeJson, parseJsonObject } from './adapters.js';
import type { AiRouter } from './router.js';
import type { AiStore } from './store.js';

/**
 * AI pemeriksa video contoh (PRD A1-A3, RANCANGAN 4.2). One call to the Copilot's text connection
 * (capability `planner`, so failover, the spend gate, the ledger and the audit trail all apply),
 * carrying a few contact-sheet pictures. The model only ever sees small pictures and a short
 * summary of the system's reading: no file path, no key, no session (F7). The key lives only in
 * the request header the adapter builds.
 */

/**
 * About what one contact-sheet picture costs the model in input tokens (estimate for the spend gate).
 * A sheet is 1080x1280 px; Anthropic counts w*h/750 = ~1840 tokens, so the estimate is a little above that.
 */
export const TOKEN_PER_GAMBAR = 1900;
export const PERIKSA_MAKS_OUTPUT = 1500;
export const GAMBAR_MAKS = 8;
export const GAMBAR_BYTE_MAKS = 6 * 1024 * 1024;

export const PERIKSA_SYSTEM = `You check a fashion reel. Each scene: a person walks, then the picture freezes and the outfit has changed. Contact sheets show frames with their timestamps in seconds. One extra picture shows before/after pairs of the points the system found.
Return ONE JSON object only, no prose: {"ganti_baju":[{"detik":N,"alasan":"..."}],"ganti_footage":[{"detik":N,"alasan":"..."}],"potongan_semu":[{"detik":N,"alasan":"..."}],"diam":[{"dari":N,"sampai":N}],"catatan":"..."}.
ganti_baju = seconds where the OUTFIT changes (the freeze starts). ganti_footage = seconds where the FOOTAGE changes (a new shot, person or place). potongan_semu = cuts that are only a camera move of the same person. diam = frozen ranges.
The system's own measurement is given; correct it where the pictures disagree, and add what it missed. If "rentang_terlihat_detik" is given, only the first seconds of the video are shown: judge and report ONLY inside that range. Keep each reason under 15 words, in Indonesian. Times are seconds of the video, not frame numbers.`;

/** Short, path-free summary of what the system found (the model corrects it). */
export function ringkasanSistem(baca: PolaBaca, gambar: { nama: string }[], terlihat: number | null = null): string {
  const ada = (detik: number) => terlihat === null || detik <= terlihat;
  const titik = (jenis: 'ganti_baju' | 'ganti_footage') => baca.titik.filter((t) => t.jenis === jenis && ada(t.detik)).map((t) => ({ id: t.id, detik: Math.round(t.detik * 100) / 100 }));
  return JSON.stringify({
    durasi_detik: baca.durasi,
    ...(terlihat === null ? {} : { rentang_terlihat_detik: [0, Math.round(terlihat * 100) / 100] }),
    tempo_bpm: Math.round(baca.bpm * 100) / 100,
    ketukan_pertama_detik: Math.round(baca.ketukan_pertama * 100) / 100,
    urutan_gambar: gambar.map((g) => g.nama),
    hasil_sistem: {
      ganti_baju: titik('ganti_baju'),
      ganti_footage: titik('ganti_footage'),
      potongan_semu: baca.semu.filter((s) => ada(s.detik)).map((s) => ({ id: s.id, detik: Math.round(s.detik * 100) / 100 })),
      diam: baca.diam.filter((d) => ada(d.dari)).map((d) => ({ dari: Math.round(d.dari * 100) / 100, sampai: Math.round(d.sampai * 100) / 100 })),
    },
  });
}

export interface PolaGambar {
  nama: string;
  bytes: Buffer;
}
/**
 * Contact sheets in time order, the before/after sheet last; at most 8 pictures and 6 MB (the back sheets are dropped first).
 * `terlihat_sampai` = the last second the kept sheets still show (null when no sheet was dropped), so the
 * caller can tell the model, and the comparison can leave later points unjudged instead of "only the system saw it".
 */
export function pilihGambar(semua: PolaGambar[], lembarBaca: { file: string; dari: number; sampai: number }[] = []): { dipakai: PolaGambar[]; dibuang: number; terlihat_sampai: number | null } {
  const titik = semua.find((g) => g.nama === 'lembar_titik');
  const lembar = semua.filter((g) => /^lembar_\d{2}$/.test(g.nama)).sort((a, b) => a.nama.localeCompare(b.nama));
  const dipakai = titik ? [...lembar, titik] : [...lembar];
  let dibuang = 0;
  const jumlah = () => dipakai.reduce((n, g) => n + g.bytes.length, 0);
  while (dipakai.length > 1 && (dipakai.length > GAMBAR_MAKS || jumlah() > GAMBAR_BYTE_MAKS)) {
    // drop the last contact sheet, never the before/after sheet
    const i = titik ? dipakai.length - 2 : dipakai.length - 1;
    if (i < 0 || dipakai[i] === titik) break;
    dipakai.splice(i, 1);
    dibuang++;
  }
  const dibuangLembar = lembar.length - dipakai.filter((g) => g !== titik).length;
  let terlihat: number | null = null;
  if (dibuangLembar > 0) {
    const sampai = dipakai.filter((g) => g !== titik).map((g) => lembarBaca.find((l) => l.file === g.nama)?.sampai ?? 0);
    terlihat = Math.max(0.01, ...sampai);
  }
  return { dipakai, dibuang, terlihat_sampai: terlihat };
}

export interface PeriksaInput {
  project_id: string;
  baca: PolaBaca;
  gambar: PolaGambar[];
}
export type PeriksaHasil =
  | { ok: true; ai: AiPola; provider: { connection_id: string; provider: string; model: string }; cost_usd: number; gambar_dibuang: number; terlihat_sampai: number | null }
  | { ok: false; alasan: string; provider: { connection_id: string; provider: string; model: string } | null; cost_usd: number; gambar_dibuang?: number; terlihat_sampai?: number | null };

export interface PolaAi {
  /** Why the AI cannot check right now (no connection, held, cooling down), or null. */
  unavailable(): string | null;
  periksa(input: PeriksaInput): Promise<PeriksaHasil>;
}

export function createPolaAi(store: AiStore, router: AiRouter, fetchImpl: typeof fetch = fetch): PolaAi {
  const estimateTokens = (s: string) => Math.ceil(s.length / 3);
  return {
    unavailable: () => router.available('planner'),
    async periksa(input) {
      const { dipakai, dibuang, terlihat_sampai } = pilihGambar(input.gambar, input.baca.lembar);
      if (!dipakai.length) return { ok: false, alasan: 'tidak ada gambar kecil untuk diperiksa', provider: null, cost_usd: 0 };
      const user = ringkasanSistem(input.baca, dipakai, terlihat_sampai);
      const images: JsonImage[] = dipakai.map((g) => ({ mime: 'image/jpeg', base64: g.bytes.toString('base64') }));
      const maxOut = Math.min(PERIKSA_MAKS_OUTPUT, store.settings().max_output_tokens);
      const inTok = estimateTokens(PERIKSA_SYSTEM) + estimateTokens(user) + TOKEN_PER_GAMBAR * images.length;
      // Estimated BEFORE the call: the spend gate refuses (BUDGET_EXCEEDED) when it does not fit.
      const r = await router.call(
        'planner',
        { project_id: input.project_id, images: true, estimate: (c) => (inTok * c.prices.input_per_mtok + maxOut * c.prices.output_per_mtok) / 1e6 },
        async (target, signal) => {
          const out = await completeJson(target, { system: PERIKSA_SYSTEM, user, max_output_tokens: maxOut, images }, signal, fetchImpl);
          return { value: out.text, usage: out.usage, request_id: out.request_id };
        },
      );
      const provider = { connection_id: r.connection.connection_id, provider: r.connection.provider, model: r.connection.model };
      try {
        const ai = validateAiPola(parseJsonObject(r.value), terlihat_sampai ?? input.baca.durasi);
        return { ok: true, ai, provider, cost_usd: r.spent_usd, gambar_dibuang: dibuang, terlihat_sampai };
      } catch (e) {
        // The paid answer is unusable: the cost stays recorded, the team gets the system's result.
        const why = e instanceof AiCallError ? e.message : e instanceof Error ? e.message : 'jawaban tidak bisa dibaca';
        return { ok: false, alasan: `jawaban AI tidak bisa dipakai (${why})`, provider, cost_usd: r.spent_usd, gambar_dibuang: dibuang, terlihat_sampai };
      }
    },
  };
}
