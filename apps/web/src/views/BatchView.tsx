import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { fiturOf } from '../fitur';
import { prefetchProject } from '../api';
import type { Api, BatchDecision, BatchRowStatus, BatchTable, BrandKit, EngineJob, JobVo, ProjectSummary, RenderJob, Role, ShotLibrary, TemplateItem } from '../api';
import { readyJobShown } from '../lib';
import { useBrandRev, useSessionState } from '../ui';
import { SuaraPilihan } from './SuaraPilihan';
import { TempatRender, useTempatRender } from './TempatRender';
import { PILIHAN_UKURAN, type UkuranRender } from './ukuranRender';
import { BatchTemplate, type PilihanTemplate } from './BatchTemplate';
import { penutupOptions } from './PenutupPicker';
import { TEMPLATE_LOGO_LABEL } from '../../../../packages/core/dist/storage/templateTeks.js';
import { HasilPisah, LineBreakdown, PengaturanUnggah, PilihVideoBaru, batchLabel, useEngineBatches, usePisah } from './BatchLibrary';
import { BarisLangkah, Galat, Langkah, PanelPeringatan, ProsesSusun, RincianPenolakan, ketRender, tandaiMulaiDisini, unduhVideo, useBatchJob, useRenderPantau } from './BatchBagian';
import {
  adaIsiTanda,
  batchMerek,
  kodeAman,
  alasanBuatMati,
  alasanSusunMati,
  bacaJumlah,
  galatTidakAda,
  hitungDiubah,
  jamWib,
  KET_PISAH_SELESAI,
  KET_PISAH_KOSONG,
  batchSiapDisusun,
  alasanHanyaGambar,
  aksiAntrean,
  ketRantaiLepas,
  rantaiBatal,
  setelahPisah,
  ketDiubah,
  ketJumlah,
  ketRingkasRiwayat,
  ikutPilihSemua,
  labelBuat,
  labelStatusSusun,
  langkahKemajuan,
  pesanGalat,
  perluTanda,
  proyekUnggahan,
  tanggalRiwayat,
  tanggalWib,
  type RingkasRiwayat,
} from './batchTeks';

/**
 * Batch Remix: mesin menyusun N varian dari video bahan (video winning + suara narasinya di folder
 * mesin). Tim memilih / membuang di SATU tabel; varian yang dipilih jadi proyek varian, dan hanya
 * yang dipilih yang dibuat videonya (kontrak §5.3a).
 *
 * 16 Des 2026 (keputusan owner): Batch Remix dikunci narasi saja, tanpa musik; semua anggota tim
 * boleh memilih, menyimpan, membuat video; bahan dari varian yang tidak diputuskan tetap terhitung terpakai.
 */

/** Jenis kalimat narasi yang boleh dibuang mesin sendiri (kontrak §8). Bawaan: tidak ada. */
const BUANG = [
  { id: 'superlatif', label: 'Berlebihan (“paling …”)' },
  { id: 'urgensi', label: 'Mendesak (“buruan, stok terbatas”)' },
  { id: 'live', label: 'Ajakan nonton live' },
  { id: 'musiman', label: 'Musiman (lebaran, ramadan …)' },
];

/** Jalankan fn untuk tiap item, paling banyak `n` sekaligus (PC kantor juga server situs). */
async function paralel<T>(items: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  const pekerja = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]!);
  });
  await Promise.all(pekerja);
}

