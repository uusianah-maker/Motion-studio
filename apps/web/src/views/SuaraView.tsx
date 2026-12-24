import { useEffect, useMemo, useRef, useState } from 'react';
import { GAYA_LIBRA, GAYA_LIBRA_AWAL, MAKS_KALIMAT_VIDEO, SUARA_BAWAAN, SUARA_LIBRA, SUARA_LIBRA_AWAL, TEMPO_LIBRA, bagiCerita, namaKarakter, namaSuaraLibra, perkiraanSuara, pesanGagal, splitKalimat, voSubtitleOps } from '../../../../packages/core/dist/storage/voText.js';
import type { Api, BrandKit, EditOp, ProjectSummary, Role, TtsGayaInfo, TtsModelId, TtsModelInfo, TtsRequest, TtsView, TtsVoice } from '../api';
import { useSoundPreview } from '../audioPreview';
import { ErrorNotice, useBrandRev, useSessionState } from '../ui';
import { useEngineJob } from './GenerateView';
import { SuaraOwnerPanel } from './SuaraOwnerPanel';

const today = () => new Date().toISOString().slice(0, 10);
const sec = (n: number) => `${n.toFixed(1).replace('.', ',')} dtk`;
const lama = (n: number) => (n < 60 ? `${Math.max(5, Math.round(n / 5) * 5)} detik` : n < 3600 ? `${Math.round(n / 60)} menit` : `${(n / 3600).toFixed(1).replace('.', ',')} jam`);
/** Edits from the browser carry at most 100 operations. */
const OPS_PER_UBAHAN = 100;
const ANDIKA: TtsVoice = { id: 'windows:Andika', nama: 'Microsoft Andika', bahasa: 'id-ID', gender: 'Male', backend: 'windows' };
const GAYA_BAWAAN: TtsGayaInfo[] = [
  { id: 'natural', label: 'Natural (ngobrol biasa)', jeda_ms: 300 },
  { id: 'jualan', label: 'Semangat jualan', jeda_ms: 200 },
  { id: 'ramah', label: 'Ramah & hangat (review)', jeda_ms: 350 },
  { id: 'cerita', label: 'Bercerita (pelan, banyak jeda)', jeda_ms: 500 },
  { id: 'tegas', label: 'Tegas & jelas (promo, harga)', jeda_ms: 250 },
  { id: 'heboh', label: 'Heboh / lebay', jeda_ms: 150 },
];

/** One engine job of a making-run (a long story has several). */
interface Bagian {
  kalimat: string[];
  job_id?: string;
  selesai?: boolean;
  gagal?: string;
  coba: number;
  dikirim?: number;
  lama?: number;
}
/** What was asked for, kept for the tab: a refresh goes on where it was, a redo uses the same settings. */
interface Rencana {
  id: number;
  project_id: string;
  jenis: 'suara' | 'tulis' | 'ubah';
  cara: 'neural' | 'libra' | 'profil' | 'andika';
  /** Which voice's sample ("Dengar contoh") this take becomes. */
  contoh?: string;
  req?: Omit<TtsRequest, 'kalimat'>;
  rekaman?: { media_id: string; version_id: string };
  ubah?: { suara: string; kecepatan: number };
  bagian: Bagian[];
}

/** Per character: a sentence already made with it, for "Dengar contoh" (kept in this browser). */
const KUNCI_CONTOH = 'suara.contoh';
const bacaContoh = (): Record<string, string> => {
  try {
    return (JSON.parse(localStorage.getItem(KUNCI_CONTOH) ?? '{}') as Record<string, string> | null) ?? {};
  } catch {
    return {};
  }
};
const tidakBisaDipakai = `lebih dari ${MAKS_KALIMAT_VIDEO} kalimat: hasilnya tidak bisa dipakai di Video iklan / Batch Remix. Supaya bisa, buat dalam beberapa naskah yang lebih pendek`;

/** Plays one media version through a short-lived stream link. */
function Play({ api, versionId, label }: { api: Api; versionId: string; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    void api.streamUrl(versionId).then((r) => !stale && setUrl(r.url), () => undefined);
    return () => {
      stale = true;
    };
  }, [api, versionId]);
  return url ? <audio controls preload="none" src={url} aria-label={label} style={{ height: 32, maxWidth: '100%' }} /> : <span className="muted small">memuat…</span>;
}

