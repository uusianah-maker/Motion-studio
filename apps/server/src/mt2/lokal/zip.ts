import { createReadStream, promises as fsp } from 'node:fs';
import { Readable } from 'node:stream';
import { ApiError } from '../../errors.js';

/**
 * Minimal ZIP writer, "stored" only (method 0, no compression: MP4 does not shrink anyway), no new
 * dependency. The CRC of every file is computed first, so sizes are known up front: the answer has
 * an exact Content-Length and the archive needs no data descriptors. ZIP64 is not supported: an
 * archive (or file) over 4 GB is refused with a plain message.
 */
const TABEL = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** Running CRC-32: start with 0, feed chunks, the result of one call is the input of the next. */
export function crc32(buf: Uint8Array, awal = 0): number {
  let c = ~awal >>> 0;
  for (let i = 0; i < buf.length; i++) c = TABEL[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

export async function crc32Berkas(file: string): Promise<number> {
  let c = 0;
  for await (const chunk of createReadStream(file)) c = crc32(chunk as Buffer, c);
  return c;
}

export interface BerkasZip {
  /** Name inside the archive (forward slashes, no leading slash). */
  nama: string;
  /** Local file read when the archive is written. */
  file: string;
}
interface Rencana extends BerkasZip {
  ukuran: number;
  crc: number;
  waktu: number;
  tanggal: number;
  posisi: number;
  namaBuf: Buffer;
}
export interface ZipSiap {
  /** Exact byte size of the archive. */
  ukuran: number;
  alir: () => Readable;
}

const MAKS = 0xffffffff;

function waktuDos(d: Date): { waktu: number; tanggal: number } {
  const tahun = Math.max(1980, d.getFullYear());
  return { waktu: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2), tanggal: ((tahun - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

function headerLokal(r: Rencana): Buffer {
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(20, 4); // version needed
  h.writeUInt16LE(0x0800, 6); // UTF-8 names
  h.writeUInt16LE(0, 8); // stored
  h.writeUInt16LE(r.waktu, 10);
  h.writeUInt16LE(r.tanggal, 12);
  h.writeUInt32LE(r.crc, 14);
  h.writeUInt32LE(r.ukuran, 18);
  h.writeUInt32LE(r.ukuran, 22);
  h.writeUInt16LE(r.namaBuf.length, 26);
  h.writeUInt16LE(0, 28);
  return Buffer.concat([h, r.namaBuf]);
}
function headerPusat(r: Rencana): Buffer {
  const h = Buffer.alloc(46);
  h.writeUInt32LE(0x02014b50, 0);
  h.writeUInt16LE(20, 4); // made by
  h.writeUInt16LE(20, 6); // needed
  h.writeUInt16LE(0x0800, 8);
  h.writeUInt16LE(0, 10);
  h.writeUInt16LE(r.waktu, 12);
  h.writeUInt16LE(r.tanggal, 14);
  h.writeUInt32LE(r.crc, 16);
  h.writeUInt32LE(r.ukuran, 20);
  h.writeUInt32LE(r.ukuran, 24);
  h.writeUInt16LE(r.namaBuf.length, 28);
  h.writeUInt32LE(r.posisi, 42);
  return Buffer.concat([h, r.namaBuf]);
}

/** Read every file's size / CRC and fix the layout. Throws ApiError when a file is missing or too big. */
export async function siapkanZip(berkas: BerkasZip[]): Promise<ZipSiap> {
  const rencana: Rencana[] = [];
  let pos = 0;
  for (const b of berkas) {
    const st = await fsp.stat(b.file).catch(() => null);
    if (!st?.isFile()) throw new ApiError(404, 'NOT_FOUND', `File "${b.nama}" tidak ada`);
    if (st.size > MAKS) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'File terlalu besar untuk ZIP');
    const { waktu, tanggal } = waktuDos(st.mtime);
    const namaBuf = Buffer.from(b.nama.replace(/\\/g, '/').replace(/^\/+/, ''), 'utf8');
    const r: Rencana = { ...b, ukuran: st.size, crc: await crc32Berkas(b.file), waktu, tanggal, posisi: pos, namaBuf };
    rencana.push(r);
    pos += 30 + namaBuf.length + st.size;
  }
  const pusat = rencana.map(headerPusat);
  const ukuranPusat = pusat.reduce((n, b) => n + b.length, 0);
  const total = pos + ukuranPusat + 22;
  if (total > MAKS) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Hasil terlalu besar untuk satu ZIP; unduh satu per satu');
  const akhir = Buffer.alloc(22);
  akhir.writeUInt32LE(0x06054b50, 0);
  akhir.writeUInt16LE(rencana.length, 8);
  akhir.writeUInt16LE(rencana.length, 10);
  akhir.writeUInt32LE(ukuranPusat, 12);
  akhir.writeUInt32LE(pos, 16);

  async function* isi(): AsyncGenerator<Buffer> {
    for (const r of rencana) {
      yield headerLokal(r);
      for await (const chunk of createReadStream(r.file)) yield chunk as Buffer;
    }
    for (const p of pusat) yield p;
    yield akhir;
  }
  return { ukuran: total, alir: () => Readable.from(isi(), { objectMode: false }) };
}
