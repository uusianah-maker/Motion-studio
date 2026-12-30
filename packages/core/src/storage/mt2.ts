/**
 * Motion Transfer v2 (PRD docs/motion-transfer-v2/PRD-motion-transfer-v2.md) — SHARED CONTRACT.
 *
 * Types and constants only (no I/O, no Node imports): the server (apps/server/src/mt2/*) and the web
 * (apps/web/src/mt2Api.ts, views) both import this file from `packages/core/dist/storage/mt2.js`.
 * Frozen for the parallel teams: a change goes through the integrator (see DESAIN-TEKNIS.md §9).
 *
 * Words seen by the team are everyday Indonesian (owner: no English terms).
 */

// ------------------------------------------------------------------ limits

/** Owner (PRD §4.6 / §11): at most 12 result videos per run. */
export const MT2_MAKS_VARIASI = 12;
/** Longest prompt words the team may write (step 5). */
export const MT2_MAKS_PERINTAH = 4000;
export const MT2_MAKS_TAMBAHAN = 1000;
export const MT2_MAKS_PERBAIKI = 600;
/** AI calls running at once for the whole server (PC server rule: max 2 heavy workers). */
export const MT2_MAKS_PARALEL_AI = 2;
/** Local heavy work (FFmpeg for music / QC / joining) at once. */
export const MT2_MAKS_PARALEL_LOKAL = 1;
/**
 * 'luar' lane: Motion Control jobs (15 Des). The work runs on the provider's servers and takes 30–70
 * minutes (up to 3 hours); this PC only waits, so many may wait at once without slowing the site.
 */
export const MT2_MAKS_PARALEL_LUAR = 10;
/** A cost estimate ("perkiraan") must be approved within this time, once. */
export const MT2_PERKIRAAN_BERLAKU_MS = 15 * 60_000;
/** Biggest picture accepted from an upload (face photo, product, location, manual replacement). */
export const MT2_MAKS_GAMBAR_BYTES = 15 * 1024 * 1024;
/** Biggest video accepted as a manual replacement of one motion clip. */
export const MT2_MAKS_VIDEO_BYTES = 300 * 1024 * 1024;
export const MT2_MAKS_PRODUK = 20;
export const MT2_MAKS_LOKASI_PUSTAKA = 60;
export const MT2_MAKS_KARAKTER = 50;

// ------------------------------------------------------------------ shared small types

export type Mt2Ref = { media_id: string; version_id: string };
/** Picture engines. gpt_image = GPT Image via OpenAI / apimart (main); nano_banana = beliapi (backup); nano_9router = Google's Nano Banana through 9router (22 Des). */
export type Mt2MesinGambar = 'otomatis' | 'gpt_image' | 'nano_9router' | 'nano_banana';
export const MT2_MESIN_GAMBAR_LABEL: Record<Mt2MesinGambar, string> = { otomatis: 'Otomatis (GPT Image, lalu Gemini)', gpt_image: 'GPT Image (Codex)', nano_9router: 'Nano Banana 3 (9router)', nano_banana: 'Nano Banana (beliapi)' };
/** Offered on screen. beliapi (nano_banana, omni) retired by the owner 25 Des 2026: old pictures / clips keep their label, nothing new uses it. */
export const MT2_MESIN_GAMBAR_PILIHAN: readonly Mt2MesinGambar[] = ['otomatis', 'gpt_image', 'nano_9router'];
/** `otomatis`: the engines tried in this order until one gives a picture (owner 28 Des). */
export const MT2_URUTAN_OTOMATIS = ['gpt_image', 'nano_9router'] as const;

/**
 * Motion engines (step 6). omni = Omni Flash 1.2 (picture + motion sentence); motion_control = the scene
 * picture copies the exact movement of the reference video's scene (owner 15 Des, alatkreator / Aden Studio).
 * mc_cepat = the same provider, key and price, but its `vidref-to-video` model (1–4 minutes, scenes up to 10 s; owner 30 Des).
 */
export type Mt2MesinGerak = 'omni' | 'motion_control' | 'mc_cepat';
/**
 * Face in the video (owner 16 Des): 'pakai' = the character's face shows; 'tanpa' = the head is cut off
 * above the frame (neck down), only body + outfit show.
 */
