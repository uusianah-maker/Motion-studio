import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ErrorNotice, Modal } from '../../ui';
import { MT2_NILAI_QC, MT2_NILAI_QC_LABEL } from '../../../../../packages/core/dist/storage/mt2.js';
import type { Mt2Perkiraan, Mt2Putar, Mt2Qc, Mt2Tugas } from '../../mt2Api';
import { PESAN_BELUM_TERSEDIA, belumTersedia, bolehSetuju, pesanTenang, kelasSkor, lebarBar, perkiraanKedaluwarsa, ringkasTugas, STATE_TUGAS, teksHariIni, teksPerkiraan, tugasAktif, warnaNilai } from './helpers';

/** An error notice; a route the server has not built yet shows a friendly "belum tersedia" instead. */
export function Galat({ error }: { error: unknown }) {
  if (!error) return null;
  if (belumTersedia(error))
    return (
      <div className="notice info" role="status" data-belum="1">
        {PESAN_BELUM_TERSEDIA}
      </div>
    );
  // The team reads Indonesian only: the server's message without its technical code ("(PRECONDITION)").
  const pesan = typeof (error as { message?: unknown })?.message === 'string' && (error as { code?: unknown }).code ? (error as { message: string }).message : null;
  if (pesan)
    return (
      <div className="notice err" role="alert">
        {pesan}
      </div>
    );
  return <ErrorNotice error={error} />;
}

/** Loads bytes (picture / clip) with the session header and shows them as a blob URL; freed on change. */
export function useBlobUrl(muat: () => Promise<Blob>, versi: string | number, aktif = true): { url: string | null; gagal: boolean; tipe: string } {
  const [url, setUrl] = useState<string | null>(null);
  const [tipe, setTipe] = useState('');
  const [gagal, setGagal] = useState(false);
  const muatRef = useRef(muat);
  muatRef.current = muat;
  useEffect(() => {
    setGagal(false);
    if (!aktif) {
      setUrl(null);
      return;
    }
    let stale = false;
    let dibuat: string | null = null;
    void muatRef.current().then(
      (b) => {
        if (stale) return;
        dibuat = URL.createObjectURL(b);
        setTipe(b.type);
        setUrl(dibuat);
      },
      () => !stale && setGagal(true),
    );
    return () => {
      stale = true;
      if (dibuat) URL.revokeObjectURL(dibuat);
    };
  }, [versi, aktif]);
  return { url, gagal, tipe };
}

/** A picture served by `api.mt2.*Gambar` (needs the auth header, so it is fetched, not linked). */
export function GambarBlob({ muat, muatAsli, versi, aktif = true, alt, kosong, kelas = 'mt2Img' }: { muat: () => Promise<Blob>; muatAsli?: () => Promise<Blob>; versi: string | number; aktif?: boolean; alt: string; kosong?: ReactNode; kelas?: string }) {
  const { url, gagal } = useBlobUrl(muat, versi, aktif);
  const [buka, setBuka] = useState(false);
  if (url)
    return (
      <>
        <img className={kelas} src={url} alt={alt} />
        {muatAsli && (
          <button type="button" className="mt2Mini mt2Asli" title="Lihat ukuran asli" aria-label={`Lihat ukuran asli: ${alt}`} onClick={() => setBuka(true)}>
            ⤢
          </button>
        )}
        {buka && muatAsli && <LihatAsli muat={muatAsli} versi={versi} alt={alt} onClose={() => setBuka(false)} />}
      </>
    );
  return (
    <div className={`${kelas} mt2ImgKosong`} role="img" aria-label={alt}>
      {gagal ? 'gambar tidak bisa dimuat' : aktif ? 'memuat…' : (kosong ?? 'belum ada')}
    </div>
  );
}

