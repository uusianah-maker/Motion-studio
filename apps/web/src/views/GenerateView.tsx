import { useCallback, useEffect, useRef, useState } from 'react';
import { proyekFitur } from '../fitur';
import { type Api, ApiError, type BrandKit, type DiffItem, type EditPlan, type EngineBrief, type EngineJob, type EngineQc, type EngineRencana, type JobOverlay, type JobVo, type ProjectSummary, type Role } from '../api';
import { type Footage, FootageList } from './FootageList';
import { JobOverlays } from './JobOverlays';
import { SuaraPilihan } from './SuaraPilihan';
import { type PenutupOption, PenutupPicker, type PenutupValue } from './PenutupPicker';
import { canContinueRefused, pollDelay, readyJobShown } from '../lib';
import { ErrorNotice, useBrandRev } from '../ui';
import { AudioPilihanSelect } from './PresetGaya';
import { CAPTION_POS } from '../../../../packages/core/dist/storage/textStyle.js';

/** Posisi kiri-kanan caption: dari rencana mesin bila dikirim (posisi_caption_x), selain itu bawaan bersama 0,47. */
const captionX = (r: EngineRencana): number => {
  const x = (r as EngineRencana & { posisi_caption_x?: unknown }).posisi_caption_x;
  return typeof x === 'number' && Number.isFinite(x) ? x : CAPTION_POS.x;
};

/**
 * U4 Generate Otomatis: one talking-head video + brief → the engine plans the edit (cuts, hook,
 * captions, SFX…) → the team reviews the plan card → approve = applied to the project's timeline as
 * ONE undo step → render + QC in the Editor. Nothing is rendered here, nothing applies by itself.
 */
export const ENGINE_STATE: Record<EngineJob['state'], string> = { menunggu: 'Antre', berjalan: 'Berjalan', siap: 'Rencana siap', ditolak: 'Ditolak mesin', gagal: 'Gagal' };
const TAHAP: Record<string, string> = { antre: 'Menunggu giliran', mulai: 'Memulai mesin', cek_input: 'Cek video', gabung: 'Menggabung footage', transkrip: 'Transkrip (Whisper)', rencana: 'Menyusun rencana', pisah: 'Memisah audio (Demucs)', shot_library: 'Menyusun Shot Library', adegan: 'Mencari adegan', gambar: 'Mengambil gambar adegan', ketukan: 'Membaca ketukan', shot: 'Memotong footage per orang', susun: 'Menyusun potongan', tulis: 'Menulis hasil', orang: 'Mencari orang & crop', klip: 'Membuat klip jalan', qc: 'Memeriksa gambar AI', end_card: 'Membuat end card', selesai: 'Selesai' };
const sec = (n: number | undefined) => (typeof n === 'number' ? `${n.toFixed(1).replace('.', ',')} dtk` : '–');
const today = () => new Date().toISOString().slice(0, 10);

/** Video iklan remembers the last extra settings per brand (this browser only). */
interface Ingat {
  placement?: EngineBrief['placement'];
  preset?: string;
  audio?: '' | 'vo' | 'musik' | 'keduanya';
  ai?: boolean;
}
function bacaIngat(brandId: string | undefined): Ingat | null {
  if (!brandId) return null;
  try {
    const v = JSON.parse(localStorage.getItem(`ms.iklan.${brandId}`) ?? 'null') as unknown;
    return v && typeof v === 'object' ? (v as Ingat) : null;
  } catch {
    return null;
  }
}
function simpanIngat(brandId: string, v: Ingat) {
  try {
    localStorage.setItem(`ms.iklan.${brandId}`, JSON.stringify(v));
  } catch {
    // private mode / full storage: just don't remember
  }
}
const TAYANG: Record<string, string> = { tiktok: 'TikTok', instagram: 'Instagram Reels', shopee: 'Shopee Video', youtube: 'YouTube Shorts' };
const jam = (ms: number) => new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Poll a job until it stops running. */
export function useEngineJob(api: Api, projectId: string | null, jobId: string | null) {
  const [job, setJob] = useState<EngineJob | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    setJob(null);
    setLog(null);
    if (!projectId || !jobId) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const tick = async () => {
      try {
        const r = await api.engineJob(projectId, jobId);
        if (stop) return;
        failures = 0;
        setJob(r.job);
        setLog(r.log);
        setError(null);
        if (r.job.state === 'menunggu' || r.job.state === 'berjalan') timer = setTimeout(() => void tick(), pollDelay(0));
      } catch (e) {
        if (stop) return;
        setError(e);
        // Audit 14 Nov: one failed check (tunnel hiccup) used to stop the progress for good.
        timer = setTimeout(() => void tick(), pollDelay(++failures));
      }
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [api, projectId, jobId]);
  return { job, log, error };
}

