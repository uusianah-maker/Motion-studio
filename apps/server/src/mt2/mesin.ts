import { createHash } from 'node:crypto';
import { AiCallError, completeJson, parseJsonObject } from '../ai/adapters.js';
import { ImageGenError, type ImageAiStore, apimartEdit, beliapiTask, ratioOf } from '../ai/imageAi.js';
import type { AiStore } from '../ai/store.js';
import { VIDEO_MODEL } from '../ai/videoAi.js';
import { type Mt2Berkas, type Mt2MesinAi, Mt2MesinError, type Mt2MesinStatus, type Mt2SlotId, type Mt2Ukuran } from './kontrak.js';
import { mimeGambar } from './simpan.js';
import { MT2_URUTAN_OTOMATIS } from '../../../../packages/core/dist/storage/mt2.js';
import { MODEL_9ROUTER, MODEL_NANO_9ROUTER, type Mt2SlotMuat, type Mt2SlotStore, basisPenyedia } from './slot.js';

/**
 * Motion Transfer v2 AI engines behind the slots (team kunci-karakter-lokasi; DESAIN-TEKNIS §6).
 * - buatGambar gpt_image: OpenAI images/edits (multipart, all references; no reference = images/generations)
 *   or apimart (ai/imageAi.ts apimartEdit) — model from the slot, default gpt-image-1 / gpt-image-2.
 * - buatGambar gpt_image via 9router (local router, e.g. Codex subscription): JSON images/generations with the
 *   references as data URIs in `images` (9router has no images/edits); address + model from the slot.
 * - gpt_image failover: spare 9router keys (slots.rantaiGambar) are tried only after a refusal that surely
 *   made no picture (KunciDitolak), so one picture is never paid twice.
 * - buatGambar nano_9router: the same 9router door with Google's model ("ag/…", up to 10 references).
 * - buatGambar nano_banana: beliapiTask (ai/imageAi.ts) model nano-banana-2.1, max 4 references.
 * - gerakkan: beliapiTask model omni-1.2 (ai/videoAi.ts VIDEO_MODEL), mode 'sfv' (picture = first frame).
 * - penilai: optional text AI via the "penilai" slot; null when empty. A text model cannot look at
 *   pictures, so it reads the local measurements (`konteks`) and gives a second opinion.
 * Errors: Mt2MesinError with an Indonesian message, never the key, never a long provider text.
 * Tests: fake `fetchImpl` only — no real paid call.
 *
 * FROZEN for index.ts: the `createMt2Mesin` signature.
 */
const MAKS_ACUAN_OPENAI = 16;
const MAKS_ACUAN_NANO = 4;
const MAKS_ACUAN_9ROUTER = 10;
const ARAH_9ROUTER: Record<Mt2Ukuran, string> = {
  '1024x1536': '\n\nVertical portrait orientation, tall 2:3 frame (1024x1536).',
  '1024x1024': '\n\nSquare 1:1 frame (1024x1024).',
};
const MAKS_GAMBAR_BELIAPI = 5 * 1024 * 1024;
const MAKS_TUNGGU_GAMBAR_MS = 15 * 60_000;
const MAKS_TUNGGU_VIDEO_MS = 20 * 60_000;
/** Motion Control: the provider stops a job after 180 minutes (and refunds it); wait a little longer. */
const MAKS_TUNGGU_MC_MS = 190 * 60_000;
/** The provider asks for a check every 10 to 15 seconds. */
const JEDA_CEK_MC_MS = 10_000;
/** Fast model: 503 = all its slots are busy, nothing charged; ask again with the same key (about 30 minutes in all). */
const JEDA_PENUH_MS = 45_000;
const MAKS_COBA_PENUH = 40;
const MODEL_CEPAT = 'vidref-to-video';
const PERINTAH_CEPAT =
  'The person, face, hair, body shape, outfit and background come exactly from the image and stay the same in every frame. From the reference video copy only the body movement, poses, timing, facial expression and camera movement. Never show the person, clothes or background of the reference video. One person only. No text, no logo, no cuts.';
const MAKS_HASIL_MC_BYTES = 300 * 1024 * 1024;

/** A key refused (401/402/403/429) is tried last for this long. */
const ISTIRAHAT_KUNCI_MS = 10 * 60_000;
const TOLAK_KUNCI = new Set([401, 402, 403, 429]);
const MODEL_TAK_ADA = /no (active )?credentials|model not found|unknown model|model\b[^.]{0,60}not supported/i;
/** 503 texts that may mean the picture was already being made (or refused for its content). */
const MUNGKIN_JALAN = /time[d -]*out|ETIMEDOUT|ECONNRESET|socket|terminated|abort|safety|moderation|policy/i;
const BELUM_TERSAMBUNG = /\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT)\b/;
/**
 * 9router answers 502 both when it never reached the provider (the text names the connect error) and when ChatGPT took
 * the job but sent no picture ("Codex completed without an image…"): only the first is safe. 503 = no account was free.
 */
