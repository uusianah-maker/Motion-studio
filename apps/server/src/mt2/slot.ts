import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Route } from '../app.js';
import { AiCallError, type CallTarget, PROVIDERS, listModels } from '../ai/adapters.js';
import { type ImageAiStore, IMAGE_PROVIDERS, apimartImageModel, modelOf, newestImageModel, providerFromKey } from '../ai/imageAi.js';
import { type AiStore, type Connection, providerBase } from '../ai/store.js';
import { RESELLER, type TujuanId, urutanCoba, urutanModel } from '../ai/tempel.js';
import { ApiError } from '../errors.js';
import { readJsonBody } from '../http.js';
import { onlyKeys } from '../routes.js';
import { type SecretBox, createSecretBox, loadSecretKey } from '../secrets.js';
import { terpakaiHariIniFile } from './biaya.js';
import { MT2_MAKS_CADANGAN, MT2_SLOT, type Mt2CadanganAtur, type Mt2CadanganBaru, type Mt2KunciCadangan, type Mt2SlotAtur, type Mt2SlotDaftar, type Mt2SlotId, type Mt2SlotView } from './kontrak.js';

/**
 * Motion Transfer v2 AI key slots (team kunci-karakter-lokasi; PRD §7, DESAIN-TEKNIS §6).
 * Four slots — gpt_image, nano_banana, omni, penilai — each "tempel kunci, otomatis dites", sealed with
 * the server secret box like ai/imageAi.ts (`sealed_key` + `key_hint` = last 4 chars only) in
 * `<stateDir>/mt2-slot.json`. An empty slot BORROWS the existing key (asal_kunci 'pinjam'):
 * gpt_image ← "AI gambar" when its provider is openai/apimart; nano_banana/omni ← "AI gambar" when beliapi
 * (and omni ← nano_banana's own key); penilai ← the text connection of "Tempel API key" (ai/store.ts).
 * The existing "AI gambar" / "Tempel API key" screens and files are never changed by this module.
 * The connection test only lists models / checks the account: it never makes a picture or a video.
 *
 * FROZEN for index.ts: `openMt2Slot`, `mt2SlotRoutes` signatures and the members below. The team may
 * ADD members to Mt2SlotStore.
 */

/** The key + settings a slot resolves to (own or borrowed). Server side only: carries the plain key. */
export interface Mt2SlotMuat {
  slot: Mt2SlotId;
  kunci: string;
  asal: 'sendiri' | 'pinjam';
  /** Last 4 characters as "…abcd" (what the owner may see). */
  hint: string | null;
  /** openai | apimart | beliapi (picture / video slots); the text provider id for an own-key judge. */
  penyedia: string;
  model: string | null;
  harga: number | null;
  catatan: string | null;
  /** Loopback address of "AI gambar" (tests / dev only; used when devEndpoints is on). */
  endpoint_dev: string | null;
  /** gpt_image with penyedia '9router' / motion_control: the API address (no trailing slash, no /v1). */
  alamat?: string;
  /** Judge slot only: where and how to call the text model. */
  target?: CallTarget;
  /** Judge slot only: shown name of the text provider / connection. */
  label?: string;
  /** Set on a spare 9router key; `gagal` = its last connection test failed. */
  cadangan?: { id: string; gagal: boolean };
}

export interface Mt2SlotStore {
  /** What the owner sees of every slot (never a key). */
  lihat(): Promise<Mt2SlotView[]>;
  /** The key to use for a slot (own or borrowed); null = none. Server-side only, never logged. */
  kunciUntuk(slot: Mt2SlotId): Promise<string | null>;
  /** Daily cap (IDR) over all MT2 engines; null = none. */
  batasHarian(): Promise<number | null>;
  /** Cap (IDR) for one approved run; null = none. */
  batasPermintaan(): Promise<number | null>;
  flush(): Promise<void>;
  /** Key + settings of one slot for an engine call; null = slot has no usable key. */
  muat(slot: Mt2SlotId): Promise<Mt2SlotMuat | null>;
  /** Spend today (IDR) + the cap, for the owner screen and the header pills. */
  hariIni(): Promise<{ terpakai: number; batas: number | null }>;
  setBatas(n: number | null): Promise<void>;
  setBatasPermintaan(n: number | null): Promise<void>;
  /** Paste (or clear with null) the key of a slot; the stored test result is dropped. */
  setKunci(slot: Mt2SlotId, key: string | null): Promise<void>;
  atur(slot: Mt2SlotId, a: Mt2SlotAtur): Promise<void>;
  /** Run the light connection test (nothing is generated) and remember the result. */
  tes(slot: Mt2SlotId, opts?: { fetchImpl?: typeof fetch; devEndpoints?: boolean }): Promise<Mt2SlotView>;
  view(slot: Mt2SlotId): Promise<Mt2SlotView>;
  /** Is there a text connection ("Tempel API key") with this id? */
  punyaSambungan(id: string): boolean;
  /** GPT Image keys in the order they are tried: the main one (if usable), then the active spares. Server side only. */
  rantaiGambar(): Promise<Mt2SlotMuat[]>;
  /** Spare keys as the owner sees them (never a key). */
  cadangan(): Mt2KunciCadangan[];
  /** Ids of the spares that hold the same key as the main GPT Image slot. */
  cadanganSamaUtama(): Promise<Set<string>>;
  /** Returns the new id. */
  tambahCadangan(b: Mt2CadanganBaru): Promise<string>;
  /** true = the key or address changed, so it should be tested again. */
  aturCadangan(id: string, a: Mt2CadanganAtur): Promise<boolean>;
  tesCadangan(id: string, opts?: { fetchImpl?: typeof fetch }): Promise<void>;
  hapusCadangan(id: string): Promise<void>;
  /**
   * A key was refused while making something: run the free test again and, if it is really refused, mark every slot and
   * spare with that key as failed, so the screen stops saying "tersambung". Never throws.
   */
  cekDitolak(m: Mt2SlotMuat, opts?: { fetchImpl?: typeof fetch; devEndpoints?: boolean }): Promise<void>;
}

