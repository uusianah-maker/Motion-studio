import { useEffect, useState } from 'react';
import { MT2_MAKS_PERBAIKI, MT2_MAKS_PERINTAH, MT2_MAKS_TAMBAHAN, MT2_MESIN_GAMBAR_LABEL, MT2_MESIN_GAMBAR_PILIHAN, kunciAdegan } from '../../../../../packages/core/dist/storage/mt2.js';
import type { Mt2GambarAdegan, Mt2ItemAdegan, Mt2MesinGambar } from '../../mt2Api';
import { DaftarTugas, GambarBlob, Kaki, MesinPensiun, PerkiraanBox, TombolBerkas, salinTeks } from './pieces';
import type { Mt2Ctx } from './konteks';
import { detik, jumlahAktif, nomorVariasi, statusAdegan } from './helpers';

/** The prompt the team starts editing from: their own one, else the last one sent without a "perbaiki" part. */
export function perintahAwal(a: Pick<Mt2GambarAdegan, 'prompt' | 'perintah_sendiri'> | undefined): string {
  if (a?.perintah_sendiri) return a.perintah_sendiri;
  const p = a?.prompt ?? '';
  const i = p.indexOf('\n\nPERBAIKAN (paling penting)');
  return i >= 0 ? p.slice(0, i) : p;
}

