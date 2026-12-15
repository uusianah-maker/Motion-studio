// PK-6: bahan bersama untuk uji ujung ke ujung Beat Spot "ganti baju ikut video contoh".
// Isi: salin bahan uji ke folder sementara (bahan asli HANYA dibaca), workspace UJI SALINAN, AI palsu
// (gambar + teks, tanpa biaya), server Motion Studio dari kode di worktree dengan mesin worktree.
import { execFileSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
export const WORK = path.resolve(process.env.UJI_DIR || 'C:/VIBE-hotfix/uji-beatspot-pola');
export const LIVE = 'D:/VIBECODING/Motion Studio Workspace';
export const ENGINE_CODE = process.env.MOTION_ENGINE_CODE || 'C:/VIBE-hotfix/rm-beatspot-pola';
export const ENGINE_PY = process.env.MOTION_ENGINE_PYTHON || 'D:/VIBECODING/remotion/.venv/Scripts/python.exe';
// Data mesin = folder sementara di WORK; alat bersama (venv Python, hanya DIBACA) lewat sambungan folder WORK/tools,
// karena server hanya meneruskan env tertentu ke mesin dan mesin mencari alat di <data>/../tools.
export const ENGINE_DATA = path.join(WORK, 'mesin', 'data');
export const TOOLS_ASAL = process.env.MOTION_TOOLS_DIR || 'D:/VIBECODING/tools';
export const FFMPEG = process.env.MOTION_FFMPEG || 'ffmpeg';
export const core = await import(pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href);
export const { start } = await import(pathToFileURL(path.join(root, 'apps/server/dist/main.js')).href);

const INPUT = `${LIVE}/PROJECTS/p-36dddf579dfb/01_INPUT`;
export const BAHAN_ASAL = {
  contoh: `${INPUT}/m_c6b54a35b60b04f5/v_4d0582e87fbf8ba4.mp4`,
  footage: [
    ['konten-ai-1.mp4', `${INPUT}/m_32a831106652a93c/v_d02752fbc0efbe8c.mp4`],
    ['DJI_0023.mp4', `${INPUT}/m_180f0e44c366843a/v_e03cf01735d8b3b8.mp4`],
    ['IMG_0799.mov', `${INPUT}/m_7afbfec5025bfc6e/v_daf6f98cf805b438.mov`],
    ['IMG_0795.mov', `${INPUT}/m_4e2f6cf3e40ea796/v_739ed3efc4b8803f.mov`],
  ],
  brandId: 'b-4ceebfba66a0',
};

export const exists = (p) => fsp.access(p).then(() => true, () => false);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (fn, ms = 10000, step = 200) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await fn()) return true;
    } catch {
      /* belum siap */
    }
    await sleep(step);
  }
  return false;
};
export const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });

