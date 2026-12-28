import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { audit } from './audit.js';
import { type Holder, buildIndex, holdersOf } from './deps.js';
import { isBatchName } from './engine.js';
import { withFsRetry } from './jsonStore.js';
import { StorageError } from './errors.js';
import { guard } from './guard.js';
import { isSafeId } from './ids.js';
import { isInside, resolveInside } from './paths.js';
import type { Actor } from './permissions.js';
import type { ProjectManifest } from './project.js';
import { PURGE_PHRASE } from './purge.js';
import { loadRegistry, saveRegistry } from './registry.js';
import { LAYOUT, type Workspace, listProjectIds, projectRel, readProject, withWorkspaceLock } from './workspace.js';

/**
 * Hapus permanen proyek (owner, 23 Des): a project already in Trash is removed from disk with the
 * media that belongs to it, so the workspace stays small. A person, or autoPurge.ts after TRASH_HARI days; never AI.
 *
 * Kept: shared media (it ages into Trash by itself once unused), Brand Kit, catalogue, and every
 * file another project still uses — then that project is refused with the reason, nothing is guessed.
 *
 * Crash safety: the project folder first moves (one rename) to `.trash/_proyek/<id>`; only then the
 * registry forgets its media and the bytes go. A leftover from an interrupted run is finished by the
 * next call.
 */
const PARKIR = `${LAYOUT.trash}/_proyek`;

export interface PurgeProjectsResult {
  dihapus: string[];
  ditolak: { project_id: string; name: string; alasan: string }[];
  bahan_dihapus: string[];
  freed_bytes: number;
}

async function folderSize(dir: string): Promise<number> {
  let n = 0;
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) n += await folderSize(p);
    else if (e.isFile()) n += (await fsp.lstat(p).catch(() => null))?.size ?? 0;
  }
  return n;
}

export const projectSize = async (ws: Workspace, projectId: string): Promise<number> => folderSize(await resolveInside(ws.root, projectRel(projectId)));

/** Read-only files (locked originals) cannot be removed on Windows until they are writable. */
async function removeTree(dir: string): Promise<void> {
  const open = async (d: string): Promise<void> => {
    for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await open(p);
      else if (e.isFile()) await fsp.chmod(p, 0o666).catch(() => undefined);
    }
  };
  await open(dir);
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** Footage batches named by a project's engine jobs; `running` = one of them is not settled yet. */
async function engineJobs(ws: Workspace, projectId: string): Promise<{ made: Set<string>; used: Set<string>; running: boolean; unreadable: boolean }> {
  const out = { made: new Set<string>(), used: new Set<string>(), running: false, unreadable: false };
  const dir = await resolveInside(ws.root, `${projectRel(projectId)}/06_ENGINE`, { allowMissing: true });
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue;
    const read = async (f: string) => {
      const text = await fsp.readFile(path.join(dir, e.name, f), 'utf8').catch(() => null);
      if (text === null) return null;
      try {
        return JSON.parse(text) as Record<string, unknown>;
      } catch {
        out.unreadable = true;
        return null;
      }
    };
    const job = await read('job.json');
    for (const b of [job?.batch, job?.vo_batch]) if (isBatchName(b)) out.used.add(b);
    if (job?.mode === 'pisah' && isBatchName(job.batch)) out.made.add(job.batch);
    const state = (await read('status.json'))?.state;
    if (state === 'menunggu' || state === 'berjalan') out.running = true;
  }
  return out;
}

async function forgetMedia(ws: Workspace, projectId: string): Promise<void> {
  const reg = await loadRegistry(ws);
  const mine = new Set(Object.values(reg.media).filter((m) => m.scope.kind === 'project' && m.scope.project_id === projectId).map((m) => m.media_id));
  if (!mine.size) return;
  const gone = Object.values(reg.versions).filter((v) => mine.has(v.media_id));
  for (const v of gone) delete reg.versions[v.version_id];
  for (const id of mine) delete reg.media[id];
  await saveRegistry(ws, reg);
  for (const v of gone) {
    // Its own bytes in Trash (a version that aged out before the project was deleted).
    if (v.trash) {
      for (const rel of [v.rel_path, v.trash.manifest_rel_path]) {
        const f = await ws.blobs.resolve(rel, ['trash'], { allowMissing: true }).catch(() => null);
        if (f) await ws.blobs.remove(f, { missingOk: true });
      }
    }
    await fsp.rm(path.join(ws.root, LAYOUT.meta, 'proxy', `${v.version_id}.mp4`), { force: true }).catch(() => undefined);
    await fsp.rm(path.join(ws.root, LAYOUT.meta, 'foto-kecil', `${v.version_id}.jpg`), { force: true }).catch(() => undefined);
    await fsp.rm(path.join(ws.root, LAYOUT.meta, 'visuals', `${v.version_id}.json`), { force: true }).catch(() => undefined);
  }
}

/** Finish what an interrupted run left behind (folder already moved out of PROJECTS). */
async function finishParked(ws: Workspace): Promise<number> {
  const dir = await resolveInside(ws.root, PARKIR, { allowMissing: true });
  const live = new Set(await listProjectIds(ws));
  let freed = 0;
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || !isSafeId(e.name)) continue;
    if (!live.has(e.name)) await forgetMedia(ws, e.name);
    const p = path.join(dir, e.name);
    freed += await folderSize(p);
    await removeTree(p);
  }
  return freed;
}