export function EngineProgress({ job, log, onCancel }: { job: EngineJob; log: string | null; onCancel?: () => void }) {
  const live = job.state === 'menunggu' || job.state === 'berjalan';
  return (
    <div className="engineJob" role="status" aria-label="Status mesin" data-state={job.state}>
      <div className="row" style={{ alignItems: 'center', gap: 10 }}>
        <b>{job.job_id}</b>
        <span className={`badge ${job.state === 'siap' ? 'ok' : job.state === 'gagal' || job.state === 'ditolak' ? 'bad' : ''}`}>{job.mode === 'pisah' && job.state === 'siap' ? 'Selesai dipisah' : job.mode === 'transfer' && job.state === 'siap' ? 'Adegan siap' : ENGINE_STATE[job.state]}</span>
        <span className="spacer" />
        {live && onCancel && (
          <button className="btn small" onClick={onCancel}>
            Batalkan
          </button>
        )}
      </div>
      {live && (
        <>
          <div className="bar" aria-label={`Progres ${job.persen}%`}>
            <span style={{ width: `${job.persen}%` }} />
          </div>
          <div className="muted small">
            {TAHAP[job.tahap] ?? job.tahap} · {job.persen}%{job.pesan ? ` · ${job.pesan}` : ''}
          </div>
        </>
      )}
      {job.alasan && <div className={`notice ${job.state === 'ditolak' ? 'warn' : 'err'}`}>{job.alasan}</div>}
      {log && (
        <details>
          <summary className="small">Log mesin</summary>
          <pre className="engineLog">{log}</pre>
        </details>
      )}
    </div>
  );
}

/** "Rencana edit siap, render ditahan" card (contract §5.1). */
/** §27: what the engine did with one understood instruction from the team's prompt. */
function instruksiHasil(x: { aksi?: string; teks?: string; ditemukan?: number; hasil?: { footage: number }[] }): string {
  if (x.aksi === 'buang_footage' || x.aksi === 'hanya_footage') return x.hasil?.length ? `footage ${x.hasil.map((h) => h.footage).join(', ')} tidak dipakai` : 'tidak ada footage yang dibuang';
  if (x.ditemukan === 0) return `“${x.teks ?? ''}” tidak ditemukan di ucapan, tidak ada yang dibuang`;
  if (typeof x.ditemukan === 'number') return `dibuang ${x.ditemukan}×`;
  return 'diterapkan';
}

/** Video iklan: what the engine did, in everyday words (no codes, no English terms). */
export function ringkasRencana(rencana: EngineRencana, plan: EditPlan): { ikon: string; teks: string }[] {
  const d = rencana.durasi;
  const out: { ikon: string; teks: string }[] = [];
  const subtitle = plan.operations.filter((o) => o.op.op === 'add_clip' && o.op.track_kind === 'subtitle').length;
  const efek = rencana.efek?.length ?? 0;
  if (typeof d?.mentah === 'number' && typeof d?.akhir === 'number') out.push({ ikon: '⏱', teks: `Panjang video ${sec(d.mentah)} jadi ${sec(d.akhir)}` });
  const buang = rencana.dibuang?.length ?? 0;
  out.push({ ikon: '✂', teks: buang ? `${buang} bagian diam / salah ucap dibuang` : 'Tidak ada bagian yang perlu dibuang' });
  if (rencana.hook?.teks) out.push({ ikon: '💬', teks: `Kalimat pembuka di layar: “${rencana.hook.teks}”` });
  out.push({ ikon: '🔤', teks: subtitle ? `Subtitle otomatis dipasang (${subtitle} baris)` : 'Subtitle otomatis dipasang' });
  if (efek) out.push({ ikon: '✨', teks: `${efek} efek gerak / zoom` });
  if (rencana.audio?.sfx) out.push({ ikon: '🔊', teks: `${rencana.audio.sfx} efek suara` });
  out.push({ ikon: '🎵', teks: rencana.audio?.musik ? `Musik: ${rencana.audio.musik.replace(/^\$musik:/, '')}` : `Tanpa musik${rencana.audio?.alasan_tanpa_musik ? ` (${rencana.audio.alasan_tanpa_musik})` : ''}` });
  if (rencana.cta) out.push({ ikon: '👉', teks: `Ajakan di akhir: “${rencana.cta}”` });
  return out;
}