const AKUN_HABIS = /all accounts|unavailable|reset after/i;
const takSampai = (status: number, teks: string): boolean => (status === 502 ? BELUM_TERSAMBUNG.test(teks) : status === 503 && AKUN_HABIS.test(teks) && !MUNGKIN_JALAN.test(teks));
const belumTersambung = (e: unknown): boolean => {
  const c = (e as { cause?: { code?: unknown; syscall?: unknown } } | null)?.cause;
  return BELUM_TERSAMBUNG.test(String(c?.code)) || (c?.syscall === 'connect' && (c.code === 'EHOSTUNREACH' || c.code === 'ENETUNREACH'));
};

/** No picture was made or billed: the next key may be tried. `istirahat` = the key itself was refused. */
class KunciDitolak extends Mt2MesinError {
  constructor(
    message: string,
    kind: Mt2MesinError['kind'],
    readonly istirahat = false,
  ) {
    super(message, kind);
  }
}

/** A failed Motion Control job's reason (English, from the provider) → plain Indonesian for the team. */
export function alasanMc(err: string): string {
  const e = err.toLowerCase();
  if (/no subject|no person|not detected/.test(e)) return 'Orang di gambar atau video tidak terdeteksi. Pakai gambar dengan satu orang yang jelas, dan adegan yang orangnya kelihatan terus.';
  if (/nsfw|content rejected/.test(e)) return 'Ditolak penyedia: dianggap konten tidak pantas. Coba pakaian atau pose yang lebih tertutup.';
  if (/underage/.test(e)) return 'Ditolak penyedia: wajah dianggap di bawah umur.';
  if (/too long|too large/.test(e)) return 'Potongan video contoh terlalu panjang atau terlalu besar (maks 15 detik, 10 MB).';
  if (/did not return a media|url/.test(e)) return 'Server Motion Control tidak bisa mengambil gambar atau video dari Motion Studio. Coba lagi sebentar.';
  if (/corrupt|invalid .*media/.test(e)) return 'Gambar atau video yang dikirim rusak atau tidak bisa dibaca.';
  if (/overload/.test(e)) return 'Server Motion Control sedang penuh. Coba lagi nanti (kredit dikembalikan).';
  if (/180 minutes|timed out|timeout/.test(e)) return 'Motion Control kelamaan (lebih dari 3 jam), kreditnya dikembalikan penyedia. Coba lagi nanti.';
  return 'Motion Control gagal membuat video (kredit dikembalikan penyedia). Coba lagi.';
}

/** "antre ke-3 · ± 40 menit lagi" from one status answer; null when there is nothing to say. */
export function teksProsesMc(j: { phase?: unknown; status?: unknown; queue_position?: unknown; eta_seconds?: unknown }, nama = 'Motion Control'): string | null {
  const fase = typeof j.phase === 'string' ? j.phase : typeof j.status === 'string' ? j.status : '';
  const eta = typeof j.eta_seconds === 'number' && Number.isFinite(j.eta_seconds) && j.eta_seconds > 0 ? Math.max(1, Math.round(j.eta_seconds / 60)) : null;
  const sisa = eta ? ` · ± ${eta} menit lagi` : '';
  if (fase === 'queued') return `antre${typeof j.queue_position === 'number' && j.queue_position > 0 ? ` ke-${j.queue_position}` : ''} di ${nama}${sisa}`;
  if (fase === 'processing') return `sedang dibuat ${nama}${sisa}`;
  return null;
}

