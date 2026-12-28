import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PilihMesinGambar, type PilihMesin } from './PilihMesinGambar';
import type { Api, BrandKit, ButirBanding, DiffItem, EditPlan, EngineQc, EngineRencana, Katalog, LogoPola, OutfitItem, OutfitView, PolaDaftarItem, PolaView, ProjectSummary, Role } from '../api';
import { ErrorNotice, useBrandRev, useSessionState } from '../ui';
import { DRIVE, LAMBAT_BAWAAN, LAMBAT_PILIHAN, butuhDetik, cukupPanjang, dtk, ketCek, lambatEfektif, sourceIds, tempoTeks } from './beatspotLib';
import { OutfitRun } from './OutfitView';
import { type KartuAdegan, type LookPilihan, PilihProduk, usulkanLook } from './PilihProduk';
import { type AdeganBaris, PolaTabel, PolaTimeline, type Warna, butirTeks } from './PolaTimeline';
import { mediaUrl } from './polaUi';

/**
 * Beat Spot "ganti baju ikut video contoh" (PRD 15 Des 2026, KONTRAK-ENGINE §33, contoh tampilan docs/preview/beatspot-v2.html).
 * Lima langkah: 1 Video contoh (dibaca sistem + dicek AI) · 2 Footage per adegan · 3 Produk dari katalog ·
 * 4 Cek hasil (sebelum / sesudah) · 5 Setujui. Tidak ada yang dirender di halaman ini; yang disetujui jadi draf di Edit.
 * Browser tidak pernah mengirim angka pola: hanya pilihan tim. Angka dibaca server dari hasil mesin / Pola tersimpan.
 */
const today = () => new Date().toISOString().slice(0, 10);
const LANGKAH = ['Video contoh', 'Footage', 'Produk', 'Cek hasil', 'Setujui'] as const;
const LAMA_MAKS = 5;
type Ref = { media_id: string; version_id: string };
type Cur = { project_id: string; job_id: string };
type Slot = { file?: File; link?: string; nama: string; dari?: string; detik?: number };
const LOGO_PILIHAN: { id: LogoPola; label: string; posisi: ('kiri' | 'tengah' | 'kanan')[] }[] = [
  { id: 'kiri_tengah_kanan', label: 'Kiri → Tengah → Kanan', posisi: ['kiri', 'tengah', 'kanan'] },
  { id: 'kiri_kanan', label: 'Kiri ↔ Kanan', posisi: ['kiri', 'kanan'] },
  { id: 'tetap_kanan', label: 'Tetap di kanan', posisi: ['kanan'] },
  { id: 'mati', label: 'Tanpa logo', posisi: [] },
];
// Keputusan owner (PRD 7 no. 3): kartu foto katalog tidak dipakai sebagai penutup di halaman ini. Mode lama 4-4-4 tetap memakainya di mesin.
type PenutupJenis = 'brand' | 'tanpa';
const PENUTUP_PILIHAN: { id: PenutupJenis; label: string }[] = [
  { id: 'brand', label: 'Video penutup brand' },
  { id: 'tanpa', label: 'Tanpa penutup' },
];
export const posisiLogo = (pola: LogoPola, i: number): 'kiri' | 'tengah' | 'kanan' | null => {
  const p = LOGO_PILIHAN.find((x) => x.id === pola)?.posisi ?? [];
  return p.length ? p[i % p.length]! : null;
};

/** Lama video footage dari file di komputer (detik), supaya "terlalu pendek" ketahuan sebelum diunggah. */
function durasiFile(f: File): Promise<number | undefined> {
  return new Promise((ok) => {
    const url = URL.createObjectURL(f);
    const v = document.createElement('video');
    v.preload = 'metadata';
    const selesai = (d?: number) => {
      URL.revokeObjectURL(url);
      ok(d);
    };
    v.onloadedmetadata = () => selesai(Number.isFinite(v.duration) && v.duration > 0 ? v.duration : undefined);
    v.onerror = () => selesai(undefined);
    v.src = url;
  });
}
/** Durasi dan gambar kecil (bingkai pertama) video contoh dari komputer, untuk kartu file di langkah 1. */
function useInfoVideo(f: File | null): { durasi: number | null; gambar: string | null } {
  const [info, setInfo] = useState<{ durasi: number | null; gambar: string | null }>({ durasi: null, gambar: null });
  useEffect(() => {
    setInfo({ durasi: null, gambar: null });
    if (!f) return;
    let batal = false;
    const url = URL.createObjectURL(f);
    const v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    v.playsInline = true;
    const bersih = () => URL.revokeObjectURL(url);
    v.onloadedmetadata = () => {
      if (batal) return;
      const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null;
      setInfo((x) => ({ ...x, durasi: d }));
      v.currentTime = Math.min(0.1, (d ?? 0.1) / 2);
    };
    v.onseeked = () => {
      if (batal) return;
      try {
        const k = 96 / Math.max(v.videoWidth || 96, v.videoHeight || 96);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round((v.videoWidth || 96) * k));
        c.height = Math.max(1, Math.round((v.videoHeight || 96) * k));
        c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
        setInfo((x) => ({ ...x, gambar: c.toDataURL('image/jpeg', 0.7) }));
      } catch {
        /* gambar kecil hanya hiasan */
      }
      bersih();
    };
    v.onerror = bersih;
    v.src = url;
    return () => {
      batal = true;
      bersih();
    };
  }, [f]);
  return info;
}
/** Uang untuk tampilan: "Rp 2.100" / "US$ 0,5" (pemisah ribuan Indonesia), bukan kode mata uang. */
export const uang = (x: number, mataUang: string): string => `${mataUang === 'USD' ? 'US$' : 'Rp'} ${x.toLocaleString('id-ID', { maximumFractionDigits: 2 })}`;
const kunciFile = (f: File) => `f:${f.name}:${f.size}:${f.lastModified}`;

/** Pantau hasil baca video contoh (hasil sistem, periksa AI) sampai selesai. */
function usePolaView(api: Api, cur: Cur | null) {
  const [view, setView] = useState<PolaView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    setView(null);
    setError(null);
    if (!cur) return;
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    let gagal = 0;
    const tick = async () => {
      try {
        const v = await api.polaView(cur.project_id, cur.job_id);
        if (stop) return;
        gagal = 0;
        setError(null);
        setView(v);
        const jalan = v.job.state === 'menunggu' || v.job.state === 'berjalan';
        const aiJalan = v.job.state === 'siap' && (v.ai.status === 'menunggu' || v.ai.status === 'memeriksa');
        if (jalan || aiJalan) t = setTimeout(() => void tick(), 1500);
      } catch (e) {
        if (stop) return;
        setError(e);
        gagal += 1;
        if (gagal < 20) t = setTimeout(() => void tick(), 3000);
      }
    };
    void tick();
    return () => {
      stop = true;
      if (t) clearTimeout(t);
    };
  }, [api, cur, rev]);
  return { view, setView, error, setError, reload: () => setRev((r) => r + 1) };
}

/** Pantau satu job Ganti Outfit (siapkan klip, gambar AI, rakit). */
function useOutfitView(api: Api, cur: Cur | null) {
  const [view, setView] = useState<OutfitView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    setView(null);
    setError(null);
    if (!cur) return;
    let stop = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    let gagal = 0;
    const tick = async () => {
      try {
        const r = await api.outfit(cur.project_id, cur.job_id);
        if (stop) return;
        gagal = 0;
        setError(null);
        setView(r.outfit);
        if (['menyiapkan', 'membuat_gambar', 'merakit'].includes(r.outfit.tahap)) t = setTimeout(() => void tick(), 2000);
      } catch (e) {
        if (stop) return;
        gagal += 1;
        // Beberapa kali gagal di awal itu wajar (job baru masuk antrean); baru tampilkan sesudah lama.
        if (gagal >= 4) setError(e);
        if (gagal < 30) t = setTimeout(() => void tick(), 2500);
      }
    };
    void tick();
    return () => {
      stop = true;
      if (t) clearTimeout(t);
    };
  }, [api, cur, rev]);
  return { view, setView, error, reload: () => setRev((r) => r + 1) };
}

/** Gambar sebelum / sesudah tiap adegan sebagai tautan (dipakai kartu dan pemutar pratinjau). */
function useGambarOutfit(api: Api, cur: Cur | null, items: OutfitItem[], versi: string, aktif: boolean) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const kunci = items.map((i) => `${i.footage}:${i.gambar.status}:${i.gambar.ulang}:${i.perlu_gambar}`).join('|');
  useEffect(() => {
    if (!cur || !aktif) return;
    let stale = false;
    const dibuat: string[] = [];
    void (async () => {
      const baru: Record<string, string> = {};
      for (const it of items) {
        const mau: { k: string; jenis: 'frame' | 'hasil' | 'diam' }[] = [{ k: `${it.footage}/sebelum`, jenis: 'frame' }];
        if (it.perlu_gambar && it.gambar.status === 'siap') mau.push({ k: `${it.footage}/sesudah`, jenis: versi ? 'diam' : 'hasil' });
        for (const m of mau) {
          let b: Blob | null = await api.outfitImage(cur.project_id, cur.job_id, it.footage, m.jenis).catch(() => null);
          // 'diam' hanya ada sesudah rakit; sebelum itu pakai gambar hasil AI.
          if (!b && m.jenis === 'diam') b = await api.outfitImage(cur.project_id, cur.job_id, it.footage, 'hasil').catch(() => null);
          if (b) {
            const u = URL.createObjectURL(b);
            dibuat.push(u);
            baru[m.k] = u;
          }
        }
      }
      if (stale) dibuat.forEach((u) => URL.revokeObjectURL(u));
      else setUrls(baru);
    })();
    return () => {
      stale = true;
      dibuat.forEach((u) => URL.revokeObjectURL(u));
    };
    // `items` changes identity every poll; `kunci` says when a picture really changed.
  }, [api, cur, kunci, versi, aktif]);
  return urls;
}

