import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { runFfmpeg } from './ffmpeg.js';
import { LAYOUT, type Workspace } from './workspace.js';

/**
 * Owner 28 Des: product pickers loaded the full catalogue photos (tens of MB) to show 54 px boxes.
 * A small copy per media version is made on first use and kept in the metadata folder.
 */
export const FOTO_KECIL_SISI = 240;
const FOTO = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export const fotoKecilPath = (ws: Workspace, versionId: string): string => path.join(ws.root, LAYOUT.meta, 'foto-kecil', `${versionId}.jpg`);

const ada = (p: string) => fsp.stat(p).then((s) => s.isFile() && s.size > 0, () => false);
const jalan = new Map<string, Promise<boolean>>();
// The server is shared: a freshly opened catalogue makes its copies two at a time, not all at once.
let aktif = 0;
const antre: (() => void)[] = [];
async function bergiliran<T>(fn: () => Promise<T>): Promise<T> {
  while (aktif >= 2) await new Promise<void>((r) => antre.push(r));
  aktif += 1;
  try {
    return await fn();
  } finally {
    aktif -= 1;
    antre.shift()?.();
  }
}

/** True when the small copy exists. False (not a photo, or FFmpeg failed) means: show the original. */
export function ensureFotoKecil(ws: Workspace, versionId: string, rel: string): Promise<boolean> {
  if (!FOTO.has(path.extname(rel).toLowerCase())) return Promise.resolve(false);
  const out = fotoKecilPath(ws, versionId);
  let p = jalan.get(out);
  if (!p) {
    p = (async () => {
      if (await ada(out)) return true;
      return bergiliran(async () => {
        const dir = path.dirname(out);
        const tmp = path.join(dir, `.${versionId}.tmp.jpg`);
        try {
          await fsp.mkdir(dir, { recursive: true });
          // Transparent product cut-outs go on white, the same as the box they are shown in.
          const vf = `scale='min(${FOTO_KECIL_SISI},iw)':'min(${FOTO_KECIL_SISI},ih)':force_original_aspect_ratio=decrease,format=rgba,split[a][b];[b]drawbox=c=white:t=fill:replace=1[w];[w][a]overlay,format=yuvj420p`;
          await runFfmpeg(['-y', '-i', path.join(ws.root, rel), '-vf', vf, '-frames:v', '1', '-q:v', '4', tmp], { cwd: dir });
          await fsp.rename(tmp, out);
          return true;
        } catch {
          await fsp.rm(tmp, { force: true }).catch(() => undefined);
          return false;
        }
      });
    })().finally(() => jalan.delete(out));
    jalan.set(out, p);
  }
  return p;
}
