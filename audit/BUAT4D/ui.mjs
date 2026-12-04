// Audit 4 Des (menu "Buat video", masalah berat): tombol Kembali browser kembali ke halaman sebelumnya,
// brand baru langsung muncul di halaman Buat video yang sudah terbuka (tanpa refresh), dan di Suara dari
// Teks ganti brand mengosongkan proyek tujuan brand lama. Chrome asli + server BUILD.
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const EVID = process.env.EVID_OUT || path.join(here, 'evidence');
const core = await import(pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href);
const { start } = await import(pathToFileURL(path.join(root, 'apps/server/dist/main.js')).href);

const results = [];
const check = (id, ok, detail = '') => {
  results.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` — ${detail}` : ''}`);
};
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
};

await fsp.mkdir(EVID, { recursive: true });
const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-buat4d-'));
const wsRoot = path.join(work, 'ws');
const ws = await core.initWorkspace(wsRoot);
const svc = new core.StorageService(ws);
const brandA = (await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS' }, actor: 'user' })).result.brand_id;
await core.createProject(ws, { project_id: 'pa', name: 'Proyek Aysilla' });
const pa = await core.readProject(ws, 'pa');
await svc.updateProjectMeta({ project_id: 'pa', expected_revision: pa.revision, brand_id: brandA, actor: 'user' });

const server = await start({ MOTION_WORKSPACE: wsRoot, MOTION_PORT: '0', MOTION_GC: 'off', MOTION_UPLOAD_TMP: work, MOTION_RENDER_TMP: work, MOTION_STATE_DIR: path.join(work, 'state') }, () => undefined);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 4') && errors.push(m.text()));
  await page.goto(`http://127.0.0.1:${server.port}/#token=${server.app.token}`);
  const nav = page.getByRole('navigation', { name: 'Navigasi utama' });
  await nav.waitFor();
  const hash = () => page.evaluate(() => location.hash);

  // 1. Back button walks back through the pages of the app.
  await nav.getByRole('button', { name: /Hasil/ }).click();
  await until(async () => (await hash()) === '#/hasil');
  await nav.getByRole('button', { name: /Buat video/ }).click();
  await until(async () => (await hash()) === '#/buat');
  await page.getByRole('button', { name: /^Buka Beat Spot/ }).click();
  await until(async () => (await hash()) === '#/buat/beat-spot');
  await page.getByRole('tab', { name: /Batch Remix/ }).or(page.getByRole('button', { name: /^Batch Remix/ })).first().click();
  await until(async () => (await hash()) === '#/buat/batch-remix');
  const jejak = [];
  for (let i = 0; i < 3; i++) {
    await page.goBack();
    await until(async () => true, 300);
    jejak.push(await hash());
  }
  check('BUAT4D-01 Tombol Kembali: Batch Remix → Beat Spot → Buat video → Hasil (tidak loncat)', jejak.join(' ') === '#/buat/beat-spot #/buat #/hasil', jejak.join(' → '));
  const judulBeat = await page.goForward().then(() => until(async () => (await hash()) === '#/buat'));
  check('BUAT4D-02 Tombol Maju juga jalan, dan halaman yang tampil ikut alamatnya', judulBeat && (await page.getByRole('button', { name: /^Buka Beat Spot/ }).isVisible()));

  // 2. Open the Buat video pages once (they stay alive), then add a brand in the Brand menu.
  for (const r of ['buat/video-iklan', 'buat/batch-remix', 'buat/suara-dari-teks', 'buat/beat-spot']) {
    await page.evaluate((h) => (location.hash = h), `#/${r}`);
    await until(async () => (await hash()) === `#/${r}`);
    await page.waitForTimeout(600);
  }
  await nav.getByRole('button', { name: /Brand/ }).first().click();
  await page.getByRole('button', { name: '＋ Brand baru' }).click();
  await page.getByLabel('Nama brand').fill('Toko Uji');
  const kode = page.getByLabel(/^Kode/).first();
  if (await kode.count()) await kode.fill('TKU').catch(() => undefined);
  await page.getByRole('button', { name: 'Simpan Brand Kit' }).click();
  const saved = await until(async () => (await page.getByRole('button', { name: /Toko Uji/ }).count()) > 0);
  check('BUAT4D-03 Brand baru "Toko Uji" tersimpan di menu Brand', saved);
  const halaman = { 'buat/video-iklan': 'Video iklan', 'buat/batch-remix': 'Batch Remix', 'buat/suara-dari-teks': 'Suara dari Teks', 'buat/beat-spot': 'Beat Spot' };
  const tanpaRefresh = [];
  for (const [r, nama] of Object.entries(halaman)) {
    await page.evaluate((h) => (location.hash = h), `#/${r}`);
    await until(async () => (await hash()) === `#/${r}`);
    const ada = await until(async () => {
      const sel = page.locator('main select[aria-label="Brand"]:visible, select[aria-label="Brand"]:visible').first();
      return (await sel.locator('option').allInnerTexts()).some((t) => t.includes('Toko Uji'));
    }, 8000);
    if (!ada) tanpaRefresh.push(nama);
  }
  check('BUAT4D-04 Brand baru langsung ada di Video iklan, Batch Remix, Suara dari Teks, Beat Spot (tanpa refresh)', tanpaRefresh.length === 0, tanpaRefresh.length ? `belum muncul di: ${tanpaRefresh.join(', ')}` : '');

  // 3. Suara dari Teks: a project of brand A must not stay picked after switching to brand B.
  await page.evaluate(() => (location.hash = '#/buat/suara-dari-teks'));
  const sec = page.getByRole('region', { name: 'Teks dan suara' });
  await sec.getByLabel('Brand').selectOption({ label: 'Aysilla Factory' });
  const adaPa = await until(async () => (await sec.getByLabel('Proyek tujuan').locator('option').allInnerTexts()).includes('Proyek Aysilla'), 5000);
  if (adaPa) await sec.getByLabel('Proyek tujuan').selectOption({ label: 'Proyek Aysilla' });
  await sec.getByLabel('Brand').selectOption({ label: 'Toko Uji' });
  check('BUAT4D-05 Suara dari Teks: ganti brand → Proyek tujuan kembali "＋ Proyek baru"', adaPa && (await sec.getByLabel('Proyek tujuan').inputValue()) === 'new', adaPa ? '' : 'proyek brand A tidak tampil di daftar');
  await page.screenshot({ path: path.join(EVID, 'suara-ganti-brand.png') });
  check('BUAT4D-99 0 error JS', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('BUAT4D-XX run selesai tanpa exception', false, String(e).split('\n').slice(0, 3).join(' '));
} finally {
  await browser.close();
  await server.stop();
  await fsp.writeFile(path.join(EVID, 'results.json'), JSON.stringify(results, null, 2));
  await fsp.rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}
const pass = results.filter((r) => r.ok).length;
console.log(`BUAT4D: ${pass}/${results.length} lulus`);
process.exit(pass === results.length ? 0 : 1);