/** Pencatat hasil: tiap pemeriksaan = satu baris {id, ok, detail}. */
export function pencatat() {
  const results = [];
  const check = (id, ok, detail = '') => {
    results.push({ id, ok: !!ok, detail: String(detail).slice(0, 600) });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` — ${String(detail).slice(0, 300)}` : ''}`);
    return !!ok;
  };
  return { results, check };
}

/** Siapkan folder data mesin sementara + sambungan folder alat (hanya baca). */
export async function siapkanMesin() {
  await fsp.mkdir(ENGINE_DATA, { recursive: true });
  const tools = path.join(WORK, 'mesin', 'tools');
  if (!(await exists(tools))) execFileSync('cmd', ['/c', 'mklink', '/J', tools.replace(/\//g, '\\'), TOOLS_ASAL.replace(/\//g, '\\')], { windowsHide: true, stdio: 'ignore' });
  return { data: ENGINE_DATA, tools };
}

/**
 * Bersihkan folder kerja uji dengan aman: sambungan (junction) folder alat diputus DULU (rmdir hanya melepas sambungan,
 * isi folder alat live tidak tersentuh), baru sisanya dihapus. Jangan pernah `rm -rf` folder uji langsung.
 */
export async function bersihkanKerja(dir = WORK) {
  const tools = path.join(dir, 'mesin', 'tools');
  if (await exists(tools)) await fsp.rmdir(tools); // junction: melepas sambungan saja
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 });
}

/** Salin bahan dari workspace live (baca saja) ke WORK/bahan. Sekali saja: berkas yang sudah ada dipakai lagi. */
export async function salinBahan() {
  const dir = path.join(WORK, 'bahan');
  await fsp.mkdir(path.join(dir, 'foto'), { recursive: true });
  const salin = async (dari, ke) => {
    if (!(await exists(ke))) await fsp.copyFile(dari, ke);
    return ke;
  };
  const out = { contoh: await salin(BAHAN_ASAL.contoh, path.join(dir, 'video-contoh.mp4')), footage: [] };
  for (const [nama, dari] of BAHAN_ASAL.footage) out.footage.push(await salin(dari, path.join(dir, nama)));
  const brand = JSON.parse(await fsp.readFile(`${LIVE}/.motionstudio/brands/${BAHAN_ASAL.brandId}.json`, 'utf8'));
  const refPath = (ref) => {
    const m = `${LIVE}/SHARED_MEDIA/${ref.media_id}`;
    return fsp.readdir(m).then((f) => `${m}/${f.find((x) => x.startsWith(ref.version_id))}`);
  };
  out.logo = await salin(await refPath(brand.logo.ref), path.join(dir, 'logo.png'));
  out.penutup = await salin(await refPath(brand.outro.ref), path.join(dir, 'ending2.mp4'));
  out.brandLive = brand;
  const kat = JSON.parse(await fsp.readFile(`${LIVE}/.motionstudio/katalog/${BAHAN_ASAL.brandId}.json`, 'utf8'));
  out.katalog = [];
  for (const p of kat.produk) {
    const warna = [];
    for (const w of p.warna) {
      const src = await refPath(w.ref);
      warna.push({ id: w.id, nama: w.nama, file: await salin(src, path.join(dir, 'foto', `${p.id}-${w.id}${path.extname(src)}`)) });
    }
    out.katalog.push({ id: p.id, nama: p.nama, jenis: p.jenis, deskripsi: p.deskripsi ?? '', warna });
  }
  return out;
}

/**
 * Workspace uji BARU (salinan bahan): Brand Kit Aysilla (logo kanan atas 18 %, penutup ending2.mp4 diisi 2 dtk),
 * footage latihan + video contoh sebagai media bersama, foto katalog. Katalog diisi lewat API server (revisi 0).
 */
export async function buatWorkspace(bahan, nama = 'ws') {
  const wsRoot = path.join(WORK, nama);
  await fsp.rm(wsRoot, { recursive: true, force: true, maxRetries: 5 });
  const ws = await core.initWorkspace(wsRoot);
  const svc = new core.StorageService(ws);
  const imp = async (file) => {
    const r = await svc.importMedia({ sourcePath: file, scope: { kind: 'shared' }, actor: 'user' });
    return { media_id: r.media.media_id, version_id: r.version.version_id };
  };
  const logo = await imp(bahan.logo);
  const penutup = await imp(bahan.penutup);
  await svc.createBrand({
    kit: {
      name: 'Aysilla Factory',
      kode: 'AYS',
      kosakata: ['Aysilla Factory', 'Aysilla', 'Loose Pants', 'Lucy Pants', 'kemeja'],
      logo: { ref: logo, corner: bahan.brandLive.logo.corner, size: bahan.brandLive.logo.size, opacity: 1, show: 'sepanjang' },
      outro: { ref: penutup, detik: 2 },
    },
    actor: 'user',
  });
  const brand = (await svc.listBrands())[0];
  const contoh = await imp(bahan.contoh);
  const footage = [];
  for (const f of bahan.footage) footage.push({ nama: path.basename(f), ref: await imp(f) });
  const produk = [];
  for (const p of bahan.katalog) {
    const warna = [];
    for (const w of p.warna) warna.push({ nama: w.nama, ref: await imp(w.file) });
    produk.push({ nama: p.nama, jenis: p.jenis, deskripsi: p.deskripsi, warna });
  }
  return { wsRoot, ws, svc, brandId: brand.brand_id, contoh, footage, produk, logo, penutup };
}

export async function buatProyek(ws, id, nama) {
  await core.createProject(ws, { project_id: id, name: nama });
  return id;
}

// ---------------------------------------------------------------------------------------------------------------
// AI palsu: satu server lokal yang menjawab jalur gambar (OpenAI /v1/images/edits) dan teks (OpenAI chat).
// Tidak ada panggilan keluar, tidak ada biaya. Mode teks: 'sepakat' | 'beda' | 'rusak' | 'galat'.
// ---------------------------------------------------------------------------------------------------------------
export async function mulaiAiPalsu({ tmp }) {
  await fsp.mkdir(tmp, { recursive: true });
  const state = {
    mode: 'sepakat',
    gambar: [], // {prompt, jumlah_gambar, bentuk}
    teks: [], // {jumlah_gambar}
    nomor: 0,
    asing: [], // permintaan ke jalur selain /v1/models, /v1/images/edits, /v1/chat/completions (harus kosong)
  };
  const tint = (n) => [70, -70, 80, -80, 60, -60][n % 6];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const json = (code, body, headers = {}) => {
      res.writeHead(code, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && url.pathname === '/v1/models') return json(200, { data: [{ id: 'gpt-image-1' }, { id: 'model-uji' }] });
    if (req.method === 'POST' && url.pathname === '/v1/images/edits') {
      const fd = await new Response(raw, { headers: { 'content-type': String(req.headers['content-type']) } }).formData();
      const files = fd.getAll('image[]');
      state.gambar.push({ prompt: String(fd.get('prompt') ?? ''), jumlah_gambar: files.length, size: String(fd.get('size') ?? '') });
      const n = state.nomor++;
      const inFile = path.join(tmp, `in-${n}.img`);
      const outFile = path.join(tmp, `out-${n}.png`);
      await fsp.writeFile(inFile, Buffer.from(await files[0].arrayBuffer()));
      // "Ganti baju" palsu: gambar model dari adegan itu diberi warna lain, supaya sebelum/sesudah terlihat beda.
      execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', inFile, '-vf', `hue=h=${tint(n)}:s=1.7`, '-frames:v', '1', outFile], { windowsHide: true });
      const png = await fsp.readFile(outFile);
      return json(200, { data: [{ b64_json: png.toString('base64') }] });
    }
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      const body = JSON.parse(raw.toString('utf8'));
      const user = body.messages?.[1]?.content;
      const bagian = Array.isArray(user) ? user : [{ type: 'text', text: String(user) }];
      state.teks.push({ jumlah_gambar: bagian.filter((b) => b.type === 'image_url').length });
      if (state.mode === 'galat') return json(500, { error: { message: 'galat buatan (uji AI gagal)' } });
      if (state.mode === 'rusak') return json(200, { choices: [{ message: { role: 'assistant', content: 'bukan json sama sekali' }, finish_reason: 'stop' }], usage: { prompt_tokens: 9000, completion_tokens: 20 } });
      const teks = bagian.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const sis = JSON.parse(teks).hasil_sistem;
      const alasan = (t) => (t === 'baju' ? 'baju berubah, gambar berhenti' : t === 'foot' ? 'orang dan tempat berbeda' : 'kamera bergeser, orang sama');
      const gb = sis.ganti_baju.map((t) => ({ detik: t.detik, alasan: alasan('baju') }));
      const gf = sis.ganti_footage.map((t) => ({ detik: t.detik, alasan: alasan('foot') }));
      let semu = [];
      if (state.mode === 'beda') {
        // AI berbeda pendapat: ganti baju ke-2 menurut AI 1,2 dtk lebih lambat (= 2-3 ketukan, kuning),
        // dan potongan semu dianggap ganti footage nyata (AI melihat orang beda).
        if (gb[1]) gb[1] = { ...gb[1], detik: Math.round((gb[1].detik + 1.2) * 100) / 100 };
        for (const s of sis.potongan_semu) gf.push({ detik: s.detik, alasan: 'orang beda' });
      } else {
        semu = sis.potongan_semu.map((s) => ({ detik: s.detik, alasan: alasan('semu') }));
      }
      const isi = { ganti_baju: gb, ganti_footage: gf, potongan_semu: semu, diam: sis.diam, catatan: `AI palsu (${state.mode})` };
      return json(200, { choices: [{ message: { role: 'assistant', content: JSON.stringify(isi) }, finish_reason: 'stop' }], usage: { prompt_tokens: 9000, completion_tokens: 400 } });
    }
    state.asing.push(`${req.method} ${url.pathname}`);
    return json(404, { error: { message: 'tidak ada' } });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    state,
    close: () =>
      new Promise((ok) => {
        server.closeAllConnections?.();
        server.close(() => ok());
      }),
  };
}

/** Server Motion Studio dari kode worktree; mesin dari worktree mesin; AI diarahkan ke AI palsu. */
export async function mulaiServer({ wsRoot, work = WORK, port = 0, extra = {} }) {
  const server = await start(
    {
      MOTION_WORKSPACE: wsRoot,
      MOTION_PORT: String(port),
      MOTION_GC: 'off',
      MOTION_UPLOAD_TMP: path.join(work, 'tmp'),
      MOTION_RENDER_TMP: path.join(work, 'tmp'),
      MOTION_STATE_DIR: path.join(work, 'state'),
      MOTION_ENGINE_ROOT: ENGINE_DATA,
      MOTION_ENGINE_CODE: ENGINE_CODE,
      MOTION_ENGINE_PYTHON: ENGINE_PY,
      MOTION_AI_DEV_ENDPOINTS: '1',
      ...extra,
    },
    () => undefined,
  );
  return server;
}

/** Klien API kecil (mode token lokal = owner). */
export function klien(server) {
  const base = `http://127.0.0.1:${server.port}`;
  const call = async (p, body, method) => {
    const m = method ?? (body === undefined ? 'GET' : 'POST');
    const r = await fetch(base + p, { method: m, headers: { authorization: `Bearer ${server.app.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const type = r.headers.get('content-type') ?? '';
    const json = type.includes('json') ? await r.json().catch(() => null) : { bytes: (await r.arrayBuffer()).byteLength, type };
    return { status: r.status, json };
  };
  return { call, base };
}
export const pesanGalat = (r) => (r.json?.error?.message ? String(r.json.error.message) : JSON.stringify(r.json).slice(0, 200));
export { os, path, fsp, execFileSync };
