import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { Route } from '../app.js';
import { ApiError } from '../errors.js';
import { kirimBerkas } from './simpan.js';

/**
 * Public links for Motion Control (owner 15 Des): the provider downloads the scene picture and the
 * reference clip from this server, without signing in. A link is a random 48-character code (not guessable)
 * that names one file and expires after a few hours. The list is kept in the state folder so links
 * survive a server restart (a resumed Motion Control job may still need them). Only files inside the
 * allowed folders (workspace, temp) are ever served; the file's location never appears in the link.
 */
export const TAUTAN_TTL_MS = 6 * 60 * 60_000;
const NAMA: Record<string, string> = { 'image/png': 'gambar.png', 'image/jpeg': 'gambar.jpg', 'image/webp': 'gambar.webp', 'video/mp4': 'video.mp4' };
const MIME_BOLEH = new Set(Object.keys(NAMA));
// Hex only: a route segment must start with a letter or digit (app.ts PARAM_RE), base64 could start with - or _.
const KODE_RE = /^[0-9a-f]{48}$/;
const MAKS_ENTRI = 2000;

export interface TautanPublik {
  /** Full https link, or null when the site has no public https address (local mode) or the file is not allowed. */
  buat(file: string, mime: string): Promise<string | null>;
  routes: Route[];
}

interface Entri {
  akar: number;
  rel: string;
  mime: string;
  exp: number;
}

export async function createTautanPublik(o: { stateDir: string; publicOrigin: string | null; akar: string[]; now?: () => number }): Promise<TautanPublik> {
  const now = o.now ?? Date.now;
  const akar = o.akar.map((a) => path.resolve(a));
  const fileDaftar = path.join(o.stateDir, 'mt2-publik.json');
  const daftar = new Map<string, Entri>();
  try {
    const isi = JSON.parse(await fsp.readFile(fileDaftar, 'utf8')) as Record<string, Entri>;
    for (const [k, e] of Object.entries(isi)) if (KODE_RE.test(k) && e && typeof e.rel === 'string' && typeof e.akar === 'number' && MIME_BOLEH.has(e.mime) && e.exp > now()) daftar.set(k, e);
  } catch {
    /* no list yet */
  }
  let simpan = Promise.resolve();
  const tulis = () => {
    simpan = simpan.then(async () => {
      await fsp.mkdir(o.stateDir, { recursive: true });
      const tmp = `${fileDaftar}.${randomBytes(4).toString('hex')}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(Object.fromEntries(daftar)), { mode: 0o600 });
      await fsp.rename(tmp, fileDaftar);
    });
    return simpan;
  };
  const letak = (file: string): { akar: number; rel: string } | null => {
    const abs = path.resolve(file);
    for (let i = 0; i < akar.length; i++) {
      const rel = path.relative(akar[i]!, abs);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return { akar: i, rel };
    }
    return null;
  };

  return {
    async buat(file, mime) {
      if (!o.publicOrigin || !/^https:\/\//.test(o.publicOrigin)) return null;
      const l = letak(file);
      if (!MIME_BOLEH.has(mime) || !l) return null;
      for (const [k, e] of daftar) if (e.exp <= now()) daftar.delete(k);
      while (daftar.size >= MAKS_ENTRI) daftar.delete(daftar.keys().next().value!);
      const kode = randomBytes(24).toString('hex');
      daftar.set(kode, { ...l, mime, exp: now() + TAUTAN_TTL_MS });
      await tulis();
      return `${o.publicOrigin.replace(/\/$/, '')}/api/mt2/publik/${kode}/${NAMA[mime]}`;
    },
    // One route per file name: the link ends in a real file name (video.mp4 / gambar.png) for the provider.
    routes: Object.values(NAMA).map(
      (nama): Route => ({
        method: 'GET',
        path: `/api/mt2/publik/:kode/${nama}`,
        public: true, // the random code is the credential (Motion Control cannot sign in)
        handle: async ({ req, res, params }) => {
          const e = KODE_RE.test(params.kode ?? '') ? daftar.get(params.kode!) : undefined;
          if (!e || e.exp <= now() || !akar[e.akar] || NAMA[e.mime] !== nama) throw new ApiError(404, 'NOT_FOUND', 'Tautan tidak ada atau sudah kedaluwarsa');
          const abs = path.resolve(akar[e.akar]!, e.rel);
          if (!letak(abs)) throw new ApiError(404, 'NOT_FOUND', 'Tautan tidak ada atau sudah kedaluwarsa');
          return kirimBerkas(req, res, abs, e.mime);
        },
      }),
    ),
  };
}
