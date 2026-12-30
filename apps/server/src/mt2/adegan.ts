import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Route } from '../app.js';
import { type TransferScene, type Workspace, readTransferImage, readTransferView } from '../core.js';
import { ApiError } from '../errors.js';
import { readJsonBody } from '../http.js';
import { onlyKeys } from '../routes.js';
import {
  KUNCI_ADEGAN_RE,
  MT2_GAMBAR_KOSONG,
  MT2_MAKS_PERBAIKI,
  MT2_MAKS_PERINTAH,
  type Mt2AdeganPilihan,
  type Mt2Berkas,
  type Mt2Deps,
  type Mt2GambarAdegan,
  type Mt2ItemAdegan,
  type Mt2Karakter,
  type Mt2Lokasi,
  type Mt2MesinGambar,
  type Mt2Produk,
  type Mt2ProyekInti,
  type Mt2Tugas,
  type Mt2Variasi,
  Mt2MesinError,
  VARIASI_ID_RE,
  kunciAdegan,
  RAMBUT,
} from './kontrak.js';
import {
  bacaAdegan,
  bacaKarakter,
  bacaProduk,
  bacaPustakaLokasi,
  bacaUnggahanGambar,
  bacaVariasi,
  catatKeputusan,
  dirProyek,
  fileProyek,
  gambarAdeganPath,
  gambarKarakterPath,
  gambarLokasiPath,
  gambarProdukPath,
  kirimBerkas,
  kunciBiaya,
  kunciSatu,
  mimeGambar,
  sasaranItem,
  simpanBerkas,
  ubahJson,
} from './simpan.js';
import { bungkusStorage, muatInti, olehDari, susunProyekView } from './tampilan.js';

/**
 * Motion Transfer v2 step 5 — Gambar Adegan (team produk-variasi-adegan; PRD §5, DESAIN-TEKNIS §4.7).
 * Per active variation × transfer scene: face + body (karakter), product(s), location and the scene's
 * pose frame (core readTransferImage) → mesin.buatGambar (gpt_image, or nano_banana: max 4 refs) at
 * 1024x1536. Prompt built from TransferScene.prompt_gambar + the locks, stored for "Lihat perintah AI".
 * Cost: konfirmasi 'adegan' (lingkup = the sorted list of "v/a" items). Setujui / buat ulang (new
 * estimate) / ganti manual (upload, logged). Writes ONLY adegan.json + adegan/*.img.
 */

const MESIN: readonly Mt2MesinGambar[] = ['otomatis', 'gpt_image', 'nano_9router', 'nano_banana'];
/** References each engine can take (Nano Banana: 4, see mesin.ts; GPT Image: plenty, we send 8 at most). */
const BATAS_ACUAN: Record<Mt2MesinGambar, number> = { otomatis: 8, gpt_image: 8, nano_9router: 8, nano_banana: 4 };
const bad = (m: string) => new ApiError(400, 'BAD_REQUEST', m);
const pre = (m: string) => new ApiError(422, 'PRECONDITION', m);

const urutAlami = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
const adaFile = (f: string) => fsp.stat(f).then((s) => s.isFile(), () => false);
const labelTugas = (item: Mt2ItemAdegan, adegan: string) => `${item.variasi_id.toUpperCase()} · adegan ${adegan}`;

// ------------------------------------------------------------------ references + prompt (pure parts are exported for tests)

export type GrupAcuan = 'dasar' | 'muka' | 'badan' | 'produk' | 'lokasi' | 'pose';
export interface CalonAcuan {
  grup: GrupAcuan;
  /** Short Indonesian words for the prompt ("muka depan"). */
  label: string;
  /** Stored file (muka / badan / produk / lokasi). The pose frame has none: it is read from the transfer job. */
  file: string | null;
}
const URUT_GRUP: GrupAcuan[] = ['dasar', 'muka', 'badan', 'produk', 'lokasi', 'pose'];

/**
 * Which references go to the engine, within what it can take. Most important first when space is
 * short: face, then every product, the pose frame, the location, the body; the rest fill what is left.
 * The answer keeps the fixed order face → body → product → location → pose.
 * "Perbaiki": the current picture ('dasar') always goes, first.
 */
export function pilihAcuan(calon: readonly CalonAcuan[], batas: number): CalonAcuan[] {
  const pilih = new Set<CalonAcuan>();
  const per = (g: GrupAcuan) => calon.filter((c) => c.grup === g);
  for (const g of ['dasar', 'muka', 'produk', 'pose', 'lokasi', 'badan'] as GrupAcuan[]) {
    const isi = per(g);
    for (const c of g === 'produk' ? isi : isi.slice(0, 1)) if (pilih.size < batas) pilih.add(c);
  }
  for (const g of ['muka', 'badan', 'lokasi'] as GrupAcuan[]) for (const c of per(g)) if (pilih.size < batas) pilih.add(c);
  return URUT_GRUP.flatMap((g) => per(g).filter((c) => pilih.has(c)));
}