export type Mt2Wajah = 'pakai' | 'tanpa';
export const MT2_MESIN_GERAK_LABEL: Record<Mt2MesinGerak, string> = { omni: 'Omni Flash 1.2', motion_control: 'Motion Control (gerak persis video contoh)', mc_cepat: 'Gerak cepat' };
export const MT2_MESIN_GERAK_PILIHAN: readonly Mt2MesinGerak[] = ['motion_control', 'mc_cepat'];
/** The longest scene the fast engine takes (provider limit); a longer one goes to Motion Control. */
export const MT2_CEPAT_MAKS_DETIK = 10;

/** Where a picture / clip came from: made by the engine or put in by hand (hybrid rule). */
export type Mt2Sumber = 'mesin' | 'manual';
export type Mt2StatusBuat = 'kosong' | 'antre' | 'membuat' | 'siap' | 'gagal';

/**
 * One generated or uploaded picture slot. Bytes are served by a GET route of the module that owns
 * the slot; `versi` grows on every new picture (the browser adds `?v=<versi>` to skip its cache).
 */
export interface Mt2Gambar {
  status: Mt2StatusBuat;
  sumber: Mt2Sumber | null;
  /** Picture engine for `sumber: 'mesin'`. */
  mesin: Mt2MesinGambar | null;
  /** Provider model id actually used (e.g. "gpt-image-2"); null for manual. */
  model: string | null;
  versi: number;
  /** Why it failed / was refused, Indonesian, never contains a key. */
  alasan: string | null;
  diubah_at: number | null;
}
export const MT2_GAMBAR_KOSONG: Mt2Gambar = { status: 'kosong', sumber: null, mesin: null, model: null, versi: 0, alasan: null, diubah_at: null };

// ------------------------------------------------------------------ AI key slots (Pengaturan AI)

/** PRD §7: four separate slots, each "tempel kunci, otomatis dites". */
export const MT2_SLOT = ['gpt_image', 'nano_9router', 'nano_banana', 'omni', 'motion_control', 'penilai'] as const;
export type Mt2SlotId = (typeof MT2_SLOT)[number];
/** Slots still offered on screen (beliapi slots retired 25 Des 2026). */
export const MT2_SLOT_TAMPIL: readonly Mt2SlotId[] = ['gpt_image', 'nano_9router', 'motion_control', 'penilai'];
export const MT2_SLOT_LABEL: Record<Mt2SlotId, { judul: string; guna: string }> = {
  gpt_image: { judul: 'Gambar — GPT Image (Codex)', guna: 'Utama: muka, badan, lokasi, gambar adegan' },
  nano_9router: { judul: 'Gambar — Nano Banana 3 (9router)', guna: 'Pilihan gambar adegan (akun Google di 9router)' },
  nano_banana: { judul: 'Gambar — Nano Banana (beliapi)', guna: 'Cadangan (kunci beliapi)' },
  omni: { judul: 'Video — Omni Flash 1.2', guna: 'Menggerakkan gambar (kunci beliapi)' },
  motion_control: { judul: 'Video — Motion Control', guna: 'Gerak persis video contoh (kunci alatkreator / Aden Studio)' },
  penilai: { judul: 'Penilai mutu (opsional)', guna: 'Cek mutu lebih tajam pakai AI teks' },
};

/** What the owner sees of one slot (never the key itself). */
export interface Mt2SlotView {
  slot: Mt2SlotId;
  /** openai | apimart (gpt_image), beliapi (nano_banana, omni), or the text connection label (penilai). */
  penyedia: string | null;
  model: string | null;
  /** Last 4 characters only, e.g. "…3fA9". */
  key_hint: string | null;
  /**
   * Where the key comes from: own = pasted in this slot; pinjam = borrowed (empty slot uses the
   * existing "AI gambar" key / the beliapi key of the Nano Banana slot / the text AI of "Tempel API key").
   */
  asal_kunci: 'sendiri' | 'pinjam' | 'tidak_ada';
  status: 'belum_diisi' | 'belum_dites' | 'tersambung' | 'gagal';
  pesan: string | null;
  dites_at: number | null;
  /** Estimated price (IDR) per picture (gambar slots) or per clip (omni); null = not set. */
  harga: number | null;
  /** Free-text note, e.g. "Paket unlimited s/d 24 Des 2026". */
  catatan: string | null;
  /** gpt_image with penyedia '9router': the router address (e.g. http://127.0.0.1:20128); motion_control: the API address; else null. */
  alamat?: string | null;
}

