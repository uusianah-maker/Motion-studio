// PK-6: anggota tim. Server dinyalakan lagi dengan login Google PALSU (scripts/fake-google.mjs) dan tiga peran:
// Owner, Editor, Reviewer. Editor menjalankan alur Beat Spot sampai draf; Reviewer hanya boleh melihat (semua tulis 403).
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { startFakeGoogle } from '../../scripts/fake-google.mjs';
import { adegan6, alurApi, bacaContoh, bacaJson, daftarJob, jobDir, lihatPola, sumberFootage, ukurDraf } from './e2e-api.mjs';
import { here, freePort, mulaiServer, pesanGalat } from './e2e-lib.mjs';
import { buatPemotret } from './e2e-ui.mjs';

const CLIENT_ID = 'uji-pk6.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-uji-pk6';
const LOLOS = /status of (401|403|409)/;

const lewatHalaman = (page) => (p, body, method) =>
  page.evaluate(
    async ([p, body, method]) => {
      const r = await fetch(p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { 'x-motion-request': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const type = r.headers.get('content-type') ?? '';
      const json = type.includes('json') ? await r.json().catch(() => null) : { bytes: (await r.arrayBuffer()).byteLength, type };
      return { status: r.status, json };
    },
    [p, body, method],
  );

export async function jalankanTim({ W, ai, check, bukti, log, wsRoot, kunci }) {
  const g = await startFakeGoogle({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = await mulaiServer({
    wsRoot,
    port,
    extra: {
      MOTION_GOOGLE_CLIENT_ID: CLIENT_ID,
      MOTION_GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
      MOTION_ALLOWED_EMAILS: 'owner@example.com, editor@example.com, reviewer@example.com',
      MOTION_OWNER_EMAILS: 'owner@example.com',
      MOTION_EDITOR_EMAILS: 'editor@example.com',
      MOTION_REVIEWER_EMAILS: 'reviewer@example.com',
      MOTION_GOOGLE_AUTH_ENDPOINT: g.authUrl,
      MOTION_GOOGLE_TOKEN_ENDPOINT: g.tokenUrl,
    },
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errs = { editor: [], reviewer: [] };
  const url404 = { editor: [], reviewer: [] };
  const masuk = async (sub, email, nama, simpan, daftar404) => {
    g.state.user = { sub, email, email_verified: true, name: nama };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => simpan.push(String(e)));
    page.on('response', (r) => r.status() === 404 && daftar404.push(`${r.request().method()} ${new URL(r.url()).pathname}`));
    page.on('console', (m) => m.type() === 'error' && !LOLOS.test(m.text()) && !/MEDIA_ERR|DEMUXER|PIPELINE|ERR_ABORTED/.test(m.text()) && simpan.push(m.text()));
    await page.goto(`${base}/`);
    await page.getByRole('link', { name: /Masuk dengan Google/ }).click();
    await page.getByRole('navigation', { name: 'Navigasi utama' }).waitFor({ timeout: 30000 });
    return { ctx, page };
  };
  try {
    // ============================================================================================ Editor
    {
      const { ctx, page } = await masuk('2002', 'editor@example.com', 'Editor Uji', errs.editor, url404.editor);
      const call = lewatHalaman(page);
      // UI: peran Editor membuka halaman, membaca video contoh (dengan AI), tanpa permintaan ditolak
      const gagalReq = [];
      page.on('response', (r) => r.status() >= 400 && r.status() !== 416 && !/\/stream|\.mp4|\/proxy/.test(r.url()) && gagalReq.push(`${r.status()} ${new URL(r.url()).pathname}`));
      await page.evaluate(() => (window.location.hash = '#/buat/beat-spot'));
      await page.getByRole('tab', { name: /Ganti baju ikut video contoh/ }).waitFor({ timeout: 30000 });
      check('TIM-E01 Editor: tombol "Baca video contoh" tersedia (tidak read-only)', (await page.getByText(/Peran Reviewer/).count()) === 0);
      await page.locator('input[aria-label="Video contoh"]').setInputFiles(W.bahan.contoh);
      ai.state.mode = 'sepakat';
      await page.getByRole('button', { name: 'Baca video contoh' }).click();
      await page.getByText('Sepakat di 6 titik ganti baju').first().waitFor({ timeout: 420000 });
      await buatPemotret(page, 'editor', check)('1-editor-baca', ['Sepakat di 6 titik ganti baju']);
      check('TIM-E02 Editor membaca video contoh + AI memeriksa: 6 adegan', (await page.locator('table[aria-label="Pola per adegan"] tbody tr').count()) === 6);
      check('TIM-E03 Editor: tidak ada permintaan yang ditolak server di halaman', gagalReq.length === 0, gagalReq.join(', '));
      // Editor: alur utuh lewat API (proyek p-tim), sampai draf
      const t = await bacaContoh(call, 'p-tim', W, { ai: true });
      check('TIM-E04 Editor boleh membaca video contoh (job mesin) lewat API', t.view?.job.state === 'siap' && t.view.sah === true, `${t.view?.job.state}`);
      const a = await alurApi(call, { pid: 'p-tim', W, jid: t.jid, kunci: [], log });
      check('TIM-E05 Editor: Ganti Outfit -> buat gambar -> draf diterapkan (alur utuh)', a.siapkan?.tahap === 'menunggu_gambar' && a.hasil?.tahap === 'siap' && a.apply?.status === 200, `${a.siapkan?.tahap}/${a.hasil?.tahap}/${a.apply?.status} ${a.apply ? pesanGalat(a.apply).slice(0, 80) : ''}`);
      if (a.hasil?.rakit?.job_id) {
        const uk = await ukurDraf({ wsRoot, pid: 'p-tim', polaJid: t.jid, outfitJid: a.hasil.rakit.job_id });
        bukti.ketepatan.editor = { maks_selisih_ms: uk.maks_selisih_ms, jumlah_titik: uk.jumlah_titik };
        check('TIM-E06 draf Editor: potongan di ketukan (<= 1 frame)', uk.maks_selisih_ms !== null && uk.maks_selisih_ms <= uk.frame_ms, `maks ${uk.maks_selisih_ms} ms`);
      }
      const simpan = await call(`/api/beatspot-pola/${W.brandId}`, { dari_job: { project_id: 'p-tim', job_id: t.jid }, nama: 'Pola dari Editor', expected_revision: (await call(`/api/beatspot-pola/${W.brandId}`)).json.revision });
      check('TIM-E07 Editor boleh menyimpan pola tersimpan', simpan.status === 200, `${simpan.status} ${pesanGalat(simpan).slice(0, 80)}`);
      // yang tetap milik Owner
      const k1 = await call('/api/ai/gambar/key', { api_key: 'sk-curang-0123456789' });
      const k2 = await call('/api/ai/gambar');
      const k3 = await call('/api/team');
      const k4 = await call('/api/ai/providers', { provider: 'openai', model: 'x', api_key: 'sk-curang-0123456789', capabilities: ['planner'] });
      check('TIM-E08 Editor tidak boleh mengubah kunci AI, melihat setelan AI gambar, atau halaman Tim (403)', [k1, k2, k3, k4].every((r) => r.status === 403), [k1, k2, k3, k4].map((r) => r.status).join('/'));
      const prov = await call('/api/ai/providers');
      check('TIM-E09 Editor tidak melihat daftar koneksi/kunci AI', (prov.json?.connections ?? []).length === 0 && !JSON.stringify(prov.json).includes(kunci.teks));
      check('TIM-E10 kunci API tidak pernah ada di jawaban untuk Editor', !JSON.stringify([t.view, a.siapkan, a.hasil]).includes(kunci.teks) && !JSON.stringify([t.view, a.siapkan, a.hasil]).includes(kunci.gambar));
      await ctx.close();
      bukti.tim = { polaJid: t.jid, pid: 'p-tim', polaTersimpan: simpan.json?.id, outfitJid: a.oj };
    }

    // ============================================================================================ Reviewer
    {
      const { ctx, page } = await masuk('3003', 'reviewer@example.com', 'Reviewer Uji', errs.reviewer, url404.reviewer);
      const call = lewatHalaman(page);
      const pj = bukti.tim?.polaJid;
      const oj = bukti.tim?.outfitJid;
      const get = await Promise.all([call(`/api/projects/p-tim/pola/${pj}`), call(`/api/katalog/${W.brandId}`), call(`/api/beatspot-pola/${W.brandId}`), call(`/api/projects/p-tim/outfit/${oj}`)]);
      check('TIM-R01 Reviewer boleh MELIHAT: hasil baca, katalog, pola tersimpan, hasil Ganti Outfit (200)', get.every((r) => r.status === 200), get.map((r) => r.status).join('/'));
      const biaya = get[3].json?.outfit?.perkiraan_biaya ?? {};
      check('TIM-R07 Reviewer tidak melihat batas bulanan dan pemakaian AI gambar milik owner (hanya harga dan total)', !('batas' in biaya) && !('terpakai' in biaya) && 'harga_per_gambar' in biaya, JSON.stringify(biaya));
      const gambar = await call(`/api/projects/p-tim/pola/${pj}/gambar/lembar_titik`);
      check('TIM-R02 Reviewer boleh melihat gambar kecil hasil baca', gambar.status === 200, String(gambar.status));
      const jobSebelum = daftarJob(wsRoot, 'p-tim').length;
      const gambarSebelum = ai.state.gambar.length;
      const tulis = await Promise.all([
        call('/api/projects/p-tim/pola', { sources: [{ kunci: '$sumber:contoh', ref: W.contoh }], ai: false }),
        call(`/api/projects/p-tim/pola/${pj}/pilih`, { pilihan: { g2: 'ai' }, expected_revisi: 1 }),
        call(`/api/projects/p-tim/pola/${pj}/periksa-ai`, {}),
        call('/api/projects/p-tim/outfit', { sources: sumberFootage(W), outfit: { model_sendiri: true, pola_dari: { job_id: pj }, adegan: adegan6(), mulai_gambar: false } }),
        call(`/api/projects/p-tim/outfit/${oj}/buat-gambar`, {}),
        call(`/api/projects/p-tim/outfit/${oj}/ulang`, { footage: 'a1' }),
        call(`/api/beatspot-pola/${W.brandId}`, { dari_job: { project_id: 'p-tim', job_id: pj }, nama: 'Curang', expected_revision: 0 }),
        call(`/api/beatspot-pola/${W.brandId}/${bukti.tim?.polaTersimpan}`, undefined, 'DELETE'),
        call(`/api/katalog/${W.brandId}`, { produk: [], expected_revision: 1 }),
        call('/api/ai/gambar/key', { api_key: 'sk-curang-0123456789' }),
      ]);
      check('TIM-R03 Reviewer TIDAK boleh menulis: baca video, pilih, periksa AI, Ganti Outfit, buat gambar, ulang, simpan/hapus pola, ubah katalog, kunci AI (semua 403)', tulis.every((r) => r.status === 403), tulis.map((r) => r.status).join('/'));
      check('TIM-R04 tidak ada job mesin baru dari Reviewer dan tidak ada panggilan AI baru', daftarJob(wsRoot, 'p-tim').length === jobSebelum && ai.state.gambar.length === gambarSebelum, `job ${jobSebelum} -> ${daftarJob(wsRoot, 'p-tim').length}`);
      await page.evaluate(() => (window.location.hash = '#/buat/beat-spot'));
      await page.getByRole('tab', { name: /Ganti baju ikut video contoh/ }).waitFor({ timeout: 30000 });
      await page.getByText(/Peran Reviewer: bisa melihat\. Membaca video contoh/).waitFor({ timeout: 15000 });
      check('TIM-R05 Reviewer: halaman menampilkan "Peran Reviewer: bisa melihat" dan tombol baca mati', (await page.getByRole('button', { name: 'Baca video contoh' }).isDisabled()) && (await page.locator('input[aria-label="Video contoh"]').isDisabled()));
      await buatPemotret(page, 'reviewer', check)('1-reviewer', ['Peran Reviewer: bisa melihat. Membaca video contoh']);
      await page.evaluate(() => (window.location.hash = '#/brand/katalog'));
      await page.waitForTimeout(1500);
      check('TIM-R08 Reviewer: halaman Katalog tidak punya tombol tambah produk', (await page.getByRole('button', { name: /Tambah produk|Tambah warna/ }).count()) === 0 && (await page.locator('input[aria-label="Unggah folder katalog"]').count()) === 0);
      check('TIM-R06 Reviewer tanpa galat konsol tak terduga', errs.reviewer.length === 0, errs.reviewer.join(' | ').slice(0, 200));
      await ctx.close();
    }
    check('TIM-E11 Editor tanpa galat konsol tak terduga', errs.editor.length === 0, `${errs.editor.join(' | ').slice(0, 120)} ${url404.editor.join(', ')}`);
  } finally {
    await browser.close();
    await g.close?.();
  }
  void fsp;
  void path;
  void here;
  void bacaJson;
  void jobDir;
  void lihatPola;
  return server;
}
