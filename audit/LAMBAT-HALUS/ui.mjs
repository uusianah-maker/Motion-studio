// Owner 23 Des ("slow motion di editing + optical flow agar lebih smooth") — Chrome asli + server BUILD
// + FFmpeg: centang "Gerak lambat halus" hanya ada di klip yang dilambatkan, tersimpan, bisa di-undo,
// dan render 1080p-nya tidak lagi mengulang gambar. BAHAN=<video> memakai footage sendiri.
import { execFileSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const EVID = path.join(here, 'evidence');
const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
const core = await import(pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href);
const { start } = await import(pathToFileURL(path.join(root, 'apps/server/dist/main.js')).href);
const results = [];
const check = (id, ok, detail = '') => {
  results.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` — ${detail}` : ''}`);
};
await fsp.mkdir(EVID, { recursive: true });
const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-lambat-'));
const wsRoot = path.join(work, 'ws');
const ws = await core.initWorkspace(wsRoot);
const svc = new core.StorageService(ws);
const src = path.join(work, 'jalan.mp4');
const dari = process.env.BAHAN ? ['-t', '2', '-i', process.env.BAHAN] : ['-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30:d=2'];
execFileSync(FFMPEG, ['-v', 'error', ...dari, '-vf', 'fps=30,scale=1080:1920', '-an', '-c:v', 'libx264', '-crf', '14', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', src], { windowsHide: true });
const m = await svc.importMedia({ sourcePath: src, scope: { kind: 'shared' }, display_name: 'jalan.mp4', actor: 'user' });
await core.createProject(ws, { project_id: 'lambat', name: 'Uji Gerak Lambat' });
await svc.editTimeline({ project_id: 'lambat', expected_revision: 0, actor: 'user', ops: [{ op: 'add_clip', track_kind: 'video', media: { media_id: m.media.media_id, version_id: m.version.version_id }, start_ms: 0, duration_ms: 1500 }] });
const clip = async () => (await core.readProject(await core.openWorkspace(wsRoot), 'lambat')).timeline.tracks.find((t) => t.kind === 'video').clips[0];
const until = async (fn, ms = 6000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
};
const render = async (nama) => {
  const t0 = Date.now();
  const r = await core.renderProject(await core.openWorkspace(wsRoot), { project_id: 'lambat', output_name: `${nama}.mp4`, actor: 'user' }, {});
  const o = (await core.listOutputs(ws, 'lambat')).find((x) => x.rel.includes(nama));
  const f = path.join(EVID, `${nama}.mp4`);
  await fsp.rm(f, { force: true }); // hasil render hanya-baca, salinan lama tidak bisa ditimpa
  await fsp.copyFile(path.join(wsRoot, o.rel), f);
  return { f, status: r.status, detik: (Date.now() - t0) / 1000 };
};
// Beda rata-rata antar gambar berurutan (gambar kecil abu-abu); ~0 = gambar diulang.
const ulang = (f) => {
  const s = 90 * 160;
  const b = execFileSync(FFMPEG, ['-v', 'error', '-i', f, '-vf', 'scale=90:160', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { windowsHide: true, maxBuffer: 1 << 28 });
  let diam = 0;
  const n = b.length / s;
  for (let k = 1; k < n; k++) {
    let d = 0;
    for (let i = 0; i < s; i++) d += Math.abs(b[k * s + i] - b[(k - 1) * s + i]);
    if (d / s < 0.25) diam++;
  }
  return { n, diam };
};

const server = await start({ MOTION_WORKSPACE: wsRoot, MOTION_PORT: '0', MOTION_GC: 'off', MOTION_UPLOAD_TMP: work, MOTION_RENDER_TMP: work, MOTION_STATE_DIR: path.join(work, 'state') }, () => undefined);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:${server.port}/#token=${server.app.token}`);
  await page.getByRole('heading', { name: 'Uji Gerak Lambat' }).waitFor();
  const motion = page.getByRole('region', { name: 'Inspector klip' }).getByRole('group', { name: 'Arah dan kecepatan' });
  await page.locator('.track .clip.video').first().click();
  await motion.waitFor();
  const kotak = motion.getByLabel('Gerak lambat halus');
  check('LH-01 Kecepatan 1×: pilihan tidak tampil', (await kotak.count()) === 0);
  await motion.getByLabel('Pilihan kecepatan').selectOption('0.5');
  check('LH-02 Kecepatan 0,5×: pilihan tampil, belum dicentang', (await until(async () => (await kotak.count()) === 1)) && !(await kotak.isChecked()));
  const biasa = await render('biasa');
  await kotak.click();
  check('LH-03 Centang tersimpan di klip', await until(async () => (await clip()).gerak_halus === true && (await clip()).end_ms === 3000));
  await kotak.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(EVID, 'pilihan.png') });
  await page.getByRole('button', { name: '↶ Undo' }).click();
  check('LH-04 Undo melepas centang (satu langkah)', await until(async () => (await clip()).gerak_halus === undefined && (await clip()).speed === 0.5));
  await page.locator('.track .clip.video').first().click();
  await kotak.click();
  await until(async () => (await clip()).gerak_halus === true);
  const halus = await render('halus');
  const a = ulang(biasa.f);
  const b = ulang(halus.f);
  check('LH-05 Render biasa mengulang gambar', a.diam > 30, `${a.diam} dari ${a.n} gambar, ${biasa.detik.toFixed(1)} dtk`);
  check('LH-06 Render halus: panjang sama, tidak ada gambar diulang', b.n === a.n && b.diam === 0, `${b.diam} dari ${b.n} gambar, ${halus.detik.toFixed(1)} dtk`);
  check('LH-99 0 error JS', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('LH-XX selesai tanpa exception', false, String(e).split('\n').slice(0, 3).join(' '));
} finally {
  await browser.close();
  await server.stop();
  await fsp.writeFile(path.join(EVID, 'results.json'), JSON.stringify(results, null, 2));
  await fsp.rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}
const pass = results.filter((r) => r.ok).length;
console.log(`LAMBAT-HALUS UI: ${pass}/${results.length} lulus`);
process.exit(pass === results.length ? 0 : 1);
