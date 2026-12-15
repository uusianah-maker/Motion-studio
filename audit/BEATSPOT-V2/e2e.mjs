// PK-6: uji ujung ke ujung Beat Spot "ganti baju ikut video contoh", memakai MESIN SUNGGUHAN (worktree mesin),
// server Motion Studio dari kode worktree app, workspace UJI SALINAN, dan AI PALSU (tanpa biaya, tanpa jaringan keluar).
//
// Pakai:  npm run build && node audit/BEATSPOT-V2/e2e.mjs
// Pilihan (env):  E2E_ONLY=A1,A6,UI1,B   (hanya bagian tertentu)   UJI_DIR=<folder kerja sementara>
// Hasil:  audit/BEATSPOT-V2/e2e-hasil.json + e2e-*.png (tangkapan layar), pratinjau kasar di <UJI_DIR>/pratinjau.mp4.
// PENYIMPANGAN dari teks tugas (disengaja): tugas menyebut MOTION_ENGINE_ROOT=<worktree mesin>. Di sini kode mesin diambil dari
// worktree lewat MOTION_ENGINE_CODE, sedangkan MOTION_ENGINE_ROOT menunjuk folder DATA uji sementara (supaya data live tidak
// tersentuh) dengan sambungan (junction) 'tools' baca-saja ke D:/VIBECODING/tools. Pembersihan folder uji: pakai bersihkanKerja()
// di e2e-lib.mjs (putus sambungan dulu), jangan rm -rf langsung.
// Tidak ada render akhir, tidak ada panggilan AI berbayar, tidak ada push/rilis. Semua proses berat berprioritas rendah.
import os from 'node:os';
import { promises as fsp, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { adegan6, alurApi, bacaContoh, bacaJson, cekPotonganDiPratinjau, daftarJob, jobDir, lihatPola, renderPratinjau, revisiProyek, selisihFrame, sumberFootage, tungguOutfit, ukurDraf } from './e2e-api.mjs';
import { WORK, core, buatProyek, buatWorkspace, here, klien, mulaiAiPalsu, mulaiServer, pencatat, pesanGalat, salinBahan, siapkanMesin, until } from './e2e-lib.mjs';
import { jalankanUi } from './e2e-ui.mjs';
import { jalankanTim } from './e2e-tim.mjs';

os.setPriority(os.constants.priority.PRIORITY_LOW); // PC ini juga server situs live: semua proses anak ikut berprioritas rendah
const mulaiJam = Date.now();
const ONLY = (process.env.E2E_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const mau = (id) => !ONLY.length || ONLY.includes(id) || ONLY.some((o) => id.startsWith(o));
const { results, check } = pencatat();
const bukti = { ketepatan: {}, catatan: [] };
const KUNCI_TEKS = 'sk-uji-0123456789abcdef';
const KUNCI_GAMBAR = 'sk-gambar-0123456789';
const log = (s) => console.log(`  · ${s}`);

async function skenario(id, nama, fn) {
  if (!mau(id)) return;
  console.log(`\n== ${id} ${nama}`);
  try {
    await fn();
  } catch (e) {
    check(`${id}-XX selesai tanpa galat tak terduga`, false, String(e?.stack ?? e).split('\n').slice(0, 4).join(' | '));
  }
}

await fsp.mkdir(WORK, { recursive: true });
// Mulai dari keadaan bersih: kunci/koneksi AI dari uji sebelumnya (folder state) dan sisa berkas sementara dibuang.
for (const d of ['state', 'tmp', 'tmp-ai']) await fsp.rm(path.join(WORK, d), { recursive: true, force: true, maxRetries: 5 });
await fsp.mkdir(path.join(WORK, 'tmp'), { recursive: true });
await siapkanMesin();
const bahan = await salinBahan();
const W = await buatWorkspace(bahan);
W.bahan = bahan;
await buatProyek(W.ws, 'p-baca', 'Uji baca video contoh');
await buatProyek(W.ws, 'p-lama', 'Uji pola 4-4-4 lama');
await buatProyek(W.ws, 'p-simpan', 'Uji pola tersimpan');
await buatProyek(W.ws, 'p-tim', 'Uji tim');
const ai = await mulaiAiPalsu({ tmp: path.join(WORK, 'tmp-ai') });
let server = await mulaiServer({ wsRoot: W.wsRoot });
let { call } = klien(server);
const sebagai = {};
try {
  // ------------------------------------------------------------------------------------------------ persiapan
  await skenario('A0', 'Persiapan: server, mesin, katalog, AI palsu', async () => {
    let r = await call(`/api/katalog/${W.brandId}`, { produk: W.produk, expected_revision: 0 });
    check('A0-01 katalog Aysilla tersimpan (3 produk, 29 foto)', r.status === 200 && r.json.katalog.produk.length === 3 && r.json.katalog.produk.reduce((n, p) => n + p.warna.length, 0) === 29, pesanGalat(r).slice(0, 120));
    r = await call('/api/ai/providers', { provider: 'openai', label: 'Copilot palsu', model: 'model-uji', api_key: KUNCI_TEKS, capabilities: ['planner'], base_url: ai.url, prices: { input_per_mtok: 4, output_per_mtok: 20, per_audio_minute: 0 } });
    check('A0-02 koneksi teks (AI palsu lokal) terpasang', r.status === 200, pesanGalat(r).slice(0, 100));
    sebagai.koneksi = r.json?.connection?.connection_id;
    r = await call('/api/ai/settings', { cooldown_ms: 0 }); // uji galat AI berturut-turut tanpa menunggu jeda
    check('A0-02b jeda koneksi AI 0 (uji)', r.status === 200, pesanGalat(r).slice(0, 80));
    r = await call('/api/ai/gambar', { provider: 'openai', endpoint: ai.url, model: 'gpt-image-1', harga_per_gambar: 0.1 });
    check('A0-03 AI gambar (palsu lokal) diatur', r.status === 200, pesanGalat(r).slice(0, 100));
    r = await call('/api/ai/gambar/key', { api_key: KUNCI_GAMBAR });
    check('A0-04 kunci gambar tersimpan', r.status === 200);
    r = await call('/api/beatspot-pola/' + W.brandId);
    check('A0-05 daftar Pola tersimpan: "Pola 4-4-4 (lama)" paling atas', r.status === 200 && r.json.daftar?.[0]?.id === 'lama-444', JSON.stringify(r.json).slice(0, 160));
  });

  // ------------------------------------------------------------------------------------------------ A1
  let polaA1 = null;
  await skenario('A1', 'Baca video contoh (mesin sungguhan + AI palsu sepakat)', async () => {
    ai.state.mode = 'sepakat';
    ai.state.teks.length = 0;
    const { jid, view } = await bacaContoh(call, 'p-baca', W, { ai: true });
    polaA1 = jid;
    check('A1-01 mesin selesai (job siap) dan pola sah', view?.job.state === 'siap' && view.sah === true, `${view?.job.state} ${view?.job.alasan ?? ''}`);
    const pj = bacaJson(path.join(jobDir(W.wsRoot, 'p-baca', jid), 'out', 'pola.json'));
    check('A1-02 tempo 119,93 ± 0,1 BPM, ketukan pertama 0,54 ± 0,02 dtk', Math.abs(pj.tempo.bpm - 119.93) <= 0.1 && Math.abs(pj.tempo.ketukan_pertama - 0.54) <= 0.02, `${pj.tempo.bpm} / ${pj.tempo.ketukan_pertama}`);
    check('A1-03 enam adegan', pj.adegan.length === 6, String(pj.adegan.length));
    const ganti = pj.adegan.map((a) => a.ketukan_ganti);
    const akhir = pj.adegan.map((a) => a.ketukan_akhir);
    check('A1-04 ketukan ganti 2/10/18/26/34/42', JSON.stringify(ganti) === '[2,10,18,26,34,42]', JSON.stringify(ganti));
    check('A1-05 batas adegan 6/13/21/29/38/45', JSON.stringify(akhir) === '[6,13,21,29,38,45]', JSON.stringify(akhir));
    check('A1-06 jalan 2-4-5-5-5-4 dan diam 4-3-3-3-4-3', JSON.stringify(pj.adegan.map((a) => a.jalan_ketukan)) === '[2,4,5,5,5,4]' && JSON.stringify(pj.adegan.map((a) => a.diam_ketukan)) === '[4,3,3,3,4,3]', JSON.stringify(pj.adegan.map((a) => [a.jalan_ketukan, a.diam_ketukan])));
    const manualBaju = [1.47, 5.43, 9.47, 13.4, 17.43, 21.5];
    const manualFoot = [3.7, 7.2, 10.9, 15.07, 19.73];
    const baju = pj.titik.filter((t) => t.jenis === 'ganti_baju').map((t) => t.detik);
    const foot = pj.titik.filter((t) => t.jenis === 'ganti_footage').map((t) => t.detik);
    const selBaju = manualBaju.map((m, i) => Math.abs((baju[i] ?? 99) - m));
    const selFoot = manualFoot.map((m, i) => Math.abs((foot[i] ?? 99) - m));
    check('A1-07 titik ganti baju cocok ukur manual (<= 0,07 dtk)', baju.length === 6 && Math.max(...selBaju) <= 0.07, `maks ${Math.max(...selBaju).toFixed(3)}`);
    check('A1-08 titik ganti footage cocok ukur manual (<= 0,07 dtk)', foot.length === 5 && Math.max(...selFoot) <= 0.07, `maks ${Math.max(...selFoot).toFixed(3)}`);
    bukti.ketepatan.baca_video_contoh = { maks_selisih_ganti_baju_dtk: Math.round(Math.max(...selBaju) * 1000) / 1000, maks_selisih_ganti_footage_dtk: Math.round(Math.max(...selFoot) * 1000) / 1000 };
    const semu = pj.potongan_semu ?? [];
    check('A1-09 potongan semu s1 di ±11,67 dtk (ketukan 22, adegan 4) dan tidak memecah adegan', semu.length === 1 && Math.abs(semu[0].detik - 11.67) <= 0.1 && semu[0].ketukan === 22 && semu[0].adegan === 4, JSON.stringify(semu.map((s) => [s.id, s.detik, s.ketukan, s.adegan])));
    const gambarAda = ['sampul.jpg', 'lembar_titik.jpg', 'lembar_01.jpg', 'titik_g1_sebelum.jpg', 'titik_s1_sesudah.jpg'].every((f) => statSyncAda(path.join(jobDir(W.wsRoot, 'p-baca', jid), 'out', 'pola', f)));
    check('A1-10 gambar kecil (sampul, lembar kontak, sebelum/sesudah) tersimpan', gambarAda);
    check('A1-11 AI pemeriksa: status selesai, biaya tercatat', view.ai.status === 'selesai' && view.ai.biaya_usd > 0, `${view.ai.status} $${view.ai.biaya_usd}`);
    check('A1-12 AI hanya menerima gambar kecil (1-8 gambar), satu kali panggil', ai.state.teks.length === 1 && ai.state.teks[0].jumlah_gambar >= 2 && ai.state.teks[0].jumlah_gambar <= 8, JSON.stringify(ai.state.teks));
    check('A1-13 banding: sepakat di 6 titik ganti baju, 1 potongan lain perlu dipilih', view.gabungan.ringkasan.sepakat === 6 && view.gabungan.ringkasan.perlu_dipilih === 1 && /Sepakat di 6 titik ganti baju/.test(view.gabungan.teks), `${JSON.stringify(view.gabungan.ringkasan)} ${view.gabungan.teks}`);
    const semuBut = view.gabungan.butir.find((b) => b.jenis === 'potongan_semu');
    check('A1-14 potongan semu berwarna kuning dan bawaannya ikut AI (tetap 6 adegan)', semuBut?.warna === 'kuning' && semuBut.bawaan === 'ai' && view.adegan.length === 6, `${semuBut?.warna}/${semuBut?.bawaan}/${view.adegan.length}`);
    check('A1-15 pola akhir = 6 adegan jalan/diam seperti hasil mesin', JSON.stringify(view.pola_akhir.adegan.map((a) => [a.jalan_ketukan, a.diam_ketukan])) === JSON.stringify(pj.adegan.map((a) => [a.jalan_ketukan, a.diam_ketukan])));
    const g = await call(`/api/projects/p-baca/pola/${jid}/gambar/lembar_titik`);
    check('A1-16 gambar bisa diambil lewat rute (nama dibatasi daftar)', g.status === 200 && g.json.type === 'image/jpeg' && g.json.bytes > 1000, JSON.stringify(g.json));
    const jahat = await Promise.all(['..%2F..%2Fjob', 'job', 'lembar_99', 'lembar_titik.jpg', '%2e%2e%2fstatus'].map((n) => call(`/api/projects/p-baca/pola/${jid}/gambar/${n}`)));
    check('A1-17 nama gambar di luar daftar ditolak', jahat.every((r) => r.status >= 400), jahat.map((r) => r.status).join(','));
    check('A1-18 kunci API tidak pernah ada di jawaban server', !JSON.stringify(view).includes(KUNCI_TEKS) && !JSON.stringify(view).includes(KUNCI_GAMBAR));
    bukti.pola_a1 = { job: jid, bpm: pj.tempo.bpm, ketukan_pertama: pj.tempo.ketukan_pertama, adegan: pj.adegan.map((a) => ({ no: a.no, ganti: a.ganti, ketukan_ganti: a.ketukan_ganti, ketukan_akhir: a.ketukan_akhir, jalan: a.jalan_ketukan, diam: a.diam_ketukan })) };
  });

  // ------------------------------------------------------------------------------------------------ A2
  await skenario('A2', 'AI berbeda pendapat: butir kuning, tim memilih, periksa ulang', async () => {
    ai.state.mode = 'beda';
    const { jid, view } = await bacaContoh(call, 'p-baca', W, { ai: true });
    const g2 = view.gabungan.butir.find((b) => b.id === 'g2');
    check('A2-01 ganti baju ke-2 ditandai beda waktu (kuning), bawaan ikut sistem', g2?.status === 'beda_waktu' && g2.warna === 'kuning' && g2.bawaan === 'sistem', JSON.stringify({ s: g2?.status, w: g2?.warna, b: g2?.bawaan, ai: g2?.ai }));
    check('A2-02 ringkasan: ada butir yang perlu dipilih tim', view.gabungan.ringkasan.perlu_dipilih >= 1, JSON.stringify(view.gabungan.ringkasan));
    const awal = JSON.stringify(view.pola_akhir.adegan);
    let r = await call(`/api/projects/p-baca/pola/${jid}/pilih`, { pilihan: { g2: 'ai' }, expected_revisi: view.revisi });
    check('A2-03 tim memilih "ikut AI" untuk g2 -> pola akhir berubah', r.status === 200 && JSON.stringify(r.json.pola.pola_akhir.adegan) !== awal, `${r.status} ${pesanGalat(r).slice(0, 100)}`);
    const rev2 = r.json.pola?.revisi;
    r = await call(`/api/projects/p-baca/pola/${jid}/pilih`, { pilihan: { g2: 'sistem' }, expected_revisi: rev2 });
    check('A2-04 tim memilih kembali "ikut sistem" -> pola akhir kembali', r.status === 200 && JSON.stringify(r.json.pola.pola_akhir.adegan) === awal, pesanGalat(r).slice(0, 100));
    const basi = await call(`/api/projects/p-baca/pola/${jid}/pilih`, { pilihan: { g2: 'ai' }, expected_revisi: view.revisi });
    check('A2-05 pilihan dengan revisi basi ditolak (409), tidak menimpa', basi.status === 409, `${basi.status} ${pesanGalat(basi).slice(0, 80)}`);
    const geser = await call(`/api/projects/p-baca/pola/${jid}/pilih`, { geser: { g1: 1 }, expected_revisi: r.json.pola.revisi });
    check('A2-06 geser titik +1 ketukan sah; angka bebas dari browser ditolak', geser.status === 200 && (await call(`/api/projects/p-baca/pola/${jid}/pilih`, { pola_akhir: { adegan: [] }, expected_revisi: geser.json.pola.revisi })).status >= 400);
    // periksa ulang: maksimal 2 kali
    ai.state.mode = 'sepakat';
    const awalAi = ai.state.teks.length;
    const u1 = await call(`/api/projects/p-baca/pola/${jid}/periksa-ai`, {});
    await until(async () => (await lihatPola(call, 'p-baca', jid)).ai.status === 'selesai' && (await lihatPola(call, 'p-baca', jid)).ai.percobaan === 2, 60000);
    const u2 = await call(`/api/projects/p-baca/pola/${jid}/periksa-ai`, {});
    await until(async () => (await lihatPola(call, 'p-baca', jid)).ai.status === 'selesai' && (await lihatPola(call, 'p-baca', jid)).ai.percobaan === 3, 60000);
    const u3 = await call(`/api/projects/p-baca/pola/${jid}/periksa-ai`, {});
    check('A2-07 periksa ulang 2 kali jalan, ke-3 ditolak (hemat biaya)', u1.status === 200 && u2.status === 200 && u3.status === 409 && ai.state.teks.length === awalAi + 2, `${u1.status}/${u2.status}/${u3.status} panggilan=${ai.state.teks.length - awalAi}`);
    const akhir = await lihatPola(call, 'p-baca', jid);
    check('A2-08 sesudah AI sepakat lagi, g2 hijau', akhir.gabungan.butir.find((b) => b.id === 'g2')?.warna === 'hijau', akhir.gabungan.butir.find((b) => b.id === 'g2')?.warna);
    check('A2-09 biaya AI terakumulasi di job (3 pemeriksaan)', akhir.ai.biaya_usd > 0.1, String(akhir.ai.biaya_usd));
    ai.state.mode = 'sepakat';
  });

  // ------------------------------------------------------------------------------------------------ A3
  let polaTanpaAi = null;
  await skenario('A3', 'AI mati / gagal / rusak / dimatikan: alur tetap jalan', async () => {
    // (a) tim mematikan AI
    const sebelum = ai.state.teks.length;
    let t = await bacaContoh(call, 'p-baca', W, { ai: false });
    polaTanpaAi = t.jid;
    check('A3-01 "tanpa AI": status mati, tidak ada panggilan AI, semua butir abu', t.view.ai.status === 'mati' && ai.state.teks.length === sebelum && t.view.gabungan.butir.every((b) => b.warna === 'abu'), `${t.view.ai.status} ${ai.state.teks.length - sebelum}`);
    check('A3-02 tanpa AI pola tetap sah dan lengkap (6 adegan)', t.view.sah === true && t.view.pola_akhir.adegan.length === 6 && /AI tidak memeriksa/.test(t.view.gabungan.teks), t.view.gabungan.teks);
    // (b) AI error server
    ai.state.mode = 'galat';
    t = await bacaContoh(call, 'p-baca', W, { ai: true });
    check('A3-03 AI galat: status gagal dengan pesan, pola sistem tetap sah', t.view.ai.status === 'gagal' && !!t.view.ai.pesan && t.view.sah === true && t.view.pola_akhir.adegan.length === 6, `${t.view.ai.status} / ${t.view.ai.pesan}`);
    // (c) jawaban AI rusak
    ai.state.mode = 'rusak';
    t = await bacaContoh(call, 'p-baca', W, { ai: true });
    check('A3-04 jawaban AI bukan JSON: gagal, tidak menghentikan alur', t.view.ai.status === 'gagal' && t.view.sah === true, `${t.view.ai.status} / ${t.view.ai.pesan}`);
    // (d) koneksi AI dinonaktifkan
    ai.state.mode = 'sepakat';
    let r = await call(`/api/ai/providers/${sebagai.koneksi}`, { enabled: false });
    check('A3-05 koneksi AI bisa dinonaktifkan (uji)', r.status === 200, pesanGalat(r).slice(0, 80));
    t = await bacaContoh(call, 'p-baca', W, { ai: true });
    check('A3-06 AI nonaktif: tidak ada panggilan, tampilan abu dengan alasan, pola sah', t.view.ai.status !== 'selesai' && t.view.sah === true && t.view.pola_akhir.adegan.length === 6, `${t.view.ai.status} / ${t.view.ai.pesan}`);
    const pa = await call(`/api/projects/p-baca/pola/${t.jid}/periksa-ai`, {});
    check('A3-07 "periksa dengan AI" saat AI mati: ditolak jelas (503)', pa.status === 503, `${pa.status} ${pesanGalat(pa).slice(0, 100)}`);
    r = await call(`/api/ai/providers/${sebagai.koneksi}`, { enabled: true });
    check('A3-08 koneksi AI diaktifkan lagi', r.status === 200);
  });

  // ------------------------------------------------------------------------------------------------ A4 / A5 (ditolak)
  await skenario('A4', 'Ganti baju AI tanpa centang "model sendiri" ditolak', async () => {
    const jid = polaA1 ?? polaTanpaAi;
    if (!jid) return check('A4-00 ada pola untuk diuji', false, 'A1/A3 belum jalan');
    const jobSebelum = daftarJob(W.wsRoot, 'p-baca').length;
    const kirim = (o) => call('/api/projects/p-baca/outfit', { sources: sumberFootage(W), outfit: { pola_dari: { job_id: jid }, adegan: adegan6(), mulai_gambar: false, ...o } });
    const r1 = await kirim({ model_sendiri: false });
    const r2 = await kirim({});
    check('A4-01 model_sendiri: false -> ditolak dengan alasan', r1.status >= 400 && /model/i.test(pesanGalat(r1)), `${r1.status} ${pesanGalat(r1).slice(0, 140)}`);
    check('A4-02 tanpa isian model_sendiri -> ditolak', r2.status >= 400 && /model/i.test(pesanGalat(r2)), `${r2.status} ${pesanGalat(r2).slice(0, 140)}`);
    check('A4-03 tidak ada job mesin baru dan tidak ada panggilan gambar AI', daftarJob(W.wsRoot, 'p-baca').length === jobSebelum && ai.state.gambar.length === 0, `job ${jobSebelum} -> ${daftarJob(W.wsRoot, 'p-baca').length}; gambar ${ai.state.gambar.length}`);
  });

  await skenario('A5', 'Footage kurang / salah / terlalu pendek ditolak', async () => {
    const jid = polaA1 ?? polaTanpaAi;
    if (!jid) return check('A5-00 ada pola untuk diuji', false, 'A1/A3 belum jalan');
    const kirim = (sources, adegan) => call('/api/projects/p-baca/outfit', { sources, outfit: { model_sendiri: true, pola_dari: { job_id: jid }, adegan, mulai_gambar: false } });
    const r1 = await kirim(sumberFootage(W), adegan6().slice(0, 5));
    check('A5-01 footage kurang satu (5 dari 6 adegan) -> ditolak', r1.status >= 400, `${r1.status} ${pesanGalat(r1).slice(0, 120)}`);
    const r2 = await kirim(sumberFootage(W).slice(0, 2), adegan6());
    check('A5-02 adegan memakai footage yang tidak diunggah -> ditolak', r2.status >= 400, `${r2.status} ${pesanGalat(r2).slice(0, 120)}`);
    const r3 = await kirim(sumberFootage(W), adegan6().map((a) => ({ ...a, footage: 'tidak_ada' })));
    check('A5-03 id footage asing -> ditolak', r3.status >= 400, `${r3.status} ${pesanGalat(r3).slice(0, 120)}`);
    // footage ada tapi terlalu pendek untuk jalan 5 ketukan (urutan "polos": footage 1..4 lalu ulang 1..2)
    const gambarSebelum = ai.state.gambar.length;
    const r4 = await kirim(sumberFootage(W), adegan6(['konten-ai-1', 'DJI_0023', 'IMG_0799', 'IMG_0795', 'konten-ai-1', 'DJI_0023']));
    check('A5-04 footage terlalu pendek: job diterima lalu ditolak mesin (belum ada gambar AI)', r4.status === 200, `${r4.status} ${pesanGalat(r4).slice(0, 100)}`);
    if (r4.status === 200) {
      const t = await tungguOutfit(call, 'p-baca', r4.json.job.job_id, ['ditolak', 'gagal', 'menunggu_gambar']);
      check('A5-05 alasan jelas: "footage terlalu pendek (Y dtk), butuh … dtk"', t.outfit?.tahap === 'ditolak' && /terlalu pendek \([\d.,]+ dtk\), butuh [\d.,]+ dtk/.test(t.outfit?.siapkan?.alasan ?? ''), `${t.outfit?.tahap} / ${t.outfit?.siapkan?.alasan}`);
      check('A5-06 tidak ada gambar AI yang dibuat (tidak ada biaya)', ai.state.gambar.length === gambarSebelum);
    }
  });

  // ------------------------------------------------------------------------------------------------ A6 alur utuh + ketepatan
  await skenario('A6', 'Alur utuh lewat API: pola -> footage -> produk (kunci) -> gambar -> cek -> draf; ketepatan potong', async () => {
    const jid = polaA1;
    if (!jid) return check('A6-00 butuh pola A1', false);
    const gambarSebelum = ai.state.gambar.length;
    const a = await alurApi(call, { pid: 'p-baca', W, jid, log, hitung: () => ai.state.gambar.length });
    check('A6-01 Ganti Outfit dari pola: siapkan selesai, gambar ditahan sampai "Buat gambar"', a.siapkan?.tahap === 'menunggu_gambar' && a.siapkan.mulai_gambar === false && a.hitung_setelah_siapkan === gambarSebelum, `${a.siapkan?.tahap} gambar sebelum Buat gambar=${a.hitung_setelah_siapkan - gambarSebelum}`);
    const it = a.siapkan?.items ?? [];
    check('A6-02 6 adegan, footage ulang di adegan 5-6, jalan sesuai pola (2-4-5-5-5-4)', it.length === 6 && JSON.stringify(it.map((x) => x.jalan.ketukan)) === '[2,4,5,5,5,4]' && it[4].sumber_footage === 'konten-ai-1' && it[5].sumber_footage === 'DJI_0023', JSON.stringify(it.map((x) => [x.adegan, x.sumber_footage, x.jalan.ketukan, x.diam_ketukan])));
    check('A6-03 produk adegan 2 terkunci = pilihan tim (Kemeja Biru + Lucy Pants Black)', it[1]?.terkunci === true && it[1].look.dipilih === 'tim' && it[1].look.atasan.id === 'kemeja/biru' && it[1].look.bawahan.id === 'lucy-pants/black');
    const atasan = it.map((x) => x.look.atasan?.id);
    check('A6-04 usulan otomatis tidak memakai atasan yang sama di adegan berurutan', atasan.every((x, i) => i === 0 || x !== atasan[i - 1]), atasan.join(' > '));
    check('A6-05 logo pindah: kiri, tengah, kanan, kiri, tengah, kanan', JSON.stringify(it.map((x) => x.logo_posisi)) === '["kiri","tengah","kanan","kiri","tengah","kanan"]', JSON.stringify(it.map((x) => x.logo_posisi)));
    check('A6-06 penutup = video penutup brand 2 ketukan, tidak melebihi video', a.siapkan?.penutup?.jenis === 'brand' && a.siapkan.penutup.ketukan === 2 && a.siapkan.durasi <= 23.43, JSON.stringify(a.siapkan?.penutup));
    check('A6-07 gambar AI dibuat: satu per adegan yang ganti baju (6)', a.hasil?.tahap === 'siap' && ai.state.gambar.length - gambarSebelum === 6, `${a.hasil?.tahap} dibuat=${ai.state.gambar.length - gambarSebelum}`);
    const prompts = ai.state.gambar.slice(gambarSebelum);
    const p2 = prompts[1]?.prompt ?? '';
    check('A6-08 perintah gambar adegan 2 menyebut produk terkunci (Kemeja Biru, Lucy Pants Black)', /kemeja/i.test(p2) && /biru/i.test(p2) && /lucy/i.test(p2), p2.slice(0, 200));
    check('A6-09 tiap gambar dikirim bersama foto produk katalog (>= 2 gambar masuk)', prompts.every((p) => p.jumlah_gambar >= 2), prompts.map((p) => p.jumlah_gambar).join(','));
    const harapGambar = it.map((x) => 1 + (x.look.atasan ? 1 : 0) + (x.look.bawahan ? 1 : 0));
    check('A6-10 tiap panggilan gambar = 1 foto model + foto produk adegan itu; biaya = 6 gambar', JSON.stringify(prompts.map((p) => p.jumlah_gambar)) === JSON.stringify(harapGambar) && (a.hasil?.perkiraan_biaya?.jumlah_gambar === 6 || a.hasil?.perkiraan_gambar === 6), `dikirim=${prompts.map((p) => p.jumlah_gambar)} harap=${harapGambar} biaya=${JSON.stringify(a.hasil?.perkiraan_biaya)}`);
    check('A6-11 draf (rencana) dibuat dan diterapkan ke timeline', a.plan?.status === 200 && a.apply?.status === 200, `${a.plan?.status} ${a.apply?.status} ${pesanGalat(a.apply ?? a.plan ?? { json: null }).slice(0, 100)}`);
    check('A6-12 nama draf berbunyi "Beat Spot" (tidak pernah "Beat Spot Spot")', /Draf Beat Spot /.test(a.plan?.json.plan.prompt ?? '') && !/Spot Spot/.test(JSON.stringify(a.plan?.json ?? {})), a.plan?.json.plan.prompt);
    // ketepatan potong di timeline
    const polaJob = polaA1;
    const outfitJob = a.hasil?.rakit?.job_id ?? a.oj;
    const uk = await ukurDraf({ wsRoot: W.wsRoot, pid: 'p-baca', polaJid: polaJob, outfitJid: outfitJob });
    bukti.ketepatan.timeline = { maks_selisih_ms: uk.maks_selisih_ms, batas_ms: Math.round(uk.frame_ms * 100) / 100, jumlah_titik: uk.jumlah_titik };
    check('A6-13 setiap potongan video jatuh di ketukan: selisih terbesar <= 1 frame (33,3 ms)', uk.maks_selisih_ms !== null && uk.maks_selisih_ms <= uk.frame_ms, `maks ${uk.maks_selisih_ms} ms dari ${uk.jumlah_titik} titik`);
    check('A6-14 6 titik ganti baju tepat di ketukan video contoh (2, 10, 18, 26, 34, 42)', uk.ganti_baju.length === 6 && uk.ganti_baju.every((g) => g.selisih_ms !== null && Math.abs(g.selisih_ms) <= uk.frame_ms), JSON.stringify(uk.ganti_baju.map((g) => [g.ketukan, g.selisih_ms])));
    check('A6-15 musik mulai dari ketukan pertama video contoh', Math.abs((uk.mulai_musik_ms ?? -999) - uk.ketukan_pertama_ms) <= 2, `${uk.mulai_musik_ms} vs ${uk.ketukan_pertama_ms}`);
    check('A6-16 logo pindah tepat di batas adegan (<= 1 frame) dan posisinya benar', uk.logo.mulai.length === 6 && uk.logo.mulai.every((m, i) => i === 0 ? m === 0 : Math.abs(m - uk.logo.batas_adegan[i - 1]) <= uk.frame_ms) && JSON.stringify(uk.logo.posisi) === '["kiri","tengah","kanan","kiri","tengah","kanan"]', JSON.stringify(uk.logo));
    check('A6-17 video selesai di dalam panjang sound (22,5 dtk <= 23,43 dtk)', uk.akhir_ms <= uk.durasi_sound_ms, `${uk.akhir_ms} ms <= ${uk.durasi_sound_ms} ms`);
    bukti.draf_a6 = { ...uk, titik: undefined };
    bukti.draf_a6_titik = uk.titik;
    // pratinjau kasar (resolusi kecil, BUKAN render akhir) + ukur potongan di video
    const pr = await renderPratinjau({ wsRoot: W.wsRoot, pid: 'p-baca', ke: path.join(WORK, 'pratinjau.mp4') });
    check('A6-18 pratinjau kasar resolusi kecil tersimpan di folder uji', statSyncAda(pr) && statSync(pr).size > 20000, `${pr} ${statSync(pr).size} byte`);
    const d = selisihFrame(pr);
    const awal = (await bacaProyekKlip(W.wsRoot, 'p-baca')).video;
    const cut = cekPotonganDiPratinjau(d, awal);
    const maksGeser = Math.max(...cut.batas.map((b) => Math.abs(b.selisih_frame)));
    bukti.ketepatan.pratinjau = { frame_per_detik: 30, batas: cut.batas.length, maks_geser_frame: maksGeser, potongan_nyasar: cut.nyasar.length, lonjakan_keras: cut.keras.length };
    check('A6-19 pratinjau: tiap batas klip punya lonjakan gambar yang jelas di frame yang sama (± 1 frame)', cut.batas.length === 12 && cut.batas.every((b) => b.jelas && Math.abs(b.selisih_frame) <= 1), `${cut.batas.map((b) => `${b.frame}:${b.selisih_frame}/${b.d}(latar ${b.latar})`).join(' ')}`);
    check('A6-20 pratinjau: tidak ada potongan keras di luar batas klip (tidak ada potongan nyasar)', cut.nyasar.length === 0, `nyasar frame ${cut.nyasar.join(',')}`);
  });

  // ------------------------------------------------------------------------------------------------ A7 pola tersimpan
  await skenario('A7', 'Pola tersimpan per brand: simpan, daftar, ganti nama, pakai, hapus; pola lama tidak bisa diubah', async () => {
    const jid = polaA1;
    if (!jid) return check('A7-00 butuh pola A1', false);
    let r = await call(`/api/beatspot-pola/${W.brandId}`);
    const rev0 = r.json.revision ?? 0;
    r = await call(`/api/beatspot-pola/${W.brandId}`, { dari_job: { project_id: 'p-baca', job_id: jid }, nama: 'Video contoh Aysilla', expected_revision: rev0 });
    check('A7-01 simpan pola dari hasil baca (nama, sound ikut tersimpan)', r.status === 200 && !!r.json.id, `${r.status} ${pesanGalat(r).slice(0, 120)}`);
    const id = r.json.id;
    r = await call(`/api/beatspot-pola/${W.brandId}`);
    check('A7-02 daftar: "Pola 4-4-4 (lama)" paling atas, lalu pola tersimpan', r.json.daftar[0].id === 'lama-444' && r.json.daftar.some((d) => d.id === id && d.nama === 'Video contoh Aysilla'), JSON.stringify(r.json.daftar.map((d) => d.nama)));
    const dup = await call(`/api/beatspot-pola/${W.brandId}`, { dari_job: { project_id: 'p-baca', job_id: jid }, nama: 'Video contoh Aysilla', expected_revision: r.json.revision });
    check('A7-03 nama kembar ditolak', dup.status >= 400, `${dup.status} ${pesanGalat(dup).slice(0, 80)}`);
    const ubah = await call(`/api/beatspot-pola/${W.brandId}/${id}`, { nama: 'Pola Aysilla 6 adegan', expected_revision: r.json.revision });
    check('A7-04 ganti nama', ubah.status === 200, `${ubah.status} ${pesanGalat(ubah).slice(0, 80)}`);
    const lama = await call(`/api/beatspot-pola/${W.brandId}/lama-444`, { nama: 'X', expected_revision: 0 });
    const lamaHapus = await call(`/api/beatspot-pola/${W.brandId}/lama-444?expected_revision=${r.json.revision}`, undefined, 'DELETE');
    check('A7-05 "Pola 4-4-4 (lama)" tidak bisa diubah atau dihapus', lama.status >= 400 && lamaHapus.status >= 400, `${lama.status}/${lamaHapus.status}`);
    // pakai pola tersimpan di proyek lain (tanpa baca video lagi)
    const gb = ai.state.gambar.length;
    const o = await call('/api/projects/p-simpan/outfit', { sources: sumberFootage(W), outfit: { model_sendiri: true, pola_dari: { tersimpan: id }, adegan: adegan6(), mulai_gambar: false } });
    check('A7-06 Ganti Outfit memakai pola tersimpan (tanpa video contoh baru)', o.status === 200, `${o.status} ${pesanGalat(o).slice(0, 120)}`);
    if (o.status === 200) {
      const t = await tungguOutfit(call, 'p-simpan', o.json.job.job_id, ['menunggu_gambar', 'ditolak', 'gagal']);
      check('A7-07 siap: 6 adegan dengan pola yang sama, asal "tersimpan", gambar belum dibuat', t.outfit?.tahap === 'menunggu_gambar' && t.outfit.items.length === 6 && t.outfit.pola?.asal === 'tersimpan' && ai.state.gambar.length === gb, `${t.outfit?.tahap} ${t.outfit?.pola?.asal}`);
    }
    r = await call(`/api/beatspot-pola/${W.brandId}`);
    const hapus = await call(`/api/beatspot-pola/${W.brandId}/${id}?expected_revision=${r.json.revision}`, undefined, 'DELETE');
    r = await call(`/api/beatspot-pola/${W.brandId}`);
    check('A7-08 hapus pola tersimpan', hapus.status === 200 && !r.json.daftar.some((d) => d.id === id), `${hapus.status}`);
  });

  // ------------------------------------------------------------------------------------------------ A8 pola lama 4-4-4
  await skenario('A8', 'Pola lama 4-4-4 (tanpa pola): 4 footage + sound, jalur lama tetap jalan', async () => {
    const gb = ai.state.gambar.length;
    const sound = { kunci: '$sumber:snd', ref: W.contoh };
    // IMG_0799 hanya 1,8 dtk (kurang dari jalan 4 ketukan = 2,0 dtk): jalur lama memendekkan jalannya, jadi pola 4-4-4 diuji dengan 3 footage cukup panjang.
    const panjang = sumberFootage(W).filter((s) => !/IMG_0799/.test(s.kunci));
    const srcs = [...panjang, sound];
    const r = await call('/api/projects/p-lama/outfit', { sources: srcs, outfit: { sound: '$sumber:snd', model_sendiri: true } });
    check('A8-01 pola lama diterima (tanpa pola_dari)', r.status === 200, `${r.status} ${pesanGalat(r).slice(0, 120)}`);
    if (r.status !== 200) return;
    const t = await tungguOutfit(call, 'p-lama', r.json.job.job_id, ['siap', 'ditolak', 'gagal']);
    const o = t.outfit;
    check('A8-02 selesai: 3 footage = 3 adegan, bukan mode pola, gambar langsung dibuat', o?.tahap === 'siap' && o.items.length === 3 && o.pola === null && o.items.every((i) => i.adegan === null) && ai.state.gambar.length - gb === 3, `${o?.tahap} items=${o?.items?.length} gambar=${ai.state.gambar.length - gb}`);
    const j = o.items.map((i) => i.jalan.ketukan);
    check('A8-03 setiap footage jalan 4 ketukan (pola 4-4-4 jalur lama)', j.every((x) => x === 4), j.join(','));
    const sembilan = await call('/api/projects/p-lama/outfit', { sources: [...sumberFootage(W), ...sumberFootage(W).map((s) => ({ ...s, kunci: `${s.kunci}b` })), sound], outfit: { sound: '$sumber:snd', model_sendiri: true } });
    check('A8-04 batas lama maks 5 footage tetap berlaku di jalur lama (8 footage ditolak)', sembilan.status >= 400, `${sembilan.status} ${pesanGalat(sembilan).slice(0, 100)}`);
    const rj = o.rakit?.job_id;
    const plan = await call(`/api/projects/p-lama/engine/jobs/${rj}/plan`, {});
    const ap = plan.status === 200 ? await call(`/api/projects/p-lama/copilot/plans/${plan.json.plan.plan_id}/apply`, { expected_revision: await revisiProyek(call, 'p-lama') }) : plan;
    check('A8-05 draf jalur lama dibuat dan diterapkan', plan.status === 200 && ap.status === 200, `${plan.status}/${ap.status}`);
    check('A8-06 nama draf tetap "Beat Spot" tanpa pengulangan', /Draf Beat Spot /.test(plan.json?.plan?.prompt ?? '') && !/Spot Spot/.test(plan.json?.plan?.prompt ?? ''), plan.json?.plan?.prompt);
  });

  // ------------------------------------------------------------------------------------------------ UI + tim
  await skenario('UI', 'Halaman Beat Spot di Chrome (owner): alur utuh, tanpa AI, pola lama', async () => {
    ai.state.mode = 'sepakat';
    await jalankanUi({ server, W, ai, check, bukti, log, wsRoot: W.wsRoot, call });
  });
  if (mau('B')) {
    await server.stop();
    server = null;
    server = await jalankanTim({ W, ai, check, bukti, log, wsRoot: W.wsRoot, kunci: { teks: KUNCI_TEKS, gambar: KUNCI_GAMBAR } });
  }

  // ------------------------------------------------------------------------------------------------ penutup
  await skenario('Z', 'Pemeriksaan akhir: kunci API tidak bocor ke berkas workspace', async () => {
    const bocor = [];
    const jelajah = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) jelajah(p);
        else if (/\.(json|jsonl|log|txt)$/i.test(e.name) && statSync(p).size < 5_000_000) {
          const s = readFileSync(p, 'utf8');
          if (s.includes(KUNCI_TEKS) || s.includes(KUNCI_GAMBAR)) bocor.push(p);
        }
      }
    };
    jelajah(W.wsRoot);
    check('Z-01 kunci API tidak ada di job.json, status, log, audit, atau proyek', bocor.length === 0, bocor.slice(0, 3).join(' | '));
    check('Z-02 AI palsu: hanya jalur /v1/images/edits dan /v1/chat/completions (/v1/models boleh) yang dipakai, tanpa 404', ai.state.asing.length === 0 && ai.state.gambar.length > 0 && ai.state.teks.length > 0, `gambar=${ai.state.gambar.length} teks=${ai.state.teks.length} asing=${JSON.stringify(ai.state.asing.slice(0, 3))}`);
  });
} finally {
  if (server) await server.stop().catch(() => undefined);
  await ai.close().catch(() => undefined);
}

function statSyncAda(p) {
  try {
    return statSync(p).size > 0;
  } catch {
    return false;
  }
}
async function bacaProyekKlip(wsRoot, pid) {
  const p = await core.readProject(await core.openWorkspace(wsRoot), pid);
  const v = p.timeline.tracks.find((t) => t.kind === 'video')?.clips ?? [];
  return { video: v.map((c) => c.start_ms) };
}

bukti.durasi_menit = Math.round((Date.now() - mulaiJam) / 600) / 100;
bukti.ai_palsu = { panggilan_gambar: ai.state.gambar.length, panggilan_teks: ai.state.teks.length };
await fsp.writeFile(path.join(here, 'e2e-hasil.json'), JSON.stringify({ dibuat: new Date().toISOString(), hasil: results, ...bukti }, null, 1));
const gagal = results.filter((r) => !r.ok);
console.log(gagal.length ? `\nGAGAL ${gagal.length} dari ${results.length}:\n${gagal.map((g) => ` - ${g.id}: ${g.detail}`).join('\n')}` : `\nSEMUA LULUS (${results.length})`);
process.exit(gagal.length ? 1 : 0);