export function BatchView({
  api,
  projects,
  onOpenProject,
  onProjectsChanged,
  onBukaPotongan,
  active = true,
}: {
  api: Api;
  role?: Role;
  projects: ProjectSummary[];
  onOpenProject: (id: string) => void;
  onProjectsChanged: () => void;
  /** Pindah ke menu Potongan (mengecualikan potongan gambar). */ onBukaPotongan?: () => void;
  active?: boolean;
}) {
  const [installed, setInstalled] = useState<boolean | null>(null);
  // Des 2026 (lag "Buka di Edit"): proyek mulai dimuat saat kursor di atas tombol, klik langsung memberi tahu sedang membuka.
  const [membuka, setMembuka] = useState<string | null>(null);
  useEffect(() => {
    if (!membuka) return;
    const t = setTimeout(() => setMembuka(null), 1500);
    return () => clearTimeout(t);
  }, [membuka]);
  const bukaProps = (id: string) => ({
    onPointerEnter: () => prefetchProject(api, id),
    onFocus: () => prefetchProject(api, id),
    'aria-busy': membuka === id,
    onClick: () => {
      setMembuka(id);
      prefetchProject(api, id);
      onOpenProject(id);
    },
  });
  const [brands, setBrands] = useState<BrandKit[]>([]);
  const [brandId, setBrandId] = useState('');
  // Isian dan hasil di layar bertahan saat pindah menu (hanya tab ini).
  const [batchName, setBatchName] = useSessionState('batch.nama', '');
  const [jumlah, setJumlah] = useSessionState('batch.jumlah', 5);
  const [jumlahTeks, setJumlahTeks] = useState(String(jumlah));
  const [hak, setHak] = useSessionState('batch.hak', false);
  const [akun, setAkun] = useSessionState('batch.akun', '');
  /** Merek yang kolom akunnya sudah diisi otomatis dari Brand Kit (supaya isian pemakai tidak ditimpa). */
  const [akunUntuk, setAkunUntuk] = useSessionState('batch.akunUntuk', '');
  // 27 Nov: kunci sendiri ('batch.voBatch'). Nilai lama yang bukan teks dianggap kosong.
  const [voBatchRaw, setVoBatch] = useSessionState<unknown>('batch.voBatch', '');
  const voBatch = typeof voBatchRaw === 'string' ? voBatchRaw : '';
  const [buang, setBuang] = useSessionState<string[]>('batch.buang', []);
  /** Yang dikirim bersama penyusunan di layar, ditampilkan di kartunya. */
  const [sent, setSent] = useSessionState<{
    job_id: string;
    text: string;
  } | null>('batch.terkirim', null);
  const [excluded, setExcluded] = useState<number | null>(null);
  const [library, setLibrary] = useState<ShotLibrary | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [alasanOpen, setAlasanOpen] = useState<Record<string, boolean>>({});
  const [preset, setPreset] = useSessionState('batch.preset', '');
  /** R37: suara narasi dari Pustaka (null = suara dari video bahan seperti biasa). */
  const [voRaw, setVo] = useSessionState<unknown>('batch.voLib', null);
  const vo = voRaw && typeof voRaw === 'object' ? (voRaw as JobVo) : null;
  /** Template Batch Remix (logo merek + video penutup) untuk semua varian Susun berikutnya; null = belum dimuat (Susun jalan seperti dulu). */
  const [tpl, setTpl] = useState<PilihanTemplate | null>(null);
  const [tplAktif, setTplAktif] = useState<TemplateItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [menyusun, setMenyusun] = useState(false);
  /** 'simpan' | 'buat' selagi menyimpan / membuat video (teks tombol berubah). */
  const [fase, setFase] = useState<null | 'simpan' | 'buat'>(null);
  const [error, setError] = useState<unknown>(null);
  /** Galat tampil di dekat tombol yang gagal, bukan di kotak merah paling atas. */
  const [errSusun, setErrSusun] = useState<unknown>(null);
  const [errBuat, setErrBuat] = useState<unknown>(null);
  const [errTabel, setErrTabel] = useState<unknown>(null);
  const [memuatTabel, setMemuatTabel] = useState(false);
  const [current, setCurrent] = useSessionState<{
    project_id: string;
    job_id: string;
  } | null>('batch.job', null);
  const [table, setTable] = useState<BatchTable | null>(null);
  const [saved, setSaved] = useState<Record<string, BatchDecision>>({});
  /** Apa yang dilakukan simpan terakhir, ditampilkan di samping tombolnya. */
  const [saveNote, setSaveNote] = useState<{
    ok: number;
    rusak: { id: string; why: string }[];
  } | null>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [draft, setDraft] = useState<Record<string, BatchRowStatus>>({});
  const [catatanPilih, setCatatanPilih] = useState<string | null>(null);
  const [rendered, setRendered] = useState<{
    jobs: RenderJob[];
    skipped: { project_id: string; reason: string }[];
  } | null>(null);
  /** Apa yang akan dilakukan tombol "buat video" sekarang (pemeriksaan server, tidak memulai apa-apa). */
  const [cekRender, setCekRender] = useState<{
    project_id: string;
    belum: number;
    sedang: number;
    sudah: number;
    diubah: number;
  } | null>(null);
  const [namaVarian, setNamaVarian] = useState<Record<string, string>>({});
  const [jobs, setJobs] = useState<EngineJob[]>([]);
  const [defaultBrandId, setDefaultBrandId] = useState('');
  const [ringkas, setRingkas] = useState<Record<string, RingkasRiwayat>>({});
  /** Riwayat "Batch sebelumnya" bisa disembunyikan (arsip) atau dihapus (ke Sampah), keduanya bisa dibatalkan. */
  const [lihatTersembunyi, setLihatTersembunyi] = useState(false);
  const [riwayatNote, setRiwayatNote] = useState<{
    text: string;
    undo?: () => Promise<void>;
  } | null>(null);
  const [riwayatError, setRiwayatError] = useState<unknown>(null);
  const { job, log, penolakan, error: jobError } = useBatchJob(api, current?.project_id ?? null, current?.job_id ?? null, active);
  /** Gulir ke tabel hasil begitu tabelnya muncul (setelah Susun atau Buka). */
  const perluGulir = useRef(false);
  const tabelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void api.engineInfo().then((r) => setInstalled(r.installed), setError);
  }, [api]);
  // Muat ulang bila merek ditambah/disimpan/dihapus di tempat lain; merek yang sedang dipakai tetap kalau masih ada.
  const brandRev = useBrandRev();
  useEffect(() => {
    void api.brands().then((r) => {
      setBrands(r.brands);
      setDefaultBrandId(r.default_id || '');
      setBrandId((cur) => (cur && r.brands.some((b) => b.brand_id === cur) ? cur : r.default_id || r.brands[0]?.brand_id || ''));
    }, setError);
  }, [api, brandRev]);
  const brand = brands.find((b) => b.brand_id === brandId) ?? null;
  const akunOtomatis = brand?.handles?.tiktok?.trim() ?? '';
  // Kolom akun terisi otomatis dari Brand Kit sekali per merek; setelah itu isian pemakai dihormati.
  useEffect(() => {
    if (!brand || akunUntuk === brand.brand_id) return;
    setAkunUntuk(brand.brand_id);
    setAkun(akunOtomatis);
  }, [brand, akunUntuk, akunOtomatis]);
  const { list: batchList, error: listError, reload: reloadBatches } = useEngineBatches(api, installed === true);
  /** Batch ikut merek ini kalau namanya diawali kode merek (kode_tanggal_footage). Batch lama tanpa awalan baru tampil kalau pemakai minta. */
  const kodeMerek = kodeAman(brand?.kode);
  const [semuaMerek, setSemuaMerek] = useState(false);
  const batchSiap = (batchList?.batches ?? []).filter((b) => b.siap_batch);
  /** Daftar yang ditampilkan: batch merek ini; batch yang sedang terpilih tetap ada supaya pilihan tidak hilang dari daftar. */
  const pickable = batchMerek(batchSiap, kodeMerek, semuaMerek, batchName);
  const batchLain = batchSiap.length - batchMerek(batchSiap, kodeMerek, false).length;
  /** Batch yang baru dipisah dengan nama ketikan sendiri tetap terpilih walau tanpa awalan merek. */
  const batchBaruSendiri = useRef<string | null>(null);
  /** "baru" = unggah video baru, "lama" = pakai batch yang sudah ada. Belum dipilih sendiri: ada batch siap -> "lama", daftar sudah dimuat dan kosong -> "baru". */
  const [sumberPilih, setSumberPilih] = useState<'baru' | 'lama' | null>(null);
  const modeBaru = (sumberPilih ?? (batchList?.tersedia && !batchMerek(batchSiap, kodeMerek, false).length ? 'baru' : 'lama')) === 'baru';
  /** Unggah baru sedang ditunggu supaya varian disusun otomatis begitu pemisahan selesai (hanya selama halaman ini terbuka). */
  const [rantai, setRantai] = useState(false);
  /** Nama batch yang pemisahannya baru selesai dan sekarang tinggal disusun otomatis. */
  const [antrean, setAntrean] = useState<string | null>(null);
  /** Penyusunan yang sedang tampil lahir dari unggahan video baru lewat tombol ini (supaya baris langkah tetap empat). */
  const [dariUnggah, setDariUnggah] = useState(false);
  /** Kalimat untuk pemakai kalau susun otomatis tidak jalan (pemisahan selesai tapi harus diklik sendiri). */
  const [catatanRantai, setCatatanRantai] = useState<string | null>(null);
  const pisah = usePisah({
    api,
    brand,
    installed: installed === true,
    active,
    batches: batchList?.batches,
    onDone: (b) => {
      onProjectsChanged();
      setSumberPilih('lama');
      void reloadBatches().then((l) => {
        const siap = batchSiapDisusun(l?.batches, b);
        // Daftar gagal dimuat: batch yang baru dipisah tetap dipilih supaya kalimat "sudah terpilih" benar.
        if (siap || !l) {
          batchBaruSendiri.current = b;
          setBatchName(b);
        }
        const n = setelahPisah(rantai, b, siap);
        setRantai(n.rantai);
        setAntrean(n.antrean);
        setCatatanRantai(n.antrean ? null : siap || !l ? KET_PISAH_SELESAI(b) : KET_PISAH_KOSONG(b));
      });
    },
  });
  // Halaman ini tetap hidup saat pindah menu: setiap kali dibuka lagi, muat ulang daftar batch
  // (batch baru dari unggahan) dan jumlah potongan yang dikecualikan (diubah di menu Potongan).
  const [shown, setShown] = useState(0);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) {
      void reloadBatches();
      setShown((n) => n + 1);
    }
    wasActive.current = active;
  }, [active, reloadBatches]);
  useEffect(() => {
    const pk = batchMerek(
      (batchList?.batches ?? []).filter((b) => b.siap_batch),
      kodeMerek,
      semuaMerek,
    );
    if (batchList?.tersedia) setBatchName((n) => (pk.some((b) => b.batch === n) || n === batchBaruSendiri.current ? n : (pk[0]?.batch ?? '')));
  }, [batchList, kodeMerek, semuaMerek]);
  // Berapa potongan batch gambar yang dikecualikan tim (dikirim server ke mesin).
  useEffect(() => {
    setExcluded(null);
    if (!batchList?.tersedia || !batchName || !batchList.batches.some((b) => b.siap_batch && b.batch === batchName)) return;
    let stale = false;
    void api.engineShots(batchName).then(
      (r) => !stale && setExcluded(r.kecualikan.length),
      () => !stale && setExcluded(null),
    );
    return () => {
      stale = true;
    };
  }, [api, batchName, batchList, shown]);
  useEffect(() => {
    setPreset((p) => (brand?.presets.some((x) => x.id === p) ? p : (brand?.presets[0]?.id ?? 'standar')));
  }, [brand]);

  // Batch sebelumnya: susunan batch dari semua proyek Batch yang bukan varian. Proyek unggahan "Footage …" tidak ikut.
  const batchMasters = projects.filter((p) => !p.error && !p.variant && fiturOf(p) === 'batch' && !proyekUnggahan(p.name));
  const tersembunyi = new Set(batchMasters.filter((p) => p.status === 'archived').map((p) => p.project_id));
  const masterIds = batchMasters
    .filter((p) => (lihatTersembunyi ? tersembunyi.has(p.project_id) : !tersembunyi.has(p.project_id)))
    .slice(0, 40)
    .map((p) => p.project_id)
    .join(',');
  const loadJobs = useCallback(async () => {
    const all: EngineJob[] = [];
    // Paling banyak 4 permintaan sekaligus (dulu satu per satu sampai 40 kali).
    await paralel(masterIds.split(',').filter(Boolean), 4, async (id) => {
      const js = await api.engineJobs(id).catch(() => [] as EngineJob[]);
      all.push(...js.filter((j) => j.mode === 'batch'));
    });
    setJobs(all.sort((a, b) => b.created_at - a.created_at).slice(0, 20));
  }, [api, masterIds]);
  useEffect(() => {
    void loadJobs();
  }, [loadJobs, job?.state]);
  const ringkasRef = useRef<Record<string, RingkasRiwayat>>({});
  /** Ringkasan tiap batch lama: berapa varian, berapa dipilih, berapa jadi video. Dimuat sedikit-sedikit. */
  const muatRingkas = useCallback(
    async (daftar: EngineJob[], paksa?: string) => {
      // Hanya Susun yang sudah selesai: ringkasan yang dihitung saat masih berjalan (0 varian) tidak boleh tersimpan.
      const perlu = daftar.filter((j) => j.state === 'siap' && (`${j.project_id}/${j.job_id}` === paksa || !ringkasRef.current[`${j.project_id}/${j.job_id}`]));
      await paralel(perlu, 3, async (j) => {
        const kunci = `${j.project_id}/${j.job_id}`;
        const [vs, tabel] = await Promise.all([api.variants(j.project_id).catch(() => null), j.state === 'siap' ? api.engineBatch(j.project_id, j.job_id).catch(() => null) : Promise.resolve(null)]);
        const r: RingkasRiwayat = {
          varian: tabel ? (tabel.batch.jumlah_jadi ?? tabel.batch.varian.length) : j.state === 'siap' ? null : 0,
          disetujui: vs ? vs.length : null,
          dibuat: vs ? vs.filter((v) => v.outputs > 0 || v.render?.status === 'completed').length : null,
        };
        ringkasRef.current = { ...ringkasRef.current, [kunci]: r };
        setRingkas(ringkasRef.current);
      });
    },
    [api],
  );
  useEffect(() => {
    if (jobs.length && active) void muatRingkas(jobs);
  }, [jobs, active, muatRingkas]);

  const loadTable = useCallback(
    async (isStale: () => boolean) => {
      if (!current) return;
      setMemuatTabel(true);
      setErrTabel(null);
      try {
        const r = await api.engineBatch(current.project_id, current.job_id);
        // Jawaban lambat untuk batch sebelumnya tidak boleh mendarat di sini (barisnya bisa tersimpan ke susunan ini).
        if (isStale()) return;
        setTable(r.batch);
        setOpen({});
        setAlasanOpen({});
        // Nama potongan untuk rincian (batch gambar); batch tanpa pustaka tidak punya label.
        setLibrary(null);
        const lb = r.batch.batch;
        if (lb)
          void api.engineShots(lb).then(
            (x) => setLibrary((cur) => (x.library.batch === lb ? x.library : cur)),
            () => setLibrary(null),
          );
        setSaved(r.decisions);
        setDraft(Object.fromEntries(r.batch.varian.map((v) => [v.id, r.decisions[v.id]?.status ?? 'usul'])));
      } catch (e) {
        if (!isStale()) setErrTabel(e);
      } finally {
        if (!isStale()) setMemuatTabel(false);
      }
    },
    [api, current],
  );
  const [ulangTabel, setUlangTabel] = useState(0);
  useEffect(() => {
    setTable(null);
    setRendered(null);
    setSaveNote(null);
    setSaveError(null);
    setErrBuat(null);
    setCatatanPilih(null);
    setErrTabel(null);
    // Hanya "siap" milik susunan ini sendiri (status susunan sebelumnya masih tersisa satu kali tampil).
    if (!readyJobShown(job, current)) return;
    let stale = false;
    void loadTable(() => stale);
    return () => {
      stale = true;
    };
  }, [job?.state, job?.job_id, current, loadTable, ulangTabel]);
  // Setelah tabel muncul (Susun selesai atau Buka dari riwayat), gulir ke sana.
  useEffect(() => {
    if (!table || !perluGulir.current) return;
    perluGulir.current = false;
    tabelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [table]);

  const changed = table ? table.varian.filter((v) => draft[v.id] !== (saved[v.id]?.status ?? 'usul')) : [];
  // Pilihan yang belum disimpan tidak boleh hilang diam-diam.
  useEffect(() => {
    if (!changed.length) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [changed.length]);
  const lepasPilihan = (): boolean => !changed.length || window.confirm(`Ada ${changed.length} pilihan yang belum disimpan dan akan hilang. Lanjutkan?`);

  // Merek tanpa kode ditolak sebelum apa pun dibuat; proyek yang dibuat untuk Susun yang gagal dipakai lagi oleh percobaan berikutnya.
  const unstarted = useRef<string | null>(null);
  const batchInfo = (batchList?.batches ?? []).find((b) => b.batch === batchName);
  const narasiBatch = (batchList?.batches ?? []).find((b) => b.batch === (voBatch || batchName));
  const jumlahSah = bacaJumlah(jumlahTeks);
  const jobHidup = job?.state === 'menunggu' || job?.state === 'berjalan';
  const syaratSusun = {
    terpasang: installed,
    adaMerek: !!brand,
    kodeMerek: !!brand?.kode,
    batch: batchName,
    gaya: preset,
    jumlahSah: jumlahSah !== null,
    sibuk: busy,
    jobJalan: !!jobHidup,
  };
  /** Alasan tombol mati kalau yang dipakai batch yang sudah ada. */
  const alasanSusun = alasanSusunMati(syaratSusun);
  /** Alasan tombol utama mati: untuk video baru, syarat unggah ikut diperiksa (video dipilih, nama batch, pemisahan lain). */
  const alasanUtama = modeBaru
    ? (alasanSusunMati({
        ...syaratSusun,
        batch: pisah.nama,
        sibuk: busy || pisah.busy,
      }) ??
      alasanHanyaGambar(pisah.videoSaja, voBatch) ??
      pisah.alasan)
    : alasanSusun;
  const start = async (tanya = true) => {
    if (!brand || jumlahSah === null || alasanSusun) return;
    if (tanya && !lepasPilihan()) return;
    setBusy(true);
    setMenyusun(true);
    setErrSusun(null);
    setError(null);
    pisah.setError(null);
    setCatatanRantai(null);
    try {
      const p = unstarted.current ? { project_id: unstarted.current } : await api.createProject(`Batch ${batchName} · ${tanggalWib()} ${jamWib()}`.slice(0, 120), 'batch');
      unstarted.current = p.project_id;
      const full = await api.project(p.project_id);
      if (full.brand_id !== brand.brand_id)
        await api.updateProject(p.project_id, full.revision, {
          brand_id: brand.brand_id,
        });
      const akunList = akun
        .split(/[\s,]+/)
        .map((a) => a.trim())
        .filter(Boolean);
      const j = await api.engineStart(p.project_id, {
        mode: 'batch',
        sources: [],
        preset,
        brief: {
          produk: '',
          varian: '',
          harga: '',
          placement: 'tiktok',
          catatan: '',
        },
        ai: false,
        mode_ops: 'u3',
        ...(vo ? { vo } : {}),
        ...(tpl
          ? {
              template: {
                ...(tplAktif ? { nama: tplAktif.nama } : {}),
                logo: tpl.logo,
                penutup: tpl.penutup ? { ref: tpl.penutup } : null,
              },
            }
          : {}),
        // Batch Remix selalu narasi saja: tidak ada pilihan suara/musik, tidak ada "musik tanpa lisensi".
        batch: {
          batch: batchName.trim(),
          jumlah: jumlahSah,
          tujuan: 'konversi',
          hak_pakai_jelas: hak,
          ...(akunList.length ? { akun_sendiri: akunList } : {}),
          ...(voBatch.trim() && voBatch.trim() !== batchName.trim() ? { vo_batch: voBatch.trim() } : {}),
          ...(buang.length ? { buang_otomatis: buang } : {}),
        },
      });
      unstarted.current = null;
      // Template yang dipakai diingat untuk merek ini (tidak menggagalkan Susun bila gagal).
      if (tpl && tplAktif) void api.templateTerakhir(brand.brand_id, tplAktif.id).catch(() => undefined);
      setSent({
        job_id: j.job_id,
        text: [
          `video bahan ${batchName.trim()}`,
          voBatch.trim() && voBatch.trim() !== batchName.trim() ? `narasi dari ${voBatch.trim()}` : null,
          `${jumlahSah} varian`,
          'narasi saja, tanpa musik',
          `bahan jelas milik merek: ${hak ? 'ya (logo dan teks bawaan boleh ditutup blur)' : 'tidak'}`,
          `kalimat dibuang otomatis: ${buang.length ? buang.map((b) => BUANG.find((x) => x.id === b)?.label ?? b).join(', ') : 'tidak ada'}`,
          akunList.length ? `akun sendiri: ${akunList.join(', ')}` : null,
          tpl
            ? `template: ${tplAktif ? tplAktif.nama : 'pilihan sendiri'} (logo ${TEMPLATE_LOGO_LABEL[tpl.logo].toLowerCase()}; ${tpl.penutup ? `video penutup: ${penutupOptions(brand).find((o) => o.value === tpl.penutup!.version_id)?.label ?? 'ada'}` : 'tanpa video penutup'})`
            : 'template: tidak dipakai (logo dan penutup ikut pengaturan merek)',
        ]
          .filter(Boolean)
          .join(' · '),
      });
      onProjectsChanged();
      perluGulir.current = true;
      setCurrent({ project_id: p.project_id, job_id: j.job_id });
    } catch (e) {
      setErrSusun(e);
    } finally {
      setMenyusun(false);
      setBusy(false);
    }
  };

  // Pemisahan video baru selesai: susun otomatis dari batch itu (satu kali, tanpa bertanya lagi).
  useEffect(() => {
    const aksi = aksiAntrean({ antrean, batchName, alasanSusun });
    if (aksi === 'diam') return;
    setAntrean(null);
    if (aksi === 'susun') void start(false);
    else setCatatanRantai(ketRantaiLepas(antrean!, alasanSusun));
  }, [antrean, batchName]);
  // Pemisahan gagal atau dibatalkan: tidak ada yang disusun otomatis.
  useEffect(() => {
    if (
      rantaiBatal({
        rantai,
        job: pisah.job,
        jobSekarang: pisah.current?.job_id,
      })
    )
      setRantai(false);
  }, [rantai, pisah.job?.state, pisah.job?.job_id, pisah.current?.job_id]);
  // Job pemisahan yang ditunggu hilang (mis. proyeknya dihapus) atau sudah ditutup: lepaskan rantai supaya tombol tidak macet.
  useEffect(() => {
    if (rantai && !pisah.busy && (!pisah.current || galatTidakAda(pisah.jobError))) setRantai(false);
  }, [rantai, pisah.busy, pisah.current, pisah.jobError]);
  /** Tombol utama: batch yang sudah ada langsung disusun; video baru diunggah dulu, lalu disusun otomatis setelah dipisah. */
  const buatVarian = async () => {
    if (alasanUtama) return;
    if (!modeBaru) return void start();
    if (!lepasPilihan()) return;
    if (await pisah.mulai()) {
      setRantai(true);
      setDariUnggah(true);
    }
  };
  /** "Mulai dari awal": kosongkan layar dan isian kembali ke awal (merek dan batch gambar tetap). */
  const mulaiBaru = (tanya = true) => {
    if (tanya && !lepasPilihan()) return;
    setDariUnggah(false);
    setCurrent(null);
    setSent(null);
    setTable(null);
    setSaved({});
    setDraft({});
    setSaveNote(null);
    setSaveError(null);
    setRendered(null);
    setError(null);
    setErrSusun(null);
    setErrBuat(null);
    setErrTabel(null);
    setCatatanPilih(null);
    setJumlah(5);
    setJumlahTeks('5');
    setHak(false);
    setAkun(akunOtomatis);
    setVoBatch('');
    setBuang([]);
    setVo(null);
    setTpl(null);
    setRantai(false);
    setAntrean(null);
    setCatatanRantai(null);
    if (!pisah.live && !pisah.busy) pisah.tutup();
    unstarted.current = null;
  };
  const bukaRiwayat = (j: EngineJob) => {
    if (!lepasPilihan()) return;
    perluGulir.current = true;
    if (current?.project_id === j.project_id && current.job_id === j.job_id) setUlangTabel((n) => n + 1);
    setCurrent({ project_id: j.project_id, job_id: j.job_id });
  };
  const ubahRiwayat = async (projectId: string, aksi: 'sembunyi' | 'tampil' | 'hapus') => {
    const nama = projects.find((p) => p.project_id === projectId)?.name ?? projectId;
    if (
      aksi === 'hapus' &&
      !window.confirm(`Hapus "${nama}"?

Batch ini pindah ke Sampah dan masih bisa dikembalikan. Video yang sudah dibuat tidak ikut terhapus. Bahan yang sudah dipakai tetap terhitung terpakai.`)
    )
      return;
    const dibuka = current?.project_id === projectId && aksi !== 'tampil';
    // Pilihan yang belum disimpan ditanyakan SEBELUM batch dihapus/disembunyikan; kalau dibatalkan, tidak ada yang berubah.
    if (dibuka && !lepasPilihan()) return;
    setBusy(true);
    setRiwayatError(null);
    setRiwayatNote(null);
    try {
      const full = await api.project(projectId);
      if (aksi === 'hapus') {
        await api.deleteProject(projectId, full.revision);
        setRiwayatNote({
          text: `"${nama}" dipindah ke Sampah.`,
          undo: async () => void (await api.restoreProject(projectId)),
        });
      } else {
        await api.updateProject(projectId, full.revision, {
          status: aksi === 'sembunyi' ? 'archived' : 'active',
        });
        setRiwayatNote(
          aksi === 'sembunyi'
            ? {
                text: `"${nama}" disembunyikan.`,
                undo: async () => {
                  const f = await api.project(projectId);
                  await api.updateProject(projectId, f.revision, {
                    status: 'active',
                  });
                },
              }
            : { text: `"${nama}" ditampilkan lagi.` },
        );
      }
      if (dibuka) mulaiBaru(false);
      onProjectsChanged();
    } catch (e) {
      setRiwayatError(e);
    } finally {
      setBusy(false);
    }
  };
  const batalkan = async () => {
    const u = riwayatNote?.undo;
    if (!u) return;
    setBusy(true);
    setRiwayatError(null);
    try {
      await u();
      setRiwayatNote({ text: 'Dibatalkan. Batch kembali ke daftar.' });
      onProjectsChanged();
    } catch (e) {
      setRiwayatError(e);
    } finally {
      setBusy(false);
    }
  };

  /** Simpan pilihan yang berubah. Mengembalikan true bila tidak ada galat (varian rusak tidak dihitung galat). */
  const simpan = async (): Promise<boolean> => {
    if (!current || !changed.length) return true;
    setSaveNote(null);
    setSaveError(null);
    try {
      const asked = changed.map((v) => ({
        varian: v.id,
        status: draft[v.id]!,
      }));
      const res = await api.engineDecide(current.project_id, current.job_id, asked);
      setSaved(res);
      // Tabel menunjukkan apa yang benar-benar tersimpan (baris rusak tetap belum dipilih).
      setDraft((d) => ({
        ...d,
        ...Object.fromEntries(asked.map((a) => [a.varian, res[a.varian]?.status ?? d[a.varian]!])),
      }));
      setSaveNote({
        ok: asked.filter((a) => !res[a.varian]?.rusak).length,
        rusak: asked.filter((a) => res[a.varian]?.rusak).map((a) => ({ id: a.varian, why: res[a.varian]!.rusak! })),
      });
      onProjectsChanged();
      return true;
    } catch (e) {
      setSaveError(e); // tampil di samping tombol yang gagal
      return false;
    }
  };
  const simpanSaja = async () => {
    setBusy(true);
    setFase('simpan');
    await simpan();
    setFase(null);
    setBusy(false);
  };
  const [ukuran, setUkuran] = useState<UkuranRender>(1080);
  /** Tanya server varian mana yang belum dibuat videonya (cek_saja tidak memulai apa pun). */
  const periksaRender = useCallback(
    async (masterId: string) => {
      try {
        const [vs, r] = await Promise.all([api.variants(masterId), api.renderVariants(masterId, { short_side: ukuran, cek_saja: true })]);
        setNamaVarian((m) => ({
          ...m,
          ...Object.fromEntries(vs.map((v) => [v.project_id, `Varian ${v.number}${v.label ? ` (${v.label})` : ''}`])),
        }));
        const n = (reason: string) => r.skipped.filter((x) => x.reason === reason).length;
        setCekRender(
          r.belum
            ? {
                project_id: masterId,
                belum: r.belum.length,
                sedang: n('sedang dirender'),
                sudah: n('sudah dirender'),
                diubah: n('diubah setelah disetujui'),
              }
            : null,
        );
      } catch {
        setCekRender(null); // tombol memakai hitungan biasa; server tetap melewati yang sudah jadi
      }
    },
    [api, ukuran],
  );
  useEffect(() => {
    if (current && table) void periksaRender(current.project_id);
  }, [current, table, saved, periksaRender]);
  // Satu pemantau untuk semua varian (satu permintaan tiap 4 detik, berhenti saat halaman tidak aktif).
  const pantau = useRenderPantau(api, table && current ? current.project_id : null, active, () => {
    if (current) {
      void periksaRender(current.project_id);
      ringkasRef.current = Object.fromEntries(Object.entries(ringkasRef.current).filter(([k]) => k !== `${current.project_id}/${current.job_id}`));
      void muatRingkas(jobs, `${current.project_id}/${current.job_id}`);
    }
  });
  const tempat = useTempatRender(api, active);
  const buatVideo = async () => {
    if (!current) return;
    const masterId = current.project_id;
    setBusy(true);
    setErrBuat(null);
    try {
      if (changed.length) {
        setFase('simpan');
        if (!(await simpan())) return;
      }
      setFase('buat');
      const r = await api.renderVariants(masterId, { short_side: ukuran, ...(tempat.pakai ? { di_komputer: true } : {}) });
      setRendered(r);
      // Tiap varian yang selesai langsung terunduh ke komputer ini (hanya yang dimulai dari browser ini).
      for (const j of r.jobs) tandaiMulaiDisini(j.job_id);
      await periksaRender(masterId);
      void pantau.cek();
    } catch (e) {
      setErrBuat(e);
    } finally {
      setFase(null);
      setBusy(false);
    }
  };
  const namaOf = (id: string) => namaVarian[id] ?? projects.find((p) => p.project_id === id)?.name ?? id;
  const cekNow = cekRender && current && cekRender.project_id === current.project_id ? cekRender : null;
  /** Semua yang dipilih sudah jadi video (tidak ada yang baru, sedang dibuat, atau diubah): hanya saat itu tombol mati. */
  const semuaSudah = !!cekNow && cekNow.belum === 0 && cekNow.sedang === 0 && cekNow.diubah === 0 && cekNow.sudah > 0;
  /** Varian yang akan dibuat videonya = yang dipilih di tabel dan tidak rusak (termasuk yang baru dipilih dan belum disimpan). */
  const rusakOf = (id: string): string | undefined => saved[id]?.rusak ?? table?.varian.find((v) => v.id === id)?.rusak ?? undefined;
  const dipilih = table ? table.varian.filter((v) => draft[v.id] === 'disetujui' && !rusakOf(v.id)).length : 0;
  const syaratBuat = {
    sibuk: busy,
    dipilih,
    belum: cekNow?.belum ?? null,
    sedang: cekNow?.sedang ?? 0,
    diubah: cekNow?.diubah ?? 0,
    semuaSudah: semuaSudah && changed.length === 0,
    menunggu: changed.length,
  };
  const alasanBuat = alasanBuatMati(syaratBuat) ?? (tempat.tahan ? 'Program Motion Render di komputer ini belum jalan. Buka programnya, atau pilih Server.' : null);
  const alasanSimpan = busy ? 'Sedang memproses…' : !changed.length ? 'Belum ada pilihan yang berubah.' : null;

  const labelTombolBuat = fase === 'simpan' ? `Menyimpan ${changed.length} pilihan…` : fase === 'buat' ? 'Memulai pembuatan video…' : labelBuat(syaratBuat);
  const catatanTombol = alasanBuat ?? (changed.length ? `${changed.length} pilihan belum disimpan. Tombol “buat video” menyimpannya dulu.` : null);

  /** "Pilih semua": varian bertanda ⚠, uji coba, atau rusak tidak ikut; boleh dipilih satu-satu setelah alasannya terbaca. */
  const pilihSemua = () => {
    if (!table) return;
    const lewat = table.varian.filter((v) => !ikutPilihSemua(v, rusakOf(v.id))).length;
    setDraft((d) => Object.fromEntries(Object.entries(d).map(([k, s]) => [k, ikutPilihSemua(table.varian.find((v) => v.id === k) ?? { id: k }, rusakOf(k)) ? 'disetujui' : s])));
    setCatatanPilih(lewat ? `${lewat} varian tidak ikut terpilih karena bertanda ⚠, uji coba, atau rusak. Klik ⚠ untuk membaca alasannya, lalu pilih satu-satu kalau yakin.` : null);
  };
  const buangSemua = () => {
    setDraft((d) => Object.fromEntries(Object.keys(d).map((k) => [k, 'dicoret' as const])));
    setCatatanPilih(null);
  };
  const jumlahBertanda = table ? table.varian.filter((v) => perluTanda(v)).length : 0;
  const ketBatas = ketJumlah(!modeBaru && narasiBatch ? narasiBatch.vo : null, jumlahSah, !!vo);
  const diubah = hitungDiubah({
    namaSendiri: pisah.diketik,
    hanyaGambar: pisah.videoSaja,
    narasiLain: voBatch !== '',
    gayaLain: preset !== (brand?.presets[0]?.id ?? 'standar'),
    suaraPustaka: !!vo,
    akunLain: akun.trim() !== akunOtomatis,
    hakPakai: hak,
    buang: buang.length,
  });
  const labelUtama = pisah.busy ? 'Mengunggah…' : pisah.live || rantai ? 'Memisahkan video…' : menyusun ? 'Menyusun…' : '▦ Buat varian';
  /** Susunan yang tampil di layar masih milik susunan sebelumnya selagi video baru belum selesai dipisah. */
  const susunLama = rantai || antrean !== null || pisah.busy;
  const langkah = langkahKemajuan({
    denganUnggah: dariUnggah || pisah.busy || rantai || pisah.live || antrean !== null,
    mengunggah: pisah.busy,
    pisah: pisah.job && pisah.current ? pisah.job : null,
    menyusun,
    susun: susunLama ? null : job,
  });
  const tampilKemajuan = pisah.busy || !!pisah.error || !!pisah.upload || !!pisah.result || !!catatanRantai || !!(pisah.job && pisah.current) || !!(job && current) || menyusun || galatTidakAda(pisah.jobError);

  return (
    <>
      <header className="top">
        <h1>Batch Remix</h1>
        <div className="spacer" />
        <span className="muted small hideNarrow">Dari video bahan jadi banyak varian iklan: pilih yang bagus sekali jalan, lalu buat videonya</span>
      </header>
      <div className="body enginePage batchPage">
        <Galat error={error ?? listError} />
        {installed === false && <div className="notice warn">Mesin belum terpasang di server ini. Hubungi tim teknis supaya dipasang, lalu muat ulang halaman.</div>}
        <section className="card batchUtama" aria-label="Susun batch">
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <h2 style={{ margin: 0 }}>Buat video dari video bahan</h2>
            <div className="spacer" style={{ flex: 1 }} />
            <button className="linkBtn small" disabled={busy} title="Kosongkan hasil di layar dan kembalikan isian ke awal (merek dan video bahan tetap). Batch lama tetap ada di daftar Batch sebelumnya." onClick={() => mulaiBaru()}>
              ↺ Mulai dari awal
            </button>
          </div>
          <p className="muted small" style={{ margin: '0 0 4px' }}>
            Batch Remix selalu memakai suara narasi saja, tanpa musik.
          </p>

          <Langkah no={1} judul="Merek">
            <select aria-label="Merek" value={brandId} onChange={(e) => setBrandId(e.target.value)}>
              {brands.map((b) => (
                <option key={b.brand_id} value={b.brand_id}>
                  {b.name} ({b.kode})
                </option>
              ))}
            </select>
          </Langkah>

          <Langkah no={2} judul="Video bahan">
            <div className="sumberBaris" role="radiogroup" aria-label="Sumber video bahan">
              <button className={`sumberKartu${modeBaru ? ' aktif' : ''}`} role="radio" aria-checked={modeBaru} disabled={pisah.busy || pisah.live} onClick={() => setSumberPilih('baru')}>
                <b>Unggah video baru</b>
                <span className="muted small">Nama batch dibuat otomatis</span>
              </button>
              <button
                className={`sumberKartu${!modeBaru ? ' aktif' : ''}`}
                role="radio"
                aria-checked={!modeBaru}
                disabled={pisah.busy || pisah.live || rantai}
                onClick={() => {
                  setDariUnggah(false);
                  setSumberPilih('lama');
                }}
              >
                <b>Pakai video bahan yang sudah diunggah</b>
                <span className="muted small">{batchList?.tersedia ? (pickable.length ? `${pickable.length} batch siap, yang terbaru di atas` : 'belum ada yang siap') : 'ketik nama batch'}</span>
              </button>
            </div>
            {modeBaru ? (
              <PilihVideoBaru p={pisah} />
            ) : batchList?.tersedia ? (
              <>
                <select aria-label="Nama batch" value={batchName} onChange={(e) => setBatchName(e.target.value)}>
                  {!pickable.length && <option value="">{batchLain ? 'Belum ada batch siap untuk merek ini.' : 'Belum ada batch siap. Pilih “Unggah video baru”.'}</option>}
                  {pickable.map((b) => (
                    <option key={b.batch} value={b.batch}>
                      {batchLabel(b)}
                    </option>
                  ))}
                </select>
                {kodeMerek && batchLain > 0 && (
                  <button type="button" className="linkBtn small" onClick={() => setSemuaMerek((v) => !v)}>
                    {semuaMerek ? 'Tampilkan batch merek ini saja' : `Tampilkan batch lain (${batchLain})`}
                  </button>
                )}
              </>
            ) : (
              <>
                <input aria-label="Nama batch" value={batchName} maxLength={80} placeholder="2026-11-13_video-winning" onChange={(e) => setBatchName(e.target.value.replace(/[^A-Za-z0-9_.-]/g, ''))} />
                {batchList && !batchList.tersedia && <div className="muted small">Daftar batch belum bisa dibaca dari mesin ({batchList.alasan}). Ketik nama batch video bahan.</div>}
              </>
            )}
            {!modeBaru &&
              (batchInfo?.peringatan ?? []).map((p) => (
                <div key={p} className="notice warn small" aria-label="Peringatan batch">
                  {p}
                </div>
              ))}
            {!modeBaru &&
              (() => {
                const rusak = (batchList?.batches ?? []).filter((b) => b.pustaka_rusak);
                const dipilihRusak = rusak.find((b) => b.batch === (voBatch || batchName) || b.batch === batchName);
                if (dipilihRusak) {
                  const pesan = dipilihRusak.peringatan.length ? dipilihRusak.peringatan : [`Batch ${dipilihRusak.batch}: daftar potongannya rusak. Unggah ulang videonya.`];
                  return pesan.map((p) => (
                    <div key={p} className="notice warn small" aria-label="Batch rusak">
                      {p}
                    </div>
                  ));
                }
                return rusak.length ? (
                  <div className="muted small" aria-label="Batch rusak">
                    {rusak.length} batch rusak, unggah ulang videonya.
                  </div>
                ) : null;
              })()}
          </Langkah>

          <BatchTemplate api={api} brand={brand} jumlah={jumlahSah} value={tpl} onChange={setTpl} onAktif={setTplAktif} disabled={busy || !!jobHidup} nomor={3} />

          <Langkah no={4} judul="Jumlah varian">
            <input
              className="inputJumlah"
              aria-label="Jumlah varian"
              inputMode="numeric"
              value={jumlahTeks}
              onChange={(e) => {
                const t = e.target.value.replace(/\D/g, '').slice(0, 3);
                setJumlahTeks(t);
                const n = bacaJumlah(t);
                if (n !== null) setJumlah(n);
              }}
              onBlur={() => {
                // Saat selesai mengetik: angka di luar batas dirapikan, kosong kembali ke angka terakhir yang sah.
                const n = Number(jumlahTeks);
                const rapi = jumlahTeks === '' || !Number.isFinite(n) ? jumlah : Math.max(1, Math.min(50, n));
                setJumlah(rapi);
                setJumlahTeks(String(rapi));
              }}
            />
            <span className={`small ${ketBatas.kurang ? '' : 'muted'}`} aria-label="Batas jumlah varian" style={ketBatas.kurang ? { color: 'var(--gold, #e0b050)' } : undefined}>
              {ketBatas.teks}
            </span>
          </Langkah>

          <div className="batchAksi">
            <button className="btn primary besar" disabled={!!alasanUtama} aria-describedby="alasanSusun" onClick={() => void buatVarian()}>
              {labelUtama}
            </button>
            <span id="alasanSusun" className={`small ${alasanUtama ? 'muted' : 'iklanSiap'}`} role="note">
              {alasanUtama ?? (modeBaru ? 'Siap. Video diunggah dan dipisah, lalu varian disusun otomatis.' : `Siap. Mesin menyusun ${jumlahSah ?? ''} varian dari video bahan ini.`)}
            </span>
          </div>
          {!!errSusun && (
            <div className="notice err small" role="alert" aria-label="Susun gagal">
              {pesanGalat(errSusun)}
            </div>
          )}

          <details className="lipatan pengaturanLain">
            <summary>
              <b>Pengaturan lain</b> <span className="muted small">boleh dilewati · {ketDiubah(diubah)}</span>
            </summary>
            <div className="inspGrid">
              <PengaturanUnggah p={pisah} />
              {batchList?.tersedia ? (
                <label>
                  Narasi dari batch lain
                  <select aria-label="Narasi dari batch lain" value={voBatch} onChange={(e) => setVoBatch(e.target.value)}>
                    <option value="">Sama dengan video bahan</option>
                    {pickable
                      .filter((b) => b.vo > 0 && b.batch !== (modeBaru ? pisah.nama : batchName))
                      .map((b) => (
                        <option key={b.batch} value={b.batch}>
                          {b.batch} · {b.vo} narasi
                        </option>
                      ))}
                  </select>
                </label>
              ) : (
                <label>
                  Narasi dari batch lain (boleh kosong)
                  <input aria-label="Narasi dari batch lain" value={voBatch} maxLength={80} placeholder="kosong = sama" onChange={(e) => setVoBatch(e.target.value.replace(/[^A-Za-z0-9_.-]/g, ''))} />
                </label>
              )}
              <label>
                Gaya edit
                {brand?.presets.length ? (
                  <select aria-label="Gaya edit" value={preset} onChange={(e) => setPreset(e.target.value)}>
                    {brand.presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nama}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input aria-label="Gaya edit" value={preset} maxLength={60} onChange={(e) => setPreset(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
                )}
              </label>
              <SuaraPilihan api={api} kit={brand} value={vo} onChange={setVo} audio="vo" setAudio={() => undefined} sehari />
              <label>
                Akun TikTok milik merek ini
                <input aria-label="Akun sendiri" value={akun} placeholder={akunOtomatis || '@akunmerek'} onChange={(e) => setAkun(e.target.value)} />
                <span className="muted small">Terisi otomatis dari pengaturan merek. Video bahan yang berlogo akun lain diberi tanda ⚠.</span>
              </label>
              <label className="inline inspFull">
                <input type="checkbox" aria-label="Video bahan jelas milik merek" checked={hak} onChange={(e) => setHak(e.target.checked)} /> Video bahan ini jelas milik merek ini (logo dan teks bawaan boleh ditutup blur)
              </label>
              <fieldset className="inspFull buangSet">
                <legend className="small">Buang kalimat narasi jenis ini otomatis (kalau tidak dicentang, kalimatnya tetap dipakai dan hanya diberi peringatan). Kalimat yang menyebut toko atau merek lain selalu dibuang.</legend>
                {BUANG.map((b) => (
                  <label key={b.id} className="inline">
                    <input type="checkbox" aria-label={`Buang ${b.id}`} checked={buang.includes(b.id)} onChange={(e) => setBuang((x) => (e.target.checked ? [...x, b.id] : x.filter((y) => y !== b.id)))} /> {b.label}
                  </label>
                ))}
              </fieldset>
              <div className="inspFull small" aria-label="Potongan dikecualikan">
                {excluded !== null && !modeBaru ? (excluded ? `${excluded} potongan gambar dikecualikan tim untuk batch ini. ` : 'Tidak ada potongan gambar yang dikecualikan. ') : ''}
                Mau melarang potongan gambar tertentu dipakai?{' '}
                {onBukaPotongan ? (
                  <button className="linkBtn small" onClick={onBukaPotongan}>
                    Buka menu Potongan
                  </button>
                ) : (
                  'Atur di menu Potongan.'
                )}
              </div>
            </div>
          </details>
        </section>

        {tampilKemajuan && (
          <section className="card" aria-label="Kemajuan">
            <h2 style={{ margin: '0 0 6px' }}>Kemajuan</h2>
            <BarisLangkah langkah={langkah} />
            <Galat error={pisah.error ?? (galatTidakAda(pisah.jobError) ? null : pisah.jobError)} />
            {pisah.upload && (
              <div className="muted small" role="status">
                {pisah.upload}
              </div>
            )}
            {galatTidakAda(pisah.jobError) && pisah.current && (
              <div className="notice warn small" role="status" aria-label="Pemisahan tidak ditemukan">
                Pemisahan ini sudah tidak ada (mungkin proyeknya dihapus).{' '}
                <button className="btn small" onClick={() => pisah.setCurrent(null)}>
                  Tutup
                </button>
              </div>
            )}
            {pisah.job && pisah.current && !pisah.result && (
              <ProsesSusun
                job={pisah.job}
                log={pisah.log}
                jenis="pisah"
                onTutup={() => pisah.setCurrent(null)}
                labelSiap="Selesai dipisah"
                onCancel={() => {
                  if (window.confirm('Batalkan pemisahan ini? Video yang belum selesai diproses dibuang.')) void api.engineCancel(pisah.current!.project_id, pisah.current!.job_id).catch(pisah.setError);
                }}
              />
            )}
            <HasilPisah p={pisah} />
            {catatanRantai && (
              <div className="notice small" role="status" aria-label="Catatan susun otomatis">
                {catatanRantai}
              </div>
            )}
            {job && current && !susunLama && (
              <div aria-label="Proses penyusunan">
                <ProsesSusun
                  job={job}
                  log={log}
                  onCancel={() => {
                    if (window.confirm('Batalkan penyusunan ini? Hasil yang belum selesai dibuang.')) void api.engineCancel(current.project_id, current.job_id).catch(setError);
                  }}
                />
                {!!jobError && <div className="notice warn small">Belum bisa memeriksa kemajuan, mencoba lagi sebentar lagi.</div>}
                {sent?.job_id === current.job_id && (
                  <details className="lipatan">
                    <summary className="small muted">Yang dikirim ke mesin</summary>
                    <p className="muted small" aria-label="Pilihan yang dikirim">
                      Dikirim ke mesin: {sent.text}
                    </p>
                  </details>
                )}
                {job.state === 'ditolak' && <RincianPenolakan alasan={penolakan?.alasan ?? job.alasan} narasi={penolakan?.narasi_tidak_dipakai} calon={penolakan?.calon_ditolak} saran={penolakan?.saran} />}
              </div>
            )}
          </section>
        )}

        {current && readyJobShown(job, current) && !table && (memuatTabel || !!errTabel) && (
          <section className="card" aria-label="Memuat tabel">
            {!errTabel ? (
              <div className="muted" role="status">
                Memuat daftar varian…
              </div>
            ) : (
              <>
                <div className="notice err small" role="alert">
                  Daftar varian belum bisa dimuat: {pesanGalat(errTabel)}
                </div>
                <button className="btn small" onClick={() => setUlangTabel((n) => n + 1)}>
                  Coba lagi
                </button>
              </>
            )}
          </section>
        )}

        {table && current && !susunLama && (
          <section className="card" aria-label="Tabel batch" ref={tabelRef}>
            <h2>
              Daftar varian: {table.jumlah_jadi ?? table.varian.length} dari {table.jumlah_diminta ?? table.varian.length} yang diminta
            </h2>
            {table.alasan_kurang && <div className="notice warn small">{table.alasan_kurang}</div>}
            {table.vo_batch && <div className="muted small">Narasi diambil dari batch {table.vo_batch}.</div>}
            {(table.musik_dilewati?.length ?? 0) > 0 && <div className="muted small">Pilihan musik diabaikan: Batch Remix hanya memakai narasi.</div>}
            <RincianPenolakan narasi={table.vo_ditolak} calon={table.calon_ditolak_pesan} saran={table.saran_tindakan} />
            <TempatRender api={api} tempat={tempat} />
            <div className="row wrap batchAksiAtas" style={{ gap: 8, alignItems: 'center' }}>
              <button className="btn primary besar" disabled={!!alasanBuat} aria-describedby="alasanBuatAtas" onClick={() => void buatVideo()}>
                {labelTombolBuat}
              </button>
              <label className="row" style={{ gap: 6, alignItems: 'center' }}>
                <span className="muted small">Ukuran video</span>
                <select aria-label="Ukuran video batch" value={ukuran} onChange={(e) => setUkuran(Number(e.target.value) as UkuranRender)}>
                  {PILIHAN_UKURAN}
                </select>
              </label>
              <button className="btn" onClick={pilihSemua}>
                Pilih semua yang aman
              </button>
              <button className="linkBtn small" onClick={buangSemua}>
                Buang semua
              </button>
              <span className="muted small">{dipilih} dipilih</span>
              {catatanTombol && (
                <div id="alasanBuatAtas" className="muted small" style={{ flexBasis: '100%' }} role="note">
                  {catatanTombol}
                </div>
              )}
            </div>
            {jumlahBertanda > 0 && <div className="muted small">{jumlahBertanda} varian bertanda ⚠. Klik tandanya untuk membaca alasannya.</div>}
            {catatanPilih && (
              <div className="notice warn small" role="status" aria-label="Catatan pilih semua">
                {catatanPilih}
              </div>
            )}
            <div className="tableScroll">
              <table className="list batchTable">
                <thead>
                  <tr>
                    <th title="Nomor varian">Varian</th>
                    <th title="Kalimat pembuka video">Kalimat pembuka</th>
                    <th title="Narasi (suara orang bicara) yang dipakai">Narasi</th>
                    <th className="kolomRinci" title="Jumlah potongan gambar yang dipakai">
                      Potongan
                    </th>
                    <th className="kolomRinci" title="Panjang video">
                      Durasi
                    </th>
                    <th title="Hasil pemeriksaan otomatis. Klik tandanya untuk membaca alasannya.">Cek otomatis</th>
                    <th title="Pilih untuk dibuat jadi video, atau buang">Keputusan</th>
                  </tr>
                </thead>
                <tbody>
                  {table.varian.map((v) => {
                    const tanda = perluTanda(v);
                    const adaIsi = adaIsiTanda(v);
                    const alasanTerbuka = !!alasanOpen[v.id];
                    return (
                      <Fragment key={v.id}>
                        <tr data-status={draft[v.id]} className={draft[v.id] === 'dicoret' ? 'struck' : ''}>
                          <td data-label="Varian">
                            {v.id}
                            {v.bukan_iklan && (
                              <span className="badge bad" title="Memakai musik tanpa lisensi iklan: hanya untuk uji coba, bukan untuk iklan">
                                uji coba
                              </span>
                            )}
                            {rusakOf(v.id) && (
                              <span className="badge bad" title={rusakOf(v.id)}>
                                rusak
                              </span>
                            )}
                            <button className="linkBtn small" aria-expanded={!!open[v.id]} aria-label={`Rincian ${v.id}`} onClick={() => setOpen((o) => ({ ...o, [v.id]: !o[v.id] }))}>
                              {open[v.id] ? '▾ rincian' : '▸ rincian'}
                            </button>
                          </td>
                          <td data-label="Kalimat pembuka">{v.hook ?? '–'}</td>
                          <td data-label="Narasi">{v.vo ?? '–'}</td>
                          <td className="kolomRinci" data-label="Potongan">
                            {v.shot?.length ?? 0}
                          </td>
                          <td className="kolomRinci" data-label="Durasi">
                            {typeof v.durasi === 'number' ? `${v.durasi.toFixed(1).replace('.', ',')} dtk` : '–'}
                          </td>
                          <td data-label="Cek otomatis">
                            {tanda || adaIsi ? (
                              <button
                                className="linkBtn small"
                                aria-expanded={alasanTerbuka}
                                aria-label={tanda ? `Alasan peringatan ${v.id}` : `Catatan ${v.id}`}
                                title="Klik untuk membaca alasannya"
                                onClick={() =>
                                  setAlasanOpen((o) => ({
                                    ...o,
                                    [v.id]: !o[v.id],
                                  }))
                                }
                              >
                                {tanda ? '⚠ lihat alasan' : `✓ ${(v.peringatan?.length ?? 0) + (v.kalimat_dibuang?.length ?? 0)} catatan`}
                              </button>
                            ) : (
                              <span>✓ lulus</span>
                            )}
                          </td>
                          <td data-label="Keputusan">
                            <div className="seg" role="group" aria-label={`Keputusan ${v.id}`}>
                              {(['disetujui', 'dicoret'] as const).map((s) => (
                                <button
                                  key={s}
                                  className={`btn small${draft[v.id] === s ? ' sel' : ''}`}
                                  aria-pressed={draft[v.id] === s}
                                  disabled={s === 'disetujui' && !!rusakOf(v.id)}
                                  title={s === 'disetujui' && rusakOf(v.id) ? `Tidak bisa dipilih: ${rusakOf(v.id)}` : s === 'disetujui' && tanda ? 'Bertanda ⚠: baca alasannya dulu, lalu pilih kalau yakin' : undefined}
                                  onClick={() => {
                                    // Varian ⚠ yang dipilih satu-satu: alasannya langsung ditampilkan supaya terbaca.
                                    if (s === 'disetujui' && tanda && draft[v.id] !== 'disetujui')
                                      setAlasanOpen((o) => ({
                                        ...o,
                                        [v.id]: true,
                                      }));
                                    setDraft((d) => ({
                                      ...d,
                                      [v.id]: d[v.id] === s ? 'usul' : s,
                                    }));
                                  }}
                                >
                                  {s === 'disetujui' ? '✓ Pilih' : '✕ Buang'}
                                </button>
                              ))}
                            </div>
                            {rusakOf(v.id) && (
                              <div className="small" style={{ color: 'var(--bad, #ff8a80)' }} aria-label={`Varian rusak ${v.id}`}>
                                Rusak, tidak bisa dibuat: {rusakOf(v.id)}
                              </div>
                            )}
                            {saved[v.id]?.project_id && (
                              <button className="btn small" aria-label={`Buka di Edit ${v.id}`} {...bukaProps(saved[v.id]!.project_id!)}>
                                {membuka === saved[v.id]!.project_id ? 'Membuka…' : '✎ Buka di Edit'}
                              </button>
                            )}
                          </td>
                        </tr>
                        {alasanTerbuka && (
                          <tr className="detailRow">
                            <td colSpan={7}>
                              <PanelPeringatan row={v} rusak={rusakOf(v.id)} />
                            </td>
                          </tr>
                        )}
                        {open[v.id] && (
                          <tr className="detailRow">
                            <td colSpan={7}>
                              <LineBreakdown api={api} batch={table.batch ?? null} row={v} library={library} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
              <button className="btn primary" disabled={!!alasanBuat} aria-describedby="alasanBuat" onClick={() => void buatVideo()}>
                {labelTombolBuat}
              </button>
              <button className="btn" disabled={!!alasanSimpan} title={alasanSimpan ?? 'Simpan pilihan tanpa membuat video dulu'} onClick={() => void simpanSaja()}>
                Simpan pilihan saja ({changed.length})
              </button>
              <button className="linkBtn small" {...bukaProps(current.project_id)}>
                buka proyek batch
              </button>
              {catatanTombol && (
                <div id="alasanBuat" className="muted small" style={{ flexBasis: '100%' }} role="note">
                  {catatanTombol}
                </div>
              )}
              {!!saveError && (
                <div className="notice err small" style={{ flexBasis: '100%' }} role="alert" aria-label="Simpan pilihan gagal">
                  Pilihan belum tersimpan: {pesanGalat(saveError)}
                </div>
              )}
              {!!errBuat && (
                <div className="notice err small" style={{ flexBasis: '100%' }} role="alert" aria-label="Buat video gagal">
                  Video belum bisa dibuat: {pesanGalat(errBuat)}
                </div>
              )}
              {saveNote && (
                <div className={`notice small ${saveNote.rusak.length ? 'warn' : 'ok'}`} role="status" aria-label="Hasil simpan pilihan" style={{ flexBasis: '100%' }}>
                  {saveNote.ok} pilihan tersimpan.
                  {saveNote.rusak.length > 0 && (
                    <>
                      {' '}
                      {saveNote.rusak.length} varian tidak bisa dibuat dan tetap belum dipilih:
                      <ul style={{ margin: '4px 0 0' }}>
                        {saveNote.rusak.map((r) => (
                          <li key={r.id}>
                            <b>{r.id}</b>: {r.why}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </div>
            {rendered && (
              <div
                className={`notice small ${rendered.jobs.some((j) => ['failed', 'blocked'].includes(pantau.status?.varian.find((v) => v.project_id === j.project_id)?.render?.status ?? j.status)) ? 'warn' : ''}`}
                role="status"
                aria-label="Hasil pembuatan video"
              >
                {rendered.jobs.length ? `${rendered.jobs.length} video masuk antrean. Tiap video otomatis diunduh begitu selesai (jangan tutup tab ini).` : 'Tidak ada video yang dibuat kali ini.'}
                {rendered.jobs.length > 0 && (
                  <ul style={{ margin: '4px 0 0' }}>
                    {rendered.jobs.map((j) => {
                      const sv = pantau.status?.varian.find((v) => v.project_id === j.project_id)?.render ?? null;
                      const sekarang = sv ?? j;
                      const selesai = sekarang.status === 'completed';
                      return (
                        <li key={j.job_id}>
                          <b>{namaOf(j.project_id)}</b>: {ketRender(sekarang)}
                          {pantau.unduhGagal[j.job_id] && ' (unduhan otomatis tidak berhasil, pakai tombol Unduh)'}{' '}
                          {selesai && (
                            <button className="linkBtn small" aria-label={`Unduh ${namaOf(j.project_id)}`} onClick={() => void unduhVideo(api, j.project_id, sv?.output_name ?? j.output?.name ?? j.output_name)}>
                              Unduh
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {rendered.skipped.length > 0 && (
                  <>
                    <div style={{ marginTop: 4 }}>Dilewati:</div>
                    <ul style={{ margin: '2px 0 0' }}>
                      {rendered.skipped.map((x) => (
                        <li key={x.project_id}>
                          <b>{namaOf(x.project_id)}</b>: {x.reason}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {(jobs.length > 0 || tersembunyi.size > 0 || lihatTersembunyi || !!riwayatNote || !!riwayatError) && (
          <section className="card" aria-label="Batch sebelumnya">
            {riwayatNote && (
              <div className="notice small ok" role="status" aria-label="Hasil ubah riwayat">
                {riwayatNote.text}{' '}
                {riwayatNote.undo && (
                  <button className="linkBtn small" disabled={busy} onClick={() => void batalkan()}>
                    Batalkan
                  </button>
                )}
              </div>
            )}
            {!!riwayatError && <Galat error={riwayatError} />}
            <details className="lipatan riwayatLipat">
              <summary>
                <b>{lihatTersembunyi ? 'Batch yang disembunyikan' : 'Batch sebelumnya'}</b> <span className="muted small">({jobs.length})</span>
              </summary>
              <div className="row" style={{ alignItems: 'center', gap: 8 }}>
                <div className="spacer" style={{ flex: 1 }} />
                {(tersembunyi.size > 0 || lihatTersembunyi) && (
                  <button className="linkBtn small" onClick={() => setLihatTersembunyi((x) => !x)}>
                    {lihatTersembunyi ? '← kembali ke daftar biasa' : `lihat yang disembunyikan (${tersembunyi.size})`}
                  </button>
                )}
              </div>
              {!jobs.length && <div className="muted small">{lihatTersembunyi ? 'Tidak ada batch yang disembunyikan.' : tersembunyi.size ? 'Semua batch lama sedang disembunyikan.' : 'Belum ada batch.'}</div>}
              <div className="tableScroll">
                <table className="list riwayatTable">
                  <thead>
                    <tr>
                      <th>Tanggal</th>
                      <th>Merek</th>
                      <th>Batch</th>
                      <th>Hasil</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map((j) => {
                      const p = projects.find((x) => x.project_id === j.project_id);
                      const merek = brands.find((b) => b.brand_id === (p?.brand_id || defaultBrandId))?.name ?? '–';
                      return (
                        <tr key={`${j.project_id}/${j.job_id}`}>
                          <td data-label="Tanggal">{tanggalRiwayat(j.created_at)}</td>
                          <td data-label="Merek">{merek}</td>
                          <td data-label="Batch">{p?.name ?? j.project_id}</td>
                          <td data-label="Hasil">{j.state === 'siap' ? ketRingkasRiwayat(ringkas[`${j.project_id}/${j.job_id}`]) : '–'}</td>
                          <td data-label="Status">{labelStatusSusun(j)}</td>
                          <td data-label="">
                            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                              <button className="btn small" onClick={() => bukaRiwayat(j)}>
                                Buka
                              </button>
                              {lihatTersembunyi ? (
                                <button className="btn small" disabled={busy} aria-label="Tampilkan lagi" onClick={() => void ubahRiwayat(j.project_id, 'tampil')}>
                                  Tampilkan lagi
                                </button>
                              ) : (
                                <button className="btn small" disabled={busy} aria-label="Sembunyikan" title="Sembunyikan dari daftar ini (bisa ditampilkan lagi)" onClick={() => void ubahRiwayat(j.project_id, 'sembunyi')}>
                                  Sembunyikan
                                </button>
                              )}
                              <button className="btn small" disabled={busy} aria-label="Hapus" title="Pindah ke Sampah (bisa dikembalikan)" onClick={() => void ubahRiwayat(j.project_id, 'hapus')}>
                                🗑 Hapus
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="muted small" style={{ marginTop: 6 }}>
                Satu baris = satu kali Susun. Sembunyikan atau Hapus berlaku untuk seluruh proyek batch itu. Bahan yang sudah dipakai merek ini tetap terhitung terpakai walaupun batch disembunyikan atau dihapus, supaya video baru tidak
                mengulang bahan lama.
              </div>
            </details>
          </section>
        )}
      </div>
    </>
  );
}
