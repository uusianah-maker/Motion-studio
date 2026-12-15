import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { ApiError } from './errors.js';

const gzipAsync = promisify(gzip);

export const MAX_JSON_BYTES = 1024 * 1024;

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
} as const;

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

/** Bodies at least this big are gzipped when the client accepts it (open lag, Des). */
export const GZIP_MIN_BYTES = 16 * 1024;
/** Moderate level: most of the gain (JSON shrinks ~8x) for little CPU on the busy server PC. */
export const GZIP_LEVEL = 5;

/** Does the request accept gzip (and not refuse it with `q=0`)? */
export function acceptsGzip(req: IncomingMessage | undefined): boolean {
  const h = req?.headers['accept-encoding'];
  const v = (Array.isArray(h) ? h.join(',') : (h ?? '')).toLowerCase();
  for (const part of v.split(',')) {
    const [name, ...params] = part.trim().split(';');
    if (name!.trim() !== 'gzip' && name!.trim() !== '*') continue;
    const q = params.map((x) => x.trim()).find((x) => x.startsWith('q='));
    return !q || Number(q.slice(2)) > 0;
  }
  return false;
}

/**
 * `sendJson`, gzipped (asynchronously, off the event loop) when the body is large and the client
 * accepts it. The media list and project manifests are 100s of KB through the SSH tunnel, whose
 * upload leg from the server PC is the slow part; compressing here (not only in Caddy) shrinks
 * that leg too. Small bodies and clients without gzip get exactly what `sendJson` sends.
 */
export async function sendJsonCompressed(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): Promise<void> {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  if (data.length < GZIP_MIN_BYTES || !acceptsGzip(req)) {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, ...(data.length >= GZIP_MIN_BYTES ? { Vary: 'Accept-Encoding' } : {}) });
    res.end(data);
    return;
  }
  const zipped = await gzipAsync(data, { level: GZIP_LEVEL });
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Encoding': 'gzip',
    Vary: 'Accept-Encoding',
    'Content-Length': zipped.length,
  });
  res.end(zipped);
}

export function sendError(res: ServerResponse, e: ApiError): void {
  sendJson(res, e.status, { error: { code: e.code, message: e.message } });
}

/**
 * Read a JSON object body: `application/json` only, at most `limit` bytes, must be an object.
 * The actor is decided by the server, never by the client: any `actor` field is refused.
 */
export async function readJsonBody(req: IncomingMessage, limit = MAX_JSON_BYTES): Promise<Record<string, unknown>> {
  const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/json') throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Body harus application/json');
  const declared = Number(req.headers['content-length'] ?? NaN);
  if (Number.isFinite(declared) && declared > limit) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Body terlalu besar');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Body terlalu besar');
    chunks.push(chunk as Buffer);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', 'JSON tidak valid');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ApiError(400, 'BAD_REQUEST', 'Body harus objek JSON');
  if (Object.hasOwn(parsed, 'actor')) throw new ApiError(400, 'ACTOR_NOT_ALLOWED', 'Aktor ditentukan server, tidak boleh dikirim klien');
  return parsed as Record<string, unknown>;
}
