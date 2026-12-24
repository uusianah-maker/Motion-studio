import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api, BrandKit, TemplateItem, TemplateLogo } from '../api';
import { TEMPLATE_LOGO_LABEL, ringkasTemplate } from '../../../../packages/core/dist/storage/templateTeks.js';
import { PenutupPicker, penutupOptions } from './PenutupPicker';
import { pesanGalat } from './batchTeks';
import { Langkah } from './BatchBagian';

/**
 * Langkah "Template" di Batch Remix (17 Des, keputusan owner; satu langkah di kartu utama): satu pilihan logo merek + video penutup
 * untuk SEMUA varian penyusunan berikutnya. Klik kartu = isiannya ikut; ubah pilihan di bawahnya =
 * "pilihan sendiri" yang bisa disimpan jadi template. Template buatan tim tersimpan per merek di server.
 * Semua kalimat bahasa sehari-hari.
 */

const URUT_LOGO: TemplateLogo[] = ['tidak', 'sepanjang', 'hingga_footage', 'akhir', 'sepanjang_akhir'];
const KET_BAWAAN: Record<string, string> = { 'bawaan-logo-akhir': 'penutup logo merek', 'bawaan-logo-sepanjang': 'logo kecil di pojok', 'bawaan-polos': 'tanpa logo, tanpa penutup' };
export const TEMPLATE_AWAL_ID = 'bawaan-logo-akhir';

export interface PilihanTemplate {
  logo: TemplateLogo;
  /** Video penutup (null = tanpa video penutup). */
  penutup: { media_id: string; version_id: string } | null;
}
const samaPenutup = (a: PilihanTemplate['penutup'], b: PilihanTemplate['penutup']) => (a?.version_id ?? null) === (b?.version_id ?? null);
const dariItem = (t: TemplateItem): PilihanTemplate => ({ logo: t.logo, penutup: t.penutup });

/** Template yang isinya sama persis dengan pilihan sekarang (yang diklik lebih dulu menang). */
export function templateCocok(daftar: TemplateItem[], p: PilihanTemplate | null, pilihId: string | null): TemplateItem | null {
  if (!p) return null;
  const cocok = daftar.filter((t) => t.logo === p.logo && samaPenutup(t.penutup, p.penutup));
  return cocok.find((t) => t.id === pilihId) ?? cocok[0] ?? null;
}

/** Gambar kecil sederhana: layar video -> layar penutup. */
export function ContohHasil({ logo, penutup, kode }: { logo: TemplateLogo; penutup: boolean; kode: string }) {
  const kecilPenutup = logo === 'sepanjang' || logo === 'sepanjang_akhir';
  const kecil = kecilPenutup || logo === 'hingga_footage';
  const besar = logo === 'akhir' || logo === 'sepanjang_akhir';
  const layarAkhir = penutup || besar;
  const nama = kode || 'LOGO';
  return (
    <div className="tplContoh" aria-label="Contoh hasil">
      <div className="tplLayar" aria-label="Layar video">
        {kecil && <span className="tplLogoKecil">{nama}</span>}
        <span className="tplLayarKet">video</span>
      </div>
      {layarAkhir && (
        <>
          <span className="tplPanah" aria-hidden="true">
            →
          </span>
          <div className={`tplLayar ${penutup ? 'gelap' : ''}`} aria-label="Layar penutup">
            {kecilPenutup && <span className="tplLogoKecil">{nama}</span>}
            {besar && <span className="tplLogoBesar">{nama}</span>}
            <span className="tplLayarKet">{penutup ? 'penutup' : '2 detik terakhir'}</span>
          </div>
        </>
      )}
    </div>
  );
}