/** For every team member (header pills): is each engine ready? No hints, no prices. */
export interface Mt2MesinStatus {
  gpt_image: boolean;
  nano_9router: boolean;
  nano_banana: boolean;
  omni: boolean;
  motion_control: boolean;
  penilai: boolean;
  /** Engines that have a key whose last check failed (refused or broken): shown in red, not as "not filled in". */
  bermasalah?: ('gpt_image' | 'nano_9router' | 'motion_control')[];
  /** Spend today (IDR) and the daily cap (null = none) for the confirm box. */
  biaya_hari_ini: { terpakai: number; batas: number | null; mata_uang: 'IDR' };
}

// ------------------------------------------------------------------ cost confirmation

export type Mt2JenisBiaya = 'muka' | 'badan' | 'lokasi' | 'adegan' | 'gerak';

/**
 * Summary shown before any step that costs money (PRD §5). The `token` must be sent back to the
 * matching `.../buat` route; the server refuses without it (428 NOT_APPROVED), when it expired,
 * was used already, or the selection changed since the estimate.
 */
export interface Mt2Perkiraan {
  token: string;
  jenis: Mt2JenisBiaya;
  /** Number of pictures / clips that will be made. */
  jumlah: number;
  satuan: 'gambar' | 'potongan';
  /** e.g. "6 variasi × 5 adegan = 30 gambar". */
  rincian: string;
  mesin: Mt2MesinGambar | Mt2MesinGerak;
  /** Estimated total; `null` = price unknown (owner did not fill the slot price). */
  biaya: number | null;
  mata_uang: 'IDR';
  hari_ini: { terpakai: number; batas: number | null };
  /** Cap for one approved run (IDR); null = none. */
  batas_permintaan: number | null;
  /** Would this run pass the daily cap? false = the server will refuse it. */
  dalam_batas: boolean;
  catatan: string | null;
  berlaku_sampai: number;
}

// ------------------------------------------------------------------ background AI tasks

export type Mt2JenisTugas = 'muka' | 'badan' | 'lokasi' | 'adegan' | 'gerak' | 'musik' | 'qc' | 'gabung';
export type Mt2StateTugas = 'antre' | 'jalan' | 'siap' | 'gagal' | 'batal';
export interface Mt2Tugas {
  tugas_id: string;
  jenis: Mt2JenisTugas;
  /** 'ai' = paid AI call (max 2 at once); 'lokal' = FFmpeg / QC on this PC (max 1). */
  jalur: 'ai' | 'lokal' | 'luar';
  project_id: string | null;
  brand_id: string | null;
  /** Short Indonesian label, e.g. "V2 · adegan 3". */
  label: string;
  /** What it makes, for grouping in the UI (e.g. "v2/a3", "karakter/sinta/muka/dongak"). */
  sasaran: string;
  state: Mt2StateTugas;
  alasan: string | null;
  dibuat_at: number;
  mulai_at: number | null;
  selesai_at: number | null;
}

// ------------------------------------------------------------------ character (per brand)

export const SUDUT_MUKA = ['depan', 'serong_kiri', 'serong_kanan', 'samping_kiri', 'samping_kanan', 'dongak', 'menunduk', 'senyum'] as const;
export type SudutMuka = (typeof SUDUT_MUKA)[number];
export const SUDUT_MUKA_LABEL: Record<SudutMuka, string> = {
  depan: 'Depan',
  serong_kiri: 'Serong kiri',
  serong_kanan: 'Serong kanan',
  samping_kiri: 'Samping kiri',
  samping_kanan: 'Samping kanan',
  dongak: 'Dongak',
  menunduk: 'Menunduk',
  senyum: 'Senyum',
};
export const ARAH_BADAN = ['depan', 'serong_kiri', 'samping_kiri', 'belakang_serong', 'belakang', 'samping_kanan', 'serong_kanan', 'badan_penuh'] as const;
export type ArahBadan = (typeof ARAH_BADAN)[number];
export const ARAH_BADAN_LABEL: Record<ArahBadan, string> = {
  depan: 'Depan',
  serong_kiri: 'Serong kiri',
  samping_kiri: 'Samping kiri',
  belakang_serong: 'Belakang serong',
  belakang: 'Belakang',
  samping_kanan: 'Samping kanan',
  serong_kanan: 'Serong kanan',
  badan_penuh: 'Badan penuh',
};
export type BagianKarakter = 'muka' | 'badan';