/**
 * Words the team typed for the engine → clean text: control characters out, spaces tidied, at most `maks` letters.
 * '' when nothing is left. Throws 400 when too long (the screen shows the limit).
 */
export function rapikanPerintah(x: unknown, maks: number, nama: string): string {
  if (typeof x !== 'string') throw bad(`${nama} harus teks`);
  const t = x
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .split('\n')
    .map((b) => b.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (t.length > maks) throw bad(`${nama} terlalu panjang (maksimal ${maks} huruf)`);
  return t;
}

const RAMBUT_KATA: Record<(typeof RAMBUT)[number], string> = { panjang_lurus: 'rambut panjang lurus', panjang_ikal: 'rambut panjang ikal', sebahu: 'rambut sebahu', pendek: 'rambut pendek', hijab: 'berhijab' };

/** The prompt of one scene picture: the engine's scene text plus the locks (face, product, place, pose). */
export function susunPrompt(i: { scene: Pick<TransferScene, 'prompt_gambar'>; karakter: Pick<Mt2Karakter, 'nama' | 'atribut'>; produk: readonly Pick<Mt2Produk, 'nama' | 'jenis'>[]; lokasi: Pick<Mt2Lokasi, 'nama'>; acuan: readonly Pick<CalonAcuan, 'label'>[]; tanpaWajah?: boolean; tambahan?: string | null }): string {
  const at = i.karakter.atribut;
  const ciri = [`bentuk badan ${at.bentuk}`, `tinggi sekitar ${at.tinggi_cm} cm`, RAMBUT_KATA[at.rambut], at.catatan.trim()].filter(Boolean).join(', ');
  const pakaian = i.produk.length ? i.produk.map((p) => p.nama).join(' + ') : 'pakaian dari foto produk';
  return [
    'Buat satu foto vertikal 9:16 yang realistis untuk iklan fashion.',
    '',
    `ADEGAN: ${i.scene.prompt_gambar.trim() || 'ikuti gambar pose adegan'}`,
    '',
    ...(i.tambahan?.trim() ? ['PERINTAH TAMBAHAN DARI TIM (wajib diikuti):', i.tambahan.trim(), ''] : []),
    'GAMBAR ACUAN (sesuai urutan yang dikirim):',
    ...i.acuan.map((a, n) => `${n + 1}. ${a.label}`),
    '',
    ...(i.tanpaWajah
      ? [
          'BINGKAI (paling penting): potong di leher. Kepala dan wajah berada di luar bingkai atas, sama sekali tidak terlihat (tidak ada dagu, mulut, atau mata). Yang terlihat hanya dari leher sampai kaki, sesuai pose adegan.',
          '',
        ]
      : []),
    'KUNCI (wajib sama persis, jangan diubah):',
    i.tanpaWajah
      ? `- Orangnya: badan, bentuk tubuh, dan warna kulit sama persis dengan gambar acuan badan (${i.karakter.nama}; ${ciri}). Jangan ganti orang.`
      : `- Orangnya: wajah dan badan sama persis dengan gambar acuan muka dan badan (${i.karakter.nama}; ${ciri}). Jangan ganti orang.`,
    `- Pakaian: ${pakaian}. Bentuk, warna, motif, dan detailnya sama persis dengan foto produk. Jangan menambah atau mengganti pakaian lain.`,
    `- Lokasi: ${i.lokasi.nama}, sama dengan gambar acuan lokasi.`,
    '- Pose, gerakan, dan sudut kamera: ikuti gambar pose adegan.',
    i.tanpaWajah ? '- Tanpa teks, logo, atau watermark. Tangan dan jari normal. Kepala tetap di luar bingkai.' : '- Tanpa teks, logo, atau watermark. Tangan dan jari normal. Wajah tidak berubah bentuk.',
  ].join('\n');
}

/** "Perbaiki gambar ini": the current picture is the base, only the team's words change it. */
export function tambahPerbaikan(prompt: string, perbaiki: string): string {
  return [
    prompt,
    '',
    'PERBAIKAN (paling penting): gambar acuan "gambar hasil sebelumnya" sudah hampir benar.',
    'Pertahankan semua yang ada di gambar itu (orang, pakaian, lokasi, cahaya, ukuran), hanya ubah ini:',
    perbaiki,
  ].join('\n');
}

// ------------------------------------------------------------------ context of one project

interface Konteks {
  inti: Mt2ProyekInti;
  jobId: string;
  adegan: TransferScene[];
  aktif: Mt2Variasi[];
}
async function muatKonteks(ws: Workspace, pid: string): Promise<Konteks> {
  const inti = await muatInti(ws, pid);
  if (!inti.transfer_job_id) throw pre('Pilih video contoh dulu (langkah 1)');
  const tv = await bungkusStorage(() => readTransferView(ws, pid, inti.transfer_job_id!)); // 422 while the transfer job is not ready
  const aktif = (await bacaVariasi(ws, pid)).filter((x) => x.aktif);
  return { inti, jobId: inti.transfer_job_id, adegan: tv.adegan, aktif };
}

/** Everything one variation needs to be drawn; any gap is an Indonesian 422 BEFORE money is asked. */
interface Bahan {
  variasi: Mt2Variasi;
  karakter: Mt2Karakter;
  produk: Mt2Produk[];
  lokasi: Mt2Lokasi;
  /** Candidates that exist on disk now (the scene's pose frame is added per scene). */
  calon: CalonAcuan[];
}
async function siapkanBahan(ws: Workspace, k: Konteks, variasi: Mt2Variasi): Promise<Bahan> {
  const { inti } = k;
  const no = variasi.variasi_id.toUpperCase();
  const karakter = await bacaKarakter(ws, inti.brand_id, variasi.karakter_id);
  if (!karakter) throw pre(`${no}: karakter tidak ada di pustaka brand`);
  if (!karakter.persetujuan_talent) throw new ApiError(403, 'FORBIDDEN', `${no}: karakter ${karakter.nama} belum ditandai talentnya setuju wajahnya dipakai`);
  const calon: CalonAcuan[] = [];
  const arah = (['badan_penuh', 'depan'] as const).find((a) => karakter.badan[a]?.status === 'siap');
  if ((inti.wajah ?? 'pakai') === 'tanpa') {
    // No face in the video: the face pictures are not sent at all; the body picture keeps build + skin the same.
    if (arah) calon.push({ grup: 'badan', label: `badan ${arah.replace('_', ' ')} (hanya untuk bentuk badan dan warna kulit)`, file: gambarKarakterPath(ws, inti.brand_id, karakter.karakter_id, 'badan', arah) });
    else if (karakter.foto_asli.status === 'siap') calon.push({ grup: 'badan', label: 'foto orang (hanya untuk bentuk badan dan warna kulit, wajahnya jangan ditampilkan)', file: gambarKarakterPath(ws, inti.brand_id, karakter.karakter_id, 'asli') });
    if (!calon.length) throw pre(`${no}: karakter ${karakter.nama} belum punya gambar badan. Buat gambar badannya dulu di langkah 2`);
  } else {
    const muka = (['depan', 'serong_kiri', 'serong_kanan'] as const).filter((s) => karakter.muka[s]?.status === 'siap');
    for (const s of muka) calon.push({ grup: 'muka', label: `muka ${s.replace('_', ' ')}`, file: gambarKarakterPath(ws, inti.brand_id, karakter.karakter_id, 'muka', s) });
    if (!muka.length && karakter.foto_asli.status === 'siap') calon.push({ grup: 'muka', label: 'foto muka asli', file: gambarKarakterPath(ws, inti.brand_id, karakter.karakter_id, 'asli') });
    if (!calon.length) throw pre(`${no}: karakter ${karakter.nama} belum punya gambar muka`);
    if (arah) calon.push({ grup: 'badan', label: `badan ${arah.replace('_', ' ')}`, file: gambarKarakterPath(ws, inti.brand_id, karakter.karakter_id, 'badan', arah) });
  }

  const semuaProduk = new Map((await bacaProduk(ws, inti.project_id)).map((p) => [p.produk_id, p]));
  const produk: Mt2Produk[] = [];
  for (const id of [variasi.atasan_id, variasi.bawahan_id, variasi.lain_id]) {
    if (!id) continue;
    const p = semuaProduk.get(id);
    if (!p || p.gambar.status !== 'siap') throw pre(`${no}: produk belum siap atau sudah dihapus`);
    produk.push(p);
    calon.push({ grup: 'produk', label: `foto produk ${p.jenis}: ${p.nama}`, file: gambarProdukPath(ws, inti.project_id, p.produk_id) });
  }
  if (!produk.length) throw pre(`${no}: belum ada produknya`);

  const lokasi = (await bacaPustakaLokasi(ws, inti.brand_id)).lokasi.find((l) => l.lokasi_id === variasi.lokasi_id);
  if (!lokasi) throw pre(`${no}: lokasi tidak ada di pustaka brand`);
  if (lokasi.gambar.status !== 'siap') throw pre(`${no}: lokasi ${lokasi.nama} belum punya gambar. Buat atau unggah dulu`);
  calon.push({ grup: 'lokasi', label: `lokasi: ${lokasi.nama}`, file: gambarLokasiPath(ws, inti.brand_id, lokasi.lokasi_id) });

  for (const c of calon) if (c.file && !(await adaFile(c.file))) throw pre(`${no}: gambar acuan (${c.label}) hilang dari penyimpanan`);
  return { variasi, karakter, produk, lokasi, calon };
}

/** Which items a request means (sorted, deduplicated). Throws 422 when there is nothing to make. */
async function tentukanItem(ws: Workspace, deps: Mt2Deps, k: Konteks, p: Mt2AdeganPilihan): Promise<Mt2ItemAdegan[]> {
  const kunciScene = new Map(k.adegan.map((a) => [kunciAdegan(a.id), a]));
  const aktifIds = new Set(k.aktif.map((x) => x.variasi_id));
  const baris = await bacaAdegan(ws, k.inti.project_id);
  const siap = new Set(baris.filter((r) => r.gambar.status === 'siap').map((r) => sasaranItem(r.variasi_id, r.kunci)));
  const out = new Map<string, Mt2ItemAdegan>();

  if (p.item !== undefined) {
    for (const it of p.item) {
      if (!aktifIds.has(it.variasi_id)) throw new ApiError(404, 'NOT_FOUND', `Variasi ${it.variasi_id} tidak aktif atau tidak ada`);
      if (!kunciScene.has(it.kunci)) throw new ApiError(404, 'NOT_FOUND', `Adegan ${it.kunci} tidak ada di video contoh`);
      const s = sasaranItem(it.variasi_id, it.kunci);
      if (sedangDibuatDi(deps, k.inti.project_id, s)) throw new ApiError(409, 'CONFLICT', pesanSedangDibuat(it.variasi_id, it.kunci));
      out.set(s, { ...it });
    }
  } else {
    const ids = p.variasi_ids ?? [...aktifIds];
    for (const v of ids) if (!aktifIds.has(v)) throw new ApiError(404, 'NOT_FOUND', `Variasi ${v} tidak aktif atau tidak ada`);
    for (const v of ids)
      for (const kunci of kunciScene.keys()) {
        const s = sasaranItem(v, kunci);
        if (!siap.has(s) && !sedangDibuatDi(deps, k.inti.project_id, s)) out.set(s, { variasi_id: v, kunci });
      }
  }
  if (!out.size) throw pre('Tidak ada gambar adegan yang perlu dibuat (semuanya sudah ada atau sedang dibuat)');
  return [...out.entries()].sort((a, b) => urutAlami(a[0], b[0])).map((e) => e[1]);
}

/** The request body of perkiraan / buat (untrusted) → a clean choice. */
function bacaPilihan(body: Record<string, unknown>, bolehToken = false): Mt2AdeganPilihan {
  onlyKeys(body, bolehToken ? ['variasi_ids', 'item', 'mesin', 'token'] : ['variasi_ids', 'item', 'mesin']);
  const out: Mt2AdeganPilihan = {};
  if (body.variasi_ids !== undefined) {
    if (!Array.isArray(body.variasi_ids) || !body.variasi_ids.every((x) => typeof x === 'string' && VARIASI_ID_RE.test(x))) throw bad('variasi_ids tidak valid');
    out.variasi_ids = [...new Set(body.variasi_ids as string[])];
  }
  if (body.item !== undefined) {
    if (!Array.isArray(body.item) || body.item.length > 600) throw bad('item tidak valid');
    out.item = (body.item as unknown[]).map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      if (typeof o.variasi_id !== 'string' || !VARIASI_ID_RE.test(o.variasi_id) || typeof o.kunci !== 'string' || !KUNCI_ADEGAN_RE.test(o.kunci)) throw bad('item tidak valid');
      const it: Mt2ItemAdegan = { variasi_id: o.variasi_id, kunci: o.kunci };
      if (o.perintah !== undefined) it.perintah = o.perintah === null ? null : rapikanPerintah(o.perintah, MT2_MAKS_PERINTAH, 'Perintah') || null;
      if (o.perbaiki !== undefined) {
        const t = rapikanPerintah(o.perbaiki, MT2_MAKS_PERBAIKI, 'Perbaikan');
        if (t) it.perbaiki = t;
      }
      return it;
    });
    if (out.item.length > 1 && out.item.some((x) => x.perintah !== undefined || x.perbaiki !== undefined)) throw bad('Perintah sendiri dan perbaikan hanya untuk satu gambar sekali kirim');
  }
  if (out.item && out.variasi_ids) throw bad('Pilih salah satu: variasi_ids atau item');
  if (body.mesin !== undefined) {
    if (!MESIN.includes(body.mesin as Mt2MesinGambar)) throw bad(`mesin: ${MESIN.join(', ')}`);
    out.mesin = body.mesin as Mt2MesinGambar;
  }
  return out;
}

