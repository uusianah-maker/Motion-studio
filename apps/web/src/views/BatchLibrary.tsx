import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Api, BatchLine, BatchRow, BrandKit, EngineBatchInfo, LibraryShot, PisahResult, ShotLibrary, ShotTag } from '../api';
import { readyJobShown, shotWord } from '../lib';
import { ErrorNotice, useSessionState } from '../ui';
import { useBatchJob } from './BatchBagian';
import { MAKS_VIDEO_UNGGAH, alasanNamaBatch, bersihkanNama, catatanKarakterDibuang, namaBatchBawaan, peringatanBatchAda } from './batchTeks';

/**
 * Batch Remix library (audit yuki, 14 Nov): Pisah Audio from the dashboard, the batch list from
 * the engine, the Shot Library with the team's exclusions, and the shots behind each VO sentence.
 * Thumbnails are made by the engine and come as data URLs (an <img> cannot send the session).
 */
const KUNCI_DIBERITAHU = 'ms:batch.pisah.diberitahu';
export function sudahDiberitahu(id: string): boolean {
  try {
    return (JSON.parse(sessionStorage.getItem(KUNCI_DIBERITAHU) ?? '[]') as string[]).includes(id);
  } catch {
    return false;
  }
}
export function tandaiDiberitahu(id: string): void {
  try {
    const l = JSON.parse(sessionStorage.getItem(KUNCI_DIBERITAHU) ?? '[]') as string[];
    sessionStorage.setItem(KUNCI_DIBERITAHU, JSON.stringify([...l.slice(-19), id]));
  } catch {
    /* mode pribadi / penuh: cukup untuk kunjungan ini */
  }
}
const sec = (n: number) => `${n.toFixed(1).replace('.', ',')}`;

// ------------------------------------------------------------------ claim tags (Des 2026)

/**
 * Claims a shot can SHOW, with the words the team uses. Same ids, same order as the engine's
 * `klaim.py` KLAIM_IDS and core `engineLibrary.ts` KLAIM_IDS (a test keeps the three equal).
 */
export const KLAIM: readonly { id: string; label: string }[] = [
  { id: 'anti_kusut', label: 'anti kusut' },
  { id: 'adem', label: 'adem' },
  { id: 'melar', label: 'melar' },
  { id: 'jatuh_flowy', label: 'jatuh/flowy' },
  { id: 'tebal_tidak_nerawang', label: 'tebal tidak nerawang' },
  { id: 'high_waist', label: 'high waist' },
  { id: 'saku', label: 'saku' },
  { id: 'warna', label: 'warna' },
  { id: 'ukuran', label: 'ukuran' },
  { id: 'styling', label: 'styling' },
  { id: 'cta', label: 'ajakan beli' },
  { id: 'harga', label: 'harga' },
];
const KLAIM_LABEL = new Map(KLAIM.map((k) => [k.id, k.label]));
export const klaimLabel = (id: string) => KLAIM_LABEL.get(id) ?? id.replace(/_/g, ' ');

/** Tag filter: all, tagged by the team, not tagged yet, or shots tagged with one claim (`k:<id>`). */
export type TagFilter = '' | 'bertag' | 'tanpa' | `k:${string}`;
export function matchesTagFilter(tag: ShotTag | undefined, f: TagFilter): boolean {
  if (!f) return true;
  if (f === 'bertag') return !!tag;
  if (f === 'tanpa') return !tag;
  return !!tag && tag.klaim.includes(f.slice(2));
}

/** Perubahan pengecualian orang ini: yang baru dicentang (tambah) dan yang dilepas dari simpanan (hapus). */
export function ubahKecuali(tersimpan: readonly string[], draf: ReadonlySet<string>): { tambah: string[]; hapus: string[] } {
  const lama = new Set(tersimpan);
  return {
    tambah: [...draf].filter((x) => !lama.has(x)),
    hapus: tersimpan.filter((x) => !draf.has(x)),
  };
}

/** Tag coverage of a library: shots the owner has looked at, and those with at least one claim. */
export function tagCoverage(ids: string[], tags: Record<string, ShotTag>): { total: number; ditandai: number; berklaim: number } {
  let ditandai = 0;
  let berklaim = 0;
  for (const id of ids) {
    const t = tags[id];
    if (!t) continue;
    ditandai++;
    if (t.klaim.length) berklaim++;
  }
  return { total: ids.length, ditandai, berklaim };
}

