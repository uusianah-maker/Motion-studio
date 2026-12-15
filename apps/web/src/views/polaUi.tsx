import { type CSSProperties, useEffect, useState } from 'react';
import type { Api } from '../api';

/** Gambar dari fungsi yang mengembalikan Blob (rute gambar butuh header izin, jadi tidak bisa jadi src langsung). */
export function BlobImg({ load, dep, alt, className, style }: { load: () => Promise<Blob>; dep: string; alt: string; className?: string; style?: CSSProperties }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    let stale = false;
    setUrl(null);
    void load().then(
      (b) => {
        if (stale) return;
        u = URL.createObjectURL(b);
        setUrl(u);
      },
      () => undefined,
    );
    return () => {
      stale = true;
      if (u) URL.revokeObjectURL(u);
    };
    // `load` is rebuilt every render by the caller; `dep` says when the picture really changes.
  }, [dep]);
  return url ? <img src={url} alt={alt} className={className} style={style} /> : <div className={`bpImgWait ${className ?? ''}`} style={style} role="img" aria-label={alt} />;
}

/** Foto katalog (media bersama) lewat tautan bertanda tangan; dipakai ulang antar kartu selama 4 menit. */
const urlCache = new Map<string, { at: number; p: Promise<string> }>();
export function mediaUrl(api: Api, versionId: string): Promise<string> {
  const k = versionId;
  const hit = urlCache.get(k);
  if (hit && Date.now() - hit.at < 240_000) return hit.p;
  const p = api.streamUrl(versionId).then((r) => r.url);
  urlCache.set(k, { at: Date.now(), p });
  p.catch(() => urlCache.delete(k));
  return p;
}
export function KatFoto({ api, versionId, alt, className }: { api: Api; versionId: string; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setUrl(null);
    void mediaUrl(api, versionId).then((u) => !stale && setUrl(u), () => undefined);
    return () => {
      stale = true;
    };
  }, [api, versionId]);
  return url ? <img src={url} alt={alt} className={className} loading="lazy" /> : <div className={`bpImgWait ${className ?? ''}`} role="img" aria-label={alt} />;
}