/** Is a picture task of THIS project still waiting or running for the item? */
const pesanSedangDibuat = (variasiId: string, kunci: string) => `Gambar adegan ${kunci.slice(1)} untuk V${variasiId.slice(1)} sedang dibuat. Tunggu selesai atau batalkan dulu.`;
const sedangDibuatDi = (deps: Mt2Deps, pid: string, sasaran: string) => deps.antrean.daftar({ project_id: pid, jenis: 'adegan' }).some((t) => (t.state === 'antre' || t.state === 'jalan') && t.sasaran === sasaran);

const lingkupDari = (items: readonly Mt2ItemAdegan[]) => items.map((i) => sasaranItem(i.variasi_id, i.kunci));

// ------------------------------------------------------------------ rows of adegan.json

const ubahAdegan = (ws: Workspace, pid: string, fn: (d: Mt2GambarAdegan[]) => void) => ubahJson<Mt2GambarAdegan[]>(fileProyek(ws, pid, 'adegan'), [], (d) => void fn(d));
function ambilBaris(d: Mt2GambarAdegan[], variasiId: string, kunci: string, adeganId: string): Mt2GambarAdegan {
  let r = d.find((x) => x.variasi_id === variasiId && x.kunci === kunci);
  if (!r) {
    r = { variasi_id: variasiId, adegan_id: adeganId, kunci, gambar: { ...MT2_GAMBAR_KOSONG }, keputusan: 'belum', prompt: '' };
    d.push(r);
  }
  return r;
}
/** Back to what it was before a run that did not finish: the old picture if there is one, else empty. */
const kembaliSemula = (r: Mt2GambarAdegan) => {
  r.gambar.status = r.gambar.versi > 0 ? 'siap' : 'kosong';
  r.gambar.alasan = null;
};

