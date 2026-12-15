// PK-6: langkah API yang dipakai ulang (owner, editor, reviewer): baca video contoh, Ganti Outfit dari pola,
// buat gambar, draf, dan pengukuran ketepatan potong. Semua lewat rute app yang sama dengan halaman.
import { promises as fsp, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { FFMPEG, core, pesanGalat, sleep, until } from './e2e-lib.mjs';

export const FRAME_MS = 1000 / 30;
/** Nama footage -> id sumber (sama dengan yang dibuat halaman): tanpa ekstensi, huruf aman. */
export const idFootage = (nama) => nama.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_.-]/g, '_');
/** Urutan footage per adegan (4 latihan + 2 ulang). Footage pendek di adegan pendek: IMG_0799 1,8 dtk -> adegan 1; IMG_0795 2,48 dtk -> adegan 2. */
export const URUTAN6 = ['IMG_0799', 'IMG_0795', 'konten-ai-1', 'DJI_0023', 'konten-ai-1', 'DJI_0023'];
export const adegan6 = (urut = URUTAN6) => urut.map((footage, i) => ({ id: `a${i + 1}`, footage }));
export const sumberFootage = (W) => W.footage.map((f) => ({ kunci: `$sumber:${idFootage(f.nama)}`, ref: f.ref }));

/** Revisi proyek sekarang (untuk apply). */
export async function revisiProyek(call, pid) {
  const r = await call(`/api/projects/${pid}`);
  return r.json?.project?.revision ?? r.json?.revision;
}

/** Mulai baca video contoh dan tunggu mesin (dan AI bila diminta) selesai. */
export async function bacaContoh(call, pid, W, { ai = true, ms = 300000 } = {}) {
  const r = await call(`/api/projects/${pid}/pola`, { sources: [{ kunci: '$sumber:contoh', ref: W.contoh }], ai });
  if (r.status !== 200) throw new Error(`baca video contoh ditolak: ${r.status} ${pesanGalat(r)}`);
  const jid = r.json.job.job_id;
  const selesai = (v) => v.job.state === 'gagal' || v.job.state === 'ditolak' || (v.job.state === 'siap' && ['selesai', 'gagal', 'mati'].includes(v.ai.status));
  let last = null;
  await until(async () => {
    last = (await call(`/api/projects/${pid}/pola/${jid}`)).json.pola;
    return last && selesai(last);
  }, ms, 1500);
  return { jid, view: last };
}

export async function lihatPola(call, pid, jid) {
  return (await call(`/api/projects/${pid}/pola/${jid}`)).json.pola;
}

export async function tungguOutfit(call, pid, jid, want, ms = 900000) {
  let last = null;
  const ok = await until(async () => {
    const r = await call(`/api/projects/${pid}/outfit/${jid}`);
    last = r.json?.outfit ?? null;
    return !!last && want.includes(last.tahap);
  }, ms, 2000);
  return { ok, outfit: last };
}

