import type { Api, ButirBanding, PolaView } from '../api';
import { dtk } from './beatspotLib';
import { BlobImg } from './polaUi';

/**
 * Garis waktu pola (contoh tampilan 15 Des 2026, langkah 1): jalan (hijau kebiruan), diam sesudah ganti baju
 * (ungu), garis tipis tiap ketukan (tebal tiap 4), penanda titik ganti: hijau = sistem dan AI sepakat,
 * kuning = perlu dipilih, abu = AI tidak memeriksa. Di bawahnya tabel adegan dengan geser ±1 ketukan.
 */
export interface AdeganBaris {
  id: string;
  no: number;
  jalan_ketukan: number;
  diam_ketukan: number;
  ketukan_mulai: number;
  ketukan_ganti: number;
  ketukan_akhir: number;
  detik_ganti: number;
  gambar: { sebelum: string; sesudah: string } | null;
}
export type Warna = 'hijau' | 'kuning' | 'abu';

export const detikKetukan = (k: number, bpm: number) => Math.round(((k * 60) / bpm) * 100) / 100;

export function PolaTimeline({ adegan, bpm, warna, tanpaAi = null }: { adegan: AdeganBaris[]; bpm: number; warna: (no: number) => Warna; tanpaAi?: string | null }) {
  const total = adegan.reduce((n, a) => n + a.jalan_ketukan + a.diam_ketukan, 0) || 1;
  const spb = 60 / bpm;
  const detikTotal = total * spb;
  const pct = (k: number) => `${(k / total) * 100}%`;
  const sumbu: number[] = [];
  const langkah = detikTotal > 40 ? 5 : 2;
  for (let t = 0; t <= detikTotal; t += langkah) sumbu.push(t);
  return (
    <div className="bpTl" role="group" aria-label="Garis waktu pola">
      <div className="bpTlMarks">
        {adegan.map((a) => {
          const w = warna(a.no);
          if (a.diam_ketukan === 0) return null;
          return (
            <span key={a.id} className={`bpMk ${w}`} style={{ left: pct(a.ketukan_ganti) }} title={`Titik ganti baju adegan ${a.no}`}>
              {w === 'hijau' ? '✓' : w === 'kuning' ? '?' : '•'}
              {a.no}
            </span>
          );
        })}
      </div>
      <div className="bpBar">
        {adegan.map((a) => (
          <span key={a.id}>
            <span className="bpSeg j" style={{ left: pct(a.ketukan_mulai), width: pct(a.jalan_ketukan) }}>
              jalan
            </span>
            {a.diam_ketukan > 0 && (
              <span className="bpSeg d" style={{ left: pct(a.ketukan_ganti), width: pct(a.diam_ketukan) }}>
                diam {a.no}
              </span>
            )}
          </span>
        ))}
        <div className="bpBeats" aria-hidden="true">
          {Array.from({ length: total }, (_, k) => (
            <i key={k} className={k % 4 === 0 ? 'b4' : undefined} style={{ left: pct(k) }} />
          ))}
        </div>
      </div>
      <div className="bpAxis" aria-hidden="true">
        {sumbu.map((t) => (
          <span key={t} style={{ left: `${(t / detikTotal) * 100}%` }}>
            {t}s
          </span>
        ))}
      </div>
      <div className="bpLegend">
        <span>
          <i style={{ background: '#2c6f6e' }} />
          Jalan (video)
        </span>
        <span>
          <i style={{ background: '#4b3a9c' }} />
          Diam (sudah ganti baju)
        </span>
        {tanpaAi ? (
          <span>
            <i style={{ background: 'var(--muted)' }} />
            {tanpaAi}
          </span>
        ) : (
          <>
            <span>
              <i style={{ background: 'var(--green)' }} />
              Sistem &amp; AI sepakat
            </span>
            <span>
              <i style={{ background: 'var(--gold)' }} />
              Perlu dipilih
            </span>
          </>
        )}
        <span>Garis tipis = 1 ketukan</span>
      </div>
    </div>
  );
}