export const BENTUK_BADAN = ['langsing', 'sedang', 'berisi'] as const;
export const RAMBUT = ['panjang_lurus', 'panjang_ikal', 'sebahu', 'pendek', 'hijab'] as const;
export interface Mt2AtributBadan {
  bentuk: (typeof BENTUK_BADAN)[number];
  /** 140–190 cm. */
  tinggi_cm: number;
  rambut: (typeof RAMBUT)[number];
  /** Extra words for the picture engine (≤ 200 chars), e.g. "kulit sawo matang". */
  catatan: string;
}
export const MT2_ATRIBUT_BAWAAN: Mt2AtributBadan = { bentuk: 'sedang', tinggi_cm: 160, rambut: 'panjang_lurus', catatan: '' };

export interface Mt2SudutMuka extends Mt2Gambar {
  /** 0–100 likeness to the original photo (local comparison); null = not measured yet. */
  kemiripan: number | null;
}

export interface Mt2Karakter {
  schema: 'mt2-karakter/1';
  karakter_id: string;
  brand_id: string;
  nama: string;
  /** Owner rule: only talent who agreed to their face being used. Must be true to make anything. */
  persetujuan_talent: boolean;
  foto_asli: Mt2Gambar;
  muka: Record<SudutMuka, Mt2SudutMuka>;
  badan: Record<ArahBadan, Mt2Gambar>;
  atribut: Mt2AtributBadan;
  /** Average likeness of the ready face angles (null = none measured). */
  kemiripan_rata: number | null;
  /** draf → muka_siap (8 faces ready) → terkunci (8 bodies ready too). */
  status: 'draf' | 'muka_siap' | 'terkunci';
  /** How many MT2 projects used this character. */
  dipakai: number;
  revision: number;
  created_at: number;
  updated_at: number;
}

// ------------------------------------------------------------------ location library (per brand)

export type JenisLokasi = 'dalam' | 'luar';
export interface Mt2LokasiPreset {
  preset_id: string;
  nama: string;
  jenis: JenisLokasi;
  /** Prompt for the picture engine (English is fine here: never shown to the team). */
  prompt: string;
}
/** PRD §4.3: the library the engine prepares once per brand. */
export const MT2_LOKASI_PRESET: readonly Mt2LokasiPreset[] = [
  { preset_id: 'kamar_hotel', nama: 'Kamar hotel', jenis: 'dalam', prompt: 'bright modern hotel bedroom, white bedding, soft daylight from a large window, vertical 9:16 photo, empty room, no people' },
  { preset_id: 'ruang_tamu', nama: 'Ruang tamu minimalis', jenis: 'dalam', prompt: 'minimalist living room, beige sofa, plants, soft natural light, vertical 9:16 photo, empty room, no people' },
  { preset_id: 'walk_in_closet', nama: 'Walk-in closet', jenis: 'dalam', prompt: 'elegant walk-in closet with clothing racks and a full-length mirror, warm light, vertical 9:16 photo, no people' },
  { preset_id: 'kafe', nama: 'Kafe', jenis: 'dalam', prompt: 'cozy aesthetic cafe interior, wooden tables, warm light, vertical 9:16 photo, no people' },
  { preset_id: 'studio_polos', nama: 'Studio polos', jenis: 'dalam', prompt: 'plain photo studio with seamless light grey backdrop, softbox lighting, vertical 9:16 photo, no people' },
  { preset_id: 'balkon', nama: 'Balkon', jenis: 'luar', prompt: 'apartment balcony with city view at golden hour, vertical 9:16 photo, no people' },
  { preset_id: 'taman', nama: 'Taman', jenis: 'luar', prompt: 'green park with trees and a walking path, soft daylight, vertical 9:16 photo, no people' },
  { preset_id: 'jalan_kota', nama: 'Jalan kota', jenis: 'luar', prompt: 'clean city sidewalk with shops, daytime, vertical 9:16 photo, no people' },
  { preset_id: 'pantai', nama: 'Pantai', jenis: 'luar', prompt: 'tropical beach with white sand and calm sea, daylight, vertical 9:16 photo, no people' },
  { preset_id: 'rooftop', nama: 'Rooftop', jenis: 'luar', prompt: 'rooftop terrace with city skyline at sunset, vertical 9:16 photo, no people' },
];