/** Alur utuh lewat API: pola -> Ganti Outfit (gambar ditahan) -> Buat gambar -> draf -> terapkan. */
export async function alurApi(call, { pid, W, jid, urut = URUTAN6, kunci = ['a2'], look = { a2: { atasan: 'kemeja/biru', bawahan: 'lucy-pants/black' } }, logo_pola, penutup, terapkan = true, hitung = () => 0, log = () => {} }) {
  const out = { pid, jid };
  const body = { sources: sumberFootage(W), outfit: { model_sendiri: true, pola_dari: { job_id: jid }, adegan: adegan6(urut), mulai_gambar: false, ...(kunci.length ? { kunci, look } : {}), ...(logo_pola ? { logo_pola } : {}), ...(penutup ? { penutup } : {}) } };
  const r = await call(`/api/projects/${pid}/outfit`, body);
  out.mulai = r;
  if (r.status !== 200) return out;
  out.oj = r.json.job.job_id;
  const t1 = await tungguOutfit(call, pid, out.oj, ['menunggu_gambar', 'ditolak', 'gagal']);
  out.siapkan = t1.outfit;
  out.hitung_setelah_siapkan = hitung();
  log(`siapkan: ${t1.outfit?.tahap}`);
  if (t1.outfit?.tahap !== 'menunggu_gambar') return out;
  const bg = await call(`/api/projects/${pid}/outfit/${out.oj}/buat-gambar`, {});
  out.buat = bg;
  if (bg.status !== 200) return out;
  out.oj = bg.json.job.job_id;
  const t2 = await tungguOutfit(call, pid, out.oj, ['siap', 'gagal', 'ditolak']);
  out.hasil = t2.outfit;
  log(`gambar+rakit: ${t2.outfit?.tahap}`);
  if (t2.outfit?.tahap !== 'siap') return out;
  const rj = t2.outfit.rakit?.job_id;
  const plan = await call(`/api/projects/${pid}/engine/jobs/${rj}/plan`, {});
  out.plan = plan;
  if (plan.status !== 200) return out;
  if (terapkan) {
    const ap = await call(`/api/projects/${pid}/copilot/plans/${plan.json.plan.plan_id}/apply`, { expected_revision: await revisiProyek(call, pid) });
    out.apply = ap;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Ketepatan potong
// ---------------------------------------------------------------------------------------------------------------
export function jobDir(wsRoot, pid, jid) {
  return path.join(wsRoot, 'PROJECTS', pid, '06_ENGINE', jid);
}
export const bacaJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
/** Semua job mesin satu proyek, urut nomor, dengan mode-nya. */
export function daftarJob(wsRoot, pid) {
  const dir = path.join(wsRoot, 'PROJECTS', pid, '06_ENGINE');
  return readdirSync(dir)
    .sort()
    .map((id) => ({ id, status: bacaJson(path.join(dir, id, 'status.json')) }));
}

/**
 * Bandingkan draf di timeline dengan ketukan sound (tempo dari job `pola` = sound yang sama).
 * Setiap awal klip video harus jatuh di ketukan (selisih <= 1 frame 30 fps). Ganti baju = awal klip "diam".
 */
export async function ukurDraf({ wsRoot, pid, polaJid, outfitJid }) {
  const ws = await core.openWorkspace(wsRoot);
  const proyek = await core.readProject(ws, pid);
  const pola = bacaJson(path.join(jobDir(wsRoot, pid, polaJid), 'out', 'pola.json'));
  const outfit = bacaJson(path.join(jobDir(wsRoot, pid, outfitJid), 'out', 'outfit.json'));
  const ket = pola.tempo.ketukan;
  const k0 = pola.ketukan_mulai;
  const detikKetukan = (k) => (k0 + k < ket.length ? ket[k0 + k] - ket[k0] : ket[ket.length - 1] - ket[k0] + (k - (ket.length - 1 - k0)) * pola.tempo.detik_per_ketukan);
  const video = proyek.timeline.tracks.find((t) => t.kind === 'video')?.clips ?? [];
  const overlay = proyek.timeline.tracks.find((t) => t.kind === 'overlay')?.clips ?? [];
  const musik = proyek.timeline.tracks.find((t) => t.kind === 'music')?.clips ?? [];
  const titik = [];
  // 1. awal tiap klip video = awal ketukan di potongan engine (dua sumber cocok)
  for (const p of outfit.potongan) {
    const klip = video.find((c) => Math.abs(c.start_ms - p.start_ms) <= FRAME_MS);
    const harap = detikKetukan(p.ketukan_awal) * 1000;
    titik.push({ jenis: p.jenis, adegan: p.adegan, ketukan: p.ketukan_awal, harap_ms: Math.round(harap), start_ms: klip?.start_ms ?? null, selisih_ms: klip ? Math.round((klip.start_ms - harap) * 10) / 10 : null });
  }
  // 2. titik ganti baju dari video contoh (ketukan_ganti) = awal klip "diam" adegan itu
  const gantiBaju = pola.adegan.map((a) => {
    const diam = outfit.potongan.find((p) => p.jenis === 'diam' && p.adegan === `a${a.no}`);
    const harap = detikKetukan(a.ketukan_ganti) * 1000;
    return { adegan: a.no, ketukan: a.ketukan_ganti, harap_ms: Math.round(harap), start_ms: diam?.start_ms ?? null, selisih_ms: diam ? Math.round((diam.start_ms - harap) * 10) / 10 : null };
  });
  // 3. logo pindah tepat di batas adegan
  const batasAdegan = [];
  for (const a of outfit.items) {
    const diamAkhir = outfit.potongan.filter((p) => p.adegan === a.adegan).at(-1);
    if (diamAkhir) batasAdegan.push(diamAkhir.start_ms + diamAkhir.duration_ms);
  }
  const mulaiLogo = overlay.map((c) => c.start_ms);
  const semua = [...titik.filter((t) => t.selisih_ms !== null).map((t) => Math.abs(t.selisih_ms)), ...gantiBaju.filter((t) => t.selisih_ms !== null).map((t) => Math.abs(t.selisih_ms))];
  return {
    frame_ms: Math.round(FRAME_MS * 100) / 100,
    klip_video: video.length,
    klip_logo: overlay.length,
    mulai_musik_ms: musik[0]?.in_ms ?? null,
    ketukan_pertama_ms: Math.round(ket[k0] * 1000),
    maks_selisih_ms: semua.length ? Math.max(...semua) : null,
    jumlah_titik: semua.length,
    titik,
    ganti_baju: gantiBaju,
    logo: { mulai: mulaiLogo, batas_adegan: batasAdegan, posisi: overlay.map((c) => (c.overlay?.pos === 'tl' && c.overlay.dx > 0 ? 'tengah' : c.overlay?.pos === 'tr' ? 'kanan' : 'kiri')) },
    akhir_ms: Math.max(...video.map((c) => c.end_ms ?? c.start_ms + (c.duration_ms ?? 0))),
    durasi_sound_ms: Math.round((pola.video.durasi) * 1000),
    peringatan: outfit.peringatan ?? [],
    penutup: outfit.penutup,
  };
}

/**
 * Pratinjau kasar resolusi kecil dari draf (bukan render akhir): core.renderProject dengan sisi pendek 270 dan preset tercepat.
 * Mengembalikan jalur berkas mp4.
 */
export async function renderPratinjau({ wsRoot, pid, ke }) {
  const ws = await core.openWorkspace(wsRoot);
  const res = await core.renderProject(ws, { project_id: pid, output_name: 'pratinjau-kasar.mp4', actor: 'user' }, { settings: { short_side: 270, preset: 'ultrafast' } });
  if (res.status !== 'completed') throw new Error(`pratinjau gagal: ${JSON.stringify(res).slice(0, 300)}`);
  const out = path.join(wsRoot, (await core.listOutputs(ws, pid))[0].rel);
  await fsp.rm(ke, { force: true });
  await fsp.copyFile(out, ke);
  await fsp.chmod(ke, 0o666).catch(() => undefined);
  return ke;
}

/** Selisih rata-rata antar-frame (0-255, tiga kanal warna) tiap frame pratinjau: lonjakan = potongan. */
export function selisihFrame(mp4) {
  const w = 90;
  const h = 160;
  const ukuran = w * h * 3;
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', mp4, '-vf', `fps=30,scale=${w}:${h}`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30, windowsHide: true });
  const n = Math.floor(buf.length / ukuran);
  const d = [0];
  for (let i = 1; i < n; i++) {
    let s = 0;
    const a = (i - 1) * ukuran;
    const b = i * ukuran;
    for (let j = 0; j < ukuran; j++) s += Math.abs(buf[b + j] - buf[a + j]);
    d.push(s / ukuran);
  }
  return d;
}

const median = (arr) => {
  const s = [...arr].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
/** Latar gerak di sekitar frame f (tanpa 2 frame di kiri-kanannya). */
const latar = (d, f) => median(d.filter((_, j) => j >= 1 && Math.abs(j - f) > 2 && Math.abs(j - f) <= 8));

/**
 * Setiap awal klip harus punya lonjakan perubahan di frame yang sama (+-1 frame) yang jelas di atas gerak latar;
 * dan lonjakan keras (potongan) tidak boleh ada di frame lain (potongan nyasar). Gerak footage yang cepat bukan potongan:
 * potongan = lonjakan >= 25 dan >= 3x gerak latar.
 */
export function cekPotonganDiPratinjau(d, awalMs) {
  const frameBatas = awalMs.filter((m) => m > 0).map((m) => Math.round(m / FRAME_MS));
  const batas = frameBatas.map((f) => {
    let puncak = 0;
    let di = f;
    for (let i = Math.max(1, f - 1); i <= Math.min(d.length - 1, f + 1); i++) if (d[i] > puncak) {
      puncak = d[i];
      di = i;
    }
    const bg = latar(d, f);
    return { frame: f, lonjakan_di: di, selisih_frame: di - f, d: Math.round(puncak * 10) / 10, latar: Math.round(bg * 10) / 10, jelas: puncak >= Math.max(5, 2.5 * bg) };
  });
  const keras = [];
  for (let i = 1; i < d.length; i++) if (d[i] >= 25 && d[i] >= 3 * latar(d, i)) keras.push(i);
  const nyasar = keras.filter((i) => !frameBatas.some((f) => Math.abs(f - i) <= 1));
  return { batas, keras, nyasar };
}
export { sleep };
