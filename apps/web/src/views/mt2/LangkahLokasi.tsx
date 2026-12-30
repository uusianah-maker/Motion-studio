import { useEffect, useState } from 'react';
import type { JenisLokasi, Mt2Lokasi, Mt2LokasiPilihan, Mt2Tugas } from '../../mt2Api';
import { DaftarTugas, GambarBlob, PerkiraanBox, TombolBerkas, useBerkala } from './pieces';
import type { Mt2Ctx } from './konteks';
import { TAB_LOKASI, aturLokasiPakai, lokasiSiap, pustakaSibuk, saringLokasi, tugasAktif } from './helpers';
import type { TabLokasi } from './helpers';

type Tile = { ghost: false; l: Mt2Lokasi } | { ghost: true; preset_id: string; nama: string; jenis: JenisLokasi };

/** Step 3: the brand's location library (tabs, tick to use, make from words, own photo, estimate before making). */
export function LangkahLokasi({ ctx }: { ctx: Mt2Ctx }) {
  const { mt2, brandId, readOnly, busy, jalankan, proyek, pustaka, preset } = ctx;
  const [tab, setTab] = useState<TabLokasi>('semua');
  const [pilihPreset, setPilihPreset] = useState<string[]>([]);
  const [rencana, setRencana] = useState<Mt2LokasiPilihan | null>(null);
  const [formTeks, setFormTeks] = useState(false);
  const [teks, setTeks] = useState({ nama: '', jenis: 'dalam' as JenisLokasi, teks: '' });
  const [formUnggah, setFormUnggah] = useState(false);
  const [unggah, setUnggah] = useState({ nama: '', jenis: 'dalam' as JenisLokasi });
  const [tugas, setTugas] = useState<Mt2Tugas[]>([]);
  const dipakai = proyek.inti.lokasi_ids;
  const daftar = pustaka?.lokasi ?? [];
  const sibuk = pustakaSibuk(daftar);

  const muatTugas = async () => {
    try {
      setTugas((await mt2.tugas({ brand_id: brandId })).filter((x) => x.sasaran.startsWith('lokasi/')));
    } catch {
      /* polling only */
    }
  };
  useEffect(() => {
    void muatTugas();
  }, [brandId]);
  useBerkala(async () => {
    await ctx.muatLokasi();
    await muatTugas();
  }, sibuk || tugasAktif(tugas));

  const ghost: Tile[] = preset.filter((p) => !daftar.some((l) => l.preset_id === p.preset_id)).map((p) => ({ ghost: true, preset_id: p.preset_id, nama: p.nama, jenis: p.jenis }));
  const semua: Tile[] = [...daftar.map((l): Tile => ({ ghost: false, l })), ...ghost];
  const tampil = saringLokasi(
    semua.map((t) => ({ t, jenis: t.ghost ? t.jenis : t.l.jenis, favorit: t.ghost ? false : t.l.favorit })),
    tab,
  ).map((x) => x.t);
  const pakai = dipakai.filter((id) => daftar.some((l) => l.lokasi_id === id));

  const toggle = async (l: Mt2Lokasi) => {
    if (readOnly || !lokasiSiap(l)) return;
    const p = await jalankan(() => mt2.proyekAtur(ctx.projectId, { expected_revision: proyek.inti.revision, lokasi_ids: aturLokasiPakai(dipakai, l.lokasi_id, !dipakai.includes(l.lokasi_id)) }));
    if (p) {
      ctx.setProyek(p);
      // the library's "dipakai" count lives on the server: reload it, or the delete button keeps its old state
      await ctx.muatLokasi();
    }
  };
  const mulaiBuat = (p: Mt2LokasiPilihan) => setRencana(p);
  const rev = pustaka?.revision ?? 0;
  const ubah = async (fn: () => Promise<unknown>, ok?: string) => {
    await jalankan(fn, ok);
    await ctx.muatLokasi();
  };

  return (
    <>
      <h2>Lokasi / latar</h2>
      <p className="lead">Mesin menyiapkan pustaka lokasi sekali untuk brand ini. Centang yang mau dipakai, tiap lokasi jadi variasi video.</p>
      <div className="mt2Tabs" role="tablist" aria-label="Jenis lokasi">
        {TAB_LOKASI.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`mt2TabBtn${tab === t.id ? ' on' : ''}`} onClick={() => setTab(t.id)}>
            {t.teks}
          </button>
        ))}
      </div>
      <div className="mt2Grid g5" aria-label="Pustaka lokasi">
        {tampil.map((t) =>
          t.ghost ? (
            <button key={t.preset_id} className={`mt2Tile mt2Loc mt2Ghost${pilihPreset.includes(t.preset_id) ? ' mt2Chk' : ''}`} disabled={readOnly} aria-pressed={pilihPreset.includes(t.preset_id)} onClick={() => setPilihPreset((s) => (s.includes(t.preset_id) ? s.filter((x) => x !== t.preset_id) : [...s, t.preset_id]))}>
              <span>
                <span className="mt2E">＋</span>
                {t.nama}
                <br />
                <span className="mt2Meta">{t.jenis} ruangan · belum dibuat</span>
              </span>
            </button>
          ) : (
            <div key={t.l.lokasi_id} className={`mt2Tile mt2Loc${dipakai.includes(t.l.lokasi_id) ? ' mt2Chk' : lokasiSiap(t.l) ? ' mt2Off' : ''}`} data-lokasi={t.l.lokasi_id}>
              <button className="mt2LocBtn" disabled={readOnly || !lokasiSiap(t.l) || busy} aria-pressed={dipakai.includes(t.l.lokasi_id)} aria-label={`Pakai lokasi ${t.l.nama}`} onClick={() => void toggle(t.l)}>
                <GambarBlob muat={() => mt2.lokasiGambar(brandId, t.l.lokasi_id)} muatAsli={() => mt2.lokasiGambar(brandId, t.l.lokasi_id, 'asli')} versi={t.l.gambar.versi} aktif={lokasiSiap(t.l)} alt={`Lokasi ${t.l.nama}`} kosong={t.l.gambar.status === 'gagal' ? (t.l.gambar.alasan ?? 'gagal') : t.l.gambar.status === 'kosong' ? 'belum dibuat' : 'dibuat…'} />
              </button>
              <span className="mt2Cap">
                {t.l.favorit ? '⭐ ' : ''}
                {t.l.nama} · {t.l.jenis}
              </span>
              {!readOnly && (
                <span className="mt2Re">
                  <button className="mt2Mini" aria-label={`${t.l.favorit ? 'Lepas bintang' : 'Beri bintang'} ${t.l.nama}`} onClick={() => void ubah(() => mt2.lokasiAtur(brandId, t.l.lokasi_id, rev, { favorit: !t.l.favorit }))}>
                    {t.l.favorit ? '★' : '☆'}
                  </button>
                  {t.l.asal !== 'upload' && (
                    <button className="mt2Mini" aria-label={`Buat ulang ${t.l.nama}`} disabled={busy || sibuk} onClick={() => mulaiBuat({ ulang_ids: [t.l.lokasi_id] })}>
                      ↻
                    </button>
                  )}
                  <TombolBerkas teks="⬆" aria={`Ganti foto ${t.l.nama}`} disabled={busy} onPilih={(f) => void ubah(() => mt2.lokasiGanti(brandId, t.l.lokasi_id, f))} />
                  <button
                    className="mt2Mini"
                    aria-label={`Hapus ${t.l.nama}`}
                    disabled={busy || dipakai.includes(t.l.lokasi_id) || (t.l.dipakai ?? 0) > 0}
                    title={dipakai.includes(t.l.lokasi_id) || (t.l.dipakai ?? 0) > 0 ? 'Sudah dipakai proyek, tidak bisa dihapus' : undefined}
                    onClick={() => window.confirm(`Hapus lokasi "${t.l.nama}" dari pustaka?`) && void ubah(() => mt2.lokasiHapus(brandId, t.l.lokasi_id, rev))}>
                    ✕
                  </button>
                </span>
              )}
            </div>
          ),
        )}
        {tampil.length === 0 && <p className="mt2Meta">Belum ada lokasi di tab ini.</p>}
      </div>

      {!readOnly && (
        <div className="row wrap mt2Gap">
          {pilihPreset.length > 0 && (
            <button className="btn primary small" disabled={busy || sibuk} onClick={() => mulaiBuat({ preset_ids: pilihPreset })}>
              Siapkan {pilihPreset.length} lokasi terpilih
            </button>
          )}
          {ghost.length > 0 && (
            <button className="btn small" disabled={busy || sibuk} onClick={() => mulaiBuat({ preset_ids: ghost.filter((g) => g.ghost).map((g) => (g.ghost ? g.preset_id : '')) })}>
              Siapkan semua lokasi bawaan ({ghost.length})
            </button>
          )}
          <button className="btn small" onClick={() => setFormTeks((v) => !v)}>
            ✨ Buatkan lokasi baru dari teks
          </button>
          <button className="btn small" onClick={() => setFormUnggah((v) => !v)}>
            ⬆ Upload foto lokasi sendiri
          </button>
          <span className="mt2Meta">{pakai.length} lokasi dipilih untuk proyek ini</span>
        </div>
      )}
      {formTeks && !readOnly && (
        <div className="card mt2Form">
          <label className="mt2Field">
            Nama lokasi
            <input aria-label="Nama lokasi dari teks" value={teks.nama} maxLength={60} onChange={(e) => setTeks({ ...teks, nama: e.target.value })} />
          </label>
          <label className="mt2Field">
            Jenis
            <select aria-label="Jenis lokasi dari teks" value={teks.jenis} onChange={(e) => setTeks({ ...teks, jenis: e.target.value as JenisLokasi })}>
              <option value="dalam">Dalam ruangan</option>
              <option value="luar">Luar ruangan</option>
            </select>
          </label>
          <label className="mt2Field mt2Full">
            Ceritakan tempatnya
            <input aria-label="Cerita lokasi" value={teks.teks} maxLength={300} placeholder="mis. teras rumah putih dengan tanaman monstera, cahaya pagi" onChange={(e) => setTeks({ ...teks, teks: e.target.value })} />
          </label>
          <button
            className="btn primary"
            disabled={busy || !teks.nama.trim() || !teks.teks.trim()}
            onClick={() => {
              mulaiBuat({ teks: [{ nama: teks.nama.trim(), jenis: teks.jenis, teks: teks.teks.trim() }] });
              setFormTeks(false);
            }}
          >
            Lihat perkiraan biaya
          </button>
        </div>
      )}
      {formUnggah && !readOnly && (
        <div className="card mt2Form">
          <label className="mt2Field">
            Nama lokasi
            <input aria-label="Nama lokasi unggahan" value={unggah.nama} maxLength={60} onChange={(e) => setUnggah({ ...unggah, nama: e.target.value })} />
          </label>
          <label className="mt2Field">
            Jenis
            <select aria-label="Jenis lokasi unggahan" value={unggah.jenis} onChange={(e) => setUnggah({ ...unggah, jenis: e.target.value as JenisLokasi })}>
              <option value="dalam">Dalam ruangan</option>
              <option value="luar">Luar ruangan</option>
            </select>
          </label>
          <TombolBerkas
            teks="Pilih foto & unggah (gratis)"
            kecil={false}
            disabled={busy || !unggah.nama.trim()}
            onPilih={(f) =>
              void ubah(() => mt2.lokasiUnggah(brandId, f, unggah.nama.trim(), unggah.jenis), 'Foto lokasi masuk pustaka.').then(() => {
                setUnggah({ nama: '', jenis: unggah.jenis });
                setFormUnggah(false);
              })
            }
          />
          {!unggah.nama.trim() && <span className="mt2Meta">Isi nama lokasi dulu.</span>}
        </div>
      )}

      {rencana && !readOnly && (
        <PerkiraanBox
          otomatis
          kunci={JSON.stringify(rencana)}
          ambil={() => mt2.lokasiPerkiraan(brandId, rencana)}
          setuju={async (token) => {
            await mt2.lokasiBuat(brandId, rencana, token);
            setRencana(null);
            setPilihPreset([]);
            setTeks({ nama: '', jenis: 'dalam', teks: '' });
            await ctx.muatLokasi();
            await muatTugas();
          }}
          labelSetuju="Setuju, buat lokasi"
          onBatal={() => setRencana(null)}
        />
      )}
      <DaftarTugas tugas={tugas} judul="Proses lokasi" readOnly={readOnly} onBatalSemua={() => void ubah(() => mt2.lokasiBatal(brandId))} />
      <div className="mt2Foot">
        <button className="btn primary" onClick={() => ctx.pindah(2)}>
          ← Selesai, kembali ke Bahan
        </button>
      </div>
    </>
  );
}