/**
 * A run that failed: a first-time picture becomes 'gagal'; an older picture that was already made and
 * paid for (versi > 0, file still on disk) stays 'siap' with its decision, so it can still be used.
 */
const gagalAtauLama = (r: Mt2GambarAdegan, alasan: string) => {
  if (r.gambar.versi > 0) {
    r.gambar.status = 'siap';
    r.gambar.alasan = `Buat ulang gagal, gambar lama masih dipakai. ${alasan}`.slice(0, 300);
  } else {
    r.gambar.status = 'gagal';
    r.gambar.alasan = alasan;
  }
};

type Pemulihan = 'restart' | 'batal';
async function pulihkan(ws: Workspace, deps: Mt2Deps, pid: string, cara: Pemulihan): Promise<void> {
  const macet = (r: Mt2GambarAdegan) => (r.gambar.status === 'antre' || r.gambar.status === 'membuat') && !sedangDibuatDi(deps, pid, sasaranItem(r.variasi_id, r.kunci));
  if (!(await bacaAdegan(ws, pid)).some(macet)) return;
  await ubahAdegan(ws, pid, (d) => {
    for (const r of d.filter(macet)) {
      if (cara === 'batal') kembaliSemula(r);
      else gagalAtauLama(r, r.gambar.versi > 0 ? 'Terhenti karena server mulai ulang.' : 'Terhenti karena server mulai ulang. Buat ulang gambar ini.');
      r.gambar.diubah_at = deps.now();
    }
  });
}

