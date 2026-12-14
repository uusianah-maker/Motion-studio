import { useCallback, useEffect, useState } from 'react';
import type { Api, BrandKit, Katalog, KatalogProduk, Role } from '../api';
import { ErrorNotice, useBrandRev } from '../ui';
import { DRIVE } from './beatspotLib';
import { kid, parseKatalogPath, tebakJenis } from './OutfitView';
import { KatFoto } from './polaUi';

/**
 * Brand → Katalog Produk (PRD K1–K3, contoh tampilan 15 Des 2026): semua produk brand yang boleh dipakai AI untuk
 * ganti baju. Tambah produk satu-satu, unggah 1 folder (1 subfolder = 1 produk, 1 foto = 1 warna), atau ambil foto dari folder Google Drive.
 * Foto aslinya juga dipakai apa adanya, jadi detail produk tetap asli.
 */
const IMG = /\.(png|jpe?g|webp)$/i;
interface WarnaBaru {
  file: File | null;
  nama: string;
}

export function KatalogView({ api, role = 'owner', onKembali }: { api: Api; role?: Role; onKembali?: () => void }) {
  const readOnly = role === 'reviewer';
  const [brands, setBrands] = useState<BrandKit[]>([]);
  const [brandId, setBrandId] = useState('');
  const [kat, setKat] = useState<Katalog | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [form, setForm] = useState<{ jenis: 'atasan' | 'bawahan'; nama: string; deskripsi: string; warna: WarnaBaru[]; folder: string } | null>(null);
  const [driveBuka, setDriveBuka] = useState(false);
  const [driveLink, setDriveLink] = useState('');
  const [edit, setEdit] = useState<{ id: string; nama: string; jenis: 'atasan' | 'bawahan'; deskripsi: string; warna: { id: string; nama: string }[] } | null>(null);
  const [tambahWarna, setTambahWarna] = useState<{ produk: string; file: File | null; nama: string } | null>(null);

  const brandRev = useBrandRev();
  useEffect(() => {
    void api.brands().then((r) => {
      setBrands(r.brands);
      setBrandId((cur) => (cur && r.brands.some((b) => b.brand_id === cur) ? cur : r.default_id || r.brands[0]?.brand_id || ''));
    }, setError);
  }, [api, brandRev]);
  const brand = brands.find((b) => b.brand_id === brandId) ?? null;
  const muat = useCallback(() => {
    if (!brandId) return;
    void api.katalog(brandId).then(setKat, setError);
  }, [api, brandId]);
  useEffect(() => {
    setKat(null);
    muat();
  }, [muat]);

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    setInfo(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const simpan = async (next: KatalogProduk[]) => {
    if (!kat) return;
    const k = await api.saveKatalog(brandId, next, kat.revision);
    setKat(k);
  };
  const idUnik = (nama: string, pakai: Set<string>) => {
    let id = kid(nama);
    for (let n = 2; pakai.has(id); n++) id = `${kid(nama)}-${n}`;
    return id;
  };
  const sudahAda = (nama: string, kecuali?: string) => (kat?.produk ?? []).some((p) => p.id !== kecuali && p.nama.toLowerCase() === nama.trim().toLowerCase());

  const produkBaru = () =>
    act('Menyimpan produk…', async () => {
      if (!form || !kat) return;
      const nama = form.nama.trim();
      if (!nama) throw new Error('Isi nama produk.');
      if (sudahAda(nama)) throw new Error(`Produk "${nama}" sudah ada. Pakai "＋ Tambah warna" di produk itu.`);
      const warna: KatalogProduk['warna'] = [];
      const pakaiW = new Set<string>();
      const tambah = async (ref: { media_id: string; version_id: string }, wn: string) => {
        const nm = wn.trim() || `Warna ${warna.length + 1}`;
        const id = idUnik(nm, pakaiW);
        pakaiW.add(id);
        warna.push({ id, nama: nm, ref });
      };
      for (const [i, w] of form.warna.entries()) {
        if (!w.file) continue;
        setBusy(`Mengunggah foto ${i + 1}…`);
        const up = await api.importFile(w.file, { kind: 'shared' });
        await tambah({ media_id: up.media_id, version_id: up.version.version_id }, w.nama);
      }
      if (form.folder.trim()) {
        if (!DRIVE.test(form.folder.trim())) throw new Error('Itu bukan link Google Drive.');
        const r = await api.driveFolder(form.folder.trim());
        const foto = r.files.filter((f) => f.jenis === 'gambar');
        if (!foto.length) throw new Error('Folder Google Drive ini tidak berisi foto.');
        for (const [i, f] of foto.entries()) {
          setBusy(`Mengambil foto ${i + 1}/${foto.length} dari Google Drive…`);
          const up = await api.importDriveLink(`https://drive.google.com/file/d/${f.id}/view`, { kind: 'shared' });
          await tambah({ media_id: up.media_id, version_id: up.version.version_id }, f.name.replace(/\.[^.]+$/, '').replace(/^\s*\d+\s*[.)_-]?\s*/, '').replace(/[_-]+/g, ' '));
        }
      }
      if (!warna.length) throw new Error('Tambahkan sedikitnya satu foto warna.');
      const id = idUnik(nama, new Set(kat.produk.map((p) => p.id)));
      await simpan([...kat.produk, { id, nama, jenis: form.jenis, deskripsi: form.deskripsi.trim(), warna }]);
      setForm(null);
      setInfo(`Produk "${nama}" tersimpan (${warna.length} warna).`);
    });

  /** Unggah 1 folder: 1 subfolder = 1 produk, 1 foto = 1 warna. */
  const unggahFolder = (files: File[]) =>
    act('Mengunggah folder…', async () => {
      if (!kat) return;
      const img = files.filter((f) => IMG.test(f.name));
      if (!img.length) throw new Error('Folder tidak berisi foto (png / jpg / webp).');
      const next = structuredClone(kat.produk);
      let baru = 0;
      for (const [i, f] of img.entries()) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || `Produk/${f.name}`;
        const info2 = parseKatalogPath(rel);
        if (!info2) continue;
        setBusy(`Mengunggah ${i + 1}/${img.length} ${f.name}`);
        const up = await api.importFile(f, { kind: 'shared' });
        let p = next.find((x) => x.nama.toLowerCase() === info2.produk.toLowerCase());
        if (!p) {
          p = { id: idUnik(info2.produk, new Set(next.map((x) => x.id))), nama: info2.produk, jenis: tebakJenis(info2.produk), deskripsi: '', warna: [] };
          next.push(p);
          baru += 1;
        }
        const nm = info2.warna || `Warna ${p.warna.length + 1}`;
        if (!p.warna.some((w) => w.ref.version_id === up.version.version_id)) p.warna.push({ id: idUnik(nm, new Set(p.warna.map((w) => w.id))), nama: nm, ref: { media_id: up.media_id, version_id: up.version.version_id } });
      }
      await simpan(next);
      setInfo(`Katalog diperbarui: ${baru} produk baru. Cek nama warna dan jenis (atasan / bawahan) di bawah.`);
    });

  /** Folder Google Drive: aturan sama dengan unggah folder (1 subfolder = 1 produk, 1 foto = 1 warna). */
  const dariDriveFolder = () =>
    act('Membuka folder Google Drive…', async () => {
      if (!kat) return;
      const link = driveLink.trim();
      if (!DRIVE.test(link)) throw new Error('Itu bukan link Google Drive.');
      const root = await api.driveFolder(link);
      const subs = root.files.filter((f) => f.jenis === 'folder');
      if (!subs.length) throw new Error('Folder ini tidak punya subfolder produk. Untuk 1 produk saja, pakai "＋ Tambah produk" dan isi kolom link folder.');
      const next = structuredClone(kat.produk);
      let baru = 0;
      for (const [i, sub] of subs.entries()) {
        setBusy(`Membuka subfolder ${i + 1}/${subs.length}: ${sub.name}`);
        const r = await api.driveFolder(`https://drive.google.com/drive/folders/${sub.id}`);
        const foto = r.files.filter((f) => f.jenis === 'gambar');
        if (!foto.length) continue;
        let p = next.find((x) => x.nama.toLowerCase() === sub.name.trim().toLowerCase());
        if (!p) {
          p = { id: idUnik(sub.name, new Set(next.map((x) => x.id))), nama: sub.name.trim(), jenis: tebakJenis(sub.name), deskripsi: '', warna: [] };
          next.push(p);
          baru += 1;
        }
        for (const [j, f] of foto.entries()) {
          setBusy(`${sub.name}: mengambil foto ${j + 1}/${foto.length}`);
          const up = await api.importDriveLink(`https://drive.google.com/file/d/${f.id}/view`, { kind: 'shared' });
          if (p.warna.some((w) => w.ref.version_id === up.version.version_id)) continue;
          const nm = f.name.replace(/\.[^.]+$/, '').replace(/^\s*\d+\s*[.)_-]?\s*/, '').replace(/[_-]+/g, ' ') || `Warna ${p.warna.length + 1}`;
          p.warna.push({ id: idUnik(nm, new Set(p.warna.map((w) => w.id))), nama: nm, ref: { media_id: up.media_id, version_id: up.version.version_id } });
        }
      }
      await simpan(next);
      setDriveLink('');
      setDriveBuka(false);
      setInfo(`Katalog diperbarui dari Google Drive: ${baru} produk baru. Cek nama warna dan jenis (atasan / bawahan) di bawah.`);
    });

  const hapusProduk = (p: KatalogProduk) =>
    act('Menghapus produk…', async () => {
      if (!kat) return;
      if (!window.confirm(`Hapus produk "${p.nama}" (${p.warna.length} warna) dari katalog? Fotonya tetap ada di Media.`)) return;
      await simpan(kat.produk.filter((x) => x.id !== p.id));
    });
  const simpanEdit = () =>
    act('Menyimpan perubahan…', async () => {
      if (!kat || !edit) return;
      if (!edit.nama.trim()) throw new Error('Nama produk tidak boleh kosong.');
      if (sudahAda(edit.nama, edit.id)) throw new Error(`Produk "${edit.nama.trim()}" sudah ada.`);
      await simpan(kat.produk.map((p) => (p.id === edit.id ? { ...p, nama: edit.nama.trim(), jenis: edit.jenis, deskripsi: edit.deskripsi.trim(), warna: p.warna.filter((w) => edit.warna.some((e) => e.id === w.id)).map((w) => ({ ...w, nama: edit.warna.find((e) => e.id === w.id)!.nama.trim() || w.nama })) } : p)));
      setEdit(null);
    });
  const simpanTambahWarna = () =>
    act('Menyimpan warna…', async () => {
      if (!kat || !tambahWarna?.file) throw new Error('Pilih foto warnanya.');
      const p = kat.produk.find((x) => x.id === tambahWarna.produk);
      if (!p) return;
      const up = await api.importFile(tambahWarna.file, { kind: 'shared' });
      const nm = tambahWarna.nama.trim() || `Warna ${p.warna.length + 1}`;
      await simpan(kat.produk.map((x) => (x.id === p.id ? { ...x, warna: [...x.warna, { id: idUnik(nm, new Set(x.warna.map((w) => w.id))), nama: nm, ref: { media_id: up.media_id, version_id: up.version.version_id } }] } : x)));
      setTambahWarna(null);
    });

  const grup = (judul: string, jenis: 'atasan' | 'bawahan') => {
    const list = (kat?.produk ?? []).filter((p) => p.jenis === jenis);
    return (
      <div key={jenis}>
        <h3 className="bpH3">
          {judul} <span className="muted small">({list.length} produk)</span>
        </h3>
        {list.length === 0 && <div className="small muted">Belum ada produk {jenis}.</div>}
        {list.map((p) => (
          <div className="bpProd" key={p.id} data-produk={p.id}>
            <div className="bpProdH">
              <b>{p.nama}</b>
              <span className={`bpPill ${p.jenis === 'atasan' ? 'v' : 'c'}`}>{p.jenis}</span>
              <span className="small muted">{p.warna.length} warna</span>
              {p.deskripsi && <span className="small muted bpDesk">{p.deskripsi}</span>}
              <span style={{ flex: 1 }} />
              {!readOnly && (
                <>
                  <button className="btn small" disabled={!!busy} onClick={() => setEdit({ id: p.id, nama: p.nama, jenis: p.jenis, deskripsi: p.deskripsi, warna: p.warna.map((w) => ({ id: w.id, nama: w.nama })) })}>✏️ Ubah</button>
                  <button className="btn small" disabled={!!busy} onClick={() => void hapusProduk(p)}>🗑 Hapus</button>
                </>
              )}
            </div>
            {edit?.id === p.id && (
              <div className="bpForm" role="group" aria-label={`Ubah ${p.nama}`}>
                <div className="bpFormG">
                  <label className="small">Nama produk<input aria-label="Nama produk" value={edit.nama} maxLength={80} onChange={(e) => setEdit({ ...edit, nama: e.target.value })} /></label>
                  <label className="small">Jenis
                    <select aria-label="Jenis produk" value={edit.jenis} onChange={(e) => setEdit({ ...edit, jenis: e.target.value as 'atasan' | 'bawahan' })}>
                      <option value="atasan">Atasan (kemeja, kaos, blus…)</option>
                      <option value="bawahan">Bawahan (celana, rok, kulot…)</option>
                    </select>
                  </label>
                  <label className="small">Keterangan untuk AI<input aria-label="Keterangan untuk AI" value={edit.deskripsi} maxLength={300} onChange={(e) => setEdit({ ...edit, deskripsi: e.target.value })} /></label>
                </div>
                <div className="bpFormG" style={{ marginTop: 8 }}>
                  {edit.warna.map((w, i) => (
                    <div key={w.id} className="row" style={{ gap: 6 }}>
                      <input aria-label={`Nama warna ${i + 1}`} value={w.nama} maxLength={80} onChange={(e) => setEdit({ ...edit, warna: edit.warna.map((x) => (x.id === w.id ? { ...x, nama: e.target.value } : x)) })} />
                      <button className="btn small" disabled={edit.warna.length <= 1} aria-label={`Buang warna ${w.nama}`} onClick={() => setEdit({ ...edit, warna: edit.warna.filter((x) => x.id !== w.id) })}>✕</button>
                    </div>
                  ))}
                </div>
                <div className="row" style={{ marginTop: 10, gap: 8 }}>
                  <button className="btn primary" disabled={!!busy} onClick={() => void simpanEdit()}>Simpan</button>
                  <button className="btn" onClick={() => setEdit(null)}>Batal</button>
                </div>
              </div>
            )}
            <div className="bpKgrid">
              {p.warna.map((w) => (
                <div className="bpKcard" key={w.id}>
                  <KatFoto api={api} versionId={w.ref.version_id} alt={`${p.nama} ${w.nama}`} />
                  <div>{w.nama}</div>
                </div>
              ))}
              {!readOnly && (
                <label className="bpKadd" aria-label={`Tambah warna ${p.nama}`}>
                  ＋ Tambah
                  <br />
                  warna
                  <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setTambahWarna({ produk: p.id, file: f, nama: f.name.replace(/\.[^.]+$/, '').replace(/^\s*\d+\s*[.)_-]?\s*/, '').replace(/[_-]+/g, ' ') });
                    e.target.value = '';
                  }} />
                </label>
              )}
            </div>
            {tambahWarna?.produk === p.id && (
              <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }} role="group" aria-label="Tambah warna">
                <span className="small muted">{tambahWarna.file?.name}</span>
                <input aria-label="Nama warna baru" placeholder="Nama warna" value={tambahWarna.nama} maxLength={80} onChange={(e) => setTambahWarna({ ...tambahWarna, nama: e.target.value })} style={{ maxWidth: 200 }} />
                <button className="btn primary small" disabled={!!busy} onClick={() => void simpanTambahWarna()}>Simpan warna</button>
                <button className="btn small" onClick={() => setTambahWarna(null)}>Batal</button>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <>
      <header className="top">
        <h1>Brand · Katalog Produk</h1>
        <div className="spacer" />
        <span className="muted small hideNarrow">Produk yang boleh dipakai AI untuk ganti baju</span>
      </header>
      <div className="body">
        <ErrorNotice error={error} />
        <section className="card bpBoard" aria-label="Katalog Produk">
          <div className="row" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ fontSize: 16, margin: '0 0 4px' }}>
                📚 Katalog Produk ·{' '}
                <select aria-label="Brand" value={brandId} onChange={(e) => setBrandId(e.target.value)} style={{ width: 'auto', display: 'inline-block' }}>
                  {brands.map((b) => (
                    <option key={b.brand_id} value={b.brand_id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </h2>
              <p className="sub" style={{ margin: 0 }}>
                Produk yang boleh dipakai AI untuk ganti baju. Foto aslinya juga dipakai apa adanya, jadi detail produk 100% asli. {brand ? '' : 'Buat brand dulu di menu Brand.'}
              </p>
            </div>
            {onKembali && (
              <button className="btn" onClick={onKembali}>
                ← Kembali ke Beat Spot
              </button>
            )}
          </div>
          {!readOnly && (
            <div className="row" style={{ margin: '14px 0', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn primary" disabled={!kat || !!busy} onClick={() => setForm({ jenis: 'atasan', nama: '', deskripsi: '', warna: [{ file: null, nama: '' }], folder: '' })}>
                ＋ Tambah produk
              </button>
              <label className="btn">
                📁 Unggah 1 folder (1 subfolder = 1 produk, 1 foto = 1 warna)
                <input
                  aria-label="Unggah folder katalog"
                  type="file"
                  multiple
                  disabled={!kat || !!busy}
                  style={{ display: 'none' }}
                  ref={(el) => {
                    if (el) el.setAttribute('webkitdirectory', '');
                  }}
                  onChange={(e) => {
                    void unggahFolder([...(e.target.files ?? [])]);
                    e.target.value = '';
                  }}
                />
              </label>
              <button className="btn" disabled={!kat || !!busy} onClick={() => setDriveBuka((x) => !x)}>
                🔗 Dari folder Google Drive
              </button>
            </div>
          )}
          {!readOnly && driveBuka && (
            <div className="row" style={{ gap: 8, marginBottom: 12, flexWrap: 'wrap' }} role="group" aria-label="Folder Google Drive katalog">
              <input aria-label="Link folder Google Drive katalog" placeholder="https://drive.google.com/drive/folders/… (1 subfolder = 1 produk)" value={driveLink} onChange={(e) => setDriveLink(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
              <button className="btn primary" disabled={!kat || !!busy || !driveLink.trim()} onClick={() => void dariDriveFolder()}>Ambil dari folder</button>
            </div>
          )}
          {busy && <div className="small muted" role="status">{busy}</div>}
          {info && <div className="notice ok small" role="status" style={{ marginBottom: 10 }}>{info}</div>}
          {form && (
            <div className="bpForm" role="group" aria-label="Tambah produk baru">
              <b>Tambah produk baru</b>
              <div className="bpFormG" style={{ marginTop: 10 }}>
                <label className="small">Jenis
                  <select aria-label="Jenis" value={form.jenis} onChange={(e) => setForm({ ...form, jenis: e.target.value as 'atasan' | 'bawahan' })}>
                    <option value="atasan">Atasan (kemeja, kaos, blus…)</option>
                    <option value="bawahan">Bawahan (celana, rok, kulot…)</option>
                  </select>
                </label>
                <label className="small">Nama produk<input aria-label="Nama produk baru" placeholder="mis. Kemeja Linen" value={form.nama} maxLength={80} onChange={(e) => setForm({ ...form, nama: e.target.value })} /></label>
                <label className="small">Keterangan untuk AI (opsional)<input aria-label="Keterangan produk baru" placeholder="mis. lengan panjang, kerah tegak, bahan linen" value={form.deskripsi} maxLength={300} onChange={(e) => setForm({ ...form, deskripsi: e.target.value })} /></label>
              </div>
              <div className="small muted" style={{ margin: '10px 0 6px' }}>Warna (1 foto = 1 warna). Foto dengan latar polos dan produk terlihat utuh paling bagus untuk AI.</div>
              {form.warna.map((w, i) => (
                <div className="row" key={i} style={{ gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
                  <label className="bpKadd" style={{ width: 92 }}>
                    {w.file ? <span className="small" style={{ overflowWrap: 'anywhere' }}>{w.file.name}</span> : <>＋ Foto<br />warna {i + 1}</>}
                    <input aria-label={`Foto warna ${i + 1}`} type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      setForm({ ...form, warna: form.warna.map((x, j) => (j === i ? { file: f, nama: x.nama || (f ? f.name.replace(/\.[^.]+$/, '').replace(/^\s*\d+\s*[.)_-]?\s*/, '').replace(/[_-]+/g, ' ') : '') } : x)) });
                    }} />
                  </label>
                  <label className="small" style={{ width: 160 }}>Nama warna<input aria-label={`Nama warna baru ${i + 1}`} placeholder="mis. Sage" value={w.nama} maxLength={80} onChange={(e) => setForm({ ...form, warna: form.warna.map((x, j) => (j === i ? { ...x, nama: e.target.value } : x)) })} /></label>
                </div>
              ))}
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button className="btn small" disabled={form.warna.length >= 40} onClick={() => setForm({ ...form, warna: [...form.warna, { file: null, nama: '' }] })}>＋ Tambah warna lagi</button>
                <input aria-label="Link folder Google Drive foto warna" placeholder="🔗 atau link folder Google Drive (1 foto = 1 warna)" value={form.folder} onChange={(e) => setForm({ ...form, folder: e.target.value })} style={{ flex: 1, minWidth: 220 }} />
              </div>
              <div className="row" style={{ marginTop: 12, gap: 8 }}>
                <button className="btn primary" disabled={!!busy} onClick={() => void produkBaru()}>Simpan produk</button>
                <button className="btn" onClick={() => setForm(null)}>Batal</button>
              </div>
            </div>
          )}
          {!kat ? <div className="muted small">Memuat katalog…</div> : kat.produk.length === 0 && !form ? <div className="notice info small">Katalog masih kosong. Klik "＋ Tambah produk" atau unggah 1 folder foto.</div> : null}
          {kat && (
            <>
              {grup('👕 Atasan', 'atasan')}
              {grup('👖 Bawahan', 'bawahan')}
            </>
          )}
        </section>
      </div>
    </>
  );
}
