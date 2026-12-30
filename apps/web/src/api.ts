import type { TextStyle } from '../../../packages/core/dist/storage/textStyle.js';
import type { Adjust, ClipExtras, Denoise, Depan, FitMode, LookId, Transition } from '../../../packages/core/dist/storage/clipLook.js';
import type { Keyframe } from '../../../packages/core/dist/storage/keyframes.js';
import type { Overlay } from '../../../packages/core/dist/storage/overlay.js';
import type { PolaView } from '../../../packages/core/dist/storage/polaApp.js';
import type { ButirBanding } from '../../../packages/core/dist/storage/polaBanding.js';
import type { Pola, PolaUbah } from '../../../packages/core/dist/storage/pola.js';
import type { PolaDaftarItem } from '../../../packages/core/dist/storage/polaSimpan.js';
import type { TemplateItem } from '../../../packages/core/dist/storage/batchTemplate.js';
export type { ButirBanding, Pola, PolaDaftarItem, PolaUbah, PolaView, TemplateItem };
/** Template Batch Remix: kapan logo merek tampil di video varian. */
export type TemplateLogo = 'tidak' | 'sepanjang' | 'hingga_footage' | 'akhir' | 'sepanjang_akhir';
export type LogoShow = 'sepanjang' | 'penutup' | 'sepanjang+penutup' | 'hingga_footage';
export interface TemplateDaftar {
  daftar: TemplateItem[];
  terakhir: string | null;
  revision: number;
}
import { createMt2Api } from './mt2Api';
/**
 * Typed client for the server API (apps/server). Local mode: URL token (memory/sessionStorage only).
 * Google mode (W09): no token at all; the HttpOnly session cookie travels by itself, and every call
 * carries `x-motion-request: 1`, which the server requires (a cross-site page cannot send it).
 */

/** R36: one word pair learned from editor corrections (core kamusBelajar). */
export interface KamusBelajarPasangan {
  salah: string;
  benar: string;
  kali: number;
  otomatis: boolean;
  terakhir: number;
}

/** X09: one ad variant of a master project. */
export interface VariantRow {
  project_id: string;
  name: string;
  revision: number;
  number: number;
  label: string;
  brief: { ratio?: '9:16' | '3:4' | '1:1' | '16:9'; hook?: string; cta?: string };
  state: 'draft' | 'approved' | 'changed';
  ratio: string;
  render: { job_id: string; status: string; progress: number; output_name: string; problems: { code: string }[]; error: { code: string; message: string } | null } | null;
  outputs: number;
}
export interface VariantTag {
  master_id: string;
  number: number;
  state?: 'draft' | 'approved' | 'changed';
  label?: string;
  approved_revision?: number | null;
}

/** X07: silences + scene changes of one media version (source times, ms). */
export interface MediaAnalysis {
  version_id: string;
  params: { noise_db: number; min_silence_ms: number; scene_threshold: number };
  duration_ms: number;
  has_audio: boolean;
  has_video: boolean;
  silences: { from_ms: number; to_ms: number }[];
  scenes: number[];
  cached: boolean;
}

/** X06: workspace Brand Kit. */
export type Ref = { media_id: string; version_id: string };
export type Platform = 'tiktok' | 'instagram' | 'shopee' | 'youtube';
/** E (U2): one file of a brand's asset library. */
export interface BrandAsset {
  id: string;
  ref: Ref;
  jenis: 'sfx' | 'musik' | 'broll' | 'logo' | 'watermark' | 'stiker' | 'frame' | 'penutup' | 'vo' | 'video_efek' | 'transisi' | 'lut' | 'font' | 'lainnya';
  nama: string;
  tag: string[];
  lisensi: { status: 'milik_sendiri' | 'berlisensi' | 'tanpa_lisensi' | 'belum_dicek'; bukti: string; iklan: boolean };
  mood: string;
  bpm: number | null;
  instrumental: boolean | null;
  produk: string;
  varian: string;
  ada_teks_bawaan: boolean;
  catatan: string;
  /** R38a: offered in every brand of the workspace. */
  semua_brand?: true;
  /** R38a (library listing only): the brand a shared file comes from. */
  dari?: string;
}
/** R38a: a text preset saved from the editor (Brand → Aset, jenis Preset teks). */
export interface BrandTextPreset {
  id: string;
  nama: string;
  tag: string[];
  track: 'text' | 'subtitle';
  teks: string;
  durasi_ms: number;
  style: Partial<TextStyle>;
  semua_brand?: true;
  dari?: string;
}
/** F: one content preset per brand. */
export interface BrandPreset {
  id: string;
  nama: string;
  tujuan: string;
  placement: Platform[];
  durasi: { min: number; target: number; max: number };
  turunan: string[];
  babak: { dari: number; sampai: number; isi: string }[];
  ritme: string;
  caption: { mode: 'per_kata' | 'kalimat'; maks_kata: number; pop_ms: number; y?: number; warna?: string; outline?: string; kotak?: boolean };
  hook: { teks: boolean; maks_kata: number; dari_ucapan: boolean; y?: number; ukuran?: number; baris?: number; warna?: string; dari_kalimat_kuat?: boolean };
  efek: { wajib: string[]; boleh: string[]; jangan: string[]; maks: number; jarak_dtk: number };
  audio: { suara_asli: boolean; sfx: string; musik: string; lufs: number };
  qc: string[];
  /** R18 (KONTRAK-ENGINE §17.1): style learnt from winning videos; all optional. */
  jenis?: PresetJenis;
  shot?: { target_dtk?: number; maks_dtk?: number };
  transisi?: { ganti_orang: 'potong' | 'flash' };
  penutup?: { end_card: boolean };
  beat?: { tiap_ketukan?: 1 | 2 | 4; bpm?: number };
}
export type PresetJenis = 'street_interview' | 'test_produk' | 'harian_studio' | 'beat_spot' | 'lain';
/** R18 §17.2: voice over / music / both for one job ('' = engine default). */
export type AudioPilihan = 'vo' | 'musik' | 'keduanya';
/** X06 → U1: one Brand Kit per brand (sheet A–F). */
export interface BrandKit {
  schema_version: 2;
  brand_id: string;
  revision: number;
  updated_at: number;
  name: string;
  kode: string;
  handles: Partial<Record<Platform, string>>;
  target: string;
  nada: string[];
  bahasa: 'id' | 'en' | 'campur';
  produk: { nama: string; varian: string[]; ukuran: string }[];
  colors: string[];
  text_color: string;
  outline: { color: string; px: number };
  warna_dilarang: string[];
  font: Ref | null;
  font_caption: Ref | null;
  logo: { ref: Ref; corner: 'tl' | 'tr' | 'bl' | 'br' | 'custom'; /** `custom`: titik tengah logo, pecahan kanvas. */ x?: number; y?: number; size: number; opacity: number; show: LogoShow } | null;
  logo_light: Ref | null;
  /** R26: put the default logo on every new video from Generate / Batch / Beat Spot (as an overlay). */
  logo_otomatis: boolean;
  outro: { ref: Ref | null; detik: number };
  gaya: string;
  grading: string;
  /** Malam 15 Nov: default colour look for video/b-roll clips (null = none). */
  filter_bawaan: LookId | null;
  /** R38a: colour LUT (.cube) for every video/b-roll clip without its own. */
  lut_bawaan: Ref | null;
  cta: Partial<Record<Platform, string>>;
  cta_wajib: string;
  disclaimer: { teks: string; kapan: 'selalu' | 'varian_warna' | 'harga' | 'manual' } | null;
  /** R18 §17.3 */
  tagline: string;
  watermark: { teks: string; y: number; lebar: number; opasitas: number } | null;
  kosakata: string[];
  kamus: { salah: string; benar: string }[];
  /** R36: learned wrong words the team chose to ignore. */
  kamus_abaikan: string[];
  /** R34: how the TTS says a written word ("Aysilla" → "Ay-si-la"). */
  pelafalan: { tulisan: string; ucapan: string }[];
  kata_kunci: string[];
  kapital: 'normal' | 'kata_kunci' | 'semua';
  emoji: boolean;
  /** X08: promo prices with an end date + banned claims, checked before every render. */
  guard: BrandGuard;
  klaim_boleh: string[];
  visual_dilarang: string[];
  area_bebas_teks: ('wajah' | 'produk' | 'bawah_15' | 'atas_10' | 'kanan_tombol')[];
  aset: BrandAsset[];
  sfx_dilarang: string[];
  referensi: { link: string; tiru: string; jangan: string }[];
  presets: BrandPreset[];
  /** R38a: saved text presets. */
  preset_teks: BrandTextPreset[];
}
export interface BrandGuard {
  prices: { text: string; valid_until: string }[];
  banned: string[];
  banned_level: 'block' | 'warn';
}
export interface GuardIssue {
  level: 'block' | 'warn';
  kind: 'PRICE_EXPIRED' | 'BANNED_CLAIM';
  clip_id: string;
  track_kind: Track['kind'];
  start_ms: number;
  end_ms: number;
  text: string;
  match: string;
  valid_until?: string;
}
export type BrandKitInput = Omit<BrandKit, 'schema_version' | 'brand_id' | 'revision' | 'updated_at'>;

/** X05: a project file (timeline + which media versions it uses; never files or paths). */
export interface ProjectExport {
  format: 'motion-studio-project';
  format_version: 1;
  exported_at: number;
  project: { name: string; timeline: Project['timeline'] };
  media: { media_id: string; version_id: string; content_hash: string; display_name: string; duration_ms: number | null }[];
}

/** R22: which feature page made the project (old projects: guessed by the server). */
export type ProjectFitur = 'iklan' | 'batch' | 'beatspot' | 'transfer' | 'editor';

/** A project deleted from the project list, waiting in Trash. */
export interface TrashedProject {
  project_id: string;
  name: string;
  dihapus_at: number;
  updated_at: number;
  /** Bytes on disk (folder proyek). */
  ukuran?: number;
}

export interface PurgeProjectsResult {
  dihapus: string[];
  ditolak: { project_id: string; name: string; alasan: string }[];
  bahan_dihapus: string[];
  freed_bytes: number;
}

export interface ProjectSummary {
  project_id: string;
  name?: string;
  status?: 'active' | 'archived';
  /** X09: set on variant projects. */
  variant?: VariantTag;
  /** U1: the project's brand (missing = workspace default brand). */
  brand_id?: string;
  /** R22. */
  fitur?: ProjectFitur;
  revision?: number;
  created_at?: number;
  updated_at?: number;
  error?: string;
}

/** Malam 15 Nov: + fades, denoise, fit, adjust, look, transition (ClipExtras). */
/** 25 Nov "Objek di depan teks": progress of step 1 (server), then the engine job. */
export interface DepanStatus {
  clip_id: string;
  state: 'antre' | 'gambar' | 'mesin' | 'gagal';
  at: number;
  job_id?: string;
  sumber?: { media_id: string; version_id: string };
  dari_ms?: number;
  durasi_ms?: number;
  pesan?: string;
}

/** 25 Nov: Video AI (beliapi OMNI FLASH 1.2). */
export interface VideoAiJob {
  job_id: string;
  project_id: string;
  prompt: string;
  mode: 't2v' | 'sfv' | 'i2v';
  ratio: '9:16' | '16:9';
  tempat: { start_ms: number; max_ms: number | null; asal: 'toolbar' | 'cetakan' } | null;
  state: 'antre' | 'membuat' | 'siap' | 'gagal';
  status: string | null;
  hasil: { media_id: string; version_id: string } | null;
  alasan: string | null;
  created_at: number;
  finished_at: number | null;
}

export interface Clip extends ClipExtras {
  /** Malam 15 Nov: position / scale / opacity keyframes. */
  keyframes?: Keyframe[];
  clip_id: string;
  start_ms: number;
  end_ms: number;
  in_ms?: number;
  media?: { media_id: string; version_id: string };
  text?: string;
  /** X01: text/subtitle look; missing fields = track default. */
  style?: Partial<TextStyle>;
  /** X04: media clip sound level 0..1 (missing = 1). */
  volume?: number;
  /** U3b: caption word timings relative to the clip start. */
  words?: { text: string; start_ms: number; end_ms: number }[];
  /** U3c: effects-track clip: zoom / zoom-through. */
  effect?: ClipEffect;
  /** U3d: part of the source shown + blurred areas (source fractions, source ms). */
  crop?: Crop;
  blur?: BlurRegion[];
  /** R26: picture/video overlay on the overlay track. */
  overlay?: Overlay;
  /** R23e: chroma key of an overlay clip. */
  chroma?: { warna: string; toleransi: number; halus: number };
}
export type Crop = { x: number; y: number; w: number; h: number };
export type BlurRegion = Crop & { dari_ms: number; sampai_ms: number; radius: number };
export type ClipEffect = { type: 'zoom'; scale: number; mode: 'cut' | 'smooth'; x: number; y: number; ramp_ms?: number } | { type: 'zoom_through'; scale: number; x: number; y: number };