/** Items left 'antre' / 'membuat' after a restart (no task runs for them) become 'gagal'. Called when the project is read. */
export const perbaikiAdeganTerhenti = (ws: Workspace, deps: Mt2Deps, pid: string): Promise<void> => pulihkan(ws, deps, pid, 'restart');

// ------------------------------------------------------------------ routes

export const adeganRoutes = (ws: Workspace, deps: Mt2Deps): Route[] => {
  const b = '/api/mt2/proyek/:project_id/adegan';
  const jawab = async (pid: string, tambah: Record<string, unknown> = {}) => ({ proyek: await susunProyekView(ws, pid, deps.antrean), ...tambah });

  /** Check the bahan of every variation involved; returns them by variation id. */
  const bahanUntuk = async (k: Konteks, items: readonly Mt2ItemAdegan[]) => {
    const peta = new Map<string, Bahan>();
    for (const id of [...new Set(items.map((i) => i.variasi_id))]) peta.set(id, await siapkanBahan(ws, k, k.aktif.find((x) => x.variasi_id === id)!));
    return peta;
  };
  const pilihMesin = (k: Konteks, p: Mt2AdeganPilihan): Mt2MesinGambar => p.mesin ?? k.inti.mesin_gambar;

  return [
    {
      method: 'POST',
      path: `${b}/perkiraan`,
      handle: async ({ params, req }) => {
        const pid = params.project_id!;
        const pilihan = bacaPilihan(await readJsonBody(req));
        const k = await muatKonteks(ws, pid);
        const items = await tentukanItem(ws, deps, k, pilihan);
        await bahanUntuk(k, items);
        const nv = new Set(items.map((i) => i.variasi_id)).size;
        const na = new Set(items.map((i) => i.kunci)).size;
        const rincian = k.adegan.length === 1 ? `${items.length} gambar (1 gambar tiap video)` : nv * na === items.length ? `${nv} variasi × ${na} adegan = ${items.length} gambar` : `${items.length} gambar untuk ${nv} variasi`;
        const mesin = pilihMesin(k, pilihan);
        return { perkiraan: await deps.konfirmasi.terbit({ jenis: 'adegan', lingkup: lingkupDari(items), jumlah: items.length, rincian, mesin }) };
      },
    },
    {
      method: 'POST',
      path: `${b}/buat`,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const body = await readJsonBody(ctx.req);
        const { token } = body;
        const pilihan = bacaPilihan(body, true);
        return kunciSatu(`adegan:${dirProyek(ws, pid)}`, async () => {
          const k = await muatKonteks(ws, pid);
          const items = await tentukanItem(ws, deps, k, pilihan);
          const bahan = await bahanUntuk(k, items);
          const mesin = pilihMesin(k, pilihan);
          // Approval check + queueing as one step for the whole server (the daily cap counts queued work).
          const tugas = await kunciBiaya(async () => {
            const p = await deps.konfirmasi.pakai(token, 'adegan', lingkupDari(items));
            if (p.mesin !== mesin) throw new ApiError(428, 'NOT_APPROVED', 'Mesin gambar berubah sejak perkiraan dibuat. Minta perkiraan baru.');

            const sceneDari = new Map(k.adegan.map((a) => [kunciAdegan(a.id), a]));
            const barisLama = await bacaAdegan(ws, pid);
            const rencana = items.map((it) => {
              const scene = sceneDari.get(it.kunci)!;
              const bh = bahan.get(it.variasi_id)!;
              const lama = barisLama.find((x) => x.variasi_id === it.variasi_id && x.kunci === it.kunci);
              if (it.perbaiki && lama?.gambar.status !== 'siap') throw pre('Gambar ini belum ada. Buat dulu, baru bisa diperbaiki.');
              const calon = [...bh.calon, { grup: 'pose', label: 'gambar pose adegan (ikuti pose, gerak, dan sudut kamera ini)', file: null } as CalonAcuan];
              if (it.perbaiki) calon.push({ grup: 'dasar', label: 'gambar hasil sebelumnya (perbaiki gambar ini)', file: gambarAdeganPath(ws, pid, it.variasi_id, it.kunci) });
              const acuan = pilihAcuan(calon, BATAS_ACUAN[mesin]);
              // The team's own prompt (sent now, or saved earlier for this picture) replaces the automatic one.
              const sendiri = it.perintah !== undefined ? it.perintah : (lama?.perintah_sendiri ?? null);
              const dasar = sendiri ?? susunPrompt({ scene, karakter: bh.karakter, produk: bh.produk, lokasi: bh.lokasi, acuan, tanpaWajah: (k.inti.wajah ?? 'pakai') === 'tanpa', tambahan: k.inti.perintah_tambahan });
              const prompt = it.perbaiki ? tambahPerbaikan(dasar, it.perbaiki) : dasar;
              return { it, scene, acuan, prompt };
            });

            // Mark every item queued BEFORE the tasks run: the wizard shows them at once.
            const dahuluSiap: Mt2GambarAdegan[] = [];
            await ubahAdegan(ws, pid, (d) => {
              for (const r of rencana) {
                const row = ambilBaris(d, r.it.variasi_id, r.it.kunci, r.scene.id);
                if (row.gambar.status === 'siap') dahuluSiap.push(structuredClone(row));
                row.adegan_id = r.scene.id;
                row.prompt = r.prompt;
                if (r.it.perintah !== undefined) row.perintah_sendiri = r.it.perintah;
                row.gambar.status = 'antre'; // the old decision stays until a new picture really arrives (a cancelled or failed redo keeps it)
                row.gambar.alasan = null;
                row.gambar.diubah_at = deps.now();
              }
            });
            for (const lama of dahuluSiap)
              await catatKeputusan(ws, { oleh: olehDari(ctx), project_id: pid, brand_id: k.inti.brand_id, apa: 'adegan.ulang', sasaran: sasaranItem(lama.variasi_id, lama.kunci), dari: { versi: lama.gambar.versi, sumber: lama.gambar.sumber, mesin: lama.gambar.mesin, keputusan: lama.keputusan }, jadi: { mesin }, skor: null });

            const harga = (await deps.mesin.harga()).per_gambar[mesin] ?? null;
            const tugas: Mt2Tugas[] = rencana.map((r) =>
              deps.antrean.tambah({
                jenis: 'adegan',
                jalur: 'ai',
                project_id: pid,
                brand_id: k.inti.brand_id,
                label: labelTugas(r.it, r.scene.id),
                sasaran: sasaranItem(r.it.variasi_id, r.it.kunci),
                harga,
                jalan: (signal) => buatSatu(ws, deps, { pid, brandId: k.inti.brand_id, jobId: k.jobId, mesin, ...r }, signal),
              }),
            );
            return tugas;
          });
          return jawab(pid, { tugas });
        });
      },
    },
    {
      method: 'POST',
      path: `${b}/batal`,
      handle: async ({ params, req }) => {
        const pid = params.project_id!;
        await muatInti(ws, pid);
        await readJsonBody(req);
        const dibatalkan = deps.antrean.batalSemua({ project_id: pid, jenis: 'adegan' });
        await pulihkan(ws, deps, pid, 'batal'); // queued ones never started: back to what they were
        return jawab(pid, { dibatalkan });
      },
    },
    {
      method: 'POST',
      path: `${b}/setujui-semua`,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const inti = await muatInti(ws, pid);
        const body = await readJsonBody(ctx.req);
        onlyKeys(body, ['variasi_ids']);
        let batas: Set<string> | null = null;
        if (body.variasi_ids !== undefined) {
          if (!Array.isArray(body.variasi_ids) || !body.variasi_ids.every((x) => typeof x === 'string' && VARIASI_ID_RE.test(x))) throw bad('variasi_ids tidak valid');
          batas = new Set(body.variasi_ids as string[]);
        }
        const aktif = new Set((await bacaVariasi(ws, pid)).filter((x) => x.aktif && (!batas || batas.has(x.variasi_id))).map((x) => x.variasi_id));
        const disetujui: string[] = [];
        await ubahAdegan(ws, pid, (d) => {
          for (const r of d) if (aktif.has(r.variasi_id) && r.gambar.status === 'siap' && r.keputusan !== 'setuju') {
            r.keputusan = 'setuju';
            disetujui.push(sasaranItem(r.variasi_id, r.kunci));
          }
        });
        if (disetujui.length) await catatKeputusan(ws, { oleh: olehDari(ctx), project_id: pid, brand_id: inti.brand_id, apa: 'adegan.setujui_semua', sasaran: 'adegan', dari: null, jadi: { disetujui }, skor: null });
        return jawab(pid);
      },
    },
    {
      method: 'GET',
      path: `${b}/:variasi_id/:kunci/gambar`,
      handle: async ({ params, req, res }) => {
        const pid = params.project_id!;
        await muatInti(ws, pid);
        const file = gambarAdeganPath(ws, pid, params.variasi_id!, params.kunci!); // 400 for a bad id / key
        const r = (await bacaAdegan(ws, pid)).find((x) => x.variasi_id === params.variasi_id && x.kunci === params.kunci);
        if (!r || r.gambar.versi === 0) throw new ApiError(404, 'NOT_FOUND', 'Gambar adegan belum ada');
        return kirimBerkas(req, res, file);
      },
    },
    {
      method: 'POST',
      path: `${b}/:variasi_id/:kunci/gambar`,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const variasiId = ctx.params.variasi_id!;
        const kunci = ctx.params.kunci!;
        const file = gambarAdeganPath(ws, pid, variasiId, kunci);
        const k = await muatKonteks(ws, pid);
        const scene = k.adegan.find((a) => kunciAdegan(a.id) === kunci);
        if (!scene) throw new ApiError(404, 'NOT_FOUND', 'Adegan ini tidak ada di video contoh');
        if (!k.aktif.some((x) => x.variasi_id === variasiId)) throw new ApiError(404, 'NOT_FOUND', 'Variasi tidak aktif atau tidak ada');
        const s = sasaranItem(variasiId, kunci);
        if (sedangDibuatDi(deps, pid, s)) throw new ApiError(409, 'CONFLICT', pesanSedangDibuat(variasiId, kunci));
        const up = await bacaUnggahanGambar(ctx.req, deps.maxUploadBytes);
        await simpanBerkas(file, up.bytes);
        let dari: Pick<Mt2GambarAdegan, 'gambar' | 'keputusan'> | null = null;
        await ubahAdegan(ws, pid, (d) => {
          const row = ambilBaris(d, variasiId, kunci, scene.id);
          dari = { gambar: structuredClone(row.gambar), keputusan: row.keputusan };
          // The team picked this picture on purpose: it counts as approved.
          row.gambar = { status: 'siap', sumber: 'manual', mesin: null, model: null, versi: row.gambar.versi + 1, alasan: null, diubah_at: deps.now() };
          row.keputusan = 'setuju';
        });
        const lama = dari as Pick<Mt2GambarAdegan, 'gambar' | 'keputusan'> | null;
        await catatKeputusan(ws, { oleh: olehDari(ctx), project_id: pid, brand_id: k.inti.brand_id, apa: 'adegan.ganti', sasaran: s, dari: lama ? { status: lama.gambar.status, sumber: lama.gambar.sumber, mesin: lama.gambar.mesin, versi: lama.gambar.versi } : null, jadi: { sumber: 'manual', nama_file: up.nama }, skor: null });
        return jawab(pid);
      },
    },
    {
      method: 'POST',
      path: `${b}/:variasi_id/:kunci/putuskan`,
      handle: async (ctx) => {
        const pid = ctx.params.project_id!;
        const variasiId = ctx.params.variasi_id!;
        const kunci = ctx.params.kunci!;
        gambarAdeganPath(ws, pid, variasiId, kunci); // validates the id and key
        const inti = await muatInti(ws, pid);
        const body = await readJsonBody(ctx.req);
        onlyKeys(body, ['keputusan']);
        if (body.keputusan !== 'setuju' && body.keputusan !== 'belum') throw bad('keputusan: setuju atau belum');
        let dari = 'belum';
        await ubahAdegan(ws, pid, (d) => {
          const r = d.find((x) => x.variasi_id === variasiId && x.kunci === kunci);
          if (!r) throw new ApiError(404, 'NOT_FOUND', 'Gambar adegan belum ada');
          if (body.keputusan === 'setuju' && r.gambar.status !== 'siap') throw new ApiError(409, 'CONFLICT', 'Gambar ini belum siap, belum bisa disetujui');
          dari = r.keputusan;
          r.keputusan = body.keputusan as 'setuju' | 'belum';
        });
        if (dari !== body.keputusan) await catatKeputusan(ws, { oleh: olehDari(ctx), project_id: pid, brand_id: inti.brand_id, apa: body.keputusan === 'setuju' ? 'adegan.setuju' : 'adegan.batal_setuju', sasaran: sasaranItem(variasiId, kunci), dari, jadi: body.keputusan, skor: null });
        return jawab(pid);
      },
    },
  ];
};