interface SlotData {
  penyedia: string | null;
  model: string | null;
  /** Model the connection test saw (used when `model` is empty). */
  model_terdeteksi: string | null;
  /** penilai with an own key: which text provider the key belongs to. */
  tujuan: string | null;
  harga: number | null;
  catatan: string | null;
  /** gpt_image + 9router: router address chosen by the owner (null = ALAMAT_9ROUTER). */
  alamat: string | null;
  sealed_key: string | null;
  key_hint: string | null;
  last_test: { at: number; ok: boolean; message: string } | null;
}
interface CadanganData {
  id: string;
  nama: string;
  alamat: string;
  model: string;
  sealed_key: string;
  key_hint: string;
  aktif: boolean;
  last_test: SlotData['last_test'];
}
interface FileShape {
  version: 1;
  cadangan: CadanganData[];
  batas_harian: number | null;
  batas_permintaan: number | null;
  slots: Record<Mt2SlotId, SlotData>;
  updated_at: number;
}
const SLOT_KOSONG = (): SlotData => ({ penyedia: null, model: null, model_terdeteksi: null, tujuan: null, harga: null, catatan: null, alamat: null, sealed_key: null, key_hint: null, last_test: null });
const KOSONG = (): FileShape => ({ version: 1, cadangan: [], batas_harian: null, batas_permintaan: null, slots: { gpt_image: SLOT_KOSONG(), nano_9router: SLOT_KOSONG(), nano_banana: SLOT_KOSONG(), omni: SLOT_KOSONG(), motion_control: SLOT_KOSONG(), penilai: SLOT_KOSONG() }, updated_at: 0 });
const aadOf = (slot: Mt2SlotId) => `mt2-slot/${slot}`;
const LOOPBACK_RE = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?(\/[A-Za-z0-9._~/-]*)?$/;
const bad = (msg: string) => new ApiError(422, 'EDIT_INVALID', msg);
const aadCadangan = (id: string) => `mt2-slot/cadangan/${id}`;

/** 9router (local AI router, e.g. Codex subscription): default address on this PC + default picture model. */
export const ALAMAT_9ROUTER = 'http://127.0.0.1:20128';
export const MODEL_9ROUTER = 'cx/gpt-image-2';
/** Google's Nano Banana through 9router (owner 22 Des); "ag" = the Antigravity account signed in there. */
export const MODEL_NANO_9ROUTER = 'ag/gemini-nano-banana-3';
/** Motion Control (owner 15 Des): alatkreator / Aden Studio API. */
export const ALAMAT_MC = 'https://api.alatkreator.com';
export const MODEL_MC = 'motion-control';

/** Hosts a Motion Control key may be sent to (alatkreator moved to adenlabs.id; both and their sub-domains). */
const HOST_MC_RE = /(^|\.)(alatkreator\.com|adenlabs\.id)$/i;
/**
 * Owner-pasted Motion Control address → https origin, or null when it is not an alatkreator / adenlabs address.
 * A paste glued onto old text ("https://ahttps://api.alatkreator.com/api/v1/mc/generate", seen live 17 Des)
 * is read from its LAST "https://", so the real address wins.
 */
