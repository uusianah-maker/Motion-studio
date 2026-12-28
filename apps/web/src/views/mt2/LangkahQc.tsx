import { useState } from 'react';
import { MT2_MESIN_GERAK_LABEL, MT2_MESIN_GERAK_PILIHAN } from '../../../../../packages/core/dist/storage/mt2.js';
import type { Mt2ItemAdegan, Mt2Potongan } from '../../mt2Api';
import { DaftarTugas, Kaki, MesinPensiun, PerkiraanBox, SkorQc, TombolBerkas, VideoPutar } from './pieces';
import type { Mt2Ctx } from './konteks';
import { KEPUTUSAN_TEKS, nomorVariasi, potonganUsang, tugasUlangPotongan } from './helpers';

/** Step 7: scored clips. Nothing is rejected automatically; the team decides (✓ / ↻ / ✎) and it is logged. */
export function LangkahQc({ ctx }: { ctx: Mt2Ctx }) {
  const { mt2, readOnly, busy, jalankan, proyek, transfer, frames } = ctx;
  const pid = ctx.projectId;
  const mesinGerak = proyek.inti?.mesin_gerak ?? 'omni';
  const pensiun = !MT2_MESIN_GERAK_PILIHAN.includes(mesinGerak);
  const aktifIds = proyek.variasi.filter((v) => v.aktif).map((v) => v.variasi_id);
  const [saring, setSaring] = useState('semua');
  const [ulang, setUlang] = useState<(Mt2ItemAdegan & { dulu: Mt2Potongan['keputusan'] }) | null>(null);
  const urut = (k: string) => Number(/\d+/.exec(k)?.[0] ?? 0);
  const semua = proyek.potongan.filter((p) => aktifIds.includes(p.variasi_id)).sort((a, b) => a.variasi_id.localeCompare(b.variasi_id, undefined, { numeric: true }) || urut(a.kunci) - urut(b.kunci));
  const siap = semua.filter((p) => p.status === 'siap');
  const tampil = saring === 'semua' ? siap : siap.filter((p) => p.variasi_id === saring);
  // A clip being made again is not "gone": the old one is replaced when the new one arrives.
  const sedangUlang = semua.filter((p) => (p.status === 'antre' || p.status === 'membuat') && p.versi > 0 && (saring === 'semua' || p.variasi_id === saring));
  const belumNilai = siap.filter((p) => !p.qc).length;
  const tugas = proyek.tugas.filter((t) => t.jenis === 'qc');
  const frameDari = (p: Mt2Potongan): string | undefined => {
    const s = transfer?.adegan.find((x) => x.id === p.adegan_id);
    return s ? frames[s.gambar_no] : undefined;
  };
  const put = (p: Mt2Potongan, k: 'setuju' | 'ulang' | 'ganti') =>
    jalankan(() => mt2.qcPutuskan(pid, p.variasi_id, p.kunci, k)).then((x) => {
      if (x) ctx.setProyek(x);
      return x;
    });
  const nilai = (ids?: string[]) => void jalankan(() => mt2.qcNilai(pid, ids)).then((x) => x && ctx.setProyek(x.proyek));
  const ratakan = siap.filter((p) => p.qc).length;

  return (
    <>
      <h2>7. Cek mutu</h2>
      <p className="lead">Tiap potongan dapat skor. Tidak ada yang ditolak otomatis, kamu yang memutuskan.</p>
      <div className="row wrap mt2Gap">
        <label className="mt2Inline">
          Tampilkan
          <select aria-label="Saring variasi" value={saring} onChange={(e) => setSaring(e.target.value)}>
            <option value="semua">Semua variasi</option>
            {aktifIds.map((id) => (
              <option key={id} value={id}>
                {nomorVariasi(id)}
              </option>
            ))}
          </select>
        </label>
        {!readOnly && (
          <button className="btn small" disabled={busy || siap.length === 0} onClick={() => nilai(saring === 'semua' ? undefined : [saring])}>
            {belumNilai ? `Nilai ${belumNilai} potongan (gratis, di PC ini)` : '↻ Nilai ulang'}
          </button>
        )}
        <span className="mt2Meta">
          {siap.length} potongan jadi · {ratakan} sudah dinilai
          {sedangUlang.length > 0 && ` · ${sedangUlang.length} sedang dibuat ulang`}
        </span>
      </div>
      <DaftarTugas tugas={tugas} judul="Menilai" readOnly />
      <DaftarTugas tugas={tugasUlangPotongan(proyek.tugas, proyek.potongan)} judul="Membuat ulang potongan" readOnly={readOnly} onBatalSemua={() => void jalankan(() => mt2.gerakBatal(pid, true)).then((x) => x && ctx.setProyek(x.proyek))} />
      {siap.length === 0 && sedangUlang.length === 0 && (
        <div className="notice info">
          Belum ada potongan video yang jadi. Gerakkan gambarnya dulu di langkah 6.{' '}
          <button className="btn small" onClick={() => ctx.pindah(6)}>
            ← Ke langkah 6
          </button>
        </div>
      )}
      <div className="mt2Grid g3" aria-label="Kartu cek mutu">
        {tampil.map((p) => {
          const frame = frameDari(p);
          const nomor = urut(p.kunci);
          return (
            <div key={`${p.variasi_id}/${p.kunci}`} className="mt2Scene" data-potongan={`${p.variasi_id}/${p.kunci}`}>
              <div className="mt2Pair">
                <div className="mt2Frame ref">{frame ? <img className="mt2Img" src={frame} alt={`Contoh adegan ${nomor}`} /> : <span>contoh {nomor}</span>}</div>
                <div className="mt2Frame ai">
                  <VideoPutar tautan={() => mt2.gerakPutar(pid, p.variasi_id, p.kunci)} versi={p.versi} label={`hasil ${nomorVariasi(p.variasi_id)} potongan ${nomor}`} />
                </div>
              </div>
              <div className="mt2SceneBody">
                <div className="mt2Qrow">
                  <b>
                    {nomorVariasi(p.variasi_id)} · potongan {nomor}
                  </b>
                  <span className={`mt2Tag ${p.keputusan === 'setuju' ? 'g' : p.keputusan === 'belum' ? 'n' : 'w'}`}>{KEPUTUSAN_TEKS[p.keputusan]}</span>
                </div>
                {p.qc ? <SkorQc qc={p.qc} /> : <p className="mt2Meta">Belum dinilai.</p>}
                {potonganUsang(p, proyek.adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci)) && (
                  <p className="mt2Meta mt2Warn">Potongan ini dibuat dari gambar adegan yang sudah diganti, jadi belum bisa digabung. Gerakkan ulang di langkah 6 (kalau gambar barunya belum disetujui, setujui dulu di langkah 5).</p>
                )}
                {p.alasan && <p className="mt2Meta mt2Warn">{p.alasan}</p>}
                {p.sumber === 'manual' && <p className="mt2Meta">Video ini diganti manual.</p>}
                {!readOnly && (
                  <div className="row wrap" style={{ marginTop: 8, gap: 4 }}>
                    <button className="btn small" disabled={busy} aria-label={`Setujui ${nomorVariasi(p.variasi_id)} potongan ${nomor}`} onClick={() => void put(p, 'setuju')}>
                      ✓ Setujui
                    </button>
                    <button
                      className="btn small"
                      disabled={busy}
                      aria-label={`Ulang ${nomorVariasi(p.variasi_id)} potongan ${nomor}`}
                      onClick={() => setUlang({ variasi_id: p.variasi_id, kunci: p.kunci, dulu: p.keputusan })}
                    >
                      ↻ Ulang
                    </button>
                    <TombolBerkas
                      teks="✎ Ganti manual"
                      accept="video/*"
                      disabled={busy}
                      aria={`Ganti video ${nomorVariasi(p.variasi_id)} potongan ${nomor} dengan file sendiri`}
                      onPilih={(f) =>
                        void jalankan(() => mt2.gerakGanti(pid, p.variasi_id, p.kunci, f)).then((x) => {
                          if (!x) return;
                          ctx.setProyek(x);
                          nilai([p.variasi_id]);
                        })
                      }
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {sedangUlang.map((p) => (
          <div key={`ulang-${p.variasi_id}/${p.kunci}`} className="mt2Scene" data-potongan-ulang={`${p.variasi_id}/${p.kunci}`}>
            <div className="mt2SceneBody">
              <div className="mt2Qrow">
                <b>
                  {nomorVariasi(p.variasi_id)} · potongan {urut(p.kunci)}
                </b>
                <span className="mt2Tag w">sedang dibuat ulang…</span>
              </div>
              <p className="mt2Meta">{p.status === 'antre' ? 'Menunggu giliran dibuat ulang.' : 'Sedang dibuat ulang.'} Selama menunggu, potongan ini belum ikut digabung di langkah 8. Kalau pembuatan ulang dibatalkan (tombol Batalkan di atas) atau gagal, potongan yang lama dan keputusanmu kembali dipakai.</p>
            </div>
          </div>
        ))}
      </div>
      {ulang && !readOnly && pensiun && (
        <MesinPensiun lama={MT2_MESIN_GERAK_LABEL[mesinGerak]} baru="Motion Control" disabled={busy} onGanti={() => void jalankan(() => mt2.proyekAtur(pid, { expected_revision: proyek.inti.revision, mesin_gerak: 'motion_control' })).then((p) => p && ctx.setProyek(p))} />
      )}
      {ulang && !readOnly && !pensiun && (
        <PerkiraanBox
          otomatis
          judul={`Gerakkan ulang ${nomorVariasi(ulang.variasi_id)} · potongan ${ulang.kunci.slice(1)}`}
          kunci={`${ulang.variasi_id}/${ulang.kunci}`}
          ambil={() => mt2.gerakPerkiraan(pid, { item: [{ variasi_id: ulang.variasi_id, kunci: ulang.kunci }] })}
          setuju={async (token) => {
            // The "redo" decision is written only now, once the cost is approved; closing the box changes nothing.
            const item = { variasi_id: ulang.variasi_id, kunci: ulang.kunci };
            const dicatat = await mt2.qcPutuskan(pid, item.variasi_id, item.kunci, 'ulang');
            ctx.setProyek(dicatat);
            try {
              const x = await mt2.gerakBuat(pid, { item: [item] }, token);
              ctx.setProyek(x.proyek);
            } catch (e) {
              // Refused after all: put the earlier decision back (a clip never decided goes back to 'belum').
              try {
                ctx.setProyek(await mt2.qcPutuskan(pid, item.variasi_id, item.kunci, ulang.dulu));
              } catch {
                /* the refusal below is the message to show */
              }
              throw e;
            }
            setUlang(null);
          }}
          labelSetuju="Setuju, gerakkan ulang"
          gulir
          onBatal={() => setUlang(null)}
        />
      )}
      <Kaki nomor={7} pindah={ctx.pindah} lanjut="Lanjut: Gabung" />
    </>
  );
}
