import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Api, Project, ProjectSummary, Role, VariantTag } from './api';
import { AiView } from './views/AiView';
import { BatchView } from './views/BatchView';
import { ShotLibraryView } from './views/BatchLibrary';
import { BrandView } from './views/BrandView';
import { KatalogView } from './views/KatalogView';
import { EditorView } from './views/EditorView';
import { GenerateView } from './views/GenerateView';
import { HasilView } from './views/HasilView';
import { BeatSpotView } from './views/BeatSpotView';
import { type BuatFitur, BuatTabs, BuatVideoView } from './views/BuatVideoView';
import { SuaraView } from './views/SuaraView';
import { MotionTransferView } from './views/MotionTransferView';
import { MediaView } from './views/MediaView';
import { StorageView } from './views/StorageView';
import { TeamView } from './views/TeamView';
import { TrashView } from './views/TrashView';
import { ErrorNotice, ProjectList, useMediaQuery } from './ui';
import { Logo } from './Logo';
import { TERTUNDA_MIN_MS, throttleTrailing } from './bukaCepat';

export type View = 'buat' | 'generate' | 'batch' | 'shots' | 'transfer' | 'beatspot' | 'suara' | 'editor' | 'hasil' | 'media' | 'brand' | 'katalog' | 'trash' | 'storage' | 'ai' | 'team';

/** The four ways of "Buat video" (shown inside it, no menu items of their own). */
const BUAT: readonly View[] = ['generate', 'batch', 'beatspot', 'transfer', 'suara'];

// R17 (owner: "Ya, rapikan"): the work flow in order, then materials, then settings.
const NAV: { group: string; items: { id: View; sym: string; label: string }[] }[] = [
  {
    group: 'Alur kerja',
    items: [
      { id: 'buat', sym: '✚', label: '1. Buat video' },
      { id: 'editor', sym: '▤', label: '2. Edit' },
      { id: 'hasil', sym: '⤓', label: '3. Hasil' },
    ],
  },
  {
    group: 'Bahan',
    items: [
      { id: 'media', sym: '◇', label: 'Media' },
      { id: 'shots', sym: '▣', label: 'Potongan' },
      { id: 'brand', sym: '◆', label: 'Brand' },
    ],
  },
  {
    group: 'Pengaturan',
    items: [
      { id: 'ai', sym: '✦', label: 'AI' },
      { id: 'team', sym: '☺', label: 'Tim' },
      { id: 'storage', sym: '▥', label: 'Storage' },
      { id: 'trash', sym: '♲', label: 'Trash' },
    ],
  },
];