/** Step 5: one picture per scene per variation (estimate + engine choice first, then ✓ / ↻ / ⬆ per picture). */
export function LangkahAdegan({ ctx }: { ctx: Mt2Ctx }) {
  const { mt2, readOnly, busy, jalankan, proyek, transfer, frames } = ctx;
  const pid = ctx.projectId;
  const aktifV = proyek.variasi.filter((v) => v.aktif);
  const [vidPilih, setVid] = useState('');
  const vid = aktifV.some((x) => x.variasi_id === vidPilih) ? vidPilih : (aktifV[0]?.variasi_id ?? '');
  const [ulang, setUlang] = useState<Mt2ItemAdegan | null>(null);
  // The open "buat ulang / perbaiki / perintah" box: what the team typed for that one picture.
  const [perbaiki, setPerbaiki] = useState('');
  const [perintah, setPerintah] = useState('');
  const [ubahPerintah, setUbahPerintah] = useState(false);
  const [tambahan, setTambahan] = useState(proyek.inti.perintah_tambahan ?? '');
  useEffect(() => setTambahan(proyek.inti.perintah_tambahan ?? ''), [proyek.inti.perintah_tambahan]);
  const bukaUlang = (it: Mt2ItemAdegan, a: Mt2GambarAdegan | undefined, mode: 'ulang' | 'perbaiki' | 'perintah') => {
    setUlang(it);
    setPerbaiki('');
    setPerintah(perintahAwal(a));
    setUbahPerintah(mode === 'perintah');
  };
  const simpanTambahan = () =>
    void jalankan(() => mt2.proyekAtur(pid, { expected_revision: proyek.inti.revision, perintah_tambahan: tambahan.trim() || null })).then((p) => {
      if (p) {
        ctx.setProyek(p);
        ctx.catat(tambahan.trim() ? 'Perintah tambahan disimpan ✓ Berlaku untuk gambar yang dibuat berikutnya.' : 'Perintah tambahan dihapus.');
      }
    });
  const mesin = proyek.inti.mesin_gambar;
  const pensiun = !MT2_MESIN_GAMBAR_PILIHAN.includes(mesin);
  const belumSiap = proyek.adegan.filter((a) => a.gambar.status !== 'siap').length;
  const kunciEstimasi = `${mesin}:${aktifV.map((v) => v.variasi_id).join(',')}:${proyek.adegan.filter((a) => a.gambar.status === 'siap').length}:${transfer?.adegan.length ?? 0}`;
  const adegan = proyek.adegan.filter((a) => a.variasi_id === vid);
  const sceneList = transfer
    ? transfer.adegan.map((s) => ({ id: s.id, kunci: kunciAdegan(s.id), frame: frames[s.gambar_no], dari: s.dari, sampai: s.sampai }))
    : [...new Map(adegan.map((a) => [a.kunci, { id: a.adegan_id, kunci: a.kunci, frame: undefined as string | undefined, dari: 0, sampai: 0 }])).values()];
  // Video used whole: every variation has one picture, so all of them are shown side by side.
  const satu = transfer?.utuh === true && sceneList.length === 1;
  const namaProduk = (id: string) => {
    const x = proyek.variasi.find((q) => q.variasi_id === id);
    return [x?.atasan_id, x?.bawahan_id, x?.lain_id].filter(Boolean).map((q) => proyek.produk.find((p) => p.produk_id === q)?.nama ?? 'produk sudah dibuang').join(' + ');
  };
  const kartu = satu ? aktifV.map((x) => ({ vid: x.variasi_id, s: sceneList[0]! })) : sceneList.map((s) => ({ vid, s }));
  const siapSemua = proyek.adegan.filter((a) => aktifV.some((x) => x.variasi_id === a.variasi_id) && a.gambar.status === 'siap');
  /** Going on = the ready pictures are fine: they are approved here, so nobody has to tick them one by one. */
  const lanjut = async () => {
    if (!readOnly && siapSemua.some((a) => a.keputusan !== 'setuju')) {
      const p = await jalankan(() => mt2.adeganSetujuiSemua(pid));
      if (!p) return;
      ctx.setProyek(p);
    }
    ctx.pindah(4);
  };
  const ganti = (m: Mt2MesinGambar) => void jalankan(() => mt2.proyekAtur(pid, { expected_revision: proyek.inti.revision, mesin_gambar: m })).then((p) => p && ctx.setProyek(p));
  const gantiPensiun = <MesinPensiun lama={MT2_MESIN_GAMBAR_LABEL[mesin]} baru={MT2_MESIN_GAMBAR_LABEL.gpt_image} disabled={busy} onGanti={() => ganti('gpt_image')} />;
  const tugas = proyek.tugas.filter((t) => t.jenis === 'adegan');
  const v = proyek.variasi.find((x) => x.variasi_id === vid);

  const putuskan = (a: Mt2GambarAdegan, setuju: boolean) => void jalankan(() => mt2.adeganPutuskan(pid, a.variasi_id, a.kunci, setuju ? 'setuju' : 'belum')).then((p) => p && ctx.setProyek(p));
  const setujuiSemua = () => void jalankan(() => mt2.adeganSetujuiSemua(pid, vid ? [vid] : undefined)).then((p) => p && ctx.setProyek(p));

  return (
    <>
      <h2>3. Generate gambar</h2>
      <p className="lead">{MT2_MESIN_GAMBAR_LABEL[mesin]} membuat {satu ? '1 gambar untuk tiap video' : '1 gambar per bagian untuk tiap video'}: karakter + baju + lokasi, dengan pose seperti video contoh.</p>
      {aktifV.length === 0 ? (
        <div className="notice info">Belum ada variasi yang dicentang. Susun variasi dulu di langkah 2.</div>
      ) : (
        !readOnly &&
        (pensiun ? (
          gantiPensiun
        ) : (
          <PerkiraanBox
            otomatis
            kunci={kunciEstimasi}
            ambil={() => mt2.adeganPerkiraan(pid, {})}
            setuju={async (token) => {
              const r = await mt2.adeganBuat(pid, {}, token);
              ctx.setProyek(r.proyek);
            }}
            labelSetuju="Setuju, buat gambar"
            disabled={busy || jumlahAktif(proyek.variasi) === 0}
          >
            <select aria-label="Mesin gambar" value={mesin} disabled={busy} onChange={(e) => ganti(e.target.value as Mt2MesinGambar)}>
              {MT2_MESIN_GAMBAR_PILIHAN.map((m) => (
                <option key={m} value={m}>
                  Mesin: {MT2_MESIN_GAMBAR_LABEL[m]}
                  {ctx.mesin && !(m === 'otomatis' ? ctx.mesin.gpt_image || ctx.mesin.nano_9router : ctx.mesin[m]) ? ' · belum tersambung' : ''}
                </option>
              ))}
            </select>
          </PerkiraanBox>
        ))
      )}
      {aktifV.length > 0 && (
        <div className="card mt2Gap" data-perintah-tambahan>
          <label className="mt2Inline" style={{ display: 'block' }}>
            <b>Perintah tambahan untuk semua gambar</b>
            <span className="mt2Meta"> · berlaku untuk semua gambar di proyek ini, dikirim ke AI bersama perintah otomatis</span>
            <textarea
              aria-label="Perintah tambahan untuk semua gambar"
              rows={3}
              style={{ width: '100%', marginTop: 6 }}
              maxLength={MT2_MAKS_TAMBAHAN}
              placeholder="Contoh: badan selalu menghadap kamera, kemeja dimasukkan ke celana, cahaya terang seperti siang hari."
              value={tambahan}
              disabled={busy || readOnly}
              onChange={(e) => setTambahan(e.target.value)}
            />
          </label>
          {!readOnly && (
            <div className="row" style={{ gap: 8, marginTop: 4 }}>
              <button className="btn small primary" disabled={busy || tambahan.trim() === (proyek.inti.perintah_tambahan ?? '')} onClick={simpanTambahan}>
                Simpan perintah tambahan
              </button>
              <span className="mt2Meta">
                {tambahan.length}/{MT2_MAKS_TAMBAHAN} huruf. Gambar yang sudah jadi tidak berubah; buat ulang gambar yang mau ikut perintah ini.
              </span>
            </div>
          )}
        </div>
      )}
      <DaftarTugas tugas={tugas} judul="Proses gambar adegan" readOnly={readOnly} onBatalSemua={() => void jalankan(() => mt2.adeganBatal(pid)).then((r) => r && ctx.setProyek(r.proyek))} />

      {aktifV.length > 0 && (
        <>
          <div className="row wrap" style={{ margin: '14px 0 8px' }}>
            {!satu && <span className="mt2Meta">Variasi:</span>}
            {!satu && <select aria-label="Variasi" value={vid} onChange={(e) => setVid(e.target.value)}>
              {aktifV.map((x) => (
                <option key={x.variasi_id} value={x.variasi_id}>
                  {nomorVariasi(x.variasi_id)} · {[x.atasan_id, x.bawahan_id, x.lain_id].filter(Boolean).map((id) => proyek.produk.find((p) => p.produk_id === id)?.nama ?? 'produk sudah dibuang').join(' + ')} · {ctx.pustaka?.lokasi.find((l) => l.lokasi_id === x.lokasi_id)?.nama ?? x.lokasi_id}
                </option>
              ))}
            </select>}
            {!readOnly && !satu && adegan.some((a) => a.gambar.status === 'siap' && a.keputusan !== 'setuju') && (
              <button className="btn small" disabled={busy} onClick={setujuiSemua}>
                ✓ Setujui semua yang siap
              </button>
            )}
            {belumSiap > 0 && <span className="mt2Meta">{belumSiap} gambar belum siap</span>}
          </div>
          <div className={`mt2Grid ${satu ? 'g3' : 'g5'}`} aria-label="Gambar adegan">
            {kartu.map(({ vid, s }, i) => {
              const a = proyek.adegan.find((x) => x.variasi_id === vid && x.kunci === s.kunci);
              const st = statusAdegan(a);
              return (
                <div key={`${vid}/${s.kunci}`} className="mt2Scene" data-kunci={s.kunci}>
                  <div className="mt2Pair">
                    <div className="mt2Frame ref">{s.frame ? <img className="mt2Img" src={s.frame} alt={`Contoh adegan ${i + 1}`} /> : <span>contoh{!satu && <><br />adegan {i + 1}</>}</span>}</div>
                    <div className="mt2Frame ai">
                      {a ? <GambarBlob muat={() => mt2.adeganGambar(pid, a.variasi_id, a.kunci)} muatAsli={() => mt2.adeganGambar(pid, a.variasi_id, a.kunci, 'asli')} versi={a.gambar.versi} aktif={a.gambar.status === 'siap'} alt={`Gambar adegan ${i + 1} ${nomorVariasi(vid)}`} kosong={a.gambar.status === 'gagal' ? (a.gambar.alasan ?? 'gagal') : st.teks} /> : <span>{st.teks}</span>}
                    </div>
                  </div>
                  <div className="mt2SceneBody">
                    <div className="small">
                      {satu ? <b>{nomorVariasi(vid)}</b> : `adegan ${i + 1}`}
                      {satu && ` · ${namaProduk(vid)}`}
                      {!satu && s.sampai ? ` · ${detik(s.sampai - s.dari)}` : ''}
                    </div>
                    <span className={`mt2Tag ${st.kelas}`}>{st.teks}</span>
                    {a?.gambar.alasan && (a.gambar.status === 'gagal' || a.gambar.status === 'siap') && <div className="mt2Meta mt2Warn">{a.gambar.alasan}</div>}
                    {a?.gambar.sumber === 'manual' && <span className="mt2Meta"> · diganti manual</span>}
                    {a?.perintah_sendiri && <div className="mt2Meta">✎ memakai perintah sendiri</div>}
                    {a?.prompt && (
                      <details className="small">
                        <summary>Lihat perintah AI</summary>
                        <p className="transferPrompt">{a.prompt}</p>
                        <button className="btn small" onClick={() => void salinTeks(a.prompt).then(() => ctx.catat('Perintah gambar disalin ✓'), () => ctx.catat('Browser menolak menyalin.'))}>
                          ⧉ Salin
                        </button>
                      </details>
                    )}
                    {!readOnly && (
                      <div className="row" style={{ marginTop: 8, gap: 4, flexWrap: 'wrap' }}>
                        <button className="btn small" title="Setujui / batalkan setuju" aria-label={`Setujui adegan ${i + 1}`} disabled={busy || a?.gambar.status !== 'siap'} onClick={() => a && putuskan(a, a.keputusan !== 'setuju')}>
                          ✓
                        </button>
                        <button className="btn small" title="Buat ulang gambar ini" aria-label={`Buat ulang adegan ${i + 1}`} disabled={busy || !a || a.gambar.status === 'antre' || a.gambar.status === 'membuat'} onClick={() => bukaUlang({ variasi_id: vid, kunci: s.kunci }, a, 'ulang')}>
                          ↻
                        </button>
                        <button className="btn small" title="Perbaiki gambar ini (gambar sekarang jadi dasar)" aria-label={`Perbaiki adegan ${i + 1}`} disabled={busy || a?.gambar.status !== 'siap'} onClick={() => bukaUlang({ variasi_id: vid, kunci: s.kunci }, a, 'perbaiki')}>
                          ✎ Perbaiki
                        </button>
                        <button className="btn small" title="Tulis sendiri perintah ke AI untuk gambar ini" aria-label={`Perintah adegan ${i + 1}`} disabled={busy || !a || a.gambar.status === 'antre' || a.gambar.status === 'membuat'} onClick={() => bukaUlang({ variasi_id: vid, kunci: s.kunci }, a, 'perintah')}>
                          ✎ Perintah
                        </button>
                        <TombolBerkas teks="⬆ Ganti" aria={`Ganti gambar adegan ${i + 1} dengan file sendiri`} disabled={busy || !a || a.gambar.status === 'antre' || a.gambar.status === 'membuat'} onPilih={(f) => void jalankan(() => mt2.adeganGanti(pid, vid, s.kunci, f)).then((p) => p && ctx.setProyek(p))} />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {sceneList.length === 0 && <p className="mt2Meta">Video contoh belum selesai dibaca. Tunggu langkah 1 selesai dulu.</p>}
          </div>
          {v && ulang && !readOnly && pensiun && gantiPensiun}
          {v && ulang && !readOnly && !pensiun && (() => {
            const a = proyek.adegan.find((x) => x.variasi_id === ulang.variasi_id && x.kunci === ulang.kunci);
            const bisaPerbaiki = a?.gambar.status === 'siap';
            const awal = perintahAwal(a);
            const berubah = ubahPerintah && perintah.trim() !== awal.trim();
            const kirim: Mt2ItemAdegan = { variasi_id: ulang.variasi_id, kunci: ulang.kunci };
            if (berubah) kirim.perintah = perintah.trim() || null;
            if (bisaPerbaiki && perbaiki.trim()) kirim.perbaiki = perbaiki.trim();
            return (
              <PerkiraanBox
                otomatis
                judul={`${perbaiki.trim() ? 'Perbaiki' : 'Buat ulang'} ${nomorVariasi(ulang.variasi_id)}${satu ? '' : ` · adegan ${ulang.kunci.slice(1)}`}`}
                kunci={`${ulang.variasi_id}/${ulang.kunci}:${mesin}`}
                ambil={() => mt2.adeganPerkiraan(pid, { item: [{ variasi_id: ulang.variasi_id, kunci: ulang.kunci }] })}
                setuju={async (token) => {
                  const r = await mt2.adeganBuat(pid, { item: [kirim] }, token);
                  ctx.setProyek(r.proyek);
                  setUlang(null);
                }}
                labelSetuju={perbaiki.trim() ? 'Setuju, perbaiki gambar' : 'Setuju, buat ulang'}
                gulir
                onBatal={() => setUlang(null)}
              >
                <div style={{ width: '100%' }} data-kotak-perintah>
                  {bisaPerbaiki && (
                    <label style={{ display: 'block', marginBottom: 8 }}>
                      <b>Perbaiki gambar ini</b>
                      <span className="mt2Meta"> · gambar sekarang jadi dasar, AI hanya mengubah yang kamu tulis. Kosongkan untuk membuat dari nol.</span>
                      <textarea
                        aria-label="Yang perlu diperbaiki"
                        rows={2}
                        style={{ width: '100%', marginTop: 4 }}
                        maxLength={MT2_MAKS_PERBAIKI}
                        placeholder="Contoh: tangan kiri di pinggang seperti video contoh, badan agak menyamping ke kanan."
                        value={perbaiki}
                        onChange={(e) => setPerbaiki(e.target.value)}
                      />
                    </label>
                  )}
                  {!ubahPerintah ? (
                    <button className="btn small" onClick={() => setUbahPerintah(true)}>
                      ✎ Ubah perintah lengkap ke AI
                    </button>
                  ) : (
                    <label style={{ display: 'block' }}>
                      <b>Perintah lengkap ke AI</b>
                      <span className="mt2Meta"> · tulis sendiri bebas. Disimpan untuk gambar ini, dipakai lagi kalau dibuat ulang.</span>
                      <textarea aria-label="Perintah lengkap ke AI" rows={10} style={{ width: '100%', marginTop: 4, fontSize: 12 }} maxLength={MT2_MAKS_PERINTAH} value={perintah} onChange={(e) => setPerintah(e.target.value)} />
                      <div className="row" style={{ gap: 8 }}>
                        <span className="mt2Meta">
                          {perintah.length}/{MT2_MAKS_PERINTAH} huruf{berubah ? ' · diubah' : ''}
                        </span>
                        {a?.perintah_sendiri && (
                          <button className="btn small" title="Hapus perintah sendiri, kembali ke perintah buatan mesin" onClick={() => setPerintah('')}>
                            ↺ Kembalikan perintah otomatis
                          </button>
                        )}
                      </div>
                      {a?.perintah_sendiri && !perintah.trim() && <div className="mt2Meta">Perintah otomatis dipakai lagi waktu gambar ini dibuat ulang.</div>}
                    </label>
                  )}
                </div>
              </PerkiraanBox>
            );
          })()}
        </>
      )}
      <Kaki nomor={3} pindah={ctx.pindah} lanjut={siapSemua.some((a) => a.keputusan !== 'setuju') ? 'Gambar sudah pas, lanjut: Generate video' : 'Lanjut: Generate video'} lanjutNonaktif={busy} onLanjut={() => void lanjut()} />
    </>
  );
}
