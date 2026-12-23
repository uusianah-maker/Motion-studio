import type { SessionUser } from './auth.js';
import { parseAllowlist } from './auth.js';

/**
 * U7 roles (was X10), enforced HERE on every request — the UI only hides what a role cannot do.
 *  - owner:    everything, incl. Brand Kit, AI providers & budget, permanent delete.
 *  - editor:   edit projects, upload, render, run the engine, comment. Cannot approve a whole project (Lulus).
 *  - reviewer: read everything, comment, approve / ask for revision. Cannot edit.
 *  - Batch Remix (owner, 16 Des): no tiers. Every role may decide / approve batch variants and render them.
 * Local URL-token mode (one person on this PC) is always the owner. With Google login and no role
 * lists configured every allowed account stays owner (behaviour before U7); once any list is set,
 * an allowed account that is in none of them is a reviewer (least privilege).
 */
export type Role = 'owner' | 'editor' | 'reviewer';
export const ROLES: readonly Role[] = ['owner', 'editor', 'reviewer'];
export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', editor: 'Editor', reviewer: 'Reviewer' };

const ALL: readonly Role[] = ROLES;
const EDIT: readonly Role[] = ['owner', 'editor'];
const APPROVE: readonly Role[] = ['owner', 'reviewer'];
const OWNER: readonly Role[] = ['owner'];

