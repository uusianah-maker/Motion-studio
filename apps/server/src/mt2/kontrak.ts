/**
 * Motion Transfer v2 — SERVER CONTRACT between the four teams (frozen; see
 * docs/motion-transfer-v2/DESAIN-TEKNIS.md). Shared data types live in
 * packages/core/src/storage/mt2.ts; this file holds the server-only interfaces every module gets
 * through `Mt2Deps`, so a module never imports another team's file directly.
 */
import type { Route } from '../app.js';
import type { Workspace } from '../core.js';
import { ApiError } from '../errors.js';
import type { Mt2JenisBiaya, Mt2MesinGambar, Mt2MesinStatus, Mt2Perkiraan, Mt2Tugas } from '../../../../packages/core/dist/storage/mt2.js';

/** Shared types + constants (one import for modules). */
export * from '../../../../packages/core/dist/storage/mt2.js';

/** One file in memory (picture / short clip) sent to or received from an AI provider. */
export interface Mt2Berkas {
  name: string;
  bytes: Buffer;
  mime: string;
}

/** Picture sizes the engines are asked for (portrait for scenes / bodies, square for faces). */
export type Mt2Ukuran = '1024x1536' | '1024x1024';

/**
 * AI engines behind the key slots (implemented by team kunci-karakter-lokasi in mt2/mesin.ts; tests
 * use fakes). The API key never leaves this object: errors carry Indonesian messages only.
 */
export interface Mt2MesinAi {
  status(): Promise<Mt2MesinStatus>;
  /** Prices from the slots (IDR); null = owner did not set one (estimate shows "belum diisi"). */
  harga(): Promise<{ per_gambar: Record<Mt2MesinGambar, number | null>; per_potongan: number | null; per_potongan_mc: number | null; batas_harian: number | null; catatan_video: string | null }>;
  /**
   * One picture. `acuan` = reference pictures, most important first (face/body/product/location/pose).
   * GPT Image: images/edits with all references; Nano Banana: max 4 references (mesin.ts picks).
   */
  buatGambar(input: { mesin: Mt2MesinGambar; prompt: string; acuan: Mt2Berkas[]; ukuran: Mt2Ukuran; signal?: AbortSignal }): Promise<{ bytes: Buffer; mime: string; model: string }>;
  /** Omni Flash 1.2 (beliapi omni-1.2): start picture + motion prompt → MP4 bytes. */
  gerakkan(input: { gambar: Mt2Berkas; prompt: string; durasi_detik: number; signal?: AbortSignal; onStatus?: (s: string) => void }): Promise<{ bytes: Buffer; model: string }>;
  /**
   * Motion Control (slot motion_control): the picture copies the exact movement of the video. Both go as
   * public links (the provider downloads them). `kunciUlang` = Idempotency-Key: sending it again returns the
   * same job (after a restart the wait resumes, nothing is paid twice). Waits up to ~3 hours.
   * `cepat` = the provider's fast `vidref-to-video` model (1–4 minutes, video up to 10 s).
   */
  gerakPersis(input: { gambarUrl: string; videoUrl: string; kunciUlang: string; cepat?: boolean; signal?: AbortSignal; onStatus?: (teks: string) => void; onJob?: (jobId: string) => void }): Promise<{ bytes: Buffer; model: string }>;
  /** Optional text-AI judge ("penilai" slot). null = slot empty / not able: QC stays local. */
  penilai(input: { frames: Mt2Berkas[]; konteks: string; signal?: AbortSignal }): Promise<{ skor: number; alasan: string } | null>;
}

/** Thrown by engines for an expected failure (bad key, quota, refused): message shown to the team. */
export class Mt2MesinError extends Error {
  constructor(
    message: string,
    readonly kind: 'config' | 'key' | 'quota' | 'ditolak' | 'jaringan' | 'batal' | 'lain',
  ) {
    super(message);
    this.name = 'Mt2MesinError';
  }
}

