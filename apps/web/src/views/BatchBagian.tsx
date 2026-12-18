import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Api, BatchRow, EngineJob, PenolakanBatch } from '../api';
import { LEVEL_TEKS, type LangkahKemajuan, alasanCadangan, galatTidakAda, ketKalimatDibuang, labelStatusSusun, namaTahap, pesanGalat, pesanMesinBelumMendukung, peringatanUrut, pisahNarasiTolak } from './batchTeks';

/**
 * Bagian kecil layar Batch Remix: status penyusunan, alasan ⚠ per varian, alasan mesin menolak,
 * dan pemantau render satu pintu. Semua teks bahasa sehari-hari.
 */

/** Kotak galat tanpa kode teknis. */
export function Galat({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="notice err" role="alert">
      {pesanGalat(error)}
    </div>
  );
}

/** Halaman tersembunyi (tab lain) tidak perlu bertanya ke server. */
const tabTampil = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/** Satu langkah di kartu utama: nomor besar, judul, lalu isinya. */
export function Langkah({ no, judul, children }: { no: number; judul: string; children: ReactNode }) {
  return (
    <div className="batchLangkah">
      <span className="langkahNo" aria-hidden="true">
        {no}
      </span>
      <div className="batchLangkahIsi">
        <h2>{judul}</h2>
        {children}
      </div>
    </div>
  );
}

const TANDA_LANGKAH = { belum: '○', jalan: '●', selesai: '✓', gagal: '✕' } as const;
const KET_LANGKAH = { belum: 'belum', jalan: 'sedang berjalan', selesai: 'selesai', gagal: 'gagal' } as const;

/** Satu baris langkah: Unggah → Pisahkan → Susun → Selesai. */
export function BarisLangkah({ langkah }: { langkah: LangkahKemajuan[] }) {
  return (
    <ol className="barisLangkah" aria-label="Langkah">
      {langkah.map((l) => (
        <li key={l.id} data-status={l.status} aria-label={`${l.label}: ${KET_LANGKAH[l.status]}`} aria-current={l.status === 'jalan' ? 'step' : undefined}>
          <span aria-hidden="true">{TANDA_LANGKAH[l.status]}</span> {l.label}
        </li>
      ))}
    </ol>
  );
}

// ------------------------------------------------------------------ status penyusunan

/** Inti pemantau penyusunan (terpisah dari React supaya bisa diuji): bertanya tiap 2,5 detik, berhenti saat tab tersembunyi, lanjut saat terlihat. */
export function pantauJob(
  api: Pick<Api, 'engineJob'>,
  projectId: string,
  jobId: string,
  on: { hasil: (r: Awaited<ReturnType<Api['engineJob']>>) => void; galat: (e: unknown) => void },
  doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> | null = typeof document === 'undefined' ? null : document,
): () => void {
  let stop = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let gagal = 0;
  let sedangBertanya = false; // satu permintaan pada satu waktu, supaya tab yang bolak-balik tidak menumpuk rantai pemantau
  let selesai = false; // keadaan akhir sudah terbaca: tidak bertanya lagi
  const tampil = () => !doc || doc.visibilityState !== 'hidden';
  const tick = async () => {
    timer = undefined; // timer yang sudah berjalan tidak boleh dianggap masih menunggu
    if (stop) return;
    if (!tampil()) return; // diteruskan oleh visibilitychange
    if (sedangBertanya) return;
    sedangBertanya = true;
    try {
      const r = await api.engineJob(projectId, jobId);
      if (stop) return;
      gagal = 0;
      on.hasil(r);
      if (r.job.state === 'menunggu' || r.job.state === 'berjalan') timer = setTimeout(() => void tick(), 2500);
      else selesai = true;
    } catch (e) {
      if (stop) return;
      on.galat(e);
      // Proyek atau pekerjaannya sudah tidak ada (dihapus ke Sampah): berhenti bertanya, tidak akan pernah ada.
      if (galatTidakAda(e)) {
        selesai = true;
        return;
      }
      gagal++;
      timer = setTimeout(() => void tick(), Math.min(15_000, 2000 * 2 ** Math.min(gagal, 3)));
    } finally {
      sedangBertanya = false;
    }
  };
  const lihat = () => {
    if (tampil() && !timer && !sedangBertanya && !selesai) void tick();
  };
  doc?.addEventListener('visibilitychange', lihat);
  void tick();
  return () => {
    stop = true;
    if (timer) clearTimeout(timer);
    doc?.removeEventListener('visibilitychange', lihat);
  };
}

