import { AiCallError, completeJson, parseJsonObject } from '../ai/adapters.js';
import { ImageGenError, type ImageAiStore, apimartEdit, beliapiTask, ratioOf } from '../ai/imageAi.js';
import type { AiStore } from '../ai/store.js';
import { VIDEO_MODEL } from '../ai/videoAi.js';
import { type Mt2Berkas, type Mt2MesinAi, Mt2MesinError, type Mt2MesinStatus, type Mt2SlotId, type Mt2Ukuran } from './kontrak.js';
import { mimeGambar } from './simpan.js';
import { type Mt2SlotMuat, type Mt2SlotStore, basisPenyedia } from './slot.js';

/**
 * Motion Transfer v2 AI engines behind the slots (team kunci-karakter-lokasi; DESAIN-TEKNIS §6).
 * - buatGambar gpt_image: OpenAI images/edits (multipart, all references; no reference = images/generations)
 *   or apimart (ai/imageAi.ts apimartEdit) — model from the slot, default gpt-image-1 / gpt-image-2.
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
const MAKS_GAMBAR_BELIAPI = 5 * 1024 * 1024;
const MAKS_TUNGGU_GAMBAR_MS = 15 * 60_000;
const MAKS_TUNGGU_VIDEO_MS = 20 * 60_000;

const bersih = (s: string, kunci: string | null): string => (kunci ? s.replaceAll(kunci, '…') : s).replace(/\s+/g, ' ').slice(0, 240);

/** Anything thrown by a provider helper → an Indonesian Mt2MesinError (key scrubbed). */
function ubahError(e: unknown, kunci: string | null, signal?: AbortSignal): Mt2MesinError {
  if (e instanceof Mt2MesinError) return e;
  if (signal?.aborted) return new Mt2MesinError('Dibatalkan', 'batal');
  if (e instanceof ImageGenError) return new Mt2MesinError(bersih(e.message, kunci), e.kind);
  if (e instanceof AiCallError) return new Mt2MesinError(`Penilai AI gagal (${bersih(e.message, kunci)})`, e.cls === 'auth' ? 'key' : e.cls === 'rate_limit' || e.cls === 'billing' ? 'quota' : e.cls === 'refused' ? 'ditolak' : 'lain');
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

export function createMt2Mesin(deps: { slots: Mt2SlotStore; imageAi: ImageAiStore; aiStore: AiStore; fetchImpl?: typeof fetch; devEndpoints?: boolean; sleep?: (ms: number) => Promise<void> }): Mt2MesinAi {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const dev = deps.devEndpoints === true;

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
      throw new Mt2MesinError(`Tidak bisa menghubungi penyedia AI gambar (${e instanceof Error ? e.name : 'error'})`, 'jaringan');
    }
    const body = (await r.json().catch(() => null)) as { data?: { b64_json?: unknown }[]; error?: { message?: unknown } } | null;
    if (!r.ok) {
      const msg = bersih(typeof body?.error?.message === 'string' ? body.error.message : `HTTP ${r.status}`, m.kunci).slice(0, 140);
      if (r.status === 401 || r.status === 403) throw new Mt2MesinError(`Kunci GPT Image ditolak penyedia (${msg})`, 'key');
      if (r.status === 402 || r.status === 429) throw new Mt2MesinError(`Kuota / saldo / batas kecepatan penyedia tercapai (${msg})`, 'quota');
      if (r.status === 400 && /safety|moderation|policy/i.test(msg)) throw new Mt2MesinError(`Ditolak aturan penyedia (${msg})`, 'ditolak');
      throw new Mt2MesinError(`Penyedia AI gambar gagal (${msg})`, 'lain');
    }
    const b64 = body?.data?.[0]?.b64_json;
    if (typeof b64 !== 'string' || !b64) throw new Mt2MesinError('Penyedia tidak mengirim gambar', 'lain');
    return { bytes: Buffer.from(b64, 'base64'), model };
  }

  const apimartGambar = (m: Mt2SlotMuat, i: MintaGambar) =>
    apimartEdit(m.kunci, basisPenyedia('apimart', m.endpoint_dev, dev), m.model ?? 'gpt-image-2', { images: i.acuan, prompt: i.prompt, size: i.ukuran, ...(i.signal ? { signal: i.signal } : {}) }, fetchImpl, deps.sleep);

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
      const h = await deps.slots.hariIni();
      return { gpt_image: await siap('gpt_image'), nano_banana: await siap('nano_banana'), omni: await siap('omni'), penilai: await siap('penilai'), biaya_hari_ini: { terpakai: h.terpakai, batas: h.batas, mata_uang: 'IDR' } };
    },

    async harga() {
      const [g, n, o] = await Promise.all([deps.slots.muat('gpt_image'), deps.slots.muat('nano_banana'), deps.slots.muat('omni')]);
      return {
        per_gambar: { gpt_image: g?.harga ?? null, nano_banana: n?.harga ?? null },
        per_potongan: o?.harga ?? null,
        batas_harian: await deps.slots.batasHarian(),
        catatan_video: o?.catatan ?? null,
      };
    },

    async buatGambar(i) {
      if (i.signal?.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
      const m = await perlu(i.mesin, i.mesin === 'gpt_image' ? 'GPT Image' : 'Nano Banana');
      try {
        const r = i.mesin === 'nano_banana' ? await nanoGambar(m, i) : m.penyedia === 'apimart' ? await apimartGambar(m, i) : await openaiGambar(m, i);
        return { bytes: r.bytes, mime: mimeGambar(r.bytes) ?? 'image/png', model: r.model };
      } catch (e) {
        throw ubahError(e, m.kunci, i.signal);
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
