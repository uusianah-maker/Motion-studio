/**
 * Template Batch Remix (17 Des): satu pilihan "logo merek + video penutup" yang dipakai semua varian
 * satu penyusunan. Tiga template bawaan selalu ada (tidak disimpan di file, tidak bisa dihapus);
 * template buatan tim disimpan per merek di `.motionstudio/batch-template/<brand_id>.json`, jadi
 * bertahan setelah server dinyalakan ulang dan dilihat semua anggota tim. Semua peran boleh
 * membuat dan menghapus. File ini juga mengingat template terakhir yang dipakai per merek.
 *
 * Template tidak mengubah kontrak mesin: server menerapkannya ke salinan brand_kit.json milik job
 * (lihat `engine.ts` → `applyJobTemplate`) dan ke rencana tiap varian (`terapkanLogoTemplate`).
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { audit } from './audit.js';
import { type BrandKit, readBrand } from './brand.js';
import { StorageError } from './errors.js';
import { isSafeId } from './ids.js';
import { readJson, writeJsonAtomic } from './jsonStore.js';
import type { MediaRef } from './project.js';
import { loadRegistry } from './registry.js';
import { TEMPLATE_LOGO, TEMPLATE_NAMA_MAKS, type TemplateLogo, ringkasTemplate } from './templateTeks.js';
import { LAYOUT, type Workspace, withWorkspaceLock } from './workspace.js';

export const BATCH_TEMPLATE_LIMITS = { template: 30, nama: TEMPLATE_NAMA_MAKS } as const;

export interface TemplateTersimpan {
  id: string;
  nama: string;
  logo: TemplateLogo;
  penutup: MediaRef | null;
  dibuat_at: number;
}
export interface TemplateFile {
  schema: 'batch-template/1';
  brand_id: string;
  revision: number;
  updated_at: number;
  /** Id template yang terakhir dipakai untuk menyusun batch merek ini. */
  terakhir: string | null;
  template: TemplateTersimpan[];
}
/** Satu kartu template untuk layar (bawaan dan buatan tim). */
export interface TemplateItem {
  id: string;
  nama: string;
  bawaan: boolean;
  logo: TemplateLogo;
  penutup: MediaRef | null;
  /** Nama video penutup untuk tampilan; null bila tanpa video penutup. */
  nama_penutup: string | null;
  /** Video penutup sudah dihapus / dibuang ke Sampah: template ini perlu dibuat ulang. */
  penutup_hilang: boolean;
  /** Satu kalimat sehari-hari: apa yang terjadi pada video. */
  ringkas: string;
  dibuat_at: number | null;
}

export const TEMPLATE_BAWAAN = [
  { id: 'bawaan-logo-akhir', nama: 'Logo di akhir', logo: 'akhir' as const, penutup: 'merek' as const, ket: 'logo merek di penutup' },
  { id: 'bawaan-logo-sepanjang', nama: 'Logo sepanjang video', logo: 'sepanjang' as const, penutup: null, ket: 'logo kecil di pojok, tanpa penutup' },
  { id: 'bawaan-polos', nama: 'Polos', logo: 'tidak' as const, penutup: null, ket: 'tanpa logo, tanpa penutup' },
] as const;
/** Template yang dipilih bila belum ada yang diingat untuk merek ini. */
export const TEMPLATE_AWAL = 'bawaan-logo-akhir';

function bad(msg: string): never {
  throw new StorageError('EDIT_INVALID', msg);
}
const ID = /^t-[a-z0-9-]{1,40}$/;
const dir = (ws: Workspace) => path.join(ws.root, LAYOUT.meta, 'batch-template');
const file = (ws: Workspace, brandId: string) => path.join(dir(ws), `${brandId}.json`);
const kunciNama = (n: string) => n.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

function namaSah(v: unknown): string {
  if (typeof v !== 'string') return bad('Nama template wajib diisi');
  const s = [...v].map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('').replace(/\s+/g, ' ').trim();
  if (!s) bad('Nama template wajib diisi');
  if ([...s].length > BATCH_TEMPLATE_LIMITS.nama) bad(`Nama template maksimal ${BATCH_TEMPLATE_LIMITS.nama} huruf`);
  return s;
}
function refSah(x: unknown): MediaRef | null {
  if (x === null || x === undefined) return null;
  const r = x as Record<string, unknown>;
  if (typeof x !== 'object' || !isSafeId(r.media_id) || !isSafeId(r.version_id)) return bad('Video penutup tidak sah: muat ulang halaman');
  return { media_id: r.media_id, version_id: r.version_id };
}
function idDariNama(nama: string, used: Set<string>): string {
  const base = (nama.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'template').slice(0, 30);
  let id = `t-${base}`;
  for (let i = 2; used.has(id); i++) id = `t-${base}-${i}`;
  return id;
}