/**
 * Pantau satu penyusunan sampai selesai. Berhenti bertanya saat halaman tidak aktif atau tab tersembunyi,
 * lalu langsung bertanya lagi begitu terlihat (kerja PC kantor tidak ditambah tanpa perlu).
 */
export function useBatchJob(api: Api, projectId: string | null, jobId: string | null, aktif: boolean) {
  const [job, setJob] = useState<EngineJob | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [penolakan, setPenolakan] = useState<PenolakanBatch | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    setJob(null);
    setLog(null);
    setPenolakan(null);
    setError(null);
  }, [projectId, jobId]);
  useEffect(() => {
    if (!projectId || !jobId || !aktif) return;
    return pantauJob(api, projectId, jobId, {
      hasil: (r) => {
        setJob(r.job);
        setLog(r.log);
        setPenolakan(r.penolakan ?? null);
        setError(null);
      },
      galat: setError,
    });
  }, [api, projectId, jobId, aktif]);
  return { job, log, penolakan, error };
}

export function ProsesSusun({ job, log, onCancel, labelSiap, jenis = 'susun', onTutup }: { job: EngineJob; log: string | null; onCancel?: () => void; labelSiap?: string; jenis?: 'susun' | 'pisah'; onTutup?: () => void }) {
  const hidup = job.state === 'menunggu' || job.state === 'berjalan';
  const bad = job.state === 'gagal' || job.state === 'ditolak';
  return (
    <div className="engineJob" role="status" aria-label={jenis === 'pisah' ? 'Status pemisahan' : 'Status penyusunan'} data-state={job.state}>
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <span className={`badge ${job.state === 'siap' ? 'ok' : bad && !job.dibatalkan ? 'bad' : ''}`}>{job.state === 'siap' && labelSiap ? labelSiap : labelStatusSusun(job, jenis)}</span>
        <span className="spacer" />
        {bad && onTutup && (
          <button className="btn small" onClick={onTutup}>
            Tutup
          </button>
        )}
        {hidup && onCancel && (
          <button className="btn small" onClick={onCancel}>
            Batalkan
          </button>
        )}
      </div>
      {hidup && (
        <>
          <div className="bar" aria-label={`Kemajuan ${job.persen}%`}>
            <span style={{ width: `${job.persen}%` }} />
          </div>
          <div className="muted small">
            {namaTahap(job.tahap)} · {job.persen}%{job.pesan ? ` · ${job.pesan}` : ''}
          </div>
        </>
      )}
      {job.mesin_belum_mendukung && <div className="notice warn small">{pesanMesinBelumMendukung()}</div>}
      {job.alasan && !job.mesin_belum_mendukung && job.state !== 'ditolak' && (job.dibatalkan ? <div className="muted small">{job.alasan}</div> : <div className="notice err small">{job.alasan}</div>)}
      {bad && log && !job.dibatalkan && (
        <details>
          <summary className="small">Catatan teknis (untuk tim teknis)</summary>
          <pre className="engineLog">{log}</pre>
        </details>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ alasan mesin menolak / kurang varian (A2)

type NarasiTolakItem = { id: string; pesan: string; tindakan: string };
type CalonTolakItem = { jumlah: number; pesan: string; tindakan: string };

export function RincianPenolakan({ narasi, calon, saran, alasan }: { narasi?: NarasiTolakItem[] | null; calon?: CalonTolakItem[] | null; saran?: string[] | null; alasan?: string | null }) {
  const n = pisahNarasiTolak(narasi);
  const adaCalon = (calon?.length ?? 0) > 0;
  const adaSaran = (saran?.length ?? 0) > 0;
  if (!alasan && !n.penting.length && !n.hanyaGambar.length && !adaCalon && !adaSaran) return null;
  return (
    <div className="penolakan" aria-label="Alasan dari mesin">
      {alasan && <p style={{ margin: '0 0 8px' }}>{alasan}</p>}
      {(n.penting.length > 0 || n.hanyaGambar.length > 0) && (
        <section aria-label="Narasi yang tidak dipakai">
          <h3 className="small">Narasi yang tidak dipakai beserta sebabnya</h3>
          <ul>
            {n.penting.map((x, i) => (
              <li key={`${x.id}-${i}-${x.pesan}`}>
                {x.pesan}
                {x.tindakan?.trim() && (
                  <div className="muted small" aria-label="Saran">
                    Saran: {x.tindakan}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {n.hanyaGambar.length > 0 && (
            <details>
              <summary className="small muted">{n.hanyaGambar.length} video hanya dipakai sebagai gambar (tidak ada suara orang bicara). Tidak perlu diapa-apakan.</summary>
              <ul>
                {n.hanyaGambar.map((x) => (
                  <li key={`${x.id}-g`} className="muted small">
                    {x.pesan}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
      {adaCalon && (
        <section aria-label="Calon varian ditolak">
          <h3 className="small">Kenapa calon varian ditolak</h3>
          <ul>
            {calon!.map((x, i) => (
              <li key={`${i}-${x.pesan}`}>
                {x.pesan}
                {x.tindakan?.trim() && (
                  <div className="muted small" aria-label="Saran">
                    Saran: {x.tindakan}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {adaSaran && (
        <section aria-label="Yang bisa dilakukan">
          <h3 className="small">Yang bisa dilakukan</h3>
          <ul>
            {saran!.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ alasan ⚠ per varian (A1, A4)

export function PanelPeringatan({ row, rusak }: { row: BatchRow; rusak?: string }) {
  const daftar = peringatanUrut(row);
  const dibuang = row.kalimat_dibuang ?? [];
  const cadangan = !daftar.length ? alasanCadangan(row) : null;
  const kosong = !daftar.length && !dibuang.length && !cadangan && !rusak;
  return (
    <div className="peringatanVarian" aria-label={`Alasan ${row.id}`}>
      {rusak && (
        <p className="small" style={{ color: 'var(--bad, #ff8a80)', margin: '0 0 6px' }}>
          <b>Tidak bisa dibuat:</b> {rusak}
        </p>
      )}
      {daftar.length > 0 && (
        <ul className="peringatanList">
          {daftar.map((p, i) => (
            <li key={`${i}-${p.jenis ?? ''}`}>
              <span className={`badge ${p.level === 'block' ? 'bad' : p.level === 'warn' ? 'warn' : ''}`}>{LEVEL_TEKS[p.level] ?? 'Catatan'}</span> {p.pesan}
            </li>
          ))}
        </ul>
      )}
      {cadangan && <p className="small">{cadangan}</p>}
      {dibuang.length > 0 && (
        <div>
          <b className="small">Kalimat dibuang (menyebut merek lain):</b>
          <ul className="peringatanList">
            {dibuang.map((k, i) => (
              <li key={i} className="small">
                {ketKalimatDibuang(k)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {kosong && <p className="muted small">Tidak ada catatan untuk varian ini.</p>}
    </div>
  );
}

// ------------------------------------------------------------------ pantau render satu pintu (A11)

export type StatusRender = Awaited<ReturnType<Api['variantRenderStatus']>>;

const SELESAI_UNDUH = new Set<string>();
let antreanUnduh: Promise<void> = Promise.resolve();
/** Job render yang dimulai dari browser ini: hanya yang ini diunduh otomatis. */
const MULAI_DISINI = new Set<string>();
export const tandaiMulaiDisini = (jobId: string) => MULAI_DISINI.add(jobId);

function klikUnduh(url: string, nama: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = nama;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Unduh satu video varian. Mengembalikan false kalau gagal mengambil alamatnya (browser bisa menolak unduhan di luar kendali kita). */
export async function unduhVideo(api: Api, projectId: string, nama: string): Promise<boolean> {
  try {
    const { url } = await api.outputUrl(projectId, nama, true);
    klikUnduh(url, nama);
    return true;
  } catch {
    return false;
  }
}

/**
 * Satu pemantau untuk semua varian sebuah batch: satu permintaan tiap 4 detik selama masih ada yang
 * dibuat, berhenti bila halaman tidak aktif atau tab tersembunyi. Video yang selesai dari render yang
 * dimulai di browser ini diunduh otomatis, satu per satu.
 */
export function useRenderPantau(api: Api, masterId: string | null, aktif: boolean, onBerhenti?: () => void) {
  const [status, setStatus] = useState<StatusRender | null>(null);
  const [unduhGagal, setUnduhGagal] = useState<Record<string, boolean>>({});
  const berhenti = useRef(onBerhenti);
  berhenti.current = onBerhenti;
  const sebelumnya = useRef(0);
  const cek = useCallback(async () => {
    if (!masterId) return null;
    try {
      const r = await api.variantRenderStatus(masterId);
      setStatus(r);
      return r;
    } catch {
      return null; // server sebentar putus: giliran berikutnya mencoba lagi
    }
  }, [api, masterId]);
  useEffect(() => {
    setStatus(null);
    sebelumnya.current = 0;
  }, [masterId]);
  const aktifN = status?.ringkas.aktif ?? 0;
  useEffect(() => {
    if (!masterId || !aktif) return;
    void cek();
  }, [masterId, aktif, cek]);
  useEffect(() => {
    if (!masterId || !aktif || aktifN <= 0) return;
    const t = setInterval(() => {
      if (tabTampil()) void cek();
    }, 4000);
    const lihat = () => tabTampil() && void cek();
    document.addEventListener('visibilitychange', lihat);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', lihat);
    };
  }, [masterId, aktif, aktifN, cek]);
  useEffect(() => {
    if (sebelumnya.current > 0 && aktifN === 0) berhenti.current?.();
    sebelumnya.current = aktifN;
  }, [aktifN]);
  // Unduh otomatis: berurutan dengan jeda, satu job hanya sekali.
  useEffect(() => {
    for (const v of status?.varian ?? []) {
      const r = v.render;
      if (!r || r.status !== 'completed' || !MULAI_DISINI.has(r.job_id) || SELESAI_UNDUH.has(r.job_id)) continue;
      SELESAI_UNDUH.add(r.job_id);
      const { project_id } = v;
      antreanUnduh = antreanUnduh.then(async () => {
        const ok = await unduhVideo(api, project_id, r.output_name);
        if (!ok) setUnduhGagal((m) => ({ ...m, [r.job_id]: true }));
        await new Promise((res) => setTimeout(res, 900));
      });
    }
  }, [status, api]);
  return { status, cek, unduhGagal };
}

/** Satu kalimat hasil render per varian, tanpa kata teknis. */
export function ketRender(r: { status: string; error?: { message: string } | null; problems?: unknown[] } | null | undefined): string {
  if (!r) return 'belum dibuat';
  switch (r.status) {
    case 'completed':
      return '✓ selesai. Cek folder Unduhan; kalau tidak ada, ambil di menu Hasil.';
    case 'failed':
      return `✗ gagal: ${r.error?.message ?? 'sebabnya tidak diketahui'}`;
    case 'blocked': {
      const rinci = (r.problems ?? [])
        .flatMap((p) => ((p as { issues?: { text?: string; match?: string }[] }).issues ?? []).map((i) => (i.match ? `“${i.match}”` : i.text ?? '')))
        .filter(Boolean);
      return `✗ ditahan sebelum dibuat${rinci.length ? `, karena kalimat ini melanggar aturan merek: ${rinci.slice(0, 3).join(', ')}` : ' (misalnya file sumber hilang atau aturan merek). Buka di Edit untuk melihat rinciannya'}`;
    }
    case 'cancelled':
      return 'dibatalkan';
    default:
      return 'antre atau sedang dibuat…';
  }
}
