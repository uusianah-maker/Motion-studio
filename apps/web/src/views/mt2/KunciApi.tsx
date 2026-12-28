import { Fragment, useCallback, useEffect, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { MT2_MAKS_CADANGAN, MT2_SLOT_LABEL, MT2_SLOT_TAMPIL } from '../../../../../packages/core/dist/storage/mt2.js';
import type { Api } from '../../api';
import type { Mt2CadanganAtur, Mt2CadanganBaru, Mt2KunciCadangan, Mt2SlotAtur, Mt2SlotDaftar, Mt2SlotView } from '../../mt2Api';
import { Galat } from './pieces';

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

export function SlotBaris({ api, s, onGanti, readOnly }: { api: Api; s: Mt2SlotView; onGanti: (v: Mt2SlotView) => void; readOnly: boolean }) {
  const label = MT2_SLOT_LABEL[s.slot];
  const [kunci, setKunci] = useState('');
  const [catatan, setCatatan] = useState(s.catatan ?? '');
  const [sibuk, setSibuk] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    setCatatan(s.catatan ?? '');
  }, [s.catatan]);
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
  return (
    <div className="mt2KeyRow" data-slot={s.slot}>
      <div>
        <b>{label.judul}</b>
        <div className="mt2Meta">{label.guna}</div>
        <div className="mt2Meta">{ketSlot(s)}</div>
      </div>
      <div className="mt2KeyMid">
        {s.slot === 'gpt_image' && (
          <label className="mt2Inline">
            Penyedia
            <select aria-label="Penyedia GPT Image" value={s.penyedia ?? 'openai'} disabled={sibuk || readOnly} onChange={(e) => atur({ penyedia: e.target.value })}>
              {PENYEDIA_GAMBAR.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.teks}
                </option>
              ))}
            </select>
          </label>
        )}
        {(s.slot === 'nano_9router' || (s.slot === 'gpt_image' && s.penyedia === '9router')) && <Sembilan s={s} sibuk={sibuk} readOnly={readOnly} atur={atur} />}
        {s.slot === 'motion_control' && <AlamatMc s={s} sibuk={sibuk} readOnly={readOnly} atur={atur} />}
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={`Tempel kunci untuk ${label.judul}`}
          placeholder={s.slot === 'nano_9router' ? (s.asal_kunci === 'pinjam' ? 'kosong = pakai kunci 9router yang sudah ada' : 'tempel kunci API 9router di sini, otomatis dites') : s.penyedia === '9router' && s.slot === 'gpt_image' ? 'tempel kunci API 9router di sini, otomatis dites' : s.slot === 'motion_control' ? 'tempel kunci Motion Control (sk_…) di sini, otomatis dites' : s.asal_kunci === 'pinjam' ? 'kosong = pakai kunci yang sudah ada' : s.slot === 'penilai' ? 'kosong = cek mutu cara lokal' : 'tempel kunci di sini, otomatis dites'}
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
        </div>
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
        {s.pesan && <span className="mt2Meta">{s.pesan}</span>}
        {s.catatan && <span className="mt2Meta">{s.catatan}</span>}
      </div>
    </div>
  );
}

/** New-spare form: address and model start as the main GPT Image ones when that one is 9router. */
export interface FormCadangan {
  /** null = a new spare, else the spare being changed. */
  id: string | null;
  nama: string;
  alamat: string;
  model: string;
}
export function formCadangan(utama: Mt2SlotView | undefined): FormCadangan {
  const u = utama?.penyedia === '9router' ? utama : undefined;
  // The server refuses a model without "provider/"; empty = its default.
  return { id: null, nama: '', alamat: u?.alamat ?? '', model: u?.model?.includes('/') ? u.model : '' };
}
const isiAtauKosong = (t: string) => t.trim() || null;
export const cadanganDariForm = (f: FormCadangan, kunci: string): Mt2CadanganBaru => ({ nama: isiAtauKosong(f.nama), api_key: kunci.trim(), alamat: isiAtauKosong(f.alamat), model: isiAtauKosong(f.model) });
/** Only what really changed; an empty key keeps the stored one. */
export function ubahanCadangan(c: Mt2KunciCadangan, f: FormCadangan, kunci: string): Mt2CadanganAtur {
  return {
    ...(f.nama.trim() !== c.nama ? { nama: f.nama.trim() } : {}),
    ...(kunci.trim() ? { api_key: kunci.trim() } : {}),
    ...(f.alamat.trim() !== c.alamat ? { alamat: isiAtauKosong(f.alamat) } : {}),
    ...(f.model.trim() !== c.model ? { model: isiAtauKosong(f.model) } : {}),
  };
}