const KATA_INGGRIS = /\b(the|is|are|was|were|your|you|invalid|incorrect|error|errors|failed|failure|request|provided|exceeded|please|not|found|limit|rate|quota|billing|account|content|policy|safety|api|key|insufficient|too|many|try|again|server|internal|model|image|moderation|unauthorized|permission|access|denied|expired|timeout|timed|with|for|and|has|have|been|this|that|must|cannot|unable|token|credit|credits|balance|bad|unsupported|overloaded|unavailable|forbidden|sorry|something|went|wrong)\b/i;
const TERJEMAHAN_PENYEDIA: [RegExp, string][] = [
  [/incorrect api key|invalid[_ ]api[_ ]key|unauthori[sz]ed|authentication|invalid[_ ]token|forbidden|permission|access denied/i, 'kunci tidak dikenali penyedia'],
  [/insufficient|quota|billing|balance|credit/i, 'saldo atau kuota habis'],
  [/rate limit|too many requests/i, 'terlalu banyak permintaan sekaligus'],
  [/safety|moderation|policy|sensitive|content/i, 'isi dianggap melanggar aturan penyedia'],
  [/time ?out|timed out/i, 'penyedia terlalu lama menjawab'],
  [/overloaded|unavailable|server error|internal|something went wrong/i, 'server penyedia sedang bermasalah'],
  [/not found|does not exist/i, 'model atau alamat tidak ditemukan di penyedia'],
  [/invalid|bad request|unsupported|malformed/i, 'isi permintaan ditolak penyedia'],
];
/** Provider text is English. The team sees Indonesian only: a known phrase becomes Indonesian, an unknown English one is left out. */
function terjemahDetail(detail: string): string | null {
  const d = detail.trim();
  if (!d) return null;
  if (!KATA_INGGRIS.test(d)) return d; // ours (HTTP 500, TypeError, a name…)
  for (const [re, id] of TERJEMAHAN_PENYEDIA) if (re.test(d)) return id;
  return null;
}
export function indonesiakan(pesan: string): string {
  const paren = /^(.*?)\s*\(([^()]*)\)\s*$/s.exec(pesan);
  if (paren) {
    const d = terjemahDetail(paren[2]!);
    return d ? `${paren[1]} (${d})` : paren[1]!.replace(/[:\s]+$/, '');
  }
  const titik = /^(.*?gagal[^:]*):\s+(.+)$/s.exec(pesan);
  if (titik) {
    const d = terjemahDetail(titik[2]!);
    return d ? `${titik[1]} (${d})` : titik[1]!;
  }
  return pesan;
}
const detailPenilai = (pesan: string, kunci: string | null): string => {
  const d = terjemahDetail((kunci ? pesan.replaceAll(kunci, '…') : pesan).replace(/\s+/g, ' ').slice(0, 240));
  return d ? ` (${d})` : '';
};
const bersih = (s: string, kunci: string | null): string => indonesiakan((kunci ? s.replaceAll(kunci, '…') : s).replace(/\s+/g, ' ').slice(0, 240));

/** Anything thrown by a provider helper → an Indonesian Mt2MesinError (key scrubbed). */
function ubahError(e: unknown, kunci: string | null, signal?: AbortSignal): Mt2MesinError {
  if (e instanceof Mt2MesinError) return e;
  if (signal?.aborted) return new Mt2MesinError('Dibatalkan', 'batal');
  if (e instanceof ImageGenError) return new Mt2MesinError(bersih(e.message, kunci), e.kind);
  if (e instanceof AiCallError) return new Mt2MesinError(`Penilai AI gagal${detailPenilai(e.message, kunci)}`, e.cls === 'auth' ? 'key' : e.cls === 'rate_limit' || e.cls === 'billing' ? 'quota' : e.cls === 'refused' ? 'ditolak' : 'lain');
  const nama = e instanceof Error ? e.name : '';
  if (nama === 'TimeoutError' || nama === 'AbortError') return new Mt2MesinError('Penyedia AI terlalu lama menjawab (waktu habis)', 'jaringan');
  return new Mt2MesinError('Mesin AI gagal karena kesalahan yang tidak terduga', 'lain');
}

const gabungSinyal = (signal: AbortSignal | undefined, ms: number): AbortSignal => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));
const dataUri = (b: Mt2Berkas) => `data:${b.mime};base64,${b.bytes.toString('base64')}`;

interface MintaGambar {
  prompt: string;
  acuan: Mt2Berkas[];
  ukuran: Mt2Ukuran;
  signal?: AbortSignal;
}

/**
 * 401 / 403 from 9router has two very different causes. 9router puts "[provider/model] [status]" in front of an
 * answer that came from the AI account behind it; without that prefix the 9router key itself is refused.
 * Seen live 25 Des: Google disabled the account ("violation of Terms of Service") and the team read "Kunci ditolak".
 */
export function tolakan9router(status: number, asli: string, msg: string): string {
  const penyedia = /^\s*\[([a-z0-9_-]+)\/[^\]]+\]/i.exec(asli)?.[1]?.toLowerCase();
  if (!penyedia) return `Kunci 9router ditolak (${msg})`;
  const akun = penyedia === 'antigravity' || penyedia === 'ag' || penyedia.startsWith('gemini') ? 'Akun Google' : penyedia === 'codex' || penyedia === 'cx' || penyedia === 'openai' ? 'Akun ChatGPT' : 'Akun AI';
  if (/TOS_VIOLATION|terms of service|disabled in this account|suspended|deactivated/i.test(asli)) return `${akun} di 9router dinonaktifkan penyedianya karena dianggap melanggar aturan. Pilih mesin gambar lain dan hubungi owner`;
  return `${akun} di 9router ditolak penyedianya (HTTP ${status}). Kunci 9router tidak bermasalah. Pilih mesin gambar lain dan hubungi owner untuk mengecek akunnya`;
}