export interface Mt2Lokasi {
  lokasi_id: string;
  nama: string;
  jenis: JenisLokasi;
  /** preset = from MT2_LOKASI_PRESET; teks = made from the team's words; upload = own photo. */
  asal: 'preset' | 'teks' | 'upload';
  preset_id: string | null;
  prompt: string;
  gambar: Mt2Gambar;
  /** "⭐ Tersimpan brand": the team marked it as a favourite of the brand. */
  favorit: boolean;
  created_at: number;
  /** True only while the very first picture of a new entry is still being made: a cancel then removes the entry (back to how it was). */
  baru?: boolean;
  /** How many MT2 projects use this location (filled in by the server when it answers; never stored). */
  dipakai?: number;
}
export interface Mt2PustakaLokasi {
  schema: 'mt2-lokasi/1';
  brand_id: string;
  revision: number;
  lokasi: Mt2Lokasi[];
}

// ------------------------------------------------------------------ project (one reference video → many variations)

export type Mt2JenisProduk = 'atasan' | 'bawahan' | 'terusan' | 'lain';
export interface Mt2Produk {
  produk_id: string;
  nama: string;
  jenis: Mt2JenisProduk;
  /** mesin = recognised automatically (heuristic / AI); manual = the team chose it (a lesson, logged). */
  jenis_sumber: Mt2Sumber;
  /** 0–1 confidence of the automatic guess (1 for manual). */
  yakin: number;
  asal: 'upload' | 'katalog';
  /** Brand Kit catalog item (asal 'katalog'). */
  katalog: { produk_id: string; warna_id: string } | null;
  /** Main colour "#rrggbb" measured from the photo (used by QC "produk benar"); null = unknown. */
  warna_utama: string | null;
  gambar: Mt2Gambar;
  created_at: number;
}

export type Mt2PilihanMusik = 'contoh' | 'upload' | 'pustaka' | 'tanpa';
export interface Mt2Musik {
  /** Default 'contoh' = the audio of the reference video (owner decision). */
  pilihan: Mt2PilihanMusik;
  status: 'kosong' | 'mengambil' | 'siap' | 'gagal';
  /** Seconds. */
  durasi: number | null;
  /** Media for 'upload' / 'pustaka' (Brand Kit asset). */
  ref: Mt2Ref | null;
  alasan: string | null;
  diubah_at: number | null;
}

export interface Mt2Variasi {
  /** "v1" … "v12" (stable; a removed one is never reused in the same project). */
  variasi_id: string;
  karakter_id: string;
  atasan_id: string | null;
  bawahan_id: string | null;
  /** A one-piece / other product (jenis terusan | lain), when no top/bottom pair. */
  lain_id: string | null;
  lokasi_id: string;
  /** Ticked = will be made. */
  aktif: boolean;
  asal: Mt2Sumber;
}
export interface Mt2VariasiInput {
  variasi_id?: string;
  karakter_id: string;
  atasan_id: string | null;
  bawahan_id: string | null;
  lain_id?: string | null;
  lokasi_id: string;
  aktif: boolean;
}

/** URL-safe key of a transfer scene id ("3+4" → "a3-4"). */
export const kunciAdegan = (adeganId: string): string => `a${adeganId.replace(/\+/g, '-')}`;
export const KUNCI_ADEGAN_RE = /^a\d{1,3}(-\d{1,3}){0,20}$/;
export const VARIASI_ID_RE = /^v\d{1,3}$/;

export type Mt2Keputusan = 'belum' | 'setuju' | 'ulang' | 'ganti';

/** Step 5: one picture per scene per variation. */
export interface Mt2GambarAdegan {
  variasi_id: string;
  /** TransferScene.id from the engine transfer job (e.g. "3" or "3+4"). */
  adegan_id: string;
  kunci: string;
  gambar: Mt2Gambar;
  keputusan: Mt2Keputusan;
  /** Prompt sent to the picture engine (shown under "Lihat prompt", copyable). */
  prompt: string;
  /** The team's own full prompt for this scene (replaces the automatic one); missing/null = automatic. */
  perintah_sendiri?: string | null;
}