export function PlanCard({ rencana, qc, plan, diff, busy, onApprove, onReject, ramah = false }: { rencana: EngineRencana; qc: EngineQc | null; plan: EditPlan; diff: DiffItem[]; busy: boolean; onApprove: () => void; onReject: () => void; /** Video iklan: everyday summary first, the full plan folded away; approving also opens Edit. */ ramah?: boolean }) {
  if (ramah) {
    const perluCek = [...(qc?.butir.filter((b) => !b.lulus).map((b) => b.butir) ?? []), ...(rencana.instruksi_tim?.tidak_dipahami?.map((x) => `Catatan “${x.kalimat}” tidak dipahami mesin, atur manual di Edit`) ?? [])];
    return (
      <section className="card planCard ramah" aria-label="Rencana edit">
        <h2>3 · Draf siap. Cek sebentar, lalu setujui</h2>
        <ul className="ringkasList" aria-label="Yang dikerjakan mesin">
          {ringkasRencana(rencana, plan).map((x) => (
            <li key={x.teks}>
              <span aria-hidden="true">{x.ikon}</span> {x.teks}
            </li>
          ))}
        </ul>
        {plan.warnings.map((w, i) => (
          <div key={i} className="notice warn small">
            {w}
          </div>
        ))}
        {perluCek.length > 0 && (
          <div className="notice warn small" aria-label="Perlu dicek">
            <b>Perlu dicek di Edit:</b>
            <ul>
              {perluCek.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="row wrap" style={{ gap: 10 }}>
          <button className="btn primary besar" disabled={busy} onClick={onApprove}>
            ✓ Setuju &amp; buka di Edit
          </button>
          <button className="btn" disabled={busy} onClick={onReject}>
            Buang draf ini
          </button>
        </div>
        <p className="muted small">Video belum dirender. Di Edit lo bisa tonton, ganti tulisan, lalu render.</p>
        <details className="rincian">
          <summary className="small">Rincian lengkap</summary>
          <RincianRencana rencana={rencana} qc={qc} plan={plan} diff={diff} />
        </details>
      </section>
    );
  }
  return (
    <section className="card planCard" aria-label="Rencana edit">
      <h2>Rencana edit siap — render ditahan sampai disetujui</h2>
      <RincianRencana rencana={rencana} qc={qc} plan={plan} diff={diff} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" disabled={busy} onClick={onApprove}>
          ✓ Terapkan ke timeline
        </button>
        <button className="btn" disabled={busy} onClick={onReject}>
          Tolak
        </button>
      </div>
    </section>
  );
}

function RincianRencana({ rencana, qc, plan, diff }: { rencana: EngineRencana; qc: EngineQc | null; plan: EditPlan; diff: DiffItem[] }) {
  const d = rencana.durasi;
  return (
    <>
      <div className="statGrid">
        <div className="stat">
          <small>Hook</small>
          <b>{rencana.hook?.teks ?? '–'}</b>
        </div>
        <div className="stat">
          <small>Durasi</small>
          <b>
            {sec(d?.mentah)} → {sec(d?.akhir)}
          </b>
          {d?.target ? <span className="muted small">target {d.target.join('–')} dtk</span> : <span className="muted small">tanpa batas durasi{d?.saran?.length ? ` · saran ${d.saran.join('–')} dtk` : ''}</span>}
        </div>
        <div className="stat">
          <small>Dibuang</small>
          <b>{rencana.dibuang?.length ?? 0} bagian</b>
        </div>
        <div className="stat">
          <small>Audio</small>
          <b>
            {rencana.audio?.sfx ?? 0} SFX · {rencana.audio?.musik ? `musik ${rencana.audio.musik.replace(/^\$musik:/, '')}` : 'tanpa musik'}
          </b>
          {rencana.audio?.lisensi_musik && <span className="muted small">lisensi: {rencana.audio.lisensi_musik}</span>}
          {rencana.audio?.alasan_tanpa_musik && <span className="muted small">{rencana.audio.alasan_tanpa_musik}</span>}
        </div>
      </div>
      {!!rencana.sumber_gabungan?.bagian?.length && (
        <div className="small" aria-label="Footage digabung">
          Footage digabung ({rencana.sumber_gabungan.bagian.length}, {sec(rencana.sumber_gabungan.durasi)}): {rencana.sumber_gabungan.bagian.map((b, i) => `${i + 1}. ${sec(b.durasi_ms / 1000)}${b.suara === false ? ' tanpa suara' : ''}${b.utuh ? ' (tanpa ucapan, dipakai utuh)' : ''}`).join(' · ')}
        </div>
      )}
      {rencana.instruksi_tim && (rencana.instruksi_tim.dipahami?.length || rencana.instruksi_tim.otomatis?.length || rencana.instruksi_tim.tidak_dipahami?.length) ? (
        <ul className="qcList small" aria-label="Instruksi tim dari prompt">
          {rencana.instruksi_tim.dipahami?.map((x, i) => (
            <li key={`d${i}`} data-ok={x.ditemukan !== 0}>
              {x.ditemukan === 0 ? '⚠' : '✓'} “{x.kalimat}” → {instruksiHasil(x)}
            </li>
          ))}
          {rencana.instruksi_tim.otomatis?.map((x, i) => (
            <li key={`o${i}`} data-ok>
              ✓ “{x.kalimat}”{x.catatan ? ` → ${x.catatan}` : ''}
            </li>
          ))}
          {rencana.instruksi_tim.tidak_dipahami?.map((x, i) => (
            <li key={`t${i}`} data-ok={false}>
              ⚠ Tidak dipahami mesin: “{x.kalimat}”{x.alasan ? ` (${x.alasan})` : ''}. Atur manual di Edit.
            </li>
          ))}
        </ul>
      ) : null}
      {typeof rencana.posisi_caption === 'number' && (
        <div className="small">
          Posisi caption: {Math.round(rencana.posisi_caption * 100)}% dari atas, {Math.round(captionX(rencana) * 100)}% dari kiri (titik tengah tulisan)
        </div>
      )}
      {qc && qc.butir.length > 0 && (
        <ul className="qcList small" aria-label="Cek rencana mesin">
          {qc.butir.map((b, i) => (
            <li key={i} data-ok={b.lulus}>
              {b.lulus ? '✓' : '⚠'} {b.butir}
              {b.nilai !== undefined && b.nilai !== null && !b.lulus ? ` (${typeof b.nilai === 'object' ? JSON.stringify(b.nilai) : String(b.nilai)})` : ''}
            </li>
          ))}
        </ul>
      )}
      {!!rencana.kata_kunci?.length && <div className="small">Kata kunci: {rencana.kata_kunci.map((k) => k.teks).join(', ')}</div>}
      {rencana.cta && <div className="small">CTA: {rencana.cta}</div>}
      {plan.warnings.map((w, i) => (
        <div key={i} className="notice warn small">
          {w}
        </div>
      ))}
      <details>
        <summary className="small">
          {plan.operations.length} operasi · {diff.length} perubahan di timeline
        </summary>
        <ol className="small planOps">
          {plan.operations.slice(0, 200).map((o, i) => (
            <li key={i}>{o.label}</li>
          ))}
        </ol>
      </details>
    </>
  );
}

export function GenerateView({ api, role = 'owner', projects, onOpenProject, onProjectsChanged, fokus = null }: { api: Api; role?: Role; projects: ProjectSummary[]; onOpenProject: (id: string) => void; onProjectsChanged?: () => void; /** R25: show this project's job + plan (from the Editor banner). */ fokus?: { project_id: string; job_id: string; n: number } | null }) {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [brands, setBrands] = useState<BrandKit[]>([]);
  /** Audit 14 Nov (sukma): "not loaded yet" is not "no brand". */
  const [brandsLoaded, setBrandsLoaded] = useState(false);
  const [brandId, setBrandId] = useState('');
  // R22: projects without a brand use the workspace default brand.
  const [defaultBrand, setDefaultBrand] = useState<string | null>(null);
  const [target, setTarget] = useState('new');
  const [name, setName] = useState('');
  /** §26: one or more footage, joined by the engine in this order. */
  const [footage, setFootage] = useState<Footage[]>([]);
  const file = footage[0]?.file ?? null;
  const [brief, setBrief] = useState<EngineBrief>({ produk: '', varian: '', harga: '', placement: 'tiktok', catatan: '' });
  const [preset, setPreset] = useState('');
  const [ai, setAi] = useState(false);
  const [audio, setAudio] = useState<'' | 'vo' | 'musik' | 'keduanya'>('');
  /** R37: VO dari Library (null = suara dari footage). */
  const [vo, setVo] = useState<JobVo | null>(null);
  /** R26: overlays for this job (previewed on the source before Generate). */
  const [overlays, setOverlays] = useState<JobOverlay[]>([]);
  /** R28: end card for this job (brand default / library / upload / none). */
  const [penutup, setPenutup] = useState<{ value: PenutupValue; opt: PenutupOption | null }>({ value: 'default', opt: null });
  const [upload, setUpload] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [current, setCurrent] = useState<{ project_id: string; job_id: string } | null>(null);
  const [history, setHistory] = useState<EngineJob[]>([]);
  const [plan, setPlan] = useState<{ plan: EditPlan; diff: DiffItem[]; rencana: EngineRencana; qc: EngineQc | null } | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const { job, log, error: jobError } = useEngineJob(api, current?.project_id ?? null, current?.job_id ?? null);
  useEffect(() => {
    if (!fokus) return;
    setTarget(fokus.project_id);
    setCurrent({ project_id: fokus.project_id, job_id: fokus.job_id });
    setPlan(null);
    setApplied(null);
  }, [fokus?.n]);

  useEffect(() => {
    void api.engineInfo().then((r) => setInstalled(r.installed), setError);
  }, [api]);
  // Audit 4 Des: reload when a brand is saved / added / deleted anywhere; keep the chosen brand if it still exists.
  const brandRev = useBrandRev();
  useEffect(() => {
    void api.brands().then((r) => {
      setBrands(r.brands);
      setBrandsLoaded(true);
      setBrandId((cur) => (cur && r.brands.some((b) => b.brand_id === cur) ? cur : r.default_id || r.brands[0]?.brand_id || ''));
      setDefaultBrand(r.default_id ?? null);
    }, setError);
  }, [api, brandRev]);
  const brand = brands.find((b) => b.brand_id === brandId) ?? null;
  // Audit 4 Des: another brand = the old brand's product / variant / overlays must not ride along.
  const prevBrand = useRef<BrandKit | null>(null);
  const [brandNote, setBrandNote] = useState<string | null>(null);
  useEffect(() => {
    const old = prevBrand.current;
    prevBrand.current = brand;
    if (!old || !brand || old.brand_id === brand.brand_id) return;
    let changed = false;
    const baru = brand.produk.find((x) => x.nama === brief.produk);
    // A product typed by hand is kept only when the new brand has no product list either.
    if (brief.produk && !baru && (brand.produk.length > 0 || old.produk.some((x) => x.nama === brief.produk))) {
      setBrief((b) => ({ ...b, produk: '', varian: '' }));
      changed = true;
    } else if (baru && brief.varian && baru.varian.length && !baru.varian.includes(brief.varian)) {
      setBrief((b) => ({ ...b, varian: '' }));
      changed = true;
    }
    const dariLama = new Set([...old.aset.map((a) => a.ref.version_id), ...(old.logo ? [old.logo.ref.version_id] : [])]);
    if (overlays.some((o) => dariLama.has(o.ref.version_id))) {
      setOverlays((os) => os.filter((o) => !dariLama.has(o.ref.version_id)));
      changed = true;
    }
    setBrandNote(changed ? 'Produk dan overlay dikosongkan karena brand diganti.' : null);
  }, [brand]);
  useEffect(() => {
    setPreset((p) => (brand?.presets.some((x) => x.id === p) ? p : (brand?.presets[0]?.id ?? 'standar')));
  }, [brand]);
  // The last choices of this brand come back (where to show, style, audio, AI): the team only adds footage.
  useEffect(() => {
    const ingat = bacaIngat(brand?.brand_id);
    if (!brand || !ingat) return;
    if (ingat.preset && (brand.presets.length === 0 || brand.presets.some((x) => x.id === ingat.preset))) setPreset(ingat.preset);
    if (ingat.placement) setBrief((b) => ({ ...b, placement: ingat.placement! }));
    setAudio(ingat.audio ?? '');
    setAi(!!ingat.ai);
  }, [brand?.brand_id]);
  // R28: another brand = its own end cards; back to its default.
  useEffect(() => setPenutup({ value: 'default', opt: null }), [brandId]);

  const loadHistory = useCallback(async (projectId: string) => {
    try {
      setHistory(await api.engineJobs(projectId));
    } catch (e) {
      setError(e);
    }
  }, [api]);
  useEffect(() => {
    if (target !== 'new') void loadHistory(target);
    else setHistory([]);
  }, [target, loadHistory]);
  // The history follows the job; the plan card appears as soon as the engine is done.
  const final = !!job && job.state !== 'menunggu' && job.state !== 'berjalan';
  useEffect(() => {
    if (final && current) void loadHistory(current.project_id);
  }, [final, current, loadHistory]);
  useEffect(() => {
    // Opening a plan imports the engine's media (a write): Owner / Editor only (audit 14 Nov).
    if (role === 'reviewer' || !current || !readyJobShown(job, current) || plan || applied) return;
    // Audit 14 Nov: a slower answer for the job shown before must never become this job's plan.
    let stale = false;
    void api.enginePlan(current.project_id, current.job_id).then(
      (r) => {
        if (!stale && r.plan) setPlan({ plan: r.plan, diff: r.diff, rencana: r.rencana, qc: r.qc });
      },
      (e) => {
        if (stale) return;
        // Audit 4 Des: "Lihat" on a job whose draft is already on the timeline -> clips overlap
        // (EDIT_INVALID). Any other failure keeps its own message.
        if (!(e instanceof ApiError && e.code === 'EDIT_INVALID')) return setError(e);
        setError(new Error(`Rencana job ini tidak bisa dibuka karena proyeknya sudah berisi draf (biasanya draf job ini sudah pernah diterapkan), jadi cukup buka proyeknya di Edit. Untuk iklan baru, pilih "＋ Proyek baru" lalu jalankan mesin lagi. (rincian: ${e.message})`));
      },
    );
    return () => {
      stale = true;
    };
  }, [api, role, current, job?.state, job?.job_id, plan, applied]);

  // Audit 14 Nov: a new project made for a start that then failed is reused by the retry; a brand
  // without a code is refused before anything is made or uploaded.
  const unstarted = useRef<string | null>(null);
  const start = async () => {
    if (!file || !brand) return;
    if (!brand.kode) return setError(new Error('Brand ini belum punya kode (Brand Kit → A). Isi dulu, baru jalankan mesin.'));
    setBusy(true);
    setError(null);
    setBrandNote(null);
    try {
      // Audit 4 Des: the engine only adds clips, so a project with a draft already makes them overlap.
      if (target !== 'new') {
        const cek = await api.project(target);
        if (cek.timeline.tracks.some((t) => t.clips.length > 0) && !window.confirm('Proyek ini sudah berisi draf. Mesin hanya menambah klip, jadi hasilnya akan bertabrakan.\n\nLanjut tetap di proyek ini? (Batal = pilih Proyek baru)')) {
          setTarget('new');
          return;
        }
      }
      setPlan(null);
      setApplied(null);
      let projectId = target;
      if (target === 'new') {
        projectId = unstarted.current ?? (await api.createProject(name.trim() || `Generate ${brief.produk || brand.name} ${today()}`, 'iklan')).project_id;
        unstarted.current = projectId;
        // R22: the new project shows in this page's list (and in Edit) right away.
        onProjectsChanged?.();
      }
      const p = await api.project(projectId);
      if (p.brand_id !== brand.brand_id) await api.updateProject(projectId, p.revision, { brand_id: brand.brand_id });
      // §26: upload one by one (progress over all files); one footage keeps `$sumber` (old jobs).
      const files = footage.map((f) => f.file);
      const total = files.reduce((a, f) => a + f.size, 0) || 1;
      const sources: { kunci: string; ref: { media_id: string; version_id: string } }[] = [];
      let done = 0;
      setUpload(0);
      for (const [i, f] of files.entries()) {
        const up = await api.importFile(f, { kind: 'project', project_id: projectId }, (p) => setUpload((done + p * f.size) / total));
        done += f.size;
        sources.push({ kunci: files.length === 1 ? '$sumber' : `$sumber:f${String(i + 1).padStart(2, '0')}`, ref: { media_id: up.media_id, version_id: up.version.version_id } });
      }
      setUpload(null);
      const j = await api.engineStart(projectId, { mode: 'generate', sources, preset, brief, ai, ...(audio ? { audio_pilihan: audio } : {}), ...(vo ? { vo } : {}), ...(overlays.length ? { overlay: overlays } : {}), ...(penutup.value === 'none' ? { penutup: null } : penutup.value !== 'default' && penutup.opt ? { penutup: { ref: penutup.opt.ref } } : {}) });
      unstarted.current = null;
      simpanIngat(brand.brand_id, { placement: brief.placement, preset, audio, ai });
      // The next ad starts from an empty footage list (the job keeps its own copy of the order).
      setFootage([]);
      setTarget(projectId);
      setCurrent({ project_id: projectId, job_id: j.job_id });
    } catch (e) {
      setError(e);
      setUpload(null);
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    if (!plan || !current) return;
    setBusy(true);
    setError(null);
    try {
      const p = await api.project(current.project_id);
      await api.copilotApply(current.project_id, plan.plan.plan_id, p.revision);
      setApplied(current.project_id);
      setPlan(null);
      // One click: approved = straight to Edit (watch, fix text, render there).
      onOpenProject(current.project_id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const reject = async () => {
    if (!plan || !current) return;
    await api.copilotReject(current.project_id, plan.plan.plan_id).catch(() => undefined);
    setPlan(null);
    setApplied(null);
    setCurrent(null);
  };
  const set = (k: keyof EngineBrief) => (e: { target: { value: string } }) => setBrief((b) => ({ ...b, [k]: e.target.value }));
  const products = brand?.produk ?? [];
  const variants = products.find((x) => x.nama === brief.produk)?.varian ?? [];
  const berjalan = job?.state === 'berjalan' || job?.state === 'menunggu';
  /** Why the big button is off, in one short sentence (null = ready). */
  const alasanMati =
    role === 'reviewer'
      ? 'Peran Reviewer hanya bisa melihat.'
      : installed === false
        ? 'Mesin belum terpasang di server.'
        : !brand
          ? brandsLoaded
            ? 'Buat brand dulu di menu Brand.'
            : 'Memuat brand…'
          : !file
            ? 'Masukkan minimal 1 footage dulu.'
            : !preset
              ? 'Pilih gaya video di Pengaturan tambahan.'
              : berjalan
                ? 'Tunggu, mesin masih mengerjakan video sebelumnya.'
                : busy
                  ? 'Sebentar…'
                  : installed === null
                    ? 'Mengecek mesin…'
                    : null;
  const namaGaya = brand?.presets.find((p) => p.id === preset)?.nama ?? preset;
  const ringkasTambahan = [brief.produk ? `produk ${brief.produk}` : 'tanpa info produk', `tayang di ${TAYANG[brief.placement] ?? brief.placement}`, namaGaya ? `gaya ${namaGaya}` : '', vo ? 'suara VO' : '', overlays.length ? `${overlays.length} logo/stiker` : '', brief.catatan.trim() ? 'ada catatan' : '', ai ? 'pakai AI' : ''].filter(Boolean).join(' · ');

  return (
    <>
      <header className="top">
        <h1>Video iklan</h1>
        <div className="spacer" />
        <span className="muted small hideNarrow">Masukkan footage, klik satu tombol, mesin yang edit</span>
      </header>
      <div className="body enginePage iklanPage">
        <ErrorNotice error={error ?? jobError} />
        {installed === false && <div className="notice warn">Mesin belum dipasang di server ini. Set <code>MOTION_ENGINE_ROOT</code> ke folder repo mesin lalu jalankan ulang server.</div>}
        <section className="card iklanForm" aria-label="Video dan brief">
          <div className="iklanBrand">
            <label className="inline">
              Brand
              <select aria-label="Brand" value={brandId} onChange={(e) => setBrandId(e.target.value)}>
                {brands.map((b) => (
                  <option key={b.brand_id} value={b.brand_id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <span className="muted small">gaya edit, subtitle, dan penutup ikut brand ini</span>
            {brandNote && <span className="muted small">{brandNote}</span>}
          </div>
          <div className="iklanLangkah">
            <span className="langkahNo" aria-hidden="true">
              1
            </span>
            <div>
              <h2>Masukkan footage</h2>
              <p className="muted small">Satu atau beberapa video orang bicara. Urutan di daftar = urutan di video jadi.</p>
            </div>
          </div>
          <FootageList value={footage} onChange={setFootage} disabled={busy} />

          <div className="iklanAksi">
            <span className="langkahNo" aria-hidden="true">
              2
            </span>
            <button className="btn primary besar" disabled={alasanMati !== null} onClick={() => void start()}>
              ⚡ Susun draf otomatis
            </button>
            <div className="small">
              {upload !== null ? (
                <span>Mengunggah footage {Math.round(upload * 100)}%…</span>
              ) : alasanMati ? (
                <span className="muted">{alasanMati}</span>
              ) : (
                <span className="iklanSiap">Siap. Mesin akan memotong jeda &amp; salah ucap, memasang subtitle, kalimat pembuka, efek, dan musik.</span>
              )}
            </div>
          </div>

          <details className="tambahan">
            <summary>
              <b>Pengaturan tambahan</b> <span className="muted small">boleh dilewati · {ringkasTambahan}</span>
            </summary>
            <div className="tambahanBagian">
              <b>Info produk</b> <span className="muted small">boleh kosong; diisi kalau mau nama produk / harga muncul di tulisan video</span>
            </div>
            <div className="iklanGrid">
              <label>
                Produk
                {products.length ? (
                  <select aria-label="Produk" value={brief.produk} onChange={set('produk')}>
                    <option value="">— tanpa produk —</option>
                    {products.map((p) => (
                      <option key={p.nama}>{p.nama}</option>
                    ))}
                  </select>
                ) : (
                  <input aria-label="Produk" value={brief.produk} maxLength={80} placeholder="contoh: Celana Kulot" onChange={set('produk')} />
                )}
              </label>
              <label>
                Varian / warna
                {variants.length ? (
                  <select aria-label="Varian" value={brief.varian} onChange={set('varian')}>
                    <option value="">— semua —</option>
                    {variants.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input aria-label="Varian" value={brief.varian} maxLength={80} placeholder="boleh kosong" onChange={set('varian')} />
                )}
              </label>
              <label>
                Harga
                <input aria-label="Harga" value={brief.harga} maxLength={40} placeholder="boleh kosong, contoh 89rb" onChange={set('harga')} />
              </label>
            </div>
            <div className="inspGrid" style={{ marginTop: 12 }}>
              <label>
                Simpan ke proyek
                <select aria-label="Proyek tujuan" value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="new">＋ Proyek baru</option>
                  {proyekFitur(projects, 'iklan', brandId, defaultBrand, target).map((p) => (
                    <option key={p.project_id} value={p.project_id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {target === 'new' && (
                <label>
                  Nama proyek
                  <input aria-label="Nama proyek baru" value={name} maxLength={120} placeholder={`Generate ${brief.produk || brand?.name || ''} ${today()}`} onChange={(e) => setName(e.target.value)} />
                </label>
              )}
              <label>
                Tayang di
                <select aria-label="Placement" value={brief.placement} onChange={set('placement')}>
                  {Object.entries(TAYANG).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Gaya video
                {brand?.presets.length ? (
                  <select aria-label="Preset" value={preset} onChange={(e) => setPreset(e.target.value)}>
                    {brand.presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nama}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input aria-label="Preset" value={preset} maxLength={60} onChange={(e) => setPreset(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
                )}
              </label>
              <AudioPilihanSelect value={audio} onChange={setAudio} bawaan="musik kalau ada yang boleh" tanpaMusikSaja={!!vo} />
              <SuaraPilihan api={api} kit={brand} value={vo} onChange={setVo} audio={audio} setAudio={setAudio} />
              <label className="inspFull">
                Catatan untuk mesin
                <textarea aria-label="Catatan" rows={2} maxLength={500} value={brief.catatan} placeholder="contoh: buang bagian yang bilang 'stok habis'" onChange={set('catatan')} />
              </label>
              <label className="inline inspFull">
                <input type="checkbox" aria-label="Pakai AI untuk hook" checked={ai} onChange={(e) => setAi(e.target.checked)} /> Pakai AI untuk kalimat pembuka (perlu kunci AI; tanpa centang tetap jalan, gratis)
              </label>
            </div>
            <div className="tambahanBagian">
              <b>Video penutup</b> <span className="muted small">video di akhir iklan, mesin menaruh ajakan beli di atasnya</span>
              <PenutupPicker api={api} kit={brand} value={penutup.value} onChange={(value, opt) => setPenutup({ value, opt })} onKitSaved={(k) => setBrands((bs) => bs.map((b) => (b.brand_id === k.brand_id ? k : b)))} />
            </div>
            <details className="tambahanBagian" open={overlays.length > 0 || undefined}>
              <summary>
                <b>Overlay: logo / stiker</b> <span className="muted small">gambar yang menempel di atas video ({overlays.length})</span>
              </summary>
              <JobOverlays
                api={api}
                kit={brand}
                file={file}
                value={overlays}
                onChange={setOverlays}
                onKitSaved={(k) => setBrands((bs) => bs.map((b) => (b.brand_id === k.brand_id ? k : b)))}
              />
            </details>
          </details>
        </section>

        {job && current && (
          <section className="card" aria-label="Proses mesin">
            <h2>{berjalan ? 'Mesin sedang menyusun draf…' : 'Hasil mesin'}</h2>
            {berjalan && <p className="muted small">Halaman ini boleh ditinggal. Draf muncul di sini begitu selesai.</p>}
            <EngineProgress job={job} log={log} onCancel={() => void api.engineCancel(current.project_id, current.job_id).catch(setError)} />
            {canContinueRefused(job) && role !== 'reviewer' && (
              <div className="notice warn small" aria-label="Ditolak karena lagu">
                Mesin menolak karena audionya terdengar seperti lagu. Kalau lo yakin ini orang bicara, jalankan ulang tanpa cek itu.{' '}
                <button
                  className="btn small"
                  disabled={busy}
                  onClick={() =>
                    void (async () => {
                      setBusy(true);
                      setError(null);
                      try {
                        const j = await api.engineContinue(current.project_id, current.job_id);
                        setPlan(null);
                        setApplied(null);
                        setCurrent({ project_id: current.project_id, job_id: j.job_id });
                      } catch (e) {
                        setError(e);
                      } finally {
                        setBusy(false);
                      }
                    })()
                  }
                >
                  ▶ Tetap lanjut
                </button>
              </div>
            )}
          </section>
        )}
        {role === 'reviewer' && <div className="notice info">Peran Reviewer: bisa melihat status job mesin. Rencana edit dibuka dan diterapkan oleh Editor / Owner; setelah itu Reviewer menilainya di Editor (Lulus / Revisi).</div>}
        {plan && <PlanCard ramah rencana={plan.rencana} qc={plan.qc} plan={plan.plan} diff={plan.diff} busy={busy || role === 'reviewer'} onApprove={() => void approve()} onReject={() => void reject()} />}
        {applied && (
          <section className="card" aria-label="Draf diterapkan">
            <h2>Draf sudah masuk ke Edit</h2>
            <p className="small">Tinggal tonton, rapikan kalau perlu, lalu render di Edit.</p>
            <button className="btn primary" onClick={() => onOpenProject(applied)}>
              Buka di Edit →
            </button>
          </section>
        )}
        {history.length > 0 && (
          <section className="card" aria-label="Riwayat job mesin">
            <h2>Riwayat draf proyek ini</h2>
            <table className="list">
              <thead>
                <tr>
                  <th>Kode</th>
                  <th>Waktu</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.job_id}>
                    <td>{h.job_id}</td>
                    <td className="muted">{jam(h.created_at)}</td>
                    <td>
                      {ENGINE_STATE[h.state]}
                      {h.alasan ? ` · ${h.alasan}` : ''}
                    </td>
                    <td>
                      {h.mode === 'generate' && (
                        <button
                          className="btn small"
                          onClick={() => {
                            setPlan(null);
                            setApplied(null);
                            setCurrent({ project_id: h.project_id, job_id: h.job_id });
                          }}
                        >
                          Lihat
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </>
  );
}
