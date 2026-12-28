import { useCallback, useEffect, useRef, useState } from 'react';
import { PilihMesinGambar, type PilihMesin } from './PilihMesinGambar';
import type { Api, BrandKit, DiffItem, EditPlan, EngineQc, EngineRencana, Katalog, KatalogProduk, OutfitItem, OutfitView as OutfitViewData, Role } from '../api';
import { ErrorNotice } from '../ui';
import { EngineProgress, PlanCard, useEngineJob } from './GenerateView';
import { ketCek } from './beatspotLib';

/**
 * §29/§32 Ganti Outfit parts used by the Beat Spot page (owner 25 Nov: one Beat Spot): the Katalog
 * Produk panel and one run's progress → before/after check (make again, change look) → plan → Edit.
 */
const sec = (n: number | null | undefined) => (typeof n === 'number' ? `${n.toFixed(1).replace('.', ',')} dtk` : '–');
const TAHAP: Record<OutfitViewData['tahap'], string> = {
  menyiapkan: 'Mesin menyiapkan footage (orang, crop, frame diam, look)',
  menunggu_gambar: 'Siap. Gambar AI belum dibuat: tekan "Buat gambar"',
  membuat_gambar: 'Membuat gambar AI (tiga sekaligus)',
  merakit: 'Merakit tepat di ketukan',
  siap: 'Siap dicek',
  ditolak: 'Ditolak',
  gagal: 'Ada yang gagal',
  berhenti: 'Dihentikan',
};

/** "Katalog/Lucy Pants/1. Black.png" → product "Lucy Pants", colour "Black". */
export function parseKatalogPath(rel: string): { produk: string; warna: string } | null {
  const parts = rel.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const produk = parts[parts.length - 2]!.trim();
  let warna = parts[parts.length - 1]!.replace(/\.[^.]+$/, '');
  warna = warna.replace(/^\s*\d+\s*[.)_-]?\s*/, '').replace(/[_-]+/g, ' ').trim();
  if (!warna || /^chatgpt image|^img[ _-]?\d|^dsc|^whatsapp|^\d+$/i.test(warna)) warna = '';
  else warna = warna.replace(/\b\w/g, (c) => c.toUpperCase());
  return produk ? { produk, warna } : null;
}
export const tebakJenis = (nama: string): 'atasan' | 'bawahan' =>
  /pants|celana|kulot|culotte|rok|skirt|jeans|trouser|legging|jogger|bawahan/i.test(nama) ? 'bawahan' : 'atasan';
export const kid = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'item';

function Gambar({ api, pid, jid, fid, jenis, alt, versi }: { api: Api; pid: string; jid: string; fid: string; jenis: 'frame' | 'hasil' | 'diam' | 'end'; alt: string; versi: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    let stale = false;
    void api.outfitImage(pid, jid, fid, jenis).then(
      (b) => {
        if (stale) return;
        u = URL.createObjectURL(b);
        setUrl(u);
      },
      () => !stale && setUrl(null),
    );
    return () => {
      stale = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [api, pid, jid, fid, jenis, versi]);
  return url ? <img src={url} alt={alt} style={{ width: '100%', aspectRatio: '9 / 16', objectFit: 'cover', borderRadius: 8, background: '#111' }} /> : <div className="muted small" style={{ aspectRatio: '9 / 16', display: 'grid', placeItems: 'center', background: '#1112', borderRadius: 8 }}>…</div>;
}

function FotoMedia({ api, versionId, alt }: { api: Api; versionId: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    void api.streamUrl(versionId).then((r) => !stale && setUrl(r.url), () => undefined);
    return () => {
      stale = true;
    };
  }, [api, versionId]);
  return url ? <img src={url} alt={alt} style={{ width: 56, height: 74, objectFit: 'contain', background: '#fff', borderRadius: 6 }} /> : <span className="muted small">…</span>;
}