// ------------------------------------------------------------------ one picture (runs in the antrean 'ai' lane)

interface Rencana {
  pid: string;
  brandId: string;
  jobId: string;
  mesin: Mt2MesinGambar;
  it: Mt2ItemAdegan;
  scene: TransferScene;
  acuan: CalonAcuan[];
  prompt: string;
}

async function buatSatu(ws: Workspace, deps: Mt2Deps, r: Rencana, signal: AbortSignal): Promise<void> {
  const { pid, it } = r;
  const tandai = (fn: (row: Mt2GambarAdegan) => void) => ubahAdegan(ws, pid, (d) => fn(ambilBaris(d, it.variasi_id, it.kunci, r.scene.id)));
  const gagal = async (alasan: string, harga: number | null | undefined, model: string | null) => {
    await tandai((row) => {
      gagalAtauLama(row, alasan);
      row.gambar.diubah_at = deps.now();
    });
    if (harga !== undefined) await deps.biaya.catat({ jenis: 'adegan', project_id: pid, brand_id: r.brandId, mesin: r.mesin, model, ok: false, biaya: 0 });
  };

  await tandai((row) => {
    row.gambar.status = 'membuat';
    row.gambar.alasan = null;
    row.gambar.diubah_at = deps.now();
  });
  let harga: number | null = null;
  try {
    if (signal.aborted) throw new Mt2MesinError('Dibatalkan', 'batal');
    harga = (await deps.mesin.harga()).per_gambar[r.mesin] ?? null;
    await deps.biaya.cekSatu(harga); // 402 when this one passes the daily cap

    const acuan: Mt2Berkas[] = [];
    for (const c of r.acuan) {
      if (c.grup === 'pose') {
        const g = await bungkusStorage(() => readTransferImage(ws, pid, r.jobId, r.scene.gambar_no));
        acuan.push({ name: `pose-${kunciAdegan(r.scene.id)}${g.mime === 'image/png' ? '.png' : '.jpg'}`, bytes: g.bytes, mime: g.mime });
        continue;
      }
      const bytes = await fsp.readFile(c.file!).catch(() => null);
      if (!bytes) throw new ApiError(422, 'PRECONDITION', `Gambar acuan (${c.label}) hilang dari penyimpanan`);
      const mime = mimeGambar(bytes) ?? 'image/png';
      acuan.push({ name: `${c.grup}-${path.basename(c.file!, '.img')}.${mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'}`, bytes, mime });
    }

    const out = await deps.mesin.buatGambar({ mesin: r.mesin, prompt: r.prompt, acuan, ukuran: '1024x1536', signal });
    if (signal.aborted) {
      // Batalkan came too late to stop the call. It was paid for (written in the ledger), but the team asked to stop:
      // the old picture and its approval stay exactly as they were, and the task ends as 'Dibatalkan'.
      await deps.biaya.catat({ jenis: 'adegan', project_id: pid, brand_id: r.brandId, mesin: r.mesin, model: out.model, ok: true, biaya: harga }).catch((e) => deps.onError?.(e));
      throw new Mt2MesinError('Dibatalkan', 'batal');
    }
    const mime = mimeGambar(out.bytes);
    if (!mime) {
      await gagal('Hasil dari mesin bukan gambar. Coba buat ulang.', harga, out.model);
      throw new ApiError(422, 'AI_OUTPUT_INVALID', 'Hasil dari mesin bukan gambar. Coba buat ulang.');
    }
    await simpanBerkas(gambarAdeganPath(ws, pid, it.variasi_id, it.kunci), out.bytes);
    await tandai((row) => {
      row.gambar = { status: 'siap', sumber: 'mesin', mesin: r.mesin, model: out.model, versi: row.gambar.versi + 1, alasan: null, diubah_at: deps.now() };
      row.keputusan = 'belum';
    });
    await deps.biaya.catat({ jenis: 'adegan', project_id: pid, brand_id: r.brandId, mesin: r.mesin, model: out.model, ok: true, biaya: harga });
  } catch (e) {
    if (signal.aborted || (e instanceof Mt2MesinError && e.kind === 'batal')) {
      await tandai((row) => {
        if (row.gambar.status === 'antre' || row.gambar.status === 'membuat') kembaliSemula(row);
      });
      throw e;
    }
    // A failure already recorded above (bad output) is not recorded twice.
    if (e instanceof ApiError && e.code === 'AI_OUTPUT_INVALID') throw e;
    if (e instanceof Mt2MesinError || e instanceof ApiError) {
      await gagal(e.message.slice(0, 300), e instanceof ApiError && e.status === 402 ? undefined : harga, null);
      throw e;
    }
    deps.onError?.(e);
    await gagal('Gagal membuat gambar (kesalahan di server). Coba lagi nanti.', harga, null);
    throw e;
  }
}
