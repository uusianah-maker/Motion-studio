import { useEffect, useState } from 'react';
import type { BrandAsset, Katalog } from '../../api';
import type { Mt2JenisProduk, Mt2PilihanMusik, Mt2Produk, Mt2ProyekView } from '../../mt2Api';
import { MT2_MAKS_PRODUK } from '../../../../../packages/core/dist/storage/mt2.js';
import { parseDecimal } from '../../lib';
import { Galat, GambarBlob, Kaki, TombolBerkas, useBlobUrl } from './pieces';
import type { Mt2Ctx } from './konteks';
import { MT2_MAKS_VARIASI, LAYAR, aturAktif, aturLokasiPakai, detik, durasiDariPilihan, jumlahAktif, keInput, nomorVariasi, lokasiSiap, perluSusun, pilihanDurasi, tambahKombinasi } from './helpers';
import type { PilihanDurasi } from './helpers';

const JENIS_TEKS: Record<Mt2JenisProduk, string> = { atasan: 'atasan', bawahan: 'bawahan', terusan: 'terusan', lain: 'lain-lain' };
const IKON_JENIS: Record<Mt2JenisProduk, string> = { atasan: '👕', bawahan: '👖', terusan: '👗', lain: '🛍' };

function Dengar({ muat, versi }: { muat: () => Promise<Blob>; versi: string }) {
  const [mulai, setMulai] = useState(false);
  const { url, gagal } = useBlobUrl(muat, versi, mulai);
  if (url) return <audio src={url} controls autoPlay aria-label="Musik video contoh" />;
  return (
    <button className="btn small" onClick={() => setMulai(true)}>
      {gagal ? 'Tidak bisa dimuat · coba lagi' : mulai ? 'Memuat…' : '▶ Dengar'}
    </button>
  );
}

