import { useEffect, useRef, useState } from 'react';
import type { Api, TransferView } from '../../api';
import { useEngineJob } from '../GenerateView';

/**
 * The old engine transfer (scenes + frames + copyable prompts) of one project, as a hook: polls the job,
 * loads the scene list when it is ready, and fetches the reference frames as blob URLs (freed on change).
 */
export function useTransferData(api: Api, projectId: string | null, jobId: string | null) {
  const { job, log, error: jobError } = useEngineJob(api, projectId, jobId);
  const [view, setView] = useState<TransferView | null>(null);
  const [frames, setFrames] = useState<Record<number, string>>({});
  const [error, setError] = useState<unknown>(null);
  const urls = useRef<Record<number, string>>({});
  const ready = !!job && !!projectId && !!jobId && job.job_id === jobId && job.state === 'siap';

  useEffect(() => {
    setView(null);
    setError(null);
    if (!ready || !projectId || !jobId) return;
    let stale = false;
    void api.transfer(projectId, jobId).then(
      (v) => !stale && setView(v),
      (e) => !stale && setError(e),
    );
    return () => {
      stale = true;
    };
  }, [api, ready, projectId, jobId]);

  useEffect(() => {
    for (const u of Object.values(urls.current)) URL.revokeObjectURL(u);
    urls.current = {};
    setFrames({});
  }, [projectId, jobId]);
  useEffect(() => () => Object.values(urls.current).forEach((u) => URL.revokeObjectURL(u)), []);
  useEffect(() => {
    if (!view || !projectId || !jobId) return;
    let stale = false;
    for (const s of view.adegan) {
      if (urls.current[s.gambar_no]) continue;
      void api.transferImage(projectId, jobId, s.gambar_no).then(
        (blob) => {
          if (stale || urls.current[s.gambar_no]) return;
          const u = URL.createObjectURL(blob);
          urls.current[s.gambar_no] = u;
          setFrames((m) => ({ ...m, [s.gambar_no]: u }));
        },
        () => undefined, // a missing frame only leaves its card without a picture
      );
    }
    return () => {
      stale = true;
    };
  }, [api, view, projectId, jobId]);

  return { job, log, jobError, view, setView, frames, error, ready };
}
