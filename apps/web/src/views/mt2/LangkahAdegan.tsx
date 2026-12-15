import { useState } from 'react';
import { MT2_MESIN_GAMBAR_LABEL, kunciAdegan } from '../../../../../packages/core/dist/storage/mt2.js';
import type { Mt2GambarAdegan, Mt2ItemAdegan, Mt2MesinGambar } from '../../mt2Api';
import { DaftarTugas, GambarBlob, Kaki, PerkiraanBox, TombolBerkas, salinTeks } from './pieces';
import type { Mt2Ctx } from './konteks';
import { detik, jumlahAktif, nomorVariasi, statusAdegan } from './helpers';

/** Step 5: one picture per scene per variation (estimate + engine choice first, then ✓ / ↻ / ⬆ per picture). */
export function LangkahAdegan({ ctx }: { ctx: Mt2Ctx }) {
  const { mt2, readOnly, busy, jalankan, proyek, transfer, frames } = ctx;
  const pid = ctx.projectId;
  const aktifV = proyek.variasi.filter((v) => v.aktif);
  const [vidPilih, setVid] = useState('');
  const vid = aktifV.some((x) => x.variasi_id === vidPilih) ? vidPilih : (aktifV[0]?.variasi_id ?? '');
  const [ulang, setUlang] = useState<Mt2ItemAdegan | null>(null);
  const mesin = proyek.inti.mesin_gambar;
  const belumSiap = proyek.adegan.filter((a) => a.gambar.status !== 'siap').length;
  const kunciEstimasi = `${mesin}:${aktifV.map((v) => v.variasi_id).join(',')}:${proyek.adegan.filter((a) => a.gambar.status === 'siap').length}:${transfer?.adegan.length ?? 0}`;
  const adegan = proyek.adegan.filter((a) => a.variasi_id === vid);
  const sceneList = transfer
    ? transfer.adegan.map((s) => ({ id: s.id, kunci: kunciAdegan(s.id), frame: frames[s.gambar_no], dari: s.dari, sampai: s.sampai }))
    : [...new Map(adegan.map((a) => [a.kunci, { id: a.adegan_id, kunci: a.kunci, frame: undefined as string | undefined, dari: 0, sampai: 0 }])).values()];
  const ganti = (m: Mt2MesinGambar) => void jalankan(() => mt2.proyekAtur(pid, { expected_revision: proyek.inti.revision, mesin_gambar: m })).then((p) => p && ctx.setProyek(p));
  const tugas = proyek.tugas.filter((t) => t.jenis === 'adegan');
  const v = proyek.variasi.find((x) => x.variasi_id === vid);

  const putuskan = (a: Mt2GambarAdegan, setuju: boolean) => void jalankan(() => mt2.adeganPutuskan(pid, a.variasi_id, a.kunci, setuju ? 'setuju' : 'belum')).then((p) => p && ctx.setProyek(p));
  const setujuiSemua = () => void jalankan(() => mt2.adeganSetujuiSemua(pid, vid ? [vid] : undefined)).then((p) => p && ctx.setProyek(p));

  return (
    <>
      <h2>5. Gambar adegan</h2>
      <p className="lead">{MT2_MESIN_GAMBAR_LABEL[mesin]} membuat 1 gambar per adegan untuk tiap variasi: karakter + produk + lokasi, dengan pose seperti video contoh.</p>
      {aktifV.length === 0 ? (
        <div className="notice info">Belum ada variasi yang dicentang. Susun variasi dulu di langkah 4.</div>
      ) : (
        !readOnly && (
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
              {(Object.keys(MT2_MESIN_GAMBAR_LABEL) as Mt2MesinGambar[]).map((m) => (
                <option key={m} value={m}>
                  Mesin: {MT2_MESIN_GAMBAR_LABEL[m]}
                </option>
              ))}
            </select>
          </PerkiraanBox>
        )
      )}
      <DaftarTugas tugas={tugas} judul="Proses gambar adegan" readOnly={readOnly} onBatalSemua={() => void jalankan(() => mt2.adeganBatal(pid)).then((r) => r && ctx.setProyek(r.proyek))} />

      {aktifV.length > 0 && (
        <>
          <div className="row wrap" style={{ margin: '14px 0 8px' }}>
            <span className="mt2Meta">Variasi:</span>
            <select aria-label="Variasi" value={vid} onChange={(e) => setVid(e.target.value)}>
              {aktifV.map((x) => (
                <option key={x.variasi_id} value={x.variasi_id}>
                  {nomorVariasi(x.variasi_id)} · {[x.atasan_id, x.bawahan_id, x.lain_id].filter(Boolean).map((id) => proyek.produk.find((p) => p.produk_id === id)?.nama ?? 'produk sudah dibuang').join(' + ')} · {ctx.pustaka?.lokasi.find((l) => l.lokasi_id === x.lokasi_id)?.nama ?? x.lokasi_id}
                </option>
              ))}
            </select>
            {!readOnly && adegan.some((a) => a.gambar.status === 'siap' && a.keputusan !== 'setuju') && (
              <button className="btn small" disabled={busy} onClick={setujuiSemua}>
                ✓ Setujui semua yang siap
              </button>
            )}
            {belumSiap > 0 && <span className="mt2Meta">{belumSiap} gambar belum siap</span>}
          </div>
          <div className="mt2Grid g5" aria-label="Gambar adegan">
            {sceneList.map((s, i) => {
              const a = adegan.find((x) => x.kunci === s.kunci);
              const st = statusAdegan(a);
              return (
                <div key={s.kunci} className="mt2Scene" data-kunci={s.kunci}>
                  <div className="mt2Pair">
                    <div className="mt2Frame ref">{s.frame ? <img className="mt2Img" src={s.frame} alt={`Contoh adegan ${i + 1}`} /> : <span>contoh<br />adegan {i + 1}</span>}</div>
                    <div className="mt2Frame ai">
                      {a ? <GambarBlob muat={() => mt2.adeganGambar(pid, a.variasi_id, a.kunci)} muatAsli={() => mt2.adeganGambar(pid, a.variasi_id, a.kunci, 'asli')} versi={a.gambar.versi} aktif={a.gambar.status === 'siap'} alt={`Gambar adegan ${i + 1} ${nomorVariasi(vid)}`} kosong={a.gambar.status === 'gagal' ? (a.gambar.alasan ?? 'gagal') : st.teks} /> : <span>{st.teks}</span>}
                    </div>
                  </div>
                  <div className="mt2SceneBody">
                    <div className="small">
                      adegan {i + 1}
                      {s.sampai ? ` · ${detik(s.sampai - s.dari)}` : ''}
                    </div>
                    <span className={`mt2Tag ${st.kelas}`}>{st.teks}</span>
                    {a?.gambar.alasan && (a.gambar.status === 'gagal' || a.gambar.status === 'siap') && <div className="mt2Meta mt2Warn">{a.gambar.alasan}</div>}
                    {a?.gambar.sumber === 'manual' && <span className="mt2Meta"> · diganti manual</span>}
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
                      <div className="row" style={{ marginTop: 8, gap: 4 }}>
                        <button className="btn small" title="Setujui / batalkan setuju" aria-label={`Setujui adegan ${i + 1}`} disabled={busy || a?.gambar.status !== 'siap'} onClick={() => a && putuskan(a, a.keputusan !== 'setuju')}>
                          ✓
                        </button>
                        <button className="btn small" title="Buat ulang gambar ini" aria-label={`Buat ulang adegan ${i + 1}`} disabled={busy || !a || a.gambar.status === 'antre' || a.gambar.status === 'membuat'} onClick={() => setUlang({ variasi_id: vid, kunci: s.kunci })}>
                          ↻
                        </button>
                        <TombolBerkas teks="⬆ Ganti" aria={`Ganti gambar adegan ${i + 1} dengan file sendiri`} disabled={busy || !a || a.gambar.status === 'antre' || a.gambar.status === 'membuat'} onPilih={(f) => void jalankan(() => mt2.adeganGanti(pid, vid, s.kunci, f)).then((p) => p && ctx.setProyek(p))} />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {sceneList.length === 0 && <p className="mt2Meta">Adegan video contoh belum terbaca. Selesaikan langkah 1 dulu.</p>}
          </div>
          {v && ulang && !readOnly && (
            <PerkiraanBox
              otomatis
              judul={`Buat ulang ${nomorVariasi(ulang.variasi_id)} · adegan ${ulang.kunci.slice(1)}`}
              kunci={`${ulang.variasi_id}/${ulang.kunci}:${mesin}`}
              ambil={() => mt2.adeganPerkiraan(pid, { item: [ulang] })}
              setuju={async (token) => {
                const r = await mt2.adeganBuat(pid, { item: [ulang] }, token);
                ctx.setProyek(r.proyek);
                setUlang(null);
              }}
              labelSetuju="Setuju, buat ulang"
              gulir
              onBatal={() => setUlang(null)}
            />
          )}
        </>
      )}
      <Kaki nomor={5} pindah={ctx.pindah} lanjut="Lanjut: Gerakkan" />
    </>
  );
}
