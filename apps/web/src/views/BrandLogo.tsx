import { type CSSProperties, useRef, useState } from 'react';
import { type LogoPlace, logoTengah } from '../../../../packages/core/dist/storage/logo.js';

const bulat = (v: number) => Math.round(v * 1e4) / 1e4;

/**
 * Logo merek di atas pratinjau; letaknya dihitung dengan aturan yang sama dengan render (logo.ts).
 * Dengan `onPindah`, logo bisa digeser (mouse/jari) atau dengan tombol panah.
 */
export function BrandLogo({ src, logo, rasio, onPindah, onAspek }: { src: string; logo: LogoPlace & { opacity: number }; rasio: number; onPindah?: (x: number, y: number) => void; onAspek?: (aspek: number) => void }) {
  const [aspek, setAspek] = useState<number | null>(null);
  const [geser, setGeser] = useState<{ gx: number; gy: number; x: number; y: number; pindah: boolean } | null>(null);
  const ref = useRef<HTMLImageElement>(null);
  const a = aspek ?? 0.5;
  const tahan = (x: number, y: number) => {
    const p = logoTengah({ corner: 'custom', size: logo.size, x, y }, rasio, a);
    return { x: bulat(p.x), y: bulat(p.y) };
  };
  const p = geser ?? logoTengah(logo, rasio, a);
  const style: CSSProperties = { width: `${logo.size}%`, opacity: logo.opacity, left: `${p.x * 100}%`, top: `${p.y * 100}%`, transform: 'translate(-50%, -50%)', ...(aspek === null ? { visibility: 'hidden' } : {}) };
  const titik = (e: React.PointerEvent) => {
    const r = ref.current!.parentElement!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  return (
    <img
      ref={ref}
      className={`brandLogo${onPindah ? ' bisaGeser' : ''}`}
      data-corner={logo.corner}
      src={src}
      alt="Logo brand"
      draggable={false}
      style={style}
      onLoad={(e) => {
        const g = e.currentTarget;
        const v = g.naturalWidth ? g.naturalHeight / g.naturalWidth : 0.5;
        setAspek(v);
        onAspek?.(v);
      }}
      {...(onPindah
        ? {
            tabIndex: 0,
            title: 'Geser logo ke tempat yang diinginkan',
            onPointerDown: (e: React.PointerEvent) => {
              e.preventDefault();
              ref.current?.focus();
              ref.current?.setPointerCapture?.(e.pointerId);
              const t = titik(e);
              setGeser({ gx: t.x - p.x, gy: t.y - p.y, x: p.x, y: p.y, pindah: false });
            },
            onPointerMove: (e: React.PointerEvent) => {
              if (!geser) return;
              const t = titik(e);
              setGeser({ ...geser, ...tahan(t.x - geser.gx, t.y - geser.gy), pindah: true });
            },
            onPointerUp: () => {
              if (geser?.pindah) onPindah(geser.x, geser.y);
              setGeser(null);
            },
            onPointerCancel: () => setGeser(null),
            onKeyDown: (e: React.KeyboardEvent) => {
              const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
              if (!d) return;
              e.preventDefault();
              const q = tahan(p.x + d[0] * 0.01, p.y + d[1] * 0.01);
              onPindah(q.x, q.y);
            },
          }
        : {})}
    />
  );
}
