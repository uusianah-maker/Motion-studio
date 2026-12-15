import { type ReactNode, useEffect, useRef } from 'react';
import type { Api, KatalogProduk } from '../api';
import { KatFoto } from './polaUi';

/**
 * Langkah 3 · Produk dari katalog (contoh tampilan 15 Des 2026): satu kartu per adegan, atasan dan bawahan
 * dipilih dengan klik foto katalog (bingkai ungu = terpilih), tab bila ada lebih dari satu produk sejenis,
 * dan gembok 🔒 supaya produknya tidak diganti usulan otomatis.
 */
export type LookPilihan = Record<string, { atasan: string | null; bawahan: string | null }>;
export interface KartuAdegan {
  id: string;
  no: number;
  /** false = adegan tanpa ganti baju (diam 0): tidak ada produk yang dipilih. */
  perluGambar: boolean;
}
/**
 * Barisan foto yang bisa digeser ke samping: sesudah usulan, usulan ulang, atau ganti jenis produk, geser barisan
 * (hanya ke samping, halaman tidak ikut bergulir) supaya foto yang terpilih (bingkai ungu) selalu kelihatan.
 */
function ChipBaris({ pilihan, children }: { pilihan: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const baris = ref.current;
    const on = baris?.querySelector<HTMLElement>('.bpChip.on');
    if (!baris || !on) return;
    const b = baris.getBoundingClientRect();
    const o = on.getBoundingClientRect();
    if (o.left < b.left) baris.scrollLeft += o.left - b.left - 6;
    else if (o.right > b.right) baris.scrollLeft += o.right - b.right + 6;
  }, [pilihan]);
  return (
    <div className="bpChips" ref={ref}>
      {children}
    </div>
  );
}
const kode = (p: KatalogProduk, warnaId: string) => `${p.id}/${warnaId}`;
const pisah = (v: string | null) => {
  const i = v?.indexOf('/') ?? -1;
  return v && i > 0 ? { produk: v.slice(0, i), warna: v.slice(i + 1) } : null;
};