export function createMt2Mesin(deps: { slots: Mt2SlotStore; imageAi: ImageAiStore; aiStore: AiStore; fetchImpl?: typeof fetch; devEndpoints?: boolean; sleep?: (ms: number) => Promise<void>; now?: () => number }): Mt2MesinAi {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const dev = deps.devEndpoints === true;
  const now = deps.now ?? Date.now;
  /** Fingerprint of a refused key -> until when it goes last. */
  const istirahat = new Map<string, number>();
  const sidik = (m: Mt2SlotMuat) => createHash('sha256').update(`${m.penyedia}\n${m.alamat ?? ''}\n${m.kunci}`).digest('hex');

  async function perlu(slot: Mt2SlotId, nama: string): Promise<Mt2SlotMuat> {
    const m = await deps.slots.muat(slot);
    if (!m) throw new Mt2MesinError(`Kunci ${nama} belum diisi. Isi di menu AI → Motion Transfer — Kunci API.`, 'config');
    return m;
  }

  async function openaiGambar(m: Mt2SlotMuat, i: MintaGambar): Promise<{ bytes: Buffer; model: string }> {
    const base = basisPenyedia('openai', m.endpoint_dev, dev);
    const model = m.model ?? 'gpt-image-1';
    const acuan = i.acuan.slice(0, MAKS_ACUAN_OPENAI);
    const signal = gabungSinyal(i.signal, 300_000);
    let r: Response;
    try {
      if (acuan.length) {
        const form = new FormData();
        form.set('model', model);
        form.set('prompt', i.prompt);
        form.set('size', i.ukuran);
        form.set('n', '1');
        form.set('quality', 'high');
        for (const a of acuan) form.append('image[]', new Blob([new Uint8Array(a.bytes)], { type: a.mime }), a.name);
        r = await fetchImpl(`${base}/v1/images/edits`, { method: 'POST', headers: { authorization: `Bearer ${m.kunci}` }, body: form, signal, redirect: 'error' });
      } else {
        r = await fetchImpl(`${base}/v1/images/generations`, {
          method: 'POST',
          headers: { authorization: `Bearer ${m.kunci}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model, prompt: i.prompt, size: i.ukuran, n: 1, quality: 'high' }),
          signal,
          redirect: 'error',
        });
      }
    } catch (e) {
      if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      const Galat = belumTersambung(e) ? KunciDitolak : Mt2MesinError;
      throw new Galat(`Tidak bisa menghubungi penyedia AI gambar (${e instanceof Error ? e.name : 'error'})`, 'jaringan');
    }
    const body = (await r.json().catch(() => null)) as { data?: { b64_json?: unknown }[]; error?: { message?: unknown } } | null;
    if (!r.ok) {
      const mentah = (typeof body?.error?.message === 'string' ? body.error.message : `HTTP ${r.status}`).replaceAll(m.kunci || '\0', '…').replace(/\s+/g, ' ').slice(0, 140);
      const msg = terjemahDetail(mentah) ?? `HTTP ${r.status}`;
      if (r.status === 401 || r.status === 403) throw new KunciDitolak(`Kunci GPT Image ditolak penyedia (${msg})`, 'key', true);
      if (r.status === 402 || r.status === 429) throw new KunciDitolak(`Kuota / saldo / batas kecepatan penyedia tercapai (${msg})`, 'quota', true);
      if (r.status === 400 && /safety|moderation|policy/i.test(mentah)) throw new Mt2MesinError(`Ditolak aturan penyedia (${msg})`, 'ditolak');
      throw new Mt2MesinError(`Penyedia AI gambar gagal (${msg})`, 'lain');
    }
    const b64 = body?.data?.[0]?.b64_json;
    if (typeof b64 !== 'string' || !b64) throw new Mt2MesinError('Penyedia tidak mengirim gambar', 'lain');
    return { bytes: Buffer.from(b64, 'base64'), model };
  }

  async function sembilanGambar(m: Mt2SlotMuat, i: MintaGambar, google = false): Promise<{ bytes: Buffer; model: string }> {
    const model = m.model ?? (google ? MODEL_NANO_9ROUTER : MODEL_9ROUTER);
    const acuan = i.acuan.slice(0, MAKS_ACUAN_9ROUTER);
    const signal = gabungSinyal(i.signal, MAKS_TUNGGU_GAMBAR_MS);
    let r: Response;
    try {
      r = await fetchImpl(`${m.alamat}/v1/images/generations`, {
        method: 'POST',
        headers: { authorization: `Bearer ${m.kunci}`, 'content-type': 'application/json' },
        // Tested 15 Des: 9router (Codex) ignores `size` and makes 1536x1024 unless the shape is in the prompt.
        body: JSON.stringify({ model, prompt: google ? i.prompt : `${i.prompt}${ARAH_9ROUTER[i.ukuran]}`, size: i.ukuran, n: 1, ...(google ? { aspect_ratio: ratioOf(i.ukuran) } : { quality: 'high' }), ...(acuan.length ? { images: acuan.map(dataUri) } : {}) }),
        signal,
        redirect: 'error',
      });
    } catch (e) {
      if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      const Galat = belumTersambung(e) ? KunciDitolak : Mt2MesinError;
      throw new Galat(`Tidak bisa menghubungi 9router (${e instanceof Error ? e.name : 'error'}). Pastikan 9router menyala di PC itu`, 'jaringan');
    }
    const body = (await r.json().catch(() => null)) as { data?: { b64_json?: unknown; url?: unknown }[]; error?: { message?: unknown } | string } | null;
    if (!r.ok) {
      const err = typeof body?.error === 'string' ? body.error : body?.error?.message;
      const mentah = (typeof err === 'string' ? err : `HTTP ${r.status}`).replaceAll(m.kunci || '\0', '…').replace(/\s+/g, ' ').slice(0, 140);
      const msg = terjemahDetail(mentah) ?? `HTTP ${r.status}`;
      if (r.status === 401 || r.status === 403) throw new KunciDitolak(tolakan9router(r.status, typeof err === 'string' ? err : '', msg), 'key', true);
      if (r.status === 402 || r.status === 429) throw new KunciDitolak(`Kuota / batas kecepatan 9router tercapai (${msg})`, 'quota', true);
      const penuh = typeof err === 'string' ? err : '';
      const takDibuat = ((r.status === 400 || r.status === 404) && MODEL_TAK_ADA.test(penuh)) || takSampai(r.status, penuh);
      const Galat = takDibuat ? KunciDitolak : Mt2MesinError;
      if (google && /no credentials|no active credentials/i.test(mentah)) throw new Mt2MesinError('Akun Google belum tersambung di 9router. Sambungkan di halaman 9router, atau pilih mesin gambar lain', 'config');
      if (/no credentials|model not found|missing model|not supported|unknown model/i.test(mentah)) throw new Galat(`Nama model "${model}" tidak dikenali 9router. ${google ? 'Cek nama model Google di halaman 9router' : `Pakai model Codex, misalnya ${MODEL_9ROUTER}`}`, 'config');
      if (r.status === 400 && /safety|moderation|policy/i.test(mentah)) throw new Mt2MesinError(`Ditolak aturan penyedia (${msg})`, 'ditolak');
      throw new Galat(`9router gagal membuat gambar (${msg})`, 'lain');
    }
    const d = body?.data?.[0];
    if (typeof d?.b64_json === 'string' && d.b64_json) return { bytes: Buffer.from(d.b64_json, 'base64'), model };
    if (typeof d?.url === 'string' && d.url.startsWith('data:image/')) return { bytes: Buffer.from(d.url.slice(d.url.indexOf(',') + 1), 'base64'), model };
    if (typeof d?.url === 'string' && /^https:\/\//.test(d.url)) {
      try {
        const g = await fetchImpl(d.url, { signal: gabungSinyal(i.signal, 120_000), redirect: 'follow' });
        if (g.ok) return { bytes: Buffer.from(await g.arrayBuffer()), model };
      } catch {
        /* jatuh ke pesan di bawah */
      }
    }
    throw new Mt2MesinError('9router tidak mengirim gambar', 'lain');
  }

  async function apimartGambar(m: Mt2SlotMuat, i: MintaGambar): Promise<{ bytes: Buffer; model: string }> {
    // Only the submit (the one POST) decides: once apimart has the job, a later failure may be billed.
    let status = 0;
    let putus = false;
    const intip = (async (url: string | URL | Request, init?: RequestInit) => {
      const kirim = init?.method === 'POST';
      try {
        const r = await fetchImpl(url, init);
        if (kirim) status = r.status;
        return r;
      } catch (e) {
        if (kirim) putus = belumTersambung(e);
        throw e;
      }
    }) as typeof fetch;
    try {
      return await apimartEdit(m.kunci, basisPenyedia('apimart', m.endpoint_dev, dev), m.model ?? 'gpt-image-2', { images: i.acuan, prompt: i.prompt, size: i.ukuran, ...(i.signal ? { signal: i.signal } : {}) }, intip, deps.sleep);
    } catch (e) {
      if (e instanceof ImageGenError && !i.signal?.aborted && (putus || TOLAK_KUNCI.has(status))) throw new KunciDitolak(bersih(e.message, m.kunci), e.kind, !putus);
      throw e;
    }
  }

  async function nanoGambar(m: Mt2SlotMuat, i: MintaGambar): Promise<{ bytes: Buffer; model: string }> {
    const model = m.model ?? 'nano-banana-2.1';
    const acuan = i.acuan.slice(0, MAKS_ACUAN_NANO);
    for (const a of acuan) if (a.bytes.length > MAKS_GAMBAR_BELIAPI) throw new Mt2MesinError(`Gambar acuan "${a.name}" lebih dari 5 MB (batas Nano Banana)`, 'config');
    const body = { model, prompt: i.prompt.slice(0, 4400), ratio: ratioOf(i.ukuran), ...(acuan.length ? { images: acuan.map(dataUri) } : {}) };
    const bytes = await beliapiTask(m.kunci, basisPenyedia('beliapi', m.endpoint_dev, dev), { body, what: `Model ${model}`, maxWaitMs: MAKS_TUNGGU_GAMBAR_MS, ...(i.signal ? { signal: i.signal } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}) }, fetchImpl);
    return { bytes, model };
  }

  return {
    async status(): Promise<Mt2MesinStatus> {
      const siap = async (s: Mt2SlotId) => {
        const v = await deps.slots.view(s);
        return v.asal_kunci !== 'tidak_ada' && v.status !== 'gagal';
      };
      const bermasalah: NonNullable<Mt2MesinStatus['bermasalah']> = [];
      for (const s of ['gpt_image', 'nano_9router', 'motion_control'] as const) if ((await deps.slots.view(s)).status === 'gagal') bermasalah.push(s);
      const h = await deps.slots.hariIni();
      const cadanganSiap = (await deps.slots.rantaiGambar()).some((m) => m.cadangan && !m.cadangan.gagal);
      return { gpt_image: (await siap('gpt_image')) || cadanganSiap, nano_9router: (await deps.slots.view('nano_9router')).status === 'tersambung', nano_banana: await siap('nano_banana'), omni: await siap('omni'), motion_control: await siap('motion_control'), penilai: await siap('penilai'), bermasalah, biaya_hari_ini: { terpakai: h.terpakai, batas: h.batas, mata_uang: 'IDR' } };
    },

    async harga() {
      const [[g], r, n, o, mc] = await Promise.all([deps.slots.rantaiGambar(), deps.slots.muat('nano_9router'), deps.slots.muat('nano_banana'), deps.slots.muat('omni'), deps.slots.muat('motion_control')]);
      return {
        // Owner 15 Des: no price has to be filled in — an empty price counts as Rp 0 (quota runs out = wait for tomorrow).
        per_gambar: { otomatis: g?.harga ?? 0, gpt_image: g?.harga ?? 0, nano_9router: r?.harga ?? 0, nano_banana: n?.harga ?? 0 },
        per_potongan: o?.harga ?? 0,
        per_potongan_mc: mc?.harga ?? 0,
        batas_harian: await deps.slots.batasHarian(),
        catatan_video: o?.catatan ?? null,
      };
    },

    async buatGambar(i) {
      if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      if (i.mesin === 'otomatis') {
        const gagal: Mt2MesinError[] = [];
        for (const mesin of MT2_URUTAN_OTOMATIS) {
          try {
            return await this.buatGambar({ ...i, mesin });
          } catch (e) {
            if (!(e instanceof Mt2MesinError) || e.kind === 'batal') throw e;
            gagal.push(e);
          }
        }
        const [satu, dua] = gagal;
        throw new Mt2MesinError(`GPT Image gagal: ${satu!.message}. Gemini juga gagal: ${dua!.message}`, satu!.kind);
      }
      let rantai = i.mesin === 'gpt_image' ? await deps.slots.rantaiGambar() : [];
      if (!rantai.length) rantai = [await perlu(i.mesin, i.mesin === 'gpt_image' ? 'GPT Image' : i.mesin === 'nano_9router' ? 'Nano Banana 3 (9router)' : 'Nano Banana')];
      const mulai = now();
      // Only GPT Image rests a key: Nano Banana 3 may borrow the same key for another account.
      const gpt = i.mesin === 'gpt_image';
      const dingin = (m: Mt2SlotMuat) => Number(gpt && (istirahat.get(sidik(m)) ?? 0) > mulai);
      const antre = [...rantai].sort((a, b) => dingin(a) - dingin(b));
      for (let n = 0; ; n++) {
        const m = antre[n]!;
        if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
        try {
          const r = i.mesin === 'nano_banana' ? await nanoGambar(m, i) : i.mesin === 'nano_9router' ? await sembilanGambar(m, i, true) : m.penyedia === 'apimart' ? await apimartGambar(m, i) : m.penyedia === '9router' ? await sembilanGambar(m, i) : await openaiGambar(m, i);
          if (gpt) istirahat.delete(sidik(m));
          return { bytes: r.bytes, mime: mimeGambar(r.bytes) ?? 'image/png', model: r.model };
        } catch (e) {
          const galat = ubahError(e, m.kunci, i.signal);
          if (!(galat instanceof KunciDitolak)) throw galat;
          if (galat.kind === 'key' && !i.signal?.aborted) await deps.slots.cekDitolak(m, { fetchImpl, devEndpoints: dev });
          if (gpt && galat.istirahat) istirahat.set(sidik(m), now() + ISTIRAHAT_KUNCI_MS);
          if (n + 1 < antre.length) continue;
          if (n === 0) throw galat;
          throw new Mt2MesinError(`${antre.length} kunci sudah dicoba, semua gagal. Yang terakhir: ${galat.message}`, galat.kind);
        }
      }
    },

    async gerakkan(i) {
      if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      const m = await perlu('omni', 'Omni Flash (video)');
      if (i.gambar.bytes.length > MAKS_GAMBAR_BELIAPI) throw new Mt2MesinError('Gambar awal video lebih dari 5 MB (batas Omni Flash)', 'config');
      const detik = Math.max(1, Math.round(i.durasi_detik));
      const body = { model: m.model ?? VIDEO_MODEL, prompt: `${i.prompt.slice(0, 4300)} Clip length about ${detik} seconds.`, ratio: '9:16', mode: 'sfv', media: [dataUri(i.gambar)] };
      try {
        const bytes = await beliapiTask(
          m.kunci,
          basisPenyedia('beliapi', m.endpoint_dev, dev),
          { body, what: 'OMNI FLASH 1.2', maxWaitMs: MAKS_TUNGGU_VIDEO_MS, ...(i.signal ? { signal: i.signal } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}), ...(i.onStatus ? { onStatus: i.onStatus } : {}) },
          fetchImpl,
        );
        if (bytes.length < 12 || bytes.toString('latin1', 4, 8) !== 'ftyp') throw new Mt2MesinError('beliapi mengirim hasil yang bukan video MP4', 'lain');
        return { bytes, model: m.model ?? VIDEO_MODEL };
      } catch (e) {
        throw ubahError(e, m.kunci, i.signal);
      }
    },

    async gerakPersis(i) {
      if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      const m = await perlu('motion_control', 'Motion Control');
      const base = (m.alamat ?? '').replace(/\/+$/, '');
      if (!/^https:\/\//.test(base) && !(dev && /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(base))) throw new Mt2MesinError('Alamat Motion Control harus https. Periksa di menu AI → Motion Transfer — Kunci API.', 'config');
      const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
      const auth = { authorization: `Bearer ${m.kunci}` };
      const tunggu = async (ms: number) => {
        await sleep(ms);
        if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      };
      const baca = async (r: Response): Promise<Record<string, unknown>> => ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown>;
      const pesanDari = (o: Record<string, unknown>) => (typeof o.error === 'string' ? o.error : typeof o.message === 'string' ? o.message : '').slice(0, 200);
      const panggil = async (url: string, init: RequestInit, ms: number): Promise<Response> => {
        try {
          return await fetchImpl(url, { ...init, signal: gabungSinyal(i.signal, ms), redirect: 'error' });
        } catch {
          if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
          throw new Mt2MesinError('Tidak bisa menghubungi server Motion Control', 'jaringan');
        }
      };
      try {
        const pintu = `${base}/api/v1/${i.cepat ? 'video' : 'mc'}`;
        const isi = i.cepat ? { model: MODEL_CEPAT, image_url: i.gambarUrl, video_url: i.videoUrl, prompt: PERINTAH_CEPAT, aspect_ratio: '9:16', resolution: 720 } : { image_url: i.gambarUrl, video_url: i.videoUrl };
        // 1. Submit (the same key again = the same job, never a second charge). 409 = still being registered.
        let jobId: string | null = null;
        let penuh = 0;
        for (let coba = 0; coba < 8 && !jobId; coba++) {
          const r = await panggil(`${pintu}/generate`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'idempotency-key': i.kunciUlang }, body: JSON.stringify(isi) }, 60_000);
          const o = await baca(r);
          if (r.status === 202 || r.status === 200) {
            jobId = typeof o.job_id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(o.job_id) ? o.job_id : null;
            if (!jobId) throw new Mt2MesinError('Server Motion Control tidak memberi nomor pekerjaan', 'lain');
          } else if (i.cepat && r.status === 503) {
            if (++penuh >= MAKS_COBA_PENUH) throw new Mt2MesinError('Gerak cepat sedang penuh terus. Coba lagi nanti, atau pilih Motion Control biasa.', 'lain');
            coba--;
            i.onStatus?.('gerak cepat sedang penuh, menunggu giliran');
            await tunggu(JEDA_PENUH_MS);
          } else if (r.status === 409 || r.status >= 500) await tunggu(20_000);
          else if (r.status === 401 || r.status === 403) throw new Mt2MesinError('Kunci Motion Control ditolak. Periksa di menu AI → Motion Transfer — Kunci API.', 'key');
          else if (r.status === 402) throw new Mt2MesinError('Kredit Motion Control habis. Isi ulang kredit di penyedia, lalu coba lagi.', 'quota');
          else if (r.status === 429) throw new Mt2MesinError('Batas harian Motion Control tercapai. Coba lagi besok.', 'quota');
          else if (r.status === 400) throw new Mt2MesinError(`Motion Control menolak permintaan: ${terjemahDetail(pesanDari(o)) ?? 'gambar atau video tidak bisa dipakai'}`, 'ditolak');
          else throw new Mt2MesinError(`Server Motion Control menjawab HTTP ${r.status}`, 'lain');
        }
        if (!jobId) throw new Mt2MesinError('Server Motion Control belum menerima pekerjaan ini. Coba lagi sebentar.', 'jaringan');
        i.onJob?.(jobId);
        // 2. Wait: every 15 s until completed / failed (provider limit 180 minutes).
        const mulai = Date.now();
        let gagalJaringan = 0;
        for (;;) {
          if (Date.now() - mulai > MAKS_TUNGGU_MC_MS) throw new Mt2MesinError('Motion Control kelamaan (lebih dari 3 jam). Coba lagi nanti.', 'lain');
          let r: Response;
          try {
            r = await panggil(`${pintu}/status/${encodeURIComponent(jobId)}`, { headers: auth }, 30_000);
          } catch (e) {
            if (e instanceof Mt2MesinError && e.kind === 'batal') throw e;
            if (++gagalJaringan > 20) throw e;
            await tunggu(JEDA_CEK_MC_MS);
            continue;
          }
          gagalJaringan = 0;
          const o = await baca(r);
          if (r.status === 404) throw new Mt2MesinError('Pekerjaan Motion Control ini tidak dikenal lagi oleh penyedia. Buat ulang potongan ini.', 'lain');
          if (r.status === 401 || r.status === 403) throw new Mt2MesinError('Kunci Motion Control ditolak saat mengecek hasil.', 'key');
          if (r.ok && o.status === 'completed') {
            const url = typeof o.result_url === 'string' ? o.result_url : '';
            if (!/^https:\/\//.test(url) && !(dev && url.startsWith(base))) throw new Mt2MesinError('Motion Control selesai tapi tidak memberi alamat video', 'lain');
            const g = await panggil(url, {}, 10 * 60_000);
            if (!g.ok) throw new Mt2MesinError(`Video hasil Motion Control tidak bisa diunduh (HTTP ${g.status})`, 'lain');
            const bytes = Buffer.from(await g.arrayBuffer());
            if (bytes.length > MAKS_HASIL_MC_BYTES) throw new Mt2MesinError('Video hasil Motion Control terlalu besar', 'lain');
            if (bytes.length < 12 || bytes.toString('latin1', 4, 8) !== 'ftyp') throw new Mt2MesinError('Motion Control mengirim hasil yang bukan video MP4', 'lain');
            return { bytes, model: i.cepat ? MODEL_CEPAT : (m.model ?? 'motion-control') };
          }
          if (r.ok && o.status === 'failed') throw new Mt2MesinError(alasanMc(typeof o.error === 'string' ? o.error : ''), 'ditolak');
          if (r.ok) {
            const t = teksProsesMc(o, i.cepat ? 'gerak cepat' : 'Motion Control');
            if (t) i.onStatus?.(t);
          }
          await tunggu(JEDA_CEK_MC_MS);
        }
      } catch (e) {
        if (e instanceof Mt2MesinError && e.kind === 'key') await deps.slots.cekDitolak(m, { fetchImpl, devEndpoints: dev });
        throw ubahError(e, m.kunci, i.signal);
      }
    },

    async penilai(i) {
      const m = await deps.slots.muat('penilai');
      if (!m?.target) return null;
      if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      try {
        const r = await completeJson(
          m.target,
          {
            system: 'Kamu penilai mutu video iklan fashion pendek. Jawab dengan satu objek JSON saja: {"skor": bilangan bulat 0-100, "alasan": satu kalimat singkat bahasa Indonesia}.',
            user: `${i.konteks.slice(0, 3000)}\n\nBanyak frame yang sudah diukur di komputer: ${i.frames.length}. Beri skor mutu keseluruhan berdasarkan ukuran di atas.`,
            max_output_tokens: 300,
          },
          gabungSinyal(i.signal, 60_000),
          fetchImpl,
        );
        const o = parseJsonObject(r.text);
        const skor = typeof o.skor === 'number' ? o.skor : Number(o.skor);
        if (!Number.isFinite(skor)) throw new Mt2MesinError('Penilai AI tidak memberi skor yang bisa dibaca', 'lain');
        return { skor: Math.max(0, Math.min(100, Math.round(skor))), alasan: typeof o.alasan === 'string' ? o.alasan.slice(0, 200) : '' };
      } catch (e) {
        throw ubahError(e, m.kunci || null, i.signal);
      }
    },
  };
}