export type EditOp =
  | ({ op: 'add_clip'; track_kind: Track['kind']; media?: { media_id: string; version_id: string }; text?: string; style?: Partial<TextStyle>; start_ms: number; duration_ms: number; in_ms?: number; volume?: number; words?: { text: string; start_ms: number; end_ms: number }[]; effect?: ClipEffect; crop?: Crop; blur?: BlurRegion[]; keyframes?: Keyframe[]; overlay?: Overlay } & ClipExtras)
  | { op: 'move_clip'; clip_id: string; start_ms: number }
  | { op: 'trim_clip'; clip_id: string; edge: 'start' | 'end'; to_ms: number }
  | { op: 'split_clip'; clip_id: string; at_ms: number }
  | { op: 'delete_clip'; clip_id: string }
  | { op: 'set_text'; clip_id: string; text: string }
  | { op: 'set_canvas'; ratio: '9:16' | '3:4' | '1:1' | '16:9' }
  | { op: 'set_brand_logo'; on: boolean; show?: LogoShow }
  | { op: 'remove_range'; from_ms: number; to_ms: number }
  | { op: 'split_at'; track_kind: Track['kind']; at_ms: number }
  | { op: 'set_style'; clip_id: string; style: Partial<TextStyle> }
  | { op: 'set_volume'; clip_id: string; volume: number }
  | { op: 'set_framing'; clip_id: string; crop?: Crop | null; blur?: BlurRegion[] }
  | { op: 'set_track_mute'; track_kind: 'video' | 'broll' | 'audio' | 'music' | 'sfx'; muted: boolean }
  | { op: 'set_loudness'; lufs: number | null }
  | { op: 'set_audio'; clip_id: string; fade_in_ms?: number; fade_out_ms?: number; denoise?: Denoise | 'off'; eq?: { bass: number; mid: number; treble: number } | null; voice?: boolean }
  | { op: 'set_picture'; clip_id: string; fit?: FitMode | null; fit_color?: string | null; adjust?: Adjust | null; look?: LookId | 'none' | null; transition?: Transition | null; lut?: { media_id: string; version_id: string } | null }
  | { op: 'set_ducking'; on: boolean; level?: number }
  | { op: 'set_keyframes'; clip_id: string; keyframes: Keyframe[] }
  | { op: 'set_depan'; clip_id: string; depan: Depan | null }
  | { op: 'set_motion'; clip_id: string; rotate?: 0 | 90 | 180 | 270; flip_h?: boolean; flip_v?: boolean; speed?: number; reverse?: boolean; vdenoise?: 'off' | 'ringan' | 'sedang'; stabil?: 'off' | 'ringan' | 'kuat'; gerak_halus?: boolean }
  | { op: 'freeze_frame'; clip_id: string; at_ms: number; duration_ms: number }
  | { op: 'delete_clips'; clip_ids: string[] }
  | { op: 'shift_clips'; clip_ids: string[]; delta_ms: number }
  | { op: 'set_style_many'; clip_ids: string[]; style: Partial<TextStyle> }
  | { op: 'duplicate_clip'; clip_id: string }
  | { op: 'set_media'; clip_id: string; media: { media_id: string; version_id: string } }
  | { op: 'set_chroma'; clip_id: string; chroma: { warna: string; toleransi: number; halus: number } | null }
  | { op: 'place_stinger'; media: { media_id: string; version_id: string }; at_ms: number; duration_ms: number; alpha?: boolean }
  | { op: 'set_overlay'; clip_id: string; overlay: Partial<Omit<Overlay, 'sepanjang'>> & { sepanjang?: boolean } }
  | { op: 'set_overlay_layer'; clip_id: string; to: 'depan' | 'maju' | 'mundur' | 'belakang' };
export interface Track {
  track_id: string;
  kind: 'video' | 'broll' | 'text' | 'subtitle' | 'overlay' | 'audio' | 'music' | 'sfx' | 'effects';
  clips: Clip[];
  /** X04: media track silenced in preview and render. */
  muted?: boolean;
  /** Malam 15 Nov: music track ducking level under speech. */
  duck?: number;
}
export interface Project extends Required<Omit<ProjectSummary, 'error' | 'variant' | 'brand_id' | 'fitur'>> {
  brand_id?: string;
  fitur?: ProjectFitur;
  variant?: VariantTag;
  timeline: { tracks: Track[]; canvas?: { ratio: '9:16' | '3:4' | '1:1' | '16:9' }; brand_logo?: boolean; brand_logo_show?: LogoShow; loudness_lufs?: number };
  history: { undo: number; redo: number; undo_label: string | null; redo_label: string | null };
}

export interface Version {
  version_id: string;
  original_name: string;
  size: number;
  content_hash: string;
  imported_at: number;
  lifecycle: 'active' | 'trashed' | 'purged';
  integrity: 'ok' | 'missing' | 'changed';
  ever_referenced: boolean;
  keep: boolean;
  pin: boolean;
  legal_hold: boolean;
  trashed_at: number | null;
  probe?: { duration_ms: number; width: number | null; height: number | null; video_codec: string | null; audio_codec: string | null; pix_fmt?: string | null; fps?: number | null } | null;
  /** Browser can preview this codec. */
  preview?: boolean;
}

export interface Media {
  media_id: string;
  display_name: string;
  scope: { kind: 'shared' } | { kind: 'project'; project_id: string };
  created_at: number;
  current_version_id: string;
  versions: Version[];
  /** R14: the light preview copy of the current version (null = none / not needed). */
  proxy?: 'siap' | 'proses' | null;
}

export interface TrashItem extends Version {
  media_id: string;
  display_name: string;
  original_rel_path: string;
}

export interface PurgePlan {
  request_id: string;
  confirmation_token: string;
  required_phrase: string;
  expires_at: number;
  irreversible: true;
  total_bytes: number;
  items: {
    version_id: string;
    media_id: string;
    filename: string;
    size: number;
    trashed_at: number | null;
    referenced_by: ({ kind: 'project'; project_id: string; source: string } | { kind: 'lease'; lease_id: string; job: string } | { kind: 'brand'; slot: 'font' | 'logo' })[];
    protected_by: string[];
    backup: { status: 'verified' | 'unverified'; location?: string };
    purgeable: boolean;
    blockers: string[];
  }[];
}

export interface Dashboard {
  stats: {
    usage: Record<string, number>;
    media_bytes: number;
    disk: { free_bytes: number; total_bytes: number } | null;
    warnings: { code: string; advice: string }[];
  };
  gc: { ok: boolean; errors: string[]; summary: Record<string, number>; candidates: number; next_eligible: { version_id: string; eligible_at: number; filename?: string }[] };
  trash: { version_id: string; filename: string; size: number; trashed_at: number }[];
  pending_operations: number;
  corrupt_journal: number;
  backup: { verified: number; active_versions: number };
}

export type RenderStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'blocked';
export type RenderPhase = 'preflight' | 'preparing' | 'encoding' | 'verifying' | 'saving';

export interface RenderJob {
  job_id: string;
  project_id: string;
  output_name: string;
  status: RenderStatus;
  phase: RenderPhase | null;
  progress: number;
  created_at: number;
  finished_at: number | null;
  output: { name: string; size: number; hash: string; duration_ms: number; width: number; height: number; metadata_clean: true; kept_tags: string[] } | null;
  problems: { code: string; media_id?: string; version_id?: string; issues?: GuardIssue[] }[];
  error: { code: string; message: string } | null;
  /** Render di komputer pengguna; pindah_server = programnya berhenti menjawab, dilanjutkan server. */
  tempat?: 'komputer' | 'pindah_server';
}

/** "Render di komputer ini" (23 Des): komputer milik akun ini yang tersambung. */
export interface RenderLokalInfo {
  /** Ada komputer yang programnya sedang jalan. */
  siap: boolean;
  perangkat: { id: string; nama: string; aktif: boolean; dibuat: number }[];
  /** Program untuk diunduh; null = belum dipasang di server. */
  program: { size: number } | null;
}

export interface RenderOutputFile {
  name: string;
  size: number;
  mtime_ms: number;
}

/** §29 Katalog Produk per brand. */
export interface KatalogWarna {
  id: string;
  nama: string;
  ref: { media_id: string; version_id: string };
}
export interface KatalogProduk {
  id: string;
  nama: string;
  jenis: 'atasan' | 'bawahan';
  deskripsi: string;
  warna: KatalogWarna[];
}
export interface Katalog {
  brand_id: string;
  revision: number;
  produk: KatalogProduk[];
}
/** §29 Beat Spot Ganti Outfit settings (tahap siapkan is set by the server). */
export interface OutfitSettingsInput {
  /** Wajib di jalur lama (4-4-4); di mode pola sound = video contoh, diisi server. */
  sound?: string;
  model_sendiri: true;
  teks_atas?: string | null;
  judul_akhir?: string | null;
  sub_akhir?: string | null;
  look?: Record<string, { atasan?: string | null; bawahan?: string | null }>;
  target?: Record<string, 'utama' | 'semua'>;
  seed?: number;
  /** §33.4 mode pola: pola diambil SERVER (job pola yang sah atau Pola tersimpan); browser tidak pernah mengirim angka pola. */
  pola_dari?: { job_id: string } | { tersimpan: string };
  /** id adegan (a1, a2, …) → id footage sumber; look / target / kunci memakai id adegan. */
  adegan?: { id: string; footage: string }[];
  kunci?: string[];
  logo_pola?: LogoPola;
  penutup?: 'brand' | 'katalog' | 'tanpa';
  /** §33.10 "Melambat sebelum berhenti": ketukan terakhir jalan diputar pelan (0 = mati, 1-3). Tidak dikirim = mati. */
  lambat_ketukan?: number;
  /** `false` = gambar AI baru dibuat sesudah "Buat gambar" (langkah 3). */
  mulai_gambar?: boolean;
}
export type LogoPola = 'kiri_tengah_kanan' | 'kiri_kanan' | 'tetap_kanan' | 'mati';
export interface OutfitLook {
  id: string;
  produk: string;
  nama_produk: string;
  warna: string;
}
export interface OutfitItem {
  footage: string;
  nama: string;
  orang: number;
  target: 'utama' | 'semua';
  jalan: { ketukan: number; mulai: number };
  look: { atasan: OutfitLook | null; bawahan: OutfitLook | null; dipilih: 'tim' | 'otomatis' };
  gambar: { status: 'menunggu' | 'membuat' | 'siap' | 'gagal'; ulang: number; ulang_sisa: number; alasan: string | null; dipakai_ulang: boolean };
  qc: { lulus: boolean; cek: { cek: string; lulus: boolean; ket: string }[] } | null;
  adegan: string | null;
  sumber_footage: string;
  diam_ketukan: number | null;
  perlu_gambar: boolean;
  terkunci: boolean;
  logo_posisi: 'kiri' | 'tengah' | 'kanan' | null;
}
export interface OutfitPerkiraanBiaya {
  jumlah_gambar: number;
  harga_per_gambar: number | null;
  total: number | null;
  mata_uang: 'IDR' | 'USD';
  batas: number | null;
  terpakai: number;
}
export interface OutfitView {
  job_id: string;
  siapkan: EngineJob;
  rakit: EngineJob | null;
  bpm: number | null;
  durasi: number | null;
  teks_atas: string | null;
  peringatan: string[];
  items: OutfitItem[];
  tahap: 'menyiapkan' | 'menunggu_gambar' | 'membuat_gambar' | 'merakit' | 'siap' | 'ditolak' | 'gagal' | 'berhenti';
  pengaturan: (OutfitSettingsInput & { look: Record<string, { atasan?: string | null; bawahan?: string | null }>; target: Record<string, 'utama' | 'semua'> }) | null;
  pola: { asal: string | null; adegan: number; bpm: number | null } | null;
  penutup: { jenis: 'brand' | 'katalog' | 'tanpa'; ketukan: number; detik: number | null; peringatan: string[] } | null;
  logo: { pola: LogoPola; posisi: ('kiri' | 'tengah' | 'kanan' | null)[] } | null;
  mulai_gambar: boolean;
  perkiraan_gambar: number;
  perkiraan_biaya?: OutfitPerkiraanBiaya;
}
export interface ImageAiUsage {
  bulan: string;
  gambar: number;
  biaya: number;
  batas: number | null;
  mata_uang: 'IDR' | 'USD';
  harga_per_gambar: number | null;
}