export function PilihProduk({ api, produk, kartu, pilih, kunci, onPilih, onKunci, readOnly }: {
  api: Api;
  produk: KatalogProduk[];
  kartu: KartuAdegan[];
  pilih: LookPilihan;
  kunci: ReadonlySet<string>;
  onPilih: (adegan: string, jenis: 'atasan' | 'bawahan', nilai: string | null) => void;
  onKunci: (adegan: string) => void;
  readOnly: boolean;
}) {
  const atasan = produk.filter((p) => p.jenis === 'atasan');
  const bawahan = produk.filter((p) => p.jenis === 'bawahan');
  const blok = (k: KartuAdegan, jenis: 'atasan' | 'bawahan', daftar: KatalogProduk[]) => {
    const cur = pilih[k.id]?.[jenis] ?? null;
    const sel = pisah(cur);
    const prod = daftar.find((p) => p.id === sel?.produk) ?? null;
    const warna = prod?.warna.find((w) => w.id === sel?.warna) ?? null;
    const terkunci = kunci.has(k.id);
    const tampil = prod ?? daftar[0] ?? null;
    return (
      <div className="bpPk" key={jenis}>
        <div className="bpPkLbl">
          <span>{jenis === 'atasan' ? 'Atasan' : 'Bawahan'}</span>
          <b title={prod && warna ? `${prod.nama} · ${warna.nama}` : undefined}>{prod && warna ? `${prod.nama} · ${warna.nama}` : 'belum dipilih'}</b>
        </div>
        {daftar.length > 1 && (
          <div className="bpPtabs">
            {daftar.map((q) => (
              <button
                type="button"
                key={q.id}
                className={`bpPtab${q.id === tampil?.id ? ' on' : ''}`}
                disabled={readOnly || terkunci}
                onClick={() => {
                  if (q.id !== prod?.id && q.warna[0]) onPilih(k.id, jenis, kode(q, q.warna[0].id));
                }}
              >
                {q.nama}
              </button>
            ))}
          </div>
        )}
        {tampil ? (
          <ChipBaris pilihan={`${tampil.id}|${cur ?? ''}`}>
            {tampil.warna.map((w) => {
              const on = prod?.id === tampil.id && warna?.id === w.id;
              return (
                <button type="button" key={w.id} className={`bpChip${on ? ' on' : ''}`} aria-pressed={on} aria-label={`${jenis === 'atasan' ? 'Atasan' : 'Bawahan'} ${k.no}: ${tampil.nama} ${w.nama}`} disabled={readOnly || (terkunci && !on)} onClick={() => onPilih(k.id, jenis, kode(tampil, w.id))}>
                  <KatFoto api={api} versionId={w.ref.version_id} alt={`${tampil.nama} ${w.nama}`} />
                  <span>{w.nama}</span>
                </button>
              );
            })}
          </ChipBaris>
        ) : (
          <div className="small muted">Belum ada produk {jenis} di katalog.</div>
        )}
      </div>
    );
  };
  return (
    <div className="bpGrid" role="group" aria-label="Produk per adegan">
      {kartu.map((k) => {
        const terkunci = kunci.has(k.id);
        const lengkap = !!pilih[k.id]?.atasan || !!pilih[k.id]?.bawahan;
        return (
          <div key={k.id} className={`bpSlot${terkunci ? ' lk' : ''}`} data-adegan={k.id}>
            <div className="bpSlotH">
              <b>Adegan {k.no}</b>
              {k.perluGambar && (
                <button type="button" className="bpLock" aria-pressed={terkunci} aria-label={terkunci ? `Buka kunci produk adegan ${k.no}` : `Kunci produk adegan ${k.no}`} title="Kunci produk" disabled={readOnly || (!terkunci && !lengkap)} onClick={() => onKunci(k.id)}>
                  {terkunci ? '🔒' : '🔓'}
                </button>
              )}
            </div>
            {!k.perluGambar ? (
              <div className="small muted">Ganti footage saja, tanpa ganti baju. Tidak ada produk dan tidak ada gambar AI.</div>
            ) : (
              <>
                {blok(k, 'atasan', atasan)}
                {blok(k, 'bawahan', bawahan)}
                {terkunci ? <div className="small" style={{ color: 'var(--green)' }}>🔒 Terkunci, tidak diganti usulan otomatis</div> : <div className="small muted">Usulan otomatis · klik foto untuk ganti</div>}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Usulan otomatis di sisi layar untuk tombol "Usulkan ulang yang tidak dikunci": tiap adegan mendapat atasan
 * yang berbeda dari tetangganya dan dari sebisa mungkin semua produk terpakai merata. Adegan terkunci tidak disentuh.
 */
export function usulkanLook(produk: KatalogProduk[], kartu: KartuAdegan[], pilih: LookPilihan, kunci: ReadonlySet<string>, acak: () => number = Math.random): LookPilihan {
  const out: LookPilihan = { ...pilih };
  const semua = (jenis: 'atasan' | 'bawahan') => produk.filter((p) => p.jenis === jenis).flatMap((p) => p.warna.map((w) => kode(p, w.id)));
  const pakai: Record<'atasan' | 'bawahan', Map<string, number>> = { atasan: new Map(), bawahan: new Map() };
  for (const k of kartu) for (const j of ['atasan', 'bawahan'] as const) if (kunci.has(k.id)) { const v = pilih[k.id]?.[j]; if (v) pakai[j].set(v, (pakai[j].get(v) ?? 0) + 1); }
  let sebelum: Record<'atasan' | 'bawahan', string | null> = { atasan: null, bawahan: null };
  for (const k of kartu) {
    if (!k.perluGambar) continue;
    if (kunci.has(k.id)) {
      sebelum = { atasan: pilih[k.id]?.atasan ?? null, bawahan: pilih[k.id]?.bawahan ?? null };
      continue;
    }
    const next = { atasan: null as string | null, bawahan: null as string | null };
    for (const j of ['atasan', 'bawahan'] as const) {
      const calon = semua(j);
      if (!calon.length) continue;
      const min = Math.min(...calon.filter((c) => c !== sebelum[j]).map((c) => pakai[j].get(c) ?? 0), Infinity);
      const pool = calon.filter((c) => c !== sebelum[j] && (pakai[j].get(c) ?? 0) === min);
      const pilihan = (pool.length ? pool : calon)[Math.floor(acak() * (pool.length ? pool : calon).length)]!;
      next[j] = pilihan;
      pakai[j].set(pilihan, (pakai[j].get(pilihan) ?? 0) + 1);
    }
    out[k.id] = next;
    sebelum = next;
  }
  return out;
}
