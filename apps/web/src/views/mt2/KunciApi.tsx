import { useCallback, useEffect, useState } from 'react';
import type { ClipboardEvent } from 'react';
import { MT2_SLOT_LABEL } from '../../../../../packages/core/dist/storage/mt2.js';
import type { Api } from '../../api';
import { parseDecimal } from '../../lib';
import type { Mt2SlotAtur, Mt2SlotDaftar, Mt2SlotId, Mt2SlotView } from '../../mt2Api';
import { Galat } from './pieces';
import { rupiah, teksBatasPermintaan, teksHariIni } from './helpers';

export const SLOT_STATUS: Record<Mt2SlotView['status'], { teks: string; kelas: string }> = {
  belum_diisi: { teks: 'belum diisi', kelas: '' },
  belum_dites: { teks: 'belum dites', kelas: 'warn' },
  tersambung: { teks: '✓ tersambung', kelas: 'ok' },
  gagal: { teks: '✕ gagal', kelas: 'bad' },
};
const ASAL_KUNCI: Record<Mt2SlotView['asal_kunci'], string> = { sendiri: 'kunci sendiri', pinjam: 'memakai kunci yang sudah ada di menu lain', tidak_ada: 'belum ada kunci' };
const PENYEDIA_GAMBAR = [
  { id: 'openai', teks: 'OpenAI' },
  { id: 'apimart', teks: 'apimart' },
  { id: '9router', teks: '9router (Codex lokal)' },
];

/** Text shown under a slot title: what the status means in plain words. */
export function ketSlot(s: Mt2SlotView): string {
  const bagian: string[] = [];
  bagian.push(ASAL_KUNCI[s.asal_kunci]);
  if (s.key_hint) bagian.push(`kunci …${s.key_hint.replace(/^…/, '')}`);
  if (s.model) bagian.push(`model ${s.model}`);
  if (s.penyedia && s.slot !== 'penilai') bagian.push(s.penyedia);
  return bagian.join(' · ');
}

function SlotBaris({ api, s, onGanti, readOnly }: { api: Api; s: Mt2SlotView; onGanti: (v: Mt2SlotView) => void; readOnly: boolean }) {
  const label = MT2_SLOT_LABEL[s.slot];
  const [kunci, setKunci] = useState('');
  const [harga, setHarga] = useState(s.harga === null ? '' : String(s.harga));
  const [catatan, setCatatan] = useState(s.catatan ?? '');
  const [sibuk, setSibuk] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    setHarga(s.harga === null ? '' : String(s.harga));
    setCatatan(s.catatan ?? '');
  }, [s.harga, s.catatan]);
  const jalan = async (fn: () => Promise<Mt2SlotView>) => {
    setSibuk(true);
    setError(null);
    try {
      onGanti(await fn());
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setSibuk(false);
    }
  };
  // Paste = save + test at once. The text box is emptied right away: the key never stays on screen.
  const kirim = async (nilai: string) => {
    const k = nilai.trim();
    if (!k) return;
    setKunci('');
    await jalan(() => api.mt2.slotKunci(s.slot, k));
  };
  const tempel = (e: ClipboardEvent<HTMLInputElement>) => {
    const t = e.clipboardData.getData('text').trim();
    if (!t) return;
    e.preventDefault();
    void kirim(t);
  };
  const atur = (a: Mt2SlotAtur) => void jalan(() => api.mt2.slotAtur(s.slot, a));
  const st = SLOT_STATUS[s.status];
  const satuan = s.slot === 'omni' ? 'potongan' : 'gambar';
  const bukanPenilai = s.slot !== 'penilai';
  return (
    <div className="mt2KeyRow" data-slot={s.slot}>
      <div>
        <b>{label.judul}</b>
        <div className="mt2Meta">{label.guna}</div>
        <div className="mt2Meta">{ketSlot(s)}</div>
      </div>
      <div className="mt2KeyMid">
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={`Tempel kunci untuk ${label.judul}`}
          placeholder={s.asal_kunci === 'pinjam' ? 'kosong = pakai kunci yang sudah ada' : s.slot === 'penilai' ? 'kosong = cek mutu cara lokal' : 'tempel kunci di sini, otomatis dites'}
          value={kunci}
          disabled={sibuk || readOnly}
          onChange={(e) => setKunci(e.target.value)}
          onPaste={tempel}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void kirim(kunci);
          }}
        />
        <div className="row wrap" style={{ gap: 6 }}>
          {kunci.trim() && (
            <button className="btn small primary" disabled={sibuk} onClick={() => void kirim(kunci)}>
              Simpan &amp; tes
            </button>
          )}
          {s.status !== 'belum_diisi' && (
            <button className="btn small" disabled={sibuk || readOnly} onClick={() => void jalan(() => api.mt2.slotTes(s.slot))}>
              Tes ulang
            </button>
          )}
          {s.asal_kunci === 'sendiri' && (
            <button className="btn small" disabled={sibuk || readOnly} onClick={() => void jalan(() => api.mt2.slotKunci(s.slot, null))}>
              Hapus kunci
            </button>
          )}
          {bukanPenilai && (
            <label className="mt2Inline">
              Harga per {satuan} (Rp)
              <input
                inputMode="numeric"
                aria-label={`Harga per ${satuan} untuk ${label.judul}`}
                value={harga}
                disabled={sibuk || readOnly}
                onChange={(e) => setHarga(e.target.value)}
                onBlur={() => {
                  const n = parseDecimal(harga);
                  if (harga.trim() === '' ? s.harga !== null : n !== s.harga) {
                    if (harga.trim() !== '' && (n === null || n < 0)) return setError(new Error('Harga harus angka, Rp 0 atau lebih.'));
                    atur({ harga: harga.trim() === '' ? null : n });
                  }
                }}
                style={{ width: 90 }}
              />
            </label>
          )}
        </div>
        {s.slot === 'gpt_image' && s.penyedia === '9router' && <Sembilan s={s} sibuk={sibuk} readOnly={readOnly} atur={atur} />}
        <label className="mt2Inline">
          Catatan
          <input
            aria-label={`Catatan untuk ${label.judul}`}
            value={catatan}
            maxLength={200}
            placeholder="mis. Paket unlimited s/d 24 Des 2026"
            disabled={sibuk || readOnly}
            onChange={(e) => setCatatan(e.target.value)}
            onBlur={() => (catatan.trim() || null) !== s.catatan && atur({ catatan: catatan.trim() || null })}
          />
        </label>
        <Galat error={error} />
      </div>
      <div className="mt2KeyStat">
        <span className={`badge ${st.kelas}`}>{st.teks}</span>
        {s.harga !== null && bukanPenilai && <span className="mt2Meta">± {rupiah(s.harga)} per {satuan}</span>}
        {s.pesan && <span className="mt2Meta">{s.pesan}</span>}
        {s.catatan && <span className="mt2Meta">{s.catatan}</span>}
      </div>
    </div>
  );
}