/** Spare 9router keys behind GPT Image, tried from the top when the main key is refused. */
export function KunciCadangan({ api, daftar, utama, readOnly, onDaftar }: { api: Api; daftar: Mt2KunciCadangan[]; utama: Mt2SlotView | undefined; readOnly: boolean; onDaftar: (d: Mt2SlotDaftar) => void }) {
  const [form, setForm] = useState<FormCadangan | null>(null);
  const [kunci, setKunci] = useState('');
  const [yakin, setYakin] = useState<string | null>(null);
  // One change at a time: every answer carries the whole list.
  const [sibuk, setSibuk] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const jalan = async (fn: () => Promise<Mt2SlotDaftar>) => {
    setSibuk(true);
    setError(null);
    try {
      onDaftar(await fn());
      return true;
    } catch (e) {
      setError(e);
      // The key may be saved although its answer never arrived: show what the server really has.
      await api.mt2.slot().then(onDaftar, () => undefined);
      return false;
    } finally {
      setSibuk(false);
    }
  };
  const atur = (id: string, a: Mt2CadanganAtur) => void jalan(() => api.mt2.cadanganAtur(id, a));
  const tutup = () => {
    setForm(null);
    setKunci('');
  };
  const diubah = form?.id ? daftar.find((c) => c.id === form.id) : undefined;
  const bisaSimpan = !!form && !sibuk && !readOnly && (form.id ? !!diubah : !!kunci.trim());
  const simpan = async () => {
    if (!form || !bisaSimpan) return;
    const k = kunci;
    setKunci('');
    if (await jalan(() => (diubah ? api.mt2.cadanganAtur(diubah.id, ubahanCadangan(diubah, form, k)) : api.mt2.cadanganBaru(cadanganDariForm(form, k))))) setForm(null);
  };
  const enter = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') void simpan();
  };
  const mati = sibuk || readOnly;
  const penuh = daftar.length >= MT2_MAKS_CADANGAN;
  return (
    <div className="mt2Cadangan" role="group" aria-label="Kunci 9router cadangan">
      <b>Kunci 9router cadangan</b>
      <div className="mt2Meta">Kalau kunci utama ditolak atau jatahnya habis, sistem pindah sendiri ke kunci di bawah ini, dari atas ke bawah.</div>
      <div className="mt2Meta">Kunci dari 9router yang sama biasanya memakai akun yang sama di belakangnya, jadi cadangan paling berguna kalau dari 9router lain.</div>
      {daftar.map((c, i) => {
        const nama = c.nama || 'Tanpa nama';
        const sebut = `kunci cadangan ${i + 1} (${nama})`;
        const st = SLOT_STATUS[c.status];
        return (
          <div className="mt2CadBaris" key={c.id} data-cadangan={c.id}>
            <b>{i + 1}.</b>
            <div className="mt2CadIsi">
              <b>{nama}</b>
              <div className="mt2Meta">
                …{c.key_hint.replace(/^…/, '')} · {c.alamat} · {c.model}
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                <span className={`badge ${st.kelas}`}>{st.teks}</span>
                {!c.aktif && <span className="badge">dimatikan</span>}
                {c.pesan && <span className="mt2Meta">{c.pesan}</span>}
              </div>
            </div>
            <div className="row wrap" style={{ gap: 6 }}>
              <button type="button" className="btn small" aria-label={`Naik: ${sebut}`} disabled={mati || i === 0} onClick={() => atur(c.id, { geser: 'naik' })}>
                Naik
              </button>
              <button type="button" className="btn small" aria-label={`Turun: ${sebut}`} disabled={mati || i === daftar.length - 1} onClick={() => atur(c.id, { geser: 'turun' })}>
                Turun
              </button>
              <button type="button" className="btn small" aria-label={`Tes ulang: ${sebut}`} disabled={mati} onClick={() => void jalan(() => api.mt2.cadanganTes(c.id))}>
                Tes ulang
              </button>
              <button
                type="button"
                className="btn small"
                aria-label={`Ubah: ${sebut}`}
                disabled={mati}
                onClick={() => {
                  setKunci('');
                  setForm({ id: c.id, nama: c.nama, alamat: c.alamat, model: c.model });
                }}
              >
                Ubah
              </button>
              <button type="button" className="btn small" aria-label={`${c.aktif ? 'Matikan' : 'Nyalakan'}: ${sebut}`} disabled={mati} onClick={() => atur(c.id, { aktif: !c.aktif })}>
                {c.aktif ? 'Matikan' : 'Nyalakan'}
              </button>
              {yakin === c.id ? (
                <>
                  <button
                    type="button"
                    className="btn small"
                    aria-label={`Ya, hapus: ${sebut}`}
                    disabled={mati}
                    onClick={() => {
                      setYakin(null);
                      void jalan(() => api.mt2.cadanganHapus(c.id));
                    }}
                  >
                    Ya, hapus
                  </button>
                  <button type="button" className="btn small" aria-label={`Batal hapus: ${sebut}`} onClick={() => setYakin(null)}>
                    Batal
                  </button>
                </>
              ) : (
                <button type="button" className="btn small" aria-label={`Hapus: ${sebut}`} disabled={mati} onClick={() => setYakin(c.id)}>
                  Hapus
                </button>
              )}
            </div>
          </div>
        );
      })}
      <Galat error={error} />
      {form && !readOnly ? (
        // Not a <form>: browsers would treat name + password as a sign-in and fill or save it.
        <div className="mt2CadForm" role="group" aria-label={form.id ? 'Ubah kunci 9router' : 'Tambah kunci 9router'} onKeyDown={enter}>
          <b>{form.id ? `Ubah ${diubah?.nama ?? 'kunci'}` : 'Tambah kunci 9router'}</b>
          <label className="mt2Inline">
            Nama (boleh kosong)
            <input aria-label="Nama kunci cadangan" autoComplete="off" maxLength={60} value={form.nama} disabled={sibuk} onChange={(e) => setForm({ ...form, nama: e.target.value })} />
          </label>
          <label className="mt2Inline">
            {form.id ? 'Kunci baru (kosong = tetap yang lama)' : 'Kunci'}
            <input type="password" autoComplete="new-password" spellCheck={false} aria-label="Kunci 9router cadangan baru" value={kunci} disabled={sibuk} onChange={(e) => setKunci(e.target.value)} />
          </label>
          <label className="mt2Inline">
            Alamat 9router (URL)
            <input aria-label="Alamat 9router cadangan" spellCheck={false} placeholder="http://127.0.0.1:20128" value={form.alamat} disabled={sibuk} onChange={(e) => setForm({ ...form, alamat: e.target.value })} />
          </label>
          <label className="mt2Inline">
            Nama model
            <input aria-label="Nama model cadangan" spellCheck={false} placeholder="cx/gpt-image-2" value={form.model} disabled={sibuk} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          </label>
          <div className="row wrap" style={{ gap: 6 }}>
            <button type="button" className="btn small primary" disabled={!bisaSimpan} onClick={() => void simpan()}>
              Simpan &amp; tes
            </button>
            <button type="button" className="btn small" disabled={sibuk} onClick={tutup}>
              Batal
            </button>
          </div>
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="btn small" disabled={mati || penuh} onClick={() => setForm(formCadangan(utama))}>
            ＋ Tambah kunci 9router
          </button>
          {penuh && <span className="mt2Meta">Sudah {MT2_MAKS_CADANGAN} kunci cadangan (paling banyak). Hapus satu dulu untuk menambah.</span>}
        </div>
      )}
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
  const muat = useCallback(async () => {
    try {
      const r = await api.mt2.slot();
      setD(r);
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
  // only the spare list is replaced, so typing in the slots above stays
  const gantiCadangan = (r: Mt2SlotDaftar) => {
    setD((cur) => (cur ? { ...cur, cadangan: r.cadangan } : r));
    onUbah?.();
  };
  const H = judulBesar ? 'h2' : 'h3';
  return (
    <section className="card mt2Kunci aiSection" aria-label="Motion Transfer — Kunci API">
      <H>⚙ Motion Transfer — Kunci API</H>
      <p className="muted small">Cukup tempel kunci, langsung dites. Kunci disimpan terkunci di server dan tidak pernah ditampilkan utuh lagi.</p>
      <Galat error={error} />
      {!d && !error && <p className="muted small">Memuat…</p>}
      {d && (
        <>
          <div>
            {MT2_SLOT_TAMPIL.map((id) => {
              const s = d.slot.find((x) => x.slot === id);
              return s ? (
                <Fragment key={id}>
                  <SlotBaris api={api} s={s} onGanti={ganti} readOnly={readOnly} />
                  {id === 'gpt_image' && <KunciCadangan api={api} daftar={d.cadangan} utama={s} readOnly={readOnly} onDaftar={gantiCadangan} />}
                </Fragment>
              ) : null;
            })}
          </div>
          <details className="mt2Adv">
            <summary className="small">Pengaturan lanjutan (model)</summary>
            <div className="mt2AdvBody">
              {d.slot
                .filter((s) => MT2_SLOT_TAMPIL.includes(s.slot) && s.slot !== 'penilai' && s.slot !== 'motion_control' && s.slot !== 'nano_9router')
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

/** A picture slot through 9router: the three things the owner fills — address (URL), key (the box above), model name. */
function Sembilan({ s, sibuk, readOnly, atur }: { s: Mt2SlotView; sibuk: boolean; readOnly: boolean; atur: (a: Mt2SlotAtur) => void }) {
  const [alamat, setAlamat] = useState(s.alamat ?? '');
  const [model, setModel] = useState(s.model ?? '');
  const google = s.slot === 'nano_9router';
  useEffect(() => setAlamat(s.alamat ?? ''), [s.alamat]);
  useEffect(() => setModel(s.model ?? ''), [s.model]);
  return (
    <div className="mt2Sembilan" data-penyedia="9router">
      <label className="mt2Inline">
        Alamat 9router (URL)
        <input
          aria-label={`Alamat 9router${google ? ' Nano Banana 3' : ''}`}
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
          aria-label={`Nama model 9router${google ? ' Nano Banana 3' : ''}`}
          value={model}
          placeholder={google ? 'ag/gemini-nano-banana-3' : 'cx/gpt-image-2'}
          spellCheck={false}
          disabled={sibuk || readOnly}
          onChange={(e) => setModel(e.target.value)}
          onBlur={() => (model.trim() || null) !== s.model && atur({ model: model.trim() || null })}
          style={{ width: 180 }}
        />
      </label>
      <div className="mt2Meta">{google ? 'Akun Google harus sudah tersambung di halaman 9router. ' : ''}Kunci API 9router ditempel di kotak kunci di bawah.</div>
    </div>
  );
}

/** Motion Control: the API address (filled in already; only changed if the provider moves). */
function AlamatMc({ s, sibuk, readOnly, atur }: { s: Mt2SlotView; sibuk: boolean; readOnly: boolean; atur: (a: Mt2SlotAtur) => void }) {
  const [alamat, setAlamat] = useState(s.alamat ?? '');
  useEffect(() => setAlamat(s.alamat ?? ''), [s.alamat]);
  return (
    <div className="mt2Sembilan" data-penyedia="alatkreator">
      <label className="mt2Inline">
        Alamat Motion Control
        <input
          aria-label="Alamat Motion Control"
          value={alamat}
          placeholder="https://api.alatkreator.com"
          spellCheck={false}
          disabled={sibuk || readOnly}
          onChange={(e) => setAlamat(e.target.value)}
          onBlur={() => (alamat.trim() || null) !== s.alamat && atur({ alamat: alamat.trim() || null })}
          style={{ width: 260 }}
        />
      </label>
      <div className="mt2Meta">Sudah terisi. Ganti hanya kalau penyedia pindah alamat. Tes koneksi hanya mengecek saldo, tidak memotong kredit.</div>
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
