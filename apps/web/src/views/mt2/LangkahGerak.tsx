import { DaftarTugas, Kaki, PerkiraanBox } from './pieces';
import type { Mt2Ctx } from './konteks';
import { nomorVariasi, potonganUsang, ringkasGerak } from './helpers';

const WARNA_KLIP: Record<string, string> = { siap: 'siap', membuat: 'membuat', antre: 'antre', gagal: 'gagal', batal: 'gagal', kosong: 'antre' };
const TANDA_KLIP: Record<string, string> = { siap: '✓', membuat: '⏳', antre: '…', gagal: '✕', batal: '■', kosong: '…' };

/** Step 6: Omni Flash moves each approved scene picture. Estimate first, progress with ■ Batalkan. */
export function LangkahGerak({ ctx }: { ctx: Mt2Ctx }) {
  const { mt2, readOnly, busy, proyek, jalankan } = ctx;
  const pid = ctx.projectId;
  const aktif = proyek.variasi.filter((v) => v.aktif);
  const ids = aktif.map((v) => v.variasi_id);
  const r = ringkasGerak(proyek.potongan, ids, proyek.adegan);
  const setuju = proyek.adegan.filter((a) => ids.includes(a.variasi_id) && a.keputusan === 'setuju' && a.gambar.status === 'siap').length;
  const tugas = proyek.tugas.filter((t) => t.jenis === 'gerak');
  const usang = proyek.potongan.filter((p) => ids.includes(p.variasi_id) && potonganUsang(p, proyek.adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci)));
  const kunci = `${setuju}:${r.siap}:${r.membuat}:${r.antre}:${r.gagal}:${usang.length}`;
  const order = (k: string): number => Number(/\d+/.exec(k)?.[0] ?? 0);
  const adeganBaru = (p: { variasi_id: string; kunci: string }) => proyek.adegan.find((a) => a.variasi_id === p.variasi_id && a.kunci === p.kunci);
  // Gambar adegan sudah jadi tapi belum disetujui dan belum punya potongan (mis. variasi yang baru ditambah): belum bisa digerakkan.
  const menungguGambar = proyek.adegan.filter((a) => ids.includes(a.variasi_id) && a.gambar.status === 'siap' && a.keputusan !== 'setuju' && proyek.potongan.find((p) => p.variasi_id === a.variasi_id && p.kunci === a.kunci)?.status !== 'siap');
  const variasiMenunggu = [...new Set(menungguGambar.map((a) => a.variasi_id))];
  const belumSetuju = usang.filter((p) => adeganBaru(p)?.keputusan !== 'setuju' || adeganBaru(p)?.gambar.status !== 'siap');
  return (
    <>
      <h2>6. Gerakkan</h2>
      <p className="lead">Omni Flash 1.2 menggerakkan tiap gambar mengikuti gerakan adegan di video contoh.</p>
      {usang.length > 0 && (
        <div className="notice warn" role="status">
          Gambar {usang.map((p) => `${nomorVariasi(p.variasi_id)} adegan ${p.kunci.slice(1).replace(/-/g, '+')}`).join(', ')} dibuat ulang sesudah potongannya jadi, jadi potongan itu masih menggerakkan gambar lama.{' '}
          {belumSetuju.length > 0 ? 'Setujui gambar barunya di langkah 5 dulu, lalu gerakkan lagi di sini.' : 'Gambar barunya sudah disetujui, gerakkan lagi di sini.'}
        </div>
      )}
      {variasiMenunggu.length > 0 && (
        <div className="notice warn" role="status" data-menunggu-gambar>
          Gambar adegan {variasiMenunggu.map(nomorVariasi).join(', ')} belum disetujui, jadi belum bisa digerakkan. Setujui gambarnya dulu di langkah 5.{' '}
          <button className="btn small" onClick={() => ctx.pindah(5)}>
            ← Ke langkah 5
          </button>
        </div>
      )}
      {setuju === 0 && r.total === 0 ? (
        <div className="notice info">
          Belum ada gambar adegan yang disetujui. Setujui gambarnya dulu di langkah 5.{' '}
          <button className="btn small" onClick={() => ctx.pindah(5)}>
            ← Ke langkah 5
          </button>
        </div>
      ) : (
        !readOnly && (
          <PerkiraanBox
            otomatis
            kunci={kunci}
            ambil={() => mt2.gerakPerkiraan(pid, {})}
            setuju={async (token) => {
              const x = await mt2.gerakBuat(pid, {}, token);
              ctx.setProyek(x.proyek);
            }}
            labelSetuju="Setuju, gerakkan"
            disabled={busy}
          />
        )
      )}
      <p className="mt2Meta" style={{ marginTop: 6 }}>
        Antre maksimal 2 potongan sekaligus supaya server tidak lambat.
      </p>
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
          {aktif.map((v) => {
            const klip = proyek.potongan.filter((p) => p.variasi_id === v.variasi_id).sort((a, b) => order(a.kunci) - order(b.kunci));
            if (!klip.length) {
              return variasiMenunggu.includes(v.variasi_id) ? (
                <div key={v.variasi_id}>
                  <div className="mt2Meta" style={{ marginTop: 8 }}>
                    {nomorVariasi(v.variasi_id)} · belum digerakkan, gambar adegannya belum disetujui (langkah 5)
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
      <Kaki nomor={6} pindah={ctx.pindah} lanjut="Lanjut: Cek mutu" />
    </>
  );
}