/** Step 4: products (upload / Brand Kit catalog, top/bottom chip fixable by hand), music, duration, variations (max 12). */
export function LangkahProduk({ ctx }: { ctx: Mt2Ctx }) {
  const { api, mt2, brandId, readOnly, busy, jalankan, proyek, pustaka } = ctx;
  const pid = ctx.projectId;
  const [katalog, setKatalog] = useState<Katalog | null>(null);
  const [bukaKatalog, setBukaKatalog] = useState(false);
  const [kp, setKp] = useState('');
  const [kw, setKw] = useState('');
  const [aset, setAset] = useState<BrandAsset[]>([]);
  const [manual, setManual] = useState(false);
  const [form, setForm] = useState({ atasan: '', bawahan: '', lain: '', lokasi: '' });
  const [jumlah, setJumlah] = useState(6);
  const [durasiSendiri, setDurasiSendiri] = useState('');
  const [pesan, setPesan] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const pilDurasi = pilihanDurasi(proyek.inti.durasi_target);
  const musik = proyek.musik;
  const aktif = jumlahAktif(proyek.variasi);

  useEffect(() => {
    if (!bukaKatalog || katalog) return;
    void api.katalog(brandId).then(setKatalog, setError);
  }, [api, brandId, bukaKatalog, katalog]);
  useEffect(() => {
    if (musik.pilihan !== 'pustaka') return;
    void api.brandLibrary(brandId).then((r) => setAset(r.aset.filter((a) => a.jenis === 'musik')), setError);
  }, [api, brandId, musik.pilihan]);
  useEffect(() => setDurasiSendiri(proyek.inti.durasi_target !== null && pilihanDurasi(proyek.inti.durasi_target) === 'sendiri' ? String(proyek.inti.durasi_target) : ''), [proyek.inti.durasi_target]);

  const pakaiProyek = async (fn: () => Promise<Mt2ProyekView>, ok?: string) => {
    setPesan(null);
    const p = await jalankan(fn, ok);
    if (p) ctx.setProyek(p);
    return p;
  };
  const unggahMusik = async (f: File) => {
    const up = await jalankan(() => api.importFile(f, { kind: 'project', project_id: pid }));
    if (up) await pakaiProyek(() => mt2.musikPilih(pid, 'upload', { media_id: up.media_id, version_id: up.version.version_id }));
  };
  const pilihMusik = (p: Mt2PilihanMusik) => void pakaiProyek(() => mt2.musikPilih(pid, p));
  const atur = (patch: { durasi_target?: number | null }) => void pakaiProyek(() => mt2.proyekAtur(pid, { expected_revision: proyek.inti.revision, ...patch }));
  const gantiDurasi = (v: PilihanDurasi) => {
    if (v === 'sendiri') return setDurasiSendiri(String(proyek.inti.durasi_target ?? proyek.inti.durasi_contoh ?? 15));
    const d = durasiDariPilihan(v, null);
    if (d.ok) atur({ durasi_target: d.nilai });
  };
  const simpanDurasiSendiri = () => {
    const d = durasiDariPilihan('sendiri', parseDecimal(durasiSendiri));
    if (!d.ok) return setPesan(d.pesan);
    atur({ durasi_target: d.nilai });
  };
  const simpanVariasi = (masuk: ReturnType<typeof keInput>[]) => pakaiProyek(() => mt2.variasiSimpan(pid, masuk));
  const nama = (list: Mt2Produk[], id: string | null) => list.find((p) => p.produk_id === id)?.nama ?? null;
  const namaLokasi = (id: string) => pustaka?.lokasi.find((l) => l.lokasi_id === id)?.nama ?? id;
  const namaKar = (id: string) => ctx.karakter.find((k) => k.karakter_id === id)?.nama ?? id;
  const atasan = proyek.produk.filter((p) => p.jenis === 'atasan');
  const bawahan = proyek.produk.filter((p) => p.jenis === 'bawahan');
  const lain = proyek.produk.filter((p) => p.jenis === 'terusan' || p.jenis === 'lain');
  const susun = () => {
    if (!proyek.inti.karakter_id) return setPesan('Pilih karakter dulu di langkah 2.');
    if (!proyek.inti.lokasi_ids.length) return setPesan('Pilih minimal satu lokasi di langkah 2.');
    if (!proyek.produk.length) return setPesan('Tambah produk dulu.');
    void pakaiProyek(() => mt2.variasiSusun(pid, { jumlah, acak: Math.floor(Math.random() * 1_000_000) }));
  };
  /** "Lanjut": mixes the products into videos by itself when needed, then goes to the pictures. */
  const lanjut = async () => {
    if (readOnly) return ctx.pindah(3);
    if (!proyek.produk.length) return setPesan('Tambah atasan atau bawahannya dulu.');
    if (!proyek.inti.karakter_id) return setPesan('Pilih karakternya dulu.');
    if (!proyek.inti.lokasi_ids.length) return setPesan('Pilih lokasinya dulu.');
    if (perluSusun(proyek) && !(await pakaiProyek(() => mt2.variasiSusun(pid, { jumlah: MT2_MAKS_VARIASI })))) return;
    ctx.pindah(3);
  };
  const aturInti = (patch: { karakter_id?: string; lokasi_ids?: string[]; wajah?: 'pakai' | 'tanpa' }) => void pakaiProyek(() => mt2.proyekAtur(pid, { expected_revision: proyek.inti.revision, ...patch }));
  const wajah = proyek.inti.wajah ?? 'pakai';
  const lokasiAda = (pustaka?.lokasi ?? []).filter(lokasiSiap);
  const tambah = () => {
    const kar = proyek.inti.karakter_id;
    if (!kar) return setPesan('Pilih karakter dulu di langkah 2.');
    const r = tambahKombinasi(proyek.variasi, { karakter_id: kar, atasan_id: form.atasan || null, bawahan_id: form.bawahan || null, lain_id: form.lain || null, lokasi_id: form.lokasi });
    if (!r.ok) return setPesan(r.pesan);
    setPesan(null);
    void simpanVariasi(r.masuk).then((p) => p && (setManual(false), setForm({ atasan: '', bawahan: '', lain: '', lokasi: '' })));
  };
  const lokasiPakai = proyek.inti.lokasi_ids;
  // Produk yang dipakai variasi yang gambar/videonya sedang dikerjakan (sudah ditagih): tidak boleh dibuang atau diganti jenisnya.
  const variasiDikerjakan = new Set(proyek.variasi.filter((v) => proyek.tugas.some((t) => (t.state === 'antre' || t.state === 'jalan') && (t.sasaran === v.variasi_id || t.sasaran.startsWith(`${v.variasi_id}/`)))).map((v) => v.variasi_id));
  const produkSedangDibuat = (pid2: string) => proyek.variasi.some((v) => variasiDikerjakan.has(v.variasi_id) && [v.atasan_id, v.bawahan_id, v.lain_id].includes(pid2));
  // Variasi yang sudah punya hasil jadi (gambar adegan, potongan atau video gabungan): server menolak membuang produknya atau mengganti jenisnya sampai hasilnya hilang (sama dengan penjaga di server, semua baris dihitung).
  const variasiJadi = new Set(
    proyek.variasi
      .filter((v) => !variasiDikerjakan.has(v.variasi_id))
      .filter((v) => proyek.adegan.some((a) => a.variasi_id === v.variasi_id && a.gambar.status === 'siap') || proyek.potongan.some((q) => q.variasi_id === v.variasi_id && q.status === 'siap') || proyek.hasil.some((h) => h.variasi_id === v.variasi_id && h.status === 'siap'))
      .map((v) => v.variasi_id),
  );
  const produkSudahJadi = (pid2: string) => proyek.variasi.some((v) => variasiJadi.has(v.variasi_id) && [v.atasan_id, v.bawahan_id, v.lain_id].includes(pid2));
  // Jenis baru yang membuat baris variasi berhasil itu tidak cocok lagi (atasan di tempat atasan, bawahan di tempat bawahan, terusan atau lain di tempat lain).
  const jenisDikunci = (pid2: string, jenisBaru: Mt2JenisProduk) =>
    proyek.variasi.some(
      (v) =>
        variasiJadi.has(v.variasi_id) &&
        ((v.atasan_id === pid2 && jenisBaru !== 'atasan') || (v.bawahan_id === pid2 && jenisBaru !== 'bawahan') || (v.lain_id === pid2 && jenisBaru !== 'terusan' && jenisBaru !== 'lain')),
    );
  const ALASAN_DIBUAT = 'Gambar atau video variasi yang memakai produk ini sedang dibuat. Tunggu selesai atau batalkan dulu.';
  const ALASAN_JADI = 'Produk ini sudah dipakai variasi yang gambar atau videonya sudah jadi. Dibiarkan supaya hasilnya tidak hilang.';

  return (
    <>
      <h2>2. Bahan</h2>
      <p className="lead">Masukkan atasan atau bawahan yang mau dipakai. Karakter dan lokasi sudah terisi dari proyek terakhir, ganti kalau perlu.</p>
      <Galat error={error} />
      <div className="mt2Grid g2">
        <div className="card">
          <div className="mt2Qrow">
            <h3>👕 Atasan / bawahan</h3>
            <span className="mt2Tag g">{proyek.produk.length} produk</span>
          </div>
          <div className="mt2Grid g3 mt2Gap" aria-label="Daftar produk">
            {proyek.produk.map((p) => {
              const dibuat = produkSedangDibuat(p.produk_id);
              const jadi = !dibuat && produkSudahJadi(p.produk_id);
              return (
              <div key={p.produk_id} className="mt2ProdCard" data-produk={p.produk_id}>
                <div className="mt2Tile mt2Sq">
                  <GambarBlob muat={() => mt2.produkGambar(pid, p.produk_id)} muatAsli={() => mt2.produkGambar(pid, p.produk_id, 'asli')} versi={p.gambar.versi} aktif={p.gambar.status === 'siap'} alt={`Foto ${p.nama}`} kosong={IKON_JENIS[p.jenis]} />
                </div>
                <div className="small">
                  <b>{p.nama}</b>
                </div>
                <label className="mt2Chip">
                  <span className="mt2Meta">
                    {IKON_JENIS[p.jenis]} {p.jenis_sumber === 'manual' ? 'diatur tim' : p.asal === 'katalog' ? 'dari Brand Kit' : `tebakan mesin ${Math.round(p.yakin * 100)}%`}
                  </span>
                  <select aria-label={`Jenis ${p.nama}`} value={p.jenis} disabled={readOnly || busy || dibuat || (jadi && (Object.keys(JENIS_TEKS) as Mt2JenisProduk[]).every((j) => j === p.jenis || jenisDikunci(p.produk_id, j)))} title={dibuat ? ALASAN_DIBUAT : jadi ? 'Produk ini sudah dipakai variasi yang gambar atau videonya sudah jadi. Jenisnya tidak bisa diganti ke yang membuat hasilnya hilang.' : undefined} onChange={(e) => void pakaiProyek(() => mt2.produkAtur(pid, p.produk_id, { jenis: e.target.value as Mt2JenisProduk }))}>
                    {(Object.keys(JENIS_TEKS) as Mt2JenisProduk[]).map((j) => (
                      <option key={j} value={j} disabled={j !== p.jenis && jenisDikunci(p.produk_id, j)}>
                        {JENIS_TEKS[j]}
                      </option>
                    ))}
                  </select>
                </label>
                {!readOnly && (
                  <button className="btn small" aria-label={`Buang ${p.nama}`} disabled={busy || dibuat || jadi} title={dibuat ? ALASAN_DIBUAT : jadi ? ALASAN_JADI : undefined} onClick={() => {
                      const dipakaiVariasi = proyek.variasi.filter((v) => v.aktif && [v.atasan_id, v.bawahan_id, v.lain_id].includes(p.produk_id)).length;
                      const info = dipakaiVariasi > 0 ? ` ${dipakaiVariasi} variasi yang memakainya akan ikut dimatikan.` : '';
                      if (window.confirm(`Buang produk "${p.nama}" dari proyek ini?${info} Ini tidak bisa dibatalkan.`)) void pakaiProyek(() => mt2.produkHapus(pid, p.produk_id));
                    }}>
                    ✕ Buang
                  </button>
                )}
              </div>
              );
            })}
            {!readOnly && proyek.produk.length < MT2_MAKS_PRODUK && (
              <div className="mt2Tile mt2Sq mt2Upload">
                <TombolBerkas teks="＋ Upload" aria="Upload produk" kecil={false} disabled={busy} onPilih={(f) => void pakaiProyek(() => mt2.produkUnggah(pid, f))} />
              </div>
            )}
          </div>
          <p className="mt2Note">Mesin mengenali atasan atau bawahan sendiri. Kalau salah, ganti jenisnya di bawah foto, itu dicatat jadi pelajaran. Bisa juga ambil dari Brand Kit.</p>
          {!readOnly && (
            <button className="btn small" onClick={() => setBukaKatalog((v) => !v)}>
              📖 Ambil dari katalog Brand Kit
            </button>
          )}
          {bukaKatalog && (
            <div className="mt2Form">
              {!katalog && <span className="mt2Meta">Memuat katalog…</span>}
              {katalog && katalog.produk.length === 0 && <span className="mt2Meta">Katalog brand ini masih kosong (isi di Brand Kit).</span>}
              {katalog && katalog.produk.length > 0 && (
                <>
                  <select aria-label="Produk katalog" value={kp} onChange={(e) => (setKp(e.target.value), setKw(''))}>
                    <option value="">— pilih produk —</option>
                    {katalog.produk.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nama} ({p.jenis})
                      </option>
                    ))}
                  </select>
                  <select aria-label="Warna katalog" value={kw} disabled={!kp} onChange={(e) => setKw(e.target.value)}>
                    <option value="">— pilih warna —</option>
                    {(katalog.produk.find((p) => p.id === kp)?.warna ?? []).map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.nama}
                      </option>
                    ))}
                  </select>
                  <button className="btn primary small" disabled={busy || !kp || !kw} onClick={() => void pakaiProyek(() => mt2.produkKatalog(pid, kp, kw))}>
                    Pakai produk ini
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        <div className="card" data-orang-lokasi>
          <div className="mt2Qrow">
            <h3>👤 Karakter</h3>
            <button className="btn small" onClick={() => ctx.pindah(LAYAR.karakter)}>
              {readOnly ? 'Lihat' : '＋ Baru / atur'}
            </button>
          </div>
          <div className="row wrap" role="radiogroup" aria-label="Karakter" style={{ gap: 6 }}>
            {ctx.karakter.map((k) => {
              const on = k.karakter_id === proyek.inti.karakter_id;
              return (
                <button key={k.karakter_id} role="radio" aria-checked={on} className={`btn${on ? ' primary' : ''}`} disabled={busy || readOnly} onClick={() => !on && aturInti({ karakter_id: k.karakter_id })}>
                  {k.nama}
                </button>
              );
            })}
            {ctx.karakter.length === 0 && <span className="mt2Meta">Belum ada karakter. Buat dulu sekali, nanti tinggal pilih.</span>}
          </div>
          <div className="row wrap" role="radiogroup" aria-label="Wajah di video" style={{ gap: 6, marginTop: 8 }}>
            {(
              [
                ['pakai', 'Pakai muka'],
                ['tanpa', 'Tanpa muka'],
              ] as const
            ).map(([w, teks]) => (
              <button key={w} role="radio" aria-checked={wajah === w} className={`btn small${wajah === w ? ' primary' : ''}`} disabled={busy || readOnly} onClick={() => wajah !== w && aturInti({ wajah: w })}>
                {teks}
              </button>
            ))}
          </div>
          <div className="mt2Qrow" style={{ marginTop: 16 }}>
            <h3>📍 Lokasi</h3>
            <button className="btn small" onClick={() => ctx.pindah(LAYAR.lokasi)}>
              {readOnly ? 'Lihat' : '＋ Baru / atur'}
            </button>
          </div>
          <div className="row wrap" role="group" aria-label="Lokasi" style={{ gap: 6 }}>
            {lokasiAda.map((l) => {
              const on = lokasiPakai.includes(l.lokasi_id);
              return (
                <button key={l.lokasi_id} aria-pressed={on} className={`btn${on ? ' primary' : ''}`} disabled={busy || readOnly} onClick={() => aturInti({ lokasi_ids: aturLokasiPakai(lokasiPakai, l.lokasi_id, !on) })}>
                  {l.nama}
                </button>
              );
            })}
            {lokasiAda.length === 0 && <span className="mt2Meta">Belum ada lokasi yang siap. Buat dulu sekali, nanti tinggal pilih.</span>}
          </div>
          <p className="mt2Meta" style={{ marginTop: 8 }}>
            Pilih lebih dari satu lokasi kalau mau tiap baju dibuat di beberapa tempat.
          </p>
        </div>
      </div>

      {pesan && (
        <div className="notice warn" role="status">
          {pesan}
        </div>
      )}
      <details className="mt2Gap">
        <summary className="mt2Sum">Musik &amp; durasi (sudah otomatis ikut video contoh)</summary>
        <div className="card mt2Gap">
          <h3>🎵 Musik</h3>
          {(
            [
              ['contoh', 'Pakai musik video contoh', true],
              ['upload', 'Upload musik sendiri', false],
              ['pustaka', 'Pilih dari pustaka Brand Kit', false],
              ['tanpa', 'Tanpa musik', false],
            ] as [Mt2PilihanMusik, string, boolean][]
          ).map(([v, t, bawaan]) => (
            <label key={v} className="mt2Radio">
              <input type="radio" name="mt2musik" checked={musik.pilihan === v} disabled={readOnly || busy} onChange={() => v !== 'upload' && pilihMusik(v)} /> {v === 'upload' ? <span>{t}</span> : <b>{t}</b>}
              {bawaan && <span className="mt2Tag g">bawaan</span>}
            </label>
          ))}
          {!readOnly && (
            <div className="row wrap" style={{ marginTop: 4 }}>
              <TombolBerkas teks={musik.pilihan === 'upload' ? 'Ganti file musik' : '⬆ Pilih file musik'} accept="audio/*,video/*" disabled={busy} onPilih={(f) => void unggahMusik(f)} />
            </div>
          )}
          {musik.pilihan === 'pustaka' && (
            <select aria-label="Musik dari pustaka" disabled={readOnly || busy} value={musik.ref?.media_id ?? ''} onChange={(e) => {
              const a = aset.find((x) => x.ref.media_id === e.target.value);
              if (a) void pakaiProyek(() => mt2.musikPilih(pid, 'pustaka', a.ref));
            }}>
              <option value="">{aset.length ? '— pilih musik —' : 'Belum ada musik di pustaka brand'}</option>
              {aset.map((a) => (
                <option key={a.id} value={a.ref.media_id}>
                  {a.nama}
                </option>
              ))}
            </select>
          )}
          <p className="mt2Meta">
            {musik.status === 'siap' && `Musik siap${musik.durasi ? ` · ${detik(musik.durasi)}` : ''}.`}
            {musik.status === 'mengambil' && 'Mengambil musik dari video contoh…'}
            {musik.status === 'kosong' && musik.pilihan !== 'tanpa' && 'Musik belum diambil.'}
            {musik.status === 'gagal' && `Musik gagal diambil${musik.alasan ? `: ${musik.alasan}` : '.'}`}
          </p>
          <div className="row wrap">
            {musik.status === 'siap' && musik.pilihan === 'contoh' && <Dengar muat={() => mt2.musikDengar(pid)} versi={String(musik.diubah_at ?? 0)} />}
            {!readOnly && musik.pilihan === 'contoh' && musik.status !== 'siap' && musik.status !== 'mengambil' && proyek.inti.transfer_job_id && (
              <button className="btn small" disabled={busy} onClick={() => void jalankan(() => mt2.musikAmbil(pid).then((r) => ctx.setProyek(r.proyek)))}>
                ↻ Ambil musik
              </button>
            )}
          </div>
          <div style={{ height: 8 }} />
          <h3>⏱ Durasi</h3>
          <select aria-label="Durasi hasil" value={durasiSendiri && pilDurasi !== 'sendiri' ? 'sendiri' : pilDurasi} disabled={readOnly || busy} onChange={(e) => gantiDurasi(e.target.value as PilihanDurasi)}>
            <option value="contoh">Ikut video contoh{proyek.inti.durasi_contoh ? ` (${detik(proyek.inti.durasi_contoh)})` : ''}</option>
            <option value="15">15 detik</option>
            <option value="30">30 detik</option>
            <option value="sendiri">Atur sendiri…</option>
          </select>
          {(pilDurasi === 'sendiri' || durasiSendiri !== '') && !readOnly && (
            <div className="row" style={{ marginTop: 6 }}>
              <input aria-label="Durasi sendiri (detik)" inputMode="decimal" value={durasiSendiri} style={{ width: 80 }} onChange={(e) => setDurasiSendiri(e.target.value)} />
              <span className="mt2Meta">detik</span>
              <button className="btn small" disabled={busy} onClick={simpanDurasiSendiri}>
                Simpan
              </button>
            </div>
          )}
        </div>
      </details>

      <details className="mt2Gap">
        <summary className="mt2Sum">Atur campuran video{aktif ? ` (${aktif} video)` : ' (otomatis)'}</summary>
      <div className="card mt2Gap">
        <div className="mt2Qrow">
          <div>
            <b>Variasi</b> <span className="mt2Meta">— karakter × produk × lokasi. Hilangkan centang yang tidak mau.</span>
          </div>
          <span className={`mt2Tag${aktif >= MT2_MAKS_VARIASI ? ' w' : ''}`}>
            {aktif} dicentang · maks {MT2_MAKS_VARIASI}
          </span>
        </div>
        {proyek.variasi.length === 0 && <p className="mt2Meta">Belum ada variasi. Pilih karakter, lokasi dan produk, lalu tekan Lanjut: campurannya disusun otomatis.</p>}
        <div className="mt2Grid g3 mt2Gap" aria-label="Daftar variasi">
          {proyek.variasi.map((v) => (
            <label key={v.variasi_id} className={`mt2Var card${v.aktif ? ' on' : ''}`} data-variasi={v.variasi_id}>
              <input
                type="checkbox"
                checked={v.aktif}
                disabled={readOnly || busy}
                aria-label={`Pakai variasi ${nomorVariasi(v.variasi_id)}`}
                onChange={(e) => {
                  const r = aturAktif(proyek.variasi, v.variasi_id, e.target.checked);
                  if (!r.ok) return setPesan(r.pesan);
                  void simpanVariasi(r.masuk);
                }}
              />
              <div>
                <b>{nomorVariasi(v.variasi_id)}</b> · 👤 {namaKar(v.karakter_id)}
                <div className="mt2Meta">
                  {[v.atasan_id && `👕 ${nama(proyek.produk, v.atasan_id) ?? 'produk sudah dibuang'}`, v.bawahan_id && `👖 ${nama(proyek.produk, v.bawahan_id) ?? 'produk sudah dibuang'}`, v.lain_id && `🛍 ${nama(proyek.produk, v.lain_id) ?? 'produk sudah dibuang'}`].filter(Boolean).join(' + ')}
                  <br />
                  📍 {namaLokasi(v.lokasi_id)}
                  {v.asal === 'manual' ? ' · manual' : ''}
                </div>
              </div>
            </label>
          ))}
        </div>
        {!readOnly && (
          <div className="row wrap">
            <label className="mt2Inline">
              Jumlah
              <select aria-label="Jumlah variasi" value={jumlah} onChange={(e) => setJumlah(Number(e.target.value))}>
                {Array.from({ length: MT2_MAKS_VARIASI }, (_, i) => i + 1).map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <button className="btn small" disabled={busy} onClick={susun}>
              {proyek.variasi.length ? '↻ Acak ulang campuran' : 'Susun variasi'}
            </button>
            <button className="btn small" disabled={busy} onClick={() => setManual((v) => !v)}>
              ＋ Tambah kombinasi manual
            </button>
            <span className="mt2Meta">maks {MT2_MAKS_VARIASI} video sekali jalan</span>
          </div>
        )}
        {manual && !readOnly && (
          <div className="mt2Form">
            <select aria-label="Atasan" value={form.atasan} onChange={(e) => setForm({ ...form, atasan: e.target.value, lain: '' })}>
              <option value="">— atasan —</option>
              {atasan.map((p) => (
                <option key={p.produk_id} value={p.produk_id}>
                  {p.nama}
                </option>
              ))}
            </select>
            <select aria-label="Bawahan" value={form.bawahan} onChange={(e) => setForm({ ...form, bawahan: e.target.value, lain: '' })}>
              <option value="">— bawahan —</option>
              {bawahan.map((p) => (
                <option key={p.produk_id} value={p.produk_id}>
                  {p.nama}
                </option>
              ))}
            </select>
            {lain.length > 0 && (
              <select aria-label="Produk lain" value={form.lain} onChange={(e) => setForm({ ...form, lain: e.target.value, atasan: '', bawahan: '' })}>
                <option value="">— terusan / lain —</option>
                {lain.map((p) => (
                  <option key={p.produk_id} value={p.produk_id}>
                    {p.nama}
                  </option>
                ))}
              </select>
            )}
            <select aria-label="Lokasi variasi" value={form.lokasi} onChange={(e) => setForm({ ...form, lokasi: e.target.value })}>
              <option value="">— lokasi —</option>
              {lokasiPakai.map((id) => (
                <option key={id} value={id}>
                  {namaLokasi(id)}
                </option>
              ))}
            </select>
            <button className="btn primary small" disabled={busy} onClick={tambah}>
              Tambahkan
            </button>
          </div>
        )}
      </div>
      </details>
      <Kaki nomor={2} pindah={ctx.pindah} lanjut="Lanjut: Generate gambar" lanjutNonaktif={busy} onLanjut={() => void lanjut()} />
    </>
  );
}
