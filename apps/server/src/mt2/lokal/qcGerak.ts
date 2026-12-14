import { type Bingkai, type HasilNilai, bedaBingkai, clamp, netral } from './qc.js';

/**
 * Local "Gerak mirip": how much the picture changes between evenly spaced frames, as a curve over
 * the scene, for the made clip and for the same span of the reference video. The shape of the two
 * curves and their overall amount of movement are compared.
 */
export function kurvaGerak(frames: Bingkai[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < frames.length; i++) out.push(bedaBingkai(frames[i - 1]!, frames[i]!));
  return out;
}

/** Resample a curve to `n` points by averaging blocks (linear spread when it is shorter). */
export function resampel(a: number[], n: number): number[] {
  if (!a.length) return new Array<number>(n).fill(0);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = (i * a.length) / n;
    const e = ((i + 1) * a.length) / n;
    let sum = 0;
    let w = 0;
    for (let k = Math.floor(s); k < Math.ceil(e) && k < a.length; k++) {
      const lebar = Math.min(k + 1, e) - Math.max(k, s);
      sum += a[k]! * lebar;
      w += lebar;
    }
    out.push(w ? sum / w : a[Math.min(a.length - 1, Math.floor(s))]!);
  }
  return out;
}

const rata = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const BIN_KURVA = 8;
const DIAM = 0.004;

export function nilaiGerak(klip: number[], contoh: number[] | null): HasilNilai {
  if (!contoh || !contoh.length) return netral('Gerak video contoh belum bisa dibandingkan');
  if (!klip.length) return netral('Klip terlalu pendek untuk dinilai geraknya');
  const a = resampel(klip, BIN_KURVA);
  const b = resampel(contoh, BIN_KURVA);
  const ma = rata(a);
  const mb = rata(b);
  if (ma < DIAM && mb < DIAM) return { skor: 100, alasan: [] };
  const besar = Math.min(ma, mb) / Math.max(ma, mb, 1e-9);
  const na = a.map((x) => x / Math.max(ma, 1e-9));
  const nb = b.map((x) => x / Math.max(mb, 1e-9));
  const bentuk = 1 - clamp(rata(na.map((x, i) => Math.abs(x - nb[i]!))) / 2, 0, 1);
  const skor = Math.round(100 * (0.6 * bentuk + 0.4 * besar));
  const alasan: string[] = [];
  if (skor < 80) alasan.push(ma > mb ? 'Gerak di video terlalu banyak dibanding video contoh' : 'Gerak di video terlalu sedikit dibanding video contoh');
  return { skor, alasan };
}