/** Step 7: score 0–100 from five values (PRD §6). */
export const MT2_NILAI_QC = ['wajah', 'produk', 'gerak', 'bersih', 'lokasi'] as const;
export type Mt2NilaiQc = (typeof MT2_NILAI_QC)[number];
export const MT2_NILAI_QC_LABEL: Record<Mt2NilaiQc, string> = { wajah: 'Wajah sama', produk: 'Produk benar', gerak: 'Gerak mirip', bersih: 'Gambar bersih', lokasi: 'Lokasi konsisten' };
export interface Mt2Qc {
  /** 0–100; colour: ≥80 green, 60–79 yellow, <60 red. Never rejects anything by itself. */
  total: number;
  nilai: Record<Mt2NilaiQc, number>;
  /** Short Indonesian reasons for low values (empty when all fine). */
  alasan: string[];
  /** lokal = this PC only; lokal+ai = plus the optional text-AI judge. */
  cara: 'lokal' | 'lokal+ai';
  dinilai_at: number;
}
export const warnaSkor = (n: number): 'hijau' | 'kuning' | 'merah' => (n >= 80 ? 'hijau' : n >= 60 ? 'kuning' : 'merah');

/** Step 6: one moving clip per scene per variation. */
export interface Mt2Potongan {
  variasi_id: string;
  adegan_id: string;
  kunci: string;
  status: Mt2StatusBuat | 'batal';
  sumber: Mt2Sumber | null;
  model: string | null;
  versi: number;
  /** Seconds of the made clip. */
  durasi: number | null;
  alasan: string | null;
  qc: Mt2Qc | null;
  keputusan: Mt2Keputusan;
  diubah_at: number | null;
  /** Version of the scene picture this clip was made from; lets the screen tell when the picture was redone afterwards. Missing on older clips. */
  adegan_versi?: number | null;
  /** While waiting on Motion Control: plain progress, e.g. "antre ke-3 · ± 40 menit lagi". */
  proses?: string | null;
  /**
   * Motion Control job in flight: the retry key (the provider returns the same job for it, never charges
   * twice) and its job id. Kept across a server restart so the wait resumes instead of paying again.
   */
  luar?: { kunci: string; job_id: string | null; mulai_at: number; gambar_url?: string; video_url?: string; /** sent to the fast model (its own status address) */ cepat?: boolean } | null;
}

/** True when the scene picture was redone after this clip was made (the clip still moves the OLD picture). Older clips without a recorded version are never called out of date. */
export const potonganUsang = (p: Pick<Mt2Potongan, 'status' | 'adegan_versi'>, a: Pick<Mt2GambarAdegan, 'gambar'> | undefined): boolean =>
  p.status === 'siap' && typeof p.adegan_versi === 'number' && !!a && a.gambar.versi !== p.adegan_versi;

/** Step 8: one joined 9:16 video per active variation. */
export interface Mt2Hasil {
  variasi_id: string;
  status: 'belum' | 'menggabung' | 'siap' | 'gagal';
  durasi: number | null;
  skor_rata: number | null;
  /** The MP4 imported into the project's media (opens in the Editor). */
  ref: Mt2Ref | null;
  nama_file: string | null;
  alasan: string | null;
  dibuat_at: number | null;
  /** Short side of the joined video (720–2160); missing on older results = 1080. */
  ukuran?: number;
  /** Version of each clip (by scene key) this video was joined from; lets the screen tell when it is out of date. Missing on older results. */
  klip_versi?: Record<string, number> | null;
}

/**
 * True when a ready result no longer matches the clips of its variation: a clip was redone, replaced by hand,
 * rejected by the team, or made from a scene picture that was redone afterwards. Results made before versions
 * were recorded are never called out of date. Pass `adegan` to also catch clips made from an old scene picture.
 */
export function hasilUsang(
  h: Pick<Mt2Hasil, 'status' | 'klip_versi'> | undefined,
  potongan: Pick<Mt2Potongan, 'variasi_id' | 'kunci' | 'status' | 'keputusan' | 'versi' | 'adegan_versi'>[],
  variasiId: string,
  adegan?: Pick<Mt2GambarAdegan, 'variasi_id' | 'kunci' | 'gambar'>[],
): boolean {
  if (!h || h.status !== 'siap' || !h.klip_versi) return false;
  const dipakai = h.klip_versi;
  return potongan.some(
    (p) =>
      p.variasi_id === variasiId &&
      (dipakai[p.kunci] !== p.versi || p.keputusan !== 'setuju' || p.status !== 'siap' || (!!adegan && potonganUsang(p, adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci)))),
  );
}