function validateEntry(x: unknown, i: number): TemplateTersimpan {
  const o = (x ?? {}) as Record<string, unknown>;
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new StorageError('WORKSPACE_INVALID', `template[${i}] harus objek`);
  if (typeof o.id !== 'string' || !ID.test(o.id)) throw new StorageError('WORKSPACE_INVALID', `template[${i}].id tidak sah`);
  if (!(TEMPLATE_LOGO as readonly unknown[]).includes(o.logo)) throw new StorageError('WORKSPACE_INVALID', `template[${i}].logo tidak sah`);
  if (typeof o.dibuat_at !== 'number') throw new StorageError('WORKSPACE_INVALID', `template[${i}].dibuat_at tidak sah`);
  return { id: o.id, nama: namaSah(o.nama), logo: o.logo as TemplateLogo, penutup: refSah(o.penutup), dibuat_at: o.dibuat_at };
}
function validateStored(x: unknown): TemplateFile {
  const o = (x ?? {}) as Record<string, unknown>;
  if (o.schema !== 'batch-template/1' || !isSafeId(o.brand_id) || !Number.isSafeInteger(o.revision) || typeof o.updated_at !== 'number' || !Array.isArray(o.template)) throw new StorageError('WORKSPACE_INVALID', 'file template batch tidak valid');
  if (o.template.length > BATCH_TEMPLATE_LIMITS.template) throw new StorageError('WORKSPACE_INVALID', 'terlalu banyak template');
  const ids = new Set<string>();
  const template = (o.template as unknown[]).map((t, i) => {
    const e = validateEntry(t, i);
    if (ids.has(e.id)) throw new StorageError('WORKSPACE_INVALID', 'id template kembar');
    ids.add(e.id);
    return e;
  });
  if (o.terakhir !== null && o.terakhir !== undefined && typeof o.terakhir !== 'string') throw new StorageError('WORKSPACE_INVALID', 'template terakhir tidak sah');
  return { schema: 'batch-template/1', brand_id: o.brand_id as string, revision: o.revision as number, updated_at: o.updated_at as number, terakhir: (o.terakhir as string | null | undefined) ?? null, template };
}

export async function readTemplateFile(ws: Workspace, brandId: string): Promise<TemplateFile> {
  if (!isSafeId(brandId)) bad('Merek tidak dikenal: muat ulang halaman');
  try {
    await fsp.stat(file(ws, brandId));
  } catch {
    return { schema: 'batch-template/1', brand_id: brandId, revision: 0, updated_at: 0, terakhir: null, template: [] };
  }
  return readJson(file(ws, brandId), validateStored);
}

/** Video penutup bawaan merek: penutup default Brand Kit, atau aset penutup pertama di pustaka. */
export const penutupMerek = (k: BrandKit): MediaRef | null => k.outro.ref ?? k.aset.find((a) => a.jenis === 'penutup')?.ref ?? null;

const NAMA_PENUTUP_MEREK = 'Penutup default merek';
async function item(ws: Workspace, kit: BrandKit, base: { id: string; nama: string; logo: TemplateLogo; penutup: MediaRef | null; bawaan: boolean; dibuat_at: number | null }): Promise<TemplateItem> {
  let nama_penutup: string | null = null;
  let hilang = false;
  if (base.penutup) {
    const reg = await loadRegistry(ws);
    const v = reg.versions[base.penutup.version_id];
    hilang = !v || v.media_id !== base.penutup.media_id || v.lifecycle !== 'active';
    const aset = kit.aset.find((a) => a.ref.version_id === base.penutup!.version_id);
    nama_penutup = aset ? aset.nama || aset.id : kit.outro.ref?.version_id === base.penutup.version_id ? NAMA_PENUTUP_MEREK : (v?.original_name ?? 'Video penutup');
  }
  return { ...base, nama_penutup, penutup_hilang: hilang, ringkas: ringkasTemplate(base.logo, !!base.penutup) };
}

/** Daftar kartu: tiga bawaan paling atas, lalu buatan tim (terbaru dulu). `terakhir` hanya bila template itu masih ada. */
export async function daftarTemplate(ws: Workspace, brandId: string): Promise<{ daftar: TemplateItem[]; terakhir: string | null; revision: number }> {
  const kit = await readBrand(ws, brandId);
  const f = await readTemplateFile(ws, brandId);
  const merek = penutupMerek(kit);
  const daftar: TemplateItem[] = [];
  for (const b of TEMPLATE_BAWAAN) daftar.push(await item(ws, kit, { id: b.id, nama: b.nama, logo: b.logo, penutup: b.penutup === 'merek' ? merek : null, bawaan: true, dibuat_at: null }));
  for (const t of [...f.template].sort((a, b) => b.dibuat_at - a.dibuat_at)) daftar.push(await item(ws, kit, { ...t, bawaan: false }));
  return { daftar, terakhir: f.terakhir && daftar.some((d) => d.id === f.terakhir) ? f.terakhir : null, revision: f.revision };
}

export interface SimpanTemplateInput {
  nama: unknown;
  logo: unknown;
  penutup: unknown;
}

