import { useEffect, useState } from 'react';
import { ARAH_BADAN, ARAH_BADAN_LABEL, BENTUK_BADAN, MT2_ATRIBUT_BAWAAN, RAMBUT, SUDUT_MUKA, SUDUT_MUKA_LABEL } from '../../../../../packages/core/dist/storage/mt2.js';
import type { Mt2AtributBadan, Mt2Karakter, Mt2KarakterPilihan, Mt2Tugas } from '../../mt2Api';
import { DaftarTugas, GambarBlob, PerkiraanBox, TombolBerkas, useBerkala } from './pieces';
import type { Mt2Ctx } from './konteks';
import { jumlahSiap, karakterSibuk, tugasAktif } from './helpers';

const BENTUK_TEKS: Record<(typeof BENTUK_BADAN)[number], string> = { langsing: 'Langsing', sedang: 'Sedang', berisi: 'Berisi' };
const RAMBUT_TEKS: Record<(typeof RAMBUT)[number], string> = { panjang_lurus: 'Rambut panjang lurus', panjang_ikal: 'Rambut panjang ikal', sebahu: 'Rambut sebahu', pendek: 'Rambut pendek', hijab: 'Hijab' };
const TINGGI = [145, 150, 155, 160, 165, 170, 175, 180];

/** Step 2: saved characters of the brand, new character, face angles, 360° body, manual replacements. */
export function LangkahKarakter({ ctx }: { ctx: Mt2Ctx }) {
  const { mt2, brandId, readOnly, busy, jalankan, proyek, karakter } = ctx;
  const aktifId = proyek.inti.karakter_id;
  const k = karakter.find((x) => x.karakter_id === aktifId) ?? null;
  const [baru, setBaru] = useState(false);
  const [nama, setNama] = useState('');
  const [setuju, setSetuju] = useState(false);
  const [rencana, setRencana] = useState<{ bagian: 'muka' | 'badan'; pilihan: Mt2KarakterPilihan } | null>(null);
  const [tugas, setTugas] = useState<Mt2Tugas[]>([]);
  const sibuk = karakterSibuk(k);

  const muatTugas = async () => {
    if (!k) return setTugas([]);
    try {
      const t = await mt2.tugas({ brand_id: brandId });
      setTugas(t.filter((x) => x.sasaran.startsWith(`karakter/${k.karakter_id}/`)));
    } catch {
      /* polling only: the picture states are the source of truth */
    }
  };
  useEffect(() => {
    void muatTugas();
  }, [k?.karakter_id]);
  useBerkala(async () => {
    await ctx.muatKarakter();
    await muatTugas();
  }, sibuk || tugasAktif(tugas));

  const pilih = async (id: string | null) => {
    setRencana(null);
    const p = await jalankan(() => mt2.proyekAtur(ctx.projectId, { expected_revision: proyek.inti.revision, karakter_id: id }));
    if (p) ctx.setProyek(p);
  };
  const buatBaru = async () => {
    const r = await jalankan(async () => {
      const kar = await mt2.karakterBaru(brandId, { nama: nama.trim(), persetujuan_talent: setuju, atribut: MT2_ATRIBUT_BAWAAN });
      const p = await mt2.proyekAtur(ctx.projectId, { expected_revision: proyek.inti.revision, karakter_id: kar.karakter_id });
      return { kar, p };
    }, 'Karakter dibuat. Sekarang unggah foto muka depannya.');
    if (r) {
      ctx.setProyek(r.p);
      await ctx.muatKarakter();
      setBaru(false);
      setNama('');
      setSetuju(false);
    }
  };
  const aturKar = async (kar: Mt2Karakter, patch: { nama?: string; atribut?: Mt2AtributBadan; persetujuan_talent?: boolean }) => {
    await jalankan(() => mt2.karakterAtur(brandId, kar.karakter_id, kar.revision, patch));
    await ctx.muatKarakter();
  };
  const hapus = async (kar: Mt2Karakter) => {
    if (!window.confirm(`Hapus karakter "${kar.nama}" dari pustaka brand? Ini tidak bisa dibatalkan.`)) return;
    const r = await jalankan(() => mt2.karakterHapus(brandId, kar.karakter_id, kar.revision), `Karakter "${kar.nama}" dihapus.`);
    if (r) {
      if (aktifId === kar.karakter_id) await pilih(null);
      await ctx.muatKarakter();
    }
  };
  const simpan = async (kar: Mt2Karakter) => {
    if (aktifId !== kar.karakter_id) await pilih(kar.karakter_id);
    ctx.catat(`Karakter "${kar.nama}" tersimpan di pustaka brand dan dipakai proyek ini. Proyek lain tinggal memilihnya.`);
  };

  const fotoSiap = k?.foto_asli.status === 'siap';
  const mukaSiap = k ? jumlahSiap(k.muka) : 0;
  const badanSiap = k ? jumlahSiap(k.badan) : 0;
  const atribut = k?.atribut ?? MT2_ATRIBUT_BAWAAN;
  const kunciMuka = k ? `${k.karakter_id}:${k.revision}:${mukaSiap}` : '';
  const tanpaWajah = (proyek.inti.wajah ?? 'pakai') === 'tanpa';
  const aturWajah = async (w: 'pakai' | 'tanpa') => {
    const p = await jalankan(() => mt2.proyekAtur(ctx.projectId, { expected_revision: proyek.inti.revision, wajah: w }));
    if (p) ctx.setProyek(p);
  };

  return (
    <>
      <h2>Karakter</h2>
      <div className="card mt2Gap" data-pilihan-wajah>
        <div className="mt2Qrow">
          <b>Wajah di video</b>
          <span className="mt2Meta">berlaku untuk semua video di proyek ini</span>
        </div>
        <div className="row wrap" role="radiogroup" aria-label="Wajah di video" style={{ gap: 6 }}>
          {(
            [
              ['pakai', 'Pakai muka', 'wajah karakter terlihat'],
              ['tanpa', 'Tanpa muka', 'kepala terpotong di atas bingkai, yang terlihat dari leher ke bawah'],
            ] as const
          ).map(([w, judul, ket]) => {
            const on = (proyek.inti.wajah ?? 'pakai') === w;
            return (
              <button key={w} role="radio" aria-checked={on} className={`btn${on ? ' primary' : ''}`} disabled={busy || readOnly || on} onClick={() => void aturWajah(w)} title={ket}>
                {on ? '● ' : '○ '}
                {judul}
              </button>
            );
          })}
        </div>
        <p className="mt2Meta" style={{ marginTop: 6 }}>
          {tanpaWajah
            ? 'Tanpa muka: gambar adegan dipotong di leher, wajah tidak dikirim ke AI. Karakter tetap dipilih supaya bentuk badan dan warna kulitnya sama di semua adegan. Cukup foto orangnya, tidak perlu membuat muka semua sudut.'
            : 'Pakai muka: wajah karakter ikut tampil dan dijaga sama di semua adegan.'}
        </p>
      </div>

      <p className="lead">
        {tanpaWajah
          ? 'Cukup 1 foto orangnya. Kalau mau lebih rapi, buat juga gambar badannya (③). Muka semua sudut tidak dipakai.'
          : 'Cukup 1 foto muka dari depan. Mesin membuat muka dari semua sudut, lalu badannya 360°, supaya wajah di video tidak berubah-ubah.'}
      </p>

      <div className="card mt2Gap">
        <div className="mt2Qrow">
          <b>Pakai karakter tersimpan</b>
          <span className="mt2Meta">atau buat baru di bawah</span>
        </div>
        <div className="mt2CharPick" role="listbox" aria-label="Karakter tersimpan">
          {!readOnly && (
            <button className={`mt2Char${baru ? ' on' : ''}`} role="option" aria-selected={baru} onClick={() => setBaru((b) => !b)}>
              <span className="mt2Av">＋</span>Karakter baru
            </button>
          )}
          {karakter.map((c) => (
            <button key={c.karakter_id} className={`mt2Char${c.karakter_id === aktifId && !baru ? ' on' : ''}`} role="option" aria-selected={c.karakter_id === aktifId} disabled={busy} onClick={() => void pilih(c.karakter_id)}>
              <span className="mt2Av">{c.status === 'terkunci' ? '🔒' : '👤'}</span>
              {c.nama}
              <br />
              <span className="mt2Meta">dipakai {c.dipakai}×</span>
            </button>
          ))}
        </div>
        {baru && !readOnly && (
          <div className="mt2Form">
            <label className="mt2Field">
              Nama karakter
              <input aria-label="Nama karakter" value={nama} maxLength={60} onChange={(e) => setNama(e.target.value)} placeholder="mis. Sinta" />
            </label>
            <label className="mt2Check">
              <input type="checkbox" checked={setuju} onChange={(e) => setSetuju(e.target.checked)} /> Talent ini sudah setuju wajahnya dipakai di video (wajib)
            </label>
            <button className="btn primary" disabled={busy || !nama.trim() || !setuju} onClick={() => void buatBaru()}>
              Buat karakter
            </button>
          </div>
        )}
      </div>

      {!k && !baru && <div className="notice info mt2Gap">Pilih karakter tersimpan atau buat karakter baru dulu.</div>}

      {k && (
        <>
          <div className="mt2Flow">
            <b>① Foto muka depan</b>
            <span>→</span>
            <b>② Muka semua sudut</b>
            <span>→</span>
            <b>③ Badan 360°</b>
            <span>→</span>
            <span className={`mt2Tag ${k.status === 'terkunci' ? 'g' : 'n'}`}>{k.status === 'terkunci' ? '✓ Karakter terkunci' : k.status === 'muka_siap' ? 'muka siap, badan belum' : 'belum terkunci'}</span>
          </div>
          {!k.persetujuan_talent && (
            <div className="notice warn">
              Talent belum tercatat setuju. Tanpa itu, mesin tidak mau membuat apa pun.{' '}
              {!readOnly && (
                <label className="mt2Check">
                  <input type="checkbox" checked={false} onChange={(e) => e.target.checked && void aturKar(k, { persetujuan_talent: true })} /> Talent sudah setuju
                </label>
              )}
            </div>
          )}

          <div className="mt2Grid mt2Side">
            <div className="card">
              <h3>① Foto muka</h3>
              <div className="mt2Tile mt2Src mt2Sq">
                <GambarBlob muat={() => mt2.karakterGambar(brandId, k.karakter_id, 'asli', 'asli')} muatAsli={() => mt2.karakterGambar(brandId, k.karakter_id, 'asli', 'asli', 'asli')} versi={k.foto_asli.versi} aktif={fotoSiap} alt="Foto muka asli" kosong="belum ada foto" />
              </div>
              <p className="mt2Note">Wajah jelas, cahaya terang, tanpa kacamata hitam. Hanya foto talent yang sudah setuju.</p>
              {!readOnly && <TombolBerkas teks={fotoSiap ? 'Ganti foto' : '⬆ Unggah foto muka'} disabled={busy} onPilih={(f) => void jalankan(() => mt2.karakterFoto(brandId, k.karakter_id, f)).then(() => ctx.muatKarakter())} />}
            </div>
            <div className="card">
              <div className="mt2Qrow">
                <h3>
                  ② Muka semua sudut <span className="mt2Meta">(dibuat otomatis)</span>
                </h3>
                <span className={`mt2Tag ${mukaSiap === SUDUT_MUKA.length ? 'g' : 'n'}`}>
                  {mukaSiap === SUDUT_MUKA.length ? '✓ ' : ''}
                  {mukaSiap} sudut{k.kemiripan_rata !== null ? ` · kemiripan ${Math.round(k.kemiripan_rata)}` : ''}
                </span>
              </div>
              <div className="mt2Grid mt2Faces" aria-label="Muka semua sudut">
                {SUDUT_MUKA.map((s) => {
                  const m = k.muka[s];
                  return (
                    <div key={s} className={`mt2Tile mt2Sq${m.status === 'siap' ? ' mt2Chk' : ''}`} data-sudut={s}>
                      <GambarBlob muat={() => mt2.karakterGambar(brandId, k.karakter_id, 'muka', s)} muatAsli={() => mt2.karakterGambar(brandId, k.karakter_id, 'muka', s, 'asli')} versi={m.versi} aktif={m.status === 'siap'} alt={`Muka ${SUDUT_MUKA_LABEL[s]}`} kosong={m.status === 'gagal' ? 'gagal' : m.status === 'kosong' ? 'belum dibuat' : 'dibuat…'} />
                      <span className="mt2Cap">
                        {SUDUT_MUKA_LABEL[s]}
                        {m.kemiripan !== null ? ` · ${Math.round(m.kemiripan)}` : ''}
                      </span>
                      {!readOnly && fotoSiap && (
                        <span className="mt2Re">
                          <button className="mt2Mini" title="Buat ulang sudut ini" aria-label={`Buat ulang muka ${SUDUT_MUKA_LABEL[s]}`} disabled={busy} onClick={() => setRencana({ bagian: 'muka', pilihan: { bagian: 'muka', sudut: [s] } })}>
                            ↻
                          </button>
                          <TombolBerkas teks="⬆" aria={`Ganti manual muka ${SUDUT_MUKA_LABEL[s]}`} disabled={busy} onPilih={(f) => void jalankan(() => mt2.karakterGanti(brandId, k.karakter_id, 'muka', s, f)).then(() => ctx.muatKarakter())} />
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="mt2Note">Klik ↻ pada satu sudut kalau mukanya kurang mirip, hanya sudut itu yang dibuat ulang. ⬆ untuk mengganti dengan foto sendiri.</p>
              {Object.values(k.muka).some((m) => m.status === 'gagal') && <p className="mt2Meta mt2Warn">{Object.values(k.muka).find((m) => m.status === 'gagal')?.alasan ?? 'Ada sudut yang gagal dibuat.'}</p>}
              {!readOnly && fotoSiap && mukaSiap < SUDUT_MUKA.length && !sibuk && (
                <button className="btn primary" disabled={busy || !k.persetujuan_talent} onClick={() => setRencana({ bagian: 'muka', pilihan: { bagian: 'muka' } })}>
                  Buat muka {SUDUT_MUKA.length - mukaSiap} sudut
                </button>
              )}
            </div>
          </div>
          {rencana?.bagian === 'muka' && (
            <PerkiraanBox
              otomatis
              kunci={`${kunciMuka}:${rencana.pilihan.sudut?.join(',') ?? 'semua'}`}
              ambil={() => mt2.karakterPerkiraan(brandId, k.karakter_id, rencana.pilihan)}
              setuju={async (token) => {
                await mt2.karakterBuat(brandId, k.karakter_id, rencana.pilihan, token);
                setRencana(null);
                await ctx.muatKarakter();
                await muatTugas();
              }}
              labelSetuju="Setuju, buat muka"
              onBatal={() => setRencana(null)}
            />
          )}

          <div className="card mt2Gap">
            <div className="mt2Qrow">
              <h3>
                ③ Badan 360° <span className="mt2Meta">(dibuat setelah muka beres)</span>
              </h3>
              <span className={`mt2Tag ${badanSiap === ARAH_BADAN.length ? 'g' : 'n'}`}>
                {badanSiap === ARAH_BADAN.length ? '✓ ' : ''}
                {badanSiap} arah
              </span>
            </div>
            <div className="row wrap" style={{ margin: '6px 0 10px' }}>
              <span className="mt2Meta">Bentuk badan:</span>
              <select aria-label="Bentuk badan" disabled={readOnly || busy} value={atribut.bentuk} onChange={(e) => void aturKar(k, { atribut: { ...atribut, bentuk: e.target.value as Mt2AtributBadan['bentuk'] } })}>
                {BENTUK_BADAN.map((b) => (
                  <option key={b} value={b}>
                    {BENTUK_TEKS[b]}
                  </option>
                ))}
              </select>
              <select aria-label="Tinggi badan" disabled={readOnly || busy} value={atribut.tinggi_cm} onChange={(e) => void aturKar(k, { atribut: { ...atribut, tinggi_cm: Number(e.target.value) } })}>
                {[...new Set([...TINGGI, atribut.tinggi_cm])].sort((a, b) => a - b).map((t) => (
                  <option key={t} value={t}>
                    Tinggi {t} cm
                  </option>
                ))}
              </select>
              <select aria-label="Rambut" disabled={readOnly || busy} value={atribut.rambut} onChange={(e) => void aturKar(k, { atribut: { ...atribut, rambut: e.target.value as Mt2AtributBadan['rambut'] } })}>
                {RAMBUT.map((r) => (
                  <option key={r} value={r}>
                    {RAMBUT_TEKS[r]}
                  </option>
                ))}
              </select>
              {!readOnly && (
                <button
                  className="btn small"
                  disabled={busy || sibuk || mukaSiap < SUDUT_MUKA.length || !k.persetujuan_talent}
                  title={mukaSiap < SUDUT_MUKA.length ? 'Selesaikan muka semua sudut dulu' : undefined}
                  onClick={() => setRencana({ bagian: 'badan', pilihan: badanSiap ? { bagian: 'badan', sudut: [...ARAH_BADAN] } : { bagian: 'badan' } })}
                >
                  {badanSiap ? '↻ Buat ulang badan' : 'Buat badan 360°'}
                </button>
              )}
            </div>
            <div className="mt2Grid mt2Faces" aria-label="Badan 360 derajat">
              {ARAH_BADAN.map((a) => {
                const b = k.badan[a];
                return (
                  <div key={a} className="mt2Frame ai" data-arah={a}>
                    <GambarBlob muat={() => mt2.karakterGambar(brandId, k.karakter_id, 'badan', a)} muatAsli={() => mt2.karakterGambar(brandId, k.karakter_id, 'badan', a, 'asli')} versi={b.versi} aktif={b.status === 'siap'} alt={`Badan ${ARAH_BADAN_LABEL[a]}`} kosong={b.status === 'gagal' ? 'gagal' : b.status === 'kosong' ? 'belum dibuat' : 'dibuat…'} />
                    <span className="mt2Cap">{ARAH_BADAN_LABEL[a]}</span>
                    {!readOnly && mukaSiap === SUDUT_MUKA.length && (
                      <span className="mt2Re">
                        <button className="mt2Mini" aria-label={`Buat ulang badan ${ARAH_BADAN_LABEL[a]}`} disabled={busy || !k.persetujuan_talent} onClick={() => setRencana({ bagian: 'badan', pilihan: { bagian: 'badan', sudut: [a] } })}>
                          ↻
                        </button>
                        <TombolBerkas teks="⬆" aria={`Ganti manual badan ${ARAH_BADAN_LABEL[a]}`} disabled={busy} onPilih={(f) => void jalankan(() => mt2.karakterGanti(brandId, k.karakter_id, 'badan', a, f)).then(() => ctx.muatKarakter())} />
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {rencana?.bagian === 'badan' && (
            <PerkiraanBox
              otomatis
              kunci={`${k.karakter_id}:${k.revision}:${badanSiap}:${rencana.pilihan.sudut?.join(',') ?? 'semua'}`}
              ambil={() => mt2.karakterPerkiraan(brandId, k.karakter_id, rencana.pilihan)}
              setuju={async (token) => {
                await mt2.karakterBuat(brandId, k.karakter_id, rencana.pilihan, token);
                setRencana(null);
                await ctx.muatKarakter();
                await muatTugas();
              }}
              labelSetuju="Setuju, buat badan"
              onBatal={() => setRencana(null)}
            />
          )}

          <DaftarTugas tugas={tugas} judul="Proses karakter" readOnly={readOnly} onBatalSemua={() => void jalankan(() => mt2.karakterBatal(brandId, k.karakter_id)).then(() => ctx.muatKarakter())} />

          {!readOnly && (
            <div className="row wrap mt2Gap">
              <button className="btn" disabled={busy} onClick={() => void simpan(k)}>
                💾 Simpan karakter &quot;{k.nama}&quot; untuk proyek lain
              </button>
              <button className="btn small" disabled={busy || k.dipakai > 0} title={k.dipakai > 0 ? 'Sudah dipakai proyek, tidak bisa dihapus' : undefined} onClick={() => void hapus(k)}>
                ✕ Hapus karakter
              </button>
            </div>
          )}
        </>
      )}
      <div className="mt2Foot">
        <button className="btn primary" onClick={() => ctx.pindah(2)}>
          ← Selesai, kembali ke Bahan
        </button>
      </div>
    </>
  );
}