export function BeatSpotPola({ api, role = 'owner', projects: _projects, active = true, onOpenProject, onProjectsChanged, onBukaKatalog, onBukaBrand }: { api: Api; role?: Role; projects: ProjectSummary[]; active?: boolean; onOpenProject: (id: string) => void; onProjectsChanged?: (() => void) | undefined; onBukaKatalog?: (() => void) | undefined; onBukaBrand?: (() => void) | undefined }) {
  void _projects;
  const readOnly = role === 'reviewer';
  const [info, setInfo] = useState<{ installed: boolean; demo: boolean } | null>(null);
  const [brands, setBrands] = useState<BrandKit[]>([]);
  const [brandsLoaded, setBrandsLoaded] = useState(false);
  const [brandId, setBrandId] = useState('');
  const [step, setStep] = useSessionState<number>('bsp.step', 1);
  const [proyek, setProyek] = useSessionState<string | null>('bsp.proyek', null);
  const [baca, setBaca] = useSessionState<(Cur & { sound: string | null }) | null>('bsp.baca', null);
  const [pilihanSumber, setPilihanSumber] = useSessionState<string>('bsp.tersimpan', '');
  const [outfitCur, setOutfitCur] = useSessionState<Cur | null>('bsp.outfit', null);
  const [lamaCur, setLamaCur] = useSessionState<Cur | null>('bsp.lama', null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Langkah 1
  const [contohFile, setContohFile] = useState<File | null>(null);
  const infoContoh = useInfoVideo(contohFile);
  const [contohLink, setContohLink] = useState('');
  const [cekAi, setCekAi] = useState(true);
  const [daftar, setDaftar] = useState<{ daftar: PolaDaftarItem[]; revision: number } | null>(null);
  const [namaSimpan, setNamaSimpan] = useState<string | null>(null);
  const [pesanSimpan, setPesanSimpan] = useState<string | null>(null);
  const [lamaJumlah, setLamaJumlah] = useState(4);
  const [namaBaru, setNamaBaru] = useState<string | null>(null);
  // Langkah 2
  const [slot, setSlot] = useState<Record<string, Slot>>({});
  const [linkSlot, setLinkSlot] = useState<string | null>(null);
  const [linkText, setLinkText] = useState('');
  const [folderLink, setFolderLink] = useState('');
  const [modelSendiri, setModelSendiri] = useState(false);
  const refCache = useRef(new Map<string, Ref & { nama: string }>());
  const mulaiSig = useRef<string | null>(null);
  const refsLama = useRef<{ sources: { kunci: string; ref: Ref }[]; sound: string } | null>(null);
  // Langkah 3
  const [katalog, setKatalog] = useState<Katalog | null>(null);
  const [pilihLook, setPilihLook] = useState<LookPilihan>({});
  const [kunci, setKunci] = useState<ReadonlySet<string>>(new Set());
  const [logoPola, setLogoPola] = useState<LogoPola>('kiri_tengah_kanan');
  const [penutup, setPenutup] = useState<PenutupJenis>('brand');
  const [lambat, setLambat] = useState<number>(LAMBAT_BAWAAN);
  const lambatSentuh = useRef(false);
  const [teksAtas, setTeksAtas] = useState('');
  const [namaProyek, setNamaProyek] = useState('');
  const [fokusLook, setFokusLook] = useState<string | null>(null);
  // Langkah 5
  const [plan, setPlan] = useState<{ plan: EditPlan; diff: DiffItem[]; rencana: EngineRencana; qc: EngineQc | null } | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  // Hasil pemeriksaan ketepatan potong disimpan: rencana edit hilang sesudah disetujui, tapi ringkasan harus tetap sama.
  /** Jumlah klip lama di Edit yang diganti draf ini (proyek Beat Spot dibuat ulang). */
  const [gantiKlip, setGantiKlip] = useState(0);
  const [qcPotong, setQcPotong] = useState<{ rakit: string; lulus: boolean } | null>(null);

  const brandRev = useBrandRev();
  useEffect(() => {
    if (!active) return;
    void api.engineInfo().then((r) => setInfo({ installed: r.installed, demo: !!r.demo }), setError);
    void api.brands().then((r) => {
      setBrands(r.brands);
      setBrandsLoaded(true);
      setBrandId((cur) => (cur && r.brands.some((b) => b.brand_id === cur) ? cur : r.default_id || r.brands[0]?.brand_id || ''));
    }, setError);
  }, [api, active, brandRev]);
  const brand = brands.find((b) => b.brand_id === brandId) ?? null;
  const mesinSiap = !!info && (info.installed || info.demo);

  const muatDaftar = useCallback(() => {
    if (!brandId) return;
    void api.polaDaftar(brandId).then(setDaftar, setError);
  }, [api, brandId]);
  useEffect(() => {
    if (active) muatDaftar();
  }, [active, muatDaftar]);
  useEffect(() => {
    if (!brandId || !active) return;
    void api.katalog(brandId).then(setKatalog, () => setKatalog(null));
  }, [api, brandId, active, step]);
  // Logo brand (untuk pratinjau posisi logo).
  useEffect(() => {
    setLogoUrl(null);
    const v = brand?.logo?.ref.version_id;
    if (!v) return;
    let stale = false;
    void mediaUrl(api, v).then((u) => !stale && setLogoUrl(u), () => undefined);
    return () => {
      stale = true;
    };
  }, [api, brand?.logo?.ref.version_id]);

  const lama = pilihanSumber === 'lama-444';
  const itemTersimpan = pilihanSumber && !lama ? (daftar?.daftar.find((d) => d.id === pilihanSumber) ?? null) : null;
  const bacaProyek = !pilihanSumber && baca && baca.job_id ? baca.project_id : null;
  const bacaJob = !pilihanSumber && baca && baca.job_id ? baca.job_id : null;
  const bacaCur: Cur | null = useMemo(() => (bacaProyek && bacaJob ? { project_id: bacaProyek, job_id: bacaJob } : null), [bacaProyek, bacaJob]);
  const pv = usePolaView(api, bacaCur);
  const view = pv.view;
  const tim = view?.tim ?? { pilihan: {}, geser: {}, hapus: [], tambah: 0 };

  // ---------------------------------------------------------------- pola yang dipakai
  const bpm = lama ? 120 : itemTersimpan?.pola?.bpm ?? view?.pola_akhir?.bpm ?? view?.baca?.bpm ?? 120;
  const adegan: AdeganBaris[] = useMemo(() => {
    if (lama) {
      return Array.from({ length: lamaJumlah }, (_, i) => ({ id: `a${i + 1}`, no: i + 1, jalan_ketukan: 4, diam_ketukan: 4, ketukan_mulai: i * 8, ketukan_ganti: i * 8 + 4, ketukan_akhir: i * 8 + 8, detik_ganti: 0, gambar: null }));
    }
    if (itemTersimpan) return itemTersimpan.adegan.map((a) => ({ ...a, gambar: null }));
    return (view?.adegan ?? []).map((a) => ({ ...a }));
  }, [lama, lamaJumlah, itemTersimpan, view?.adegan]);
  const sah = lama ? true : itemTersimpan ? adegan.length > 0 : !!view?.sah;
  const butir = view?.gabungan?.butir ?? [];
  /** Butir hasil baca hanya cocok dengan adegan tampilan kalau tidak ada hapus / tambah / pecah. */
  const cocok = !!view?.baca && adegan.length === view.baca.jumlah_adegan && !tim.hapus.length && !tim.tambah;
  const kuning = butir.filter((b) => b.warna === 'kuning');
  const warnaAdegan = (no: number): Warna | null => {
    if (!cocok || !view?.gabungan?.ai_aktif) return 'abu';
    const dekat = butir.filter((b) => b.adegan === no && (b.jenis === 'ganti_baju' || b.jenis === 'potongan_semu'));
    if (dekat.some((b) => b.warna === 'kuning' && !(b.id in tim.pilihan))) return 'kuning';
    if (dekat.some((b) => b.warna === 'kuning')) return 'hijau';
    return dekat.find((b) => b.jenis === 'ganti_baju')?.warna ?? 'abu';
  };
  const spb = 60 / bpm;

  // ---------------------------------------------------------------- bantu
  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  /** Satu proyek Beat Spot untuk satu putaran kerja; dibuat saat pertama dibutuhkan dan dipakai terus. */
  const pastikanProyek = async (): Promise<string> => {
    if (!brand) throw new Error('Pilih brand dulu.');
    if (!brand.kode) throw new Error('Brand ini belum punya kode (Brand Kit → A). Isi dulu.');
    let id = proyek;
    if (!id) {
      id = (await api.createProject(`Beat Spot ${brand.name} ${today()}`, 'beatspot')).project_id;
      setProyek(id);
      onProjectsChanged?.();
    }
    const p = await api.project(id);
    if (p.brand_id !== brand.brand_id) await api.updateProject(id, p.revision, { brand_id: brand.brand_id });
    return id;
  };
  const unggah = async (projectId: string, s: { file?: File | undefined; link?: string | undefined }, label: string): Promise<Ref & { nama: string }> => {
    const kunciCache = s.file ? kunciFile(s.file) : `d:${s.link}`;
    const hit = refCache.current.get(`${projectId}|${kunciCache}`);
    if (hit) return hit;
    setBusy(label);
    const scope = { kind: 'project' as const, project_id: projectId };
    let r: Ref & { nama: string };
    if (s.file) {
      const up = await api.importFile(s.file, scope);
      r = { media_id: up.media_id, version_id: up.version.version_id, nama: s.file.name };
    } else {
      const up = await api.importDriveLink(s.link!, scope);
      r = { media_id: up.media_id, version_id: up.version.version_id, nama: up.name };
    }
    refCache.current.set(`${projectId}|${kunciCache}`, r);
    return r;
  };

  // ---------------------------------------------------------------- langkah 1
  const adaSumberContoh = !!contohFile || (!!contohLink.trim() && DRIVE.test(contohLink.trim()));
  const bacaVideo = () =>
    act('Mengunggah video contoh…', async () => {
      const projectId = await pastikanProyek();
      const r = await unggah(projectId, { file: contohFile ?? undefined, link: contohFile ? undefined : contohLink.trim() }, 'Mengunggah video contoh…');
      if (lama) {
        // Pola lama: video / audio ini hanya jadi sound. Tidak ada pembacaan.
        setBaca({ project_id: projectId, job_id: '', sound: r.version_id });
        return;
      }
      const j = await api.polaStart(projectId, [{ kunci: '$sumber:contoh', ref: { media_id: r.media_id, version_id: r.version_id } }], { ai: cekAi });
      setPilihanSumber('');
      setSlot({});
      setOutfitCur(null);
      mulaiSig.current = null;
      setBaca({ project_id: projectId, job_id: j.job_id, sound: r.version_id });
    });
  const pilihTersimpan = (id: string) => {
    setPilihanSumber(id);
    setSlot({});
    setOutfitCur(null);
    setLamaCur(null);
    mulaiSig.current = null;
    setPesanSimpan(null);
  };
  const kirimPilih = (patch: { pilihan?: Record<string, 'sistem' | 'ai'>; geser?: Record<string, -1 | 0 | 1>; hapus?: string[]; tambah?: number }) =>
    act('Menyimpan pilihan…', async () => {
      if (!bacaCur || !view) return;
      try {
        pv.setView(await api.polaPilih(bacaCur.project_id, bacaCur.job_id, { ...patch, expected_revisi: view.revisi }));
        setOutfitCur(null);
        mulaiSig.current = null;
      } catch (e) {
        pv.reload();
        throw e;
      }
    });
  const geserTitik = (id: string, delta: -1 | 1) => {
    const cur = tim.geser[id] ?? 0;
    const next = cur + delta;
    if (next < -1 || next > 1) return;
    void kirimPilih({ geser: { [id]: next as -1 | 0 | 1 } });
  };
  const periksaUlang = () =>
    act('Meminta AI memeriksa lagi…', async () => {
      if (!bacaCur) return;
      pv.setView(await api.polaPeriksaAi(bacaCur.project_id, bacaCur.job_id));
      pv.reload();
    });
  const simpanPola = () =>
    act('Menyimpan pola…', async () => {
      if (!bacaCur || !brandId || !daftar || namaSimpan === null) return;
      const r = await api.polaSimpan(brandId, { dari_job: bacaCur, nama: namaSimpan.trim(), pakai_pilihan: true, expected_revision: daftar.revision });
      setDaftar({ daftar: r.daftar, revision: r.revision });
      setPesanSimpan(`Tersimpan sebagai "${namaSimpan.trim()}".${r.peringatan.length ? ` ${r.peringatan.join(' ')}` : ''}`);
      setNamaSimpan(null);
    });
  const ubahNamaTersimpan = () =>
    act('Menyimpan nama…', async () => {
      if (!itemTersimpan || !daftar || namaBaru === null) return;
      const r = await api.polaUbahTersimpan(brandId, itemTersimpan.id, { nama: namaBaru.trim(), expected_revision: daftar.revision });
      setDaftar({ daftar: r.daftar, revision: r.revision });
      setNamaBaru(null);
    });
  const hapusTersimpan = () =>
    act('Menghapus pola…', async () => {
      if (!itemTersimpan || !daftar) return;
      if (!window.confirm(`Hapus pola "${itemTersimpan.nama}" beserta sound-nya dari daftar? Video contoh aslinya tidak ikut terhapus.`)) return;
      const r = await api.polaHapus(brandId, itemTersimpan.id, daftar.revision);
      setDaftar(r);
      pilihTersimpan('');
    });

  // ---------------------------------------------------------------- langkah 2
  const cocokPolaKey = `${lama ? `lama${lamaJumlah}` : pilihanSumber || bacaCur?.job_id || ''}`;
  const keyRef = useRef(cocokPolaKey);
  useEffect(() => {
    if (keyRef.current !== cocokPolaKey) {
      keyRef.current = cocokPolaKey;
      setSlot({});
    }
  }, [cocokPolaKey]);
  const isiSlot = async (id: string, s: { file?: File; link?: string; nama: string }) => {
    setSlot((x) => ({ ...x, [id]: { ...s } }));
    setOutfitCur(null);
    mulaiSig.current = null;
    if (s.file) {
      const d = await durasiFile(s.file);
      setSlot((x) => (x[id]?.file === s.file ? { ...x, [id]: { ...x[id]!, ...(d ? { detik: d } : {}) } } : x));
    }
  };
  const kosongkan = (id: string) =>
    setSlot((x) => {
      const n = { ...x };
      delete n[id];
      for (const [k, v] of Object.entries(n)) if (v.dari === id) delete n[k];
      return n;
    });
  const perlu = (a: AdeganBaris) => butuhDetik(a.jalan_ketukan, spb, lama ? 0 : lambat);
  /** Panjang footage yang benar-benar dipakai kotak ini (kotak pinjaman memakai footage kotak asalnya). */
  const detikPakai = (s: Slot): number | undefined => (s.dari ? slot[s.dari]?.detik : s.detik);
  const slotOk = (a: AdeganBaris): boolean => {
    const s = slot[a.id];
    if (!s) return false;
    if (s.dari && (!slot[s.dari] || slot[s.dari]!.dari)) return false;
    return cukupPanjang(detikPakai(s), a.jalan_ketukan, spb, lama ? 0 : lambat);
  };
  const isiBanyak = async (files: File[]) => {
    const kosong = adegan.filter((a) => !slot[a.id]);
    const vid = files.filter((f) => /^video\//.test(f.type) || /\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const [i, f] of vid.slice(0, kosong.length).entries()) await isiSlot(kosong[i]!.id, { file: f, nama: f.name });
    if (vid.length > kosong.length) setError(new Error(`${vid.length - kosong.length} video tidak muat (kotak kosong tinggal ${kosong.length}). Tambah adegan atau pakai ulang footage.`));
  };
  const dariFolder = () =>
    act('Membuka folder Google Drive…', async () => {
      const link = folderLink.trim();
      if (!DRIVE.test(link)) throw new Error('Itu bukan link Google Drive.');
      const r = await api.driveFolder(link);
      const vid = r.files.filter((f) => f.jenis === 'video');
      if (!vid.length) throw new Error('Folder ini tidak berisi video.');
      const kosong = adegan.filter((a) => !slot[a.id]);
      for (const [i, f] of vid.slice(0, kosong.length).entries()) await isiSlot(kosong[i]!.id, { link: `https://drive.google.com/file/d/${f.id}/view`, nama: f.name });
      setFolderLink('');
    });
  const hapusAdegan = (id: string) => {
    if (!view) return;
    const dasarN = view.adegan.length + tim.hapus.length - tim.tambah;
    const sisa = Array.from({ length: dasarN }, (_, i) => `a${i + 1}`).filter((x) => !tim.hapus.includes(x));
    const idx = adegan.findIndex((a) => a.id === id);
    if (idx < 0) return;
    // Slot digeser ke atas supaya nomor adegan baru tetap cocok.
    setSlot((x) => {
      const n: Record<string, Slot> = {};
      adegan.forEach((a, i) => {
        if (i === idx || !x[a.id]) return;
        const j = i > idx ? i : i + 1;
        const baru = { ...x[a.id]! };
        if (baru.dari) {
          const di = adegan.findIndex((q) => q.id === baru.dari);
          if (di === idx) return;
          baru.dari = `a${(di > idx ? di : di + 1)}`;
        }
        n[`a${j}`] = baru;
      });
      return n;
    });
    if (idx >= sisa.length) void kirimPilih({ tambah: Math.max(0, tim.tambah - 1) });
    else void kirimPilih({ hapus: [...tim.hapus, sisa[idx]!] });
  };
  const semuaIsi = adegan.length > 0 && adegan.every(slotOk);
  const tooShort = adegan.filter((a) => slot[a.id] && !slotOk(a) && typeof detikPakai(slot[a.id]!) === 'number');
  const soundLamaOk = !lama || !!baca?.sound;

  // ---------------------------------------------------------------- mulai: siapkan klip jalan + usulan produk
  const sumberSlot = () => {
    const unik = new Map<string, { file?: File | undefined; link?: string | undefined; nama: string }>();
    for (const a of adegan) {
      const s = slot[a.id]!;
      if (s.dari) continue;
      unik.set(s.file ? kunciFile(s.file) : `d:${s.link}`, { file: s.file, link: s.link, nama: s.nama });
    }
    return unik;
  };
  const lanjutProduk = () =>
    act('Menyiapkan footage…', async () => {
      if (!semuaIsi || !modelSendiri) return;
      const sig = JSON.stringify({ j: bacaCur?.job_id ?? pilihanSumber, r: view?.revisi ?? 0, s: adegan.map((a) => slot[a.id] && [slot[a.id]!.file ? kunciFile(slot[a.id]!.file!) : slot[a.id]!.link, slot[a.id]!.dari]) });
      if (!lama && outfitCur && mulaiSig.current === sig) return setStep(3);
      const projectId = await pastikanProyek();
      const unik = sumberSlot();
      const refs: { key: string; r: Ref & { nama: string } }[] = [];
      let n = 0;
      for (const [key, s] of unik) {
        n += 1;
        refs.push({ key, r: await unggah(projectId, s, `Mengunggah footage ${n}/${unik.size}…`) });
      }
      const ids = sourceIds(refs.map((x) => x.r.nama));
      const idOf = new Map(refs.map((x, i) => [x.key, ids[i]!]));
      const sources = refs.map((x, i) => ({ kunci: `$sumber:${ids[i]}`, ref: { media_id: x.r.media_id, version_id: x.r.version_id } }));
      const adegId = (a: AdeganBaris): string => {
        const s = slot[a.id]!;
        if (s.dari) return adegId(adegan.find((q) => q.id === s.dari)!);
        return idOf.get(s.file ? kunciFile(s.file) : `d:${s.link}`)!;
      };
      setBusy('Menyiapkan klip jalan…');
      if (lama) {
        // Jalur lama (4-4-4): sound dari video / audio di langkah 1, tiap footage jadi satu adegan, gambar langsung dibuat saat "Buat gambar".
        setLamaCur(null);
        refsLama.current = { sources, sound: baca!.sound! };
        setStep(3);
        return;
      }
      const j = await api.outfitStart(projectId, sources, {
        model_sendiri: true,
        ...(pilihanSumber ? { pola_dari: { tersimpan: pilihanSumber } } : { pola_dari: { job_id: bacaCur!.job_id } }),
        adegan: adegan.map((a) => ({ id: a.id, footage: adegId(a) })),
        lambat_ketukan: lambat, // pilihan tim di langkah 2-3 (bawaan 2 ketukan); job lama tanpa isian ini tetap tidak melambat
        mulai_gambar: false,
      });
      mulaiSig.current = sig;
      setPilihLook({});
      setKunci(new Set());
      setOutfitCur({ project_id: projectId, job_id: j.job_id });
      setStep(3);
    });
  // ---------------------------------------------------------------- langkah 3
  const ov = useOutfitView(api, !lama ? outfitCur : null);
  const ovView = ov.view;
  // Usulan mesin menjadi pilihan awal (sekali per adegan); pilihan tim sesudahnya tidak ditimpa.
  useEffect(() => {
    if (!ovView) return;
    setPilihLook((cur) => {
      const n = { ...cur };
      let ubah = false;
      for (const it of ovView.items) {
        if (n[it.footage]) continue;
        n[it.footage] = { atasan: it.look.atasan?.id ?? null, bawahan: it.look.bawahan?.id ?? null };
        ubah = true;
      }
      return ubah ? n : cur;
    });
    setKunci((cur) => {
      const terkunci = ovView.items.filter((i) => i.terkunci).map((i) => i.footage);
      if (terkunci.every((x) => cur.has(x))) return cur;
      return new Set([...cur, ...terkunci]);
    });
    if (!lambatSentuh.current && typeof ovView.pengaturan?.lambat_ketukan === 'number') setLambat(ovView.pengaturan.lambat_ketukan);
    if (ovView.pengaturan?.logo_pola) setLogoPola((cur) => (cur === 'kiri_tengah_kanan' ? (ovView.pengaturan!.logo_pola as LogoPola) : cur));
  }, [ovView]);
  const kartu: KartuAdegan[] = lama
    ? adegan.map((a) => ({ id: a.id, no: a.no, perluGambar: true }))
    : (ovView?.items ?? []).map((it) => ({ id: it.footage, no: Number(/\d+/.exec(it.footage)?.[0] ?? 0) || 0, perluGambar: it.perlu_gambar }));
  const jumlahGambar = kartu.filter((k) => k.perluGambar).length;
  useEffect(() => {
    if (step !== 3 || !fokusLook) return;
    const el = document.querySelector<HTMLElement>(`.bpSlot[data-adegan="${fokusLook}"]`);
    el?.scrollIntoView?.({ block: 'center' });
    el?.classList.add('fokus');
    return () => el?.classList.remove('fokus');
  }, [step, fokusLook, ovView?.items.length]);
  const ubahLook = (id: string, jenis: 'atasan' | 'bawahan', nilai: string | null) => setPilihLook((x) => ({ ...x, [id]: { atasan: x[id]?.atasan ?? null, bawahan: x[id]?.bawahan ?? null, [jenis]: nilai } }));
  const toggleKunci = (id: string) =>
    setKunci((x) => {
      const n = new Set(x);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const usulUlang = () => setPilihLook((x) => usulkanLook(katalog?.produk ?? [], kartu, x, kunci));
  const [mesin, setMesin] = useState<PilihMesin>('otomatis');
  const buatGambar = () =>
    act('Memulai pembuatan gambar…', async () => {
      if (readOnly) return;
      if (lama) return mulaiLama();
      if (!outfitCur) return;
      const look: LookPilihan = {};
      for (const k of kartu) if (k.perluGambar && pilihLook[k.id]) look[k.id] = pilihLook[k.id]!;
      const projectId = outfitCur.project_id;
      if (namaProyek.trim()) {
        const p = await api.project(projectId);
        if (p.name !== namaProyek.trim()) await api.updateProject(projectId, p.revision, { name: namaProyek.trim() });
        onProjectsChanged?.();
      }
      const r = await api.outfitBuatGambar(projectId, outfitCur.job_id, { look, kunci: [...kunci].filter((k) => look[k]), logo_pola: logoPola, penutup, lambat_ketukan: lambat, mesin, ...(teksAtas.trim() ? { teks_atas: teksAtas.trim() } : {}) });
      if (r.job.job_id !== outfitCur.job_id) setOutfitCur({ project_id: projectId, job_id: r.job.job_id });
      else ov.reload();
      setPlan(null);
      setStep(4);
    });
  // Pola lama: sound = file yang dipilih di langkah 1, ditambahkan sebagai sumber `$sumber:sound-pola`.
  const mulaiLama = () =>
    act('Memulai pembuatan gambar…', async () => {
      const x = refsLama.current;
      if (!x || !proyek || !baca?.sound) throw new Error('Sound dan footage belum lengkap.');
      const soundRef = [...refCache.current.entries()].find(([k, v]) => k.startsWith(`${proyek}|`) && v.version_id === baca.sound)?.[1];
      if (!soundRef) throw new Error('Sound belum terunggah, ulangi langkah 1.');
      const sources = [...x.sources.filter((s) => s.ref.version_id !== soundRef.version_id), { kunci: '$sumber:sound-pola', ref: { media_id: soundRef.media_id, version_id: soundRef.version_id } }];
      const j = await api.outfitStart(proyek, sources, { sound: '$sumber:sound-pola', model_sendiri: true, ...(teksAtas.trim() ? { teks_atas: teksAtas.trim() } : {}) });
      setLamaCur({ project_id: proyek, job_id: j.job_id });
      setStep(4);
    });

  // ---------------------------------------------------------------- langkah 4 / 5
  // Gambar baru diminta bila tampilan itu milik job yang sedang dipantau: saat "Buat gambar" membuat job baru, tampilan job lama
  // masih ada sesaat dan gambar job baru belum ada (permintaannya jadi 404 di konsol).
  const gambarAktif = !lama && step >= 4 && !!ovView && ovView.tahap !== 'menyiapkan' && ovView.job_id === outfitCur?.job_id;
  const gambar = useGambarOutfit(api, outfitCur, ovView?.items ?? [], ovView?.rakit?.state === 'siap' ? ovView.rakit.job_id : '', gambarAktif);
  const rakitId = !lama && ovView?.tahap === 'siap' ? (ovView.rakit?.job_id ?? null) : null;
  useEffect(() => {
    setPlan(null);
    if (readOnly || step < 5 || !outfitCur || !rakitId || applied) return;
    let stale = false;
    void api.enginePlan(outfitCur.project_id, rakitId).then(
      (r) => {
        if (stale || !r.plan) return;
        setPlan({ plan: r.plan, diff: r.diff, rencana: r.rencana, qc: r.qc });
        setGantiKlip(r.ganti_klip ?? 0);
        const k = r.qc?.butir.find((b) => b.butir === 'potong_di_ketukan');
        if (k) setQcPotong({ rakit: rakitId, lulus: k.lulus });
      },
      (e) => !stale && setError(e),
    );
    return () => {
      stale = true;
    };
  }, [api, readOnly, step, outfitCur, rakitId, applied]);
  const setujui = () =>
    act('Menerapkan draf…', async () => {
      if (!plan || !outfitCur) return;
      const p = await api.project(outfitCur.project_id);
      await api.copilotApply(outfitCur.project_id, plan.plan.plan_id, p.revision);
      setApplied(outfitCur.project_id);
      setPlan(null);
    });
  const tolak = () =>
    act('Menolak draf…', async () => {
      if (!plan || !outfitCur) return;
      try {
        await api.copilotReject(outfitCur.project_id, plan.plan.plan_id);
      } catch {
        throw new Error('Gagal menolak draf, coba lagi.');
      }
      setPlan(null);
      setStep(4);
    });
  const ulangGambar = (id: string) =>
    act('Membuat ulang gambar…', async () => {
      if (!outfitCur) return;
      ov.setView(await api.outfitUlang(outfitCur.project_id, outfitCur.job_id, id, mesin));
      ov.reload();
    });
  const hentikan = () =>
    act('Menghentikan…', async () => {
      if (!outfitCur) return;
      ov.setView(await api.outfitBerhenti(outfitCur.project_id, outfitCur.job_id));
    });
  const mulaiBaru = () => {
    setStep(1);
    setProyek(null);
    setBaca(null);
    setPilihanSumber('');
    setOutfitCur(null);
    setLamaCur(null);
    setSlot({});
    setApplied(null);
    setPlan(null);
    setContohFile(null);
    setContohLink('');
    setModelSendiri(false);
    setPilihLook({});
    setKunci(new Set());
    mulaiSig.current = null;
  };

  // Langkah yang sudah dilewati / terbuka.
  const adaPola = lama ? soundLamaOk : !!itemTersimpan || !!view?.sah;
  const maks = (() => {
    if (!adaPola) return 1;
    if (lama ? !refsLama.current : !outfitCur) return 2;
    if (lama ? !lamaCur : !ovView || !['membuat_gambar', 'merakit', 'siap'].includes(ovView.tahap)) return 3;
    return lama || ovView?.tahap === 'siap' ? 5 : 4;
  })();
  const ALASAN_LANGKAH: Record<number, string> = { 2: 'Baca video contoh dan pilih pola dulu di langkah 1', 3: 'Pilih footage tiap adegan dulu di langkah 2', 4: 'Buat gambar dulu di langkah 3', 5: 'Cek hasil dulu di langkah 4' };
  const bisaKe = (n: number) => n <= maks || n <= step;
  const kePilih = (n: number) => {
    if (bisaKe(n)) setStep(n);
  };

  const sistemStatus = !view ? (bacaCur ? { pill: 'membaca…', cls: 'y', teks: 'Mesin sedang membaca video contoh.' } : null) : view.job.state === 'siap' && view.baca ? { pill: 'selesai', cls: 'g', teks: `${tempoTeks(view.baca.bpm)} ketukan per menit · ${view.baca.jumlah_adegan} adegan · ${view.baca.jumlah_ganti_baju} titik ganti baju` } : view.job.state === 'gagal' || view.job.state === 'ditolak' ? { pill: 'gagal', cls: 'r', teks: view.job.alasan ?? 'Video contoh tidak bisa dibaca.' } : { pill: `membaca ${Math.round(view.job.persen)}%`, cls: 'y', teks: view.job.pesan || 'Mesin sedang membaca video contoh.' };
  const aiStatus = (() => {
    if (!bacaCur) return null;
    if (!view) return { pill: 'menunggu', cls: '', teks: '' };
    const a = view.ai;
    if (a.status === 'selesai') return { pill: 'selesai', cls: 'g', teks: [view.gabungan?.teks, a.pesan].filter(Boolean).join(' · ') };
    if (a.status === 'memeriksa') return { pill: 'memeriksa…', cls: 'y', teks: 'AI sedang melihat gambar-gambar dari video contoh.' };
    if (a.status === 'menunggu') return { pill: 'menunggu', cls: '', teks: view.job.state === 'siap' ? 'AI akan memeriksa sebentar lagi.' : 'AI memeriksa setelah sistem selesai membaca.' };
    return { pill: 'tidak memeriksa', cls: '', teks: a.pesan ?? 'AI tidak memeriksa; memakai hasil sistem.' };
  })();
  const spesialSisa = view?.ai.sisa_ulang ?? 0;
  /** Keterangan garis waktu bila AI tidak ikut menilai: jangan menulis "Sistem & AI sepakat" kalau AI tidak memeriksa. */
  const legendaTanpaAi: string | null = lama
    ? 'Pola lama 4-4-4'
    : itemTersimpan
      ? 'Pola tersimpan'
      : !view
        ? 'Hasil sistem'
        : view.gabungan?.ai_aktif
          ? null
          : view.ai.status === 'menunggu' || view.ai.status === 'memeriksa'
            ? 'Hasil sistem (AI belum selesai memeriksa)'
            : 'Hasil sistem (AI tidak memeriksa)';
  /** Potongan ragu: panjang jalan kalau tetap 1 adegan (pola akhir bisa sedang dipecah atau tidak). */
  const jalanSatuAdegan = (b: ButirBanding): number | undefined => {
    if (b.jenis !== 'potongan_semu' || !b.sistem) return undefined;
    const k = b.sistem.k;
    const kedua = adegan.find((a) => a.ketukan_mulai === k);
    const pertama = adegan.find((a) => a.ketukan_ganti === k && a.diam_ketukan === 0);
    if (kedua && pertama) return pertama.jalan_ketukan + kedua.jalan_ketukan;
    return adegan.find((a) => a.ketukan_mulai <= k && k < a.ketukan_ganti)?.jalan_ketukan;
  };
  /** Alasan tombol langkah 1 belum bisa dipakai (tampil di halaman, bukan hanya tombol abu-abu). */
  const alasanBaca = readOnly ? null : !adaSumberContoh ? 'Pilih video contoh dari komputer atau tempel link Google Drive dulu.' : !mesinSiap ? 'Mesin belum siap; hubungi owner.' : !brand ? 'Pilih brand dulu.' : null;
  const alasanLanjut1 = readOnly || (adaPola && sah) ? null : !adaPola ? (bacaCur && !view?.baca ? 'Tunggu video contoh selesai dibaca.' : 'Baca video contoh dulu, atau pilih pola tersimpan.') : 'Pola dari video ini belum sah; ubah pilihan di atas.';
  const posisiSemua = adegan.map((_, i) => posisiLogo(logoPola, i));
  const penutupInfo = ovView?.penutup ?? null;
  const penutupPeringatan = penutupInfo?.peringatan ?? [];
  const brandPenutup = !!brand?.outro.ref;

  return (
    <div className="body enginePage bpPage">
      <ErrorNotice error={error ?? pv.error ?? ov.error} />
      {info && !mesinSiap && (
        <div className="notice warn">
          Mesin belum siap di server ini. Hubungi owner.
          {role === 'owner' && (
            <>
              {' '}
              Untuk owner: isi <code>MOTION_ENGINE_ROOT</code> dengan folder repo mesin, lalu jalankan ulang server.
            </>
          )}
        </div>
      )}
      {readOnly && <div className="notice info">Peran Reviewer: bisa melihat. Membaca video contoh, memilih produk dan menyetujui dilakukan Editor / Owner.</div>}
      <section className="card bpBoard" aria-label="Beat Spot ganti baju ikut video contoh">
        <div className="row small muted bpBrand">
          <label className="row" style={{ gap: 8 }}>
            Brand
            <select aria-label="Brand" value={brandId} disabled={step > 1 && !!proyek} onChange={(e) => setBrandId(e.target.value)} style={{ width: 'auto' }}>
              {brands.map((b) => (
                <option key={b.brand_id} value={b.brand_id}>
                  {b.name} ({b.kode})
                </option>
              ))}
            </select>
          </label>
          {!brand && <span>{brandsLoaded ? 'Buat brand dulu di menu Brand.' : 'Memuat brand…'}</span>}
          {busy && <span role="status">{busy}</span>}
        </div>
        <nav className="bpSteps" aria-label="Langkah">
          {LANGKAH.map((nama, i) => {
            const n = i + 1;
            return (
              <button key={nama} type="button" className={`bpStep${step === n ? ' on' : ''}${n < step ? ' ok' : ''}`} aria-current={step === n ? 'step' : undefined} disabled={!bisaKe(n)} title={bisaKe(n) ? undefined : ALASAN_LANGKAH[n]} onClick={() => kePilih(n)}>
                <b>{n < step ? '✓' : n}</b>
                <span>{nama}</span>
              </button>
            );
          })}
        </nav>

        {step === 1 && (
          <section aria-label="Langkah 1 Video contoh">
            <h2>1 · Video contoh</h2>
            <p className="sub">Masukkan video yang mau ditiru. Sistem dan AI membaca kapan orangnya ganti baju.</p>
            <div className="bpDrop">
              <label className="btn small bpFile">
                {contohFile ? 'Ganti file…' : lama ? 'Pilih sound dari komputer…' : 'Pilih video dari komputer…'}
                <input
                  aria-label="Video contoh"
                  type="file"
                  accept={lama ? 'video/*,audio/*' : 'video/*'}
                  disabled={readOnly}
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    setContohFile(e.target.files?.[0] ?? null);
                    setContohLink('');
                  }}
                />
              </label>
              {contohFile && (
                <span className="bpFileName">
                  {infoContoh.gambar && <img src={infoContoh.gambar} alt="Gambar kecil video contoh" style={{ height: 40, width: 'auto', borderRadius: 4, marginRight: 8, verticalAlign: 'middle' }} />}
                  <b title={contohFile.name}>{contohFile.name}</b> <span className="muted small">{infoContoh.durasi !== null ? `${dtk(infoContoh.durasi, 1)} · ` : ''}dari komputer</span>
                </span>
              )}
              <span className="muted small">atau</span>
              <select aria-label="Pola tersimpan" value={pilihanSumber} disabled={readOnly || !daftar} onChange={(e) => pilihTersimpan(e.target.value)} style={{ width: 'auto', maxWidth: '100%' }}>
                <option value="">Pilih pola tersimpan…</option>
                {(daftar?.daftar ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nama}
                  </option>
                ))}
              </select>
              <span className="muted small">atau tempel link Google Drive</span>
              <input aria-label="Link Google Drive video contoh" placeholder="https://drive.google.com/file/d/…/view" value={contohLink} disabled={readOnly || !!contohFile} onChange={(e) => setContohLink(e.target.value)} style={{ maxWidth: 360 }} />
            </div>
            {contohLink.trim() && !DRIVE.test(contohLink.trim()) && <div className="notice err small" role="alert" style={{ marginTop: 8 }}>Itu bukan link Google Drive.</div>}
            {!lama && !pilihanSumber && (
              <div className="row" style={{ gap: 12, marginTop: 10, flexWrap: 'wrap' }}>
                <label className="row small" style={{ gap: 6 }}>
                  <input type="checkbox" aria-label="Cek juga dengan AI" checked={cekAi} disabled={readOnly} onChange={(e) => setCekAi(e.target.checked)} /> Cek juga dengan AI (ada biaya kecil; tanpa AI hanya hasil sistem)
                </label>
                <button className="btn primary" disabled={readOnly || !mesinSiap || !brand || !adaSumberContoh || !!busy} title={alasanBaca ?? undefined} onClick={() => void bacaVideo()}>
                  {bacaCur ? '↻ Baca video ini' : 'Baca video contoh'}
                </button>
                {alasanBaca && <span className="small muted" role="status" aria-label="Alasan belum bisa baca">{alasanBaca}</span>}
              </div>
            )}
            {lama && (
              <div className="notice info small" style={{ marginTop: 10 }}>
                <b>Pola 4-4-4 (lama):</b> tiap footage jalan 4 ketukan, diam 4 ketukan (baju berganti di awal diam), lalu footage berikutnya. Maksimal {LAMA_MAKS} footage. Video / audio yang dipilih di atas dipakai sebagai <b>sound</b> (ketukannya dibaca dari sana), bukan untuk dibaca polanya.
                <div className="row" style={{ gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
                  <label className="row small" style={{ gap: 6 }}>
                    Jumlah footage
                    <select aria-label="Jumlah footage pola lama" value={lamaJumlah} onChange={(e) => setLamaJumlah(Number(e.target.value))} style={{ width: 'auto' }}>
                      {Array.from({ length: LAMA_MAKS }, (_, i) => i + 1).map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                  <button className="btn small" disabled={readOnly || !mesinSiap || !brand || !adaSumberContoh || !!busy} title={alasanBaca ?? undefined} onClick={() => void bacaVideo()}>
                    {baca?.sound ? '✓ Sound dipakai (ganti)' : 'Pakai sebagai sound'}
                  </button>
                </div>
              </div>
            )}
            {itemTersimpan && (
              <div className="row small" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <span className="muted">Pola tersimpan: <b>{itemTersimpan.nama}</b>{itemTersimpan.catatan ? ` · ${itemTersimpan.catatan}` : ''}</span>
                {!itemTersimpan.bawaan && !readOnly && (
                  <>
                    {namaBaru === null ? (
                      <button className="btn small" onClick={() => setNamaBaru(itemTersimpan.nama)}>Ganti nama</button>
                    ) : (
                      <span className="row" style={{ gap: 6 }}>
                        <input aria-label="Nama baru pola" value={namaBaru} maxLength={60} onChange={(e) => setNamaBaru(e.target.value)} style={{ maxWidth: 220 }} />
                        <button className="btn small primary" disabled={!namaBaru.trim() || !!busy} onClick={() => void ubahNamaTersimpan()}>Simpan nama</button>
                        <button className="btn small" onClick={() => setNamaBaru(null)}>Batal</button>
                      </span>
                    )}
                    <button className="btn small" disabled={!!busy} onClick={() => void hapusTersimpan()}>🗑 Hapus pola</button>
                  </>
                )}
              </div>
            )}

            {!lama && (sistemStatus || aiStatus) && !itemTersimpan && (
              <div className="bpCheck2">
                {sistemStatus && (
                  <div className="bpChk">
                    <div className="t">
                      🧮 Dibaca sistem <span className={`bpPill ${sistemStatus.cls}`}>{sistemStatus.pill}</span>
                    </div>
                    <div className="small muted">{sistemStatus.teks}</div>
                  </div>
                )}
                {aiStatus && (
                  <div className="bpChk">
                    <div className="t">
                      🤖 Dicek AI <span className={`bpPill ${aiStatus.cls}`}>{aiStatus.pill}</span>
                    </div>
                    <div className="small muted">{aiStatus.teks}</div>
                    {view && !readOnly && view.job.state === 'siap' && (view.ai.status === 'selesai' || view.ai.status === 'gagal' || view.ai.status === 'mati') && (
                      <button className="btn small" style={{ marginTop: 6 }} disabled={spesialSisa <= 0 || !!busy} onClick={() => void periksaUlang()} title={spesialSisa <= 0 ? 'Jatah periksa ulang habis (menghemat biaya)' : undefined}>
                        ↻ {view.ai.status === 'selesai' ? 'Periksa ulang dengan AI' : 'Coba periksa dengan AI'} (sisa {spesialSisa})
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            {view && view.baca?.peringatan.length ? (
              <div className="notice warn small" style={{ marginTop: 10 }}>
                {view.baca.peringatan.map((p) => (
                  <div key={p}>{p}</div>
                ))}
              </div>
            ) : null}
            {view && !view.sah && view.job.state === 'siap' && view.masalah.length > 0 && (
              <div className="notice err small" role="alert" style={{ marginTop: 10 }}>
                Pola dari video ini belum sah: {view.masalah.join('; ')}. Ubah pilihan di bawah.
              </div>
            )}

            {adegan.length > 0 && (
              <>
                <PolaTimeline adegan={adegan} bpm={bpm} warna={(no) => warnaAdegan(no) ?? 'abu'} tanpaAi={legendaTanpaAi} />
                {kuning.map((b) => {
                  const t = butirTeks(b, jalanSatuAdegan(b));
                  const pilih = tim.pilihan[b.id] ?? b.pilihan;
                  const [a, c] = b.jenis === 'potongan_semu' ? (['ai', 'sistem'] as const) : (['sistem', 'ai'] as const);
                  const labelDari = (p: 'sistem' | 'ai') => (p === 'sistem' ? t.sistem : t.ai);
                  return (
                    <div className="bpWarn" key={b.id} role="group" aria-label={`Butir ${b.id}`}>
                      <b>{t.judul}.</b> {t.isi}
                      <div className="bpChoice">
                        {[a, c].map((p) => (
                          <label key={p}>
                            <input type="radio" name={`pilih-${b.id}`} checked={pilih === p} disabled={readOnly || !!busy || (p === 'ai' && !b.ai && b.status !== 'hanya_sistem' && b.jenis !== 'potongan_semu')} onChange={() => void kirimPilih({ pilihan: { [b.id]: p } })} />
                            {labelDari(p)}
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
                <PolaTabel
                  api={api}
                  projectId={bacaCur?.project_id ?? null}
                  jobId={bacaCur?.job_id ?? null}
                  adegan={adegan}
                  bpm={bpm}
                  awal={lama ? 0 : view?.baca?.ketukan_pertama ?? 0}
                  warna={warnaAdegan}
                  geser={tim.geser}
                  onGeser={geserTitik}
                  bisaGeser={!!view && !readOnly && !busy && !lama && !itemTersimpan}
                  tambah={view && !lama && !itemTersimpan && !readOnly ? { onTambah: () => void kirimPilih({ tambah: tim.tambah + 1 }), boleh: tim.tambah < 5 && adegan.length < 15 && !busy } : undefined}
                />
                <div className="row small" style={{ marginTop: 14, gap: 10, flexWrap: 'wrap' }}>
                  <span className="muted">Waktu ganti baju:</span>
                  <span className="bpPill g">selalu tepat di ketukan</span>
                  <span className="muted">(potongan video contoh yang meleset ditarik ke ketukan terdekat)</span>
                </div>
                {view && view.peringatan.length > 0 && <div className="notice warn small" style={{ marginTop: 8 }}>{view.peringatan.join(' ')}</div>}
              </>
            )}
            {pesanSimpan && <div className="notice ok small" style={{ marginTop: 8 }}>{pesanSimpan}</div>}
            <div className="bpFoot">
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {!readOnly && bacaCur && view?.sah && namaSimpan === null && (
                  <button className="btn" disabled={!!busy || !daftar} onClick={() => setNamaSimpan(`Pola ${today()}`)}>
                    💾 Simpan sebagai pola tersimpan
                  </button>
                )}
                {namaSimpan !== null && (
                  <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <input aria-label="Nama pola tersimpan" value={namaSimpan} maxLength={60} placeholder="Nama pola" onChange={(e) => setNamaSimpan(e.target.value)} style={{ maxWidth: 240 }} />
                    <button className="btn primary" disabled={!namaSimpan.trim() || !!busy} onClick={() => void simpanPola()}>Simpan</button>
                    <button className="btn" onClick={() => setNamaSimpan(null)}>Batal</button>
                  </span>
                )}
              </div>
              <button className="btn primary" disabled={!adaPola || !sah || !!busy} title={alasanLanjut1 ?? undefined} onClick={() => setStep(2)}>
                Lanjut: isi footage →
              </button>
            </div>
            {alasanLanjut1 && (
              <div className="small muted" role="status" aria-label="Alasan belum bisa lanjut" style={{ textAlign: 'right', marginTop: 6 }}>
                Belum bisa lanjut: {alasanLanjut1}
              </div>
            )}
          </section>
        )}

        {step === 2 && (
          <section aria-label="Langkah 2 Footage">
            <h2>2 · Footage</h2>
            <p className="sub">Satu kotak untuk tiap adegan. Panjang jalan sudah mengikuti video contoh.</p>
            <div className="bpGrid">
              {adegan.map((a) => {
                const s = slot[a.id];
                const isi = Object.entries(slot).filter(([k, v]) => k !== a.id && !v.dari);
                return (
                  <div className="bpSlot" key={a.id} data-adegan={a.id}>
                    <div className="bpSlotH">
                      <b>Adegan {a.no}</b>
                      <span className="bpPill c">jalan {a.jalan_ketukan} ketukan</span>
                    </div>
                    <label className={`bpVid${s ? ' filled' : ''}`}>
                      {s ? (
                        <span className="bpVidNama">{s.dari ? `Footage adegan ${adegan.find((q) => q.id === s.dari)?.no ?? '?'}` : s.nama}</span>
                      ) : (
                        <span>
                          Klik atau seret footage ke sini
                          <br />
                          (dari komputer / link Drive)
                        </span>
                      )}
                      <input
                        aria-label={`Footage adegan ${a.no}`}
                        type="file"
                        accept="video/*"
                        disabled={readOnly}
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void isiSlot(a.id, { file: f, nama: f.name });
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <div className="bpNeed">
                      {!s ? (
                        <span style={{ color: 'var(--gold)' }}>Belum diisi</span>
                      ) : !cukupPanjang(detikPakai(s), a.jalan_ketukan, spb, lama ? 0 : lambat) ? (
                        <span style={{ color: 'var(--red)' }}>Terlalu pendek: butuh {dtk(perlu(a))}, footage {s.dari ? 'yang dipinjam' : 'ini'} {dtk(detikPakai(s)!)}</span>
                      ) : s.dari ? (
                        <span className="muted">✓ memakai footage yang sama</span>
                      ) : (
                        <span className="muted">✓ {typeof s.detik === 'number' ? `cukup panjang (${dtk(s.detik)}) · orang dicek saat disiapkan` : s.link ? 'dari Google Drive, panjangnya dan orangnya dicek saat disiapkan' : 'dipilih · orang dicek saat disiapkan'}</span>
                      )}
                    </div>
                    <div className="row small" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                      {!readOnly && !s && (
                        <>
                          {linkSlot === a.id ? (
                            <span className="row" style={{ gap: 4, width: '100%' }}>
                              <input aria-label={`Link Drive adegan ${a.no}`} placeholder="https://drive.google.com/file/d/…" value={linkText} onChange={(e) => setLinkText(e.target.value)} />
                              <button
                                className="btn small primary"
                                disabled={!DRIVE.test(linkText.trim())}
                                onClick={() => {
                                  void isiSlot(a.id, { link: linkText.trim(), nama: 'Google Drive' });
                                  setLinkSlot(null);
                                  setLinkText('');
                                }}
                              >
                                Pakai
                              </button>
                            </span>
                          ) : (
                            <button className="btn small" onClick={() => setLinkSlot(a.id)}>🔗 Link Drive</button>
                          )}
                          {isi.length > 0 && (
                            <select aria-label={`Pakai footage lain untuk adegan ${a.no}`} value="" style={{ width: 'auto' }} onChange={(e) => e.target.value && (setSlot((x) => ({ ...x, [a.id]: { nama: '', dari: e.target.value } })), setOutfitCur(null), (mulaiSig.current = null))}>
                              <option value="">Pakai footage adegan…</option>
                              {isi.map(([k]) => (
                                <option key={k} value={k}>
                                  Adegan {adegan.find((q) => q.id === k)?.no}
                                </option>
                              ))}
                            </select>
                          )}
                        </>
                      )}
                      {!readOnly && s && (
                        <button className="btn small" onClick={() => kosongkan(a.id)}>
                          Kosongkan
                        </button>
                      )}
                      {!readOnly && !s && !lama && !itemTersimpan && adegan.length > 1 && (
                        <button className="linkBtn" style={{ color: 'var(--muted)' }} onClick={() => hapusAdegan(a.id)}>
                          hapus adegan ini
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: 'wrap' }}>
              <label className="btn small">
                📁 Isi banyak sekaligus (dari komputer)
                <input
                  aria-label="Isi banyak footage"
                  type="file"
                  accept="video/*"
                  multiple
                  disabled={readOnly}
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    void isiBanyak([...(e.target.files ?? [])]);
                    e.target.value = '';
                  }}
                />
              </label>
              <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <input aria-label="Link folder Google Drive" placeholder="🔗 Link folder Drive" value={folderLink} disabled={readOnly} onChange={(e) => setFolderLink(e.target.value)} style={{ minWidth: 220, maxWidth: 360 }} />
                <button className="btn small" disabled={readOnly || !folderLink.trim() || !!busy} title={!folderLink.trim() ? 'Tempel link folder Google Drive dulu' : undefined} onClick={() => void dariFolder()}>
                  Dari folder Google Drive
                </button>
              </span>
            </div>
            <label className="bpModel">
              <input type="checkbox" aria-label="Model sendiri" checked={modelSendiri} disabled={readOnly} onChange={(e) => setModelSendiri(e.target.checked)} />
              <span className="small">
                Orang di semua footage ini <b>model / kreator sendiri</b> yang setuju bajunya diganti AI (wajib).
              </span>
            </label>
            {tooShort.length > 0 && <div className="notice warn small" style={{ marginTop: 8 }}>Footage terlalu pendek: {tooShort.map((a) => `adegan ${a.no}`).join(', ')}. Ganti footage-nya atau kosongkan.</div>}
            {(() => {
              const kurang: string[] = [];
              const kosong = adegan.filter((a) => !slot[a.id]).map((a) => a.no);
              if (kosong.length) kurang.push(`adegan ${kosong.join(', ')} masih kosong`);
              if (!modelSendiri) kurang.push('centang dulu kotak model / kreator sendiri');
              if (!mesinSiap) kurang.push('mesin belum siap');
              return !readOnly && kurang.length > 0 && tooShort.length === 0 ? (
                <div className="small muted" role="status" aria-label="Alasan belum bisa lanjut" style={{ marginTop: 8 }}>
                  Belum bisa lanjut: {kurang.join(' · ')}
                </div>
              ) : null;
            })()}
            <div className="bpFoot">
              <button className="btn" onClick={() => setStep(1)}>← Kembali</button>
              <button className="btn primary" disabled={readOnly || !semuaIsi || !modelSendiri || !!busy || !mesinSiap} onClick={() => void lanjutProduk()}>
                Lanjut: pilih produk →
              </button>
            </div>
          </section>
        )}

        {step === 3 && (
          <section aria-label="Langkah 3 Produk">
            <h2>3 · Produk dari katalog</h2>
            {lama ? (
              <>
                <p className="sub">Pola lama 4-4-4: mesin memilih produk katalog yang serasi untuk tiap footage. Sesudah gambar jadi, atasan dan bawahan bisa diubah di langkah 4.</p>
                {!katalog?.produk.length && <div className="notice warn small">Katalog Produk brand ini masih kosong. Isi dulu lewat menu Brand → Katalog Produk.</div>}
              </>
            ) : (
              <>
                <p className="sub">Klik foto atasan dan bawahan untuk tiap adegan. Usulan awal dibuat otomatis (warna serasi, tidak berulang). Klik 🔒 supaya produknya tidak diganti.</p>
                {!ovView || ovView.tahap === 'menyiapkan' ? (
                  <div className="notice info" role="status">
                    Menyiapkan klip jalan dan usulan produk… {ovView ? `${Math.round(ovView.siapkan.persen)}%` : ''} <span className="muted small">{ovView?.siapkan.pesan}</span>
                  </div>
                ) : ovView.siapkan.state === 'gagal' || ovView.siapkan.state === 'ditolak' ? (
                  <div className="notice err" role="alert">
                    Footage tidak bisa disiapkan: {ovView.siapkan.alasan ?? 'ada yang gagal'}. Kembali ke langkah 2 dan ganti footage yang bermasalah.
                  </div>
                ) : (
                  <>
                    {ovView.peringatan.length > 0 && <div className="notice warn small">{ovView.peringatan.map((p) => <div key={p}>{p}</div>)}</div>}
                    {katalog && katalog.produk.length === 0 && <div className="notice warn small">Katalog Produk masih kosong, belum ada yang bisa dipilih. Isi lewat menu Brand → Katalog Produk.</div>}
                    <PilihProduk api={api} produk={katalog?.produk ?? []} kartu={kartu} pilih={pilihLook} kunci={kunci} onPilih={ubahLook} onKunci={toggleKunci} readOnly={readOnly} />
                  </>
                )}
              </>
            )}
            <div className="row" style={{ marginTop: 12, gap: 8, flexWrap: 'wrap' }}>
              {!lama && (
                <button className="btn" disabled={readOnly || !ovView || ovView.tahap === 'menyiapkan'} onClick={usulUlang}>
                  🎲 Usulkan ulang yang tidak dikunci
                </button>
              )}
              <button className="btn" onClick={() => onBukaKatalog?.()}>📚 Buka Katalog Produk</button>
            </div>
            {!lama && (
              <>
                <div className="bpSlot bpWide" aria-label="Penutup">
                  <div className="bpCover" aria-hidden="true">{brand?.name?.toUpperCase().split(' ').slice(0, 2).join('\n') ?? ''}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>Penutup: {PENUTUP_PILIHAN.find((p) => p.id === penutup)?.label.toLowerCase()}</b>
                    <div className="small muted">
                      {penutup === 'brand'
                        ? brandPenutup
                          ? `Dari Brand Kit ${brand?.name ?? ''}${penutupInfo && penutupInfo.jenis === 'brand' && penutupInfo.detik ? ` · video penutup ${dtk(penutupInfo.detik, 2)}` : ''} · mulai tepat di ketukan sesudah adegan ${adegan.length}`
                          : 'Brand Kit belum punya video penutup.'
                        : 'Video berakhir di adegan terakhir.'}
                      {penutupInfo && penutupInfo.jenis === penutup && penutupInfo.ketukan > 0 ? ` · dipakai ${penutupInfo.ketukan} ketukan (${dtk(penutupInfo.ketukan * 60 / (ovView?.bpm ?? bpm))})` : ''}
                    </div>
                    <button type="button" className="btn small" style={{ marginTop: 6 }} onClick={() => onBukaBrand?.()}>Ganti di Brand Kit →</button>
                    {penutup === 'brand' && !brandPenutup && <div className="small" style={{ color: 'var(--gold)' }}>Isi video penutup di Brand Kit, atau pilih jenis penutup lain di bawah.</div>}
                    {penutupPeringatan.map((p) => (
                      <div key={p} className="small" style={{ color: 'var(--gold)' }}>{p}</div>
                    ))}
                    <label className="small" style={{ display: 'block', marginTop: 6 }}>
                      Jenis penutup
                      <select aria-label="Jenis penutup" value={penutup} disabled={readOnly} onChange={(e) => setPenutup(e.target.value as typeof penutup)} style={{ display: 'block', width: '100%', maxWidth: 360, marginTop: 4 }}>
                        {PENUTUP_PILIHAN.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
                <div className="bpSlot bpWide" aria-label="Logo brand">
                  <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div className="row" style={{ gap: 8 }}>
                      {logoUrl ? <img src={logoUrl} alt="Logo brand" style={{ height: 18, background: '#333', padding: 3, borderRadius: 4 }} /> : null}
                      <b>Logo brand pindah-pindah tiap adegan</b>
                    </div>
                    <select aria-label="Pola posisi logo" value={logoPola} disabled={readOnly} onChange={(e) => setLogoPola(e.target.value as LogoPola)} style={{ width: 'auto' }}>
                      {LOGO_PILIHAN.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="bpPos">
                    {adegan.map((a, i) => (
                      <span key={a.id}>
                        Adegan {a.no}: <b>{posisiSemua[i] ?? 'tanpa logo'}</b>
                      </span>
                    ))}
                  </div>
                  {!brand?.logo && <div className="small" style={{ color: 'var(--gold)', marginTop: 6 }}>Brand Kit belum punya logo; tidak ada logo yang dipasang.</div>}
                  <div className="small muted" style={{ marginTop: 6 }}>Logo dari Brand Kit, posisi atas. Pindah tepat di ketukan saat adegan berganti. Lihat hasilnya di langkah 4.</div>
                </div>
                <div className="bpSlot bpWide" aria-label="Melambat sebelum berhenti">
                  <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <b>Melambat sebelum berhenti</b>
                    <select
                      aria-label="Melambat sebelum berhenti"
                      value={lambat}
                      disabled={readOnly}
                      onChange={(e) => {
                        lambatSentuh.current = true;
                        setLambat(Number(e.target.value));
                      }}
                      style={{ width: 'auto' }}
                    >
                      {LAMBAT_PILIHAN.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="small muted" style={{ marginTop: 6 }}>
                    {lambat === 0
                      ? 'Mati: orangnya berjalan dengan kecepatan biasa sampai berhenti.'
                      : `${lambat} ketukan terakhir sebelum berhenti diputar pelan, setengah kecepatan, seperti gerakan lambat di film. Panjang tiap adegan tetap pas di ketukan, dan bajunya tetap yang asli karena ini footage sungguhan (tanpa biaya tambahan). Gambar baju baru dibuat dari gambar terakhir yang sudah melambat, jadi gayanya pas dengan gerakan.`}
                  </div>
                  {lambat > 0 && adegan.some((a) => a.jalan_ketukan < 3 && lambatEfektif(a.jalan_ketukan, lambat) < lambat) && (
                    <div className="small muted" style={{ marginTop: 4 }}>
                      Jalan yang pendek tidak diperlambat penuh:{' '}
                      {adegan
                        .filter((a) => lambatEfektif(a.jalan_ketukan, lambat) < lambat)
                        .map((a) => `adegan ${a.no} (${a.jalan_ketukan} ketukan) ${lambatEfektif(a.jalan_ketukan, lambat) ? `melambat ${lambatEfektif(a.jalan_ketukan, lambat)} ketukan` : 'tidak melambat'}`)
                        .join(', ')}
                      .
                    </div>
                  )}
                </div>
              </>
            )}
            <details className="bpDetails">
              <summary>Pengaturan lain (teks atas, nama proyek)</summary>
              <div className="inspGrid" style={{ marginTop: 10 }}>
                <label>
                  Teks atas
                  <input aria-label="Teks atas" value={teksAtas} maxLength={120} placeholder="mis. kemeja + kulot, auto rapi ke mana aja" onChange={(e) => setTeksAtas(e.target.value)} />
                </label>
                <label>
                  Nama proyek
                  <input aria-label="Nama proyek" value={namaProyek} maxLength={120} placeholder={`Beat Spot ${brand?.name ?? ''} ${today()}`} onChange={(e) => setNamaProyek(e.target.value)} />
                </label>
              </div>
            </details>
            {!lama && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                <PilihMesinGambar value={mesin} onChange={setMesin} disabled={readOnly || !!busy} />
              </div>
            )}
            <div className="bpFoot">
              <button className="btn" onClick={() => setStep(2)}>← Kembali</button>
              <button
                className="btn primary"
                disabled={readOnly || !!busy || (lama ? !refsLama.current || !katalog?.produk.length : !ovView || !['menunggu_gambar', 'siap', 'berhenti', 'gagal'].includes(ovView.tahap) || jumlahGambar === 0)}
                onClick={() => (lama ? void mulaiLama() : void buatGambar())}
              >
                ✨ Buat gambar ({lama ? adegan.length : jumlahGambar} gambar AI)
              </button>
            </div>
            <div className="small muted" style={{ textAlign: 'right', marginTop: 6 }}>
              {ovView?.perkiraan_biaya && ovView.perkiraan_biaya.total !== null
                ? `Perkiraan biaya: ${uang(ovView.perkiraan_biaya.harga_per_gambar ?? 0, ovView.perkiraan_biaya.mata_uang)} × ${jumlahGambar} gambar = ${uang(ovView.perkiraan_biaya.total, ovView.perkiraan_biaya.mata_uang)}`
                : `Perkiraan biaya: ${lama ? adegan.length : jumlahGambar} gambar × harga per gambar di menu AI`}
            </div>
          </section>
        )}

        {step === 4 && lama && lamaCur && (
          <section aria-label="Langkah 4 Cek hasil">
            <h2>4 · Cek hasil</h2>
            <p className="sub">Pola lama: lihat sebelum/sesudah tiap footage, ulang gambar, ganti baju/produk, lalu setujui di bawah. Belum ada video yang dibuat.</p>
            <OutfitRun key={lamaCur.job_id} api={api} role={role} brandId={brandId} current={lamaCur} setCurrent={setLamaCur} onOpenProject={onOpenProject} />
            <div className="bpFoot">
              <button className="btn" onClick={() => setStep(3)}>← Kembali</button>
              <button className="btn" onClick={mulaiBaru}>Mulai lagi</button>
            </div>
          </section>
        )}

        {step === 4 && !lama && (
          <section aria-label="Langkah 4 Cek hasil">
            <h2>4 · Cek hasil</h2>
            <p className="sub">Lihat sebelum/sesudah tiap adegan. Belum ada video yang dibuat.</p>
            {!ovView ? (
              <div className="notice info" role="status">Memuat…</div>
            ) : (
              <>
                <div className="row small" style={{ gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
                  <span className={`badge ${ovView.tahap === 'siap' ? 'ok' : ovView.tahap === 'gagal' || ovView.tahap === 'ditolak' ? 'bad' : ''}`}>{TAHAP_TEKS[ovView.tahap]}</span>
                  <span className="muted">Gambar: {ovView.items.filter((i) => i.gambar.status === 'siap').length}/{ovView.items.filter((i) => i.perlu_gambar).length}</span>
                  {ovView.tahap === 'membuat_gambar' && !readOnly && (
                    <button className="btn small" disabled={!!busy} onClick={() => void hentikan()}>Hentikan</button>
                  )}
                  {ovView.tahap === 'menunggu_gambar' && <span>Gambar belum dibuat. Kembali ke langkah 3 lalu tekan "Buat gambar".</span>}
                  {!readOnly && <PilihMesinGambar value={mesin} onChange={setMesin} disabled={!!busy} />}
                  {ovView.rakit?.state === 'gagal' && <span style={{ color: 'var(--red)' }}>Rakit gagal: {ovView.rakit.alasan}</span>}
                </div>
                {ovView.peringatan.length > 0 && <div className="notice warn small">{ovView.peringatan.map((p) => <div key={p}>{p}</div>)}</div>}
                <PratinjauKasar api={api} view={ovView} gambar={gambar} bpm={bpm} sound={baca?.sound ?? itemTersimpan?.sound?.version_id ?? null} mulaiDetik={view?.baca?.ketukan_pertama ?? 0} logoUrl={logoUrl} />
                <div className="bpBA" role="group" aria-label="Sebelum dan sesudah">
                  {ovView.items.map((it) => {
                    const no = Number(/\d+/.exec(it.footage)?.[0] ?? 0);
                    const lulus = !it.qc || it.qc.lulus;
                    const posisi = it.logo_posisi;
                    return (
                      <div className={`bpBacard${fokusLook === it.footage ? ' fokus' : ''}`} key={it.footage} data-adegan={it.footage}>
                        <div className="row" style={{ justifyContent: 'space-between' }}>
                          <b>Adegan {no || it.footage}</b>
                          {!it.perlu_gambar ? <span className="bpPill">tanpa ganti baju</span> : it.gambar.status === 'siap' ? <span className={`bpPill ${lulus ? 'g' : 'y'}`}>{lulus ? 'lolos cek' : 'perlu dicek'}</span> : it.gambar.status === 'gagal' ? <span className="bpPill r">gagal</span> : <span className="bpPill y">{it.gambar.status === 'membuat' ? 'membuat…' : 'menunggu'}</span>}
                        </div>
                        <div className="bpImgs">
                          <figure>
                            <div className="bpFrame">
                              {gambar[`${it.footage}/sebelum`] ? <img src={gambar[`${it.footage}/sebelum`]} alt={`Sebelum adegan ${no}`} /> : <div className="bpImgWait" />}
                              {logoUrl && posisi && <img className={`bpLg ${posisi}`} src={logoUrl} alt="" />}
                            </div>
                            <figcaption>Sebelum (jalan)</figcaption>
                          </figure>
                          <figure>
                            <div className="bpFrame ai">
                              {!it.perlu_gambar ? <div className="bpImgWait small muted">Ganti footage saja</div> : gambar[`${it.footage}/sesudah`] ? <img src={gambar[`${it.footage}/sesudah`]} alt={`Sesudah adegan ${no}`} /> : <div className="bpImgWait" />}
                              {logoUrl && posisi && <img className={`bpLg ${posisi}`} src={logoUrl} alt="" />}
                            </div>
                            <figcaption>Sesudah (gambar AI)</figcaption>
                          </figure>
                        </div>
                        {it.perlu_gambar && (
                          <div className="small muted">
                            {it.look.atasan ? `${it.look.atasan.nama_produk} ${it.look.atasan.warna}` : 'tanpa atasan baru'}
                            {it.look.bawahan ? ` + ${it.look.bawahan.nama_produk} ${it.look.bawahan.warna}` : ''}
                            {it.terkunci ? ' 🔒' : ''}
                          </div>
                        )}
                        {it.qc && !it.qc.lulus && <div className="small" style={{ color: 'var(--gold)' }}>Perlu dicek: {ketCek(it.qc.cek)}</div>}
                        {it.gambar.status === 'gagal' && <div className="small" style={{ color: 'var(--red)' }}>{it.gambar.alasan ?? 'Gagal'}</div>}
                        {!readOnly && it.perlu_gambar && (
                          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                            <button className="btn small" disabled={!!busy || it.gambar.status === 'membuat' || it.gambar.status === 'menunggu' || it.gambar.ulang_sisa <= 0} onClick={() => void ulangGambar(it.footage)}>
                              ↻ Ulang gambar ini ({it.gambar.ulang_sisa})
                            </button>
                            <button
                              className="btn small"
                              onClick={() => {
                                setFokusLook(it.footage);
                                setStep(3);
                              }}
                            >
                              👕 Ganti baju/produk
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            <div className="bpFoot">
              <button className="btn" onClick={() => setStep(3)}>← Kembali</button>
              <button className="btn primary" disabled={!ovView || ovView.tahap !== 'siap' || ovView.items.some((i) => i.perlu_gambar && i.gambar.status !== 'siap')} onClick={() => setStep(5)}>
                Lanjut: setujui →
              </button>
            </div>
          </section>
        )}

        {step === 5 && (
          <section aria-label="Langkah 5 Setujui">
            <h2>5 · Setujui</h2>
            <p className="sub">Sesudah disetujui, draf masuk ke Edit (bisa dibatalkan 1 langkah). Pembuatan video akhir dilakukan di Edit.</p>
            {lama ? (
              <div className="notice info">Untuk pola lama, persetujuan ada di langkah 4 (tombol "Setujui" di rencana edit). Di sana juga ada tombol "Buka di Edit".</div>
            ) : (
              <>
                <div className="bpSummary">
                  <div className="stat"><small>Durasi</small><b>{dtk(ovView?.durasi ?? null)}</b></div>
                  <div className="stat"><small>Tempo</small><b>{ovView?.bpm ? tempoTeks(ovView.bpm) : '–'}</b> <span className="small muted">ketukan/menit</span></div>
                  <div className="stat"><small>Adegan</small><b>{ovView?.items.length ?? adegan.length}</b></div>
                  <div className="stat">
                    <small>Ketepatan potong</small>
                    {(() => {
                      const k = qcPotong && qcPotong.rakit === rakitId ? qcPotong : null;
                      return k ? <b style={{ color: k.lulus ? 'var(--green)' : 'var(--gold)' }}>{k.lulus ? 'meleset ≤ 1/30 dtk' : 'perlu dicek'}</b> : <b>–</b>;
                    })()}
                  </div>
                  <div className="stat">
                    <small>Gambar AI</small>
                    <b>{ovView?.items.filter((i) => i.perlu_gambar).length ?? 0}</b> <span className="small muted">{ovView?.items.every((i) => !i.qc || i.qc.lulus) ? 'semua lolos cek' : 'ada yang perlu dicek'}</span>
                  </div>
                </div>
                {!plan && !applied && <div className="notice info" role="status">Menyusun rencana edit…</div>}
                {plan && !applied && gantiKlip > 0 && (
                  <div className="notice warn" role="status">Proyek ini sudah berisi draf di Edit ({gantiKlip} klip). Kalau disetujui, isi lama diganti draf ini. Bisa dibatalkan 1 langkah di Edit.</div>
                )}
                {plan?.rencana?.hook && null}
                {applied ? (
                  <div className="notice ok" role="status">
                    Draf sudah masuk ke Edit (bisa dibatalkan 1 langkah). Pembuatan video akhir dan pemeriksaan akhir dilakukan di Edit.
                    <div className="row" style={{ gap: 8, marginTop: 8 }}>
                      <button className="btn primary" onClick={() => onOpenProject(applied)}>Buka di Edit →</button>
                      <button className="btn" onClick={mulaiBaru}>Buat yang baru</button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
            <div className="bpFoot">
              <button className="btn" onClick={() => setStep(4)}>← Kembali</button>
              {!lama && !applied && (
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn" disabled={!plan || !!busy || readOnly} onClick={() => void tolak()}>Tolak</button>
                  <button className="btn primary" disabled={!plan || !!busy || readOnly} onClick={() => void setujui()}>✓ Setujui &amp; buka di Edit</button>
                </div>
              )}
            </div>
          </section>
        )}
      </section>
    </div>
  );
}

const TAHAP_TEKS: Record<OutfitView['tahap'], string> = {
  menyiapkan: 'Mesin menyiapkan footage',
  menunggu_gambar: 'Siap, gambar AI belum dibuat',
  membuat_gambar: 'Membuat gambar AI (tiga sekaligus)',
  merakit: 'Merakit tepat di ketukan',
  siap: 'Siap dicek',
  ditolak: 'Ditolak',
  gagal: 'Ada yang gagal',
  berhenti: 'Dihentikan',
};

/** Pratinjau kasar: gambar jalan lalu gambar AI tiap adegan, logo di posisinya, sound video contoh. Belum ada render. */
function PratinjauKasar({ api, view, gambar, bpm, sound, mulaiDetik, logoUrl }: { api: Api; view: OutfitView; gambar: Record<string, string>; bpm: number; sound: string | null; mulaiDetik: number; logoUrl: string | null }) {
  const spb = 60 / (view.bpm ?? bpm);
  const segmen = useMemo(() => {
    const out: { dari: number; sampai: number; key: string; posisi: 'kiri' | 'tengah' | 'kanan' | null; tutup: boolean }[] = [];
    let t = 0;
    for (const it of view.items) {
      out.push({ dari: t, sampai: t + it.jalan.ketukan * spb, key: `${it.footage}/sebelum`, posisi: it.logo_posisi, tutup: false });
      t += it.jalan.ketukan * spb;
      if (it.diam_ketukan) {
        out.push({ dari: t, sampai: t + it.diam_ketukan * spb, key: `${it.footage}/sesudah`, posisi: it.logo_posisi, tutup: false });
        t += it.diam_ketukan * spb;
      }
    }
    const total = view.durasi ?? t;
    if (view.penutup && view.penutup.ketukan > 0) out.push({ dari: t, sampai: t + view.penutup.ketukan * spb, key: '', posisi: null, tutup: true });
    return { daftar: out, total: Math.max(total, out.at(-1)?.sampai ?? 0) };
  }, [view, spb]);
  const [t, setT] = useState(0);
  const [main, setMain] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  useEffect(() => {
    setAudioUrl(null);
    if (!sound) return;
    let stale = false;
    void mediaUrl(api, sound).then((u) => !stale && setAudioUrl(u), () => undefined);
    return () => {
      stale = true;
    };
  }, [api, sound]);
  useEffect(() => {
    if (!main) return;
    const mulai = performance.now() - t * 1000;
    const id = setInterval(() => {
      const now = (performance.now() - mulai) / 1000;
      if (now >= segmen.total) {
        setT(0);
        setMain(false);
        audio.current?.pause();
      } else setT(now);
    }, 80);
    return () => clearInterval(id);
    // t is read once when playback starts.
  }, [main, segmen.total]);
  const seg = segmen.daftar.find((s) => t >= s.dari && t < s.sampai) ?? segmen.daftar[0];
  const toggle = () => {
    if (main) {
      audio.current?.pause();
      setMain(false);
      return;
    }
    if (audio.current && audioUrl) {
      audio.current.currentTime = mulaiDetik + t;
      void audio.current.play().catch(() => undefined);
    }
    setMain(true);
  };
  return (
    <div className="bpPlayer">
      <div className="bpPhone" aria-label="Layar pratinjau kasar">
        {seg?.tutup ? <div className="bpPhoneEnd">{view.penutup?.jenis === 'brand' ? 'video penutup brand' : 'penutup'}</div> : seg && gambar[seg.key] ? <img src={gambar[seg.key]} alt="" /> : <div className="bpImgWait" />}
        {logoUrl && seg?.posisi && <img className={`bpLg ${seg.posisi}`} src={logoUrl} alt="" />}
      </div>
      <div className="bpProg">
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <button className="btn small" onClick={toggle} disabled={!segmen.daftar.length}>
            {main ? '⏸ Hentikan pratinjau' : '▶ Putar pratinjau kasar'}
          </button>
          <span className="small muted" role="status">
            {dtk(t)} / {dtk(segmen.total)}
          </span>
        </div>
        <div className="small muted" style={{ marginTop: 6 }}>
          Pratinjau memakai sound video contoh. Kotak ungu = gambar AI. Ini hanya gambaran kasar, belum video jadi.
        </div>
        {audioUrl && <audio ref={audio} src={audioUrl} preload="none" />}
      </div>
    </div>
  );
}