export function rapikanAlamatMc(x: string): string | null {
  const t = x.trim();
  const i = t.toLowerCase().lastIndexOf('https://');
  if (i < 0) return null;
  try {
    const u = new URL(t.slice(i));
    return u.protocol === 'https:' && !u.username && !u.password && HOST_MC_RE.test(u.hostname) ? u.origin : null;
  } catch {
    return null;
  }
}
/** Stored address, healed: anything that is not a valid Motion Control address falls back to ALAMAT_MC. */
const alamatMcDipakai = (x: string | null | undefined): string => (x ? rapikanAlamatMc(x) : null) ?? ALAMAT_MC;
const PRIVAT_RE = /^(127\.\d+\.\d+\.\d+|localhost|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;
/**
 * Owner-typed 9router address → normalised base ("http://host:port", no /v1, no trailing slash), or null when not allowed.
 * http only for this PC / the office network; any other host must be https. No user:pass, query or fragment.
 */
export function rapikanAlamat(x: string): string | null {
  let u: URL;
  try {
    u = new URL(x.trim());
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash) return null;
  if (u.protocol === 'http:') {
    if (!PRIVAT_RE.test(u.hostname)) return null;
  } else if (u.protocol !== 'https:') return null;
  const jalur = u.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
  return `${u.protocol}//${u.host}${jalur}`;
}

/** Address a key may be sent to: the provider's official host (tests / dev: this PC's loopback). */
export const basisPenyedia = (penyedia: string, endpointDev: string | null, dev: boolean): string => {
  if (dev && endpointDev && LOOPBACK_RE.test(endpointDev)) return endpointDev.replace(/\/+$/, '');
  const p = (IMAGE_PROVIDERS as Record<string, { base: string | null }>)[penyedia];
  if (!p?.base) throw new ApiError(422, 'EDIT_INVALID', 'Penyedia belum dikenal');
  return p.base;
};

const MODEL_BAWAAN: Record<Exclude<Mt2SlotId, 'penilai'>, (penyedia: string) => string> = {
  gpt_image: (p) => (p === 'apimart' ? 'gpt-image-2' : 'gpt-image-1'),
  nano_9router: () => MODEL_NANO_9ROUTER,
  nano_banana: () => 'nano-banana-2.1',
  omni: () => 'omni-1.2',
  motion_control: () => MODEL_MC,
};

const tujuanTarget = (id: TujuanId, key: string, model: string): CallTarget =>
  id === 'apimart' ? { provider: 'openai_compatible', base_url: RESELLER.apimart.base, model, api_key: key } : { provider: id, base_url: PROVIDERS[id].base_url!, model, api_key: key };
const tujuanLabel = (id: TujuanId) => (id === 'apimart' ? RESELLER.apimart.label : PROVIDERS[id].label);
const hint = (k: string) => `…${k.slice(-4)}`;

export async function openMt2Slot(opts: { stateDir: string; secretKeyEnv: string | undefined; imageAi: ImageAiStore; aiStore: AiStore; now?: () => number }): Promise<Mt2SlotStore> {
  const now = opts.now ?? Date.now;
  const file = path.join(opts.stateDir, 'mt2-slot.json');
  let box: SecretBox | null = null;
  const getBox = async () => (box ??= createSecretBox((await loadSecretKey(opts.secretKeyEnv, opts.stateDir)).key));
  let data = KOSONG();
  try {
    const parsed = JSON.parse(await fsp.readFile(file, 'utf8')) as Partial<FileShape>;
    if (parsed.version !== 1) throw new Error('bad');
    data = { ...KOSONG(), batas_harian: typeof parsed.batas_harian === 'number' ? parsed.batas_harian : null, batas_permintaan: typeof parsed.batas_permintaan === 'number' ? parsed.batas_permintaan : null, updated_at: parsed.updated_at ?? 0 };
    for (const s of MT2_SLOT) data.slots[s] = { ...SLOT_KOSONG(), ...(parsed.slots?.[s] ?? {}) };
    // Fail closed: a key sealed with another server key is unusable (never silently dropped).
    for (const s of MT2_SLOT) if (data.slots[s].sealed_key) (await getBox()).open(data.slots[s].sealed_key!, aadOf(s));
    data.cadangan = Array.isArray(parsed.cadangan) ? parsed.cadangan : [];
    for (const c of data.cadangan) (await getBox()).open(c.sealed_key, aadCadangan(c.id));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Kunci API Motion Transfer tidak bisa dibuka (${file}): file rusak atau kunci enkripsi berbeda`);
  }

  let writing: Promise<void> = Promise.resolve();
  const save = () => {
    data.updated_at = now();
    const snapshot = JSON.stringify(data, null, 2);
    const w = writing.then(async () => {
      await fsp.mkdir(opts.stateDir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
      await fsp.writeFile(tmp, snapshot, { mode: 0o600 });
      await fsp.rename(tmp, file);
    });
    writing = w.catch(() => undefined);
    return w;
  };

  const ownKey = async (slot: Mt2SlotId): Promise<string | null> => {
    const s = data.slots[slot];
    return s.sealed_key ? (await getBox()).open(s.sealed_key, aadOf(slot)) : null;
  };

  /** "AI gambar" as a lender: its key + provider when they fit what the slot needs. */
  const imageAiKey = async (fit: (p: string) => boolean) => {
    const key = await opts.imageAi.keyOf().catch(() => null);
    if (!key) return null;
    const raw = opts.imageAi.raw();
    const provider = raw.provider ?? providerFromKey(key);
    if (!provider || !fit(provider)) return null;
    return { key, provider, model: modelOf({ provider, model: raw.model, model_terdeteksi: raw.model_terdeteksi }), hint: raw.key_hint ? hint(raw.key_hint) : null, harga: raw.budget.currency === 'IDR' ? raw.harga_per_gambar : null, endpoint: raw.endpoint };
  };

  /** Text connection of "Tempel API key" the judge may borrow: the chosen one, else the best enabled one. */
  const sambunganTeks = (): Connection | null => {
    const pilih = data.slots.penilai.penyedia;
    const ok = (c: Connection) => c.enabled && c.capabilities.includes('planner') && (!!c.sealed_key || c.provider === 'openai_compatible') && c.status !== 'needs_admin';
    if (pilih) {
      const c = opts.aiStore.find(pilih);
      return c && ok(c) ? c : null;
    }
    return [...opts.aiStore.connections()].filter(ok).sort((a, b) => a.priority - b.priority || a.created_at - b.created_at)[0] ?? null;
  };

  const muat = async (slot: Mt2SlotId): Promise<Mt2SlotMuat | null> => {
    const s = data.slots[slot];
    const dasar = { slot, harga: s.harga, catatan: s.catatan, endpoint_dev: null };
    const own = await ownKey(slot);

    if (slot === 'penilai') {
      if (own && s.tujuan) {
        const model = s.model || s.model_terdeteksi;
        if (!model) return null;
        return { ...dasar, kunci: own, asal: 'sendiri', hint: s.key_hint, penyedia: s.tujuan, model, target: tujuanTarget(s.tujuan as TujuanId, own, model), label: tujuanLabel(s.tujuan as TujuanId) };
      }
      const c = sambunganTeks();
      if (!c) return null;
      const k = (await opts.aiStore.keyOf(c)) ?? '';
      const model = s.model || c.model;
      return { ...dasar, kunci: k, asal: 'pinjam', hint: c.key_hint, penyedia: c.provider, model, target: { provider: c.provider, model, base_url: providerBase(c) ?? '', api_key: k || null }, label: c.label };
    }

    if (slot === 'motion_control') return own ? { ...dasar, kunci: own, asal: 'sendiri', hint: s.key_hint, penyedia: 'alatkreator', model: MODEL_MC, alamat: alamatMcDipakai(s.alamat) } : null;
    if (slot === 'nano_9router') {
      // One 9router serves both picture slots: without its own key / address this slot uses those of GPT Image.
      const g = data.slots.gpt_image.penyedia === '9router' ? data.slots.gpt_image : null;
      const kunci = own ?? (g ? await ownKey('gpt_image') : null);
      if (!kunci) return null;
      return { ...dasar, kunci, asal: own ? 'sendiri' : 'pinjam', hint: own ? s.key_hint : g!.key_hint, penyedia: '9router', model: s.model?.includes('/') ? s.model : MODEL_NANO_9ROUTER, alamat: s.alamat ?? g?.alamat ?? ALAMAT_9ROUTER };
    }
    if (own) {
      const penyedia = slot === 'gpt_image' ? (s.penyedia ?? providerFromKey(own) ?? 'apimart') : 'beliapi';
      // A model name without "provider/" (e.g. gpt-image-2 left from OpenAI/apimart) is refused by 9router
      // with "No credentials for provider: openai" (seen live 15 Des): use the Codex default instead.
      if (slot === 'gpt_image' && penyedia === '9router') return { ...dasar, kunci: own, asal: 'sendiri', hint: s.key_hint, penyedia, model: s.model?.includes('/') ? s.model : MODEL_9ROUTER, alamat: s.alamat ?? ALAMAT_9ROUTER };
      if (slot === 'gpt_image' && penyedia !== 'openai' && penyedia !== 'apimart') return null;
      return { ...dasar, kunci: own, asal: 'sendiri', hint: s.key_hint, penyedia, model: s.model || s.model_terdeteksi || MODEL_BAWAAN[slot](penyedia) };
    }
    if (slot === 'omni') {
      const nano = await ownKey('nano_banana');
      if (nano) return { ...dasar, kunci: nano, asal: 'pinjam', hint: data.slots.nano_banana.key_hint, penyedia: 'beliapi', model: s.model || MODEL_BAWAAN.omni('beliapi') };
    }
    const cocok = slot === 'gpt_image' ? (p: string) => (p === 'openai' || p === 'apimart') && (!s.penyedia || s.penyedia === p) : (p: string) => p === 'beliapi';
    const pinjam = await imageAiKey(cocok);
    if (!pinjam) return null;
    const model = s.model || (slot === 'omni' ? MODEL_BAWAAN.omni('beliapi') : (pinjam.model ?? MODEL_BAWAAN[slot](pinjam.provider)));
    return { ...dasar, kunci: pinjam.key, asal: 'pinjam', hint: pinjam.hint, penyedia: pinjam.provider, model, harga: s.harga ?? (slot === 'omni' ? null : pinjam.harga), endpoint_dev: pinjam.endpoint };
  };

  const buatView = async (slot: Mt2SlotId): Promise<Mt2SlotView> => {
    const s = data.slots[slot];
    const m = await muat(slot);
    let status: Mt2SlotView['status'] = 'belum_diisi';
    let pesan: string | null = null;
    if (m) {
      const lend = m.asal === 'pinjam' && slot !== 'penilai' && slot !== 'omni' && slot !== 'nano_9router' ? opts.imageAi.raw().last_test : null;
      if (s.last_test) {
        status = s.last_test.ok ? 'tersambung' : 'gagal';
        pesan = s.last_test.message;
      } else if (lend) {
        status = lend.ok ? 'tersambung' : 'gagal';
        pesan = lend.message;
      } else if (m.asal === 'pinjam' && slot === 'penilai') {
        const c = sambunganTeks();
        status = c?.status === 'ok' ? 'tersambung' : c?.status === 'error' ? 'gagal' : 'belum_dites';
        pesan = c?.last_error ? 'Koneksi teks ini sedang bermasalah (lihat menu AI → Tempel API key)' : null;
      } else status = 'belum_dites';
    }
    return {
      slot,
      penyedia: slot === 'penilai' ? (m?.label ?? null) : (m?.penyedia ?? s.penyedia),
      model: m?.model ?? s.model,
      key_hint: m?.hint ?? null,
      asal_kunci: m ? m.asal : 'tidak_ada',
      status,
      pesan,
      dites_at: s.last_test?.at ?? null,
      harga: m?.harga ?? s.harga,
      catatan: s.catatan,
      alamat: slot === 'nano_9router' ? (m?.alamat ?? s.alamat ?? ALAMAT_9ROUTER) : slot === 'gpt_image' && s.penyedia === '9router' ? (s.alamat ?? ALAMAT_9ROUTER) : slot === 'motion_control' ? alamatMcDipakai(s.alamat) : null,
    };
  };

  async function jalankanTes(slot: Mt2SlotId, m: Mt2SlotMuat, fetchImpl: typeof fetch, dev: boolean): Promise<{ ok: boolean; message: string; model?: string; ditolak?: true }> {
    const timeout = () => AbortSignal.timeout(15_000);
    try {
      if (slot === 'penilai') {
        const t = m.target!;
        const ids = await listModels({ provider: t.provider, base_url: t.base_url, api_key: t.api_key }, timeout(), fetchImpl);
        return { ok: true, message: ids.length ? `Koneksi berhasil (${ids.length} model terbaca)` : 'Koneksi berhasil' };
      }
      if (slot === 'motion_control') {
        // Free check: the credit balance (nothing is made).
        const r = await fetchImpl(`${m.alamat}/api/v1/balance`, { headers: { authorization: `Bearer ${m.kunci}` }, signal: timeout(), redirect: 'error' });
        if (r.status === 401 || r.status === 403) return { ok: false, ditolak: true, message: `Kunci Motion Control ditolak (HTTP ${r.status})` };
        if (r.status === 404) return { ok: false, message: 'Alamat itu bukan server Motion Control (jalur saldo tidak ada)' };
        if (!r.ok) return { ok: false, message: `Server Motion Control menjawab HTTP ${r.status}` };
        const o = ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown>;
        const saldo = [o.balance, o.credits, o.credit, o.saldo].find((x) => typeof x === 'number' && Number.isFinite(x)) as number | undefined;
        return { ok: true, message: saldo !== undefined ? `Koneksi Motion Control berhasil · saldo ${saldo} kredit` : 'Koneksi Motion Control berhasil' };
      }
      if (m.penyedia === '9router') {
        // 9router lists models without a key, so check the key on the picture door with an empty request:
        // a wrong key is refused first (401/403); a right key gets "isi kurang" (400/422). Nothing is made.
        const r = await fetchImpl(`${m.alamat}/v1/images/generations`, { method: 'POST', headers: { authorization: `Bearer ${m.kunci}`, 'content-type': 'application/json' }, body: '{}', signal: timeout(), redirect: 'error' });
        if (r.status === 401 || r.status === 403) return { ok: false, ditolak: true, message: `Kunci ditolak 9router (HTTP ${r.status})` };
        if (r.status === 404) return { ok: false, message: 'Alamat itu bukan 9router (jalur gambar tidak ada)' };
        if (r.status >= 500 && r.status !== 501) return { ok: false, message: `9router menjawab HTTP ${r.status}` };
        if (slot === 'nano_9router' || m.model?.startsWith('ag/')) {
          // The key is right, but pictures need the Google account too: 9router lists only the models of signed-in accounts.
          const awalan = `${m.model!.split('/')[0]}/`;
          const l = await fetchImpl(`${m.alamat}/v1/models/image`, { headers: { authorization: `Bearer ${m.kunci}` }, signal: timeout(), redirect: 'error' });
          const isi = l.ok ? ((await l.json().catch(() => null)) as { data?: { id?: unknown }[] } | null) : null;
          if (Array.isArray(isi?.data) && !isi.data.some((x) => typeof x?.id === 'string' && x.id.startsWith(awalan))) return { ok: false, message: `Kunci 9router benar, tapi akun Google (${awalan.slice(0, -1)}) belum tersambung di 9router. Sambungkan dulu di halaman 9router, lalu klik Tes` };
        }
        return { ok: true, message: `Koneksi 9router berhasil · model gambar: ${m.model}` };
      }
      const base = basisPenyedia(m.penyedia, m.endpoint_dev, dev);
      const r = await fetchImpl(`${base}/v1/models`, { headers: { authorization: `Bearer ${m.kunci}` }, signal: timeout(), redirect: 'error' });
      if (r.status === 401 || r.status === 403) return { ok: false, ditolak: true, message: `Kunci ditolak penyedia (HTTP ${r.status})` };
      if (!r.ok) return { ok: false, message: `Penyedia menjawab HTTP ${r.status}` };
      const list = (await r.json().catch(() => null)) as { data?: { id?: unknown }[]; models?: unknown[] } | null;
      const ids = (list?.data ?? (Array.isArray(list?.models) ? (list!.models as { id?: unknown }[]) : [])).map((x) => (typeof x === 'string' ? x : typeof x?.id === 'string' ? x.id : '')).filter(Boolean);
      if (m.penyedia === 'beliapi') {
        const cari = slot === 'omni' ? /omni/i : /nano-banana|kein_image/;
        const hit = ids.find((x) => cari.test(x)) ?? null;
        if (!ids.length) return { ok: true, message: 'Koneksi berhasil' };
        return hit ? { ok: true, message: `Koneksi berhasil · model: ${hit}` } : { ok: false, message: `Kunci beliapi benar, tapi model ${slot === 'omni' ? 'video (Omni)' : 'gambar (Nano Banana)'} belum aktif di akun ini` };
      }
      if (m.penyedia === 'apimart') {
        const hit = apimartImageModel(ids);
        return hit ? { ok: true, message: `Koneksi berhasil · model gambar: ${hit}`, model: hit } : { ok: false, message: 'Kunci apimart benar, tapi belum diizinkan memakai model gambar (aktifkan gpt-image-2 untuk kunci ini di apimart.ai)' };
      }
      const hit = newestImageModel(ids);
      return { ok: true, message: hit ? `Koneksi berhasil · model gambar: ${hit}` : 'Koneksi berhasil (daftar model terbaca)', ...(hit ? { model: hit } : {}) };
    } catch (e) {
      const n = e instanceof AiCallError ? e.message : `Tidak bisa menghubungi penyedia (${e instanceof Error ? e.name : 'error'})`;
      return { ok: false, message: n.replaceAll(m.kunci || '\u0000', '…').slice(0, 200) };
    }
  }

  /** Nano Banana 3 without its own key uses the one of GPT Image: its old test result says nothing about a new key. */
  const lupakanPinjaman = () => {
    if (!data.slots.nano_9router.sealed_key) data.slots.nano_9router.last_test = null;
  };

  const cariCadangan = (id: string): CadanganData => {
    const c = data.cadangan.find((x) => x.id === id);
    if (!c) throw new ApiError(404, 'NOT_FOUND', 'Kunci cadangan tidak ada');
    return c;
  };

  /** Empty address / model of a spare = the one of the main slot when that is 9router, else the default. */
  const bawaanCadangan = () => {
    const g = data.slots.gpt_image.penyedia === '9router' ? data.slots.gpt_image : null;
    return { alamat: g?.alamat ?? ALAMAT_9ROUTER, model: g?.model?.includes('/') ? g.model : MODEL_9ROUTER };
  };

  // Call without any await before the change is stored, so two requests cannot both pass.
  const tolakKembar = (box: SecretBox, utama: Mt2SlotMuat | null, kunci: string, alamat: string, kecuali: string | null) => {
    if (utama?.penyedia === '9router' && utama.kunci === kunci && utama.alamat === alamat) throw bad('Kunci dan alamat ini sama dengan kunci utama GPT Image');
    if (data.cadangan.some((c) => c.id !== kecuali && c.alamat === alamat && box.open(c.sealed_key, aadCadangan(c.id)) === kunci)) throw bad('Kunci dan alamat ini sudah ada di daftar cadangan');
  };

  const rantaiGambar = async (): Promise<Mt2SlotMuat[]> => {
    const utama = await muat('gpt_image');
    const aktif = data.cadangan.filter((c) => c.aktif);
    if (!aktif.length) return utama ? [utama] : [];
    const box = await getBox();
    const harga = utama ? utama.harga : data.slots.gpt_image.harga;
    const serep = aktif.map((c): Mt2SlotMuat => ({
      slot: 'gpt_image',
      kunci: box.open(c.sealed_key, aadCadangan(c.id)),
      asal: 'sendiri',
      hint: c.key_hint,
      penyedia: '9router',
      model: c.model,
      harga,
      catatan: null,
      endpoint_dev: null,
      alamat: c.alamat,
      cadangan: { id: c.id, gagal: c.last_test?.ok === false },
    }));
    return utama ? [utama, ...serep] : serep;
  };

  /** Judge with a freshly pasted key: find where it belongs by listing models only (free). */
  async function kenaliPenilai(key: string, fetchImpl: typeof fetch): Promise<{ tujuan: TujuanId; model: string } | { gagal: string }> {
    let gagal = 'Kunci ini ditolak oleh semua penyedia teks yang dikenal';
    for (const id of urutanCoba(key)) {
      const t = tujuanTarget(id, key, '');
      try {
        const ids = await listModels({ provider: t.provider, base_url: t.base_url, api_key: key }, AbortSignal.timeout(15_000), fetchImpl);
        const model = urutanModel(ids, 1)[0];
        if (!model) return { gagal: 'Kunci benar, tapi tidak ada model teks (Claude / GPT / Gemini) yang boleh dipakai' };
        return { tujuan: id, model };
      } catch (e) {
        if (e instanceof AiCallError && e.cls === 'billing') return { gagal: 'Kunci dikenali, tapi saldo atau kuota habis' };
        if (!(e instanceof AiCallError) || (e.cls !== 'auth' && e.cls !== 'bad_request')) gagal = 'Tidak bisa menghubungi penyedia. Coba lagi sebentar';
      }
    }
    return { gagal };
  }

  return {
    lihat: async () => Promise.all(MT2_SLOT.map(buatView)),
    view: buatView,
    kunciUntuk: async (slot) => (await muat(slot))?.kunci || null,
    muat,
    punyaSambungan: (id) => !!opts.aiStore.find(id),
    rantaiGambar,
    cadangan: () =>
      data.cadangan.map((c) => ({
        id: c.id,
        nama: c.nama,
        alamat: c.alamat,
        model: c.model,
        key_hint: c.key_hint,
        aktif: c.aktif,
        status: c.last_test ? (c.last_test.ok ? 'tersambung' : 'gagal') : 'belum_dites',
        pesan: c.last_test?.message ?? null,
        dites_at: c.last_test?.at ?? null,
      })),
    async cadanganSamaUtama() {
      const utama = await muat('gpt_image');
      if (utama?.penyedia !== '9router' || !data.cadangan.length) return new Set();
      const box = await getBox();
      return new Set(data.cadangan.filter((c) => box.open(c.sealed_key, aadCadangan(c.id)) === utama.kunci).map((c) => c.id));
    },
    async tambahCadangan(b) {
      const box = await getBox();
      const utama = await muat('gpt_image');
      if (data.cadangan.length >= MT2_MAKS_CADANGAN) throw bad(`Kunci cadangan sudah penuh (maks ${MT2_MAKS_CADANGAN})`);
      const bawaan = bawaanCadangan();
      const alamat = b.alamat ?? bawaan.alamat;
      tolakKembar(box, utama, b.api_key, alamat, null);
      const id = `cd-${randomBytes(6).toString('hex')}`;
      data.cadangan.push({ id, nama: b.nama || `Cadangan ${data.cadangan.length + 1}`, alamat, model: b.model ?? bawaan.model, sealed_key: box.seal(b.api_key, aadCadangan(id)), key_hint: hint(b.api_key), aktif: true, last_test: null });
      await save();
      return id;
    },
    async aturCadangan(id, a) {
      const box = await getBox();
      const utama = await muat('gpt_image');
      const c = cariCadangan(id);
      const bawaan = bawaanCadangan();
      const lama = box.open(c.sealed_key, aadCadangan(id));
      const kunci = a.api_key ?? lama;
      const alamat = a.alamat === undefined ? c.alamat : (a.alamat ?? bawaan.alamat);
      const model = a.model === undefined ? c.model : (a.model ?? bawaan.model);
      const pindah = kunci !== lama || alamat !== c.alamat;
      // A new model may need another account behind 9router, so it is checked again too.
      const tesUlang = pindah || model !== c.model;
      if (pindah) tolakKembar(box, utama, kunci, alamat, id);
      if (tesUlang) c.last_test = null;
      if (kunci !== lama) {
        c.sealed_key = box.seal(kunci, aadCadangan(id));
        c.key_hint = hint(kunci);
      }
      c.alamat = alamat;
      c.model = model;
      if (a.nama !== undefined) c.nama = a.nama || `Cadangan ${data.cadangan.indexOf(c) + 1}`;
      if (a.aktif !== undefined) c.aktif = a.aktif;
      if (a.geser) {
        const i = data.cadangan.indexOf(c);
        const j = a.geser === 'naik' ? i - 1 : i + 1;
        const lain = data.cadangan[j];
        if (lain) {
          data.cadangan[j] = c;
          data.cadangan[i] = lain;
        }
      }
      await save();
      return tesUlang;
    },
    async tesCadangan(id, o = {}) {
      const box = await getBox();
      const c = cariCadangan(id);
      const { sealed_key, alamat, model } = c;
      const m: Mt2SlotMuat = { slot: 'gpt_image', kunci: box.open(sealed_key, aadCadangan(id)), asal: 'sendiri', hint: c.key_hint, penyedia: '9router', model, harga: null, catatan: null, endpoint_dev: null, alamat };
      const r = await jalankanTes('gpt_image', m, o.fetchImpl ?? fetch, false);
      // The entry may have changed while the check was running: an old result is dropped.
      if (c.sealed_key !== sealed_key || c.alamat !== alamat || c.model !== model) return;
      c.last_test = { at: now(), ok: r.ok, message: r.message };
      await save();
    },
    async hapusCadangan(id) {
      data.cadangan.splice(data.cadangan.indexOf(cariCadangan(id)), 1);
      await save();
    },
    async cekDitolak(m, o = {}) {
      try {
        const r = await jalankanTes(m.slot, m, o.fetchImpl ?? fetch, o.devEndpoints === true);
        if (!r.ditolak) return;
        const hasil = () => ({ at: now(), ok: false, message: r.message });
        // Compared after the test: a key that was replaced meanwhile is left alone.
        const box = await getBox();
        let ubah = false;
        for (const slot of ['gpt_image', 'nano_9router', 'nano_banana', 'omni', 'motion_control'] as const) {
          const s = await muat(slot);
          if (!s || s.kunci !== m.kunci || s.penyedia !== m.penyedia || (s.alamat ?? null) !== (m.alamat ?? null)) continue;
          data.slots[slot].last_test = hasil();
          ubah = true;
        }
        if (m.penyedia === '9router')
          for (const c of data.cadangan) {
            if (c.alamat !== m.alamat || box.open(c.sealed_key, aadCadangan(c.id)) !== m.kunci) continue;
            c.last_test = hasil();
            ubah = true;
          }
        if (ubah) await save();
      } catch {
        /* only a status light: the real error is already reported */
      }
    },
    batasHarian: async () => data.batas_harian,
    batasPermintaan: async () => data.batas_permintaan,
    hariIni: async () => ({ terpakai: await terpakaiHariIniFile(opts.stateDir, now), batas: data.batas_harian }),
    flush: () => writing,
    async setBatas(n) {
      data.batas_harian = n;
      await save();
    },
    async setBatasPermintaan(n) {
      data.batas_permintaan = n;
      await save();
    },
    async setKunci(slot, key) {
      const s = data.slots[slot];
      s.sealed_key = key ? (await getBox()).seal(key, aadOf(slot)) : null;
      s.key_hint = key ? hint(key) : null;
      s.last_test = null;
      s.model_terdeteksi = null;
      s.tujuan = null;
      if (slot === 'gpt_image') lupakanPinjaman();
      await save();
    },
    async atur(slot, a) {
      const s = data.slots[slot];
      if (a.penyedia !== undefined) {
        // A model name belongs to its provider: switching provider starts from that provider's default.
        if (a.penyedia !== s.penyedia && a.model === undefined) s.model = null;
        s.penyedia = a.penyedia;
        s.last_test = null;
        s.model_terdeteksi = null;
      }
      if (a.model !== undefined) {
        s.model = a.model;
        s.last_test = null;
      }
      if (a.harga !== undefined) s.harga = a.harga;
      if (a.catatan !== undefined) s.catatan = a.catatan;
      if (a.alamat !== undefined) {
        s.alamat = a.alamat;
        s.last_test = null;
      }
      if (slot === 'gpt_image' && (a.penyedia !== undefined || a.alamat !== undefined)) lupakanPinjaman();
      await save();
    },
    async tes(slot, o = {}) {
      const fetchImpl = o.fetchImpl ?? fetch;
      let m = await muat(slot);
      // Judge with an own key that was never recognised yet: find its provider + best model first.
      if (!m && slot === 'penilai') {
        const own = await ownKey('penilai');
        if (own) {
          const k = await kenaliPenilai(own, fetchImpl);
          if ('gagal' in k) {
            data.slots.penilai.last_test = { at: now(), ok: false, message: k.gagal };
            await save();
            return buatView(slot);
          }
          data.slots.penilai.tujuan = k.tujuan;
          data.slots.penilai.model_terdeteksi = k.model;
          m = await muat(slot);
        }
      }
      if (!m) throw bad('Isi kunci API slot ini dulu (atau isi "AI gambar" / "Tempel API key" supaya bisa dipinjam)');
      const r = await jalankanTes(slot, m, fetchImpl, o.devEndpoints === true);
      const s = data.slots[slot];
      s.last_test = { at: now(), ok: r.ok, message: r.message };
      if (r.model && !s.model) s.model_terdeteksi = r.model;
      await save();
      return buatView(slot);
    },
  };
}

const slotDari = (x: string | undefined): Mt2SlotId => {
  if (!x || !(MT2_SLOT as readonly string[]).includes(x)) throw new ApiError(404, 'NOT_FOUND', 'Slot tidak dikenal');
  return x as Mt2SlotId;
};

const kunciSah = (k: unknown): string => {
  if (typeof k !== 'string' || k.length < 8 || k.length > 400 || /\s/.test(k)) throw bad('Kunci API tidak valid (8–400 karakter, tanpa spasi)');
  return k;
};
const modelSah = (m: unknown): string | null => {
  const v = m === '' ? null : m;
  if (v !== null && (typeof v !== 'string' || v.length > 100 || /\s/.test(v))) throw bad('Model maks 100 karakter, tanpa spasi');
  return v;
};
const alamatSah = (x: unknown): string | null => {
  const v = x === '' ? null : x;
  if (v !== null && (typeof v !== 'string' || v.length > 200)) throw bad('Alamat 9router maks 200 karakter');
  const r = v === null ? null : rapikanAlamat(v);
  if (v !== null && !r) throw bad('Alamat 9router tidak valid. Contoh: http://127.0.0.1:20128 (http hanya untuk PC ini / jaringan kantor, selain itu harus https)');
  return r;
};
/** Name / address / model of a spare key; only the given fields are returned. */
const isiCadangan = (body: Record<string, unknown>): { nama?: string; alamat?: string | null; model?: string | null } => {
  const out: { nama?: string; alamat?: string | null; model?: string | null } = {};
  if (body.nama !== undefined) {
    const n = body.nama === null ? '' : body.nama;
    if (typeof n !== 'string' || n.trim().length > 60) throw bad('Nama maks 60 karakter');
    out.nama = n.trim();
  }
  if (body.alamat !== undefined) out.alamat = body.alamat === null ? null : alamatSah(body.alamat);
  if (body.model !== undefined) {
    out.model = body.model === null ? null : modelSah(body.model);
    if (out.model !== null && !out.model.includes('/')) throw bad(`Nama model harus memakai awalan, misalnya ${MODEL_9ROUTER}`);
  }
  return out;
};

/** GET /api/ai/mt2-slot · POST /api/ai/mt2-slot/batas · POST /api/ai/mt2-slot/:slot/{kunci,tes,atur} · POST /api/ai/mt2-slot/cadangan[/:id/{atur,tes,hapus}] (owner only, roles.ts). */
export function mt2SlotRoutes(slots: Mt2SlotStore, deps: { fetchImpl?: typeof fetch; devEndpoints?: boolean; sleep?: (ms: number) => Promise<void> }): Route[] {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const dev = deps.devEndpoints === true;
  const daftar = async (): Promise<Mt2SlotDaftar> => {
    const h = await slots.hariIni();
    const sama = await slots.cadanganSamaUtama();
    return { slot: await slots.lihat(), batas_harian: h.batas, batas_permintaan: await slots.batasPermintaan(), hari_ini: h, cadangan: slots.cadangan().map((c) => ({ ...c, sama_utama: sama.has(c.id) })) };
  };
  return [
    {
      method: 'POST',
      path: '/api/ai/mt2-slot/cadangan',
      handle: async ({ req }) => {
        const body = await readJsonBody(req);
        onlyKeys(body, ['nama', 'api_key', 'alamat', 'model']);
        const api_key = kunciSah(body.api_key);
        const id = await slots.tambahCadangan({ ...isiCadangan(body), api_key });
        await slots.tesCadangan(id, { fetchImpl });
        return daftar();
      },
    },
    {
      method: 'POST',
      path: '/api/ai/mt2-slot/cadangan/:id/atur',
      handle: async ({ req, params }) => {
        const body = await readJsonBody(req);
        onlyKeys(body, ['nama', 'api_key', 'alamat', 'model', 'aktif', 'geser']);
        const a: Mt2CadanganAtur = isiCadangan(body);
        if (body.api_key !== undefined) a.api_key = kunciSah(body.api_key);
        if (body.aktif !== undefined) {
          if (typeof body.aktif !== 'boolean') throw bad('Pilihan aktif tidak valid');
          a.aktif = body.aktif;
        }
        if (body.geser !== undefined) {
          if (body.geser !== 'naik' && body.geser !== 'turun') throw bad('Arah geser harus naik atau turun');
          a.geser = body.geser;
        }
        if (await slots.aturCadangan(params.id!, a)) await slots.tesCadangan(params.id!, { fetchImpl });
        return daftar();
      },
    },
    {
      method: 'POST',
      path: '/api/ai/mt2-slot/cadangan/:id/tes',
      handle: async ({ req, params }) => {
        onlyKeys(await readJsonBody(req), []);
        await slots.tesCadangan(params.id!, { fetchImpl });
        return daftar();
      },
    },
    {
      method: 'POST',
      path: '/api/ai/mt2-slot/cadangan/:id/hapus',
      handle: async ({ req, params }) => {
        onlyKeys(await readJsonBody(req), []);
        await slots.hapusCadangan(params.id!);
        return daftar();
      },
    },
    { method: 'GET', path: '/api/ai/mt2-slot', handle: daftar },
    {
      method: 'POST',
      path: '/api/ai/mt2-slot/batas',
      handle: async ({ req }) => {
        const body = await readJsonBody(req);
        onlyKeys(body, ['batas_harian', 'batas_permintaan']);
        const valid = (b: unknown, apa: string): number | null => {
          if (b !== null && b !== undefined && !(typeof b === 'number' && Number.isFinite(b) && b >= 0 && b <= 1_000_000_000)) throw bad(`${apa} harus angka rupiah ≥ 0 (kosong = tanpa batas)`);
          return b === null || b === undefined ? null : Math.round(b as number);
        };
        // Each key is optional; an empty body keeps the old meaning (clear the daily cap).
        const harian = Object.hasOwn(body, 'batas_harian') || !Object.hasOwn(body, 'batas_permintaan');
        const permintaan = Object.hasOwn(body, 'batas_permintaan');
        const nh = harian ? valid(body.batas_harian, 'Batas harian') : null;
        const np = permintaan ? valid(body.batas_permintaan, 'Batas sekali jalan') : null;
        if (harian) await slots.setBatas(nh);
        if (permintaan) await slots.setBatasPermintaan(np);
        return daftar();
      },
    },
    {
      method: 'POST',
      path: '/api/ai/mt2-slot/:slot/kunci',
      handle: async ({ req, params }) => {
        const slot = slotDari(params.slot);
        const body = await readJsonBody(req);
        onlyKeys(body, ['api_key']);
        const k = body.api_key;
        if (k === null) {
          await slots.setKunci(slot, null);
          return { slot: await slots.view(slot) };
        }
        await slots.setKunci(slot, kunciSah(k));
        // Paste → tested at once (light check, nothing is made or billed).
        const hasil = await slots.tes(slot, { fetchImpl, devEndpoints: dev });
        // Nano Banana 3 may use this same key: test it too, so it does not wait for a click.
        if (slot === 'gpt_image' && (await slots.view('nano_9router')).asal_kunci === 'pinjam') await slots.tes('nano_9router', { fetchImpl, devEndpoints: dev });
        return { slot: hasil };
      },
    },
    {
      method: 'POST',
      path: '/api/ai/mt2-slot/:slot/tes',
      handle: async ({ req, params }) => {
        const slot = slotDari(params.slot);
        onlyKeys(await readJsonBody(req), []);
        return { slot: await slots.tes(slot, { fetchImpl, devEndpoints: dev }) };
      },
    },
    {
      method: 'POST',
      path: '/api/ai/mt2-slot/:slot/atur',
      handle: async ({ req, params }) => {
        const slot = slotDari(params.slot);
        const body = await readJsonBody(req);
        onlyKeys(body, ['penyedia', 'model', 'harga', 'catatan', 'alamat']);
        const a: Mt2SlotAtur = {};
        if (body.penyedia !== undefined) {
          const p = body.penyedia === '' ? null : body.penyedia;
          if (p !== null && typeof p !== 'string') throw bad('Penyedia tidak valid');
          const boleh = slot === 'gpt_image' ? ['openai', 'apimart', '9router'] : slot === 'nano_9router' ? ['9router'] : slot === 'penilai' ? null : slot === 'motion_control' ? ['alatkreator'] : ['beliapi'];
          if (p !== null && boleh && !boleh.includes(p)) throw bad(`Penyedia slot ini: ${boleh.join(' atau ')}`);
          // Judge: the id of a text connection of "Tempel API key".
          if (p !== null && slot === 'penilai' && !slots.punyaSambungan(p)) throw bad('Koneksi AI teks itu tidak ada (menu AI → Tempel API key)');
          a.penyedia = p;
        }
        if (body.model !== undefined) {
          a.model = modelSah(body.model);
        }
        if (body.harga !== undefined) {
          const h = body.harga;
          if (h !== null && !(typeof h === 'number' && Number.isFinite(h) && h >= 0 && h <= 100_000_000)) throw bad('Harga harus angka rupiah ≥ 0');
          a.harga = h === null ? null : Math.round(h * 100) / 100;
        }
        if (body.catatan !== undefined) {
          const c = body.catatan === '' ? null : body.catatan;
          if (c !== null && (typeof c !== 'string' || c.length > 200)) throw bad('Catatan maks 200 karakter');
          a.catatan = c;
        }
        if (body.alamat !== undefined) {
          if (slot !== 'gpt_image' && slot !== 'nano_9router' && slot !== 'motion_control') throw bad('Alamat hanya untuk 9router dan Motion Control');
          const v = body.alamat === '' ? null : body.alamat;
          if (v !== null && (typeof v !== 'string' || v.length > 200)) throw bad('Alamat 9router maks 200 karakter');
          if (slot === 'motion_control') {
            // The owner may paste the full door (".../api/v1/mc/generate"): keep the https origin only.
            const o = v === null ? null : rapikanAlamatMc(v);
            if (v !== null && !o) throw bad('Alamat Motion Control tidak dikenal. Kosongkan kolomnya, atau isi: https://api.alatkreator.com');
            a.alamat = o;
            await slots.atur(slot, a);
            return { slot: await slots.view(slot) };
          }
          a.alamat = alamatSah(v);
        }
        await slots.atur(slot, a);
        return { slot: await slots.view(slot) };
      },
    },
  ];
}