export async function purgeProjects(ws: Workspace, input: { project_ids: string[]; typed_phrase: string; actor: Actor; engineRoot?: string; otomatis?: boolean }): Promise<PurgeProjectsResult> {
  await guard(ws, input.actor, input.otomatis ? 'auto_purge' : 'purge', { project_ids: input.project_ids, step: 'project' });
  if (input.typed_phrase !== PURGE_PHRASE) throw new StorageError('FORBIDDEN', `Ketik ${PURGE_PHRASE} untuk melanjutkan`);
  const ids = [...new Set(input.project_ids)];
  if (!ids.length) throw new StorageError('PRECONDITION', 'Pilih minimal satu proyek');
  return withWorkspaceLock(ws, 'purgeProjects', async () => {
    const result: PurgeProjectsResult = { dihapus: [], ditolak: [], bahan_dihapus: [], freed_bytes: await finishParked(ws) };
    const idx = await buildIndex(ws);
    if (!idx.ok) throw new StorageError('INDEX_INVALID', 'Ada data proyek yang tidak terbaca, jadi penghapusan ditahan. Buka halaman Storage untuk melihatnya.', { errors: idx.errors.slice(0, 5) });
    const reg = await loadRegistry(ws);
    const plan = new Map<string, ProjectManifest>();
    const batches = new Set<string>();
    const tolak = (id: string, name: string, alasan: string) => result.ditolak.push({ project_id: id, name, alasan });
    for (const id of ids) {
      const m = await readProject(ws, id);
      const jobs = await engineJobs(ws, id);
      if (!m.dihapus) tolak(id, m.name, 'Belum ada di Trash. Hapus dulu dari daftar Edit.');
      else if (jobs.running) tolak(id, m.name, 'Masih ada pekerjaan mesin yang berjalan.');
      else plan.set(id, m);
    }
    // A file of this project used elsewhere refuses the project; that can free or hold others, so repeat.
    for (let changed = true; changed; ) {
      changed = false;
      for (const [id, m] of [...plan]) {
        const mine = Object.values(reg.versions).filter((v) => {
          const s = reg.media[v.media_id]?.scope;
          return s?.kind === 'project' && s.project_id === id;
        });
        const luar = mine.flatMap((v) => holdersOf(idx.index, v.version_id)).find((h: Holder) => h.kind !== 'project' || !plan.has(h.project_id));
        const jaga = mine.find((v) => v.keep || v.pin || v.legal_hold);
        const alasan = jaga
          ? `Videonya ditandai jangan dihapus (${jaga.original_name}).`
          : !luar
            ? null
            : luar.kind === 'project'
              ? `Videonya masih dipakai proyek "${(await readProject(ws, luar.project_id)).name}".`
              : luar.kind === 'brand'
                ? 'Videonya masih dipakai halaman Brand.'
                : 'Videonya sedang dipakai pekerjaan yang berjalan.';
        if (!alasan) continue;
        tolak(id, m.name, alasan);
        plan.delete(id);
        changed = true;
      }
    }
    for (const id of plan.keys()) for (const b of (await engineJobs(ws, id)).made) batches.add(b);

    for (const [id, m] of plan) {
      const from = await resolveInside(ws.root, projectRel(id));
      const size = await folderSize(from);
      await audit(ws, { op: 'purge.project', actor: input.actor, outcome: 'info', phase: 'started', project_id: id, name: m.name, size });
      const parkir = await resolveInside(ws.root, PARKIR, { allowMissing: true });
      await fsp.mkdir(parkir, { recursive: true });
      try {
        await withFsRetry(() => fsp.rename(from, path.join(parkir, id)));
      } catch {
        tolak(id, m.name, 'Filenya sedang dibuka program lain. Coba lagi sebentar lagi.');
        await audit(ws, { op: 'purge.project', actor: input.actor, outcome: 'blocked', project_id: id, reason: 'IN_USE' });
        continue;
      }
      await forgetMedia(ws, id);
      result.dihapus.push(id);
      // A locked file now only delays the disk space: the next run finishes it.
      await removeTree(path.join(parkir, id)).then(() => (result.freed_bytes += size), () => undefined);
      await audit(ws, { op: 'purge.project', actor: input.actor, outcome: 'ok', phase: 'done', project_id: id, name: m.name, size });
    }

    if (input.engineRoot && result.dihapus.length && batches.size) {
      // The engine's own copies of the uploaded footage, only when no remaining project names them.
      const kept = new Set<string>();
      let ragu = false;
      for (const id of await listProjectIds(ws)) {
        const j = await engineJobs(ws, id);
        ragu ||= j.unreadable;
        for (const b of [...j.used, ...j.made]) kept.add(b);
      }
      const root = await fsp.realpath(input.engineRoot).catch(() => null);
      for (const b of root && !ragu ? batches : []) {
        if (kept.has(b)) continue;
        let ada = false;
        for (const sub of ['1-upload', '2-dipisah']) {
          const parent = await fsp.realpath(path.join(root!, 'konten', sub)).catch(() => null);
          const dir = parent && (await fsp.realpath(path.join(parent, b)).catch(() => null));
          if (!parent || !dir || !isInside(root!, parent) || path.dirname(dir) !== parent) continue;
          const size = await folderSize(dir);
          await removeTree(dir).then(() => ((ada = true), (result.freed_bytes += size)), () => undefined);
        }
        if (ada) result.bahan_dihapus.push(b);
      }
      await audit(ws, { op: 'purge.footage', actor: input.actor, outcome: 'ok', batches: result.bahan_dihapus });
    }
    return result;
  });
}