/** A row of big choices (one of them picked). */
function Pilihan({ label, items, value, onChange }: { label: string; items: { id: string; nama: string; mati?: boolean }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div className="svBaris">
      <b className="small">{label}</b>
      <div className="svPilihan" role="radiogroup" aria-label={label}>
        {items.map((i) => (
          <button key={i.id || '-'} type="button" role="radio" aria-checked={value === i.id} className={`svChip${value === i.id ? ' aktif' : ''}`} disabled={i.mati} onClick={() => onChange(i.id)}>
            {i.nama}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * R34 "VO Gen" (owner 16 Nov; KONTRAK-ENGINE §21, §28, §36). Two ways: type the script, or
 * upload a recording (keep its way of speaking, or write it down and have it read in a new style).
 * Character → style → one button. A long story is made in parts and joined into one take; the result
 * goes to Media + Brand → Aset (VO) with its text and timings (subtitles without Whisper).
 */
export function SuaraView({ api, role = 'owner', projects, onOpenProject, onProjectsChanged }: { api: Api; role?: Role; projects: ProjectSummary[]; onOpenProject: (id: string) => void; onProjectsChanged?: () => void }) {
  /** Owner 16 Nov: "Suara saya" — train the owner's own voice (contract §23). */
  const [tab, setTab] = useState<'ketik' | 'rekaman' | 'saya'>('ketik');
  const [brands, setBrands] = useState<BrandKit[]>([]);
  const [brandId, setBrandId] = useState('');
  const [defaultBrand, setDefaultBrand] = useState<string | null>(null);
  const [voices, setVoices] = useState<TtsVoice[] | null>(null);
  const [engineOk, setEngineOk] = useState<boolean | null>(null);
  const [target, setTarget] = useState('new');
  const [teks, setTeks] = useState('');
  const [karakter, setKarakter] = useState('');
  const [kecepatan, setKecepatan] = useState(1);
  const [jeda, setJeda] = useState(300);
  const [rekaman, setRekaman] = useState<File | null>(null);
  const [caraRekaman, setCaraRekaman] = useState<'ikut' | 'baru'>('ikut');
  const [upload, setUpload] = useState<number | null>(null);
  const [models, setModels] = useState<TtsModelInfo[]>([]);
  const [gayaList, setGayaList] = useState<TtsGayaInfo[]>([]);
  const [pembaca, setPembaca] = useState<'auto' | TtsModelId>('auto');
  const [gaya, setGaya] = useState('');
  const [perkuat, setPerkuat] = useState(true);
  /** §38 Libra: pace ('' = biasa), its own voice, and the profile it is turned into ('' = not turned). */
  const [tempo, setTempo] = useState<'' | 'pelan' | 'cepat'>('');
  const [libraSuara, setLibraSuara] = useState<string>(SUARA_LIBRA_AWAL);
  const [ubahKe, setUbahKe] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [rencana, setRencana] = useSessionState<Rencana | null>('suara.rencana', null);
  /** The recording's words, waiting to be corrected ("pakai gaya baru"). */
  const [naskah, setNaskah] = useSessionState<string>('suara.naskahRekaman', '');
  const [result, setResult] = useState<TtsView | null>(null);
  const [ambil, setAmbil] = useState(0);
  /** Redone sentences: no → the new take. */
  const [redo, setRedo] = useState<Record<number, { text: string; job?: { project_id: string; job_id: string }; view?: TtsView }>>({});
  const [placed, setPlaced] = useState<{ project_id: string; subtitle: boolean; ganti: number; langkah: number } | null>(null);
  const [contoh, setContoh] = useState(bacaContoh);
  const sound = useSoundPreview(api);

  const bagian = rencana?.bagian ?? [];
  const gagal = bagian.findIndex((b) => b.gagal);
  const aktif = rencana && gagal < 0 ? bagian.findIndex((b) => !b.selesai) : -1;
  const semuaSelesai = !!rencana && bagian.every((b) => b.selesai);
  const jobAktif = aktif >= 0 ? (bagian[aktif]!.job_id ?? null) : gagal >= 0 ? (bagian[gagal]!.job_id ?? null) : null;
  const { job, log } = useEngineJob(api, jobAktif ? rencana!.project_id : null, jobAktif);

  const ubahBagian = (id: number, i: number, isi: Partial<Bagian>) => setRencana((r) => (r && r.id === id ? { ...r, bagian: r.bagian.map((b, x) => (x === i ? { ...b, ...isi } : b)) } : r));

  // Send the next part to the engine (one at a time, so others' work gets a turn between parts).
  const terkirim = useRef(new Set<string>());
  useEffect(() => {
    if (!rencana || aktif < 0) return;
    const b = rencana.bagian[aktif]!;
    const kunci = `${rencana.id}:${aktif}:${b.coba}`;
    if (b.job_id || terkirim.current.has(kunci)) return;
    terkirim.current.add(kunci);
    const kirim =
      rencana.jenis === 'tulis'
        ? api.engineTulisRekaman(rencana.project_id, rencana.rekaman!)
        : rencana.jenis === 'ubah'
          ? api.engineUbahSuara(rencana.project_id, rencana.rekaman!, rencana.ubah!)
          : api.engineTts(rencana.project_id, { ...rencana.req!, kalimat: b.kalimat, ...(rencana.bagian.length > 1 ? { bagian: true } : {}) });
    void kirim.then(
      (j) => ubahBagian(rencana.id, aktif, { job_id: j.job_id, dikirim: Date.now() }),
      (e: unknown) => ubahBagian(rencana.id, aktif, { gagal: e instanceof Error ? e.message : String(e) }),
    );
  }, [api, rencana, aktif]);

  // The running part finished or failed.
  useEffect(() => {
    if (!rencana || aktif < 0 || !job || job.job_id !== rencana.bagian[aktif]!.job_id) return;
    if (job.state === 'menunggu' || job.state === 'berjalan') return;
    const b = rencana.bagian[aktif]!;
    ubahBagian(rencana.id, aktif, job.state === 'siap' ? { selesai: true, lama: b.dikirim ? (Date.now() - b.dikirim) / 1000 : undefined } : { gagal: job.alasan || 'Mesin gagal membuat suara ini' });
  }, [rencana, aktif, job]);

  // Every part ready → the take (joined when there are several), or the recording's words.
  useEffect(() => {
    if (!rencana || !semuaSelesai) return;
    let stale = false;
    const ids = rencana.bagian.map((b) => b.job_id!);
    const minta = ids.length > 1 ? api.ttsGabung(rencana.project_id, ids) : api.ttsResult(rencana.project_id, ids[0]!);
    void minta.then(
      (v) => {
        if (stale) return;
        if (rencana.jenis !== 'tulis') {
          const siapa = rencana.contoh ?? rencana.req?.suara ?? rencana.ubah?.suara;
          const ref = v.kalimat[0]?.ref;
          if (siapa && ref) {
            const baru = { ...bacaContoh(), [siapa]: ref.version_id };
            setContoh(baru);
            try {
              localStorage.setItem(KUNCI_CONTOH, JSON.stringify(baru));
            } catch {
              /* private window: the sample is only kept until the page closes */
            }
          }
          return setResult(v);
        }
        setNaskah(v.tulisan ?? '');
        setRencana(null);
      },
      (e: unknown) => !stale && setError(e),
    );
    return () => {
      stale = true;
    };
  }, [api, rencana?.id, semuaSelesai, ambil]);

  // Audit 4 Des: re-read when a brand is added / changed in the Brand menu (this page stays open).
  const brandRev = useBrandRev();
  useEffect(() => {
    void api.brands().then((r) => {
      setBrands(r.brands);
      setBrandId((cur) => (cur && r.brands.some((b) => b.brand_id === cur) ? cur : r.default_id || r.brands[0]?.brand_id || ''));
      setDefaultBrand(r.default_id ?? null);
    }, setError);
  }, [api, brandRev]);
  useEffect(() => {
    void api.engineSuara().then((r) => {
      setEngineOk(r.tersedia);
      setVoices(r.suara);
      setModels(r.model ?? []);
      setGayaList(r.gaya ?? []);
    }, setError);
  }, [api]);
  const brand = brands.find((b) => b.brand_id === brandId) ?? null;

  /** Characters = trained profiles; typing may also use the computer's Indonesian voice. */
  const profil = (voices ?? []).filter((v) => v.backend !== 'windows');
  const komputer = voices?.length ? voices.filter((v) => v.backend === 'windows' && v.bahasa.startsWith('id')) : [ANDIKA];
  /** Trained voices are read by Chatterbox (owner, 23 Dec); Andika only when it is not installed or chosen by hand. */
  const hidup = models.find((m) => m.id === 'chatterbox' && m.siap);
  const libraSiap = !!models.find((m) => m.id === 'libra' && m.siap);
  const gayaBaru = tab === 'rekaman' && caraRekaman === 'baru';
  // The reader is picked with the chips; "auto" = what it was before they existed (Chatterbox for a trained voice).
  const otomatis: TtsModelId = profil.length && hidup ? 'chatterbox' : gayaBaru && libraSiap ? 'libra' : 'andika';
  const model: TtsModelId = pembaca === 'auto' || (gayaBaru && pembaca === 'andika') ? otomatis : pembaca;
  const libra = model === 'libra';
  const neural = model !== 'andika';
  const siapModel = !neural || !!models.find((m) => m.id === model)?.siap;
  const daftar = tab === 'rekaman' || model === 'chatterbox' ? profil : libra ? [] : [...profil, ...komputer];
  const suaraDaftar = daftar.some((v) => v.id === karakter) ? karakter : (daftar[0]?.id ?? '');
  /** Libra: the profile it is turned into (always, when a recording is redone) or none = its own voice as it is. */
  const ubahEfektif = tab === 'rekaman' ? (profil.some((v) => v.id === karakter) ? karakter : (profil[0]?.id ?? '')) : profil.some((v) => v.id === ubahKe) ? ubahKe : '';
  const suara = libra ? (tab === 'rekaman' ? ubahEfektif : ubahEfektif || SUARA_BAWAAN) : suaraDaftar;
  const pakaiProfil = !!suara && suara !== SUARA_BAWAAN && !suara.startsWith('windows:');
  const gayaPilihan = gayaList.length ? gayaList.filter((g) => !GAYA_LIBRA.some((l) => l.id === g.id)) : GAYA_BAWAAN;
  const gayaChatterbox = gayaPilihan.some((g) => g.id === gaya) ? gaya : '';
  const gayaLibra = GAYA_LIBRA.some((g) => g.id === gaya) ? gaya : GAYA_LIBRA_AWAL;
  const bisaGaya = pakaiProfil && !!hidup;
  const pilihGaya = (g: string) => {
    setGaya(g);
    if (g && pembaca === 'andika') setPembaca('auto');
    const j = gayaList.find((x) => x.id === g)?.jeda_ms;
    setJeda(j ?? 300);
  };
  const pilihPembaca = (id: TtsModelId) => {
    setPembaca(id);
    // Each reader has its own styles; the pause that came with a style of another reader does not carry over.
    setJeda(id === 'chatterbox' ? (gayaList.find((x) => x.id === gayaChatterbox)?.jeda_ms ?? 300) : 300);
  };

  const naskahDipakai = gayaBaru ? naskah : teks;
  const kalimat = useMemo(() => splitKalimat(naskahDipakai), [naskahDipakai]);
  const potongan = useMemo(() => bagiCerita(kalimat, neural), [kalimat, neural]);
  const cara = libra ? 'libra' : neural ? 'neural' : pakaiProfil ? 'profil' : 'andika';
  const kira = perkiraanSuara(potongan, cara, libra ? 1 : kecepatan, libra && pakaiProfil);
  const terlaluPanjang = potongan.length > 100;

  // Projects of this brand (any feature): the VO can be placed on one right away.
  const usable = projects.filter((p) => !p.error && p.status !== 'archived' && !p.variant && (p.brand_id ?? defaultBrand) === brandId);

  const ensureProject = async () => {
    if (target !== 'new') return target;
    const p = await api.createProject(`Suara ${brand?.name ?? ''} ${today()}`.replace(/\s+/g, ' ').trim(), 'editor');
    const pr = await api.project(p.project_id);
    if (brand && pr.brand_id !== brand.brand_id) await api.updateProject(p.project_id, pr.revision, { brand_id: brand.brand_id });
    setTarget(p.project_id);
    onProjectsChanged?.();
    return p.project_id;
  };
  const tombolTulis = gayaBaru && !naskah.trim();
  const start = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    setRedo({});
    setPlaced(null);
    setRencana(null);
    try {
      const pid = await ensureProject();
      const dasar = { id: Date.now(), project_id: pid };
      if (tab === 'rekaman' && (tombolTulis || caraRekaman === 'ikut')) {
        if (!rekaman) return;
        const up = await api.importFile(rekaman, { kind: 'project', project_id: pid }, setUpload);
        setUpload(null);
        const ref = { media_id: up.media_id, version_id: up.version.version_id };
        setRencana({ ...dasar, jenis: tombolTulis ? 'tulis' : 'ubah', cara: 'profil', rekaman: ref, ...(tombolTulis ? {} : { ubah: { suara, kecepatan } }), bagian: [{ kalimat: [], coba: 0 }] });
        return;
      }
      const req: Omit<TtsRequest, 'kalimat'> = libra
        ? { suara, kecepatan: 1, jeda_ms: jeda, model, gaya: gayaLibra, libra_suara: libraSuara, ...(tempo ? { tempo } : {}) }
        : { suara, kecepatan, jeda_ms: jeda, ...(neural ? { model, gaya: gayaChatterbox || 'natural', perkuat_warna: perkuat } : {}) };
      setRencana({ ...dasar, jenis: 'suara', cara, contoh: libra && !pakaiProfil ? `libra:${libraSuara}` : suara, req, bagian: potongan.map((k) => ({ kalimat: k, coba: 0 })) });
    } catch (e) {
      setUpload(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const cobaLagi = () => {
    if (!rencana || gagal < 0) return;
    setError(null);
    ubahBagian(rencana.id, gagal, { gagal: undefined, job_id: undefined, dikirim: undefined, coba: rencana.bagian[gagal]!.coba + 1 });
  };
  const hentikan = () => {
    if (!rencana || aktif < 0) return;
    const b = rencana.bagian[aktif]!;
    ubahBagian(rencana.id, aktif, { gagal: 'Dihentikan' });
    if (b.job_id) void api.engineCancel(rencana.project_id, b.job_id).catch(setError);
  };
  const redoOne = async (no: number) => {
    const r = redo[no];
    if (!rencana?.req || !r?.text.trim()) return;
    setError(null);
    const pid = rencana.project_id;
    try {
      // Same voice, reader and style as the first time; a new random number so it does not come out the same.
      // Sent as one sentence, so there is exactly one new file to put in its place.
      const j = await api.engineTts(pid, { ...rencana.req, kalimat: [r.text.trim()], bagian: true, seed: Math.floor(Math.random() * 1_000_000) });
      setRedo((x) => ({ ...x, [no]: { ...r, job: { project_id: pid, job_id: j.job_id } } }));
      // Chatterbox takes minutes per sentence (more when the engine queue is busy): wait up to 20 minutes.
      for (let i = 0; i < 800; i++) {
        const s = (await api.engineJob(pid, j.job_id)).job;
        if (s.state === 'siap') {
          const view = await api.ttsResult(pid, j.job_id);
          setRedo((x) => ({ ...x, [no]: { ...x[no]!, view } }));
          return;
        }
        if (s.state !== 'menunggu' && s.state !== 'berjalan') throw new Error(pesanGagal(s.alasan));
        await new Promise((ok) => setTimeout(ok, 1500));
      }
      throw new Error('Kalimat ini masih diproses mesin lebih dari 20 menit. Coba tekan "Buat ulang" lagi nanti.');
    } catch (e) {
      setError(e);
      setRedo((x) => (x[no] ? { ...x, [no]: { text: x[no]!.text } } : x));
    }
  };
  /** Redone sentences whose new take is ready (they replace the original sentence when placed). */
  const pengganti = result ? result.kalimat.filter((k) => redo[k.no]?.view?.kalimat[0]?.ref) : [];
  const menungguUlang = Object.values(redo).some((r) => r.job && !r.view);
  /**
   * Put the take on the project's audio lane + subtitles from its text. Audit 4 Des: with redone
   * sentences, the sentences are placed one by one, each redone one with its new take + text.
   */
  const place = async () => {
    if (!rencana || !result?.gabungan) return;
    setBusy(true);
    setError(null);
    try {
      const pid = rencana.project_id;
      const p = await api.project(pid);
      const at = Math.max(0, ...(p.timeline.tracks.find((t) => t.kind === 'audio')?.clips.map((c) => c.end_ms) ?? [0]));
      const subsFree = !(p.timeline.tracks.find((t) => t.kind === 'subtitle')?.clips.some((c) => c.end_ms > at));
      const ops: EditOp[] = [];
      let subtitle = false;
      const teksLayar = (o: EditOp[]) => {
        if (!subsFree || !o.length) return;
        ops.push(...o);
        subtitle = true;
      };
      if (!pengganti.length) {
        const vo = await api.voIndex(result.gabungan.version_id);
        ops.push({ op: 'add_clip', track_kind: 'audio', media: result.gabungan, start_ms: at, duration_ms: Math.max(100, Math.round(result.total_durasi * 1000)) });
        if (vo) teksLayar(voSubtitleOps(vo, at) as EditOp[]);
      } else {
        let t = at;
        for (const [i, k] of result.kalimat.entries()) {
          const take = redo[k.no]?.view;
          const baru = take?.kalimat[0]?.ref && take.gabungan ? take : null;
          const ref = baru ? baru.gabungan! : k.ref;
          if (!ref) throw new Error(`Kalimat ${k.no} tidak punya file suara. Buat ulang kalimat itu dulu.`);
          const durasi = baru ? baru.total_durasi : k.durasi;
          const dur = Math.max(100, Math.round(durasi * 1000));
          ops.push({ op: 'add_clip', track_kind: 'audio', media: ref, start_ms: t, duration_ms: dur });
          const isi = baru
            ? baru.kalimat.map((x) => ({ teks: x.teks, mulai: x.mulai, akhir: x.akhir, kata: x.kata }))
            : [{ teks: k.teks, mulai: 0, akhir: k.durasi, kata: k.kata }];
          teksLayar(voSubtitleOps({ schema: 'vo-index/1', job_id: result.job_id, teks: k.teks, kalimat: isi }, t) as EditOp[]);
          // Keep the original pause before the next sentence.
          const next = result.kalimat[i + 1];
          t += dur + (next ? Math.max(0, Math.round((next.mulai - k.akhir) * 1000)) : 0);
        }
      }
      let revisi = p.revision;
      let langkah = 0;
      for (let i = 0; i < ops.length; i += OPS_PER_UBAHAN) {
        if (i) revisi = (await api.project(pid)).revision;
        await api.editProject(pid, revisi, ops.slice(i, i + OPS_PER_UBAHAN));
        langkah++;
      }
      setPlaced({ project_id: pid, subtitle, ganti: pengganti.length, langkah });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const running = aktif >= 0;
  const sudahMasuk = !!placed && placed.project_id === rencana?.project_id;
  const namaTujuan = rencana ? (projects.find((p) => p.project_id === rencana.project_id)?.name ?? 'proyek ini') : '';
  const reviewer = role === 'reviewer';
  const selesai = bagian.filter((b) => b.selesai).length;
  // Remaining time: from the parts already made, else the rough estimate.
  const diukur = bagian.filter((b) => b.lama);
  const sisa = rencana && rencana.jenis === 'suara' ? (diukur.length ? (diukur.reduce((n, b) => n + b.lama!, 0) / diukur.length) * (bagian.length - selesai) : perkiraanSuara(bagian.filter((b) => !b.selesai).map((b) => b.kalimat), rencana.cara, rencana.req!.kecepatan, rencana.cara === 'libra' && !!rencana.req!.suara && rencana.req!.suara !== SUARA_BAWAAN).proses) : 0;
  const nomor = (gagal >= 0 ? gagal : Math.max(0, aktif)) + 1;
  const hasilUbah = result?.model === 'ubah_suara';
  const bisaMulai =
    !busy && !running && !reviewer && engineOk !== false && !!brand && !!suara &&
    (tab === 'ketik' ? kalimat.length > 0 && !terlaluPanjang && siapModel : caraRekaman === 'ikut' ? !!rekaman : tombolTulis ? !!rekaman && (!!hidup || libraSiap) : kalimat.length > 0 && !terlaluPanjang && siapModel && neural);

  const dipilih = daftar.find((v) => v.id === suara);
  const pilihKarakter = dipilih && (
    <>
      <Pilihan label={tab === 'rekaman' ? 'Jadikan suara' : 'Pilih suara'} value={suara} onChange={setKarakter} items={daftar.map((v) => ({ id: v.id, nama: namaKarakter(v) }))} />
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <button type="button" className="btn small" disabled={!contoh[suara]} aria-pressed={sound.playing === contoh[suara]} onClick={() => sound.toggle(contoh[suara]!)}>
          {contoh[suara] && sound.playing === contoh[suara] ? '■ Berhenti' : `▶ Dengar contoh ${namaKarakter(dipilih)}`}
        </button>
        {!contoh[suara] && <span className="muted small">Contohnya muncul setelah suara ini sekali dipakai.</span>}
      </div>
    </>
  );
  const pilihanGaya = (
    <>
      <Pilihan
        label="Pilih gaya"
        value={gayaBaru ? gayaChatterbox || 'natural' : bisaGaya && neural ? gayaChatterbox || 'natural' : ''}
        onChange={pilihGaya}
        items={[...(gayaBaru ? [] : [{ id: '', nama: 'Biasa (cepat)' }]), ...gayaPilihan.map((g) => ({ id: g.id, nama: g.label, mati: !bisaGaya }))]}
      />
      {!bisaGaya && <div className="muted small">{!pakaiProfil ? 'Gaya bicara hanya untuk suara karakter (Ayu / Grace / Julia).' : 'Pembaca yang bisa bergaya belum terpasang di server ini.'}</div>}
    </>
  );
  const pilihPembacaChip = (
    <>
      <Pilihan
        label="Pilih pembaca"
        value={model}
        onChange={(id) => pilihPembaca(id as TtsModelId)}
        items={[
          { id: 'libra', nama: 'Libra (cepat, 12 gaya)', mati: !libraSiap },
          { id: 'chatterbox', nama: 'Chatterbox', mati: !hidup },
          { id: 'andika', nama: 'Suara komputer', mati: gayaBaru },
        ]}
      />
      {models.length > 0 && !libraSiap && <div className="muted small">Libra belum terpasang di server ini.</div>}
      {model === 'chatterbox' && !!voices && !profil.length && <div className="notice warn small">Chatterbox membacakan dengan suara karakter (Ayu / Grace / Julia), dan belum ada yang siap. Latih dulu di "Suara saya", atau pilih Libra.</div>}
    </>
  );
  const contohLibra = contoh[suara === SUARA_BAWAAN ? `libra:${libraSuara}` : suara];
  const ketGaya = GAYA_LIBRA.find((g) => g.id === gayaLibra)?.ket ?? '';
  const pilihanLibra = (
    <>
      <Pilihan label="Suara bawaan Libra" value={libraSuara} onChange={setLibraSuara} items={SUARA_LIBRA.map((id) => ({ id, nama: namaSuaraLibra(id) }))} />
      {tab === 'ketik' && (
        <>
          <Pilihan label="Ubah jadi suara" value={ubahEfektif} onChange={setUbahKe} items={[{ id: '', nama: 'Tanpa diubah (suara bawaan)' }, ...profil.map((v) => ({ id: v.id, nama: namaKarakter(v) }))]} />
          <div className="muted small">{ubahEfektif ? 'Hasil bacaan Libra diubah warnanya jadi suara karakter ini (lebih lama, tambah sekitar 1 menit per bagian).' : 'Libra dipakai apa adanya, tanpa diubah jadi suara karakter.'}</div>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <button type="button" className="btn small" disabled={!contohLibra} aria-pressed={sound.playing === contohLibra} onClick={() => sound.toggle(contohLibra!)}>
              {contohLibra && sound.playing === contohLibra ? '■ Berhenti' : '▶ Dengar contoh suara ini'}
            </button>
            {!contohLibra && <span className="muted small">Contohnya muncul setelah suara ini sekali dipakai.</span>}
          </div>
        </>
      )}
      <Pilihan label="Gaya bicara" value={gayaLibra} onChange={setGaya} items={GAYA_LIBRA.map((g) => ({ id: g.id, nama: g.label }))} />
      <div className="muted small" aria-label="Keterangan gaya">{ketGaya}</div>
      <Pilihan label="Kecepatan bicara" value={tempo} onChange={(v) => setTempo(v as '' | 'pelan' | 'cepat')} items={TEMPO_LIBRA.map((t) => ({ id: t.id, nama: t.label }))} />
    </>
  );
  const geserKecepatan = (
    <label className="inspFull">
      Kecepatan {kecepatan.toFixed(2).replace('.', ',')}×
      <input type="range" aria-label="Kecepatan bicara" min={0.5} max={2} step={0.05} value={kecepatan} onChange={(e) => setKecepatan(Number(e.target.value))} />
    </label>
  );
  const ringkasan = kalimat.length > 0 && (
    <div className="muted small" aria-label="Perkiraan">
      {kalimat.length} kalimat · ± {lama(kira.suara)} suara{potongan.length > 1 ? ` · dibuat dalam ${potongan.length} bagian lalu disambung` : ''} · {`selesai dalam ± ${lama(kira.proses)} (perkiraan kasar)`}
      {terlaluPanjang ? ' — terlalu panjang, bagi naskahnya jadi dua' : ''}
      {kalimat.length > MAKS_KALIMAT_VIDEO ? ` — ${tidakBisaDipakai}` : ''}
    </div>
  );
  const lanjutan = (
    <details className="rincian">
      <summary>Pengaturan lanjutan (jeda antar kalimat{model === 'chatterbox' ? ', perkuat warna' : ''})</summary>
      <div className="inspGrid">
        <label>
          Jeda antar kalimat (ms)
          <input aria-label="Jeda antar kalimat (ms)" type="number" min={0} max={3000} step={50} value={jeda} onChange={(e) => setJeda(Math.max(0, Math.min(3000, Number(e.target.value) || 0)))} />
        </label>
      </div>
      {model === 'chatterbox' && (
        <label className="inline">
          <input type="checkbox" aria-label="Perkuat warna suara" checked={perkuat} onChange={(e) => setPerkuat(e.target.checked)} /> Perkuat warna suara (lebih mirip, sedikit lebih lama)
        </label>
      )}
      <div className="muted small">Pelafalan brand: {brand?.pelafalan?.length ? brand.pelafalan.map((p) => `${p.tulisan} → ${p.ucapan}`).join(' · ') : 'belum ada'} (atur di Brand → C). Angka, harga, persen, dan ukuran sudah dibacakan otomatis.</div>
    </details>
  );

  return (
    <>
      <header className="top">
        <h1>VO Gen</h1>
        <div className="spacer" />
        <span className="muted small hideNarrow">VO Gen = pembuat voice over. Tulis atau rekam → pilih suara → satu tombol. Hasilnya tersimpan di Aset (VO) dan bisa dipakai di video</span>
      </header>
      <div className="svTabs" role="tablist" aria-label="Bagian suara">
        <button type="button" role="tab" aria-selected={tab === 'ketik'} className={`svTab${tab === 'ketik' ? ' aktif' : ''}`} onClick={() => setTab('ketik')}>
          ⌨️ Ketik jadi suara
        </button>
        <button type="button" role="tab" aria-selected={tab === 'rekaman'} className={`svTab${tab === 'rekaman' ? ' aktif' : ''}`} onClick={() => setTab('rekaman')}>
          🎙️ Ubah rekaman saya
        </button>
        <button type="button" role="tab" aria-selected={tab === 'saya'} className={`btn small svSaya${tab === 'saya' ? ' primary' : ''}`} title="Latih suara (khusus pemilik)" onClick={() => setTab('saya')}>
          Suara saya
        </button>
      </div>
      {tab === 'saya' ? (
        <SuaraOwnerPanel api={api} role={role} projects={projects} onProjectsChanged={onProjectsChanged} />
      ) : (
        <div className="body enginePage">
          {error ? <ErrorNotice error={error} /> : null}
          {engineOk === false && <div className="notice warn">Mesin belum terpasang di server ini, jadi suara belum bisa dibuat.</div>}
          {reviewer && <div className="notice info">Peran Reviewer hanya melihat. Pembuatan suara oleh Editor / Owner.</div>}
          <section className="card svKartu" aria-label="Teks dan suara">
            <div className="inspGrid">
              <label>
                Brand
                <select
                  aria-label="Brand"
                  value={brandId}
                  onChange={(e) => {
                    setBrandId(e.target.value);
                    // Audit 4 Des: a project of the old brand must not stay picked (the voice went to the wrong brand).
                    setTarget('new');
                  }}
                >
                  {brands.map((b) => (
                    <option key={b.brand_id} value={b.brand_id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Proyek tujuan
                <select aria-label="Proyek tujuan" value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="new">＋ Proyek baru</option>
                  {usable.map((p) => (
                    <option key={p.project_id} value={p.project_id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {tab === 'ketik' ? (
              <>
                <label className="inspFull">
                  Tulis naskah
                  <textarea aria-label="Teks yang diucapkan" rows={6} style={{ width: '100%' }} maxLength={20000} value={teks} onChange={(e) => setTeks(e.target.value)} placeholder="Halo kak, ini Loose Pants dari Aysilla. Bahannya adem, harganya cuma 99rb! Cek keranjang kuning sekarang." />
                </label>
                {ringkasan}
                {pilihPembacaChip}
                {libra ? (
                  pilihanLibra
                ) : (
                  <>
                    {pilihKarakter}
                    {pilihanGaya}
                    {geserKecepatan}
                  </>
                )}
                {lanjutan}
              </>
            ) : (
              <>
                <label className="inspFull">
                  Unggah rekaman (dari HP, maks 10 menit)
                  <input
                    aria-label="Rekaman VO"
                    type="file"
                    accept="audio/*,video/*"
                    onChange={(e) => {
                      setRekaman(e.target.files?.[0] ?? null);
                      setNaskah('');
                    }}
                  />
                </label>
                {upload !== null && <div className="muted small">Mengunggah {Math.round(upload * 100)}%…</div>}
                {pilihKarakter}
                <Pilihan
                  label="Cara bicara"
                  value={caraRekaman}
                  onChange={(v) => setCaraRekaman(v as 'ikut' | 'baru')}
                  items={[
                    { id: 'ikut', nama: 'Ikuti rekaman saya' },
                    { id: 'baru', nama: 'Pakai gaya baru' },
                  ]}
                />
                {caraRekaman === 'ikut' ? (
                  <>
                    <div className="muted small">Hanya warna suaranya yang berubah. Nada dan jeda tetap seperti rekaman. Tulisannya ikut dibuat otomatis, jadi bisa dipakai di video.</div>
                    {geserKecepatan}
                  </>
                ) : (
                  <>
                    <div className="muted small">Isi rekaman ditulis dulu, Anda betulkan, lalu dibacakan ulang oleh karakter dengan gaya pilihan. Lebih lama, dan jeda asli rekaman tidak ikut.</div>
                    {!hidup && !libraSiap && <div className="notice warn">Pembaca yang bisa bergaya belum terpasang di server ini, jadi cara ini belum bisa dipakai.</div>}
                    {naskah.trim() || !tombolTulis ? (
                      <>
                        <label className="inspFull">
                          Tulisan dari rekaman — betulkan bila ada yang salah
                          <textarea aria-label="Tulisan dari rekaman" rows={6} style={{ width: '100%' }} maxLength={20000} value={naskah} onChange={(e) => setNaskah(e.target.value)} />
                        </label>
                        {ringkasan}
                        {pilihPembacaChip}
                        {libra ? (
                          pilihanLibra
                        ) : (
                          <>
                            {pilihanGaya}
                            {geserKecepatan}
                          </>
                        )}
                        {lanjutan}
                      </>
                    ) : null}
                  </>
                )}
              </>
            )}
            <button className="btn primary svUtama" disabled={!bisaMulai} onClick={() => void start()}>
              {tab === 'ketik' ? '🔊 Buat suara' : caraRekaman === 'ikut' ? '🔁 Ubah suara' : tombolTulis ? '📝 Tulis isi rekaman' : '🔊 Buat suara'}
            </button>
            {voices && !profil.length && tab === 'rekaman' && <div className="notice warn">Belum ada suara karakter yang siap. Latih dulu di "Suara saya".</div>}
          </section>
          {rencana && !semuaSelesai && (
            <div className={`notice ${gagal >= 0 ? 'warn' : 'info'}`} role="status" aria-label="Status suara" data-state={gagal >= 0 ? 'gagal' : (job?.state ?? 'menunggu')}>
              {bagian.length > 1 && <progress max={bagian.length} value={selesai + (job?.state === 'berjalan' ? job.persen / 100 : 0)} style={{ width: '100%' }} />}
              <div>
                {bagian.length > 1 ? `Bagian ${nomor} dari ${bagian.length} · ` : ''}
                {gagal >= 0
                  ? `belum jadi: ${bagian[gagal]!.gagal === 'Dihentikan' ? 'Dihentikan' : pesanGagal(bagian[gagal]!.gagal)}`
                  : job?.state === 'berjalan'
                    ? `${rencana.jenis === 'tulis' ? 'sedang menulis isi rekaman' : 'sedang dibuat'} ${job.persen}%`
                    : 'menunggu giliran'}
                {gagal < 0 && sisa > 0 ? ` · sisa ± ${lama(sisa)}` : ''}
              </div>
              {bagian.length > 1 && <div className="muted small">Biarkan halaman ini tetap terbuka sampai semua bagian jadi.{gagal >= 0 ? ` ${selesai} bagian yang sudah jadi tidak diulang.` : ''}</div>}
              <div className="row wrap" style={{ gap: 8 }}>
                {gagal >= 0 ? (
                  <>
                    <button className="btn small primary" disabled={reviewer} onClick={cobaLagi}>
                      Coba lagi{bagian.length > 1 ? ` bagian ${nomor}` : ''}
                    </button>
                    <button className="btn small" onClick={() => setRencana(null)}>
                      Tutup
                    </button>
                  </>
                ) : (
                  <button className="btn small" disabled={reviewer} onClick={hentikan}>
                    Hentikan
                  </button>
                )}
              </div>
              {log && gagal >= 0 ? (
                <details>
                  <summary className="small">Rincian untuk pemilik</summary>
                  <pre className="small">{log}</pre>
                </details>
              ) : null}
            </div>
          )}
          {semuaSelesai && !result && rencana && (
            <div className="notice info" role="status" aria-label="Status suara" data-state={error ? 'gagal' : 'berjalan'}>
              {error ? (
                <button className="btn small" onClick={() => (setError(null), setAmbil((n) => n + 1))}>
                  Coba ambil hasilnya lagi
                </button>
              ) : bagian.length > 1 ? (
                'Menyambung semua bagian…'
              ) : (
                'Mengambil hasil…'
              )}
            </div>
          )}
          {result && rencana && (
            <section className="card" aria-label="Hasil suara">
              <b>Hasil · {sec(result.total_durasi)}</b>
              {result.peringatan ? (
                <div className="notice warn small">{result.peringatan}</div>
              ) : (
                <div className="muted small">Tersimpan di Media dan Brand → Aset (VO){result.aset_id ? ` sebagai "${result.aset_id}"` : ''}. Tulisan &amp; waktu tiap kata ikut, jadi subtitle bisa langsung dibuat.</div>
              )}
              {result.kalimat.length > MAKS_KALIMAT_VIDEO && <div className="notice warn small">Suara ini {tidakBisaDipakai}.</div>}
              {result.gabungan && <Play api={api} versionId={result.gabungan.version_id} label="Dengar suara lengkap" />}
              {rencana.cara === 'andika' && !hasilUbah && <div className="muted small">Suara komputer selalu membaca dengan cara yang sama; ubah tulisannya supaya hasil "Buat ulang" berbeda.</div>}
              <table className="small" aria-label="Kalimat suara">
                <tbody>
                  {result.kalimat.map((k) => {
                    const r = redo[k.no];
                    return (
                      <tr key={k.no}>
                        <td>{k.no}</td>
                        <td style={{ minWidth: 220 }}>
                          {r ? <input aria-label={`Teks ulang kalimat ${k.no}`} value={r.text} onChange={(e) => setRedo((x) => ({ ...x, [k.no]: { text: e.target.value } }))} /> : k.teks}
                          {r?.view?.gabungan && (
                            <div className="small">
                              Pengganti: <Play api={api} versionId={r.view.gabungan.version_id} label={`Dengar pengganti kalimat ${k.no}`} />
                            </div>
                          )}
                        </td>
                        <td>{sec(k.durasi)}</td>
                        <td>{k.ref && <Play api={api} versionId={k.ref.version_id} label={`Dengar kalimat ${k.no}`} />}</td>
                        <td>
                          {hasilUbah ? null : !r ? (
                            <button className="btn small" disabled={reviewer} onClick={() => setRedo((x) => ({ ...x, [k.no]: { text: k.teks } }))}>
                              Ulang
                            </button>
                          ) : (
                            <button className="btn small" disabled={reviewer || !!(r.job && !r.view)} onClick={() => void redoOne(k.no)}>
                              {r.job && !r.view ? 'Membuat…' : '🔊 Buat ulang'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {pengganti.length > 0 && !sudahMasuk && <div className="muted small">{pengganti.length} kalimat pengganti ikut dipakai saat ditambahkan.</div>}
              {menungguUlang && <div className="muted small">Tunggu kalimat yang sedang dibuat ulang selesai dulu.</div>}
              <div className="row" style={{ gap: 8 }}>
                <button className="btn primary" disabled={busy || reviewer || !result.gabungan || sudahMasuk || menungguUlang} onClick={() => void place()}>
                  {sudahMasuk ? '✓ Sudah ditambahkan' : `＋ Tambah ke linimasa "${namaTujuan}" (suara${result.kalimat.some((k) => k.teks) ? ' + subtitle dari teks' : ''})`}
                </button>
                {placed && (
                  <button className="btn" onClick={() => onOpenProject(placed.project_id)}>
                    Buka di Edit →
                  </button>
                )}
              </div>
              {placed && (
                <div className="notice ok small">
                  {placed.subtitle ? 'Suara + subtitle masuk ke proyek' : result.kalimat.some((k) => k.teks) ? 'Suara masuk ke proyek. Subtitle tidak ditambahkan karena proyek sudah punya subtitle di bagian itu; buat atau ganti di Edit' : 'Suara masuk ke proyek, tanpa subtitle (tulisannya tidak ada)'}
                  {placed.ganti ? ` (${placed.ganti} kalimat memakai suara pengganti)` : ''} — bisa dibatalkan dengan {placed.langkah > 1 ? `${placed.langkah} kali` : 'satu kali'} undo.
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </>
  );
}