/** Background queue (mt2/antrean.ts). */
export interface Mt2Antrean {
  /**
   * Queue one task. `jalan` gets an AbortSignal (Batalkan / server stop) and should update the
   * module's own JSON as it goes. A throw marks the task 'gagal' with the error message (an
   * Mt2MesinError / ApiError message as is, anything else a generic text + onError).
   */
  tambah(t: { jenis: Mt2Tugas['jenis']; jalur: Mt2Tugas['jalur']; project_id: string | null; brand_id: string | null; label: string; sasaran: string; jalan: (signal: AbortSignal) => Promise<void>; harga?: number | null }): Mt2Tugas;
  daftar(filter?: { project_id?: string; brand_id?: string; jenis?: Mt2Tugas['jenis'] }): Mt2Tugas[];
  /** Sum of the `harga` (IDR) of tasks still queued or running: approved but not yet in the spend ledger. */
  biayaAktif(): number;
  /** Is a task for this target queued or running? (avoid paying twice). */
  sedangDibuat(sasaran: string): boolean;
  batal(tugasId: string): boolean;
  batalSemua(filter: { project_id?: string; brand_id?: string; jenis?: Mt2Tugas['jenis']; sasaranAwalan?: string }): number;
  /** Resolves when nothing is queued or running (tests). */
  diam(): Promise<void>;
  stopAll(): Promise<void>;
}

/** Cost estimate tokens (mt2/konfirmasi.ts). */
export interface Mt2Konfirmasi {
  /**
   * Issue an estimate for exactly `lingkup` (any JSON: the list of things to make). The same
   * `lingkup` (deep-equal) must be passed to `pakai` with the token.
   */
  terbit(input: { jenis: Mt2JenisBiaya; lingkup: unknown; jumlah: number; rincian: string; mesin: Mt2Perkiraan['mesin']; catatan?: string | null }): Promise<Mt2Perkiraan>;
  /** Check + consume the token (single use). Throws ApiError 428 NOT_APPROVED when not valid. */
  pakai(token: unknown, jenis: Mt2JenisBiaya, lingkup: unknown): Promise<Mt2Perkiraan>;
}

/** Spend ledger (mt2/biaya.ts), `<stateDir>/mt2-pakai.jsonl`. Numbers and ids only. */
export interface Mt2Biaya {
  catat(e: { jenis: Mt2JenisBiaya; project_id: string | null; brand_id: string | null; mesin: string; model: string | null; ok: boolean; biaya: number | null }): Promise<void>;
  hariIni(): Promise<{ terpakai: number; batas: number | null }>;
  /** Approved but not finished work (IDR): queued or running paid tasks. Counts against the daily cap like spent money. */
  menunggu(): number;
  /** Cap (IDR) for one approved run ("per permintaan"); null = none. */
  batasPermintaan(): Promise<number | null>;
  /** Throws ApiError 409 PRECONDITION when the price is unknown (null). Throws ApiError 402 BUDGET_EXCEEDED when one more item of `biaya` would pass the daily cap. */
  cekSatu(biaya: number | null): Promise<void>;
}

/** Everything a module gets (wired in mt2/index.ts). */
export interface Mt2Deps {
  stateDir: string;
  /** Temp folder outside the workspace (uploads, FFmpeg work). */
  tmpDir: string;
  maxUploadBytes: number;
  mesin: Mt2MesinAi;
  antrean: Mt2Antrean;
  konfirmasi: Mt2Konfirmasi;
  biaya: Mt2Biaya;
  now: () => number;
  onError?: (e: unknown) => void;
  /**
   * Public link (no sign-in, random code, expires in a few hours) to one file on this server, for Motion Control
   * to download the scene picture and the reference clip. null = the site has no public address.
   */
  tautanPublik?: (file: string, mime: string) => Promise<string | null>;
  /** Makes the light preview copy the Editor plays for one media version (background queue of the app). */
  salinanRingan?: (versionId: string) => Promise<void>;
}

/** A module = a function giving its routes. */
export type Mt2Modul = (ws: Workspace, deps: Mt2Deps) => Route[];

/** Placeholder answer of a route that a team has not built yet. */
export const belumDibuat = (apa: string): never => {
  throw new ApiError(501, 'NOT_IMPLEMENTED', `${apa} belum dibuat`);
};
