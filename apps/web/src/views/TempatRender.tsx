import { useCallback, useEffect, useState } from 'react';
import type { Api, RenderLokalInfo } from '../api';
import { formatBytes } from '../lib';
import { ErrorNotice } from '../ui';

const INGAT = 'motion.render-di-komputer';
const baca = () => {
  try {
    return localStorage.getItem(INGAT) === '1';
  } catch {
    return false;
  }
};

/**
 * Pilihan tempat render (owner, 23 Des), diingat per browser dan dipakai bersama oleh dialog Render, dialog
 * Varian, dan Batch Remix. `pakai` hanya benar kalau program di komputer pengguna sedang jalan.
 */
export function useTempatRender(api: Api, aktif = true) {
  const [mau, setMau] = useState(baca);
  const [info, setInfo] = useState<RenderLokalInfo | null>(null);
  const muat = useCallback(async () => {
    try {
      setInfo(await api.renderLokal());
    } catch {
      setInfo(null); // server lama / putus: render di server seperti biasa
    }
  }, [api]);
  useEffect(() => {
    if (!aktif || !mau) return;
    void muat();
    const id = setInterval(() => void muat(), 5000);
    return () => clearInterval(id);
  }, [aktif, mau, muat]);
  const pilih = (v: boolean) => {
    setMau(v);
    try {
      localStorage.setItem(INGAT, v ? '1' : '0');
    } catch {
      /* hanya tidak diingat */
    }
  };
  const siap = !!info?.siap;
  return { mau, pilih, info, muat, siap, pakai: mau && siap, /** Dipilih tapi programnya belum jalan: tombol render menunggu. */ tahan: mau && !siap };
}
export type Tempat = ReturnType<typeof useTempatRender>;

export function TempatRender({ api, tempat }: { api: Api; tempat: Tempat }) {
  const { mau, pilih, info, siap, muat } = tempat;
  const [kode, setKode] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [buka, setBuka] = useState(false);
  const jalankan = (f: () => Promise<void>) => {
    setError(null);
    void f().catch(setError);
  };
  const perangkat = info?.perangkat ?? [];
  const panduan = mau && info && (!siap || buka);
  return (
    <div className="card" role="group" aria-label="Tempat render" style={{ marginBottom: 12 }}>
      <div className="row wrap" style={{ gap: 14 }}>
        <b>Render di</b>
        <label className="inline">
          <input type="radio" name="tempat-render" checked={!mau} onChange={() => pilih(false)} /> Server
        </label>
        <label className="inline">
          <input type="radio" name="tempat-render" checked={mau} onChange={() => pilih(true)} /> Komputer ini
        </label>
        {mau && (
          <span className={`badge ${siap ? 'ok' : ''}`} aria-live="polite">
            {siap ? `Siap: ${perangkat.filter((p) => p.aktif).map((p) => p.nama).join(', ')}` : info ? 'Program belum jalan' : 'Memeriksa…'}
          </span>
        )}
        {mau && siap && (
          <button className="btn small" onClick={() => setBuka((b) => !b)}>
            {buka ? 'Tutup' : 'Atur komputer'}
          </button>
        )}
      </div>
      {mau && siap && !buka && <div className="muted small">Kalau programnya ditutup di tengah jalan, render dilanjutkan di server.</div>}
      {panduan && (
        <div className="small" style={{ marginTop: 8 }}>
          {perangkat.length > 0 && !siap && <p>Buka program <b>Motion Render</b> di komputer ini. Halaman ini mengenalinya sendiri.</p>}
          <p className="muted">{perangkat.length ? 'Memasang di komputer lain:' : 'Pasang sekali saja (Windows):'}</p>
          <ol style={{ margin: '4px 0 8px 18px' }}>
            <li>
              {info.program ? (
                <button className="btn small" onClick={() => jalankan(async () => void window.location.assign((await api.renderLokalTautan()).url))}>
                  ⤓ Unduh program ({formatBytes(info.program.size)})
                </button>
              ) : (
                <span>Program belum tersedia di server. Hubungi Owner.</span>
              )}
            </li>
            <li>Klik kanan filenya, pilih “Extract All”, lalu buka <b>Motion Render</b>.</li>
            <li>
              Ketik kode ini di jendela program:{' '}
              {kode ? (
                <b style={{ letterSpacing: 2 }} aria-label="Kode sambung">
                  {kode}
                </b>
              ) : (
                <button className="btn small" onClick={() => jalankan(async () => setKode((await api.renderLokalKode()).kode))}>
                  Buat kode
                </button>
              )}
              {kode && <span className="muted"> berlaku 10 menit, sekali pakai</span>}
            </li>
          </ol>
          {perangkat.length > 0 && (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }} aria-label="Komputer tersambung">
              {perangkat.map((p) => (
                <li key={p.id} className="row" style={{ gap: 8 }}>
                  <span>{p.nama}</span>
                  <span className="muted">{p.aktif ? 'jalan' : 'tidak jalan'}</span>
                  <button
                    className="tiny"
                    aria-label={`Lepas ${p.nama}`}
                    onClick={() =>
                      jalankan(async () => {
                        await api.renderLokalLepas(p.id);
                        await muat();
                      })
                    }
                  >
                    Lepas
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ErrorNotice error={error} />
    </div>
  );
}
