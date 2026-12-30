import { useRef, useState } from 'react';
import { Kaki } from './pieces';
import type { Mt2Ctx } from './konteks';
import { LangkahGabung } from './LangkahGabung';
import { LangkahGerak } from './LangkahGerak';
import { LangkahQc } from './LangkahQc';

/** Step 4: make the videos, then the finished ones (already joined with the music); scores and redo are folded away. */
export function LangkahVideoJadi({ ctx }: { ctx: Mt2Ctx }) {
  const { proyek } = ctx;
  const ids = proyek.variasi.filter((v) => v.aktif).map((v) => v.variasi_id);
  const adaKlip = proyek.potongan.some((p) => ids.includes(p.variasi_id) && p.versi > 0);
  const adaHasil = proyek.hasil.some((h) => ids.includes(h.variasi_id) && h.status !== 'belum');
  const [buka, setBuka] = useState(false);
  const rinci = useRef<HTMLDetailsElement>(null);
  const keUlang = () => {
    setBuka(true);
    setTimeout(() => rinci.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 0);
  };
  return (
    <>
      <LangkahGerak ctx={ctx} />
      {(adaKlip || adaHasil) && (
        <div className="mt2Gap">
          <LangkahGabung ctx={ctx} onUlang={keUlang} />
        </div>
      )}
      {adaKlip && (
        <details ref={rinci} className="mt2Gap" open={buka} onToggle={(e) => setBuka(e.currentTarget.open)}>
          <summary className="mt2Sum">Cek mutu &amp; buat ulang</summary>
          <LangkahQc ctx={ctx} />
        </details>
      )}
      <Kaki nomor={4} pindah={ctx.pindah} selesai={ids.length > 0 && ids.every((id) => proyek.hasil.some((h) => h.variasi_id === id && h.status === 'siap'))} />
    </>
  );
}
