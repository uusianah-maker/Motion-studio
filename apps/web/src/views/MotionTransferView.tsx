import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api, BrandKit, ProjectSummary, Role } from '../api';
import type { Mt2Karakter, Mt2LokasiPreset, Mt2MesinStatus, Mt2ProyekRingkas, Mt2ProyekView, Mt2PustakaLokasi } from '../mt2Api';
import { useSessionState } from '../ui';
import { KunciApi } from './mt2/KunciApi';
import { LangkahAdegan } from './mt2/LangkahAdegan';
import { LangkahGabung } from './mt2/LangkahGabung';
import { LangkahGerak } from './mt2/LangkahGerak';
import { LangkahKarakter } from './mt2/LangkahKarakter';
import { LangkahLokasi } from './mt2/LangkahLokasi';
import { LangkahProduk } from './mt2/LangkahProduk';
import { LangkahQc } from './mt2/LangkahQc';
import { LangkahVideo } from './mt2/LangkahVideo';
import { Galat, useBerkala } from './mt2/pieces';
import type { Mt2Ctx, Mt2Dasar } from './mt2/konteks';
import { KELOMPOK_LANGKAH, LANGKAH_NOMOR, NAMA_LANGKAH, pilMesin, tandaLangkah, tugasAktif } from './mt2/helpers';
import { useTransferData } from './mt2/transfer';

/**
 * Motion Transfer v2 (docs/motion-transfer-v2): an 8-step wizard. Bahan (1–4): video contoh, karakter,
 * lokasi, produk & variasi. Proses (5–8): gambar adegan, gerakkan, cek mutu, gabung & unduh.
 * Every step lets the team override the engine by hand, and every paid step shows an estimate first.
 * The old engine transfer (scenes + copyable prompts) is step 1.
 */
