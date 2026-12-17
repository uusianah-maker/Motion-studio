import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api, EngineJob, Media, ProjectSummary, Role, SuaraOwnerList, SuaraProfilView } from '../api';
import { mediaKind } from '../lib';
import { ErrorNotice } from '../ui';
import { ENGINE_STATE, useEngineJob } from './GenerateView';

/** The voices that can be trained here (§24). `proyek` holds that voice's jobs; the old name stays for Ayu. */
const SUARA = [
  { id: 'owner', nama: 'Ayu', proyek: 'Suara owner (latihan)', pilihan: 'Ayu' },
  { id: 'grace', nama: 'Grace', proyek: 'Suara Grace (latihan)', pilihan: 'Grace' },
  { id: 'julia', nama: 'Julia', proyek: 'Suara Julia (latihan)', pilihan: 'Julia' },
] as const;
type Suara = (typeof SUARA)[number];
const tanggal = (s: string | null) => (s ? s.replace('T', ' ').slice(0, 16) : 'tanggal tidak tercatat');
const TARGET: [number, number] = [600, 900];
const MINIMAL = 300;
const menit = (s: number) => `${(s / 60).toFixed(1).replace('.', ',')} mnt`;

/**
 * A browser recording (webm/opus from MediaRecorder) has no duration in its header, so the server
 * cannot probe it: decode it here and hand over a plain WAV (mono, 16-bit) instead.
 */
async function toWav(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const n = buf.length;
    const mono = new Float32Array(n);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i]! += d[i]! / buf.numberOfChannels;
    }
    const out = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o: number, t: string) => [...t].forEach((ch, i) => out.setUint8(o + i, ch.charCodeAt(0)));
    str(0, 'RIFF');
    out.setUint32(4, 36 + n * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    out.setUint32(16, 16, true);
    out.setUint16(20, 1, true);
    out.setUint16(22, 1, true);
    out.setUint32(24, buf.sampleRate, true);
    out.setUint32(28, buf.sampleRate * 2, true);
    out.setUint16(32, 2, true);
    out.setUint16(34, 16, true);
    str(36, 'data');
    out.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, mono[i]!)) * 0x7fff, true);
    return new Blob([out.buffer], { type: 'audio/wav' });
  } finally {
    void ctx.close();
  }
}