/** The badge of one VO sentence in the batch table: does a shot under it show what it says? */
export function lineMatch(l: Pick<BatchLine, 'klaim' | 'cocok'>): { text: string; kind: 'ok' | 'warn' } | null {
  const klaim = (l.klaim ?? []).filter((k) => k !== 'cta' && k !== 'harga');
  if (!klaim.length || (l.cocok !== true && l.cocok !== false)) return null;
  const what = klaim.map(klaimLabel).join(', ');
  return l.cocok ? { text: `cocok: ${what}`, kind: 'ok' } : { text: `belum ada potongan yang memperlihatkan: ${what}`, kind: 'warn' };
}

// ------------------------------------------------------------------ thumbnails

const thumbCache = new Map<string, string | null>(); // `${batch}|${id}` → data URL (null = none)
const MAX_CACHED = 1500;
/** After Pisah Audio re-ran a batch its thumbnails may be new. */
export function forgetThumbs(batch: string): void {
  for (const k of [...thumbCache.keys()]) if (k.startsWith(`${batch}|`)) thumbCache.delete(k);
}

export function useShotThumbs(api: Api, batch: string | null, ids: string[]): Record<string, string> {
  const key = ids.join(',');
  const [, bump] = useState(0);
  useEffect(() => {
    if (!batch || !key) return;
    const missing = key.split(',').filter((id) => !thumbCache.has(`${batch}|${id}`));
    if (!missing.length) return;
    let stop = false;
    void (async () => {
      for (let i = 0; i < missing.length && !stop; i += 20) {
        const part = missing.slice(i, i + 20);
        let got: Record<string, string>;
        try {
          got = await api.engineThumbs(batch, part);
        } catch {
          continue; // a failed request is not "no thumbnail": asked again next time
        }
        // Data URLs are ~30 KB each: keep the most recent ones only.
        if (thumbCache.size > MAX_CACHED) for (const k of [...thumbCache.keys()].slice(0, thumbCache.size - MAX_CACHED + part.length)) thumbCache.delete(k);
        for (const id of part) thumbCache.set(`${batch}|${id}`, got[id] ?? null);
        if (!stop) bump((n) => n + 1);
      }
    })();
    return () => {
      stop = true;
    };
  }, [api, batch, key]);
  const out: Record<string, string> = {};
  if (batch)
    for (const id of ids) {
      const t = thumbCache.get(`${batch}|${id}`);
      if (t) out[id] = t;
    }
  return out;
}

function ShotThumb({ src, id, small }: { src: string | undefined; id: string; small?: boolean }) {
  return src ? <img className={`shotThumb${small ? ' small' : ''}`} src={src} alt={`Potongan ${id}`} loading="lazy" /> : <div className={`shotThumb none${small ? ' small' : ''}`} aria-label={`Potongan ${id} tanpa gambar kecil`} />;
}

/** Labels worth a badge: true booleans and short text (framing). */
function labelBadges(s: LibraryShot): string[] {
  return Object.entries(s.label)
    .filter(([, v]) => v === true || (typeof v === 'string' && v.length <= 20))
    .map(([k, v]) => (v === true ? shotWord(k) : `${shotWord(k)}: ${shotWord(String(v))}`));
}

// ------------------------------------------------------------------ batch list

