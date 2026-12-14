/**
 * Test helpers of team kunci-karakter-lokasi: real (tiny) PNG pictures, a fake `fetch` that records
 * every call, and a fake engine that answers from the prompt. No network, no paid call.
 */
import { deflateSync } from 'node:zlib';

const TABEL = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b: Buffer): number => {
  let c = 0xffffffff;
  for (const x of b) c = TABEL[(c ^ x) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (tipe: string, data: Buffer): Buffer => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const isi = Buffer.concat([Buffer.from(tipe, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(isi));
  return Buffer.concat([len, isi, crc]);
};

/** A real, decodable 8-bit RGB PNG. */
export function buatPng(w: number, h: number, warna: (x: number, y: number) => [number, number, number]): Buffer {
  const baris: Buffer[] = [];
  for (let y = 0; y < h; y++) {
    const r = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) {
      const [R, G, B] = warna(x, y);
      r[1 + x * 3] = R;
      r[2 + x * 3] = G;
      r[3 + x * 3] = B;
    }
    baris.push(r);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(baris))), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * A crude "face": skin-coloured oval, dark eyes, mouth, hair. `seed` moves the features and darkens the
 * skin, so seed 0 vs 0 is identical and seed 0 vs 3 is a clearly different picture.
 */
export function wajahPng(seed = 0): Buffer {
  const geser = seed * 3;
  const kulit: [number, number, number] = [Math.max(60, 224 - seed * 25), Math.max(40, 172 - seed * 20), Math.max(30, 105 - seed * 12)];
  return buatPng(96, 120, (x, y) => {
    const dx = (x - (48 + geser)) / 30;
    const dy = (y - 62) / 42;
    const dalamOval = dx * dx + dy * dy < 1;
    if (!dalamOval) return y < 30 ? [40, 28, 20] : [200, 200, 205];
    if (y < 34) return [40, 28, 20];
    if ((y > 48 && y < 54 && Math.abs(x - (38 + geser)) < 5) || (y > 48 && y < 54 && Math.abs(x - (58 + geser)) < 5)) return [30, 20, 20];
    if (y > 80 && y < 85 && x > 38 + geser && x < 58 + geser) return [150, 40, 50];
    return kulit;
  });
}

/** A solid picture (e.g. a location photo). */
export const polosPng = (r: number, g: number, b: number, w = 64, h = 96): Buffer => buatPng(w, h, () => [r, g, b]);

export const MP4_UJI = Buffer.concat([Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]), Buffer.alloc(300, 3)]);

export interface Panggilan {
  url: string;
  method: string;
  headers: Record<string, string>;
  /** Parsed JSON body (when the body was JSON). */
  json: Record<string, unknown> | null;
  form: FormData | null;
}

/** A fake `fetch`: `handler` answers per call; every call is recorded in `calls`. */
export function fetchPalsu(handler: (p: Panggilan) => Response | Promise<Response>): { fetch: typeof fetch; calls: Panggilan[] } {
  const calls: Panggilan[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    const h = init?.headers;
    if (h instanceof Headers) h.forEach((v, k) => (headers[k.toLowerCase()] = v));
    else if (Array.isArray(h)) for (const [k, v] of h) headers[k!.toLowerCase()] = String(v);
    else if (h) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = String(v);
    let json: Record<string, unknown> | null = null;
    let form: FormData | null = null;
    if (typeof init?.body === 'string') {
      try {
        json = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        json = null;
      }
    } else if (init?.body instanceof FormData) form = init.body;
    const p: Panggilan = { url: String(input), method: (init?.method ?? 'GET').toUpperCase(), headers, json, form };
    calls.push(p);
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return handler(p);
  }) as typeof fetch;
  return { fetch: f, calls };
}

export const jawabJson = (obj: unknown, status = 200): Response => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
export const jawabBytes = (b: Buffer, mime = 'image/png'): Response => new Response(new Uint8Array(b), { status: 200, headers: { 'content-type': mime } });