/** Halaman Hasil: satu file render beserta proyeknya. */
/** R12a: AI gambar settings as the browser sees them (no key). */
export interface ImageAiView {
  provider: 'openai' | 'gemini' | 'beliapi' | 'apimart' | 'lainnya' | null;
  endpoint: string | null;
  model: string | null;
  budget: { amount: number | null; currency: 'IDR' | 'USD' };
  /** §29: estimated price of one picture (same currency as the budget). */
  harga_per_gambar: number | null;
  model_terdeteksi: string | null;
  model_dipakai: string | null;
  key_saved: boolean;
  key_hint: string | null;
  last_test: { at: number; ok: boolean; message: string } | null;
  providers: { id: 'openai' | 'gemini' | 'beliapi' | 'apimart' | 'lainnya'; label: string; model_hint: string; needs_endpoint: boolean }[];
}


export interface OutputItem {
  project_id: string;
  project_name: string;
  name: string;
  size: number;
  mtime_ms: number;
  variant?: { master_id: string; number: number; uji: boolean };
}

export interface RenderTools {
  ok: boolean;
  version: string | null;
  problems: string[];
  font: boolean;
}

// ------------------------------------------------------------ Copilot (W11)
export interface PlanOperation {
  op: EditOp;
  label: string;
}
export interface EditPlan {
  schema_version: 1;
  plan_id: string;
  project_id: string;
  project_revision: number;
  source: 'local' | 'ai' | 'transcript' | 'analysis' | 'engine';
  prompt: string;
  operations: PlanOperation[];
  rationale: string;
  warnings: string[];
  cost_estimate: { usd: number; note: string };
  requires_approval: true;
  provider: { connection_id: string; provider: string; model: string } | null;
  created_at: number;
}
export interface DiffItem {
  kind: 'add' | 'remove' | 'change' | 'canvas';
  summary: string;
}
export type PlanReply = { plan: EditPlan; diff: DiffItem[]; unsupported?: undefined } | { plan: null; diff?: undefined; unsupported: { message: string; examples: string[]; ai_available: boolean } };
export interface ApplyReply {
  project: Project;
  plan: EditPlan;
  status: 'applied';
  applied_revision: number;
  accepted: number[];
  already_applied: boolean;
}

// ------------------------------------------------------------ AI providers (W12/W13)
export type ProviderId = 'anthropic' | 'openai' | 'gemini' | 'openai_compatible';
export type Capability = 'planner' | 'transcription';
export interface Prices {
  input_per_mtok: number;
  output_per_mtok: number;
  per_audio_minute: number;
}
export interface AiConnection {
  connection_id: string;
  provider: ProviderId;
  label: string;
  model: string;
  capabilities: Capability[];
  base_url: string | null;
  priority: number;
  enabled: boolean;
  prices: Prices;
  key_hint: string | null;
  has_key: boolean;
  status: 'untested' | 'ok' | 'error' | 'needs_admin';
  last_error: { class: string; status: number | null; message: string; at: number } | null;
  last_test_at: number | null;
  cooldown_until: number;
  cooling_down: boolean;
}
export interface AiSettings {
  mode: 'local' | 'auto' | 'ai';
  failover: boolean;
  max_retries: number;
  timeout_ms: number;
  cooldown_ms: number;
  max_output_tokens: number;
  budget: { daily_usd: number; monthly_usd: number; per_request_usd: number };
}
export interface AiCatalogItem {
  provider: ProviderId;
  label: string;
  base_url: string | null;
  capabilities: Capability[];
  key_required: boolean;
  model_hint: string;
}
export interface AiLogEntry {
  ts: number;
  op: string;
  outcome: string;
  provider?: string;
  model?: string;
  capability?: string;
  error_class?: string | null;
  status?: number | null;
  cost_usd?: number;
  request_id?: string | null;
  reason?: string;
}

export interface AiUsage {
  budget: AiSettings['budget'];
  today: { usd: number; calls: number };
  month: { usd: number; calls: number };
  in_flight_usd: number;
  by_model: { provider: string; model: string; calls: number; failed: number; usd: number; input_tokens: number; output_tokens: number; audio_seconds: number }[];
}

