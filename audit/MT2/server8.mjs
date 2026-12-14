// Putaran 8: sama dengan server.mjs, ditambah kendali /gerak?gagal=1&lambat=ms untuk mesin gerak palsu.
// Audit MT2: built server on port 4391 with a scratch workspace and a FAKE provider fetch.
// Every non-loopback request is intercepted: openai / beliapi / apimart get fake answers, anything
// else is refused. No paid call can leave this process. Writes token + logs to SCRATCH.
import { promises as fsp, appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const SCRATCH = process.argv[2];
if (!SCRATCH) throw new Error('usage: node server.mjs <scratchDir>');
const LOG = path.join(SCRATCH, 'server.log');
const REQLOG = path.join(SCRATCH, 'fetch.jsonl');
const log = (s) => appendFileSync(LOG, `${new Date().toISOString()} ${s}\n`);

// capture everything the server writes (to check that no key is ever logged)
for (const stream of [process.stdout, process.stderr]) {
  const orig = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    try { appendFileSync(LOG, typeof chunk === 'string' ? chunk : Buffer.from(chunk)); } catch { /* abaikan */ }
    return orig(chunk, ...rest);
  };
}

const core = await import(pathToFileURL(path.join(root, 'apps/server/dist/core.js')).href);
const ff = (cwd, args) => core.runFfmpeg(['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args], { cwd });
const FIX = path.join(SCRATCH, 'fix');
await fsp.mkdir(FIX, { recursive: true });
const mk = async (name, args) => {
  const f = path.join(FIX, name);
  if (!(await fsp.stat(f).catch(() => null))) await ff(FIX, [...args, f]);
  return fsp.readFile(f);
};
const PNG_MUKA = await mk('muka.png', ['-f', 'lavfi', '-i', 'testsrc=s=512x512', '-frames:v', '1']);
const PNG_TALL = await mk('tall.png', ['-f', 'lavfi', '-i', 'testsrc2=s=512x768', '-frames:v', '1']);
const MP4_KLIP = await mk('klip.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=288x512:r=15:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-pix_fmt', 'yuv420p']);
await mk('contoh.mp4', ['-f', 'lavfi', '-i', 'testsrc=s=288x512:r=15:d=6', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest']);
await mk('atasan.png', ['-f', 'lavfi', '-i', 'color=c=0xc03030:s=400x300', '-frames:v', '1']);
await mk('bawahan.png', ['-f', 'lavfi', '-i', 'color=c=0x203080:s=300x500', '-frames:v', '1']);
await mk('a1.png', ['-f', 'lavfi', '-i', 'testsrc=s=288x512', '-frames:v', '1']);

// ---------------------------------------------------------------- fake provider fetch
const realFetch = globalThis.fetch;
let inflight = 0;
let maxInflight = 0;
const tasks = new Map();
let taskN = 0;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return realFetch(input, init);
  const auth = new Headers(init.headers ?? {}).get('authorization') ?? '';
  const rec = { at: Date.now(), method: init.method ?? 'GET', host: url.host, path: url.pathname, auth_tail: auth ? auth.slice(-6) : null };
  appendFileSync(REQLOG, `${JSON.stringify(rec)}\n`);
  const paid = (init.method ?? 'GET') === 'POST';
  if (paid) { inflight++; maxInflight = Math.max(maxInflight, inflight); appendFileSync(REQLOG, `${JSON.stringify({ inflight, maxInflight })}\n`); }
  try {
    if (url.host === 'api.openai.com') {
      if (url.pathname === '/v1/models') return json({ data: [{ id: 'gpt-image-1' }, { id: 'gpt-4o' }] });
      if (url.pathname.startsWith('/v1/images/')) {
        await delay(1500);
        if (globalThis.__gagalGambar) return json({ error: { message: `Incorrect API key provided: ${auth.slice(7)}` } }, 401);
        return json({ data: [{ b64_json: (Math.random() < 0.5 ? PNG_MUKA : PNG_TALL).toString('base64') }] });
      }
    }
    if (url.host === 'beliapi.com') {
      if (url.pathname === '/v1/models') return json({ data: [{ id: 'omni-1.2' }, { id: 'nano-banana-2.1' }] });
      if (url.pathname === '/v1/generations') {
        const body = JSON.parse(init.body);
        const id = `t${++taskN}`;
        tasks.set(id, body.model?.includes('omni') ? 'video' : 'gambar');
        return json({ id });
      }
      const m = /^\/v1\/tasks\/([^/]+)(\/output)?$/.exec(url.pathname);
      if (m && !m[2]) { if (tasks.get(m[1]) === 'video' && globalThis.__lambatGerak) await delay(globalThis.__lambatGerak); if (tasks.get(m[1]) === 'video' && globalThis.__gagalGerak) return json({ status: 'failed', error: { message: 'mesin gerak menolak (uji audit)' } }); return json({ status: 'completed' }); }
      if (m && m[2]) return new Response(tasks.get(m[1]) === 'video' ? MP4_KLIP : PNG_TALL, { status: 200 });
    }
    if (url.host === 'api.apimart.ai') return json({ data: [{ id: 'gpt-image-2' }] });
    return json({ error: { message: 'diblok audit (bukan penyedia tiruan)' } }, 599);
  } finally {
    if (paid) inflight--;
  }
};

// ---------------------------------------------------------------- workspace + server
const wsRoot = path.join(SCRATCH, 'ws');
if (!(await fsp.stat(wsRoot).catch(() => null))) await core.initWorkspace(wsRoot);
for (const d of ['upl', 'rtmp', 'state']) await fsp.mkdir(path.join(SCRATCH, d), { recursive: true });
const { start } = await import(pathToFileURL(path.join(root, 'apps/server/dist/main.js')).href);
const server = await start({ MOTION_WORKSPACE: wsRoot, MOTION_PORT: '4391', MOTION_GC: 'off', MOTION_UPLOAD_TMP: path.join(SCRATCH, 'upl'), MOTION_RENDER_TMP: path.join(SCRATCH, 'rtmp'), MOTION_STATE_DIR: path.join(SCRATCH, 'state') }, (s) => log(s));
await fsp.writeFile(path.join(SCRATCH, 'token.txt'), server.app.token);
await fsp.writeFile(path.join(SCRATCH, 'pid.txt'), String(process.pid));
log(`READY port=${server.port} pid=${process.pid}`);

// tiny control channel for the driver: seed a transfer job into a project
const { createServer } = await import('node:http');
createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/seed') {
      const pid = u.searchParams.get('pid');
      const JOB = 'AYS-20261215-001';
      const jdir = core.engineJobDir(server.ws ?? (await core.openWorkspace(wsRoot)), pid, JOB);
      await fsp.mkdir(path.join(jdir, 'out', 'adegan'), { recursive: true });
      const w = (f, o) => fsp.writeFile(path.join(jdir, f), JSON.stringify(o));
      await w('status.json', { schema: 'engine-status/1', job_id: JOB, project_id: pid, mode: 'transfer', state: 'siap', tahap: 'selesai', persen: 100, pesan: '', created_at: 1, started_at: 1, finished_at: 2, exit_code: 0, alasan: null, lease_id: null });
      const ad = [1, 2].map((i) => ({ no: i, dari: (i - 1) * 3, sampai: i * 3, durasi: 3, gambar: `adegan/a${i}.png`, prompt_gambar: `Wanita berdiri di kamar, pose ${i}`, prompt_gerak: `Wanita memutar badan pelan, gerak ${i}` }));
      await w('out/transfer.json', { schema: 'engine-transfer/1', referensi: 'contoh.mp4', durasi: 6, produk: 'Set', catatan: '', adegan: ad });
      for (const i of [1, 2]) await fsp.copyFile(path.join(FIX, 'a1.png'), path.join(jdir, 'out', 'adegan', `a${i}.png`));
      const wsx = await core.openWorkspace(wsRoot);
      const imp = await new core.StorageService(wsx).importMedia({ sourcePath: path.join(FIX, 'contoh.mp4'), scope: { kind: 'project', project_id: pid }, display_name: 'contoh.mp4', actor: 'user' });
      await w('refs.json', { refs: { $sumber: { media_id: imp.media.media_id, version_id: imp.version.version_id } } });
      res.end(JSON.stringify({ job: JOB }));
      return;
    }
    if (u.pathname === '/gerak') { globalThis.__gagalGerak = u.searchParams.get('gagal') === '1'; globalThis.__lambatGerak = Number(u.searchParams.get('lambat') ?? 0); res.end('ok'); return; }
    if (u.pathname === '/stat') { res.end(JSON.stringify({ maxInflight })); return; }
    if (u.pathname === '/gagal') { globalThis.__gagalGambar = u.searchParams.get('on') === '1'; res.end('ok'); return; }
    if (u.pathname === '/stop') { res.end('bye'); await server.stop(); process.exit(0); }
    res.statusCode = 404; res.end();
  } catch (e) { res.statusCode = 500; res.end(String(e && e.stack)); }
}).listen(4392, '127.0.0.1');
