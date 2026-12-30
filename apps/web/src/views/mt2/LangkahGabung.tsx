import { useState } from 'react';
import { DaftarTugas, VideoPutar, simpanBerkas } from './pieces';
import type { Mt2Ctx } from './konteks';
import { detik, hambatanVariasi, hasilUsang, nomorVariasi, opsKeTimeline, potonganUsang, skorRataVariasi } from './helpers';
import { PILIHAN_UKURAN, type UkuranRender } from '../ukuranRender';

const MUSIK_TEKS = { contoh: 'musik dari video contoh', upload: 'musik unggahan sendiri', pustaka: 'musik dari pustaka brand', tanpa: 'tanpa musik' } as const;

/** Step 8: join the approved clips + music into one 9:16 video per variation; download one / all (ZIP) / open in the Editor. */
export function LangkahGabung({ ctx, onUlang }: { ctx: Mt2Ctx; onUlang?: () => void }) {
  const { mt2, readOnly, busy, jalankan, proyek } = ctx;
  const pid = ctx.projectId;
  const aktif = proyek.variasi.filter((v) => v.aktif);
  const [vidPilih, setVid] = useState('');
  const vid = aktif.some((v) => v.variasi_id === vidPilih) ? vidPilih : (aktif[0]?.variasi_id ?? '');
  const hasilDari = (id: string) => proyek.hasil.find((h) => h.variasi_id === id);
  const h = hasilDari(vid);
  const jadi = aktif.filter((v) => hasilDari(v.variasi_id)?.status === 'siap');
  const usang = (id: string) => hasilUsang(hasilDari(id), proyek.potongan, id, proyek.adegan);
  // Same test the server applies: every scene of the variation has a ready clip, approved, made from the current scene picture. One missing scene = the whole variation is refused.
  const bisaGabung = (id: string) => {
    const adegan = proyek.adegan.filter((a) => a.variasi_id === id);
    return adegan.length > 0 && adegan.every((a) => {
      const p = proyek.potongan.find((x) => x.variasi_id === id && x.kunci === a.kunci);
      return !!p && p.status === 'siap' && p.keputusan === 'setuju' && !potonganUsang(p, a);
    });
  };
  // Ukuran video: mulai dari ukuran hasil yang sudah ada, supaya tidak dianggap perlu digabung ulang.
  const [ukuranPilih, setUkuranPilih] = useState<UkuranRender | null>(null);
  const ukuranHasil = aktif.map((v) => hasilDari(v.variasi_id)).filter((x) => x?.status === 'siap').map((x) => x!.ukuran ?? 1080);
  const ukuran = ukuranPilih ?? ((ukuranHasil.length ? Math.max(...ukuranHasil) : 1080) as UkuranRender);
  const bedaUkuran = (id: string) => hasilDari(id)?.status === 'siap' && (hasilDari(id)!.ukuran ?? 1080) !== ukuran;
  // Needs joining: no result yet, made from older clips, or another size is chosen.
  const perluGabung = aktif.filter((v) => hasilDari(v.variasi_id)?.status !== 'siap' || usang(v.variasi_id) || bedaUkuran(v.variasi_id));
  const siapDigabung = perluGabung.filter((v) => bisaGabung(v.variasi_id));
  const belumBisa = perluGabung.length - siapDigabung.length;
  // Why the others cannot be joined, by the first step that is still open (5 picture, 6 clip, 7 approval).
  const hambatan = perluGabung.filter((v) => !bisaGabung(v.variasi_id)).map((v) => hambatanVariasi(proyek.adegan, proyek.potongan, v.variasi_id).langkah);
  const jumlahDi = (n: 5 | 6 | 7) => hambatan.filter((x) => x === n).length;
  const alasanBelumBisa = [
    jumlahDi(5) > 0 && `${jumlahDi(5)} di antaranya karena gambar adegannya belum semua disetujui (langkah 3, lalu digerakkan di langkah 4)`,
    jumlahDi(6) > 0 && `${jumlahDi(6)} di antaranya karena potongannya belum digerakkan atau perlu digerakkan ulang (langkah 4)`,
    jumlahDi(7) > 0 && `${jumlahDi(7)} di antaranya karena potongannya belum semua disetujui (Cek mutu)`,
  ].filter((x): x is string => !!x);
  const usangIni = usang(vid);
  const klip = proyek.potongan.filter((p) => p.variasi_id === vid).sort((a, b) => Number(/\d+/.exec(a.kunci)?.[0] ?? 0) - Number(/\d+/.exec(b.kunci)?.[0] ?? 0));
  const bisaIni = bisaGabung(vid);
  // What still blocks this variation: picture not approved (5), clip not made (6, clips made from an old picture are told apart below), clip not approved (7).
  const hb = hambatanVariasi(proyek.adegan, proyek.potongan, vid);
  const belumSetuju = hb.setuju;
  // Clips made from a scene picture that was redone afterwards: the server refuses to join them until they are moved again (step 6).
  const klipLama = klip.filter((p) => potonganUsang(p, proyek.adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci)));
  const tugas = proyek.tugas.filter((t) => t.jenis === 'gabung');
  const skor = h?.skor_rata ?? skorRataVariasi(proyek.potongan, vid);
  const gabung = (ids?: string[]) => void jalankan(() => mt2.gabung(pid, ids, ukuran)).then((r) => {
    if (!r) return;
    ctx.setProyek(r.proyek);
    if (r.ditolak?.length) ctx.catat(r.ditolak.map((d) => `${nomorVariasi(d.variasi_id)}: ${d.alasan}`).join(' · '));
  });
  /** Puts the video on the timeline first, so the team need not look it up in Media (or download and upload it again). */
  const bukaEditor = async () => {
    const buka = ctx.bukaProyek;
    if (!buka) return ctx.catat(`Video sudah masuk Media proyek ini (${pid}). Buka proyek itu dari daftar di menu Edit.`);
    const ref = h?.ref;
    if (ref && !readOnly) {
      // A failed placing never blocks opening: the video is in Media anyway.
      await jalankan(async () => {
        const [p, media] = await Promise.all([ctx.api.project(pid), ctx.api.media({ scope: 'project', project_id: pid })]);
        const ms = media.find((m) => m.media_id === ref.media_id)?.versions.find((v) => v.version_id === ref.version_id)?.probe?.duration_ms ?? 0;
        const ops = opsKeTimeline(p.timeline.tracks, ref, ms);
        if (ops.length) await ctx.api.editProject(pid, p.revision, ops);
      });
    }
    buka(pid);
  };
  const unduh = () =>
    void jalankan(async () => {
      const b = await mt2.hasilUnduh(pid, vid);
      simpanBerkas(b, h?.nama_file ?? `${vid}.mp4`);
    });
  const unduhZip = () =>
    void jalankan(async () => {
      const b = await mt2.hasilZip(pid);
      simpanBerkas(b, `motion-transfer-${pid}.zip`);
    });

  return (
    <>
      <h2>Video jadi</h2>
      <p className="lead">Video 9:16 lengkap dengan musiknya, siap diunduh atau dibuka di Editor.</p>
      {aktif.length === 0 ? (
        <div className="notice info">Belum ada variasi yang dicentang (langkah 2).</div>
      ) : (
        <>
          {!readOnly && (
            <div className="row wrap mt2Gap">
              <button className="btn primary" disabled={busy || siapDigabung.length === 0} onClick={() => gabung(siapDigabung.map((v) => v.variasi_id))}>
                {perluGabung.length === 0 ? `Semua variasi sudah digabung (${jadi.length} video siap diunduh)` : `Gabung semua variasi (${siapDigabung.length} siap digabung)`}
              </button>
              {vid && (h?.status !== 'siap' || usangIni || bedaUkuran(vid)) && (
                <button className="btn small" disabled={busy || !bisaIni} onClick={() => gabung([vid])}>
                  {usangIni || bedaUkuran(vid) ? `Gabung ulang ${nomorVariasi(vid)}` : `Gabung ${nomorVariasi(vid)} saja`}
                </button>
              )}
              <label className="row" style={{ gap: 6, alignItems: 'center' }}>
                <span className="mt2Meta">Ukuran video</span>
                <select aria-label="Ukuran video gabungan" value={ukuran} onChange={(e) => setUkuranPilih(Number(e.target.value) as UkuranRender)}>
                  {PILIHAN_UKURAN}
                </select>
              </label>
              <span className="mt2Meta">Menggabung gratis.</span>
            </div>
          )}
          {!readOnly && belumBisa > 0 && (
            <p className="mt2Meta mt2Warn">
              {belumBisa} variasi belum bisa digabung: {alasanBelumBisa.join('; ')}.{siapDigabung.length > 0 ? ' Variasi yang lain tetap bisa digabung.' : ''}
            </p>
          )}
          <DaftarTugas tugas={tugas} judul="Menggabung" readOnly />
          <div className="mt2Grid mt2Side2 mt2Gap">
            <div>
              <div className="mt2Player">
                {h?.status === 'siap' ? <VideoPutar tautan={() => mt2.hasilPutar(pid, vid)} versi={String(h.dibuat_at ?? 0)} label={`hasil ${nomorVariasi(vid)}`} /> : <span>{h?.status === 'menggabung' ? 'menggabung…' : h?.status === 'gagal' ? 'gagal' : '▶'}</span>}
              </div>
            </div>
            <div className="card">
              <label className="mt2Field">
                Variasi
                <select aria-label="Variasi hasil" value={vid} onChange={(e) => setVid(e.target.value)}>
                  {aktif.map((v) => (
                    <option key={v.variasi_id} value={v.variasi_id}>
                      {nomorVariasi(v.variasi_id)} · {ctx.karakter.find((k) => k.karakter_id === v.karakter_id)?.nama ?? v.karakter_id} · {[v.atasan_id, v.bawahan_id, v.lain_id].filter(Boolean).map((id) => proyek.produk.find((p) => p.produk_id === id)?.nama ?? 'produk sudah dibuang').join(' + ')} · {ctx.pustaka?.lokasi.find((l) => l.lokasi_id === v.lokasi_id)?.nama ?? v.lokasi_id}
                      {hasilDari(v.variasi_id)?.status === 'siap' ? (usang(v.variasi_id) ? ' ⚠ perlu digabung ulang' : ' ✓') : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div style={{ height: 10 }} />
              {(klip.length > 1 || klip.length === 0) && <b>Urutan potongan</b>}
              <div className="mt2Tl" style={klip.length === 1 ? { display: 'none' } : undefined}>
                {klip.map((p, i) => (
                  <span key={p.kunci} className={`mt2Klip ${p.keputusan === 'setuju' ? 'siap' : p.keputusan === 'belum' ? 'membuat' : 'gagal'}`} title={p.qc ? `skor ${p.qc.total}` : undefined}>
                    {i + 1}
                  </span>
                ))}
                {klip.length === 0 && <span className="mt2Klip antre">belum ada potongan</span>}
              </div>
              {hb.langkah === 5 && (
                <p className="mt2Meta mt2Warn">
                  {hb.gambar > 0 ? `${hb.gambar} gambar adegan variasi ini belum disetujui.` : 'Variasi ini belum punya gambar adegan.'} Setujui dulu di langkah 3, gerakkan di langkah 4, lalu setujui potongannya di Cek mutu.
                </p>
              )}
              {hb.gerak > 0 && hb.langkah !== 5 && <p className="mt2Meta mt2Warn">{hb.gerak} potongan variasi ini belum digerakkan atau belum jadi. Gerakkan di langkah 4, lalu setujui di Cek mutu.</p>}
              {belumSetuju > 0 && (
                <p className="mt2Meta mt2Warn">{belumSetuju} potongan belum disetujui di Cek mutu. Video variasi ini baru bisa digabung kalau semua potongannya sudah disetujui.</p>
              )}
              <p className="mt2Meta">
                {h?.durasi ? `${detik(h.durasi)} · ` : ''}
                {skor !== null ? `skor rata-rata ${skor} · ` : ''}
                {MUSIK_TEKS[proyek.musik.pilihan]}
              </p>
              {klipLama.length > 0 && (
                <p className="mt2Meta mt2Warn">
                  {klipLama.length} potongan dibuat dari gambar adegan yang sudah diganti, jadi belum bisa digabung. Gerakkan ulang di langkah 4 (kalau gambar barunya belum disetujui, setujui dulu di langkah 3), lalu setujui lagi di Cek mutu.
                </p>
              )}
              {usangIni && klipLama.length === 0 && (
                <p className="mt2Meta mt2Warn">
                  Potongan sudah diganti, diulang, atau ditolak sesudah video ini digabung, jadi video ini masih berisi potongan lama. Setujui potongan barunya di Cek mutu, lalu tekan &quot;Gabung ulang {nomorVariasi(vid)}&quot;.
                </p>
              )}
              {usangIni && klipLama.length > 0 && <p className="mt2Meta mt2Warn">Video ini juga masih berisi potongan lama, jadi sebaiknya jangan dipakai dulu.</p>}
              {h?.status === 'gagal' && <p className="mt2Meta mt2Warn">{h.alasan ?? 'Gagal menggabung.'}</p>}
              {h?.status === 'siap' && h.alasan && <p className="mt2Meta mt2Warn">{h.alasan}</p>}
              <div className="row wrap" style={{ marginTop: 16 }}>
                <button className="btn primary" disabled={busy || h?.status !== 'siap'} onClick={unduh}>
                  ⬇ Unduh variasi ini
                </button>
                <button className="btn primary" disabled={busy || jadi.length === 0} onClick={unduhZip}>
                  ⬇ Unduh semua (ZIP, {jadi.length} video)
                </button>
                <button className="btn" disabled={busy || h?.status !== 'siap'} title="Taruh video ini di timeline lalu buka di Edit" onClick={() => void bukaEditor()}>
                  ✎ Buka di Editor
                </button>
                {onUlang && !readOnly && (
                  <button className="btn" disabled={busy} onClick={onUlang}>
                    ↻ Kurang pas? Buat ulang
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
