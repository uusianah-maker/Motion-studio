// Logo merek: "Kapan tampil" (hingga footage terakhir) + posisi bebas: Brand → editor → render (Chrome + FFmpeg).
import { execFileSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const EVID = path.join(here, 'evidence');
const FIX = path.join(root, 'audit/T01/fixtures');
const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
const core = await import(pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href);
const { start } = await import(pathToFileURL(path.join(root, 'apps/server/dist/main.js')).href);

const results = [];
const check = (id, ok, detail = '') => {
  results.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` — ${detail}` : ''}`);
};

/** A solid-colour RGB PNG (no external tools). */
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3).map((_, i) => [r, g, b][i % 3])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

await fsp.mkdir(EVID, { recursive: true });
const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-logo-'));
const wsRoot = path.join(work, 'ws');
const ws = await core.initWorkspace(wsRoot);
const svc = new core.StorageService(ws);
const imp = await svc.importMedia({ sourcePath: path.join(FIX, 'sample_8s_9x16.mp4'), scope: { kind: 'shared' }, display_name: 'Lucy-8s.mp4', actor: 'user' });
const out3 = await svc.importMedia({ sourcePath: path.join(FIX, 'sample_3s_16x9.mp4'), scope: { kind: 'shared' }, display_name: 'Penutup.mp4', actor: 'user' });
const ref = (r) => ({ media_id: r.media.media_id, version_id: r.version.version_id });
const logoFile = path.join(work, 'logo-toko.png');
await fsp.writeFile(logoFile, png(64, 64, [255, 140, 0]));
await core.createProject(ws, { project_id: 'brand', name: 'Uji Logo' });
await svc.editTimeline({ project_id: 'brand', expected_revision: 0, actor: 'user', ops: [
  { op: 'add_clip', track_kind: 'video', media: ref(imp), start_ms: 0, duration_ms: 3000 },
  { op: 'add_clip', track_kind: 'broll', media: ref(out3), start_ms: 3000, duration_ms: 2000 },
] });
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
};
const kitNow = async () => new core.StorageService(await core.openWorkspace(wsRoot)).readBrandKit();
const server = await start({ MOTION_WORKSPACE: wsRoot, MOTION_PORT: '0', MOTION_GC: 'off', MOTION_UPLOAD_TMP: work, MOTION_RENDER_TMP: work, MOTION_STATE_DIR: path.join(work, 'state') }, () => undefined);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 4') && errors.push(m.text()));
  await page.goto(`http://127.0.0.1:${server.port}/#token=${server.app.token}`);
  await page.getByRole('heading', { name: 'Uji Logo' }).waitFor();
  await page.getByRole('button', { name: /Brand/ }).first().click();
  const form = page.getByRole('region', { name: 'Pengaturan Brand Kit' });
  await form.getByLabel('Nama brand').fill('Toko Logo');
  await form.getByLabel('File logo brand').setInputFiles(logoFile);
  await until(async () => (await form.getByLabel('Logo brand', { exact: true }).inputValue()) !== '');
  const outro = page.locator('select').filter({ has: page.locator('option', { hasText: 'Penutup.mp4' }) }).last();
  await outro.selectOption(out3.version.version_id);
  const pilihan = await form.getByLabel('Kapan logo tampil').locator('option').allTextContents();
  check('LG-01 Empat pilihan "Kapan tampil"', pilihan.join('|') === 'Sepanjang video|Hanya penutup|Sepanjang + penutup|Hingga footage terakhir', pilihan.join('|'));
  await form.getByLabel('Kapan logo tampil').selectOption('hingga_footage');
  await form.getByRole('button', { name: 'Simpan Brand Kit' }).click();
  await form.getByText('Tersimpan (revisi 1)').waitFor();
  const logo = page.locator('.brandSample img.brandLogo');
  await logo.waitFor();
  const a = await logo.boundingBox();
  await form.getByLabel('Posisi logo').selectOption('custom');
  const b = await logo.boundingBox();
  check('LG-02 Pilih "Bebas": logo tidak meloncat', Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1);
  await form.getByLabel('Kapan logo tampil').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  check('LG-02b Contoh tetap terlihat di samping pengaturan logo', await logo.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }));
  const s = await page.locator('.brandSample').boundingBox();
  const c = await logo.boundingBox();
  await page.mouse.move(c.x + 5, c.y + 5);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width * 0.3, s.y + s.height * 0.6, { steps: 8 });
  await page.mouse.up();
  const d = await logo.boundingBox();
  check('LG-03 Digeser: logo mengikuti tetikus', Math.abs(d.x + 5 - (s.x + s.width * 0.3)) < 2 && Math.abs(d.y + 5 - (s.y + s.height * 0.6)) < 2);
  await page.screenshot({ path: path.join(EVID, 'brand-geser.png'), fullPage: true });
  await form.getByRole('button', { name: 'Simpan Brand Kit' }).click();
  await form.getByText('Tersimpan (revisi 2)').waitFor();
  const kit = await kitNow();
  check('LG-04 Tersimpan: posisi bebas + hingga footage terakhir + penutup', kit.logo.corner === 'custom' && kit.logo.show === 'hingga_footage' && kit.outro.ref?.version_id === out3.version.version_id, JSON.stringify({ ...kit.logo, ref: 0 }));
  // Ditarik jauh ke luar kotak: tetap utuh di dalam.
  await logo.scrollIntoViewIfNeeded();
  const s2 = await page.locator('.brandSample').boundingBox();
  const d2 = await logo.boundingBox();
  await page.mouse.move(d2.x + 5, d2.y + 5);
  await page.mouse.down();
  await page.mouse.move(s2.x - 200, s2.y - 100, { steps: 5 });
  await page.mouse.up();
  const e = await logo.boundingBox();
  check('LG-05 Ditarik keluar layar: logo tetap utuh di dalam', Math.abs(e.x - s2.x) < 2 && Math.abs(e.y - s2.y) < 2, `x=${(e.x - s2.x).toFixed(1)}`);

  await page.reload();
  await page.getByRole('button', { name: /^2\. Edit$/ }).first().click();
  await page.getByRole('heading', { name: 'Uji Logo' }).waitFor();
  await page.getByLabel('Logo brand').click();
  const live = page.locator('.canvas.live img.brandLogo');
  await live.waitFor();
  await page.waitForTimeout(500);
  const cb = await page.locator('.canvas.live').boundingBox();
  const lb = await live.boundingBox();
  const px = (lb.x + lb.width / 2 - cb.x) / cb.width;
  const py = (lb.y + lb.height / 2 - cb.y) / cb.height;
  check('LG-06 Editor: logo di tempat yang digeser', Math.abs(px - kit.logo.x) < 0.01 && Math.abs(py - kit.logo.y) < 0.01, `${px.toFixed(3)},${py.toFixed(3)}`);
  const slider = page.getByRole('slider', { name: 'Posisi playhead' });
  const seek = async (ms) => {
    const r = await slider.boundingBox();
    const total = Number(await slider.getAttribute('aria-valuemax'));
    await page.mouse.click(r.x + (r.width * ms) / total, r.y + r.height / 2);
    await page.waitForTimeout(300);
  };
  await seek(2700);
  const sebelum = await live.count();
  await page.screenshot({ path: path.join(EVID, 'editor-footage.png') });
  await seek(3600);
  check('LG-07 Editor: logo ada di footage, hilang saat penutup', sebelum === 1 && (await live.count()) === 0);
  await page.screenshot({ path: path.join(EVID, 'editor-penutup.png') });

  await page.getByRole('button', { name: '↧ Render' }).click();
  const dialog = page.getByRole('dialog', { name: 'Render MP4' });
  await dialog.getByLabel('Nama file output').fill('Logo');
  await dialog.getByRole('button', { name: /Mulai render/ }).click();
  await dialog.getByText('Selesai', { exact: true }).waitFor({ timeout: 90_000 });
  const mp4 = path.join(wsRoot, 'PROJECTS', 'brand', '05_OUTPUT', 'Logo.mp4');
  const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', mp4, '-vf', `crop=4:4:iw*${kit.logo.x}:ih*${kit.logo.y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true });
  const oranye = Array.from({ length: raw.length / 3 }, (_, i) => raw[i * 3] > 220 && Math.abs(raw[i * 3 + 1] - 140) < 25 && raw[i * 3 + 2] < 50);
  const mati = oranye.indexOf(false);
  check('LG-08 Render: logo sampai frame terakhir footage, tidak ada sejak penutup', mati > 0 && Math.abs(mati / oranye.length - 0.6) < 0.001 && !oranye.slice(mati).some(Boolean), `mati di frame ${mati} dari ${oranye.length}`);
  check('LG-09 0 error JS', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('LG-XX run selesai tanpa exception', false, String(e?.stack ?? e));
} finally {
  await browser.close();
  await server.stop();
}

const failed = results.filter((r) => !r.ok);
await fsp.writeFile(path.join(EVID, 'results.json'), JSON.stringify({ at: new Date().toISOString(), passed: results.length - failed.length, total: results.length, results }, null, 2));
console.log(`\nLOGO UI: ${results.length - failed.length}/${results.length} lulus`);
await fsp.rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
process.exitCode = failed.length ? 1 : 0;