/** Tabel adegan: gambar sebelum / sesudah, titik ganti, jalan (geser ±1 ketukan), diam, cek. */
export function PolaTabel({ api, projectId, jobId, adegan, bpm, awal = 0, warna, geser, onGeser, bisaGeser, tambah }: {
  api: Api;
  projectId: string | null;
  jobId: string | null;
  adegan: AdeganBaris[];
  bpm: number;
  /** Detik ketukan pertama di video contoh: waktu ganti baju dihitung dari sini. */
  awal?: number;
  warna: (no: number) => Warna | null;
  geser: Record<string, number>;
  onGeser: (id: string, delta: -1 | 1) => void;
  bisaGeser: boolean;
  tambah?: { onTambah: () => void; boleh: boolean } | undefined;
}) {
  // Label pembaca layar memakai nomor adegan dan nama bagian ("jalan" / "diam"), bukan id internal g1 / f1.
  const nudge = (id: string, nilai: number, sah: boolean, label: string) => (
    <span className="bpNudge">
      <button type="button" aria-label={`Kurangi 1 ketukan ${label}`} disabled={!bisaGeser || !sah || (geser[id] ?? 0) <= -1} onClick={() => onGeser(id, -1)}>
        −
      </button>
      <b>{nilai}</b>
      <button type="button" aria-label={`Tambah 1 ketukan ${label}`} disabled={!bisaGeser || !sah || (geser[id] ?? 0) >= 1} onClick={() => onGeser(id, 1)}>
        +
      </button>
    </span>
  );
  const pill = (w: Warna | null) => (w === 'hijau' ? <span className="bpPill g">sistem ✓ AI ✓</span> : w === 'kuning' ? <span className="bpPill y">pilih dulu</span> : <span className="bpPill">hasil sistem</span>);
  return (
    <>
      <div className="bpScroll">
      <table className="bpTable" aria-label="Pola per adegan">
        <thead>
          <tr>
            <th>Adegan</th>
            <th>Titik ganti</th>
            <th>Jalan</th>
            <th>Diam</th>
            <th className="hideHp">Cek</th>
          </tr>
        </thead>
        <tbody>
          {adegan.map((a, i) => {
            const w = warna(a.no);
            return (
              <tr key={a.id} data-adegan={a.id}>
                <td>
                  <div className="bpPair">
                    <b className="bpNo">{a.no}</b>
                    {a.gambar && projectId && jobId ? (
                      <>
                        <BlobImg load={() => api.polaGambar(projectId, jobId, a.gambar!.sebelum)} dep={`${jobId}/${a.gambar.sebelum}`} alt={`Adegan ${a.no} sebelum ganti baju`} />
                        <BlobImg load={() => api.polaGambar(projectId, jobId, a.gambar!.sesudah)} dep={`${jobId}/${a.gambar.sesudah}`} alt={`Adegan ${a.no} sesudah ganti baju`} />
                      </>
                    ) : null}
                  </div>
                  <div className="showHp" style={{ marginTop: 4 }}>{pill(w)}</div>
                </td>
                <td>
                  {a.diam_ketukan > 0 ? (
                    <>
                      <span className="bpNow">{dtk(awal + detikKetukan(a.ketukan_ganti, bpm), 2)}</span>
                      <div className="small muted bpUnit">ketukan <span style={{ whiteSpace: 'nowrap' }}>ke-{a.ketukan_ganti + 1}</span></div>
                    </>
                  ) : (
                    <span className="small muted">tanpa ganti baju</span>
                  )}
                </td>
                <td>
                  {a.diam_ketukan > 0 ? nudge(`g${a.no}`, a.jalan_ketukan, true, `jalan adegan ${a.no}`) : <b>{a.jalan_ketukan}</b>} <span className="small muted bpUnit">ketukan</span>
                </td>
                <td>
                  {a.diam_ketukan > 0 && i < adegan.length - 1 ? nudge(`f${a.no}`, a.diam_ketukan, true, `diam adegan ${a.no}`) : <b>{a.diam_ketukan}</b>} <span className="small muted bpUnit">ketukan</span>
                  {a.diam_ketukan > 0 && i === adegan.length - 1 && (
                    <>
                      <div className="small muted hideHp">dihitung otomatis saat disiapkan (bisa lebih pendek supaya penutup muat)</div>
                      <div className="small muted showHp">otomatis, bisa lebih pendek</div>
                    </>
                  )}
                </td>
                <td className="hideHp">
                  {pill(w)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
      {tambah && (
        <button type="button" className="btn small bpTambahAdegan" disabled={!tambah.boleh} onClick={tambah.onTambah} style={{ marginTop: 8 }}>
          ＋ Tambah adegan (salinan adegan terakhir)
        </button>
      )}
    </>
  );
}

/** Teks satu butir kuning untuk kartu pilihan: apa kata sistem, apa kata AI, dan dua pilihannya. */
export function butirTeks(b: ButirBanding, jalanSatuAdegan?: number): { judul: string; isi: string; sistem: string; ai: string } {
  const s = b.sistem ? `${dtk(b.sistem.detik)}` : '';
  const a = b.ai ? `${dtk(b.ai.detik)}` : '';
  const jenis = b.jenis === 'ganti_baju' ? 'titik ganti baju' : b.jenis === 'ganti_footage' ? 'titik ganti footage' : 'potongan';
  if (b.jenis === 'potongan_semu') {
    return {
      judul: `Adegan ${b.adegan}: sistem melihat potongan di ${s}`,
      isi: b.ai ? `AI juga menyebutnya, tapi menilai: ${b.ai.alasan}` : 'AI tidak melihat ganti baju di sini. Kemungkinan orangnya masih sama dan hanya kamera yang bergeser, jadi bukan ganti baju.',
      sistem: 'Ikut sistem: dipecah jadi 2 adegan',
      ai: `Ikut AI: 1 adegan${jalanSatuAdegan ? ` (jalan ${jalanSatuAdegan} ketukan)` : ''}`,
    };
  }
  if (b.status === 'beda_waktu') return { judul: `Adegan ${b.adegan}: ${jenis} beda waktu`, isi: `Sistem ${s}, AI ${a}.${b.ai?.alasan ? ` Kata AI: ${b.ai.alasan}` : ''}`, sistem: `Ikut sistem (${s})`, ai: `Ikut AI (${a})` };
  if (b.status === 'hanya_sistem') return { judul: `Adegan ${b.adegan}: hanya sistem melihat ${jenis} di ${s}`, isi: 'AI tidak menemukan titik ini.', sistem: 'Ikut sistem: pakai titik ini', ai: 'Ikut AI: buang titik ini' };
  return { judul: `Hanya AI melihat ${jenis} di ${a}`, isi: b.ai?.alasan ? `Kata AI: ${b.ai.alasan}` : 'Sistem tidak menemukan titik ini.', sistem: 'Ikut sistem: abaikan', ai: 'Ikut AI: pakai titik ini' };
}

export type { PolaView };