export const MT2_LANGKAH = ['video', 'karakter', 'lokasi', 'produk', 'adegan', 'gerak', 'qc', 'gabung'] as const;
export type Mt2Langkah = (typeof MT2_LANGKAH)[number];
export const MT2_LANGKAH_LABEL: Record<Mt2Langkah, string> = {
  video: 'Video contoh',
  karakter: 'Karakter',
  lokasi: 'Lokasi',
  produk: 'Produk & variasi',
  adegan: 'Gambar adegan',
  gerak: 'Gerakkan',
  qc: 'Cek mutu',
  gabung: 'Gabung & unduh',
};
export type Mt2StatusLangkah = 'belum' | 'berjalan' | 'perlu_dicek' | 'selesai' | 'gagal';

/** The settings part of an MT2 project (`proyek.json`). */
export interface Mt2ProyekInti {
  schema: 'mt2-proyek/1';
  project_id: string;
  brand_id: string;
  revision: number;
  /** Engine transfer job of step 1 (scenes + frames + copyable prompts). */
  transfer_job_id: string | null;
  /** The reference video media (music + motion reference). */
  referensi: Mt2Ref | null;
  /** Seconds of the reference video (from the transfer job). */
  durasi_contoh: number | null;
  /** null = follow the reference video; else seconds chosen by the owner (3–180). */
  durasi_target: number | null;
  karakter_id: string | null;
  lokasi_ids: string[];
  mesin_gambar: Mt2MesinGambar;
  /** Step 6 engine; missing = omni (projects made before 15 Des). */
  mesin_gerak?: Mt2MesinGerak;
  /** Face in the video; missing = 'pakai' (projects made before 16 Des). */
  wajah?: Mt2Wajah;
  /** Step 5: the team's extra prompt words for every scene picture of this project (missing/null = none). */
  perintah_tambahan?: string | null;
  created_at: number;
  updated_at: number;
}

/** GET /api/mt2/proyek/:project_id — everything the wizard shows, in one answer. */
export interface Mt2ProyekView {
  inti: Mt2ProyekInti;
  produk: Mt2Produk[];
  musik: Mt2Musik;
  variasi: Mt2Variasi[];
  adegan: Mt2GambarAdegan[];
  potongan: Mt2Potongan[];
  hasil: Mt2Hasil[];
  /** Status per wizard step (derived on the server). */
  langkah: Record<Mt2Langkah, Mt2StatusLangkah>;
  /** Live tasks of this project (antre / jalan) and the last finished ones. */
  tugas: Mt2Tugas[];
}

/** One correction / decision, appended to `keputusan.jsonl` (lessons for the engine). */
export interface Mt2CatatanKeputusan {
  at: number;
  oleh: string | null;
  project_id: string | null;
  brand_id: string | null;
  /** e.g. "produk.jenis", "adegan.ganti", "qc.setuju", "karakter.muka.ulang". */
  apa: string;
  sasaran: string;
  dari: unknown;
  jadi: unknown;
  /** QC total at the moment of the decision, if any. */
  skor: number | null;
}

// ------------------------------------------------------------------ request / list shapes (frozen with the routes, DESAIN-TEKNIS §5)

/** Owner may set the result length between these (seconds); null = follow the reference video. */
export const MT2_DURASI_MIN = 3;
export const MT2_DURASI_MAX = 180;

/** GET /api/ai/mt2-slot (owner only). */
export interface Mt2SlotDaftar {
  slot: Mt2SlotView[];
  /** Daily spend cap (IDR) over all MT2 engines; null = none. */
  batas_harian: number | null;
  /** Spend cap for one approved run ("per permintaan", IDR); null = none. */
  batas_permintaan: number | null;
  hari_ini: { terpakai: number; batas: number | null };
  /** Spare 9router keys behind GPT Image, in the order they are tried. */
  cadangan: Mt2KunciCadangan[];
}

/** Most spare 9router keys one site keeps. */
export const MT2_MAKS_CADANGAN = 20;
/**
 * One spare 9router key (owner 28 Des). GPT Image tries the main key first, then the active spares in list order.
 * Never carries the key itself.
 */