// ------------------------------------------------------------ Transcripts (W14)
export interface Cue {
  cue_id: string;
  start_ms: number;
  end_ms: number;
  text: string;
}
export interface TranscriptSummary {
  transcript_id: string;
  project_id: string;
  media_id: string;
  version_id: string;
  language: string | null;
  provider: string;
  model: string;
  source_duration_ms: number;
  created_at: number;
  updated_at: number;
  rev: number;
  edited: boolean;
  cue_count: number;
}
export interface TranscriptFull extends Omit<TranscriptSummary, 'cue_count'> {
  cues: Cue[];
  word_count: number;
}
export interface SttJob {
  job_id: string;
  project_id: string;
  version_id: string;
  status: 'running' | 'completed' | 'failed';
  phase: 'extracting' | 'transcribing' | 'saving';
  transcript_id: string | null;
  error: { code: string; message: string } | null;
  created_at: number;
  finished_at: number | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** U7: who may do what (enforced by the server). */
export type Role = 'owner' | 'editor' | 'reviewer';
/** Halaman Tim: one account allowed to sign in with Google. `env` = from .env.local (locked here). */
export interface TeamMember {
  email: string;
  role: Role;
  source: 'env' | 'web';
  added_at: number | null;
  added_by: string | null;
}
export interface ReviewComment {
  comment_id: string;
  at_ms: number;
  text: string;
  author: { email: string | null; name: string };
  created_at: number;
  revision: number;
  resolved_at: number | null;
  resolved_by: { email: string | null; name: string } | null;
}
export interface ReviewInfo {
  comments: ReviewComment[];
  decision: { status: 'lulus' | 'revisi'; revision: number; by: { email: string | null; name: string }; at: number; note: string } | null;
  state: 'belum' | 'lulus' | 'revisi' | 'berubah';
  revision: number;
}

export interface Session {
  /** U7 (missing on servers before roles = owner). */
  role?: Role;
  actor: string;
  workspace_id: string;
  storage_backend: string;
  auth: 'local' | 'google';
  user: { email: string; name: string } | null;
}

/** Public: which login the server uses. */
export async function authMode(base = ''): Promise<'local' | 'google'> {
  const r = await fetch(`${base}/api/auth/mode`);
  if (!r.ok) throw new ApiError(r.status, 'UNKNOWN', `HTTP ${r.status}`);
  const data = (await r.json()) as { mode?: string };
  return data.mode === 'google' ? 'google' : 'local';
}

// ---- U6 engine runner (Generate Otomatis / Batch Remix)
export type EngineState = 'menunggu' | 'berjalan' | 'siap' | 'ditolak' | 'gagal';
/** R34 (contract §21). */
/** Suara owner (contract §23). */
export interface SuaraOwnerList {
  contoh: { media_id: string; version_id: string }[];
  dihapus: string[];
}
export interface SuaraProfilView {
  job_id: string;
  status: 'siap' | 'kurang_contoh' | 'perlu_latih_ulang' | 'ditolak' | 'lain';
  alasan: string;
  contoh: { kunci: string | null; media_id: string | null; durasi: number; durasi_bersih: number; snr_db: number | null; musik: boolean; clipping: boolean; dipakai: boolean; alasan: string }[];
  durasi_bersih_total: number;
  target_dtk: [number, number];
  minimal_dtk: number;
  backend: string;
  dilatih_pada: string | null;
  contoh_hasil: { teks: string; ref: { media_id: string; version_id: string } | null }[];
  suara_terpasang?: boolean;
  cadangan?: { id: string; dilatih_pada: string | null }[];
}
export interface TtsVoice {
  id: string;
  nama: string;
  bahasa: string;
  gender: string;
  backend: string;
}
/** §28 readers: andika (Windows) | chatterbox | §38 libra; `gaya` = the reader understands speaking styles. */
export type TtsModelId = 'andika' | 'chatterbox' | 'libra';
export interface TtsModelInfo {
  id: TtsModelId;
  nama: string;
  siap: boolean;
  gaya: boolean;
}
export interface TtsGayaInfo {
  id: string;
  label: string;
  jeda_ms: number;
}
export interface TtsRequest {
  teks?: string;
  kalimat?: string[];
  suara: string;
  kecepatan: number;
  jeda_ms: number;
  model?: TtsModelId;
  gaya?: string;
  perkuat_warna?: boolean;
  /** §38 Libra only. */
  tempo?: 'pelan' | 'cepat';
  libra_suara?: string;
  seed?: number;
  bagian?: boolean;
}
export type { VoIndex } from '../../../packages/core/dist/storage/voText.js';
import type { VoIndex } from '../../../packages/core/dist/storage/voText.js';
export interface VisualView {
  job_id: string;
  alat: 'deteksi' | 'reframe' | 'lacak' | 'hapus_latar' | 'perjelas';
  hasil: { media_id: string; version_id: string } | null;
  masker: { media_id: string; version_id: string } | null;
  info: Record<string, unknown>;
  data: Record<string, unknown> | null;
}
/** Audit 4 Des: pages kept open (Buat video) re-read the brand list when a brand is saved / added / deleted. */
export const BRANDS_EVENT = 'ms:brands-berubah';
function brandsBerubah<T>(v: T): T {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(BRANDS_EVENT));
  return v;
}
export interface TtsView {
  job_id: string;
  suara: string;
  kecepatan: number;
  jeda_ms: number;
  total_durasi: number;
  model?: string;
  gaya?: string | null;
  kata_perkiraan?: boolean;
  gabungan: { media_id: string; version_id: string } | null;
  aset_id: string | null;
  perkuat_warna?: boolean;
  tulisan?: string | null;
  peringatan?: string | null;
  kalimat: { no: number; teks: string; mulai: number; akhir: number; durasi: number; kata: { teks: string; mulai: number; akhir: number }[]; ref: { media_id: string; version_id: string } | null }[];
}
export interface EngineJob {
  job_id: string;
  project_id: string;
  mode: 'generate' | 'batch' | 'ulang' | 'pisah' | 'transfer' | 'beatspot' | 'outfit' | 'pola' | 'tts' | 'visual' | 'suara_profil';
  state: EngineState;
  tahap: string;
  persen: number;
  pesan: string;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  exit_code: number | null;
  /** Alasan gagal / ditolak, sudah kalimat biasa (tampilkan apa adanya). */
  alasan: string | null;
  /** C7: dibatalkan pemakai: tulis "Dibatalkan", bukan "gagal". */
  dibatalkan?: boolean;
  /** Mesin yang terpasang belum mendukung perintah ini (panel menampilkan pesan khusus). */
  mesin_belum_mendukung?: boolean;
}
/** A2: sebab Batch Remix ditolak mesin ("tidak ada varian"); semua kalimat biasa, siap tampil. */
export interface PenolakanBatch {
  alasan: string;
  /** "Narasi yang tidak dipakai beserta sebabnya"; `tindakan` kosong = jangan tampilkan baris saran. */
  narasi_tidak_dipakai: { id: string; pesan: string; tindakan: string }[];
  /** "Kenapa calon varian ditolak". */
  calon_ditolak: { jumlah: number; pesan: string; tindakan: string }[];
  saran: string[];
}
export interface EngineBrief {
  produk: string;
  varian: string;
  harga: string;
  placement: 'tiktok' | 'instagram' | 'shopee' | 'youtube';
  catatan: string;
}
export interface EngineStart {
  mode: 'generate' | 'batch';
  sources: { kunci: string; ref: { media_id: string; version_id: string } }[];
  preset: string;
  brief: EngineBrief;
  ai: boolean;
  mode_ops?: 'kompat' | 'u3';
  audio_pilihan?: AudioPilihan;
  batch?: { batch: string; jumlah: number; tujuan: string; hak_pakai_jelas?: boolean; akun_sendiri?: string[]; vo_batch?: string; /** Tidak dipakai lagi (16 Des): Batch Remix dikunci narasi saja; server mengabaikannya. */ izinkan_musik_tanpa_lisensi?: boolean; buang_otomatis?: string[] };
  /** R26: overlays chosen before Generate (app only; added to the draft as overlay clips). */
  overlay?: JobOverlay[];
  /** R28: end card for this job — a file, null = none; absent = Brand Kit default. */
  penutup?: { ref: { media_id: string; version_id: string } } | null;
  /** R37: VO dari Library (§22). */
  vo?: JobVo;
  /** Template Batch Remix (hanya mode batch): logo merek + video penutup untuk semua varian. Tidak dikirim = seperti sebelumnya. */
  template?: { nama?: string; logo: TemplateLogo; penutup: { ref: { media_id: string; version_id: string } } | null };
}
/** R26: one overlay of a "Buat video" job. */
export interface JobOverlay {
  ref: { media_id: string; version_id: string };
  overlay: Overlay;
  dari_ms?: number;
  sampai_ms?: number;
}
/** Footage backup folders (Storage) + the background verification. */
export interface BackupInfo {
  lokasi: { location_id: string; nama: string; path?: string; registered_at: number; terverifikasi: number; terakhir: number | null }[];
  verifikasi: { location_id: string | null; state: 'idle' | 'berjalan' | 'selesai' | 'gagal'; started_at: number | null; finished_at: number | null; hasil: { scanned: number; hashed: number; matched: number } | null; alasan: string | null };
}
/** R16 Beat Spot settings (contract §16), the team's choices included. */
export interface BeatspotSettings {
  sound: string | null;
  bpm: number | null;
  ketukan_per_potong: 'auto' | 1 | 2 | 4;
  durasi: [number, number];
  tagline: string | null;
  urutan_shot: string[];
  kecualikan_shot: string[];
  sumber_orang: Record<string, 'kreator' | 'umum'>;
  seed: number;
}
export interface EngineBeatspotStart {
  mode: 'beatspot';
  sources: { kunci: string; ref: { media_id: string; version_id: string } }[];
  beatspot: Partial<BeatspotSettings>;
  preset?: string;
  audio_pilihan?: AudioPilihan;
  /** R37: VO dari Library (§22). */
  vo?: JobVo;
}
/** R37: a brand VO (jenis `vo`) as the main voice of the job (KONTRAK-ENGINE §22). */
export interface JobVo {
  aset: string;
  suara_footage: 'mati' | 'pelan' | 'asli';
  subtitle: boolean;
}
export interface BeatspotCut {
  no: number;
  mulai: number;
  durasi: number;
  shot: string;
  footage: string;
  in: number;
  skor: number | null;
  alasan: string;
  sumber_orang: 'kreator' | 'umum';
}
export interface BeatspotCandidate {
  id: string;
  footage: string;
  dari: number;
  sampai: number;
  orang: number | null;
  framing: string;
  skor: number | null;
  dipakai: boolean;
  sumber_orang: 'kreator' | 'umum';
}
export interface BeatspotView {
  job_id: string;
  laporan: { bpm: number; sumber_ketukan: string; ketukan_per_potong: number; durasi: number; end_card_dtk: number; potongan: BeatspotCut[]; kandidat: BeatspotCandidate[]; dibuang: { id: string; alasan: string }[] } | null;
  pengaturan: BeatspotSettings | null;
  sumber: { kunci: string; id: string; nama: string; sound: boolean }[];
}
/** R11 Motion Transfer: one reference video + a Brand Kit product → scenes + prompts to copy. */
export interface EngineTransferStart {
  mode: 'transfer';
  sources: [{ kunci: '$sumber'; ref: { media_id: string; version_id: string } }];
  produk?: string;
  deskripsi_produk?: string;
}
export interface TransferScene {
  /** Engine scene numbers ("3" or "3+4"). */
  id: string;
  nos: number[];
  dari: number;
  sampai: number;
  durasi: number;
  gambar_no: number;
  prompt_gambar: string;
  prompt_gerak: string;
  sumber: 'mesin' | 'tim';
}
export interface TransferView {
  job_id: string;
  referensi: string;
  durasi: number;
  produk: string;
  catatan: string;
  adegan: TransferScene[];
  jumlah_mesin: number;
  diubah: boolean;
  versi: number;
  /** The reference video is used whole (one picture + one clip per variation). */
  utuh?: boolean;
  /** `utuh` only: the video itself has hard cuts. */
  ganti_adegan?: boolean;
}
/** Pisah Audio + Shot Library: the project's uploaded videos → one batch in the engine. */
export interface EnginePisahStart {
  mode: 'pisah';
  sources: { kunci: string; ref: { media_id: string; version_id: string } }[];
  pisah: { batch: string; video_saja?: boolean };
}
export interface PisahResult {
  batch: string | null;
  files: { file: string; video: boolean; vokal: boolean; musik: boolean }[];
  /** Uploads the engine skipped (broken / not a video). */
  ditolak: { file: string; alasan: string }[];
  /** Video rusak / gagal diproses: dilewati, video lain tetap selesai. `alasan` kalimat biasa. */
  video_gagal: { file: string; alasan: string }[];
  alasan: string | null;
}
/** One batch in the engine's konten/ (`engine daftar_batch`). */
export interface EngineBatchInfo {
  batch: string;
  upload: number;
  footage: number;
  vo: number;
  musik: number;
  dipisah: boolean;
  dipisah_pada: number | null;
  shot_library: boolean;
  jumlah_shot: number;
  siap_batch: boolean;
  /** Waktu folder batch terakhir berubah; daftar sudah terurut dengannya (terbaru di atas). */
  diubah_pada: number | null;
  /** Daftar potongan rusak (proses terputus): tidak siap; unggah ulang videonya. */
  pustaka_rusak: boolean;
  /** Potongan yang sudah dicek gambar diam; null = belum ada Shot Library. */
  beku_dicek: number | null;
  /** Kalimat biasa untuk pemakai (tampilkan apa adanya di samping nama batch). */
  peringatan: string[];
}
export interface LibraryShot {
  id: string;
  footage: string;
  dari: number;
  sampai: number;
  label: Record<string, string | number | boolean>;
  tag: string[];
  ucapan: string | null;
  teks: string[];
  thumb: boolean;
  koreksi: boolean;
}
export interface ShotLibrary {
  batch: string;
  footage: { id: string; durasi: number | null }[];
  shots: LibraryShot[];
}
export interface BatchLine {
  teks: string;
  dari: number;
  sampai: number;
  shot: string[];
  /** Des 2026: claims the sentence names (engine report), when present. */
  klaim?: string[];
  /** true = a shot under it shows the claim; false = no demo shot yet; null = names no claim. */
  cocok?: boolean | null;
}
/** Des 2026: the owner's claim tags of one shot (`klaim: []` = shows nothing, replaces the engine's guess). */
export interface ShotTag {
  klaim: string[];
  sumber: 'owner';
  updated_at: number;
}
/** Change owner tags: exact tags per shot (`null` = back to automatic), and/or add/remove on many shots. */
export interface ShotTagChange {
  set?: Record<string, string[] | null>;
  shots?: string[];
  tambah?: string[];
  hapus?: string[];
}
/** Engine plan summary (KONTRAK-ENGINE §5.1); every field optional — the engine writes it. */
export interface EngineRencana {
  status?: string;
  /** target null = no length limit (owner, 13 Nov); saran = the preset's suggestion, info only. */
  durasi?: { mentah?: number; akhir?: number; target?: number[] | null; saran?: number[] | null };
  dibuang?: { dari?: number; sampai?: number; jenis?: string; teks?: string }[];
  hook?: { teks?: string };
  kata_kunci?: { teks?: string; detik?: number }[];
  efek?: { jenis?: string }[];
  audio?: { sfx?: number; musik?: string | null; alasan_tanpa_musik?: string | null; lisensi_musik?: string | null };
  posisi_caption?: number | null;
  cta?: string;
  menunggu_u3?: string[];
  /** §26: several footage joined by the engine (in the order chosen), seconds / ms on the joined video. */
  sumber_gabungan?: { kunci?: string; durasi?: number; bagian?: { kunci: string; mulai_ms: number; durasi_ms: number; suara?: boolean; utuh?: boolean }[] };
  /** §27: how the engine read the team's prompt (brief.catatan). */
  instruksi_tim?: {
    teks?: string;
    dipahami?: { kalimat: string; aksi?: string; footage?: number[]; teks?: string; ditemukan?: number; hasil?: { footage: number; kata_dibuang?: number }[] }[];
    otomatis?: { kalimat: string; catatan?: string }[];
    tidak_dipahami?: { kalimat: string; alasan?: string }[];
  };
}
export interface EngineQc {
  butir: { butir: string; lulus: boolean; nilai?: unknown }[];
}
export interface BatchRow {
  id: string;
  vo?: string;
  hook?: string;
  shot?: string[];
  musik?: string | null;
  durasi?: number;
  cta?: string;
  bukan_iklan?: boolean;
  qc_lulus?: boolean;
  /** VO sentence → shots (engine), or the subtitle clips of ops.json (`ops`, no shots). */
  kalimat?: BatchLine[];
  kalimat_sumber?: 'mesin' | 'ops' | null;
  /** Contract v0.3.3 §10: the engine found this row invalid (reason); never approvable. */
  rusak?: string;
  /** Kontrak §34: hasil cek semua peringatan. ⚠ di tabel bila `qc_lulus === false` atau `bukan_iklan`. */
  status_cek?: 'lulus' | 'perhatian' | 'gagal';
  /** Klik ⚠: daftar alasan. Level `block` paling atas. `pesan` kalimat biasa (sudah memuat saran). */
  peringatan?: BatchPeringatan[];
  /** Kalimat narasi yang dibuang mesin di varian ini (mis. menyebut merek lain), dengan teks aslinya. */
  kalimat_dibuang?: { teks: string; pesan: string; kelompok: string; dari: number | null; sampai: number | null }[];
  /** Aturan "Pilih semua": false untuk varian ⚠, UJI, atau rusak (boleh dipilih satu-satu setelah alasannya terlihat). */
  ikut_pilih_semua?: boolean;
}
export interface BatchPeringatan {
  level: 'info' | 'warn' | 'block';
  jenis: string;
  pesan: string;
  detik?: number;
}
export type BatchRowStatus = 'usul' | 'disetujui' | 'dicoret';
/** A row's saved decision; `rusak` = the engine's plan cannot become a timeline (row stays unapproved). */
export interface BatchDecision {
  status: BatchRowStatus;
  project_id: string | null;
  rusak?: string;
}
export interface BatchTable {
  batch?: string;
  jumlah_diminta?: number;
  jumlah_jadi?: number;
  alasan_kurang?: string | null;
  vo_batch?: string | null;
  /** Narasi yang tidak dipakai beserta sebabnya. `tindakan` kosong = jangan tampilkan baris saran. Entri "hanya jadi gambar" boleh disembunyikan. */
  vo_ditolak?: { id: string; pesan: string; tindakan: string }[];
  /** Kenapa calon varian ditolak (urut dari yang terbanyak). */
  calon_ditolak_pesan?: { jumlah: number; pesan: string; tindakan: string }[];
  saran_tindakan?: string[];
  musik_dilewati?: { pesan: string }[];
  varian: BatchRow[];
}

/** Paket 1 timeline visuals (server: packages/core/src/storage/visuals.ts). */
export interface MediaVisuals {
  version_id: string;
  duration_ms: number;
  /** base64, one byte 0–255 per bucket_ms; null = no audio. */
  peaks: { bucket_ms: number; data: string } | null;
  /** One JPEG (base64) with `count` frames side by side; frame i = source time i*interval_ms. */
  thumbs: { interval_ms: number; count: number; frame_w: number; frame_h: number; jpeg: string } | null;
}

/** C8: paling banyak gambar kecil per panggilan ke server (sama dengan THUMBS_PER_CALL di core). */
export const THUMBS_PER_CALL = 20;
/** Des 2026: how long a prefetched project / media answer may be used by the editor. */
export const PREFETCH_TTL_MS = 10_000;
/** Des 2026: how old the cached whole-workspace media list may be to draw a re-opened editor first. */
export const MEDIA_CACHE_MS = 30_000;