export function MotionTransferView({ api, role = 'owner', active = true, onProjectsChanged, onOpenProject }: { api: Api; role?: Role; projects?: ProjectSummary[]; active?: boolean; onProjectsChanged?: () => void; onOpenProject?: (projectId: string) => void }) {
  const readOnly = role === 'reviewer';
  const mt2 = api.mt2;
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [brands, setBrands] = useState<BrandKit[]>([]);
  const [brandId, setBrandId] = useState('');
  const [daftar, setDaftar] = useState<Mt2ProyekRingkas[]>([]);
  const [projectId, setProjectId] = useSessionState<string | null>('mt2.proyek', null);
  const [proyek, setProyek] = useState<Mt2ProyekView | null>(null);
  const [mesin, setMesin] = useState<Mt2MesinStatus | null>(null);
  const [karakter, setKarakter] = useState<Mt2Karakter[]>([]);
  const [pustaka, setPustaka] = useState<Mt2PustakaLokasi | null>(null);
  const [preset, setPreset] = useState<Mt2LokasiPreset[]>([]);
  const [langkah, setLangkah] = useSessionState('mt2.langkah', 1);
  const [error, setError] = useState<unknown>(null);
  const [catatan, setCatatan] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const jobDisinkron = useRef<string | null>(null);

  const brand = brands.find((b) => b.brand_id === brandId) ?? null;
  const transferData = useTransferData(api, projectId, proyek?.inti.transfer_job_id ?? null);

  const jalankan = useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    setCatatan(null);
    try {
      const r = await fn();
      if (ok) setCatatan(ok);
      return r;
    } catch (e) {
      setError(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  const muatDaftar = useCallback(async () => {
    try {
      setDaftar(await mt2.proyekDaftar());
    } catch (e) {
      setError(e);
    }
  }, [mt2]);
  const muatMesin = useCallback(async () => {
    try {
      setMesin(await mt2.mesin());
    } catch {
      setMesin(null); // the pills simply show "belum tersambung"
    }
  }, [mt2]);

  useEffect(() => {
    if (!active) return;
    void api.engineInfo().then((r) => setInstalled(r.installed), setError);
    void api.brands().then((r) => {
      setBrands(r.brands);
      setBrandId((cur) => cur || r.default_id || r.brands[0]?.brand_id || '');
    }, setError);
    void muatDaftar();
    void muatMesin();
  }, [api, active, muatDaftar, muatMesin]);

  const muat = useCallback(async () => {
    if (!projectId) return;
    try {
      setProyek(await mt2.proyek(projectId));
    } catch (e) {
      setError(e);
    }
  }, [mt2, projectId]);
  useEffect(() => {
    setProyek(null);
    if (!projectId || !active) return;
    let stale = false;
    void mt2.proyek(projectId).then(
      (p) => {
        if (stale) return;
        setProyek(p);
        setBrandId(p.inti.brand_id);
      },
      (e) => {
        if (stale) return;
        setError(e);
        // The project is gone (deleted elsewhere): forget it.
        if (e && typeof e === 'object' && (e as { status?: number }).status === 404) setProjectId(null);
      },
    );
    return () => {
      stale = true;
    };
  }, [mt2, projectId, active, setProjectId]);

  const muatKarakter = useCallback(async () => {
    if (!brandId) return;
    try {
      setKarakter(await mt2.karakterDaftar(brandId));
    } catch (e) {
      setKarakter([]);
      if (!(e && typeof e === 'object' && (e as { status?: number }).status === 501)) setError(e);
    }
  }, [mt2, brandId]);
  const muatLokasi = useCallback(async () => {
    if (!brandId) return;
    try {
      const r = await mt2.lokasi(brandId);
      setPustaka(r.pustaka);
      setPreset(r.preset);
    } catch (e) {
      setPustaka(null);
      if (!(e && typeof e === 'object' && (e as { status?: number }).status === 501)) setError(e);
    }
  }, [mt2, brandId]);
  useEffect(() => {
    if (!active || !proyek) return;
    void muatKarakter();
    void muatLokasi();
  }, [active, proyek?.inti.project_id, muatKarakter, muatLokasi]);

  // The engine transfer just finished: one reload so the server picks up scenes, length and starts taking the music.
  const jobState = transferData.job?.state;
  const jobId = transferData.job?.job_id ?? null;
  useEffect(() => {
    if (jobState === 'siap' && jobId && jobDisinkron.current !== jobId) {
      jobDisinkron.current = jobId;
      void muat().then(muatDaftar);
    }
  }, [jobState, jobId, muat, muatDaftar]);

  // Poll while something is being made (pictures, clips, music, scoring, joining).
  const sibuk = !!proyek && (tugasAktif(proyek.tugas) || proyek.musik.status === 'mengambil');
  useBerkala(async () => {
    await muat();
    await muatMesin();
  }, sibuk && active);
  // Work just ended: a key may have been refused on the way.
  useEffect(() => {
    if (active && !sibuk) void muatMesin();
  }, [active, sibuk, muatMesin]);

  const pindah = useCallback(
    (n: number) => {
      setLangkah(n);
      setError(null); // galat milik langkah sebelumnya tidak ikut pindah
      setCatatan(null);
      void muatMesin();
      if (typeof window !== 'undefined') window.scrollTo?.(0, 0);
    },
    [setLangkah, muatMesin],
  );
  const dasar: Mt2Dasar = { api, mt2, readOnly, brandId, brand, busy, jalankan, catat: setCatatan, pindah, bukaProyek: onOpenProject };
  const ctx: Mt2Ctx | null = proyek && projectId ? { ...dasar, projectId, proyek, mesin, karakter, pustaka, preset, transfer: transferData.view, frames: transferData.frames, muat, muatKarakter, muatLokasi, setProyek } : null;

  const bukaKunci = langkah === 9;
  const lang = bukaKunci ? 9 : Math.min(8, Math.max(1, langkah));

  return (
    <>
      <header className="top mt2Top">
        <h1>🎬 Motion Transfer</h1>
        <span className="muted small hideNarrow">Tiru gerakan video contoh pakai karakter kita sendiri</span>
        <div className="spacer" />
        {pilMesin(mesin).map((p) => (
          <span key={p.id} className={`mt2Pill${p.ok ? ' ok' : p.rusak ? ' rusak' : ''}`}>
            {p.teks}
          </span>
        ))}
        {role === 'owner' && (
          <button className="btn small" onClick={() => pindah(9)} aria-label="Buka Kunci API">
            ⚙ Kunci API
          </button>
        )}
      </header>
      <div className="body mt2Page">
        <div className="mt2Wrap">
          <nav className="mt2Nav" aria-label="Langkah Motion Transfer">
            {KELOMPOK_LANGKAH.map((g) => (
              <div key={g.nama} className="mt2Group" role="group" aria-label={g.nama}>
                <div className="mt2Grp">{g.nama}</div>
                {g.langkah.map((k) => {
                  const n = LANGKAH_NOMOR[k];
                  const t = tandaLangkah(proyek?.langkah[k], n);
                  return (
                    <button key={k} className={`mt2Step ${t.kelas}${lang === n ? ' on' : ''}`} aria-current={lang === n ? 'step' : undefined} aria-label={`Langkah ${n}: ${NAMA_LANGKAH[k]} (${t.teks})`} data-status={proyek?.langkah[k] ?? 'belum'} onClick={() => pindah(n)}>
                      <span className="mt2N">{t.tanda}</span>
                      {NAMA_LANGKAH[k]}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <main className="mt2Main">
            <Galat error={error} />
            {catatan && (
              <div className="notice ok" role="status">
                {catatan}
              </div>
            )}
            {bukaKunci ? (
              <>
                <KunciApi api={api} readOnly={readOnly} judulBesar onUbah={() => void muatMesin()} />
                <div className="mt2Foot">
                  <button className="btn" onClick={() => pindah(1)}>
                    ← Kembali ke Motion Transfer
                  </button>
                </div>
              </>
            ) : lang === 1 ? (
              <LangkahVideo
                dasar={dasar}
                ctx={ctx}
                data={{
                  installed,
                  brands,
                  setBrandId,
                  daftar,
                  projectId,
                  pilihProyek: (id) => {
                    setProjectId(id);
                    setError(null);
                  },
                  proyekBaru: (p) => {
                    setProyek(p);
                    setProjectId(p.inti.project_id);
                    setBrandId(p.inti.brand_id);
                    void muatDaftar();
                  },
                  job: transferData.job,
                  log: transferData.log,
                  jobError: transferData.jobError ?? transferData.error,
                  view: transferData.view,
                  setView: transferData.setView,
                  frames: transferData.frames,
                  onProjectsChanged,
                }}
              />
            ) : !ctx ? (
              <div className="notice info">
                {projectId ? 'Memuat proyek…' : 'Pilih atau buat proyek dulu di langkah 1.'}{' '}
                <button className="btn small" onClick={() => pindah(1)}>
                  ← Ke langkah 1
                </button>
              </div>
            ) : lang === 2 ? (
              <LangkahKarakter ctx={ctx} />
            ) : lang === 3 ? (
              <LangkahLokasi ctx={ctx} />
            ) : lang === 4 ? (
              <LangkahProduk ctx={ctx} />
            ) : lang === 5 ? (
              <LangkahAdegan ctx={ctx} />
            ) : lang === 6 ? (
              <LangkahGerak ctx={ctx} />
            ) : lang === 7 ? (
              <LangkahQc ctx={ctx} />
            ) : (
              <LangkahGabung ctx={ctx} />
            )}
          </main>
        </div>
      </div>
    </>
  );
}
