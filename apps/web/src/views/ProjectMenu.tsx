import { useEffect, useRef, useState } from 'react';
import type { Api, Project } from '../api';
import { ErrorNotice } from '../ui';

/** File name for an exported project: readable, safe on Windows/macOS/phones. */
export const exportFileName = (name: string) => `${name.normalize('NFKD').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'proyek'}.motion.json`;

/**
 * Project menu (X05, PRD §6 project manager): rename, duplicate, archive/activate, export.
 * Export holds the timeline and which media it uses — never the video files (they stay on the PC).
 */
export function ProjectMenu({
  api,
  project,
  busy,
  run,
  onDuplicated,
  onDeleted,
  brandName = null,
}: {
  api: Api;
  project: Project;
  busy: boolean;
  run: (fn: (p: Project) => Promise<Project>) => Promise<void>;
  onDuplicated: (projectId: string) => Promise<void> | void;
  /** The project went to Trash: leave it and refresh the project list. */
  onDeleted?: () => void;
  /** U1: "AYS · Aysilla Factory" of the brand this project uses (null = none yet). */
  brandName?: string | null;
}) {
  const [name, setName] = useState(project.name);
  const [error, setError] = useState<unknown>(null);
  const [working, setWorking] = useState(false);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => setName(project.name), [project.project_id, project.name]);
  const archived = project.status === 'archived';
  const close = () => ref.current?.removeAttribute('open');
  // U1: brands to choose from (loaded when the menu opens).
  const [brands, setBrands] = useState<{ brand_id: string; kode: string; name: string }[] | null>(null);
  const [defaultId, setDefaultId] = useState<string | null>(null);
  const loadBrands = () => {
    api.brands().then(
      (r) => {
        setBrands(r.brands.map((b) => ({ brand_id: b.brand_id, kode: b.kode, name: b.name })));
        setDefaultId(r.default_id);
      },
      () => setBrands([]),
    );
  };

  const side = async (fn: () => Promise<void>) => {
    setWorking(true);
    setError(null);
    try {
      await fn();
      close();
    } catch (e) {
      setError(e);
    } finally {
      setWorking(false);
    }
  };

  return (
    <details className="projMenu" ref={ref} onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && loadBrands()}>
      <summary className="btn" aria-label="Kelola proyek" title="Ganti nama, duplikat, arsip, ekspor">
        ⋯ Proyek
      </summary>
      <div className="projMenuBody" role="group" aria-label="Kelola proyek">
        <form
          className="row"
          style={{ gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || name.trim() === project.name) return;
            void run((p) => api.updateProject(p.project_id, p.revision, { name: name.trim() })).then(close);
          }}
        >
          <input aria-label="Nama proyek" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn small" type="submit" disabled={busy || !name.trim() || name.trim() === project.name}>
            Simpan nama
          </button>
        </form>
        <label className="small">
          Brand proyek
          <select
            aria-label="Brand proyek"
            disabled={busy || !brands}
            value={project.brand_id ?? ''}
            onChange={(e) => void run((p) => api.updateProject(p.project_id, p.revision, { brand_id: e.target.value || null }))}
          >
            <option value="">{`Bawaan workspace${brands && defaultId ? ` (${brands.find((b) => b.brand_id === defaultId)?.kode ?? ''})` : ''}`}</option>
            {(brands ?? []).map((b) => (
              <option key={b.brand_id} value={b.brand_id}>
                {b.kode} · {b.name}
              </option>
            ))}
          </select>
          {brandName && <span className="muted"> Dipakai: {brandName}</span>}
        </label>
        <label className="small">
          Loudness akhir (render)
          <select
            aria-label="Loudness akhir"
            disabled={busy}
            value={project.timeline.loudness_lufs === undefined ? '' : String(project.timeline.loudness_lufs)}
            onChange={(e) => void run((p) => api.editProject(p.project_id, p.revision, [{ op: 'set_loudness', lufs: e.target.value === '' ? null : Number(e.target.value) }]))}
          >
            <option value="">Asli (tidak diubah)</option>
            <option value="-14">−14 LUFS (TikTok / Reels / Shopee)</option>
            <option value="-16">−16 LUFS (lebih pelan)</option>
            <option value="-23">−23 LUFS (siaran)</option>
          </select>
        </label>
        <button className="btn small" disabled={busy || working} onClick={() => void side(async () => onDuplicated((await api.duplicateProject(project.project_id)).project_id))}>
          ⧉ Duplikat
        </button>
        <button className="btn small" disabled={busy || working} onClick={() => void run((p) => api.updateProject(p.project_id, p.revision, { status: archived ? 'active' : 'archived' })).then(close)}>
          {archived ? '↺ Aktifkan lagi' : '🗄 Arsipkan'}
        </button>
        <button
          className="btn small"
          disabled={working}
          onClick={() =>
            void side(async () => {
              const data = await api.exportProject(project.project_id);
              const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
              const a = document.createElement('a');
              a.href = url;
              a.download = exportFileName(project.name);
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            })
          }
        >
          ⇩ Ekspor .json
        </button>
        {onDeleted && (
          <button
            className="btn small danger"
            disabled={busy || working}
            onClick={() =>
              window.confirm(`Hapus proyek "${project.name}" dari daftar? Proyek pindah ke Trash dan bisa dipulihkan dari sana. Setelah 7 hari di Trash, proyek dan filenya dihapus permanen otomatis.`) &&
              void side(async () => {
                await api.deleteProject(project.project_id, project.revision);
                onDeleted();
              })
            }
          >
            🗑 Hapus proyek
          </button>
        )}
        <div className="muted small">Ekspor hanya berisi linimasa, tanpa file video (media tetap di PC). Proyek arsip hanya-baca, medianya tetap dilindungi.</div>
        {error ? <ErrorNotice error={error} /> : null}
      </div>
    </details>
  );
}