export function createApi(token: string | null, base = '') {
  const authHeaders = (): Record<string, string> => ({ 'x-motion-request': '1', ...(token ? { authorization: `Bearer ${token}` } : {}) });
  async function call<T>(method: string, path: string, init: { json?: unknown; body?: Blob | File; headers?: Record<string, string> } = {}): Promise<T> {
    const headers: Record<string, string> = { ...authHeaders(), ...init.headers };
    let body: BodyInit | undefined;
    if (init.json !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(init.json);
    } else if (init.body) body = init.body;
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, { method, headers, ...(body !== undefined ? { body } : {}) });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Server tidak bisa dihubungi. Pastikan server masih jalan.');
    }
    const data = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string } } & T;
    if (!res.ok) throw new ApiError(res.status, data.error?.code ?? 'UNKNOWN', data.error?.message ?? `HTTP ${res.status}`);
    return data;
  }

  // Des 2026 (lag Batch → "Buka di Edit"): one in-flight request per media query (the editor, a
  // prefetch and a panel asking at once share it), the last whole-workspace list kept briefly so a
  // re-opened editor draws at once (then refreshes), and a short-lived project prefetch.
  const mediaInFlight = new Map<string, Promise<Media[]>>();
  let mediaAll: { at: number; list: Media[] } | null = null;
  const prefetched = new Map<string, { at: number; p: Promise<unknown> }>();
  const fetchMedia = (query: string): Promise<Media[]> => {
    const hit = mediaInFlight.get(query);
    if (hit) return hit;
    const p = call<{ media: Media[] }>('GET', `/api/media?${query}`)
      .then((r) => {
        if (query === 'scope=all') mediaAll = { at: Date.now(), list: r.media };
        return r.media;
      })
      .finally(() => mediaInFlight.delete(query));
    mediaInFlight.set(query, p);
    return p;
  };
  const projectOne = (id: string) => call<{ project: Project }>('GET', `/api/projects/${encodeURIComponent(id)}`).then((r) => r.project);
  const takePrefetched = <T,>(key: string): Promise<T> | null => {
    const e = prefetched.get(key);
    if (!e) return null;
    prefetched.delete(key);
    return Date.now() - e.at <= PREFETCH_TTL_MS ? (e.p as Promise<T>) : null;
  };

  const out = {
    session: () => call<Session>('GET', '/api/session'),
    logout: () => call<{ ok: true }>('POST', '/api/auth/logout', { json: {} }),
    projects: () => call<{ projects: ProjectSummary[] }>('GET', '/api/projects').then((r) => r.projects),
    createProject: (name: string, fitur?: ProjectFitur) => call<{ project: ProjectSummary }>('POST', '/api/projects', { json: fitur ? { name, fitur } : { name } }).then((r) => r.project),
    project: projectOne,
    brand: () => call<{ brand: BrandKit }>('GET', '/api/brand').then((r) => r.brand),
    saveBrand: (expected_revision: number, kit: BrandKitInput) => call<{ brand: BrandKit }>('POST', '/api/brand', { json: { expected_revision, kit } }).then((r) => brandsBerubah(r.brand)),
    // U1: brands
    brands: () => call<{ brands: BrandKit[]; default_id: string | null }>('GET', '/api/brands'),
    brandById: (id: string) => call<{ brand: BrandKit }>('GET', `/api/brands/${encodeURIComponent(id)}`).then((r) => r.brand),
    /** R36: pairs learned from editor corrections (+ ignored words). */
    /** R38a: the brand's library + files / presets other brands share with every brand. */
    brandLibrary: (id: string) => call<{ aset: BrandAsset[]; preset_teks: BrandTextPreset[] }>('GET', `/api/brands/${encodeURIComponent(id)}/library`),
    kamusBelajar: (id: string) => call<{ pasangan: KamusBelajarPasangan[]; abaikan: string[] }>('GET', `/api/brands/${encodeURIComponent(id)}/kamus-belajar`),
    createBrand: (kit: BrandKitInput) => (call<{ brand: BrandKit }>('POST', '/api/brands', { json: { kit } }).then((r) => r.brand)).then(brandsBerubah),
    saveBrandById: (id: string, expected_revision: number, kit: BrandKitInput) => (call<{ brand: BrandKit }>('POST', `/api/brands/${encodeURIComponent(id)}`, { json: { expected_revision, kit } }).then((r) => r.brand)).then(brandsBerubah),
    /** R13: copy a Brand Kit (with presets) as a new brand. */
    duplicateBrand: (id: string, name: string, kode?: string) =>
      call<{ brand: BrandKit }>('POST', `/api/brands/${encodeURIComponent(id)}/duplicate`, { json: { name, ...(kode ? { kode } : {}) } }).then((r) => brandsBerubah(r.brand)),
    setDefaultBrand: (id: string) => (call<{ default_id: string }>('POST', `/api/brands/${encodeURIComponent(id)}/default`, { json: {} })).then(brandsBerubah),
    deleteBrand: (id: string) => (call<{ deleted: string }>('POST', `/api/brands/${encodeURIComponent(id)}/delete`, { json: {} })).then(brandsBerubah),
    exportBrand: (id: string) => call<{ export: Record<string, unknown> }>('GET', `/api/brands/${encodeURIComponent(id)}/export`).then((r) => r.export),
    /** X05: rename and/or archive (read-only) / activate. */
    updateProject: (id: string, expected_revision: number, patch: { name?: string; status?: 'active' | 'archived'; brand_id?: string | null; fitur?: ProjectFitur }) =>
      call<{ project: Project }>('POST', `/api/projects/${encodeURIComponent(id)}/meta`, { json: { expected_revision, ...patch } }).then((r) => r.project),
    /** Keluhan tim 24 Nov: delete a project from the list → Trash (restorable, media kept). */
    deleteProject: (id: string, expected_revision: number) => call<{ project: Project }>('POST', `/api/projects/${encodeURIComponent(id)}/hapus`, { json: { expected_revision } }).then((r) => r.project),
    trashedProjects: () => call<{ projects: TrashedProject[] }>('GET', '/api/trash/projects').then((r) => r.projects),
    restoreProject: (id: string) => call<{ project: ProjectSummary }>('POST', `/api/trash/projects/${encodeURIComponent(id)}/restore`, { json: {} }).then((r) => r.project),
    duplicateProject: (id: string, name?: string) =>
      call<{ project: ProjectSummary }>('POST', `/api/projects/${encodeURIComponent(id)}/duplicate`, { json: name ? { name } : {} }).then((r) => r.project),
    exportProject: (id: string) => call<{ export: ProjectExport }>('GET', `/api/projects/${encodeURIComponent(id)}/export`).then((r) => r.export),
    importProject: (data: unknown, name?: string) => call<{ project: ProjectSummary; remapped: number }>('POST', '/api/projects/import', { json: name ? { data, name } : { data } }),
    /** Server applies the ops atomically and returns the new revision (409 CONFLICT if stale). */
    editProject: (id: string, expected_revision: number, ops: EditOp[]) =>
      call<{ project: Project }>('POST', `/api/projects/${encodeURIComponent(id)}/edit`, { json: { expected_revision, ops } }).then((r) => r.project),
    stepHistory: (id: string, expected_revision: number, direction: 'undo' | 'redo') =>
      call<{ project: Project }>('POST', `/api/projects/${encodeURIComponent(id)}/${direction}`, { json: { expected_revision } }).then((r) => r.project),
    /** `used_by` (Des 2026): only the media that project's clips use + its own uploads (small, fast). */
    media: (q: { scope?: 'all' | 'shared' | 'project'; project_id?: string; used_by?: string } = {}) => {
      const p = new URLSearchParams();
      if (q.scope) p.set('scope', q.scope);
      if (q.project_id) p.set('project_id', q.project_id);
      if (q.used_by) p.set('used_by', q.used_by);
      return fetchMedia(p.toString());
    },
    /** Upload with progress (XHR: fetch has no upload progress). Bytes go raw; the server hashes them. */
    /** R18 §17.4: the example presets ("Isi contoh preset Aysilla"). */
    presetContoh: () => call<{ presets: BrandPreset[] }>('GET', '/api/preset-contoh').then((r) => r.presets),
    backup: () => call<BackupInfo>('GET', '/api/backup'),
    backupAdd: (folder: string) => call<BackupInfo>('POST', '/api/backup/lokasi', { json: { path: folder } }),
    backupVerify: (locationId: string) => call<BackupInfo>('POST', `/api/backup/lokasi/${encodeURIComponent(locationId)}/verifikasi`, { json: {} }),
    /** Upload queue on the server (all pages / team members): one running, how many waiting. */
    importQueue: () => call<{ berjalan: boolean; menunggu: number }>('GET', '/api/media/import/antrean'),
    importFile: (file: File, scope: { kind: 'shared' } | { kind: 'project'; project_id: string }, onProgress?: (fraction: number) => void) => {
      const p = new URLSearchParams({ scope: scope.kind });
      if (scope.kind === 'project') p.set('project_id', scope.project_id);
      return new Promise<{ media_id: string; version: Version; duplicate: boolean }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${base}/api/media/import?${p}`);
        for (const [k, v] of Object.entries(authHeaders())) xhr.setRequestHeader(k, v);
        xhr.setRequestHeader('content-type', 'application/octet-stream');
        xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress?.(e.loaded / e.total);
        };
        xhr.onerror = () => reject(new ApiError(0, 'NETWORK', 'Upload terputus. Pastikan server masih jalan.'));
        xhr.onload = () => {
          let data: { error?: { code: string; message: string } } = {};
          try {
            data = JSON.parse(xhr.responseText || '{}');
          } catch {
            /* non-JSON reply */
          }
          if (xhr.status >= 200 && xhr.status < 300) resolve(data as { media_id: string; version: Version; duplicate: boolean });
          else reject(new ApiError(xhr.status, data.error?.code ?? 'UNKNOWN', data.error?.message ?? `HTTP ${xhr.status}`));
        };
        xhr.send(file);
      });
    },
    /** Owner 25 Nov 2026: the server downloads a Google Drive share link ("Siapa saja yang memiliki link") and imports it like an upload. */
    importDriveLink: (link: string, scope: { kind: 'shared' } | { kind: 'project'; project_id: string }) => {
      const p = new URLSearchParams({ scope: scope.kind });
      if (scope.kind === 'project') p.set('project_id', scope.project_id);
      return call<{ media_id: string; version: Version; duplicate: boolean; name: string }>('POST', `/api/media/import-drive?${p}`, { json: { link } });
    },
    /** Files in a Drive folder shared by link (subfolders are listed, not opened). */
    driveFolder: (link: string) => call<{ folder_id: string; files: DriveEntry[] }>('POST', '/api/media/drive-folder', { json: { link } }),
    trash: () => call<{ items: TrashItem[] }>('GET', '/api/trash').then((r) => r.items),
    restore: (versionId: string, opts: { on_conflict?: 'ask' | 'alternate' } = {}) =>
      call<{ result: { status: 'restored' | 'conflict' | 'failed'; reason?: string; wanted?: string; suggested?: string } }>('POST', `/api/trash/${encodeURIComponent(versionId)}/restore`, { json: opts }).then((r) => r.result),
    purgeProjects: (ids: string[], typedPhrase: string) => call<{ result: PurgeProjectsResult }>('POST', '/api/purge/projects', { json: { project_ids: ids, typed_phrase: typedPhrase } }).then((r) => r.result),
    preparePurge: (versionIds: string[]) => call<{ plan: PurgePlan }>('POST', '/api/purge/prepare', { json: { version_ids: versionIds } }).then((r) => r.plan),
    executePurge: (plan: PurgePlan, typedPhrase: string) =>
      call<{ result: { purged: string[]; blocked: { version_id: string; reasons: string[] }[]; freed_bytes: number } }>('POST', '/api/purge/execute', {
        json: { request_id: plan.request_id, confirmation_token: plan.confirmation_token, typed_phrase: typedPhrase },
      }).then((r) => r.result),
    /** Paket 1: waveform + thumbnail strip of one media version (made once on the server, cached). */
    mediaVisuals: (versionId: string) => call<{ visuals: MediaVisuals }>('GET', `/api/media/${encodeURIComponent(versionId)}/visuals`).then((r) => r.visuals),
    /** Short-lived signed playback URL for one media version (W07). */
    /** R14: ask for the light preview copy (made in the background). */
    makeProxy: (versionId: string) => call<{ proxy: 'siap' | 'proses' | 'tidak_perlu' }>('POST', `/api/media/${encodeURIComponent(versionId)}/proxy`, { json: {} }).then((r) => r.proxy),
    streamUrl: (versionId: string, opts: { stabil?: string; kecil?: boolean } = {}) => call<{ url: string; expires_at: number; mime: string; stabil?: string }>('GET', `/api/media/${encodeURIComponent(versionId)}/stream-url${opts.stabil ? `?stabil=${encodeURIComponent(opts.stabil)}` : opts.kecil ? '?kecil=1' : ''}`),
    /** R23f: stabilised copy of a video version (background job). */
    stabilStatus: (versionId: string, level: string) => call<{ stabil: 'siap' | 'proses' | 'gagal' | null; alasan: string | null }>('GET', `/api/media/${encodeURIComponent(versionId)}/stabil?level=${encodeURIComponent(level)}`),
    stabilStart: (versionId: string, level: string) => call<{ stabil: 'siap' | 'proses' }>('POST', `/api/media/${encodeURIComponent(versionId)}/stabil`, { json: { level } }),
    copilotPlan: (id: string, body: { prompt: string; selected_clip_ids?: string[]; playhead_ms?: number; mode?: 'local' | 'auto' | 'ai' }) =>
      call<PlanReply>('POST', `/api/projects/${encodeURIComponent(id)}/copilot/plan`, { json: body }),
    copilotApply: (id: string, planId: string, expected_revision: number, accept?: number[]) =>
      call<ApplyReply>('POST', `/api/projects/${encodeURIComponent(id)}/copilot/plans/${encodeURIComponent(planId)}/apply`, { json: { expected_revision, ...(accept ? { accept } : {}) } }),
    /** Diff of exactly the ticked operations (Checkpoint E E7). */
    copilotPreview: (id: string, planId: string, accept: number[]) =>
      call<{ diff: DiffItem[] }>('POST', `/api/projects/${encodeURIComponent(id)}/copilot/plans/${encodeURIComponent(planId)}/preview`, { json: { accept } }).then((r) => r.diff),
    copilotReject: (id: string, planId: string) => call<{ status: string }>('POST', `/api/projects/${encodeURIComponent(id)}/copilot/plans/${encodeURIComponent(planId)}/reject`, { json: {} }),
    aiProviders: () => call<{ connections: AiConnection[]; settings: AiSettings; catalog: AiCatalogItem[] }>('GET', '/api/ai/providers'),
    aiAdd: (body: { provider: ProviderId; label?: string; model: string; api_key?: string; capabilities: Capability[]; base_url?: string; prices: Prices }) =>
      call<{ connection: AiConnection }>('POST', '/api/ai/providers', { json: body }).then((r) => r.connection),
    aiUpdate: (id: string, patch: Partial<Pick<AiConnection, 'label' | 'model' | 'capabilities' | 'priority' | 'enabled' | 'prices'>>) =>
      call<{ connection: AiConnection }>('POST', `/api/ai/providers/${encodeURIComponent(id)}`, { json: patch }).then((r) => r.connection),
    /** 27 Nov: paste one key — the server finds its provider, picks a model and tests it. */
    aiTempel: (api_key: string) =>
      call<{ ok: true; penyedia: string; model: string; gambar: { status: 'dipakai' | 'sudah_ada' | 'tidak_bisa'; model: string | null }; connection: AiConnection; mode: AiSettings['mode'] } | { ok: false; pesan: string }>('POST', '/api/ai/tempel', { json: { api_key } }),
    aiRotate: (id: string, api_key: string) => call<{ connection: AiConnection }>('POST', `/api/ai/providers/${encodeURIComponent(id)}/key`, { json: { api_key } }).then((r) => r.connection),
    aiTest: (id: string) => call<{ result: { ok: boolean; models: number | null; model_listed: boolean | null; error: { class: string; status: number | null; message: string } | null }; connection: AiConnection }>('POST', `/api/ai/providers/${encodeURIComponent(id)}/test`, { json: {} }),
    aiRemove: (id: string) => call<{ ok: true }>('DELETE', `/api/ai/providers/${encodeURIComponent(id)}`),
    team: () => call<{ members: TeamMember[]; me: string | null; max: number }>('GET', '/api/team'),
    teamAdd: (email: string, role: Role) => call<{ member: TeamMember; members: TeamMember[] }>('POST', '/api/team', { json: { email, role } }),
    teamSetRole: (email: string, role: Role) => call<{ member: TeamMember; members: TeamMember[] }>('PUT', '/api/team', { json: { email, role } }),
    teamRemove: (email: string) => call<{ removed: string; members: TeamMember[] }>('DELETE', '/api/team', { json: { email } }),
    // R12a: AI gambar (Motion Transfer stage 2) — owner only; the key is never returned.
    imageAi: () => call<{ gambar: ImageAiView }>('GET', '/api/ai/gambar').then((r) => r.gambar),
    saveImageAi: (cfg: { provider: string | null; endpoint?: string | null; model?: string | null; budget?: { amount: number | null; currency: 'IDR' | 'USD' }; harga_per_gambar?: number | null }) =>
      call<{ gambar: ImageAiView }>('POST', '/api/ai/gambar', { json: cfg }).then((r) => r.gambar),
    setImageAiKey: (api_key: string | null) => call<{ gambar: ImageAiView }>('POST', '/api/ai/gambar/key', { json: { api_key } }).then((r) => r.gambar),
    testImageAi: () => call<{ gambar: ImageAiView }>('POST', '/api/ai/gambar/tes', { json: {} }).then((r) => r.gambar),
    imageAiUsage: () => call<{ pakai: ImageAiUsage }>('GET', '/api/ai/gambar/pakai').then((r) => r.pakai),
    // §29 Katalog Produk + Beat Spot Ganti Outfit
    katalog: (brandId: string) => call<{ katalog: Katalog }>('GET', `/api/katalog/${encodeURIComponent(brandId)}`).then((r) => r.katalog),
    saveKatalog: (brandId: string, produk: KatalogProduk[], expected_revision: number) =>
      call<{ katalog: Katalog }>('POST', `/api/katalog/${encodeURIComponent(brandId)}`, { json: { produk, expected_revision } }).then((r) => r.katalog),
    // Beat Spot "ganti baju ikut video contoh" (KONTRAK-ENGINE §33; PK-2/PK-3): baca video contoh, banding dengan AI, Pola tersimpan.
    polaStart: (id: string, sources: { kunci: string; ref: { media_id: string; version_id: string } }[], opts: { ai?: boolean } = {}) =>
      call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/pola`, { json: { sources, ...(opts.ai === false ? { ai: false } : {}) } }).then((r) => r.job),
    polaView: (id: string, jobId: string) => call<{ pola: PolaView }>('GET', `/api/projects/${encodeURIComponent(id)}/pola/${encodeURIComponent(jobId)}`).then((r) => r.pola),
    polaPilih: (id: string, jobId: string, body: { pilihan?: Record<string, 'sistem' | 'ai'>; geser?: Record<string, -1 | 0 | 1>; hapus?: string[]; tambah?: number; expected_revisi: number }) =>
      call<{ pola: PolaView }>('POST', `/api/projects/${encodeURIComponent(id)}/pola/${encodeURIComponent(jobId)}/pilih`, { json: body }).then((r) => r.pola),
    polaPeriksaAi: (id: string, jobId: string) => call<{ pola: PolaView }>('POST', `/api/projects/${encodeURIComponent(id)}/pola/${encodeURIComponent(jobId)}/periksa-ai`, { json: {} }).then((r) => r.pola),
    /** Gambar kecil hasil baca (titik_g1_sebelum, lembar_01, sampul …) sebagai Blob. */
    polaGambar: async (id: string, jobId: string, nama: string): Promise<Blob> => {
      let res: Response;
      try {
        res = await fetch(`${base}/api/projects/${encodeURIComponent(id)}/pola/${encodeURIComponent(jobId)}/gambar/${encodeURIComponent(nama)}`, { headers: authHeaders() });
      } catch {
        throw new ApiError(0, 'NETWORK', 'Server tidak bisa dihubungi. Pastikan server masih jalan.');
      }
      if (!res.ok) throw new ApiError(res.status, 'NOT_FOUND', 'Gambar tidak bisa dimuat');
      return res.blob();
    },
    templateDaftar: (brandId: string) => call<TemplateDaftar>('GET', `/api/batch-template/${encodeURIComponent(brandId)}`),
    templateSimpan: (brandId: string, body: { nama: string; logo: TemplateLogo; penutup: { media_id: string; version_id: string } | null }) =>
      call<TemplateDaftar & { id: string }>('POST', `/api/batch-template/${encodeURIComponent(brandId)}`, { json: body }),
    templateTerakhir: (brandId: string, id: string) => call<TemplateDaftar>('POST', `/api/batch-template/${encodeURIComponent(brandId)}/terakhir`, { json: { id } }),
    templateHapus: (brandId: string, id: string) => call<TemplateDaftar>('DELETE', `/api/batch-template/${encodeURIComponent(brandId)}/${encodeURIComponent(id)}`),
    polaDaftar: (brandId: string) => call<{ daftar: PolaDaftarItem[]; revision: number }>('GET', `/api/beatspot-pola/${encodeURIComponent(brandId)}`),
    polaSimpan: (brandId: string, body: { dari_job: { project_id: string; job_id: string }; nama: string; catatan?: string; pakai_pilihan?: boolean; expected_revision: number }) =>
      call<{ id: string; peringatan: string[]; daftar: PolaDaftarItem[]; revision: number }>('POST', `/api/beatspot-pola/${encodeURIComponent(brandId)}`, { json: body }),
    polaUbahTersimpan: (brandId: string, id: string, body: { nama?: string; catatan?: string; ubah?: PolaUbah; expected_revision: number }) =>
      call<{ id: string; peringatan: string[]; daftar: PolaDaftarItem[]; revision: number }>('POST', `/api/beatspot-pola/${encodeURIComponent(brandId)}/${encodeURIComponent(id)}`, { json: body }),
    polaHapus: (brandId: string, id: string, expected_revision: number) =>
      call<{ daftar: PolaDaftarItem[]; revision: number }>('DELETE', `/api/beatspot-pola/${encodeURIComponent(brandId)}/${encodeURIComponent(id)}?expected_revision=${expected_revision}`),
    outfitStart: (id: string, sources: { kunci: string; ref: { media_id: string; version_id: string } }[], outfit: OutfitSettingsInput) =>
      call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/outfit`, { json: { sources, outfit } }).then((r) => r.job),
    outfit: (id: string, jobId: string) => call<{ outfit: OutfitView; ulang_maks: number }>('GET', `/api/projects/${encodeURIComponent(id)}/outfit/${encodeURIComponent(jobId)}`),
    outfitUlang: (id: string, jobId: string, footage: string, mesin?: 'otomatis' | 'gpt_image' | 'nano_9router') => call<{ outfit: OutfitView }>('POST', `/api/projects/${encodeURIComponent(id)}/outfit/${encodeURIComponent(jobId)}/ulang`, { json: { footage, ...(mesin ? { mesin } : {}) } }).then((r) => r.outfit),
    outfitUbah: (id: string, jobId: string, change: { look?: OutfitSettingsInput['look']; target?: OutfitSettingsInput['target']; teks_atas?: string | null; judul_akhir?: string | null; sub_akhir?: string | null; kunci?: string[]; logo_pola?: LogoPola; penutup?: 'brand' | 'katalog' | 'tanpa'; lambat_ketukan?: number }) =>
      call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/outfit/${encodeURIComponent(jobId)}/ubah`, { json: change }).then((r) => r.job),
    /** §33.4 langkah 3: mulai membuat gambar AI (isi sama = job ini jalan; beda = job siapkan baru). */
    outfitBuatGambar: (id: string, jobId: string, change: { look?: OutfitSettingsInput['look']; kunci?: string[]; logo_pola?: LogoPola; penutup?: 'brand' | 'katalog' | 'tanpa'; lambat_ketukan?: number; teks_atas?: string | null; mesin?: 'otomatis' | 'gpt_image' | 'nano_9router' } = {}) =>
      call<{ job: EngineJob; baru: boolean }>('POST', `/api/projects/${encodeURIComponent(id)}/outfit/${encodeURIComponent(jobId)}/buat-gambar`, { json: change }),
    /** Alamat klip jalan satu adegan (pratinjau kasar). */
    outfitKlipUrl: (id: string, jobId: string, adegan: string) => `${base}/api/projects/${encodeURIComponent(id)}/outfit/${encodeURIComponent(jobId)}/klip/${encodeURIComponent(adegan)}`,
    outfitBerhenti: (id: string, jobId: string) => call<{ outfit: OutfitView }>('POST', `/api/projects/${encodeURIComponent(id)}/outfit/${encodeURIComponent(jobId)}/berhenti`, { json: {} }).then((r) => r.outfit),
    /** A Ganti Outfit picture as a Blob (frame | hasil | diam | end). */
    outfitImage: async (id: string, jobId: string, footage: string, jenis: 'frame' | 'hasil' | 'diam' | 'end'): Promise<Blob> => {
      let res: Response;
      try {
        res = await fetch(`${base}/api/projects/${encodeURIComponent(id)}/outfit/${encodeURIComponent(jobId)}/gambar/${encodeURIComponent(footage)}/${jenis}`, { headers: authHeaders(), cache: 'no-store' }); // a picture made again keeps its URL
      } catch {
        throw new ApiError(0, 'NETWORK', 'Server tidak bisa dihubungi. Pastikan server masih jalan.');
      }
      if (!res.ok) throw new ApiError(res.status, 'NOT_FOUND', 'Gambar tidak bisa dimuat');
      return res.blob();
    },
    aiSettings: (patch: Partial<Omit<AiSettings, 'budget'>> & { budget?: Partial<AiSettings['budget']> }) => call<{ settings: AiSettings }>('POST', '/api/ai/settings', { json: patch }).then((r) => r.settings),
    aiUsage: () => call<{ usage: AiUsage }>('GET', '/api/ai/usage').then((r) => r.usage),
    aiLog: () => call<{ entries: AiLogEntry[] }>('GET', '/api/ai/log').then((r) => r.entries),
    // Captions / speech-to-text (W14)
    transcripts: (id: string) => call<{ transcripts: TranscriptSummary[]; jobs: SttJob[] }>('GET', `/api/projects/${encodeURIComponent(id)}/transcripts`),
    transcriptEstimate: (id: string, version_id: string) =>
      call<{ minutes: number; estimate_usd: number | null; provider: { connection_id: string; provider: string; model: string; label: string } | null; unavailable: string | null }>('POST', `/api/projects/${encodeURIComponent(id)}/transcripts/estimate`, { json: { version_id } }),
    transcriptStart: (id: string, version_id: string, language: 'id' | 'en' | 'auto', confirm_usd: number, connection_id: string) =>
      call<{ job: SttJob }>('POST', `/api/projects/${encodeURIComponent(id)}/transcripts`, { json: { version_id, language, confirm_usd, connection_id } }).then((r) => r.job),
    transcript: (id: string, tid: string) => call<{ transcript: TranscriptFull }>('GET', `/api/projects/${encodeURIComponent(id)}/transcripts/${encodeURIComponent(tid)}`).then((r) => r.transcript),
    transcriptSave: (id: string, tid: string, expected_rev: number, cues: { cue_id?: string; start_ms: number; end_ms: number; text: string }[]) =>
      call<{ transcript: TranscriptFull }>('POST', `/api/projects/${encodeURIComponent(id)}/transcripts/${encodeURIComponent(tid)}`, { json: { expected_rev, cues } }).then((r) => r.transcript),
    /** A11: SATU pintu status render semua varian sebuah proyek batch; pantau ini (jeda 3–5 detik), bukan per varian. */
    variantRenderStatus: (id: string) =>
      call<{ varian: { project_id: string; name: string; state: string; render: { job_id: string; status: RenderStatus; progress: number; output_name: string; problems: unknown[]; error: { code: string; message: string } | null } | null }[]; ringkas: { menunggu: number; berjalan: number; selesai: number; gagal: number; dibatalkan: number; aktif: number } }>('GET', `/api/projects/${encodeURIComponent(id)}/variants/render-status`),
    variants: (id: string) => call<{ variants: VariantRow[] }>('GET', `/api/projects/${encodeURIComponent(id)}/variants`).then((r) => r.variants),
    createVariants: (id: string, briefs: { label?: string; ratio?: string; hook?: string; cta?: string }[]) =>
      call<{ variants: VariantRow[] }>('POST', `/api/projects/${encodeURIComponent(id)}/variants`, { json: { briefs } }).then((r) => r.variants),
    setVariantApproval: (id: string, expected_revision: number, approved: boolean) =>
      call<{ project: Project }>('POST', `/api/projects/${encodeURIComponent(id)}/variant-approval`, { json: { expected_revision, approved } }).then((r) => r.project),
    /** Audit 4 Des: `cek_saja` only reports what a click would do (`belum` = not rendered yet), nothing starts. */
    renderVariants: (id: string, opts: { short_side?: 720 | 1080 | 1440 | 2160; cek_saja?: boolean; di_komputer?: boolean }) =>
      call<{ jobs: RenderJob[]; skipped: { project_id: string; reason: string }[]; belum?: string[] }>('POST', `/api/projects/${encodeURIComponent(id)}/variants/render`, { json: opts }),
    analyzeMedia: (versionId: string, params: Partial<MediaAnalysis['params']>) =>
      call<{ analysis: MediaAnalysis }>('POST', `/api/media/${encodeURIComponent(versionId)}/analyze`, { json: { params } }).then((r) => r.analysis),
    cutPlan: (id: string, body: { clip_id: string; silences: { from_ms: number; to_ms: number }[]; scenes: number[]; padding_ms: number }) =>
      call<PlanReply>('POST', `/api/projects/${encodeURIComponent(id)}/cuts/plan`, { json: body }),
    transcriptSubtitles: (id: string, tid: string) => call<PlanReply>('POST', `/api/projects/${encodeURIComponent(id)}/transcripts/${encodeURIComponent(tid)}/subtitles`, { json: {} }),
    dashboard: () => call<{ dashboard: Dashboard }>('GET', '/api/dashboard').then((r) => r.dashboard),
    // Render di komputer pengguna (23 Des)
    renderLokal: () => call<RenderLokalInfo>('GET', '/api/render-lokal'),
    renderLokalKode: () => call<{ kode: string; sampai: number }>('POST', '/api/render-lokal/kode', { json: {} }),
    renderLokalTautan: () => call<{ url: string }>('GET', '/api/render-lokal/tautan'),
    renderLokalLepas: (id: string) => call<{ ok: true }>('POST', `/api/render-lokal/perangkat/${encodeURIComponent(id)}/lepas`, { json: {} }),
    // Render MP4 (W08)
    renderTools: () => call<RenderTools>('GET', '/api/render/tools'),
    brandCheck: (id: string) => call<{ today: string; issues: GuardIssue[] }>('GET', `/api/projects/${encodeURIComponent(id)}/brand-check`),
    startRender: (id: string, opts: { output_name?: string; short_side?: 720 | 1080 | 1440 | 2160; accept_brand_warnings?: boolean; di_komputer?: boolean }) =>
      call<{ job: RenderJob }>('POST', `/api/projects/${encodeURIComponent(id)}/render`, { json: opts }).then((r) => r.job),
    renders: (id: string) => call<{ jobs: RenderJob[]; outputs: RenderOutputFile[] }>('GET', `/api/projects/${encodeURIComponent(id)}/renders`),
    allOutputs: (o: { q?: string; master?: string; offset?: number; limit?: number } = {}) =>
      call<{ outputs: OutputItem[]; total: number; offset: number; limit: number }>(
        'GET',
        `/api/outputs?${new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]))}`,
      ),
    renderJob: (jobId: string) => call<{ job: RenderJob }>('GET', `/api/render/jobs/${encodeURIComponent(jobId)}`).then((r) => r.job),
    cancelRender: (jobId: string) => call<{ job: RenderJob }>('POST', `/api/render/jobs/${encodeURIComponent(jobId)}/cancel`, { json: {} }).then((r) => r.job),
    /** Short-lived signed link to play (or download) one finished output. */
    // U7 review
    review: (id: string) => call<{ review: ReviewInfo }>('GET', `/api/projects/${encodeURIComponent(id)}/review`).then((r) => r.review),
    addComment: (id: string, at_ms: number, text: string) => call<{ comment: ReviewComment }>('POST', `/api/projects/${encodeURIComponent(id)}/comments`, { json: { at_ms, text } }).then((r) => r.comment),
    resolveComment: (id: string, commentId: string, resolved: boolean) =>
      call<{ comment: ReviewComment }>('POST', `/api/projects/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}/resolve`, { json: { resolved } }).then((r) => r.comment),
    decideReview: (id: string, expected_revision: number, status: 'lulus' | 'revisi', note?: string) =>
      call<{ state: ReviewInfo['state']; variant_approved?: boolean }>('POST', `/api/projects/${encodeURIComponent(id)}/review`, { json: { expected_revision, status, ...(note ? { note } : {}) } }),
    // U6 engine runner
    engineInfo: () => call<{ installed: boolean; running: number; waiting: number; demo?: boolean }>('GET', '/api/engine'),
    /** R34 VO Gen: the engine's voices, a tts job, its voice over, a VO's known text. */
    engineSuara: () => call<{ tersedia: boolean; suara: TtsVoice[]; model?: TtsModelInfo[]; gaya?: TtsGayaInfo[] }>('GET', '/api/engine/suara'),
    engineTts: (id: string, tts: TtsRequest) => call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs`, { json: { mode: 'tts', tts } }).then((r) => r.job),
    /** §28 Ubah suara: an uploaded VO recording (any voice) → a trained voice profile. */
    engineUbahSuara: (id: string, rekaman: { media_id: string; version_id: string }, tts: { suara: string; kecepatan: number }) =>
      call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs`, { json: { mode: 'tts', sources: [{ kunci: '$sumber', ref: rekaman }], tts: { ...tts, audio: '$sumber' } } }).then((r) => r.job),
    /** §36: write down what a recording says, to be corrected and spoken again. */
    engineTulisRekaman: (id: string, rekaman: { media_id: string; version_id: string }) =>
      call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs`, { json: { mode: 'tts', sources: [{ kunci: '$sumber', ref: rekaman }], tts: { audio: '$sumber', hanya_tulis: true } } }).then((r) => r.job),
    /** §36: the finished parts of a long story → one take. */
    ttsGabung: (id: string, job_ids: string[]) => call<{ tts: TtsView }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/tts-gabung`, { json: { job_ids } }).then((r) => r.tts),
    suaraOwner: (profil = 'owner') => call<{ suara_owner: SuaraOwnerList }>('GET', `/api/suara-owner?profil=${encodeURIComponent(profil)}`).then((r) => r.suara_owner),
    suaraOwnerAdd: (contoh: { media_id: string; version_id: string }[], profil = 'owner') => call<{ suara_owner: SuaraOwnerList }>('POST', '/api/suara-owner/contoh', { json: { contoh, profil } }).then((r) => r.suara_owner),
    suaraOwnerRemove: (mediaId: string, profil = 'owner') => call<{ suara_owner: SuaraOwnerList }>('DELETE', `/api/suara-owner/contoh/${encodeURIComponent(mediaId)}?profil=${encodeURIComponent(profil)}`).then((r) => r.suara_owner),
    /** `latih` false = only check the samples; true = train the owner's voice. */
    suaraProfil: (projectId: string, contoh: { media_id: string; version_id: string }[], latih: boolean, hapus: string[], profil = 'owner', pulihkan?: string) =>
      call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(projectId)}/engine/jobs`, {
        json: { mode: 'suara_profil', sources: contoh.map((r) => ({ kunci: `$media:${r.media_id}`, ref: r })), suara_profil: { latih, profil, ...(hapus.length ? { hapus_contoh: hapus } : {}), ...(pulihkan ? { pulihkan } : {}) } },
      }).then((r) => r.job),
    suaraProfilResult: (projectId: string, jobId: string) => call<{ suara_profil: SuaraProfilView }>('GET', `/api/projects/${encodeURIComponent(projectId)}/engine/jobs/${encodeURIComponent(jobId)}/suara-profil`).then((r) => r.suara_profil),
    ttsResult: (id: string, jobId: string) => call<{ tts: TtsView }>('GET', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/tts`).then((r) => r.tts),
    /** R35 Visual Tools (contract §18.10). */
    engineVisual: (id: string, ref: { media_id: string; version_id: string }, visual: Record<string, unknown>) => call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs`, { json: { mode: 'visual', ref, visual } }).then((r) => r.job),
    videoAiStart: (id: string, body: { prompt: string; mode?: VideoAiJob['mode']; ratio?: VideoAiJob['ratio']; media?: { media_id: string; version_id: string }[]; tempat?: VideoAiJob['tempat'] }) =>
      call<{ job: VideoAiJob }>('POST', `/api/projects/${encodeURIComponent(id)}/video-ai`, { json: body }).then((r) => r.job),
    videoAiJobs: (id: string) => call<{ jobs: VideoAiJob[] }>('GET', `/api/projects/${encodeURIComponent(id)}/video-ai`).then((r) => r.jobs),
    /** 25 Nov "Cetakan per kalimat": AI re-picks templates + highlight words (null = AI not usable, see alasan). */
    copilotCetakanAi: (id: string, body: { kalimat: string[]; usulan: string[]; connection_id?: string }) =>
      call<{ ai: { pilihan: string[]; sorot: string[]; provider: { connection_id: string; provider: string; model: string }; cost_usd: number } | null; alasan?: string }>('POST', `/api/projects/${encodeURIComponent(id)}/copilot/cetakan-ai`, { json: body }),
    /** 25 Nov "Objek di depan teks": step 1 (picture under the text) → engine job. */
    depanStart: (id: string, clipId: string) => call<{ depan: DepanStatus }>('POST', `/api/projects/${encodeURIComponent(id)}/depan`, { json: { clip_id: clipId } }).then((r) => r.depan),
    depanStatus: (id: string, clipId: string) => call<{ depan: DepanStatus }>('GET', `/api/projects/${encodeURIComponent(id)}/depan/${encodeURIComponent(clipId)}`).then((r) => r.depan),
    visualResult: (id: string, jobId: string) => call<{ visual: VisualView }>('GET', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/visual`).then((r) => r.visual),
    voIndex: (versionId: string) => call<{ vo: VoIndex | null }>('GET', `/api/vo/${encodeURIComponent(versionId)}`).then((r) => r.vo),
    /** R25: projects whose newest Generate plan is ready but not applied. */
    rencanaTertunda: () => call<{ tertunda: { project_id: string; job_id: string; mode: EngineJob['mode'] }[] }>('GET', '/api/engine/rencana-tertunda').then((r) => r.tertunda),
    engineJobs: (id: string) => call<{ jobs: EngineJob[] }>('GET', `/api/projects/${encodeURIComponent(id)}/engine/jobs`).then((r) => r.jobs),
    engineStart: (id: string, body: EngineStart) => call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs`, { json: body }).then((r) => r.job),
    /** `penolakan` hanya terisi untuk Batch Remix yang ditolak mesin (state 'ditolak'). */
    engineJob: (id: string, jobId: string) => call<{ job: EngineJob; log: string | null; penolakan?: PenolakanBatch | null }>('GET', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}`),
    /** R1: "Tetap lanjut" — a new Generate job that skips the engine's song check. */
    engineContinue: (id: string, jobId: string) => call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/lanjut`, { json: {} }).then((r) => r.job),
    engineCancel: (id: string, jobId: string) => call<{ ok?: true; job?: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/cancel`, { json: {} }),
    enginePlan: (id: string, jobId: string, variant?: string) =>
      call<PlanReply & { rencana: EngineRencana; qc: EngineQc | null; ganti_klip?: number }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/plan`, { json: variant ? { variant } : {} }),
    engineBatch: (id: string, jobId: string) =>
      call<{ batch: BatchTable; decisions: Record<string, BatchDecision> }>('GET', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/batch`),
    engineDecide: (id: string, jobId: string, rows: { varian: string; status: BatchRowStatus }[]) =>
      call<{ decisions: Record<string, BatchDecision> }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/batch/decide`, { json: { rows } }).then((r) => r.decisions),
    // R16 Beat Spot
    engineBeatspot: (id: string, body: EngineBeatspotStart) => call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs`, { json: body }).then((r) => r.job),
    beatspot: (id: string, jobId: string) => call<{ beatspot: BeatspotView }>('GET', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/beatspot`).then((r) => r.beatspot),
    beatspotRerun: (id: string, jobId: string, beatspot: BeatspotSettings) =>
      call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/beatspot/ulang`, { json: { beatspot } }).then((r) => r.job),
    // R11 Motion Transfer
    engineTransfer: (id: string, body: EngineTransferStart) => call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs`, { json: body }).then((r) => r.job),
    transfer: (id: string, jobId: string) => call<{ transfer: TransferView }>('GET', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/transfer`).then((r) => r.transfer),
    transferEdit: (id: string, jobId: string, aksi: 'hapus' | 'gabung' | 'pulihkan', expected_versi: number, sceneId?: string) =>
      call<{ transfer: TransferView }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/transfer/edit`, { json: { aksi, expected_versi, ...(sceneId ? { id: sceneId } : {}) } }).then((r) => r.transfer),
    /** A scene frame as a Blob (an <img> cannot send the session header). */
    transferImage: async (id: string, jobId: string, no: number): Promise<Blob> => {
      let res: Response;
      try {
        res = await fetch(`${base}/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/transfer/gambar/${no}`, { headers: authHeaders() });
      } catch {
        throw new ApiError(0, 'NETWORK', 'Server tidak bisa dihubungi. Pastikan server masih jalan.');
      }
      if (!res.ok) throw new ApiError(res.status, 'NOT_FOUND', 'Gambar adegan tidak bisa dimuat');
      return res.blob();
    },
    // Batch Remix library (Pisah Audio, batch list, Shot Library)
    enginePisah: (id: string, body: EnginePisahStart) => call<{ job: EngineJob }>('POST', `/api/projects/${encodeURIComponent(id)}/engine/jobs`, { json: body }).then((r) => r.job),
    enginePisahResult: (id: string, jobId: string) => call<{ pisah: PisahResult }>('GET', `/api/projects/${encodeURIComponent(id)}/engine/jobs/${encodeURIComponent(jobId)}/pisah`).then((r) => r.pisah),
    engineBatches: () => call<{ tersedia: boolean; batches: EngineBatchInfo[]; alasan: string | null }>('GET', '/api/engine/batches'),
    /** `tag` is absent from servers before Des 2026 (treated as no tags). */
    engineShots: (batch: string) => call<{ library: ShotLibrary; kecualikan: string[]; tag?: Record<string, ShotTag> }>('GET', `/api/engine/batches/${encodeURIComponent(batch)}/shots`),
    /** Owner only: claim tags per shot; returns the batch's full tag map. */
    engineSetShotTags: (batch: string, change: ShotTagChange) => call<{ tag: Record<string, ShotTag> }>('POST', `/api/engine/batches/${encodeURIComponent(batch)}/tag`, { json: change }).then((r) => r.tag),
    // C8: server melayani paling banyak 20 gambar kecil per panggilan; daftar yang lebih panjang dipecah di sini.
    engineThumbs: async (batch: string, ids: string[]) => {
      const out: Record<string, string> = {};
      for (let i = 0; i < ids.length; i += THUMBS_PER_CALL) {
        const r = await call<{ thumbs: Record<string, string> }>('GET', `/api/engine/batches/${encodeURIComponent(batch)}/thumbs?ids=${encodeURIComponent(ids.slice(i, i + THUMBS_PER_CALL).join(','))}`);
        Object.assign(out, r.thumbs);
      }
      return out;
    },
    /** C5: hanya perubahan orang ini (aman bila dua orang menyunting bersamaan); mengembalikan daftar lengkap terbaru. */
    engineUbahKecuali: (batch: string, ubah: { tambah?: string[]; hapus?: string[] }) => call<{ kecualikan: string[] }>('POST', `/api/engine/batches/${encodeURIComponent(batch)}/kecualikan`, { json: ubah }).then((r) => r.kecualikan),
    engineSetExcluded: (batch: string, shots: string[]) => call<{ kecualikan: string[] }>('POST', `/api/engine/batches/${encodeURIComponent(batch)}/kecualikan`, { json: { shots } }).then((r) => r.kecualikan),
    outputUrl: (id: string, name: string, download = false) =>
      call<{ url: string; expires_at: number }>('GET', `/api/projects/${encodeURIComponent(id)}/output-url?${new URLSearchParams({ name, ...(download ? { download: '1' } : {}) })}`),
    /** Motion Transfer v2 (mt2Api.ts, DESAIN-TEKNIS §5). */
    mt2: createMt2Api({
      call,
      blob: async (path: string): Promise<Blob> => {
        let res: Response;
        try {
          res = await fetch(`${base}${path}`, { headers: authHeaders(), cache: 'no-store' });
        } catch {
          throw new ApiError(0, 'NETWORK', 'Server tidak bisa dihubungi. Pastikan server masih jalan.');
        }
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string } };
          throw new ApiError(res.status, data.error?.code ?? 'NOT_FOUND', data.error?.message ?? 'File tidak bisa dimuat');
        }
        return res.blob();
      },
    }),
  };
  // Des 2026: extras kept beside the client (not in the Api shape, so test / demo clients need nothing new).
  const extra: ApiExtra = {
    proxyStatus: (versionIds) =>
      call<{ proxy: Record<string, ProxyState> }>('GET', `/api/media/proxy-status?${new URLSearchParams({ version_ids: versionIds.join(',') })}`).then((r) => r.proxy),
    prefetchProject: (id) => {
      const now = Date.now();
      const old = prefetched.get(`project:${id}`);
      if (old && now - old.at <= PREFETCH_TTL_MS) return;
      const keep = (key: string, p: Promise<unknown>) => {
        p.catch(() => undefined); // a failed prefetch is simply not used (the editor asks again)
        prefetched.set(key, { at: now, p });
      };
      keep(`project:${id}`, projectOne(id));
      keep(`media:${id}`, fetchMedia(new URLSearchParams({ scope: 'all', used_by: id }).toString()));
      if (!mediaAll || now - mediaAll.at > MEDIA_CACHE_MS) fetchMedia('scope=all').catch(() => undefined);
    },
    takePrefetchedProject: (id) => takePrefetched<Project>(`project:${id}`),
    takePrefetchedMedia: (id) => takePrefetched<Media[]>(`media:${id}`),
    cachedMedia: () => (mediaAll && Date.now() - mediaAll.at <= MEDIA_CACHE_MS ? mediaAll.list : null),
  };
  extras.set(out, extra);
  return out;
}

export type Api = ReturnType<typeof createApi>;

export type ProxyState = 'siap' | 'proses' | null;
interface ApiExtra {
  /** Light-copy state of some versions only (no media list). */
  proxyStatus: (versionIds: readonly string[]) => Promise<Record<string, ProxyState>>;
  prefetchProject: (id: string) => void;
  takePrefetchedProject: (id: string) => Promise<Project> | null;
  takePrefetchedMedia: (id: string) => Promise<Media[]> | null;
  cachedMedia: () => Media[] | null;
}
const extras = new WeakMap<object, ApiExtra>();

/** Des 2026: light-copy state of some versions (GET /api/media/proxy-status). Rejects on a client without it. */
export const proxyStatus = (api: Api, versionIds: readonly string[]): Promise<Record<string, ProxyState>> =>
  extras.get(api)?.proxyStatus(versionIds) ?? Promise.reject(new Error('proxy-status tidak tersedia'));
/**
 * Des 2026 (lag Batch → "Buka di Edit"): start loading a project and the media its clips use before the
 * editor opens (e.g. on hover of the button). One request per id within PREFETCH_TTL_MS; the editor takes it once.
 */
export const prefetchProject = (api: Api, id: string): void => extras.get(api)?.prefetchProject(id);
/** The prefetched project (fresh, taken once) or null. */
export const takePrefetchedProject = (api: Api, id: string): Promise<Project> | null => extras.get(api)?.takePrefetchedProject(id) ?? null;
/** The prefetched `used_by` media rows of a project (fresh, taken once) or null. */
export const takePrefetchedMedia = (api: Api, id: string): Promise<Media[]> | null => extras.get(api)?.takePrefetchedMedia(id) ?? null;
/** The last whole-workspace media list if it is at most MEDIA_CACHE_MS old (draw first, then refresh). */
export const cachedMedia = (api: Api): Media[] | null => extras.get(api)?.cachedMedia() ?? null;

/** One entry of a Google Drive folder shared by link. */
export interface DriveEntry {
  id: string;
  name: string;
  mime: string;
  jenis: 'video' | 'audio' | 'gambar' | 'folder' | 'lain';
}
