import { MT2_CEPAT_MAKS_DETIK, MT2_MESIN_GERAK_LABEL, MT2_MESIN_GERAK_PILIHAN, type Mt2MesinGerak } from '../../../../../packages/core/dist/storage/mt2.js';
import { DaftarTugas, MesinPensiun, PerkiraanBox } from './pieces';
import type { Mt2Ctx } from './konteks';
import { nomorVariasi, potonganUsang, ringkasGerak } from './helpers';

const WARNA_KLIP: Record<string, string> = { siap: 'siap', membuat: 'membuat', antre: 'antre', gagal: 'gagal', batal: 'gagal', kosong: 'antre' };
const TANDA_KLIP: Record<string, string> = { siap: '✓', membuat: '⏳', antre: '…', gagal: '✕', batal: '■', kosong: '…' };

/** "12 menit" / "1 jam 5 menit" since a clip was sent to Motion Control. */
export function lamaMenunggu(mulai: number, kini: number): string {
  const m = Math.max(0, Math.floor((kini - mulai) / 60_000));
  if (m < 1) return 'baru saja';
  const j = Math.floor(m / 60);
  return j ? `${j} jam${m % 60 ? ` ${m % 60} menit` : ''}` : `${m} menit`;
}

/** Step 6: Motion Control moves each approved scene picture. Estimate first, progress with ■ Batalkan. */
export function LangkahGerak({ ctx }: { ctx: Mt2Ctx }) {
  const { mt2, readOnly, busy, proyek, jalankan } = ctx;
  const pid = ctx.projectId;
  const mesinGerak: Mt2MesinGerak = proyek.inti?.mesin_gerak ?? 'omni';
  const cepat = mesinGerak === 'mc_cepat';
  const mc = mesinGerak === 'motion_control' || cepat;
  const satu = ctx.transfer?.utuh === true && ctx.transfer.adegan.length === 1;
  /** The fast engine takes at most 10 seconds; a longer video is always made by Motion Control. */
  const terlaluPanjang = !!ctx.transfer?.adegan.length && ctx.transfer.adegan.every((s) => s.durasi > MT2_CEPAT_MAKS_DETIK);
  const pensiun = !MT2_MESIN_GERAK_PILIHAN.includes(mesinGerak);
  const mcSiap = ctx.mesin?.motion_control === true;
  const gantiMesin = (m: Mt2MesinGerak) => void jalankan(() => mt2.proyekAtur(pid, { expected_revision: proyek.inti.revision, mesin_gerak: m })).then((p) => p && ctx.setProyek(p));
  const menungguMc = proyek.potongan.filter((p) => p.status === 'membuat' && (p.proses || p.luar));
  const aktif = proyek.variasi.filter((v) => v.aktif);
  const ids = aktif.map((v) => v.variasi_id);
  const r = ringkasGerak(proyek.potongan, ids, proyek.adegan);
  const setuju = proyek.adegan.filter((a) => ids.includes(a.variasi_id) && a.keputusan === 'setuju' && a.gambar.status === 'siap').length;
  const tugas = proyek.tugas.filter((t) => t.jenis === 'gerak');
  const usang = proyek.potongan.filter((p) => ids.includes(p.variasi_id) && potonganUsang(p, proyek.adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci)));
  const kunci = `${mesinGerak}:${setuju}:${r.siap}:${r.membuat}:${r.antre}:${r.gagal}:${usang.length}`;
  const order = (k: string): number => Number(/\d+/.exec(k)?.[0] ?? 0);
  const adeganBaru = (p: { variasi_id: string; kunci: string }) => proyek.adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci);
  // Gambar adegan sudah jadi tapi belum disetujui dan belum punya potongan (mis. variasi yang baru ditambah): belum bisa digerakkan.
  const menungguGambar = proyek.adegan.filter((a) => ids.includes(a.variasi_id) && a.gambar.status === 'siap' && a.keputusan !== 'setuju' && proyek.potongan.find((p) => p.variasi_id === a.variasi_id && p.kunci === a.kunci)?.status !== 'siap');
  const variasiMenunggu = [...new Set(menungguGambar.map((a) => a.variasi_id))];
  const belumSetuju = usang.filter((p) => adeganBaru(p)?.keputusan !== 'setuju' || adeganBaru(p)?.gambar.status !== 'siap');
  return (
    <>
      <h2>4. Generate video</h2>
      <p className="lead">
        Gambar tadi dibuat bergerak persis seperti orang di video contoh. Begitu jadi, musiknya langsung digabung dan videonya siap diunduh.
      </p>
      {pensiun && !readOnly && <MesinPensiun lama={MT2_MESIN_GERAK_LABEL[mesinGerak]} baru="Motion Control" disabled={busy} onGanti={() => gantiMesin('motion_control')} />}
      {mc && !mcSiap && (
        <div className="notice warn" role="status" data-mc-belum>
          Kunci Motion Control belum dipasang atau belum berhasil dites. Tempel kuncinya di menu AI → Motion Transfer — Kunci API (baris "Video — Motion Control").
        </div>
      )}
      {!pensiun && (
        <div className="row wrap mt2Gap" role="radiogroup" aria-label="Cara menggerakkan" style={{ gap: 6 }}>
          {(
            [
              ['motion_control', 'Motion Control · paling persis'],
              ['mc_cepat', 'Gerak cepat · 1–4 menit'],
            ] as const
          ).map(([m, teks]) => (
            <button key={m} role="radio" aria-checked={mesinGerak === m} className={`btn${mesinGerak === m ? ' primary' : ''}`} disabled={busy || readOnly || mesinGerak === m || (m === 'mc_cepat' && terlaluPanjang)} onClick={() => gantiMesin(m)}>
              {teks}
            </button>
          ))}
        </div>
      )}
      {mc && (
        <p className="mt2Meta" data-mc-info>
          {terlaluPanjang && 'Gerak cepat hanya bisa untuk video contoh sampai 10 detik. '}
          {cepat && !terlaluPanjang
            ? 'Tiap potongan biasanya jadi 1–4 menit, harganya sama. Coba satu variasi dulu, lalu periksa wajah dan bajunya di Cek mutu. Bagian yang lebih dari 10 detik tetap memakai Motion Control.'
            : 'Potongan pendek belakangan ini jadi dalam 7–20 menit, video utuh bisa lebih lama (sampai 3 jam kalau server mereka ramai).'}{' '}
          Halaman boleh ditutup, server tetap menunggu. Gagal = kredit kembali.
        </p>
      )}
      {usang.length > 0 && (
        <div className="notice warn" role="status">
          Gambar {usang.map((p) => `${nomorVariasi(p.variasi_id)} adegan ${p.kunci.slice(1).replace(/-/g, '+')}`).join(', ')} dibuat ulang sesudah potongannya jadi, jadi potongan itu masih menggerakkan gambar lama.{' '}
          {belumSetuju.length > 0 ? 'Setujui gambar barunya di langkah 3 dulu, lalu gerakkan lagi di sini.' : 'Gambar barunya sudah disetujui, gerakkan lagi di sini.'}
        </div>
      )}
      {variasiMenunggu.length > 0 && (
        <div className="notice warn" role="status" data-menunggu-gambar>
          Gambar adegan {variasiMenunggu.map(nomorVariasi).join(', ')} belum disetujui, jadi belum bisa digerakkan. Setujui gambarnya dulu di langkah 3.{' '}
          <button className="btn small" onClick={() => ctx.pindah(3)}>
            ← Ke langkah 3
          </button>
        </div>
      )}
      {setuju === 0 && r.total === 0 ? (
        <div className="notice info">
          Belum ada gambar adegan yang disetujui. Setujui gambarnya dulu di langkah 3.{' '}
          <button className="btn small" onClick={() => ctx.pindah(3)}>
            ← Ke langkah 3
          </button>
        </div>
      ) : (
        !readOnly &&
        !pensiun && (
          <PerkiraanBox
            otomatis
            kunci={kunci}
            ambil={() => mt2.gerakPerkiraan(pid, {})}
            setuju={async (token) => {
              const x = await mt2.gerakBuat(pid, {}, token);
              ctx.setProyek(x.proyek);
            }}
            labelSetuju="Setuju, buat video"
            disabled={busy}
          />
        )
      )}
      {!mc && (
        <p className="mt2Meta" style={{ marginTop: 6 }}>
          Antre maksimal 2 video sekaligus supaya server tidak lambat.
        </p>
      )}
      {r.total > 0 && (
        <div className="card mt2Gap" aria-label="Kemajuan gerak">
          <div className="mt2Qrow">
            <b>Proses</b>
            <span>
              {r.siap} dari {r.total} selesai
              {r.usang ? ` · ${r.usang} perlu digerakkan ulang` : ''}
              {r.membuat ? ` · ${r.membuat} sedang dibuat` : ''}
              {r.antre ? ` · ${r.antre} antre` : ''}
              {r.gagal ? ` · ${r.gagal} gagal` : ''}
            </span>
          </div>
          <div className="bar" style={{ height: 10 }} aria-label={`Progres ${r.persen}%`}>
            <span style={{ width: `${r.persen}%` }} />
          </div>
          {satu && (
            <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
              {aktif.map((v) => {
                const p = proyek.potongan.find((q) => q.variasi_id === v.variasi_id);
                const lama = !!p && potonganUsang(p, adeganBaru(p));
                return (
                  <span key={v.variasi_id} className={`mt2Klip ${!p || lama ? 'antre' : (WARNA_KLIP[p.status] ?? 'antre')}`} style={{ flex: 'none', padding: '4px 10px' }} title={lama ? 'Dibuat dari gambar lama, perlu dibuat ulang' : (p?.alasan ?? undefined)}>
                    {nomorVariasi(v.variasi_id)} {!p ? '…' : lama ? '↻' : (TANDA_KLIP[p.status] ?? '…')}
                  </span>
                );
              })}
            </div>
          )}
          {!satu && aktif.map((v) => {
            const klip = proyek.potongan.filter((p) => p.variasi_id === v.variasi_id).sort((a, b) => order(a.kunci) - order(b.kunci));
            if (!klip.length) {
              return variasiMenunggu.includes(v.variasi_id) ? (
                <div key={v.variasi_id}>
                  <div className="mt2Meta" style={{ marginTop: 8 }}>
                    {nomorVariasi(v.variasi_id)} · belum digerakkan, gambar adegannya belum disetujui (langkah 3)
                  </div>
                </div>
              ) : null;
            }
            return (
              <div key={v.variasi_id}>
                <div className="mt2Meta" style={{ marginTop: 8 }}>
                  {nomorVariasi(v.variasi_id)}
                </div>
                <div className="mt2Tl">
                  {klip.map((p, i) => {
                    const lama = potonganUsang(p, adeganBaru(p));
                    return (
                      <span key={p.kunci} className={`mt2Klip ${lama ? 'antre' : (WARNA_KLIP[p.status] ?? 'antre')}`} title={lama ? 'Dibuat dari gambar adegan lama, perlu digerakkan ulang' : (p.alasan ?? undefined)}>
                        {i + 1} {lama ? '↻' : (TANDA_KLIP[p.status] ?? '…')}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {menungguMc
            .sort((a, b) => a.variasi_id.localeCompare(b.variasi_id, undefined, { numeric: true }) || order(a.kunci) - order(b.kunci))
            .map((p) => (
              <p key={`mc-${p.variasi_id}/${p.kunci}`} className="mt2Meta" data-proses-potongan={`${p.variasi_id}/${p.kunci}`}>
                ⏳ {nomorVariasi(p.variasi_id)}{satu ? '' : ` potongan ${order(p.kunci)}`}: {p.proses ?? 'menunggu Motion Control'}
                {p.luar ? ` · sudah ${lamaMenunggu(p.luar.mulai_at, Date.now())}` : ''}
              </p>
            ))}
          {proyek.potongan
            .filter((p) => (p.status === 'gagal' || p.status === 'siap') && p.alasan)
            .sort((a, b) => a.variasi_id.localeCompare(b.variasi_id, undefined, { numeric: true }) || order(a.kunci) - order(b.kunci))
            .map((p) => (
              <p key={`${p.variasi_id}/${p.kunci}`} className="mt2Meta mt2Warn" data-catatan-potongan={`${p.variasi_id}/${p.kunci}`}>
                {nomorVariasi(p.variasi_id)} potongan {order(p.kunci)}: {p.alasan}
              </p>
            ))}
        </div>
      )}
      <DaftarTugas tugas={tugas} judul="Antrean gerak" readOnly={readOnly} onBatalSemua={() => void jalankan(() => mt2.gerakBatal(pid)).then((x) => x && ctx.setProyek(x.proyek))} />
    </>
  );
}