/** Katalog Produk of one brand: import a folder (1 subfolder = 1 product, 1 file = 1 colour), name colours, set atasan / bawahan. */
export function KatalogPanel({ api, brand, readOnly, onChanged }: { api: Api; brand: BrandKit; readOnly: boolean; onChanged: (k: Katalog) => void }) {
  const [kat, setKat] = useState<Katalog | null>(null);
  const [draft, setDraft] = useState<KatalogProduk[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Audit 4 Des: keep onChanged out of the load deps, else a parent re-render reloads and wipes the unsaved draft.
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const load = useCallback(() => {
    void api.katalog(brand.brand_id).then((k) => {
      setKat(k);
      setDraft(null);
      onChangedRef.current(k);
    }, setError);
  }, [api, brand.brand_id]);
  useEffect(load, [load]);
  const list = draft ?? kat?.produk ?? [];
  const edit = (fn: (p: KatalogProduk[]) => KatalogProduk[]) => setDraft(fn(structuredClone(list)));

  const impor = async (files: File[]) => {
    setError(null);
    const img = files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f.name));
    if (!img.length) return setError(new Error('Folder tidak berisi foto (png / jpg / webp)'));
    const next = structuredClone(list);
    try {
      for (const [i, f] of img.entries()) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || `Produk/${f.name}`;
        const info = parseKatalogPath(rel);
        if (!info) continue;
        setBusy(`Mengunggah ${i + 1}/${img.length} ${f.name}`);
        const up = await api.importFile(f, { kind: 'shared' });
        let p = next.find((x) => x.nama.toLowerCase() === info.produk.toLowerCase());
        if (!p) {
          const used = new Set(next.map((x) => x.id));
          let id = kid(info.produk);
          for (let n = 2; used.has(id); n++) id = `${kid(info.produk)}-${n}`;
          p = { id, nama: info.produk, jenis: tebakJenis(info.produk), deskripsi: '', warna: [] };
          next.push(p);
        }
        const nama = info.warna || `Warna ${p.warna.length + 1}`;
        const used = new Set(p.warna.map((w) => w.id));
        let wid = kid(nama);
        for (let n = 2; used.has(wid); n++) wid = `${kid(nama)}-${n}`;
        if (!p.warna.some((w) => w.ref.version_id === up.version.version_id)) p.warna.push({ id: wid, nama, ref: { media_id: up.media_id, version_id: up.version.version_id } });
      }
      setDraft(next);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const simpan = async () => {
    if (!draft || !kat) return;
    setBusy('Menyimpan katalog');
    setError(null);
    try {
      const k = await api.saveKatalog(brand.brand_id, draft, kat.revision);
      setKat(k);
      setDraft(null);
      onChangedRef.current(k);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const tanpaNama = list.some((p) => p.warna.some((w) => /^Warna \d+$/.test(w.nama)));
  return (
    <details className="card" open={!kat || kat.produk.length === 0 || !!draft} aria-label="Katalog Produk">
      <summary>
        <b>Katalog Produk · {brand.name}</b> <span className="muted small">{kat ? `${kat.produk.length} produk, ${kat.produk.reduce((a, p) => a + p.warna.length, 0)} warna` : 'memuat…'}</span>
      </summary>
      <ErrorNotice error={error} />
      <p className="small muted">
        Foto katalog dipakai sebagai acuan AI <b>dan</b> apa adanya di end card. Impor folder (unduh folder katalog dari Drive): 1 subfolder = 1 produk, 1 file = 1 warna. Nama warna & jenis bisa diubah di sini.
      </p>
      {!readOnly && (
        <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <label className="btn small">
            Impor folder katalog…
            <input
              aria-label="Impor folder katalog"
              type="file"
              multiple
              style={{ display: 'none' }}
              ref={(el) => {
                if (el) el.setAttribute('webkitdirectory', '');
              }}
              onChange={(e) => void impor([...(e.target.files ?? [])])}
            />
          </label>
          {draft && (
            <>
              <button className="btn small primary" disabled={!!busy} onClick={() => void simpan()}>
                Simpan katalog
              </button>
              <button className="btn small" disabled={!!busy} onClick={() => setDraft(null)}>
                Batal
              </button>
            </>
          )}
          {busy && <span className="muted small">{busy}…</span>}
          {tanpaNama && <span className="small" style={{ color: 'var(--warn, #d9a400)' }}>Ada warna tanpa nama (mis. "Warna 1"): ganti dengan nama warnanya.</span>}
        </div>
      )}
      {list.map((p, pi) => (
        <div key={p.id} className="card" style={{ marginTop: 10 }}>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input aria-label={`Nama produk ${p.nama}`} value={p.nama} disabled={readOnly} maxLength={80} onChange={(e) => edit((l) => (l[pi]!.nama = e.target.value, l))} />
            <select aria-label={`Jenis ${p.nama}`} value={p.jenis} disabled={readOnly} onChange={(e) => edit((l) => (l[pi]!.jenis = e.target.value as 'atasan' | 'bawahan', l))}>
              <option value="atasan">Atasan (kemeja, blus, kaos)</option>
              <option value="bawahan">Bawahan (celana, kulot, rok)</option>
            </select>
            <input aria-label={`Deskripsi ${p.nama}`} placeholder="Detail untuk AI (opsional), mis. kemeja garis tipis berdasi" value={p.deskripsi} disabled={readOnly} maxLength={300} style={{ flex: 1, minWidth: 200 }} onChange={(e) => edit((l) => (l[pi]!.deskripsi = e.target.value, l))} />
            {!readOnly && (
              <button className="btn small" onClick={() => edit((l) => l.filter((_, i) => i !== pi))}>
                Hapus produk
              </button>
            )}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {p.warna.map((w, wi) => (
              <div key={w.id + wi} style={{ display: 'grid', gap: 4, justifyItems: 'center', width: 96 }}>
                <FotoMedia api={api} versionId={w.ref.version_id} alt={`${p.nama} ${w.nama}`} />
                <input aria-label={`Warna ${p.nama} ${wi + 1}`} value={w.nama} disabled={readOnly} maxLength={80} style={{ width: 92 }} onChange={(e) => edit((l) => (l[pi]!.warna[wi]!.nama = e.target.value, l))} />
                {!readOnly && (
                  <button className="btn small" onClick={() => edit((l) => (l[pi]!.warna.splice(wi, 1), l))}>
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </details>
  );
}

/**
 * §32: one Ganti Outfit run (progress → before/after check → plan → Edit), shown inside the Beat Spot page.
 * The job is a siapkan job (mode outfit); pictures are made by the app, then the rakit job assembles.
 */
export function OutfitRun({ api, role = 'owner', brandId, current, setCurrent, onOpenProject, onRunning }: { api: Api; role?: Role; brandId: string; current: { project_id: string; job_id: string }; setCurrent: (c: { project_id: string; job_id: string }) => void; onOpenProject: (id: string) => void; onRunning?: (running: boolean) => void }) {
  const readOnly = role === 'reviewer';
  const [katalog, setKatalog] = useState<Katalog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [view, setView] = useState<OutfitViewData | null>(null);
  const [ubah, setUbah] = useState<Record<string, { atasan?: string | null; bawahan?: string | null; target?: 'utama' | 'semua' }>>({});
  const [plan, setPlan] = useState<{ plan: EditPlan; diff: DiffItem[]; rencana: EngineRencana; qc: EngineQc | null } | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const { job, log, error: jobError } = useEngineJob(api, current.project_id, current.job_id);
  useEffect(() => {
    if (brandId) void api.katalog(brandId).then(setKatalog, () => undefined);
  }, [api, brandId]);
  // The run: poll while the app / engine is still working.
  const final = !!job && job.state !== 'menunggu' && job.state !== 'berjalan';
  /** The progress checks gave up after many failed tries (see tick below). */
  const [putus, setPutus] = useState(false);
  useEffect(() => {
    setView(null);
    setPlan(null);
    if (!current || !final || job?.job_id !== current.job_id) return;
    let stop = false;
    let t: ReturnType<typeof setTimeout> | null = null;
    // Audit 4 Des: one failed check (tunnel hiccup) used to stop the progress for good. Now it tries again
    // (up to ~2 minutes); only then the run counts as stopped, so the Susun button is not locked forever.
    let gagal = 0;
    setPutus(false);
    const tick = async () => {
      try {
        const r = await api.outfit(current.project_id, current.job_id);
        if (stop) return;
        if (gagal) setError(null);
        gagal = 0;
        setView(r.outfit);
        if (['menyiapkan', 'menunggu_gambar', 'membuat_gambar', 'merakit'].includes(r.outfit.tahap)) t = setTimeout(() => void tick(), 2500);
      } catch (e) {
        if (stop) return;
        setError(e);
        gagal += 1;
        if (gagal < 24) t = setTimeout(() => void tick(), 5000);
        else setPutus(true);
      }
    };
    void tick();
    return () => {
      stop = true;
      if (t) clearTimeout(t);
    };
  }, [api, current, final, job?.job_id]);
  const rakitId = view?.tahap === 'siap' ? view.rakit?.job_id ?? null : null;
  // Audit 4 Des: tell the page whether this run still works (engine job or app making pictures / assembling), so
  // "Susun Beat Spot" cannot start a second paid AI run meanwhile. Waiting for approval does not count.
  // A short connection error does not unlock it (the last known stage counts); giving up after retries does.
  const jalan = !job ? !jobError : putus ? false : !final || (view ? ['menyiapkan', 'membuat_gambar', 'merakit'].includes(view.tahap) : !error);
  const onRunningRef = useRef(onRunning);
  onRunningRef.current = onRunning;
  useEffect(() => {
    onRunningRef.current?.(jalan);
  }, [jalan]);
  useEffect(() => () => onRunningRef.current?.(false), []);
  useEffect(() => {
    setPlan(null);
    if (readOnly || !current || !rakitId || applied) return;
    let stale = false;
    void api.enginePlan(current.project_id, rakitId).then(
      (r) => !stale && r.plan && setPlan({ plan: r.plan, diff: r.diff, rencana: r.rencana, qc: r.qc }),
      (e) => !stale && setError(e),
    );
    return () => {
      stale = true;
    };
  }, [api, readOnly, current, rakitId, applied]);

  const atasan = (katalog?.produk ?? []).filter((p) => p.jenis === 'atasan');
  const bawahan = (katalog?.produk ?? []).filter((p) => p.jenis === 'bawahan');
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const [mesin, setMesin] = useState<PilihMesin>('otomatis');
  const ulang = (it: OutfitItem) => act(async () => {
    if (!current) return;
    setView(await api.outfitUlang(current.project_id, current.job_id, it.footage, mesin));
    setPlan(null);
    // Keep polling until the new picture + assembly are done.
    setCurrent({ ...current });
  });
  const simpanUbah = () => act(async () => {
    if (!current) return;
    const look: Record<string, { atasan?: string | null; bawahan?: string | null }> = {};
    const tgt: Record<string, 'utama' | 'semua'> = {};
    for (const [fid, u] of Object.entries(ubah)) {
      if (u.atasan !== undefined || u.bawahan !== undefined) look[fid] = { ...(u.atasan !== undefined ? { atasan: u.atasan } : {}), ...(u.bawahan !== undefined ? { bawahan: u.bawahan } : {}) };
      if (u.target) tgt[fid] = u.target;
    }
    const j = await api.outfitUbah(current.project_id, current.job_id, { look, target: tgt });
    setUbah({});
    setPlan(null);
    setCurrent({ project_id: current.project_id, job_id: j.job_id });
  });
  const approve = () => act(async () => {
    if (!plan || !current) return;
    const p = await api.project(current.project_id);
    await api.copilotApply(current.project_id, plan.plan.plan_id, p.revision);
    setApplied(current.project_id);
    setPlan(null);
  });
  const reject = async () => {
    if (!plan || !current) return;
    await api.copilotReject(current.project_id, plan.plan.plan_id).catch(() => undefined);
    setPlan(null);
  };
  const lookKey = (l: { produk: string; id: string } | null) => (l ? l.id : '');
  const versi = (it: OutfitItem) => `${it.gambar.status}-${it.gambar.ulang}-${view?.rakit?.job_id ?? ''}`;

  return (
    <>
      <ErrorNotice error={error ?? jobError} />
        {job && current && (
          <section className="card" aria-label="Proses mesin">
            <h2>2 · Proses</h2>
            {/* The siapkan job's own "Rencana siap" would mislead: once it is done the run's stage below says where it is. */}
            {(!view || job.state !== 'siap') && <EngineProgress job={job} log={log} onCancel={readOnly ? undefined : () => void api.engineCancel(current.project_id, current.job_id).catch(setError)} />}
            {view && (
              <div className="row" style={{ gap: 10, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                <span className={`badge ${view.tahap === 'siap' ? 'ok' : view.tahap === 'gagal' || view.tahap === 'ditolak' ? 'bad' : ''}`}>{TAHAP[view.tahap]}</span>
                {view.bpm && <span className="small muted">{Math.round(view.bpm)} BPM · {sec(view.durasi)}</span>}
                <span className="small muted">
                  Gambar: {view.items.filter((i) => i.gambar.status === 'siap').length}/{view.items.length}
                </span>
                {view.pola && (
                  <span className="small muted">
                    Pola {view.pola.adegan} adegan{view.penutup ? ` · penutup ${view.penutup.jenis === 'brand' ? 'brand' : view.penutup.jenis === 'katalog' ? 'foto katalog' : 'tanpa'}${view.penutup.ketukan ? ` ${view.penutup.ketukan} ketukan` : ''}` : ''}
                  </span>
                )}
                {!readOnly && <PilihMesinGambar value={mesin} onChange={setMesin} disabled={busy} />}
                {view.tahap === 'menunggu_gambar' && !readOnly && (
                  <button className="btn primary small" disabled={busy} onClick={() => void act(async () => { await api.outfitBuatGambar(current.project_id, current.job_id, { mesin }); })}>
                    Buat gambar ({view.perkiraan_gambar} gambar
                    {view.perkiraan_biaya?.total !== null && view.perkiraan_biaya?.total !== undefined ? `, perkiraan ${view.perkiraan_biaya.total} ${view.perkiraan_biaya.mata_uang}` : ''})
                  </button>
                )}
                {view.tahap === 'membuat_gambar' && !readOnly && (
                  <button className="btn small" disabled={busy} onClick={() => void act(async () => setView(await api.outfitBerhenti(current.project_id, current.job_id)))}>
                    Hentikan
                  </button>
                )}
                {view.rakit && view.rakit.state === 'gagal' && <span className="small bad">Rakit gagal: {view.rakit.alasan}</span>}
                {view.peringatan.map((p) => (
                  <span key={p} className="small" style={{ color: 'var(--warn, #d9a400)' }}>
                    {p}
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {view && view.items.length > 0 && current && (
          <section className="card" aria-label="Cek sebelum dan sesudah">
            <h2>3 · Cek sebelum / sesudah</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
              {view.items.map((it) => {
                const u = ubah[it.footage] ?? {};
                return (
                  <div key={it.footage} className="card" aria-label={`Footage ${it.nama}`}>
                    <div className="small" style={{ overflowWrap: 'anywhere' }}>
                      <b>{it.nama}</b> · jalan {it.jalan.ketukan} ketukan · {it.orang >= 2 ? `${it.orang} orang` : '1 orang'}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 6 }}>
                      <Gambar api={api} pid={current.project_id} jid={current.job_id} fid={it.footage} jenis="frame" alt={`Sebelum ${it.nama}`} versi="frame" />
                      {!it.perlu_gambar ? (
                        <div className="small muted" style={{ gridColumn: '1 / -1', padding: 8, background: '#1112', borderRadius: 8 }}>
                          Ganti footage saja, tanpa ganti baju (tidak ada gambar AI).
                        </div>
                      ) : it.gambar.status === 'siap' ? (
                        view.rakit?.state === 'siap' ? <Gambar api={api} pid={current.project_id} jid={current.job_id} fid={it.footage} jenis="diam" alt={`Sesudah ${it.nama}`} versi={versi(it)} /> : <Gambar api={api} pid={current.project_id} jid={current.job_id} fid={it.footage} jenis="hasil" alt={`Sesudah ${it.nama}`} versi={versi(it)} />
                      ) : (
                        <div className="small muted" style={{ aspectRatio: '9 / 16', display: 'grid', placeItems: 'center', textAlign: 'center', padding: 8, background: '#1112', borderRadius: 8 }}>
                          {it.gambar.status === 'gagal' ? <span className="bad">{it.gambar.alasan ?? 'Gagal'}</span> : it.gambar.status === 'membuat' ? 'Membuat gambar…' : 'Menunggu giliran…'}
                        </div>
                      )}
                    </div>
                    <div className="small" style={{ marginTop: 6 }}>
                      {it.look.atasan && (
                        <div>
                          Atasan: <b>{it.look.atasan.nama_produk} {it.look.atasan.warna}</b>
                        </div>
                      )}
                      {it.look.bawahan && (
                        <div>
                          Bawahan: <b>{it.look.bawahan.nama_produk} {it.look.bawahan.warna}</b>
                        </div>
                      )}
                      <span className="muted">{it.look.dipilih === 'tim' ? 'dipilih tim' : 'dipilih otomatis'}{it.gambar.dipakai_ulang ? ' · gambar lama dipakai lagi' : ''}</span>
                    </div>
                    {it.qc && (
                      <div className="small" style={{ marginTop: 4 }}>
                        <span className={`badge ${it.qc.lulus ? 'ok' : 'bad'}`}>{it.qc.lulus ? 'QC lulus' : 'Perlu dicek'}</span>{' '}
                        {!it.qc.lulus && ketCek(it.qc.cek)}
                      </div>
                    )}
                    {!readOnly && (
                      <details style={{ marginTop: 6 }}>
                        <summary className="small">Ubah</summary>
                        <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
                          <button className="btn small" disabled={busy || it.gambar.status === 'membuat' || it.gambar.status === 'menunggu' || (it.gambar.status === 'siap' && it.gambar.ulang_sisa <= 0)} onClick={() => void ulang(it)}>
                            ↻ Buat ulang gambar {it.gambar.status === 'siap' ? `(sisa ${it.gambar.ulang_sisa})` : ''}
                          </button>
                          {atasan.length > 0 && (
                            <select aria-label={`Atasan ${it.nama}`} value={u.atasan === undefined ? lookKey(it.look.atasan) : u.atasan ?? ''} onChange={(e) => setUbah((x) => ({ ...x, [it.footage]: { ...x[it.footage], atasan: e.target.value || null } }))}>
                              <option value="">— tanpa ganti atasan —</option>
                              {atasan.flatMap((p) => p.warna.map((w) => (
                                <option key={`${p.id}/${w.id}`} value={`${p.id}/${w.id}`}>
                                  {p.nama} {w.nama}
                                </option>
                              )))}
                            </select>
                          )}
                          {bawahan.length > 0 && (
                            <select aria-label={`Bawahan ${it.nama}`} value={u.bawahan === undefined ? lookKey(it.look.bawahan) : u.bawahan ?? ''} onChange={(e) => setUbah((x) => ({ ...x, [it.footage]: { ...x[it.footage], bawahan: e.target.value || null } }))}>
                              <option value="">— tanpa ganti bawahan —</option>
                              {bawahan.flatMap((p) => p.warna.map((w) => (
                                <option key={`${p.id}/${w.id}`} value={`${p.id}/${w.id}`}>
                                  {p.nama} {w.nama}
                                </option>
                              )))}
                            </select>
                          )}
                          <select aria-label={`Siapa diganti ${it.nama}`} value={u.target ?? it.target} onChange={(e) => setUbah((x) => ({ ...x, [it.footage]: { ...x[it.footage], target: e.target.value as 'utama' | 'semua' } }))}>
                            <option value="semua">Ganti baju semua orang yang jalan bersama</option>
                            <option value="utama">Ganti baju orang utama saja</option>
                          </select>
                        </div>
                      </details>
                    )}
                  </div>
                );
              })}
            </div>
            {!readOnly && Object.keys(ubah).length > 0 && (
              <div className="row" style={{ gap: 10, marginTop: 10, alignItems: 'center' }}>
                <button className="btn primary" disabled={busy} onClick={() => void simpanUbah()}>
                  Terapkan perubahan look
                </button>
                <button className="btn" disabled={busy} onClick={() => setUbah({})}>
                  Batal
                </button>
                <span className="muted small">Footage lain tidak dibuat ulang (gambarnya dipakai lagi).</span>
              </div>
            )}
            {view.rakit?.state === 'siap' && (!view.penutup || view.penutup.jenis === 'katalog') && (
              <div style={{ marginTop: 12, maxWidth: 220 }}>
                <div className="small muted">End card (foto katalog asli)</div>
                <Gambar api={api} pid={current.project_id} jid={current.job_id} fid="end" jenis="end" alt="End card" versi={view.rakit.job_id} />
              </div>
            )}
          </section>
        )}

        {plan && <PlanCard rencana={plan.rencana} qc={plan.qc} plan={plan.plan} diff={plan.diff} busy={busy} onApprove={() => void approve()} onReject={() => void reject()} />}
        {applied && (
          <section className="card">
            <p className="small">Draf masuk ke timeline (1 langkah undo). Render tetap menunggu persetujuan di Edit.</p>
            <button className="btn primary" onClick={() => onOpenProject(applied)}>
              Buka di Edit →
            </button>
          </section>
        )}
    </>
  );
}
