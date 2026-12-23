// Motion Render: program kecil di komputer Windows anggota tim. Mengambil tugas render miliknya sendiri dari
// Motion Studio, menjalankan FFmpeg di komputer ini, lalu mengirim hasilnya. Hanya memanggil keluar (HTTPS);
// tidak membuka pintu apa pun di komputer ini. Tanpa pustaka tambahan (Node 22).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, promises as fsp } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VERSI = 1;
const SIMPAN_MAKS = 20 * 1024 ** 3;
const SIMPAN_HARI = 14;
const tidur = (ms) => new Promise((r) => setTimeout(r, ms));
const NAMA = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/;
const KUNCI = /^[0-9a-f]{64}$/;

export class GagalServer extends Error {
  constructor(status, pesan) {
    super(pesan);
    this.status = status;
  }
}

/** Tugas dari server diperiksa lagi: hanya nama berkas biasa, tidak pernah alamat di komputer ini atau internet. */
export function periksaTugas(t) {
  if (!t || typeof t.id !== 'string' || !NAMA.test(t.id) || !Array.isArray(t.args) || !Array.isArray(t.berkas)) throw new Error('Tugas tidak dikenal');
  for (const b of t.berkas) {
    if (typeof b.nama !== 'string' || !NAMA.test(b.nama) || b.nama.includes('..') || !Number.isSafeInteger(b.size) || b.size < 0) throw new Error('Nama berkas tugas tidak wajar');
    if (b.kunci !== undefined && !KUNCI.test(b.kunci)) throw new Error('Kunci berkas tidak wajar');
  }
  const nama = new Set(t.berkas.map((b) => b.nama));
  let lavfi = false;
  t.args.forEach((a, i) => {
    if (t.args[i - 1] === '-f') lavfi = a === 'lavfi';
    if (typeof a !== 'string' || a.includes('..') || /^[\\/]/.test(a) || /^[a-z]:[\\/]/i.test(a) || /[a-z]{2,}:\/\//i.test(a)) throw new Error('Perintah tugas tidak wajar');
    if (t.args[i - 1] === '-i') {
      if (!lavfi && !nama.has(a)) throw new Error('Perintah memakai berkas yang tidak dikirim');
      lavfi = false;
    }
  });
  if (t.args.at(-1) !== 'out.mp4') throw new Error('Perintah tidak menghasilkan video');
  return t;
}

export function buatAgen({ server, token, ffmpeg, kerja, log = console.log, jeda = 4000 }) {
  const asal = new URL(server);
  const mod = asal.protocol === 'https:' ? https : http;
  const agent = new mod.Agent({ keepAlive: true });

  function minta(method, p, { json, headers = {}, badan, tangkap } = {}) {
    return new Promise((resolve, reject) => {
      const isi = json === undefined ? null : Buffer.from(JSON.stringify(json));
      const r = mod.request(new URL(p, asal), { method, agent, headers: { ...(token ? { 'x-motion-render': token } : {}), ...(isi ? { 'content-type': 'application/json', 'content-length': isi.length } : {}), ...headers } }, (res) => {
        if (tangkap && res.statusCode < 300) return tangkap(res).then(resolve, reject);
        const c = [];
        res.on('data', (d) => c.push(d));
        res.on('error', reject);
        res.on('end', () => {
          let j = null;
          try {
            j = JSON.parse(Buffer.concat(c).toString('utf8'));
          } catch {
            /* bukan JSON (misalnya halaman galat pintu situs) */
          }
          if (res.statusCode >= 300 || !j) return reject(new GagalServer(res.statusCode, j?.error?.message ?? `Server menjawab ${res.statusCode}`));
          resolve(j);
        });
      });
      r.setTimeout(90_000, () => r.destroy(new Error('Server tidak menjawab')));
      r.on('error', reject);
      if (badan) pipeline(badan(), r).catch(reject);
      else r.end(isi ?? undefined);
    });
  }

  /** Unduh satu berkas; kalau putus, lanjut dari byte terakhir. */
  async function unduh(id, n, b, tujuan) {
    const part = `${tujuan}.part`;
    await fsp.rm(part, { force: true });
    for (let coba = 0; ; coba++) {
      const ada = (await fsp.stat(part).catch(() => null))?.size ?? 0;
      if (ada === b.size && (b.size > 0 || coba > 0)) break;
      try {
        await minta('GET', `/api/render-lokal/agen/tugas/${id}/berkas/${n}`, {
          headers: ada ? { range: `bytes=${ada}-` } : {},
          tangkap: (res) => pipeline(res, createWriteStream(part, { flags: res.statusCode === 206 ? 'a' : 'w' })),
        });
        if (b.size === 0) break;
      } catch (e) {
        if (e instanceof GagalServer || coba >= 6) throw e;
        await tidur(1000 * (coba + 1));
      }
      if (coba >= 12) throw new Error(`Berkas ${b.nama} tidak lengkap`);
    }
    await fsp.rename(part, tujuan);
  }

  async function bersihkanSimpanan(dir) {
    const isi = [];
    for (const f of await fsp.readdir(dir).catch(() => [])) {
      const st = await fsp.stat(path.join(dir, f)).catch(() => null);
      if (st?.isFile()) isi.push({ f: path.join(dir, f), size: st.size, t: st.mtimeMs });
    }
    isi.sort((a, b) => b.t - a.t);
    let total = 0;
    for (const x of isi) {
      total += x.size;
      if (total > SIMPAN_MAKS || Date.now() - x.t > SIMPAN_HARI * 86_400_000) await fsp.rm(x.f, { force: true }).catch(() => undefined);
    }
  }

  async function sidik(f) {
    const h = createHash('sha256');
    for await (const c of createReadStream(f)) h.update(c);
    return h.digest('hex');
  }

  async function kerjakan(t) {
    periksaTugas(t);
    const simpanan = path.join(kerja, 'bahan');
    const dir = path.join(kerja, 'tugas', t.id);
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(dir, { recursive: true });
    await fsp.mkdir(simpanan, { recursive: true });
    let ms = 0;
    let anak = null;
    let batal = false;
    // Tanda hidup selama unduh, render, dan kirim; jawaban 404/401 = tugas dibatalkan atau sudah dipindah.
    const denyut = setInterval(() => {
      minta('POST', `/api/render-lokal/agen/tugas/${t.id}/kemajuan`, { json: { ms } }).catch((e) => {
        if (e instanceof GagalServer && (e.status === 404 || e.status === 401)) {
          batal = true;
          anak?.kill('SIGKILL');
        }
      });
    }, jeda);
    try {
      log(`Tugas baru: ${t.nama}`);
      for (const [n, b] of t.berkas.entries()) {
        if (batal) return 'batal';
        const f = path.join(dir, b.nama);
        if (!b.kunci) {
          await unduh(t.id, n, b, f);
          continue;
        }
        const s = path.join(simpanan, b.kunci);
        if ((await fsp.stat(s).catch(() => null))?.size !== b.size) {
          log(`  Mengunduh bahan (${(b.size / 1048576).toFixed(1)} MB)`);
          await unduh(t.id, n, b, s);
        }
        await fsp.utimes(s, new Date(), new Date()).catch(() => undefined);
        await fsp.link(s, f).catch(() => fsp.copyFile(s, f));
      }
      if (batal) return 'batal';
      log('  Merender di komputer ini...');
      let galat = '';
      const kode = await new Promise((resolve, reject) => {
        anak = spawn(ffmpeg, t.args, { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        try {
          os.setPriority(anak.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
        } catch {
          /* prioritas biasa pun tidak apa-apa */
        }
        anak.stdout.setEncoding('utf8').on('data', (d) => {
          for (const m of d.matchAll(/out_time_us=(\d+)/g)) ms = Math.floor(Number(m[1]) / 1000);
        });
        anak.stderr.setEncoding('utf8').on('data', (d) => (galat = (galat + d).slice(-1500)));
        anak.on('error', reject);
        anak.on('close', resolve);
      });
      anak = null;
      if (batal) return 'batal';
      if (kode !== 0) throw new Error(`FFmpeg gagal (kode ${kode}): ${galat.replaceAll(kerja, '').slice(-300)}`);
      const out = path.join(dir, 'out.mp4');
      const st = await fsp.stat(out);
      const h = await sidik(out);
      log(`  Mengirim hasil (${(st.size / 1048576).toFixed(1)} MB)`);
      for (let coba = 0; ; coba++) {
        try {
          await minta('PUT', `/api/render-lokal/agen/tugas/${t.id}/hasil`, { headers: { 'content-type': 'video/mp4', 'content-length': st.size, 'x-sha256': h }, badan: () => createReadStream(out) });
          break;
        } catch (e) {
          if (batal || (e instanceof GagalServer && (e.status === 404 || e.status === 401))) return 'batal';
          if (coba >= 4) throw e;
          await tidur(2000 * (coba + 1));
        }
      }
      log('  Selesai. Videonya diunduh otomatis dari halaman Motion Studio.');
      return 'selesai';
    } catch (e) {
      if (batal || (e instanceof GagalServer && (e.status === 404 || e.status === 401))) return 'batal';
      log(`  Gagal di komputer ini, dilanjutkan server: ${e.message}`);
      await minta('POST', `/api/render-lokal/agen/tugas/${t.id}/gagal`, { json: { pesan: e.message } }).catch(() => undefined);
      return 'gagal';
    } finally {
      clearInterval(denyut);
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
      await bersihkanSimpanan(simpanan);
    }
  }

  return {
    minta,
    kerjakan,
    /** Satu kali tanya ke server; mengerjakan tugasnya kalau ada. */
    async sekali() {
      const { tugas } = await minta('POST', '/api/render-lokal/agen/ambil', { json: { versi: VERSI } });
      if (!tugas) return null;
      const r = await kerjakan(tugas);
      if (r === 'batal') log('  Dibatalkan.');
      return r;
    },
    tutup: () => agent.destroy(),
  };
}

async function utama() {
  const sini = path.dirname(fileURLToPath(import.meta.url));
  const { server } = JSON.parse(await fsp.readFile(path.join(sini, 'server.json'), 'utf8'));
  const kerja = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'MotionRender');
  const ffmpeg = [path.join(sini, 'ffmpeg.exe')].find((f) => existsSync(f)) ?? 'ffmpeg';
  const fileKunci = path.join(kerja, 'kunci.json');
  await fsp.mkdir(kerja, { recursive: true });
  await fsp.rm(path.join(kerja, 'tugas'), { recursive: true, force: true }).catch(() => undefined);
  let token = await fsp.readFile(fileKunci, 'utf8').then((s) => JSON.parse(s)).then((k) => (k.server === server ? k.token : null), () => null);
  const sambung = async () => {
    console.log('Komputer ini belum disambungkan.');
    console.log(`Buka ${server} -> Render -> "Render di komputer ini" -> Buat kode.`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    for (;;) {
      const kode = (await rl.question('Ketik kodenya di sini, lalu Enter: ')).trim();
      if (!kode) continue;
      const a = buatAgen({ server, token: null, ffmpeg, kerja });
      try {
        const r = await a.minta('POST', '/api/render-lokal/agen/pasang', { json: { kode, nama: os.hostname() } });
        await fsp.writeFile(fileKunci, JSON.stringify({ server, token: r.token }), { mode: 0o600 });
        rl.close();
        return r.token;
      } catch (e) {
        console.log(e.message);
      } finally {
        a.tutup();
      }
    }
  };
  token ??= await sambung();
  let agen = buatAgen({ server, token, ffmpeg, kerja });
  console.log('Siap. Biarkan jendela ini terbuka (boleh dikecilkan) selama mau render di komputer ini.');
  for (let putus = 0; ; ) {
    try {
      await agen.sekali();
      if (putus) console.log('Tersambung lagi.');
      putus = 0;
    } catch (e) {
      if (e instanceof GagalServer && e.status === 401) {
        await fsp.rm(fileKunci, { force: true });
        agen.tutup();
        token = await sambung();
        agen = buatAgen({ server, token, ffmpeg, kerja });
        continue;
      }
      if (!putus) console.log(`Belum bisa menghubungi Motion Studio (${e.message}). Dicoba terus...`);
      putus++;
      await tidur(Math.min(30_000, 3000 * putus));
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  utama().catch((e) => {
    console.error(`Program berhenti: ${e.message}`);
    process.exitCode = 1;
  });
}
