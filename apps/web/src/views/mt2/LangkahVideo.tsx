import { useState } from 'react';
import type { BrandKit, EngineJob, TransferScene, TransferView } from '../../api';
import { EngineProgress } from '../GenerateView';
import type { Mt2ProyekRingkas, Mt2ProyekView } from '../../mt2Api';
import { Galat, Kaki, TombolBerkas, salinTeks } from './pieces';
import type { Mt2Ctx, Mt2Dasar } from './konteks';
import { detik } from './helpers';

const today = () => new Date().toISOString().slice(0, 10);
const pad2 = (n: number) => String(n).padStart(2, '0');

function KartuAdegan({ s, index, total, img, jobId, readOnly, busy, onCopy, onDelete, onMerge }: { s: TransferScene; index: number; total: number; img: string | undefined; jobId: string; readOnly: boolean; busy: boolean; onCopy: (what: string, text: string) => void; onDelete: () => void; onMerge: () => void }) {
  const label = s.nos.length > 1 ? `Adegan ${index + 1} (gabungan ${s.nos.join('+')})` : `Adegan ${index + 1}`;
  return (
    <div className="mt2Scene shotCard transferCard" aria-label={label} data-adegan={s.id}>
      {img ? <img className="transferImg" src={img} alt={`Gambar ${label}`} /> : <div className="transferImg" aria-label={`Memuat gambar ${label}`} />}
      <div className="small">
        <b>{label}</b> · {detik(s.dari)}–{detik(s.sampai)} · <b>{detik(s.durasi)}</b>
        {s.sumber === 'tim' && <span className="badge">digabung tim</span>}
      </div>
      <details className="small">
        <summary>Lihat perintah AI</summary>
        <p className="transferPrompt">
          <b>Gambar:</b> {s.prompt_gambar}
        </p>
        <p className="transferPrompt">
          <b>Gerak:</b> {s.prompt_gerak}
        </p>
      </details>
      <div className="row wrap" style={{ gap: 4 }}>
        <button className="btn small" onClick={() => onCopy(`Perintah gambar ${label}`, s.prompt_gambar)}>
          ⧉ Salin perintah gambar
        </button>
        <button className="btn small" onClick={() => onCopy(`Perintah gerak ${label}`, s.prompt_gerak)}>
          ⧉ Salin perintah gerak
        </button>
        {img && (
          <a className="btn small" href={img} download={`${jobId}-adegan-${pad2(index + 1)}.jpg`} aria-label={`Unduh gambar ${label}`}>
            ⤓ Unduh gambar
          </a>
        )}
      </div>
      {!readOnly && (
        <div className="row wrap" style={{ gap: 4 }}>
          <button className="btn small" disabled={busy || total <= 1} onClick={onDelete} aria-label={`Hapus ${label}`}>
            ✕ Hapus
          </button>
          <button className="btn small" disabled={busy || index >= total - 1} onClick={onMerge} aria-label={`Gabung ${label} dengan berikutnya`}>
            ⊕ Gabung dengan berikutnya
          </button>
        </div>
      )}
    </div>
  );
}

export interface DataVideo {
  installed: boolean | null;
  brands: BrandKit[];
  setBrandId: (id: string) => void;
  daftar: Mt2ProyekRingkas[];
  projectId: string | null;
  pilihProyek: (id: string | null) => void;
  /** A project was just made (shell stores it and reloads the list). */
  proyekBaru: (p: Mt2ProyekView) => void;
  job: EngineJob | null;
  log: string | null;
  jobError: unknown;
  view: TransferView | null;
  setView: (v: TransferView) => void;
  frames: Record<number, string>;
  onProjectsChanged?: (() => void) | undefined;
}