/**
 * "Motion Transfer — Kunci API": four slots, paste a key → saved sealed + tested at once. Used by the
 * AI menu and by the wizard's ⚙ button (the same component, not a copy).
 */
export function KunciApi({ api, readOnly = false, judulBesar = false, onUbah }: { api: Api; readOnly?: boolean; judulBesar?: boolean; onUbah?: () => void }) {
  const [d, setD] = useState<Mt2SlotDaftar | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [batas, setBatas] = useState('');
  const [batasP, setBatasP] = useState('');
  const [catat, setCatat] = useState<string | null>(null);
  const muat = useCallback(async () => {
    try {
      const r = await api.mt2.slot();
      setD(r);
      setBatas(r.batas_harian === null ? '' : String(r.batas_harian));
      setBatasP(r.batas_permintaan === null ? '' : String(r.batas_permintaan));
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [api]);
  useEffect(() => {
    void muat();
  }, [muat]);
  const ganti = (v: Mt2SlotView) => {
    setD((cur) => (cur ? { ...cur, slot: cur.slot.map((x) => (x.slot === v.slot ? v : x)) } : cur));
    onUbah?.(); // tanda mesin di kepala halaman ikut diperbarui
  };
  const simpanBatas = async () => {
    const n = parseDecimal(batas);
    if (batas.trim() && (n === null || n < 0)) return setError(new Error('Batas biaya harus angka, Rp 0 atau lebih (kosong = tanpa batas).'));
    const np = parseDecimal(batasP);
    if (batasP.trim() && (np === null || np < 0)) return setError(new Error('Batas sekali jalan harus angka, Rp 0 atau lebih (kosong = tanpa batas).'));
    try {
      const r = await api.mt2.slotBatas(batas.trim() ? n : null, batasP.trim() ? np : null);
      setD(r);
      setError(null);
      setCatat('Batas biaya disimpan.');
    } catch (e) {
      setError(e);
    }
  };
  const H = judulBesar ? 'h2' : 'h3';
  return (
    <section className="card mt2Kunci aiSection" aria-label="Motion Transfer — Kunci API">
      <H>⚙ Motion Transfer — Kunci API</H>
      <p className="muted small">Cukup tempel kunci, langsung dites. Kunci disimpan terkunci di server dan tidak pernah ditampilkan utuh lagi.</p>
      <Galat error={error} />
      {catat && (
        <div className="notice ok" role="status">
          {catat}
        </div>
      )}
      {!d && !error && <p className="muted small">Memuat…</p>}
      {d && (
        <>
          <div>
            {(['gpt_image', 'nano_banana', 'omni', 'penilai'] as Mt2SlotId[]).map((id) => {
              const s = d.slot.find((x) => x.slot === id);
              return s ? <SlotBaris key={id} api={api} s={s} onGanti={ganti} readOnly={readOnly} /> : null;
            })}
          </div>
          <details className="mt2Adv">
            <summary className="small">Pengaturan lanjutan (batas biaya, penyedia, model)</summary>
            <div className="mt2AdvBody">
              <label className="mt2Inline">
                Batas biaya per hari (Rp, kosong = tanpa batas)
                <input aria-label="Batas biaya per hari" inputMode="numeric" value={batas} disabled={readOnly} onChange={(e) => setBatas(e.target.value)} style={{ width: 120 }} />
              </label>
              <label className="mt2Inline">
                Batas biaya sekali jalan (Rp, kosong = tanpa batas)
                <input aria-label="Batas biaya sekali jalan" inputMode="numeric" value={batasP} disabled={readOnly} onChange={(e) => setBatasP(e.target.value)} style={{ width: 120 }} />
              </label>
              <button className="btn small" disabled={readOnly} onClick={() => void simpanBatas()}>
                Simpan batas
              </button>
              <span className="mt2Meta">{teksHariIni(d.hari_ini)} · {teksBatasPermintaan(d.batas_permintaan)}</span>
              {d.slot
                .filter((s) => s.slot === 'gpt_image')
                .map((s) => (
                  <label key={s.slot} className="mt2Inline">
                    Penyedia gambar utama
                    <select
                      aria-label="Penyedia GPT Image"
                      value={s.penyedia ?? 'openai'}
                      disabled={readOnly}
                      onChange={(e) =>
                        void api.mt2.slotAtur(s.slot, { penyedia: e.target.value }).then(ganti, setError)
                      }
                    >
                      {PENYEDIA_GAMBAR.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.teks}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              {d.slot
                .filter((s) => s.slot !== 'penilai')
                .map((s) => (
                  <ModelBaris key={s.slot} s={s} readOnly={readOnly} onSimpan={(model) => void api.mt2.slotAtur(s.slot, { model }).then(ganti, setError)} />
                ))}
            </div>
          </details>
        </>
      )}
    </section>
  );
}

/** GPT Image through 9router: the three things the owner fills — address (URL), key (the box above), model name. */
function Sembilan({ s, sibuk, readOnly, atur }: { s: Mt2SlotView; sibuk: boolean; readOnly: boolean; atur: (a: Mt2SlotAtur) => void }) {
  const [alamat, setAlamat] = useState(s.alamat ?? '');
  const [model, setModel] = useState(s.model ?? '');
  useEffect(() => setAlamat(s.alamat ?? ''), [s.alamat]);
  useEffect(() => setModel(s.model ?? ''), [s.model]);
  return (
    <div className="mt2Sembilan" data-penyedia="9router">
      <label className="mt2Inline">
        Alamat 9router (URL)
        <input
          aria-label="Alamat 9router"
          value={alamat}
          placeholder="http://127.0.0.1:20128"
          spellCheck={false}
          disabled={sibuk || readOnly}
          onChange={(e) => setAlamat(e.target.value)}
          onBlur={() => (alamat.trim() || null) !== s.alamat && atur({ alamat: alamat.trim() || null })}
          style={{ width: 220 }}
        />
      </label>
      <label className="mt2Inline">
        Nama model
        <input
          aria-label="Nama model 9router"
          value={model}
          placeholder="cx/gpt-image-2"
          spellCheck={false}
          disabled={sibuk || readOnly}
          onChange={(e) => setModel(e.target.value)}
          onBlur={() => (model.trim() || null) !== s.model && atur({ model: model.trim() || null })}
          style={{ width: 180 }}
        />
      </label>
      <div className="mt2Meta">Kunci API 9router ditempel di kotak kunci di atas. Kalau pakai langganan Codex, isi harga Rp 0 supaya biaya bisa dihitung.</div>
    </div>
  );
}

function ModelBaris({ s, onSimpan, readOnly }: { s: Mt2SlotView; onSimpan: (m: string | null) => void; readOnly: boolean }) {
  const [m, setM] = useState(s.model ?? '');
  useEffect(() => setM(s.model ?? ''), [s.model]);
  return (
    <label className="mt2Inline">
      Model {MT2_SLOT_LABEL[s.slot].judul}
      <input aria-label={`Model ${MT2_SLOT_LABEL[s.slot].judul}`} value={m} disabled={readOnly} onChange={(e) => setM(e.target.value)} onBlur={() => (m.trim() || null) !== s.model && onSimpan(m.trim() || null)} />
    </label>
  );
}
