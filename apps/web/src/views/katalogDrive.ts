import type { KatalogProduk } from '../api';

/** Bagian api yang dipakai untuk mengambil katalog dari folder Google Drive (supaya bisa diuji dengan api palsu). */
export interface DriveApi {
  driveFolder: (link: string) => Promise<{ folder_id: string; files: { id: string; name: string; jenis: string }[] }>;
  importDriveLink: (link: string, scope: { kind: 'shared' }) => Promise<{ media_id: string; version: { version_id: string } }>;
}

/** Nama warna dari nama file foto: buang akhiran, nomor urut di depan, dan garis bawah. */
export function namaWarnaDariFile(nama: string): string {
  return nama.replace(/\.[^.]+$/, '').replace(/^\s*\d+\s*[.)_-]?\s*/, '').replace(/[_-]+/g, ' ');
}

/** id unik dari nama (a-z0-9 dan strip), diberi nomor kalau sudah dipakai. */
export type BuatId = (nama: string, pakai: Set<string>) => string;

/**
 * Folder Google Drive: 1 subfolder = 1 produk, 1 foto = 1 warna (aturan sama dengan unggah folder).
 * Folder tanpa subfolder dilempar sebagai galat berbahasa Indonesia. Subfolder tanpa foto dilewati.
 * Produk dengan nama sama (tanpa membedakan huruf besar kecil) ditambah warnanya, bukan digandakan.
 */
export async function katalogDariDrive(
  api: DriveApi,
  link: string,
  sekarang: KatalogProduk[],
  idUnik: BuatId,
  tebakJenis: (nama: string) => 'atasan' | 'bawahan',
  progres: (teks: string) => void = () => undefined,
): Promise<{ produk: KatalogProduk[]; baru: number }> {
  const root = await api.driveFolder(link);
  const subs = root.files.filter((f) => f.jenis === 'folder');
  if (!subs.length) throw new Error('Folder ini tidak punya subfolder produk. Untuk 1 produk saja, pakai "＋ Tambah produk" dan isi kolom link folder.');
  const next = structuredClone(sekarang);
  let baru = 0;
  let ada = false;
  for (const [i, sub] of subs.entries()) {
    progres(`Membuka subfolder ${i + 1}/${subs.length}: ${sub.name}`);
    const r = await api.driveFolder(`https://drive.google.com/drive/folders/${sub.id}`);
    const foto = r.files.filter((f) => f.jenis === 'gambar');
    if (!foto.length) continue;
    ada = true;
    let p = next.find((x) => x.nama.toLowerCase() === sub.name.trim().toLowerCase());
    if (!p) {
      p = { id: idUnik(sub.name, new Set(next.map((x) => x.id))), nama: sub.name.trim(), jenis: tebakJenis(sub.name), deskripsi: '', warna: [] };
      next.push(p);
      baru += 1;
    }
    for (const [j, f] of foto.entries()) {
      progres(`${sub.name}: mengambil foto ${j + 1}/${foto.length}`);
      const up = await api.importDriveLink(`https://drive.google.com/file/d/${f.id}/view`, { kind: 'shared' });
      if (p.warna.some((w) => w.ref.version_id === up.version.version_id)) continue;
      const nm = namaWarnaDariFile(f.name) || `Warna ${p.warna.length + 1}`;
      p.warna.push({ id: idUnik(nm, new Set(p.warna.map((w) => w.id))), nama: nm, ref: { media_id: up.media_id, version_id: up.version.version_id } });
    }
  }
  if (!ada) throw new Error('Tidak ada foto di subfolder mana pun. Pastikan tiap subfolder berisi foto produk (png / jpg / webp).');
  return { produk: next, baru };
}