/** Step 1: pick / create the project, bring the reference video, read it (old engine transfer) and take its music. */
export function LangkahVideo({ dasar, ctx, data }: { dasar: Mt2Dasar; ctx: Mt2Ctx | null; data: DataVideo }) {
  const { api, mt2, readOnly, brand, brandId, busy, jalankan, catat } = dasar;
  const [nama, setNama] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [link, setLink] = useState('');
  const [upload, setUpload] = useState<number | null>(null);
  const { job, view } = data;
  const baru = data.projectId === null;
  const jobJalan = job?.state === 'menunggu' || job?.state === 'berjalan';

  const mulai = async () => {
    if (!brand) return;
    if (!brand.kode) throw new Error('Brand ini belum punya kode (Brand Kit → A). Isi dulu, baru jalankan mesin.');
    if (!file && !link.trim()) throw new Error('Pilih video dari komputer atau tempel link Google Drive dulu.');
    let pid = data.projectId;
    let rev = ctx?.proyek.inti.revision ?? 0;
    if (!pid) {
      const p = await mt2.proyekBaru(nama.trim() || `Motion Transfer ${today()}`, brand.brand_id);
      pid = p.inti.project_id;
      rev = p.inti.revision;
      data.proyekBaru(p);
      data.onProjectsChanged?.();
    } else {
      rev = (await mt2.proyek(pid)).inti.revision;
    }
    setUpload(0);
    const up = file ? await api.importFile(file, { kind: 'project', project_id: pid }, setUpload) : await api.importDriveLink(link.trim(), { kind: 'project', project_id: pid });
    setUpload(null);
    const j = await api.engineTransfer(pid, { mode: 'transfer', sources: [{ kunci: '$sumber', ref: { media_id: up.media_id, version_id: up.version.version_id } }] });
    const p2 = await mt2.proyekAtur(pid, { expected_revision: rev, transfer_job_id: j.job_id, utuh: true });
    data.proyekBaru(p2);
    setFile(null);
    setLink('');
  };
  const klikMulai = async () => {
    const p = ctx?.proyek;
    if (p && (p.adegan.length || p.potongan.length) && !window.confirm('Ganti video contoh? Gambar dan video yang sudah dibuat di proyek ini akan diganti yang baru. Video jadi tetap ada di Media.')) return;
    try {
      await jalankan(mulai);
    } finally {
      setUpload(null);
    }
  };

  const edit = async (aksi: 'hapus' | 'gabung' | 'pulihkan', sceneId?: string) => {
    if (!view || !data.projectId || !job) return;
    const v = await jalankan(async () => {
      try {
        return await api.transferEdit(data.projectId as string, job.job_id, aksi, view.versi, sceneId);
      } catch (e) {
        // Someone else changed the list: show theirs, then report.
        await api.transfer(data.projectId as string, job.job_id).then(data.setView, () => undefined);
        throw e;
      }
    });
    if (v) {
      data.setView(v);
      void ctx?.muat();
    }
  };
  const salin = (apa: string, teks: string) => void salinTeks(teks).then(() => catat(`${apa} disalin ✓ — tempel di alat AI pilihan tim bersama foto produk.`), (e) => void jalankan(() => Promise.reject(e)));
  const total = view ? view.adegan.reduce((n, a) => n + a.durasi, 0) : 0;
  const musik = ctx?.proyek.musik;
  const bolehMulai = !readOnly && !!brand && (!!file || !!link.trim()) && !busy && !jobJalan && data.installed !== false;

  return (
    <>
      <h2>1. Video contoh</h2>
      <p className="lead">
        Upload video yang gerakannya mau ditiru. Videonya dipakai utuh dan <b>musiknya diambil</b> otomatis.
      </p>
      {data.installed === false && (
        <div className="notice warn">
          Mesin belum dipasang di server ini. Set <code>MOTION_ENGINE_ROOT</code> ke folder repo mesin lalu jalankan ulang server.
        </div>
      )}
      <div className="card mt2Gap">
        <div className="mt2Grid g2">
          <label className="mt2Field">
            Proyek
            <select aria-label="Proyek Motion Transfer" value={data.projectId ?? 'baru'} onChange={(e) => data.pilihProyek(e.target.value === 'baru' ? null : e.target.value)}>
              <option value="baru">＋ Proyek baru</option>
              {data.daftar.map((p) => (
                <option key={p.project_id} value={p.project_id}>
                  {p.nama}
                  {p.hasil_siap ? ` · ${p.hasil_siap} video jadi` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="mt2Field">
            Brand
            <select aria-label="Brand" value={brandId} disabled={!baru} onChange={(e) => data.setBrandId(e.target.value)}>
              {data.brands.map((b) => (
                <option key={b.brand_id} value={b.brand_id}>
                  {b.name}
                  {b.kode ? ` (${b.kode})` : ''}
                </option>
              ))}
            </select>
          </label>
          {baru && (
            <label className="mt2Field mt2Full">
              Nama proyek (boleh dikosongkan)
              <input aria-label="Nama proyek baru" value={nama} maxLength={120} placeholder={`otomatis: Motion Transfer ${today()}`} onChange={(e) => setNama(e.target.value)} />
            </label>
          )}
        </div>
      </div>

      {!readOnly && (
        <details className="mt2Gap" open={!job}>
          <summary className="mt2Sum">{job ? 'Ganti video contoh' : 'Upload video contoh'}</summary>
          <div className="mt2Grid g2 mt2Gap">
            <div className="card">
              <div className="mt2Drop">
                <b>⬆ Pilih video dari komputer</b>
                <span className="mt2Meta">{file ? file.name : 'belum ada file dipilih'}</span>
                <TombolBerkas teks="Pilih file video" accept="video/*" kecil={false} onPilih={(f) => setFile(f)} disabled={busy || jobJalan} />
              </div>
              <div className="mt2Or">atau tempel link</div>
              <input aria-label="Link Google Drive" type="text" value={link} placeholder="Link Google Drive (Siapa saja yang memiliki link)" onChange={(e) => setLink(e.target.value)} />
            </div>
            <div className="card">
              <p className="mt2Note">💡 Paling bagus: satu rekaman tanpa potongan, maksimal 18 detik, orangnya kelihatan jelas dari kepala sampai kaki.</p>
              <button className="btn primary" disabled={!bolehMulai} onClick={() => void klikMulai()}>
                ⬆ Upload &amp; pakai video ini
              </button>
              {upload !== null && <span className="mt2Meta"> Mengunggah {Math.round(upload * 100)}%…</span>}
              {!brand && <span className="mt2Meta"> Buat brand dulu di menu Brand.</span>}
            </div>
          </div>
        </details>
      )}
      {readOnly && <div className="notice info">Peran Reviewer: bisa melihat. Menjalankan dan mengubah dilakukan Editor atau Owner.</div>}

      {job && data.projectId && job.state !== 'siap' && (
        <div className="card mt2Gap" aria-label="Proses mesin">
          <EngineProgress job={job} log={data.log} onCancel={readOnly ? undefined : () => void jalankan(() => api.engineCancel(data.projectId as string, job.job_id))} />
        </div>
      )}
      <Galat error={data.jobError} />

      {view && (
        <div className="card mt2Gap" aria-label="Video contoh terpakai">
          <div className="mt2Qrow">
            <b>Video contoh siap</b>
            <span className="row wrap" style={{ gap: 6 }}>
              <span className="mt2Tag g">
                ✓ {view.utuh ? 'dipakai utuh' : `${view.adegan.length} adegan`} · {detik(view.durasi)}
              </span>
              {musik?.status === 'siap' && <span className="mt2Tag g">🎵 musik diambil · {detik(musik.durasi)}</span>}
              {musik?.status === 'mengambil' && <span className="mt2Tag">🎵 mengambil musik…</span>}
              {musik?.status === 'gagal' && <span className="mt2Tag w">🎵 musik gagal diambil</span>}
            </span>
          </div>
          <p className="mt2Meta">
            Referensi <b>{view.referensi}</b>
            {!view.utuh && <> · total adegan dipakai {detik(total)}</>}
            {view.diubah && <> · diubah tim (mesin membuat {view.jumlah_mesin} adegan)</>}
          </p>
          {musik?.status === 'gagal' && ctx && !readOnly && (
            <div className="notice warn">
              {musik.alasan ?? 'Musik video contoh belum bisa diambil.'}{' '}
              <button className="btn small" disabled={busy} onClick={() => void jalankan(() => ctx.mt2.musikAmbil(ctx.projectId).then((r) => ctx.setProyek(r.proyek)))}>
                ↻ Ambil lagi
              </button>
            </div>
          )}
          {view.diubah && !readOnly && (
            <button className="btn small" disabled={busy} onClick={() => void edit('pulihkan')}>
              ↺ Kembalikan pecahan mesin
            </button>
          )}
          {view.utuh && view.adegan.length > 1 && <p className="mt2Note">Video ini lebih dari 18 detik, jadi dibuat {view.adegan.length} bagian lalu disambung otomatis (tiap bagian 1 gambar dan 1 video).</p>}
          {view.ganti_adegan && (
            <div className="notice warn" role="status">
              Video contoh ini kelihatannya berisi beberapa rekaman yang disambung. Mesin geraknya paling rapi meniru satu rekaman tanpa potongan, jadi hasil di titik pergantian bisa kurang mulus.
            </div>
          )}
          {view.utuh && (
            <div className="row wrap" style={{ gap: 8 }}>
              {view.adegan.map((s) => data.frames[s.gambar_no] && <img key={s.id} src={data.frames[s.gambar_no]} alt="Cuplikan video contoh" style={{ height: 260, borderRadius: 10 }} />)}
            </div>
          )}
          {!view.utuh && <div className="shotGrid transferGrid">
            {view.adegan.map((s, i) => (
              <KartuAdegan key={s.id} s={s} index={i} total={view.adegan.length} img={data.frames[s.gambar_no]} jobId={view.job_id} readOnly={readOnly} busy={busy} onCopy={salin} onDelete={() => void edit('hapus', s.id)} onMerge={() => void edit('gabung', s.id)} />
            ))}
          </div>}
        </div>
      )}
      <Kaki nomor={1} pindah={dasar.pindah} lanjut="Lanjut: Bahan" lanjutNonaktif={!ctx} />
    </>
  );
}