export function useEngineBatches(api: Api, enabled: boolean) {
  const [state, setState] = useState<{
    tersedia: boolean;
    batches: EngineBatchInfo[];
    alasan: string | null;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const reload = useCallback(async () => {
    if (!enabled) return null;
    try {
      const l = await api.engineBatches();
      setState(l);
      setError(null);
      return l;
    } catch (e) {
      setError(e);
      return null;
    }
  }, [api, enabled]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { list: state, error, reload };
}

export const batchLabel = (b: EngineBatchInfo) => `${b.batch} · ${b.footage} video · ${b.vo} narasi${b.shot_library ? ` · ${b.jumlah_shot} potongan` : ' · potongan belum dibaca'}`;

// ------------------------------------------------------------------ unggah video bahan

/**
 * Unggah video bahan ke proyek "Video bahan <batch>", lalu mesin memisahkan gambar, suara orang, dan musik, dan membaca potongannya.
 * Sejak 17 Des layar Batch memakai ini lewat satu tombol "Buat varian": unggah, pisah, lalu susun otomatis.
 * Hook ini hanya menyimpan keadaan; tampilannya dipasang di tempatnya masing-masing (pilih video, pengaturan, kemajuan).
 */
export function usePisah({ api, brand, installed, batches, onDone, active = true }: { api: Api; brand: BrandKit | null; installed: boolean; batches?: EngineBatchInfo[]; onDone: (batch: string) => void; active?: boolean }) {
  const [batch, setBatch] = useState(() => namaBatchBawaan(brand?.kode));
  /** Nama bawaan mengikuti kode merek sampai pemakai mengetik sendiri. */
  const [diketik, setDiketik] = useState(false);
  const [dibuang, setDibuang] = useState<string[]>([]);
  useEffect(() => {
    if (!diketik) setBatch(namaBatchBawaan(brand?.kode));
  }, [brand?.kode, diketik]);
  const [files, setFiles] = useState<File[]>([]);
  const [lebih, setLebih] = useState(0);
  const [inputKey, setInputKey] = useState(0);
  const [videoSaja, setVideoSaja] = useState(false);
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Tersimpan di tab ini: dimuat ulang saat memisah berjalan tidak menghilangkan kemajuannya.
  const [current, setCurrent] = useSessionState<{
    project_id: string;
    job_id: string;
  } | null>('batch.pisah', null);
  const [result, setResult] = useState<PisahResult | null>(null);
  const { job, log, error: jobError } = useBatchJob(api, current?.project_id ?? null, current?.job_id ?? null, active);
  // Callback dari induk dibaca sekali per job selesai (bukan alasan membaca hasil lagi).
  const done = useRef(onDone);
  done.current = onDone;
  // Hanya "siap" milik job ini sendiri (status job sebelumnya masih tersisa satu kali tampil).
  const finished = readyJobShown(job, current);
  useEffect(() => {
    if (!finished || !current) return;
    void api.enginePisahResult(current.project_id, current.job_id).then((r) => {
      setError(null);
      setResult(r);
      if (r.batch) {
        // Induk hanya diberi tahu sekali per unggahan; muat ulang tidak mengubah pilihan batch pemakai.
        if (!sudahDiberitahu(current.job_id)) {
          forgetThumbs(r.batch);
          tandaiDiberitahu(current.job_id);
          done.current(r.batch);
        }
      }
    }, setError);
  }, [api, finished, current]);

  const unstarted = useRef<string | null>(null);
  /** Nama batch yang akan dipakai: bawaan (kode merek + tanggal hari ini) kecuali pemakai mengetik sendiri. */
  const nama = diketik ? batch : namaBatchBawaan(brand?.kode);
  const alasanNama = alasanNamaBatch(nama);
  const sudahAda = peringatanBatchAda(nama, batches);
  const live = job?.state === 'menunggu' || job?.state === 'berjalan';
  const alasan = !installed
    ? 'Mesin belum terpasang di server ini. Hubungi tim teknis.'
    : !brand
      ? 'Pilih merek dulu.'
      : !brand.kode
        ? 'Merek ini belum punya kode. Isi dulu di pengaturan merek.'
        : !files.length
          ? 'Pilih video bahan dulu (klik “Pilih video”).'
          : alasanNama
            ? alasanNama
            : live
              ? 'Pemisahan sebelumnya masih berjalan.'
              : busy
                ? 'Sedang mengunggah…'
                : null;
  /** Unggah lalu mulai memisah. Mengembalikan nama batch kalau pemisahan sudah dimulai, null kalau tidak jadi. */
  const mulai = async (): Promise<string | null> => {
    if (!brand || !files.length || alasan) return null;
    // Halaman yang dibiarkan terbuka melewati tengah malam: nama bawaan memakai tanggal hari ini, kecuali pemakai mengetik sendiri.
    if (nama !== batch) setBatch(nama);
    setDibuang([]);
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      // Proyek yang dibuat untuk percobaan yang gagal dipakai lagi oleh percobaan berikutnya.
      const p = unstarted.current ? { project_id: unstarted.current } : await api.createProject(`Video bahan ${nama}`.slice(0, 120), 'batch');
      unstarted.current = p.project_id;
      const full = await api.project(p.project_id);
      if (full.brand_id !== brand.brand_id)
        await api.updateProject(p.project_id, full.revision, {
          brand_id: brand.brand_id,
        });
      const sources: {
        kunci: string;
        ref: { media_id: string; version_id: string };
      }[] = [];
      const used = new Set<string>();
      for (const [i, f] of files.entries()) {
        setUpload(`Mengunggah ${i + 1} dari ${files.length}: ${f.name}`);
        const r = await api.importFile(f, { kind: 'project', project_id: p.project_id }, (x) => setUpload(`Mengunggah ${i + 1} dari ${files.length}: ${f.name} · ${Math.round(x * 100)}%`));
        // Nama menjadi nama file di mesin (IN1.mp4 → IN1): aman dan unik.
        const stem =
          (
            f.name
              .replace(/\.[^.]+$/, '')
              .replace(/[^A-Za-z0-9_-]/g, '_')
              .slice(0, 36) || 'video'
          ).replace(/^_+/, '') || 'video';
        let nm = stem;
        for (let n = 2; used.has(nm.toLowerCase()); n++) nm = `${stem}-${n}`;
        used.add(nm.toLowerCase());
        sources.push({
          kunci: `$sumber:${nm}`,
          ref: { media_id: r.media_id, version_id: r.version.version_id },
        });
      }
      setUpload(null);
      const j = await api.enginePisah(p.project_id, {
        mode: 'pisah',
        sources,
        pisah: { batch: nama, ...(videoSaja ? { video_saja: true } : {}) },
      });
      unstarted.current = null;
      // Daftar file dikosongkan: tidak terunggah dua kali kalau tombol ditekan lagi.
      setFiles([]);
      setLebih(0);
      setInputKey((k) => k + 1);
      setCurrent({ project_id: p.project_id, job_id: j.job_id });
      return nama;
    } catch (e) {
      setError(e);
      setUpload(null);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return {
    nama,
    diketik,
    ketikNama: (mentah: string) => {
      const h = bersihkanNama(mentah);
      setDiketik(true);
      setBatch(h.nama);
      // Catatan karakter yang dibuang tetap tampil di ketikan berikutnya; hilang saat isian dikosongkan atau unggah dimulai.
      setDibuang((d) => (h.nama ? [...new Set([...d, ...h.dibuang])] : []));
    },
    dibuang,
    files,
    lebih,
    inputKey,
    pilihFile: (daftar: File[]) => {
      setFiles(daftar.slice(0, MAKS_VIDEO_UNGGAH));
      setLebih(Math.max(0, daftar.length - MAKS_VIDEO_UNGGAH));
    },
    videoSaja,
    setVideoSaja,
    busy,
    upload,
    error,
    setError,
    current,
    setCurrent,
    job,
    log,
    jobError,
    result,
    tutup: () => {
      setResult(null);
      setCurrent(null);
    },
    live,
    alasan,
    sudahAda,
    mulai,
  };
}
export type PisahState = ReturnType<typeof usePisah>;

/** Pilih video baru yang akan diunggah (langkah 2 di layar Batch). */
export function PilihVideoBaru({ p }: { p: PisahState }) {
  return (
    <div className="pilihVideo">
      <label className="dropZone kecil pilihVideoIsi">
        <span className="dropIkon" aria-hidden="true">
          ⬆
        </span>
        <span className="pilihVideoTeks">
          <b>{p.files.length ? 'Ganti video' : 'Pilih video'}</b>
          <span className="muted small">{p.files.length ? `${p.files.length} video dipilih, siap diunggah.` : 'Klik di sini atau seret video ke sini. Format .mp4 atau .mov, boleh banyak sekaligus.'}</span>
        </span>
        <input key={p.inputKey} aria-label="Video bahan" type="file" multiple accept="video/mp4,video/quicktime,.mp4,.mov" onChange={(e) => p.pilihFile([...(e.target.files ?? [])])} />
      </label>
      {p.sudahAda && (
        <div className="notice warn small" role="status" aria-label="Batch sudah ada">
          {p.sudahAda}
        </div>
      )}
      {p.lebih > 0 && (
        <div className="notice warn small" role="status" aria-label="Terlalu banyak video">
          Yang dipakai hanya {MAKS_VIDEO_UNGGAH} video pertama. {p.lebih} video sisanya tidak ikut diunggah; unggah sisanya di batch terpisah.
        </div>
      )}
    </div>
  );
}

/** Isian unggah yang jarang diubah (dilipat di "Pengaturan lain"): nama batch baru dan "Hanya gambar". */
export function PengaturanUnggah({ p }: { p: PisahState }) {
  return (
    <>
      <label>
        Nama batch untuk video baru
        <input aria-label="Nama batch baru" value={p.nama} maxLength={80} onChange={(e) => p.ketikNama(e.target.value)} />
        <span className="muted small">Terisi otomatis: kode merek + tanggal hari ini. Hanya dipakai kalau kamu mengunggah video baru.</span>
      </label>
      <label className="inline inspFull">
        <input type="checkbox" aria-label="Hanya gambar" checked={p.videoSaja} onChange={(e) => p.setVideoSaja(e.target.checked)} /> Hanya gambar (suara orang dan musik tidak dipisah, lebih cepat)
      </label>
      {catatanKarakterDibuang(p.dibuang) && (
        <div className="notice warn small inspFull" role="status" aria-label="Karakter dihapus">
          {catatanKarakterDibuang(p.dibuang)}
        </div>
      )}
    </>
  );
}

/** Hasil pemisahan: video yang dilewati dan tabel isi tiap video. */
export function HasilPisah({ p }: { p: PisahState }) {
  const result = p.result;
  if (!result) return null;
  const lewat = [...result.ditolak, ...(result.video_gagal ?? [])];
  return (
    <div aria-label="Hasil pisah">
      <div className="notice small" role="status">
        Batch <b>{result.batch}</b> siap: {result.files.length} video dipisah dan potongan gambarnya sudah dibaca. Bisa dicek di menu Potongan.{' '}
        <button className="btn small" onClick={() => p.tutup()}>
          Tutup
        </button>
      </div>
      {lewat.length > 0 && (
        <div className="notice warn small" aria-label="Video dilewati">
          {lewat.length} video dilewati mesin (video lain tetap selesai):
          <ul>
            {lewat.map((f) => (
              <li key={f.file}>
                <b>{f.file}</b>: {f.alasan}
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="lipatan">
        <summary className="small muted">Isi tiap video ({result.files.length})</summary>
        <div className="tableScroll">
          <table className="list">
            <thead>
              <tr>
                <th>Video</th>
                <th title="Gambar tanpa suara">Gambar</th>
                <th title="Suara orang bicara">Suara orang</th>
                <th title="Musik latar">Musik</th>
              </tr>
            </thead>
            <tbody>
              {result.files.map((f) => (
                <tr key={f.file}>
                  <td>{f.file}</td>
                  <td>{f.video ? '✓' : '–'}</td>
                  <td>{f.vokal ? '✓' : '–'}</td>
                  <td>{f.musik ? '✓' : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

// ------------------------------------------------------------------ per-sentence breakdown

/** VO sentence → the shots under it, with the engine's thumbnails (batch table detail row). */
export function LineBreakdown({ api, batch, row, library }: { api: Api; batch: string | null; row: BatchRow; library: ShotLibrary | null }) {
  const lines = row.kalimat ?? [];
  const ids = useMemo(() => [...new Set(lines.flatMap((l) => l.shot))], [lines]);
  const thumbs = useShotThumbs(api, batch, ids);
  const byId = useMemo(() => new Map((library?.shots ?? []).map((s) => [s.id, s])), [library]);
  if (!lines.length) return <div className="muted small">Belum ada rincian kalimat dari mesin untuk varian ini.</div>;
  return (
    <div className="lineBreakdown" aria-label={`Rincian ${row.id}`}>
      {row.kalimat_sumber === 'ops' && <div className="muted small">Dari teks rencana. Mesin belum mencatat potongan gambar per kalimat untuk batch ini.</div>}
      <ol>
        {lines.map((l, i) => (
          <li key={i}>
            <span className="muted small">
              {sec(l.dari)}–{sec(l.sampai)} dtk
            </span>{' '}
            <span className="lineText">{l.teks}</span>
            {(() => {
              const m = lineMatch(l);
              return m ? (
                <>
                  {' '}
                  <span className={`badge ${m.kind}`} title={m.kind === 'warn' ? 'Tandai potongan yang memperlihatkan klaim ini di menu Potongan, atau ganti gambarnya di Edit' : 'Potongan di bawah kalimat ini memperlihatkan klaimnya'}>
                    {m.text}
                  </span>
                </>
              ) : null;
            })()}
            {l.shot.length > 0 && (
              <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
                {l.shot.map((id) => {
                  const s = byId.get(id);
                  return (
                    <figure key={id} className="shotMini" title={s ? labelBadges(s).join(', ') : id}>
                      <ShotThumb src={thumbs[id]} id={id} small />
                      <figcaption className="small">{id}</figcaption>
                    </figure>
                  );
                })}
              </div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ claim chips per shot

/**
 * The owner's claim tags of one shot: click a chip to remove it, pick a claim to add it, "bukan
 * demo" = shows nothing, "otomatis" = drop the owner's tag (the engine guesses from speech again).
 */
function ShotTagChips({ id, tag, canTag, busy, picked, onPick, onSet }: { id: string; tag: ShotTag | undefined; canTag: boolean; busy: boolean; picked: boolean; onPick: () => void; onSet: (klaim: string[] | null) => void }) {
  const klaim = tag?.klaim ?? [];
  const free = KLAIM.filter((k) => !klaim.includes(k.id));
  return (
    <div className="row wrap" style={{ gap: 4, alignItems: 'center' }} aria-label={`Tanda klaim ${id}`}>
      {canTag && (
        <label className="inline small" title="Pilih untuk diberi tanda sekaligus">
          <input type="checkbox" aria-label={`Pilih ${id}`} checked={picked} onChange={onPick} /> pilih
        </label>
      )}
      {klaim.map((k) =>
        canTag ? (
          <button key={k} className="chip on" disabled={busy} title="Klik untuk menghapus klaim ini" aria-label={`Hapus klaim ${klaimLabel(k)} dari ${id}`} onClick={() => onSet(klaim.filter((x) => x !== k))}>
            {klaimLabel(k)} ✕
          </button>
        ) : (
          <span key={k} className="badge ok">
            {klaimLabel(k)}
          </span>
        ),
      )}
      {tag && !klaim.length && <span className="badge">tidak memperlihatkan klaim</span>}
      {canTag && (
        <>
          <select aria-label={`Tambah klaim ${id}`} value="" disabled={busy || !free.length} onChange={(e) => e.target.value && onSet([...klaim, e.target.value])}>
            <option value="">＋ klaim…</option>
            {free.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
          {!tag && (
            <button className="btn small" disabled={busy} title="Gambar ini tidak memperlihatkan klaim apa pun (tebakan mesin dari ucapan diabaikan)" onClick={() => onSet([])}>
              ∅ Tidak memperlihatkan klaim
            </button>
          )}
          {tag && (
            <button className="btn small" disabled={busy} title="Hapus tanda dari tim: mesin menebak lagi dari ucapan" onClick={() => onSet(null)}>
              ↺ Otomatis
            </button>
          )}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Shot Library page

const PAGE = 60;

export function ShotLibraryView({ api, active = true }: { api: Api; active?: boolean }) {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const { list, error: listError, reload: reloadList } = useEngineBatches(api, installed === true);
  // Tetap hidup saat pindah menu: batch baru (dari Pisah Audio di menu Batch) muncul saat dibuka lagi.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) void reloadList();
    wasActive.current = active;
  }, [active, reloadList]);
  const [batch, setBatch] = useState('');
  const [lib, setLib] = useState<ShotLibrary | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [footage, setFootage] = useState('');
  const [label, setLabel] = useState('');
  const [show, setShow] = useState<'semua' | 'dipakai' | 'dikecualikan'>('semua');
  const [tags, setTags] = useState<Record<string, ShotTag>>({});
  const [tagFilter, setTagFilter] = useState<TagFilter>('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkKlaim, setBulkKlaim] = useState(KLAIM[0]!.id);
  const [tagBusy, setTagBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [note, setNote] = useState<string | null>(null);
  const batchRef = useRef('');
  const readOnly = false; // semua peran boleh mengecualikan potongan (tanpa tingkatan)
  // Tanda klaim mengarahkan setiap Batch Remix dari batch ini; semua peran boleh (keputusan owner 16 Des, tanpa tingkatan).
  const canTag = true;

  useEffect(() => {
    void api.engineInfo().then((r) => setInstalled(r.installed), setError);
  }, [api]);
  const withLib = useMemo(() => (list?.batches ?? []).filter((b) => b.shot_library), [list]);
  useEffect(() => {
    setBatch((b) => b || withLib[0]?.batch || '');
  }, [withLib]);
  useEffect(() => {
    setLib(null);
    setTags({});
    setPicked(new Set());
    setFootage('');
    setLabel('');
    setPage(0);
    setNote(null);
    batchRef.current = batch;
    if (!batch) return;
    let stale = false; // a slower answer for the previous batch must never show (or be saved) here
    void api.engineShots(batch).then(
      (r) => {
        if (stale) return;
        setLib(r.library);
        setTags(r.tag ?? {});
        setSaved(r.kecualikan);
        setDraft(new Set(r.kecualikan));
      },
      (e) => !stale && setError(e),
    );
    return () => {
      stale = true;
    };
  }, [api, batch]);

  const labelKeys = useMemo(
    () =>
      [
        ...new Set(
          (lib?.shots ?? []).flatMap((s) =>
            Object.entries(s.label)
              .filter(([, v]) => typeof v === 'boolean')
              .map(([k]) => k),
          ),
        ),
      ].sort(),
    [lib],
  );
  const shown = useMemo(
    () => (lib?.shots ?? []).filter((s) => (!footage || s.footage === footage) && (!label || s.label[label] === true) && (show === 'semua' || (show === 'dikecualikan') === draft.has(s.id)) && matchesTagFilter(tags[s.id], tagFilter)),
    [lib, footage, label, show, draft, tags, tagFilter],
  );
  const coverage = useMemo(
    () =>
      tagCoverage(
        (lib?.shots ?? []).map((s) => s.id),
        tags,
      ),
    [lib, tags],
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  // Audit 14 Nov: fewer shots after a filter / exclusion never leaves an empty "Halaman 3/2".
  useEffect(() => {
    if (page > pages - 1) setPage(pages - 1);
  }, [page, pages]);
  const pageShots = shown.slice(page * PAGE, page * PAGE + PAGE);
  const thumbs = useShotThumbs(
    api,
    batch || null,
    useMemo(() => pageShots.filter((s) => s.thumb).map((s) => s.id), [pageShots]),
  );
  const changed = useMemo(() => {
    const a = new Set(saved);
    return [...draft].filter((x) => !a.has(x)).length + saved.filter((x) => !draft.has(x)).length;
  }, [saved, draft]);
  const toggle = (id: string) =>
    setDraft((d) => {
      const n = new Set(d);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  /** Save claim tags at once (not part of the exclusion draft): the server returns the full map. */
  const saveTags = async (change: Parameters<Api['engineSetShotTags']>[1], done?: string) => {
    if (!lib || lib.batch !== batch || !canTag) return;
    const forBatch = lib.batch;
    setTagBusy(true);
    setError(null);
    try {
      const r = await api.engineSetShotTags(forBatch, change);
      if (forBatch !== batchRef.current) return;
      setTags(r);
      if (done) setNote(done);
    } catch (e) {
      setError(e);
    } finally {
      setTagBusy(false);
    }
  };
  const setShotKlaim = (id: string, klaim: string[] | null) => void saveTags({ set: { [id]: klaim } });
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const bulk = (mode: 'tambah' | 'hapus') => {
    const ids = [...picked];
    if (!ids.length) return;
    void saveTags({ shots: ids, [mode]: [bulkKlaim] }, `${ids.length} potongan: klaim “${klaimLabel(bulkKlaim)}” ${mode === 'tambah' ? 'ditandai' : 'tandanya dilepas'}. Berlaku untuk batch yang disusun berikutnya.`);
  };
  const save = async () => {
    if (!lib || lib.batch !== batch) return;
    setBusy(true);
    setError(null);
    try {
      // Hanya perubahan orang ini yang dikirim, jadi dua orang yang menyunting bersamaan tidak saling menimpa.
      const { tambah, hapus } = ubahKecuali(saved, draft);
      const r = await api.engineUbahKecuali(lib.batch, { tambah, hapus });
      if (lib.batch !== batchRef.current) return;
      setSaved(r);
      setDraft(new Set(r));
      setNote(`${r.length} potongan dikecualikan. Berlaku untuk batch yang disusun berikutnya.`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <header className="top">
        <h1>Potongan</h1>
        <div className="spacer" />
        <span className="muted small hideNarrow">Potongan video bahan per batch dengan keterangan dari mesin. Kecualikan potongan yang tidak boleh dipakai Batch Remix</span>
      </header>
      <div className="body enginePage">
        <ErrorNotice error={error ?? listError} />
        {installed === false && <div className="notice warn">Mesin belum terpasang di server ini. Hubungi tim teknis.</div>}
        {list && !list.tersedia && <div className="notice warn small">Daftar batch belum bisa dibaca dari mesin: {list.alasan}</div>}
        {installed === null || (installed && !list && !listError) ? (
          <div className="muted" role="status">
            Memuat daftar batch…
          </div>
        ) : null}
        {batch && !lib && !error && withLib.length > 0 && (
          <div className="muted" role="status">
            Memuat potongan {batch}…
          </div>
        )}
        {list?.tersedia && !withLib.length && <div className="notice small">Belum ada batch yang potongannya sudah dibaca. Unggah dan pisahkan video bahan dulu di halaman Batch.</div>}
        {withLib.length > 0 && (
          <section className="card" aria-label="Pilih batch">
            <div className="inspGrid">
              <label>
                Batch
                <select aria-label="Batch untuk potongan" value={batch} onChange={(e) => setBatch(e.target.value)}>
                  {withLib.map((b) => (
                    <option key={b.batch} value={b.batch}>
                      {batchLabel(b)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Video bahan
                <select aria-label="Saring video bahan" value={footage} onChange={(e) => (setFootage(e.target.value), setPage(0))}>
                  <option value="">Semua video bahan</option>
                  {(lib?.footage ?? []).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.id}
                      {f.durasi !== null ? ` (${sec(f.durasi)} dtk)` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Keterangan
                <select aria-label="Saring keterangan" value={label} onChange={(e) => (setLabel(e.target.value), setPage(0))}>
                  <option value="">Semua keterangan</option>
                  {labelKeys.map((k) => (
                    <option key={k} value={k}>
                      {shotWord(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Tampilkan
                <select aria-label="Saring status" value={show} onChange={(e) => (setShow(e.target.value as typeof show), setPage(0))}>
                  <option value="semua">Semua potongan</option>
                  <option value="dipakai">Dipakai</option>
                  <option value="dikecualikan">Dikecualikan</option>
                </select>
              </label>
              <label>
                Tanda klaim
                <select aria-label="Saring tanda klaim" value={tagFilter} onChange={(e) => (setTagFilter(e.target.value as TagFilter), setPage(0))}>
                  <option value="">Semua</option>
                  <option value="bertag">Sudah ditandai</option>
                  <option value="tanpa">Belum ditandai</option>
                  {KLAIM.map((k) => (
                    <option key={k.id} value={`k:${k.id}`}>
                      Memperlihatkan: {k.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
        )}
        {lib && (
          <section className="card" aria-label="Daftar potongan">
            <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
              <b>
                {shown.length} dari {lib.shots.length} potongan
              </b>
              <span className="muted small">· {draft.size} dikecualikan</span>
              <span className="muted small" aria-label="Cakupan tanda klaim" title="Potongan yang sudah ditandai tim (klaim apa yang diperlihatkan gambarnya). Potongan lain memakai tebakan mesin dari ucapan.">
                · tanda klaim: {coverage.ditandai} dari {coverage.total} potongan ditandai ({coverage.berklaim} memperlihatkan klaim)
              </span>
              <div className="spacer" />
              {!readOnly && (
                <button className="btn primary" disabled={busy || !changed} onClick={() => void save()}>
                  Simpan pengecualian ({changed})
                </button>
              )}
            </div>
            {note && (
              <div className="notice small" role="status">
                {note}
              </div>
            )}
            {canTag && (
              <div className="row wrap" style={{ gap: 6, alignItems: 'center' }} aria-label="Tandai klaim banyak potongan">
                <span className="small">
                  <b>{picked.size}</b> potongan dipilih
                </span>
                <button className="btn small" onClick={() => setPicked((p) => new Set([...p, ...pageShots.map((s) => s.id)]))}>
                  Pilih semua di halaman ini
                </button>
                <button className="btn small" disabled={!picked.size} onClick={() => setPicked(new Set())}>
                  Batal pilih
                </button>
                <select aria-label="Klaim untuk potongan dipilih" value={bulkKlaim} onChange={(e) => setBulkKlaim(e.target.value)}>
                  {KLAIM.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
                <button className="btn small primary" disabled={!picked.size || tagBusy} onClick={() => bulk('tambah')}>
                  ＋ Beri tanda
                </button>
                <button className="btn small" disabled={!picked.size || tagBusy} onClick={() => bulk('hapus')}>
                  − Lepas tanda
                </button>
              </div>
            )}
            <div className="shotGrid">
              {pageShots.map((s) => {
                const out = draft.has(s.id);
                return (
                  <div key={s.id} className={`shotCard${out ? ' excluded' : ''}`} data-shot={s.id} aria-label={`Potongan ${s.id}`}>
                    <ShotThumb src={thumbs[s.id]} id={s.id} />
                    <div className="small">
                      <b>{s.id}</b> · {sec(s.dari)}–{sec(s.sampai)} dtk
                      {s.koreksi ? ' · dikoreksi tim' : ''}
                    </div>
                    <div className="row wrap" style={{ gap: 4 }}>
                      {labelBadges(s).map((b) => (
                        <span key={b} className="badge">
                          {b}
                        </span>
                      ))}
                      {s.tag.map((t) => (
                        <span key={t} className="badge">
                          #{t}
                        </span>
                      ))}
                    </div>
                    <ShotTagChips id={s.id} tag={tags[s.id]} canTag={canTag} busy={tagBusy} picked={picked.has(s.id)} onPick={() => togglePick(s.id)} onSet={(k) => setShotKlaim(s.id, k)} />
                    {/* Raw OCR text ("PTIlcIous VOGUI") means nothing to an editor: only that there is text. */}
                    {(s.ucapan || s.teks.length > 0) && <div className="muted small shotText">{s.ucapan ? `“${s.ucapan}”` : 'ada teks di gambar'}</div>}
                    {!readOnly && (
                      <button className={`btn small${out ? ' sel' : ''}`} aria-pressed={out} onClick={() => toggle(s.id)}>
                        {out ? '↺ Pakai lagi' : '✕ Kecualikan'}
                      </button>
                    )}
                    {readOnly && out && <span className="badge bad">dikecualikan</span>}
                  </div>
                );
              })}
            </div>
            {pages > 1 && (
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                <button className="btn small" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  ‹ Sebelumnya
                </button>
                <span className="small">
                  Halaman {page + 1}/{pages}
                </span>
                <button className="btn small" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>
                  Berikutnya ›
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