/** Address-bar routes (`#/buat/beat-spot`); old names still work and are rewritten. */
const ROUTE: Record<View, string> = {
  buat: 'buat',
  generate: 'buat/video-iklan',
  batch: 'buat/batch-remix',
  beatspot: 'buat/beat-spot',
  suara: 'buat/suara-dari-teks',
  transfer: 'buat/motion-transfer',
  editor: 'edit',
  hasil: 'hasil',
  media: 'media',
  shots: 'shot',
  brand: 'brand',
  katalog: 'brand/katalog',
  ai: 'ai',
  team: 'tim',
  storage: 'storage',
  trash: 'trash',
};
const OLD_ROUTE: Record<string, View> = { 'buat/ganti-outfit': 'beatspot', generate: 'generate', batch: 'batch', beatspot: 'beatspot', 'beat-spot': 'beatspot', transfer: 'transfer', 'motion-transfer': 'transfer', editor: 'editor', setujui: 'hasil', persetujuan: 'hasil', shots: 'shots', team: 'team' };
export function viewFromHash(hash: string): View | null {
  const slug = hash.replace(/^#\/?/, '').replace(/\/+$/, '').toLowerCase();
  if (!slug) return null;
  const hit = (Object.keys(ROUTE) as View[]).find((v) => ROUTE[v] === slug);
  return hit ?? OLD_ROUTE[slug] ?? null;
}

export interface Account {
  email: string;
  name: string;
  onLogout: () => Promise<void>;
}

/** X09: a saved variant's list badge follows its approval (an edit after approval = "changed"). */
const variantTag = (p: Project): VariantTag => ({
  master_id: p.variant!.master_id,
  number: p.variant!.number,
  state: p.variant!.approved_revision === null || p.variant!.approved_revision === undefined ? 'draft' : p.variant!.approved_revision === p.revision ? 'approved' : 'changed',
});

export function App({ api, workspaceId, account = null, role = 'owner' }: { api: Api; workspaceId: string; account?: Account | null; role?: Role }) {
  const [view, setView] = useState<View>(() => viewFromHash(window.location.hash) ?? 'editor');
  // The page is in the address bar (bookmark / reload / old links land on the right page).
  // Audit 4 Des: moving to another page is a step in the browser history, so the Back button (and the
  // swipe back on a phone) returns to the previous page of the app instead of leaving the site. Only
  // the very first address (empty / old name) is rewritten in place.
  const firstRoute = useRef(true);
  useEffect(() => {
    const want = `#/${ROUTE[view]}`;
    const url = `${window.location.pathname}${window.location.search}${want}`;
    if (window.location.hash !== want) {
      if (firstRoute.current) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
    firstRoute.current = false;
  }, [view]);
  useEffect(() => {
    const onHash = () => {
      const v = viewFromHash(window.location.hash);
      if (!v) return;
      setView(v);
      // An old name for the page already shown: still rewrite it to the current address.
      const want = `#/${ROUTE[v]}`;
      if (window.location.hash !== want) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${want}`);
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  // R25: projects with an engine plan that is ready but not applied (label in the list).
  const [tertunda, setTertunda] = useState<ReadonlySet<string>>(new Set());
  const [genFokus, setGenFokus] = useState<{ project_id: string; job_id: string; n: number } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const narrow = useMediaQuery('(max-width: 900px)');
  const [leaving, setLeaving] = useState(false);
  // Halaman kerja panjang (upload, job mesin, tabel batch) tidak dibongkar saat pindah menu: cukup disembunyikan,
  // supaya antrean upload, pilihan file, dan job yang sedang dipantau tidak hilang (bug owner 14 Nov).
  const [visited, setVisited] = useState<ReadonlySet<View>>(() => new Set<View>(['editor']));
  useEffect(() => {
    setVisited((v) => (v.has(view) ? v : new Set([...v, view])));
  }, [view]);
  const keep = (id: View, node: ReactNode) => (visited.has(id) || view === id ? <div style={view === id ? undefined : { display: 'none' }} aria-hidden={view !== id}>{node}</div> : null);

  // Des 2026 (lag buka editor): one click used to read it twice (Edit opens + list reload); now at most
  // once per TERTUNDA_MIN_MS, the last request in a burst still runs.
  const refreshTertunda = useMemo(
    () => throttleTrailing(() => void api.rencanaTertunda().then((r) => setTertunda(new Set(r.map((x) => x.project_id))), () => undefined), TERTUNDA_MIN_MS),
    [api],
  );
  // A job may finish while another page is open: the list label is re-read whenever Edit opens.
  useEffect(() => {
    if (view === 'editor') refreshTertunda();
  }, [view, refreshTertunda]);
  const loadProjects = useCallback(async () => {
    try {
      const list = await api.projects();
      list.sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
      setProjects(list);
      setSelected((cur) => cur ?? list.find((p) => !p.error)?.project_id ?? null);
      setError(null);
      refreshTertunda();
    } catch (e) {
      setError(e);
    }
  }, [api, refreshTertunda]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const createProject = async (name: string) => {
    const p = await api.createProject(name);
    await loadProjects();
    setSelected(p.project_id);
    setView('editor');
  };

  /**
   * X05: a duplicated/imported project appears in the list and opens in the editor.
   * Des 2026 (lag Batch → "Buka di Edit"): the editor opens AT ONCE (it loads the project by id); the
   * project list refreshes in the background instead of holding the click.
   */
  const openNew = async (id: string) => {
    setSelected(id);
    setView('editor');
    void loadProjects();
  };
  const importProject = async (file: File) => {
    if (file.size > 900 * 1024) throw new Error('File proyek terlalu besar (maks ±900 KB).');
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch {
      throw new Error('File ini bukan JSON proyek Motion Studio.');
    }
    const r = await api.importProject(data);
    await openNew(r.project.project_id);
  };

  /** Keluhan tim 24 Nov: delete several projects to Trash; one failure does not stop the rest. */
  const deleteProjects = async (list: ProjectSummary[]) => {
    const gone = new Set<string>();
    const gagal: string[] = [];
    for (const p of list) {
      try {
        await api.deleteProject(p.project_id, p.revision ?? 0);
        gone.add(p.project_id);
      } catch (e) {
        gagal.push(`${p.name ?? p.project_id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setSelected((cur) => (cur && gone.has(cur) ? null : cur));
    await loadProjects();
    if (gagal.length) throw new Error(`${gone.size} proyek dihapus, ${gagal.length} gagal — ${gagal.slice(0, 3).join('; ')}`);
  };

  const sideList = (
    <ProjectList projects={projects} selected={selected} onSelect={(id) => { setSelected(id); setView('editor'); }} onCreate={createProject} onImport={importProject} tertunda={tertunda} {...(role !== 'reviewer' ? { onDelete: deleteProjects } : {})} />
  );

  return (
    <div className={`app${view === 'editor' ? '' : ' noSide'}`}>
      <nav className="rail" aria-label="Navigasi utama">
        <div className="brand" aria-hidden="true">
          <Logo size={38} />
        </div>
        {NAV.map((g) => {
          const items = g.items.filter((n) => (n.id !== 'ai' || role === 'owner') && (n.id !== 'team' || (role === 'owner' && account !== null)));
          return (
            <div key={g.group} className="navGroup" role="group" aria-label={g.group}>
              <div className="navGroupLabel" aria-hidden="true">
                {g.group}
              </div>
              {items.map((n) => {
                const on = view === n.id || (n.id === 'buat' && BUAT.includes(view)) || (n.id === 'brand' && view === 'katalog');
                return (
                  <button key={n.id} className={`nav${on ? ' sel' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => setView(n.id)}>
                    <span className="sym" aria-hidden="true">{n.sym}</span>
                    {n.label}
                  </button>
                );
              })}
            </div>
          );
        })}
        <div className="grow" />
        {account && (
          <button
            className="nav account"
            title={`Masuk sebagai ${account.email}. Klik untuk keluar.`}
            aria-label={`Keluar (${account.email})`}
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              void account.onLogout();
            }}
          >
            <span className="avatar" aria-hidden="true">
              {(account.name || account.email).slice(0, 1).toUpperCase()}
            </span>
            Keluar
          </button>
        )}
        <span className="mono muted" title={`Workspace ${workspaceId}`}>●</span>
      </nav>
      {view === 'editor' && !narrow && <aside className="side" aria-label="Proyek">{sideList}</aside>}
      <div className="page">
        {error ? <div className="body"><ErrorNotice error={error} /></div> : null}
        {view === 'editor' && <EditorView api={api} role={role} projectId={selected} mobileProjects={narrow ? sideList : null} onSaved={(p) => setProjects((list) => list?.map((x) => (x.project_id === p.project_id ? { ...x, name: p.name, status: p.status, revision: p.revision, updated_at: p.updated_at, ...(p.variant ? { variant: variantTag(p) } : {}) } : x)) ?? list)} onProjectCreated={openNew} onProjectsChanged={() => void loadProjects()} onProjectDeleted={() => { setSelected(null); void loadProjects(); }} onLihatRencana={(pid, job) => { setGenFokus({ project_id: pid, job_id: job, n: Date.now() }); setView('generate'); }} />}
        {view === 'buat' && <BuatVideoView onOpen={(f: BuatFitur) => setView(f)} />}
        {BUAT.includes(view) && <BuatTabs current={view as BuatFitur} onOpen={(f) => setView(f)} onHub={() => setView('buat')} />}
        {keep('generate', <GenerateView api={api} role={role} projects={projects ?? []} onOpenProject={(id) => void openNew(id)} onProjectsChanged={() => void loadProjects()} fokus={genFokus} />)}
        {keep('batch', <BatchView api={api} role={role} projects={projects ?? []} onOpenProject={(id) => void openNew(id)} onProjectsChanged={() => void loadProjects()} onBukaPotongan={() => setView('shots')} active={view === 'batch'} />)}
        {keep('beatspot', <BeatSpotView api={api} role={role} projects={projects ?? []} active={view === 'beatspot'} onOpenProject={(id) => void openNew(id)} onProjectsChanged={() => void loadProjects()} onBukaKatalog={() => setView('katalog')} onBukaBrand={() => setView('brand')} />)}
        {keep('suara', <SuaraView api={api} role={role} projects={projects ?? []} onOpenProject={(id) => void openNew(id)} onProjectsChanged={() => void loadProjects()} />)}
        {keep('transfer', <MotionTransferView api={api} role={role} projects={projects ?? []} active={view === 'transfer'} onProjectsChanged={() => void loadProjects()} onOpenProject={(id) => void openNew(id)} />)}
        {keep('shots', <ShotLibraryView api={api} active={view === 'shots'} />)}
        {keep('hasil', <HasilView api={api} active={view === 'hasil'} onOpenProject={(id) => void openNew(id)} />)}
        {keep('media', <MediaView api={api} role={role} projects={projects ?? []} selectedProject={selected} />)}
        {(view === 'brand' || view === 'katalog') && (
          <nav className="buatTabs" aria-label="Isi menu Brand">
            <button className={`btn small${view === 'brand' ? ' sel' : ''}`} aria-current={view === 'brand' ? 'page' : undefined} onClick={() => setView('brand')}>
              <span aria-hidden="true">◆</span> Brand Kit
            </button>
            <button className={`btn small${view === 'katalog' ? ' sel' : ''}`} aria-current={view === 'katalog' ? 'page' : undefined} onClick={() => setView('katalog')}>
              <span aria-hidden="true">📚</span> Katalog Produk
            </button>
          </nav>
        )}
        {view === 'brand' && <BrandView api={api} readOnly={role !== 'owner'} />}
        {view === 'katalog' && <KatalogView api={api} role={role} onKembali={() => setView('beatspot')} />}
        {view === 'trash' && <TrashView api={api} role={role} onProjectsChanged={() => void loadProjects()} />}
        {view === 'storage' && <StorageView api={api} role={role} />}
        {view === 'ai' && <AiView api={api} />}
        {view === 'team' && role === 'owner' && account && <TeamView api={api} />}
      </div>
    </div>
  );
}
