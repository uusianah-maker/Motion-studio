import { executePurge, preparePurge, PURGE_PHRASE } from './purge.js';
import { purgeProjects } from './purgeProject.js';
import { loadRegistry } from './registry.js';
import { type Workspace, listProjectIds, readProject } from './workspace.js';

/** Owner 28 Des: anything that has sat in Trash this long is deleted for good. Restoring it restarts the count. */
export const TRASH_HARI = 7;

export interface AutoPurgeResult {
  projects: string[];
  versions: string[];
  /** Items kept because another project still uses them, they are protected, or they could not be verified. */
  held: number;
  freed_bytes: number;
}

/** Same checks as the manual buttons; only the trigger differs. One unreadable project never stops the rest. */
export async function runAutoPurge(ws: Workspace, opts: { engineRoot?: string } = {}): Promise<AutoPurgeResult> {
  const batas = ws.clock.now() - TRASH_HARI * 86_400_000;
  const out: AutoPurgeResult = { projects: [], versions: [], held: 0, freed_bytes: 0 };

  const lama: string[] = [];
  for (const id of await listProjectIds(ws)) {
    const m = await readProject(ws, id).catch(() => null);
    if (m?.dihapus && m.dihapus.at <= batas) lama.push(id);
  }
  if (lama.length) {
    const r = await purgeProjects(ws, { project_ids: lama, typed_phrase: PURGE_PHRASE, actor: 'scheduler', otomatis: true, ...(opts.engineRoot ? { engineRoot: opts.engineRoot } : {}) });
    out.projects = r.dihapus;
    out.held += r.ditolak.length;
    out.freed_bytes += r.freed_bytes;
  }

  const versions = Object.values((await loadRegistry(ws)).versions)
    .filter((v) => v.lifecycle === 'trashed' && v.trash && v.trash.trashed_at <= batas)
    .map((v) => v.version_id);
  if (versions.length) {
    const plan = await preparePurge(ws, { version_ids: versions, actor: 'scheduler', otomatis: true });
    const boleh = plan.items.filter((i) => i.purgeable);
    out.held += plan.items.length - boleh.length;
    if (boleh.length) {
      const r = await executePurge(ws, { request_id: plan.request_id, confirmation_token: plan.confirmation_token, typed_phrase: PURGE_PHRASE, actor: 'scheduler', otomatis: true });
      out.versions = r.purged;
      // The plan also named the held items; executePurge refuses those again on its own.
      out.freed_bytes += r.freed_bytes;
    }
  }
  return out;
}