export interface Mt2KunciCadangan {
  id: string;
  nama: string;
  /** 9router address, no trailing slash, no /v1. */
  alamat: string;
  /** "provider/model"; the server fills its default. */
  model: string;
  /** "…abcd" */
  key_hint: string;
  aktif: boolean;
  status: 'belum_dites' | 'tersambung' | 'gagal';
  pesan: string | null;
  dites_at: number | null;
  /** true = the very same key as the main GPT Image slot, so both fail together. */
  sama_utama?: boolean;
}
/** POST /api/ai/mt2-slot/cadangan. `alamat` / `model` empty = same as the main GPT Image slot, else the 9router defaults. */
export interface Mt2CadanganBaru {
  nama?: string | null;
  api_key: string;
  alamat?: string | null;
  model?: string | null;
}
/** POST /api/ai/mt2-slot/cadangan/:id/atur. Only given fields change; `geser` moves it one place. */
export interface Mt2CadanganAtur {
  nama?: string;
  api_key?: string;
  alamat?: string | null;
  model?: string | null;
  aktif?: boolean;
  geser?: 'naik' | 'turun';
}
/** POST /api/ai/mt2-slot/:slot/atur — every field optional; null clears it. */
export interface Mt2SlotAtur {
  /** gpt_image: 'openai' | 'apimart' | '9router'; nano_banana / omni: 'beliapi'; penilai: an AI connection_id from "Tempel API key". */
  penyedia?: string | null;
  model?: string | null;
  harga?: number | null;
  catatan?: string | null;
  /** gpt_image with '9router': router address (http on this PC / local network, or https). null = default. */
  alamat?: string | null;
}

/** One row of GET /api/mt2/proyek (the project picker). */
export interface Mt2ProyekRingkas {
  project_id: string;
  nama: string;
  brand_id: string;
  karakter_id: string | null;
  variasi_aktif: number;
  hasil_siap: number;
  langkah: Record<Mt2Langkah, Mt2StatusLangkah>;
  updated_at: number;
}

/** POST /api/mt2/proyek/:project_id/atur — only the given fields change. */
export interface Mt2AturProyek {
  expected_revision: number;
  transfer_job_id?: string | null;
  /** With transfer_job_id: use the reference video whole (one picture + one clip per variation). */
  utuh?: boolean;
  karakter_id?: string | null;
  lokasi_ids?: string[];
  mesin_gambar?: Mt2MesinGambar;
  mesin_gerak?: Mt2MesinGerak;
  wajah?: Mt2Wajah;
  perintah_tambahan?: string | null;
  durasi_target?: number | null;
}

/** POST /api/mt2/brand/:brand_id/karakter/:karakter_id/perkiraan (and /buat with `token`). */
export interface Mt2KarakterPilihan {
  bagian: BagianKarakter;
  /** Only these angles (redo one); omitted = every angle of that part not yet 'siap'. */
  sudut?: string[];
}

/** One location described in words ("buat dari teks"). */
export interface Mt2LokasiTeks {
  nama: string;
  jenis: JenisLokasi;
  /** The team's own words (Indonesian is fine; the module turns it into an engine prompt). */
  teks: string;
}
/** POST /api/mt2/brand/:brand_id/lokasi/perkiraan (and /buat with `token`). */
export interface Mt2LokasiPilihan {
  preset_ids?: string[];
  teks?: Mt2LokasiTeks[];
  /** Make these existing library entries again. */
  ulang_ids?: string[];
}

/** One scene of one variation, e.g. { variasi_id: 'v2', kunci: 'a3' }. */
export interface Mt2ItemAdegan {
  variasi_id: string;
  kunci: string;
  /** Only with /buat of one picture: the team's full prompt for it (saved); null or '' = back to the automatic prompt. */
  perintah?: string | null;
  /** Only with /buat: "fix this picture" — the current picture goes along as the base and only this is changed. */
  perbaiki?: string;
}
/** POST /api/mt2/proyek/:id/adegan/perkiraan (and /buat with `token`). Omitted = every active variation's scenes not 'siap'. */
export interface Mt2AdeganPilihan {
  variasi_ids?: string[];
  item?: Mt2ItemAdegan[];
  /** Overrides the project's picture engine for this run. */
  mesin?: Mt2MesinGambar;
}
/** POST /api/mt2/proyek/:id/gerak/perkiraan (and /buat with `token`). Omitted = every approved scene picture without a ready clip. */
export interface Mt2GerakPilihan {
  variasi_ids?: string[];
  item?: Mt2ItemAdegan[];
}

/** Answer of every POST .../buat: the fresh project / character / library plus the queued tasks. */
export interface Mt2Dimulai {
  tugas: Mt2Tugas[];
}
