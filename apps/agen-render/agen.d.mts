export class GagalServer extends Error {
  status: number;
}
export function periksaTugas(t: unknown): unknown;
export function buatAgen(o: { server: string; token: string | null; ffmpeg: string; kerja: string; log?: (s: string) => void; jeda?: number }): {
  minta(method: string, p: string, o?: { json?: unknown }): Promise<unknown>;
  kerjakan(t: unknown): Promise<'selesai' | 'gagal' | 'batal'>;
  sekali(): Promise<'selesai' | 'gagal' | 'batal' | null>;
  tutup(): void;
};