export function BatchTemplate({
  api,
  brand,
  jumlah,
  value,
  onChange,
  onAktif,
  disabled = false,
  nomor = 3,
}: {
  api: Api;
  brand: BrandKit | null;
  /** Jumlah varian yang akan disusun (null = isian belum sah). */
  jumlah: number | null;
  value: PilihanTemplate | null;
  onChange: (p: PilihanTemplate | null) => void;
  /** Template yang isinya sama dengan pilihan sekarang (null = pilihan sendiri). */
  onAktif: (t: TemplateItem | null) => void;
  disabled?: boolean;
  /** Nomor langkah di kartu utama. */
  nomor?: number;
}) {
  const brandId = brand?.brand_id ?? '';
  const [daftar, setDaftar] = useState<TemplateItem[] | null>(null);
  const [terakhir, setTerakhir] = useState<string | null>(null);
  const [galat, setGalat] = useState<unknown>(null);
  const [pilihId, setPilihId] = useState<string | null>(null);
  const [peringatan, setPeringatan] = useState<string | null>(null);
  const [simpanBuka, setSimpanBuka] = useState(false);
  /** Lipatan "Atur logo & penutup": tertutup bawaan, terbuka sendiri saat "+ Simpan jadi template" diklik. */
  const [aturBuka, setAturBuka] = useState(false);
  const [nama, setNama] = useState('');
  const [sibuk, setSibuk] = useState(false);
  const [catatan, setCatatan] = useState<{ teks: string; batal?: () => Promise<void> } | null>(null);
  const muatUntuk = useRef('');
  const opsi = penutupOptions(brand);
  const adaOpsi = (v: string | null) => v === null || opsi.some((o) => o.value === v);

  /** Terapkan isi sebuah template; video penutup yang sudah hilang diganti "tanpa" dan diberi tahu. */
  const pilih = useCallback(
    (t: TemplateItem) => {
      const p = dariItem(t);
      const hilang = t.penutup_hilang || !adaOpsi(p.penutup?.version_id ?? null);
      setPilihId(t.id);
      setPeringatan(hilang ? `Video penutup untuk template "${t.nama}" sudah tidak ada. Pilih video penutup lain di bawah.` : null);
      onChange(hilang ? { ...p, penutup: null } : p);
    },
    [onChange, brand],
  );

  const muat = useCallback(async () => {
    if (!brandId) return null;
    try {
      const r = await api.templateDaftar(brandId);
      if (muatUntuk.current !== brandId) return null;
      setDaftar(r.daftar);
      setTerakhir(r.terakhir);
      setGalat(null);
      return r;
    } catch (e) {
      if (muatUntuk.current === brandId) setGalat(e);
      return null;
    }
  }, [api, brandId]);

  // Ganti merek: muat daftarnya, lalu pilih yang terakhir dipakai (atau "Logo di akhir").
  useEffect(() => {
    muatUntuk.current = brandId;
    setDaftar(null);
    setTerakhir(null);
    setPilihId(null);
    setPeringatan(null);
    setCatatan(null);
    setSimpanBuka(false);
    setAturBuka(false);
    // Merek berganti: pilihan merek lama tidak boleh ikut terkirim (juga bila daftar merek baru gagal dimuat).
    onChange(null);
    onAktif(null);
    if (!brandId) return;
    void muat().then((r) => {
      if (!r) return;
      const t = r.daftar.find((x) => x.id === r.terakhir) ?? r.daftar.find((x) => x.id === TEMPLATE_AWAL_ID) ?? r.daftar[0];
      if (t) pilih(t);
    });
  }, [brandId, muat]);

  // "Mulai dari awal" (atau awal halaman) mengosongkan pilihan: pilih lagi yang terakhir dipakai.
  useEffect(() => {
    if (value || !daftar) return;
    const t = daftar.find((x) => x.id === terakhir) ?? daftar.find((x) => x.id === TEMPLATE_AWAL_ID) ?? daftar[0];
    if (t) pilih(t);
  }, [value, daftar]);

  const aktif = daftar ? templateCocok(daftar, value, pilihId) : null;
  useEffect(() => {
    onAktif(aktif);
  }, [aktif?.id, aktif?.nama]);
  const ubah = (p: Partial<PilihanTemplate>) => {
    if (!value) return;
    setPeringatan(null);
    onChange({ ...value, ...p });
  };

  const simpan = async () => {
    if (!value || !brandId) return;
    const n = nama.replace(/\s+/g, ' ').trim();
    if (!n) {
      setGalat(new Error('Tulis nama template dulu.'));
      return;
    }
    setSibuk(true);
    setGalat(null);
    setCatatan(null);
    try {
      const r = await api.templateSimpan(brandId, { nama: n, logo: value.logo, penutup: value.penutup });
      setDaftar(r.daftar);
      setTerakhir(r.terakhir);
      setPilihId(r.id);
      setSimpanBuka(false);
      setNama('');
      setCatatan({ teks: `Template "${n}" disimpan. Semua anggota tim bisa memakainya.` });
    } catch (e) {
      setGalat(e);
    } finally {
      setSibuk(false);
    }
  };

  const hapus = async (t: TemplateItem) => {
    setSibuk(true);
    setGalat(null);
    setCatatan(null);
    try {
      const r = await api.templateHapus(brandId, t.id);
      setDaftar(r.daftar);
      setTerakhir(r.terakhir);
      const pilihan = pilihId === t.id;
      if (pilihId === t.id) setPilihId(null);
      setCatatan({
        teks: `Template "${t.nama}" dihapus.`,
        batal: async () => {
          const b = await api.templateSimpan(brandId, { nama: t.nama, logo: t.logo, penutup: t.penutup });
          setDaftar(b.daftar);
          setTerakhir(b.terakhir);
          if (pilihan) setPilihId(b.id);
          setCatatan({ teks: `Template "${t.nama}" dikembalikan.` });
        },
      });
    } catch (e) {
      setGalat(e);
    } finally {
      setSibuk(false);
    }
  };
  const batalkan = async () => {
    const b = catatan?.batal;
    if (!b) return;
    setSibuk(true);
    setGalat(null);
    try {
      await b();
    } catch (e) {
      setGalat(e);
    } finally {
      setSibuk(false);
    }
  };

  const nilaiPenutup = value?.penutup && adaOpsi(value.penutup.version_id) ? value.penutup.version_id : 'none';
  const adaPenutup = !!value?.penutup;
  const nonaktif = disabled || sibuk;
  return (
    <div role="group" aria-label="Template">
      <Langkah no={nomor} judul="Pilih template (logo dan video penutup)">
        {!!galat && (
          <div className="notice err small" role="alert">
            {pesanGalat(galat)}
          </div>
        )}
        {!daftar && !galat && (
          <div className="muted small" role="status">
            Memuat template…
          </div>
        )}
        {daftar && (
          <>
            <div className="tplBaris" role="radiogroup" aria-label="Pilih template">
              {daftar.map((t) => (
                <div key={t.id} className={`tplKartu ${aktif?.id === t.id ? 'aktif' : ''}`}>
                  <button className="tplPilih" role="radio" aria-checked={aktif?.id === t.id} disabled={nonaktif} onClick={() => pilih(t)}>
                    <b>{t.nama}</b>
                    <span className="muted small">{t.bawaan ? (KET_BAWAAN[t.id] ?? 'bawaan') : 'template buatan tim'}</span>
                  </button>
                  {!t.bawaan && (
                    <button className="tplHapus" aria-label={`Hapus template ${t.nama}`} title="Hapus template ini (bisa dibatalkan)" disabled={nonaktif} onClick={() => void hapus(t)}>
                      ✕
                    </button>
                  )}
                </div>
              ))}
              <button
                className="tplKartu tambah"
                disabled={nonaktif || !value}
                aria-expanded={simpanBuka}
                onClick={() => {
                  // Form simpan ada di lipatan "Atur logo & penutup": lipatannya ikut terbuka.
                  setSimpanBuka((b) => !b);
                  setAturBuka(true);
                }}
              >
                <b>+ Simpan jadi template</b>
                <span className="muted small">dari pilihan di “Atur logo &amp; penutup”</span>
              </button>
            </div>
            {value && (
              <p className="small" style={{ margin: '0 0 6px' }} aria-label="Penjelasan contoh hasil">
                Hasilnya: {ringkasTemplate(value.logo, adaPenutup)}
              </p>
            )}
            {peringatan && (
              <div className="notice warn small" role="alert">
                {peringatan}
              </div>
            )}
            {catatan && (
              <div className="muted small" role="status" aria-label="Catatan template">
                {catatan.teks}{' '}
                {catatan.batal && (
                  <button className="btn small" disabled={sibuk} onClick={() => void batalkan()}>
                    Batalkan
                  </button>
                )}
              </div>
            )}
            {value && !aktif && <p className="muted small" style={{ margin: '4px 0 0' }}>Ini pilihan sendiri; klik “+ Simpan jadi template” kalau mau dipakai lagi.</p>}

            <details className="lipatan" open={aturBuka} onToggle={(e) => setAturBuka((e.currentTarget as HTMLDetailsElement).open)}>
              <summary className="small">Atur logo &amp; penutup</summary>
              {simpanBuka && (
                <form
                  className="row wrap tplSimpan"
                  style={{ gap: 8, alignItems: 'center' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void simpan();
                  }}
                >
                  <input aria-label="Nama template" value={nama} maxLength={40} placeholder="Nama template (maks 40 huruf)" autoFocus onChange={(e) => setNama(e.target.value)} />
                  <button className="btn small primary" type="submit" disabled={nonaktif || !nama.trim()}>
                    {sibuk ? 'Menyimpan…' : 'Simpan'}
                  </button>
                  <button className="btn small" type="button" disabled={sibuk} onClick={() => setSimpanBuka(false)}>
                    Batal
                  </button>
                </form>
              )}
              {value && (
                <>
                  <div className="inspFull tplBagian">
                    <span className="tplJudul">Logo merek</span>
                    <div className="tplPil" role="radiogroup" aria-label="Logo merek">
                      {URUT_LOGO.map((l) => (
                        <button key={l} className={`tplPil1 ${value.logo === l ? 'aktif' : ''}`} role="radio" aria-checked={value.logo === l} disabled={nonaktif} onClick={() => ubah({ logo: l })}>
                          {TEMPLATE_LOGO_LABEL[l]}
                        </button>
                      ))}
                    </div>
                    {!brand?.logo && value.logo !== 'tidak' && <span className="muted small">Merek ini belum punya file logo (atur di Brand), jadi logo belum akan tampil.</span>}
                  </div>
                  <div className="inspFull tplBagian">
                    <span className="tplJudul">Video penutup (diputar di akhir)</span>
                    <PenutupPicker
                      api={api}
                      kit={brand}
                      value={nilaiPenutup}
                      allowDefault={false}
                      allowNone
                      allowUpload={false}
                      labelNone="Tanpa video penutup"
                      onChange={(v, o) => ubah({ penutup: v === 'none' || !o ? null : o.ref })}
                    />
                    {value.penutup && brand?.outro && <span className="muted small">Penutup diputar selama {brand.outro.detik} detik (sesuai durasi penutup di menu Brand), walau videonya lebih panjang.</span>}
                    <span className="muted small">{opsi.length ? 'Penutup baru ditambahkan di menu Brand → Aset (kategori Penutup).' : 'Merek ini belum punya video penutup. Tambahkan di menu Brand → Aset (kategori Penutup).'}</span>
                  </div>
                  <div className="inspFull tplBagian">
                    <span className="tplJudul">Contoh hasil</span>
                    <div className="tplHasil">
                      <ContohHasil logo={value.logo} penutup={adaPenutup} kode={brand?.kode ?? ''} />
                    </div>
                  </div>
                  <div className="tplCatatan" role="note" aria-label="Catatan template">
                    ✓ {jumlah ? `Template ini dipakai untuk ${jumlah} varian berikutnya.` : 'Template ini dipakai untuk semua varian berikutnya.'}
                  </div>
                </>
              )}
            </details>
          </>
        )}
      </Langkah>
    </div>
  );
}