/** One sample / example take, played through a short-lived stream link (loaded on demand). */
function Dengar({ api, versionId, label }: { api: Api; versionId: string; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  if (url) return <audio controls autoPlay preload="none" src={url} aria-label={label} style={{ height: 30, maxWidth: 220 }} />;
  return (
    <button type="button" className="soPlay" aria-label={label} title="Dengar" onClick={() => void api.streamUrl(versionId).then((r) => setUrl(r.url), () => undefined)}>
      ▶
    </button>
  );
}

type PanelProps = { api: Api; role?: Role; projects: ProjectSummary[]; onProjectsChanged?: () => void };

/**
 * Voice training (KONTRAK-ENGINE §23/§24). First question: whose voice is it? Nothing can be added
 * or trained before that, so one person's recording does not land in another's voice by default.
 */
export function SuaraOwnerPanel(props: PanelProps) {
  const [siapa, setSiapa] = useState<Suara | null>(null);
  return (
    <div className="body enginePage">
      <section className="card" aria-label="Pilih pemilik suara">
        <h3 style={{ marginTop: 0 }}>Ini suara siapa?</h3>
        <div role="radiogroup" aria-label="Ini suara siapa?" className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
          {SUARA.map((s) => (
            <label key={s.id} className="row" style={{ gap: 6, alignItems: 'center' }}>
              <input type="radio" name="suara-siapa" checked={siapa?.id === s.id} onChange={() => setSiapa(s)} /> {s.nama}
            </label>
          ))}
        </div>
        {!siapa && <p className="muted small" style={{ marginBottom: 0 }}>Pilih dulu orangnya. Rekaman satu orang jangan dimasukkan ke suara orang lain.</p>}
      </section>
      {siapa && <PanelSuara key={siapa.id} suara={siapa} {...props} />}
    </div>
  );
}

/**
 * One voice: its samples (upload, pick from Media, or record in the browser), a quality check,
 * "Latih suara" (hours, runs on the office PC), example takes, and older copies of the trained
 * voice that can be put back. A trained voice stays usable while samples are added or checked.
 */
function PanelSuara({ suara, api, role = 'owner', projects, onProjectsChanged }: PanelProps & { suara: Suara }) {
  const [list, setList] = useState<SuaraOwnerList | null>(null);
  const [media, setMedia] = useState<Media[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [current, setCurrent] = useState<{ project_id: string; job_id: string } | null>(null);
  const [report, setReport] = useState<SuaraProfilView | null>(null);
  const [recording, setRecording] = useState<{ rec: MediaRecorder; started: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [yakin, setYakin] = useState(false);
  const [balik, setBalik] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const reviewer = role === 'reviewer';
  const host = projects.find((p) => !p.error && p.status !== 'archived' && p.name === suara.proyek) ?? null;
  const { job } = useEngineJob(api, current?.project_id ?? null, current?.job_id ?? null);

  const reload = useCallback(async () => {
    const [l, m] = await Promise.all([api.suaraOwner(suara.id), api.media({ scope: 'all' })]);
    setList(l);
    setMedia(m);
  }, [api, suara.id]);
  useEffect(() => {
    reload().catch(setError);
  }, [reload]);
  // The newest check/training job of the host project (survives a page reload).
  useEffect(() => {
    if (!host || current) return;
    void api.engineJobs(host.project_id).then((jobs) => {
      const last = jobs.filter((j: EngineJob) => j.mode === 'suara_profil').sort((a, b) => b.created_at - a.created_at)[0];
      if (!last) return;
      setCurrent({ project_id: last.project_id, job_id: last.job_id });
      // A failed last job has no report: keep showing the newest finished one (older voice copies live there).
      const jadi = jobs.filter((j: EngineJob) => j.mode === 'suara_profil' && j.state === 'siap').sort((a, b) => b.created_at - a.created_at)[0];
      if (jadi && jadi.job_id !== last.job_id) void api.suaraProfilResult(jadi.project_id, jadi.job_id).then((r) => setReport((x) => x ?? r), () => undefined);
    }, setError);
  }, [api, host?.project_id, current]);
  useEffect(() => {
    if (!current || !job || job.job_id !== current.job_id || (job.state !== 'siap' && job.state !== 'ditolak') || report?.job_id === job.job_id) return;
    void api.suaraProfilResult(current.project_id, current.job_id).then(setReport, () => undefined);
    if (job.state === 'siap') void reload().catch(() => undefined); // example takes joined Media
  }, [api, current, job?.state, job?.job_id, report?.job_id, reload]);
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [recording]);

  const byId = new Map(media.map((m) => [m.media_id, m]));
  const versionOf = (m: Media | undefined) => m?.versions.find((v) => v.version_id === m.current_version_id);
  const rows = (list?.contoh ?? []).map((c) => {
    const m = byId.get(c.media_id);
    const v = versionOf(m);
    return { ref: c, name: m?.display_name ?? c.media_id, durasi: (v?.probe?.duration_ms ?? 0) / 1000, cek: report?.contoh.find((x) => x.media_id === c.media_id) ?? null };
  });
  const totalRaw = rows.reduce((a, r) => a + r.durasi, 0);
  const totalClean = report?.durasi_bersih_total ?? null;
  const counted = totalClean ?? totalRaw;
  const inList = new Set(rows.map((r) => r.ref.media_id));
  const candidates = media.filter((m) => {
    const k = mediaKind(versionOf(m)?.probe);
    return k === 'audio' && !inList.has(m.media_id) && !!versionOf(m)?.probe?.audio_codec && versionOf(m)?.lifecycle === 'active';
  });
  const running = job && current && job.job_id === current.job_id && (job.state === 'menunggu' || job.state === 'berjalan');
  const engineMissing = job?.state === 'gagal' && (job.mesin_belum_mendukung === true || /tidak dikenal|invalid choice|belum (ada|tersedia)/i.test(job.alasan ?? '')); // cadangan untuk job lama tanpa penanda

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  // Switching to another person mid-recording: drop it (never file it under the wrong voice).
  const recRef = useRef<MediaRecorder | null>(null);
  useEffect(
    () => () => {
      const rec = recRef.current;
      if (!rec || rec.state === 'inactive') return;
      rec.onstop = () => rec.stream.getTracks().forEach((t) => t.stop());
      rec.stop();
    },
    [],
  );
  const addRefs = async (refs: { media_id: string; version_id: string }[]) => {
    setYakin(false);
    setList(await api.suaraOwnerAdd(refs, suara.id));
    setMedia(await api.media({ scope: 'all' }));
  };
  const upload = (files: FileList | null) =>
    files?.length &&
    run('unggah', async () => {
      const refs = [];
      for (const f of Array.from(files)) {
        const r = await api.importFile(f, { kind: 'shared' });
        refs.push({ media_id: r.media_id, version_id: r.version.version_id });
      }
      await addRefs(refs);
    });
  const startRecording = () =>
    run('rekam', async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
      const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
      const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
        void run('unggah', async () => {
          const file = new File([await toWav(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }))], `Rekaman suara ${suara.nama} ${stamp}.wav`, { type: 'audio/wav' });
          const r = await api.importFile(file, { kind: 'shared' });
          await addRefs([{ media_id: r.media_id, version_id: r.version.version_id }]);
        });
      };
      rec.start(1000);
      recRef.current = rec;
      setRecording({ rec, started: Date.now() });
    });
  const stopRecording = () => {
    recording?.rec.stop();
    setRecording(null);
  };
  const train = (latih: boolean, pulihkan?: string) =>
    run(pulihkan ? 'pulihkan' : latih ? 'latih' : 'periksa', async () => {
      let pid = host?.project_id;
      if (!pid) {
        pid = (await api.createProject(suara.proyek, 'editor')).project_id;
        onProjectsChanged?.();
      }
      const j = await api.suaraProfil(pid, pulihkan ? [] : (list?.contoh ?? []), latih, pulihkan ? [] : (list?.dihapus ?? []), suara.id, pulihkan);
      setBalik(null);
      setYakin(false);
      setCurrent({ project_id: pid, job_id: j.job_id });
      setList(await api.suaraOwner(suara.id));
    });

  const pct = Math.min(100, Math.round((counted / TARGET[0]) * 100));
  return (
    <>
      {error ? <ErrorNotice error={error} /> : null}
      {reviewer && <div className="notice info">Peran Reviewer hanya melihat. Contoh suara dan latihan oleh Editor / Owner.</div>}
      <section className="card" aria-label="Contoh suara">
        <h3 style={{ marginTop: 0 }}>Suara {suara.nama}</h3>
        <p className="muted small" style={{ marginTop: 0 }}>
          Unggah file suara (rekaman HP: m4a/mp3/wav) atau rekam langsung — audio saja, bukan video. Pakai suara {suara.nama} saja, bersih (bicara biasa, tanpa musik, tanpa suara orang lain), total 10–15 menit. Lalu tekan Latih suara. Suara yang sudah jadi tetap bisa dipakai selama Anda menambah atau memeriksa rekaman, dan salinannya disimpan sebelum diubah. Di tab Ketik jadi suara dan Ubah rekaman saya namanya &quot;{suara.pilihan}&quot;.
        </p>
        <div aria-label="Terkumpul" style={{ margin: '8px 0 12px' }}>
          <div className="small">
            Terkumpul <b>{menit(counted)}</b> dari 10–15 mnt{totalClean !== null ? ' (bersih, hasil periksa mesin)' : ' (durasi file; bagian bersih dihitung saat diperiksa)'}
          </div>
          <div style={{ height: 8, borderRadius: 4, background: '#262d3a', overflow: 'hidden', marginTop: 4 }}>
            <div style={{ width: `${pct}%`, height: '100%', background: counted >= TARGET[0] ? '#5bafa2' : counted >= MINIMAL ? '#f6d67c' : '#8870b1' }} />
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input ref={fileRef} type="file" accept=".wav,.mp3,.m4a,.aac,.ogg,.opus,.weba,.flac,audio/*" multiple hidden aria-label="File contoh suara" onChange={(e) => void upload(e.target.files)} />
          <button type="button" className="btn primary" disabled={reviewer || !!busy} onClick={() => fileRef.current?.click()}>
            ＋ Tambahkan contoh suara
          </button>
          {recording ? (
            <button type="button" className="btn" onClick={stopRecording} aria-label="Berhenti merekam">
              ⏹ Berhenti ({Math.floor((now - recording.started) / 1000)} dtk)
            </button>
          ) : (
            <button type="button" className="btn" disabled={reviewer || !!busy || typeof MediaRecorder === 'undefined'} onClick={() => void startRecording()} title="Rekam langsung lewat mikrofon laptop/HP">
              🎙 Rekam
            </button>
          )}
          <select aria-label="Pilih dari Media" value={pick} disabled={reviewer || !!busy || !candidates.length} onChange={(e) => setPick(e.target.value)}>
            <option value="">{candidates.length ? 'Pilih audio dari Media…' : 'Belum ada audio di Media'}</option>
            {candidates.map((m) => (
              <option key={m.media_id} value={m.media_id}>
                {m.display_name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn"
            disabled={reviewer || !!busy || !pick}
            onClick={() => {
              const m = byId.get(pick);
              if (m) void run('pilih', () => addRefs([{ media_id: m.media_id, version_id: m.current_version_id }]).then(() => setPick('')));
            }}
          >
            Tambahkan
          </button>
          {busy === 'unggah' && <span className="muted small">Mengunggah…</span>}
        </div>
        {rows.length === 0 ? (
          <div className="empty">Belum ada contoh suara.</div>
        ) : (
          <table className="list small" aria-label="Daftar contoh suara" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>CONTOH</th>
                <th>DURASI</th>
                <th>MUTU</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.ref.media_id}>
                  <td>
                    <Dengar api={api} versionId={r.ref.version_id} label={`Dengar ${r.name}`} /> {r.name}
                  </td>
                  <td>{r.durasi ? `${Math.round(r.durasi)} dtk` : '–'}</td>
                  <td>
                    {!r.cek ? (
                      <span className="muted">belum diperiksa</span>
                    ) : r.cek.dipakai ? (
                      <span className="badge ok">dipakai{r.cek.snr_db !== null ? ` · SNR ${r.cek.snr_db} dB` : ''}</span>
                    ) : (
                      <span className="badge bad" title={r.cek.alasan}>
                        tidak dipakai{r.cek.musik ? ' · ada musik' : ''}{r.cek.clipping ? ' · pecah' : ''}{r.cek.alasan ? ` · ${r.cek.alasan}` : ''}
                      </span>
                    )}
                  </td>
                  <td>
                    <button type="button" className="linkBtn small" disabled={reviewer || !!busy} aria-label={`Hapus contoh ${r.name}`} onClick={() => void run('hapus', async () => setList(await api.suaraOwnerRemove(r.ref.media_id, suara.id)))}>
                      Hapus
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
          <button type="button" className="btn" disabled={reviewer || !!busy || !!running || (!rows.length && !list?.dihapus.length)} onClick={() => void train(false)} title="Mesin memeriksa mutu tiap contoh (bersih, tanpa musik); belum melatih">
            Periksa mutu
          </button>
          <button type="button" className="btn primary" disabled={reviewer || !!busy || !!running || counted < MINIMAL || !rows.length || !yakin} onClick={() => void train(true)} title={counted < MINIMAL ? 'Butuh minimal 5 menit suara bersih' : 'Melatih makan waktu ±1–2 jam di PC kantor'}>
            Latih suara
          </button>
          <label className="row small" style={{ gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={yakin} disabled={reviewer || !rows.length} onChange={(e) => setYakin(e.target.checked)} /> Semua rekaman di daftar ini suara {suara.nama}
          </label>
          {counted < MINIMAL && <span className="muted small">Latih butuh minimal 5 mnt suara bersih.</span>}
        </div>
      </section>

      {job && current && job.job_id === current.job_id && (
        <section className="card" aria-label="Status latihan suara" data-state={job.state}>
          {engineMissing ? (
            <div className="notice warn">Mesin latihan suara belum tersedia di server (sedang dipasang). Contoh suara tetap tersimpan; coba lagi nanti.</div>
          ) : (
            <div className="small">
              <b>{ENGINE_STATE[job.state]}</b>
              {job.state === 'berjalan' && ` · ${job.tahap}${job.persen ? ` ${job.persen}%` : ''}`}
              {job.state === 'gagal' || job.state === 'ditolak' ? ` · ${job.alasan ?? ''}` : ''}
              {job.state === 'berjalan' && job.tahap === 'latih' && <span className="muted"> · melatih bisa ±1–2 jam; halaman boleh ditutup.</span>}
            </div>
          )}
          {report && (
            <div className="small" style={{ marginTop: 8 }}>
              {report.status === 'siap' && <div className="notice ok">Suara {suara.nama} siap{report.dilatih_pada ? ` (dilatih ${tanggal(report.dilatih_pada)})` : ''}. Pilih &quot;{suara.pilihan}&quot; di tab Ketik jadi suara atau Ubah rekaman saya.</div>}
              {report.status === 'kurang_contoh' && <div className="notice info">Contoh tersimpan, belum dilatih: suara bersih {menit(report.durasi_bersih_total)} dari minimal {menit(report.minimal_dtk)}.</div>}
              {report.status === 'perlu_latih_ulang' && <div className="notice warn">Ada rekaman yang ditambah atau dihapus sejak latihan terakhir. Suara {suara.nama} yang lama tetap bisa dipakai. Tekan Latih suara kalau mau memperbaruinya.</div>}
              {(report.status === 'siap' || report.status === 'perlu_latih_ulang' || report.status === 'lain') && report.alasan && <div className="notice info">{report.alasan}</div>}
              {report.status === 'ditolak' && <div className="notice warn">Ditolak mesin: {report.alasan}</div>}
              {!!report.cadangan?.length && (
                <div aria-label="Salinan suara lama" style={{ marginTop: 8 }}>
                  <b>Salinan suara lama</b> <span className="muted">(kalau hasil latihan baru jelek, kembalikan yang lama)</span>
                  {report.cadangan.map((c) => (
                    <div key={c.id} className="row" style={{ gap: 8, alignItems: 'center', marginTop: 4 }}>
                      <span>Dilatih {tanggal(c.dilatih_pada)}</span>
                      <button type="button" className="btn" disabled={reviewer || !!busy || !!running} onClick={() => (balik === c.id ? void train(false, c.id) : setBalik(c.id))}>
                        {balik === c.id ? `Tekan sekali lagi untuk mengganti suara ${suara.nama}` : 'Kembalikan suara ini'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {report.contoh_hasil.some((h) => h.ref) && (
                <div aria-label="Contoh hasil suara" style={{ marginTop: 6 }}>
                  {report.contoh_hasil.map((h, i) =>
                    h.ref ? (
                      <div key={i} className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <Dengar api={api} versionId={h.ref.version_id} label={`Dengar hasil ${i + 1}`} /> <span>&ldquo;{h.teks}&rdquo;</span>
                      </div>
                    ) : null,
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