/** First match wins; `path` is the route TEMPLATE (with `:params`), never the raw URL. */
const RULES: { method: RegExp; path: RegExp; roles: readonly Role[] }[] = [
  // AI spending and prompts are the owner's (the editor's Copilot only needs the mode in /providers).
  { method: /./, path: /^\/api\/ai\/(usage|log)$/, roles: OWNER },
  // R12a: AI gambar settings (provider, key hint, budget) are the owner's, reading them too.
  { method: /./, path: /^\/api\/ai\/gambar(\/|$)/, roles: OWNER },
  // Motion Transfer v2 key slots (provider, key hint, prices), reading them too.
  { method: /./, path: /^\/api\/ai\/mt2-slot(\/|$)/, roles: OWNER },
  // Halaman Tim: who may sign in, and with which role, is the owner's (reading it too).
  { method: /./, path: /^\/api\/team(\/|$)/, roles: OWNER },
  { method: /^(GET|HEAD)$/, path: /./, roles: ALL },
  { method: /./, path: /^\/api\/auth\/logout$/, roles: ALL },
  // Owner-only administration.
  { method: /./, path: /^\/api\/brands?(\/|$)/, roles: OWNER },
  { method: /./, path: /^\/api\/ai\//, roles: OWNER },
  // Owner 23 Des: proyek yang sudah di Trash boleh dihapus permanen oleh semua peran (handler menolak Reviewer selain fitur batch).
  { method: /^POST$/, path: /^\/api\/purge\/projects$/, roles: ALL },
  { method: /./, path: /^\/api\/purge\//, roles: OWNER },
  // Footage backup folders: adding one and verifying it (hashing, read-only) are the owner's.
  { method: /./, path: /^\/api\/backup(\/|$)/, roles: OWNER },
  // Review: comments by anyone, decisions by approvers.
  { method: /./, path: /^\/api\/projects\/:project_id\/comments(\/|$)/, roles: ALL },
  { method: /./, path: /^\/api\/projects\/:project_id\/review$/, roles: APPROVE },
  // Keputusan owner 16 Des: Batch Remix tanpa tingkatan. Memilih/menyetujui varian batch dan
  // merendernya boleh semua peran (Editor, Reviewer, Owner); aturan "render hanya varian disetujui" tetap.
  { method: /./, path: /^\/api\/projects\/:project_id\/variant-approval$/, roles: ALL },
  { method: /./, path: /^\/api\/projects\/:project_id\/engine\/jobs\/:job_id\/batch\/decide$/, roles: ALL },
  // Template Batch Remix (17 Des): membuat, menghapus, dan mengingat template terakhir boleh semua peran (tanpa tingkatan).
  { method: /./, path: /^\/api\/batch-template\/:brand_id(\/|$)/, roles: ALL },
  // Render: terbuka untuk semua peran; handler menolak Reviewer bila proyeknya bukan varian Batch Remix (fitur batch). Varian tetap wajib disetujui dulu.
  { method: /./, path: /^\/api\/projects\/:project_id\/(variants\/)?render$/, roles: ALL },
  // Render di komputer sendiri: tiap orang hanya melihat dan melepas komputernya sendiri.
  { method: /./, path: /^\/api\/render-lokal(\/|$)/, roles: ALL },
  // Batalkan render: semua peran (handler menolak Reviewer bila proyeknya bukan varian Batch Remix).
  { method: /^POST$/, path: /^\/api\/render\/jobs\/:job_id\/cancel$/, roles: ALL },
  // Batalkan Susun dan atur potongan yang dikecualikan: semua peran (handler menolak Reviewer untuk job selain batch).
  { method: /^POST$/, path: /^\/api\/projects\/:project_id\/engine\/jobs\/:job_id\/cancel$/, roles: ALL },
  { method: /^POST$/, path: /^\/api\/engine\/batches\/:batch\/kecualikan$/, roles: ALL },
  // Halaman Batch membuat proyek fitur batch lalu mengisi merek-nya sebelum Susun; semua peran boleh (handler menolak Reviewer untuk fitur lain / isian lain).
  { method: /^POST$/, path: /^\/api\/projects$/, roles: ALL },
  { method: /^POST$/, path: /^\/api\/projects\/:project_id\/meta$/, roles: ALL },
  // Tanda klaim pada potongan: semua peran (keputusan owner 16 Des, tanpa tingkatan).
  { method: /^POST$/, path: /^\/api\/engine\/batches\/:batch\/tag$/, roles: ALL },
  // Riwayat batch (Sembunyikan / Hapus / Pulihkan): semua peran untuk proyek fitur batch; handler menolak Reviewer untuk fitur lain.
  { method: /^POST$/, path: /^\/api\/projects\/:project_id\/hapus$/, roles: ALL },
  { method: /^POST$/, path: /^\/api\/trash\/projects\/:project_id\/restore$/, roles: ALL },
  // Unggah video bahan ke proyek fitur batch (langkah awal halaman Batch): semua peran; handler menolak Reviewer untuk tujuan lain.
  { method: /^POST$/, path: /^\/api\/media\/import$/, roles: ALL },
  // Susun (mesin): semua peran boleh untuk mode batch (termasuk "Hak pakai jelas"); mode lain ditolak di handler untuk Reviewer.
  { method: /^POST$/, path: /^\/api\/projects\/:project_id\/engine\/jobs$/, roles: ALL },
  // Everything else that changes something: editors and the owner.
  { method: /./, path: /./, roles: EDIT },
];

export function allowedRoles(method: string, routePath: string): readonly Role[] {
  return RULES.find((r) => r.method.test(method) && r.path.test(routePath))!.roles;
}

export interface RoleLists {
  owner: string[];
  editor: string[];
  reviewer: string[];
}

/** Read MOTION_OWNER_EMAILS / MOTION_EDITOR_EMAILS / MOTION_REVIEWER_EMAILS (Google mode only). */
export function parseRoleLists(env: NodeJS.ProcessEnv, allowed: string[]): RoleLists | null {
  const lists: RoleLists = {
    owner: env.MOTION_OWNER_EMAILS?.trim() ? parseAllowlist(env.MOTION_OWNER_EMAILS) : [],
    editor: env.MOTION_EDITOR_EMAILS?.trim() ? parseAllowlist(env.MOTION_EDITOR_EMAILS) : [],
    reviewer: env.MOTION_REVIEWER_EMAILS?.trim() ? parseAllowlist(env.MOTION_REVIEWER_EMAILS) : [],
  };
  const all = [...lists.owner, ...lists.editor, ...lists.reviewer];
  if (!all.length) return null;
  const allow = new Set(allowed.map((e) => e.toLowerCase()));
  const outside = all.filter((e) => !allow.has(e));
  if (outside.length) throw new Error(`Email peran harus ada di MOTION_ALLOWED_EMAILS: ${outside.join(', ')}`);
  const dup = all.filter((e, i) => all.indexOf(e) !== i);
  if (dup.length) throw new Error(`Satu email hanya boleh satu peran: ${[...new Set(dup)].join(', ')}`);
  if (!lists.owner.length) throw new Error('MOTION_OWNER_EMAILS wajib diisi bila peran dipakai (minimal satu owner)');
  return lists;
}

export function roleResolver(lists: RoleLists | null): (user: SessionUser | null) => Role {
  return (user) => {
    if (!user || !lists) return 'owner';
    const e = user.email.toLowerCase();
    if (lists.owner.includes(e)) return 'owner';
    if (lists.editor.includes(e)) return 'editor';
    return 'reviewer';
  };
}

/** Halaman Tim: role from the CURRENT team list (re-read on every request). Not listed = reviewer. */
export function teamRoleResolver(roleOf: (email: string) => Role | null): (user: SessionUser | null) => Role {
  return (user) => (user ? (roleOf(user.email) ?? 'reviewer') : 'owner');
}