/** The full picture (the screen shows a small preview): to check skin, hair edges and fabric before going on. */
export function LihatAsli({ muat, versi, alt, onClose }: { muat: () => Promise<Blob>; versi: string | number; alt: string; onClose: () => void }) {
  const { url, gagal } = useBlobUrl(muat, versi, true);
  const [ukuran, setUkuran] = useState<{ w: number; h: number } | null>(null);
  const [kb, setKb] = useState<number | null>(null);
  // Click the picture: every pixel at 100% (scroll to look around), click again to fit.
  const [penuh, setPenuh] = useState(false);
  useEffect(() => {
    if (!url) return;
    void fetch(url).then((r) => r.blob()).then((b) => setKb(Math.round(b.size / 1024)), () => undefined);
  }, [url]);
  return (
    <Modal title={`${alt} · ukuran asli`} onClose={onClose}>
      <div className={`mt2AsliBox${penuh ? ' mt2Penuh' : ''}`}>
        {url ? (
          <img className="mt2AsliImg" src={url} alt={`${alt} (ukuran asli)`} title={penuh ? 'Klik untuk muat di layar' : 'Klik untuk lihat 100% (tiap piksel)'} onClick={() => setPenuh((v) => !v)} onLoad={(e) => setUkuran({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
        ) : (
          <div className="mt2ImgKosong mt2AsliImg">{gagal ? 'gambar asli tidak bisa dimuat' : 'memuat ukuran asli… (bisa beberapa detik)'}</div>
        )}
      </div>
      <div className="row wrap mt2Gap">
        <span className="mt2Meta">{ukuran ? `${ukuran.w} × ${ukuran.h} piksel${kb !== null ? ` · ${kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`}` : ''} · ini file yang dipakai mesin · klik gambar untuk ${penuh ? 'muat di layar' : 'zoom 100%'}` : ' '}</span>
        <span className="grow" />
        <button className="btn" onClick={onClose}>
          Tutup
        </button>
      </div>
    </Modal>
  );
}

/**
 * A clip loads only after the team presses play. It streams from a short signed link (22 Des: downloading
 * 7 MB clips whole before the first frame took up to a minute). `versi` changes = a new clip: back to ▶.
 */
export function VideoPutar({ tautan, versi, label }: { tautan: () => Promise<Mt2Putar>; versi: string | number; label: string }) {
  const [v, setV] = useState<Mt2Putar | null>(null);
  const [status, setStatus] = useState<'diam' | 'memuat' | 'gagal'>('diam');
  const giliran = useRef(0);
  useEffect(() => {
    giliran.current++;
    setV(null);
    setStatus('diam');
  }, [versi]);
  const putar = () => {
    const g = ++giliran.current;
    setV(null);
    setStatus('memuat');
    tautan().then(
      (x) => g === giliran.current && setV(x),
      () => g === giliran.current && setStatus('gagal'),
    );
  };
  if (v?.gambar) return <img className="mt2Img" src={v.url} alt={label} />;
  if (v)
    return (
      <video
        className="mt2Img"
        src={v.url}
        controls
        autoPlay
        playsInline
        aria-label={label}
        onError={() => {
          setV(null);
          setStatus('gagal');
        }}
      />
    );
  return (
    <button className="mt2Img mt2ImgKosong mt2Putar" disabled={status === 'memuat'} onClick={putar} aria-label={`Putar ${label}`}>
      {status === 'gagal' ? 'video tidak bisa dimuat · coba lagi' : status === 'memuat' ? 'memuat…' : '▶ putar'}
    </button>
  );
}

/**
 * The cost box before anything paid (PRD §5): "6 variasi × 5 adegan = 30 gambar · ± Rp 39.000" + ✓ Setuju.
 * The server refuses to start without the token this box sends back.
 */
export function PerkiraanBox({ ambil, setuju, labelSetuju, otomatis = false, kunci = '', disabled = false, children, judul = 'Sebelum mulai', onBatal, gulir = false }: { ambil: () => Promise<Mt2Perkiraan>; setuju: (token: string) => Promise<unknown>; labelSetuju: string; otomatis?: boolean; kunci?: string; disabled?: boolean; children?: ReactNode; judul?: string; onBatal?: () => void; gulir?: boolean }) {
  const kotakRef = useRef<HTMLDivElement>(null);
  // A box opened from a button far above (step 5 / 7) lands below the fold: bring it into view when it opens and again when it switches to another item.
  useEffect(() => {
    if (gulir) kotakRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [gulir, kunci]);
  const [p, setP] = useState<Mt2Perkiraan | null>(null);
  const [memuat, setMemuat] = useState(false);
  const [jalan, setJalan] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [kosong, setKosong] = useState<string | null>(null);
  const ambilRef = useRef(ambil);
  ambilRef.current = ambil;
  const hitung = useCallback(async () => {
    setMemuat(true);
    setError(null);
    setKosong(null);
    try {
      setP(await ambilRef.current());
    } catch (e) {
      setP(null);
      // The box recalculates by itself (also right after Setuju). "Nothing left to make" is then a calm note, not a red error.
      const tenang = otomatis ? pesanTenang(e) : null;
      if (tenang) setKosong(tenang);
      else setError(e);
    } finally {
      setMemuat(false);
    }
  }, [otomatis]);
  useEffect(() => {
    setP(null);
    setKosong(null);
    if (otomatis) void hitung();
  }, [otomatis, kunci, hitung]);
  const izin = bolehSetuju(p);
  const kedaluwarsa = !!p && perkiraanKedaluwarsa(p);
  const klikSetuju = async () => {
    if (!p) return;
    setJalan(true);
    setError(null);
    try {
      await setuju(p.token);
      setP(null); // the token is used up
      if (otomatis) void hitung();
    } catch (e) {
      setError(e);
      // Refused because of the cost cap: the cap or today's spending changed since the estimate. Take a fresh one so the box and the refusal agree.
      if (e && typeof e === 'object' && (e as { status?: unknown }).status === 402) {
        try {
          setP(await ambilRef.current());
        } catch {
          setP(null);
        }
      }
    } finally {
      setJalan(false);
    }
  };
  return (
    <div className="mt2Confirm" role="group" aria-label="Perkiraan biaya" ref={kotakRef}>
      <div className="mt2ConfirmMain">
        <div className="mt2Meta">{judul}</div>
        {p ? (
          <>
            <div className="mt2Big" aria-live="polite">
              {teksPerkiraan(p)}
            </div>
            <div className="mt2Meta">
              {teksHariIni(p.hari_ini)}
              {p.catatan ? ` · ${p.catatan}` : ''}
            </div>
          </>
        ) : (
          <div className="mt2Meta" role={kosong ? 'status' : undefined}>
            {memuat ? 'Menghitung perkiraan biaya…' : (kosong ?? 'Biaya dihitung dulu sebelum apa pun dibuat.')}
          </div>
        )}
        {izin.alasan && <div className="mt2Meta mt2Warn">{izin.alasan}</div>}
        <Galat error={error} />
      </div>
      <span className="mt2Spacer" />
      {children}
      {onBatal && (
        <button className="btn small" onClick={onBatal} disabled={jalan}>
          Tutup
        </button>
      )}
      {!p || kedaluwarsa ? (
        <button className="btn" disabled={disabled || memuat} onClick={() => void hitung()}>
          {kedaluwarsa ? '↻ Hitung ulang' : 'Hitung biaya'}
        </button>
      ) : (
        <button className="btn primary" disabled={disabled || jalan || !izin.ok} onClick={() => void klikSetuju()}>
          {jalan ? 'Memulai…' : `✓ ${labelSetuju}`}
        </button>
      )}
    </div>
  );
}

/** Progress list of background tasks with ■ Batalkan. */
export function DaftarTugas({ tugas, judul = 'Proses', onBatalSemua, readOnly = false }: { tugas: Mt2Tugas[]; judul?: string; onBatalSemua?: () => void; readOnly?: boolean }) {
  if (!tugas.length) return null;
  const r = ringkasTugas(tugas);
  const aktif = tugasAktif(tugas);
  const persen = r.total ? Math.round(((r.selesai + r.gagal + r.batal) / r.total) * 100) : 0;
  const tampil = tugas.filter((t) => t.state === 'antre' || t.state === 'jalan' || t.state === 'gagal').slice(0, 8);
  return (
    <div className="mt2Tugas card" role="status" aria-label={judul}>
      <div className="mt2Qrow">
        <b>{judul}</b>
        <span>
          {r.selesai} dari {r.total} selesai{r.jalan ? ` · ${r.jalan} sedang dibuat` : ''}
          {r.antre ? ` · ${r.antre} antre` : ''}
          {r.gagal ? ` · ${r.gagal} gagal` : ''}
          {r.batal ? ` · ${r.batal} dibatalkan` : ''}
        </span>
      </div>
      <div className="bar" aria-label={`Progres ${persen}%`}>
        <span style={{ width: `${persen}%` }} />
      </div>
      {tampil.length > 0 && (
        <ul className="mt2TugasList">
          {tampil.map((t) => (
            <li key={t.tugas_id} className={t.state}>
              {t.label} — {STATE_TUGAS[t.state]}
              {t.alasan ? ` · ${t.alasan}` : ''}
            </li>
          ))}
        </ul>
      )}
      {aktif && onBatalSemua && !readOnly && (
        <button className="btn small" onClick={onBatalSemua} aria-label="Batalkan semua yang sedang berjalan">
          ■ Batalkan
        </button>
      )}
    </div>
  );
}

/** Total + five coloured values + reasons (PRD §6). Never rejects by itself. */
export function SkorQc({ qc }: { qc: Mt2Qc }) {
  return (
    <div className="mt2Skor" data-warna={kelasSkor(qc.total)}>
      <div className="mt2Qrow mt2SkorHead">
        <span className="mt2Meta">{qc.cara === 'lokal+ai' ? 'dinilai lokal + penilai AI' : 'dinilai di PC ini'}</span>
        <span className={`mt2Score ${kelasSkor(qc.total)}`} aria-label={`Skor ${qc.total}`}>
          {qc.total}
        </span>
      </div>
      {MT2_NILAI_QC.map((k) => {
        const n = qc.nilai[k];
        return (
          <div key={k}>
            <div className="mt2Qrow">
              <span>{MT2_NILAI_QC_LABEL[k]}</span>
              <span className={kelasSkor(n)}>{n}</span>
            </div>
            <div className="mt2Bar">
              <i style={{ width: `${lebarBar(n)}%`, background: warnaNilai(n) }} />
            </div>
          </div>
        );
      })}
      {qc.alasan.length > 0 && <div className="mt2Why">⚠ {qc.alasan.join(' · ')}</div>}
    </div>
  );
}

/** Small "file picker button": a hidden input behind a button, resets so the same file can be chosen again. */
export function TombolBerkas({ teks, accept = 'image/*', onPilih, disabled, kecil = true, aria }: { teks: string; accept?: string; onPilih: (f: File) => void; disabled?: boolean; kecil?: boolean; aria?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className={`btn${kecil ? ' small' : ''}`} disabled={disabled} onClick={() => ref.current?.click()} aria-label={aria ?? teks}>
        {teks}
      </button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        hidden
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onPilih(f);
        }}
      />
    </>
  );
}

/** Save a Blob as a file download. */
export function simpanBerkas(blob: Blob, nama: string): void {
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u;
  a.download = nama;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}

/** Copy text (clipboard, or the old textarea trick when the page is not a secure context). */
export async function salinTeks(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Not a secure context / no permission: the old way.
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('Browser menolak menyalin; pilih teks perintah lalu salin manual.');
}

/** Bottom bar of a step: "← Kembali · Langkah n dari 8 · Lanjut →". */
export function Kaki({ nomor, pindah, lanjut, lanjutNonaktif, onLanjut, selesai }: { nomor: number; pindah: (n: number) => void; lanjut?: string; lanjutNonaktif?: boolean; onLanjut?: () => void; selesai?: boolean }) {
  return (
    <div className="mt2Foot">
      {nomor > 1 ? (
        <button className="btn" onClick={() => pindah(nomor - 1)}>
          ← Kembali
        </button>
      ) : (
        <span />
      )}
      <span className="mt2Meta">Langkah {nomor} dari 4</span>
      {lanjut ? (
        <button className="btn primary" disabled={lanjutNonaktif} onClick={onLanjut ?? (() => pindah(nomor + 1))}>
          {lanjut} →
        </button>
      ) : (
        <span className="mt2Meta">{selesai ? 'Selesai 🎉' : ''}</span>
      )}
    </div>
  );
}

/** Calls `fn` every `ms` while `aktif` (the latest `fn` each time; stops on unmount). */
export function useBerkala(fn: () => void | Promise<unknown>, aktif: boolean, ms = 2500): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!aktif) return;
    const t = setInterval(() => void ref.current(), ms);
    return () => clearInterval(t);
  }, [aktif, ms]);
}

/** Project still set to a retired engine (beliapi, 25 Des): nothing new is made with it, one click moves on. */
export function MesinPensiun({ lama, baru, disabled, onGanti }: { lama: string; baru: string; disabled: boolean; onGanti: () => void }) {
  return (
    <div className="notice warn" role="status" data-mesin-pensiun>
      Proyek ini masih memakai {lama}, yang sudah tidak dipakai lagi. Hasil yang sudah jadi tetap aman.{' '}
      <button className="btn small primary" disabled={disabled} onClick={onGanti}>
        Pakai {baru}
      </button>
    </div>
  );
}
