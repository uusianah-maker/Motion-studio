/**
 * A11: satu penghitung bersama untuk kerja berat di PC server (mesin Python, render, pratinjau ringan).
 * Paling banyak `max` (bawaan 2) berjalan bersamaan; sisanya menunggu giliran. Tanpa ini, mesin + render +
 * pratinjau bisa jalan bertiga dan membuat situs lambat (kejadian 15 Nov).
 *
 * `acquire()` mengembalikan fungsi pelepas; panggil tepat sekali di `finally` (panggilan kedua diabaikan).
 * Dengan `signal`: kalau dibatalkan saat masih menunggu giliran, keluar dari antrean tunggu dan mengembalikan
 * pelepas kosong (tidak memegang jatah), supaya Batal / server dimatikan tidak tertahan oleh kerja lain.
 */
export function createBebanGate(max = 2) {
  const maks = Math.max(1, Math.floor(max));
  let aktif = 0;
  const tunggu: (() => void)[] = [];
  return {
    acquire(signal?: AbortSignal): Promise<() => void> {
      return new Promise((resolve) => {
        const ambil = () => {
          aktif++;
          let lepas = false;
          resolve(() => {
            if (lepas) return;
            lepas = true;
            aktif--;
            tunggu.shift()?.();
          });
        };
        if (signal?.aborted) return resolve(() => undefined);
        if (aktif < maks) return ambil();
        const antre = () => {
          signal?.removeEventListener('abort', batal);
          ambil();
        };
        const batal = () => {
          const i = tunggu.indexOf(antre);
          if (i >= 0) tunggu.splice(i, 1);
          resolve(() => undefined);
        };
        signal?.addEventListener('abort', batal, { once: true });
        tunggu.push(antre);
      });
    },
    /** Untuk layar status dan tes. */
    status: () => ({ aktif, menunggu: tunggu.length, maks }),
  };
}
export type BebanGate = ReturnType<typeof createBebanGate>;