async function cekPenutup(ws: Workspace, r: MediaRef | null): Promise<void> {
  if (!r) return;
  const reg = await loadRegistry(ws);
  const v = reg.versions[r.version_id];
  if (!v || v.media_id !== r.media_id || v.lifecycle !== 'active') bad('Video penutup tidak dikenal atau sudah dibuang');
  if (!/\.(mp4|mov|webm|png|jpe?g|webp)$/i.test(v!.original_name)) bad('Penutup harus video (MP4/MOV/WebM) atau gambar');
}

/** Simpan template baru untuk satu merek (nama unik, maksimal 30). */
export async function simpanTemplate(ws: Workspace, brandId: string, input: SimpanTemplateInput): Promise<{ id: string }> {
  if (!isSafeId(brandId)) bad('Merek tidak dikenal: muat ulang halaman');
  await readBrand(ws, brandId);
  const nama = namaSah(input.nama);
  if (!(TEMPLATE_LOGO as readonly unknown[]).includes(input.logo)) bad('Pilihan logo tidak dikenal: muat ulang halaman');
  if (input.penutup === undefined) bad('Pilih video penutup atau "Tanpa video penutup"');
  const penutup = refSah(input.penutup);
  await cekPenutup(ws, penutup);
  return withWorkspaceLock(ws, 'batchtemplate.save', async () => {
    const cur = await readTemplateFile(ws, brandId);
    if (cur.template.length >= BATCH_TEMPLATE_LIMITS.template) bad(`Maksimal ${BATCH_TEMPLATE_LIMITS.template} template per merek; hapus yang tidak dipakai dulu`);
    if (TEMPLATE_BAWAAN.some((b) => kunciNama(b.nama) === kunciNama(nama)) || cur.template.some((t) => kunciNama(t.nama) === kunciNama(nama))) bad(`Nama template "${nama}" sudah dipakai di merek ini`);
    const entri: TemplateTersimpan = { id: idDariNama(nama, new Set(cur.template.map((t) => t.id))), nama, logo: input.logo as TemplateLogo, penutup, dibuat_at: ws.clock.now() };
    const next: TemplateFile = { ...cur, revision: cur.revision + 1, updated_at: ws.clock.now(), template: [...cur.template, validateEntry(entri, cur.template.length)] };
    await fsp.mkdir(dir(ws), { recursive: true });
    await writeJsonAtomic(file(ws, brandId), next);
    await audit(ws, { op: 'batchtemplate.save', actor: 'user', outcome: 'ok', brand_id: brandId, template_id: entri.id, logo: entri.logo, penutup: !!penutup });
    return { id: entri.id };
  });
}

/** Hapus template buatan tim (bawaan tidak bisa). Yang terakhir dipakai ikut dilupakan. */
export async function hapusTemplate(ws: Workspace, brandId: string, id: string): Promise<void> {
  if (!isSafeId(brandId)) bad('Merek tidak dikenal: muat ulang halaman');
  if (TEMPLATE_BAWAAN.some((b) => b.id === id)) bad('Template bawaan tidak bisa dihapus');
  await withWorkspaceLock(ws, 'batchtemplate.save', async () => {
    const cur = await readTemplateFile(ws, brandId);
    if (!cur.template.some((t) => t.id === id)) throw new StorageError('NOT_FOUND', 'Template tidak ditemukan (mungkin sudah dihapus orang lain)', { id });
    const next: TemplateFile = { ...cur, revision: cur.revision + 1, updated_at: ws.clock.now(), terakhir: cur.terakhir === id ? null : cur.terakhir, template: cur.template.filter((t) => t.id !== id) };
    await writeJsonAtomic(file(ws, brandId), next);
    await audit(ws, { op: 'batchtemplate.hapus', actor: 'user', outcome: 'ok', brand_id: brandId, template_id: id });
  });
}

/** Ingat template yang baru dipakai (bawaan atau buatan tim) untuk merek ini; id yang tidak ada ditolak. */
export async function ingatTemplateTerakhir(ws: Workspace, brandId: string, id: unknown): Promise<void> {
  if (!isSafeId(brandId)) bad('Merek tidak dikenal: muat ulang halaman');
  await readBrand(ws, brandId);
  if (typeof id !== 'string' || id.length > 60) bad('Template tidak dikenal: muat ulang halaman');
  await withWorkspaceLock(ws, 'batchtemplate.save', async () => {
    const cur = await readTemplateFile(ws, brandId);
    if (!TEMPLATE_BAWAAN.some((b) => b.id === id) && !cur.template.some((t) => t.id === id)) throw new StorageError('NOT_FOUND', 'Template tidak ditemukan', { id });
    if (cur.terakhir === id) return;
    await fsp.mkdir(dir(ws), { recursive: true });
    await writeJsonAtomic(file(ws, brandId), { ...cur, updated_at: ws.clock.now(), terakhir: id });
  });
}
