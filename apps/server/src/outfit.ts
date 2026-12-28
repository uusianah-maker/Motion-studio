import { createReadStream } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { type ImageAiStore, type ImageEditInput, ImageGenError, generateImageEdit, kunciGambarSendiri } from './ai/imageAi.js';
import type { Route } from './app.js';
import {
  type EngineStatus,
  type Workspace,
  ULANG_MAKS,
  audit,
  engineJobDir,
  isJobId,
  isOutfitSiapkan,
  outfitChangeInput,
  outfitFingerprint,
  outfitRakitInput,
  outfitSama,
  polaUntukOutfit,
  validatePolaDari,
  outfitRequest,
  prepareEngineJob,
  readEngineStatus,
  readKatalog,
  readOutfitImage,
  readOutfitState,
  readOutfitView,
  readProject,
  readSiapkanDoc,
  saveKatalog,
  updateOutfitState,
  validateEngineJob,
} from './core.js';
import { ApiError } from './errors.js';
import { readJsonBody } from './http.js';
import type { Role } from './roles.js';
import { onlyKeys } from './routes.js';
import { sendBytes } from './stream.js';

/**
 * §29 Beat Spot "Ganti Outfit" (KONTRAK-ENGINE §29, owner 25 Nov 2026: Tahap B, all team members,
 * max 5 footage, looks chosen automatically, sound from the template).
 *
 * The engine prepares (siapkan) and assembles (rakit); this module makes the AI pictures in between
 * with the owner's saved key (R12a "AI gambar"): one picture at a time for the whole server, a
 * monthly budget (estimated price per picture × pictures this month), every attempt in
 * `<stateDir>/ai-gambar-pakai.jsonl`. Nothing is rendered: the draft goes to the editor through the
 * normal plan → approve path.
 */

export interface OutfitDeps {
  engine: { enqueue: (projectId: string, prepare: () => Promise<EngineStatus>) => Promise<EngineStatus>; isActive: (projectId: string, jobId: string) => boolean };
  imageAi: ImageAiStore;
  /** Motion Transfer's "GPT Image" engine: used when "AI gambar" has no usable key of its own (beliapi retired 25 Des). */
  gambarMt?: { siap: (mesin?: PilihMesin) => Promise<boolean>; buat: (input: ImageEditInput, mesin?: PilihMesin) => Promise<{ bytes: Buffer; model: string }> };
  stateDir: string;
  fetchImpl?: typeof fetch;
  devEndpoints?: boolean;
  onError?: (e: unknown) => void;
  /** Test hook: wait between pictures (default none). */
  now?: () => number;
}

interface Pakai {
  at: number;
  project_id: string;
  job_id: string;
  footage: string;
  model: string | null;
  ok: boolean;
  biaya: number | null;
  mata_uang: 'IDR' | 'USD';
}

const jobParam = (j: string | undefined) => {
  if (!isJobId(j)) throw new ApiError(400, 'BAD_REQUEST', 'Pekerjaan tidak dikenal: muat ulang halaman');
  return j as string;
};
const FID = /^[A-Za-z0-9_-]{1,40}$/;

const GAMBAR_SEKALIGUS = 3;
type PilihMesin = 'otomatis' | 'gpt_image' | 'nano_9router';
/** Engine picked in the request body; undefined = not sent. */
const mesinDari = (v: unknown): PilihMesin | undefined => {
  if (v === undefined) return undefined;
  if (v === 'otomatis' || v === 'gpt_image' || v === 'nano_9router') return v;
  throw new ApiError(400, 'BAD_REQUEST', 'Pilihan AI gambar tidak dikenal: muat ulang halaman');
};

export function createOutfit(ws: Workspace, deps: OutfitDeps) {
  const now = deps.now ?? Date.now;
  const ledgerFile = path.join(deps.stateDir, 'ai-gambar-pakai.jsonl');
  const queue: { p: string; j: string; fid: string }[] = [];
  // Owner 28 Des: three pictures at a time instead of one (five scenes took about six minutes).
  const jalan = new Set<{ p: string; j: string; fid: string }>();
  const pekerja = new Set<Promise<void>>();
  let stopped = false;

  const readLedger = async (): Promise<Pakai[]> => {
    const raw = await fsp.readFile(ledgerFile, 'utf8').catch(() => '');
    return raw
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l) as Pakai;
        } catch {
          return null;
        }
      })
      .filter((x): x is Pakai => !!x);
  };
  const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7);
  const usage = async () => {
    const bulan = monthOf(now());
    const ini = (await readLedger()).filter((x) => monthOf(x.at) === bulan && x.ok);
    const cfg = deps.imageAi.raw();
    return { bulan, gambar: ini.length, biaya: ini.reduce((a, x) => a + (x.biaya ?? 0), 0), batas: cfg.budget.amount, mata_uang: cfg.budget.currency, harga_per_gambar: cfg.harga_per_gambar };
  };
  /** A picture engine must be ready before anything is queued: the own "AI gambar" key, else Motion Transfer's GPT Image. */
  const harusSiap = async (mesin: PilihMesin = 'otomatis') => {
    if (deps.gambarMt ? (mesin === 'otomatis' && (await kunciGambarSendiri(deps.imageAi))) || (await deps.gambarMt.siap(mesin)) : !!deps.imageAi.raw().sealed_key) return;
    if (mesin === 'nano_9router') throw new ApiError(409, 'NOT_READY', 'Gemini (Nano Banana 3) belum tersambung: owner menyambungkannya di menu AI → Motion Transfer — Kunci API');
    throw new ApiError(409, 'NOT_READY', 'API key AI gambar belum disimpan owner (menu AI → Motion Transfer — Kunci API, baris GPT Image)');
  };
  /** Budget gate before every picture (blocks, never bills past the limit). */
  const checkBudget = async (role?: Role, dipesan = 0) => {
    const u = await usage();
    if (u.batas === null) return;
    // Menu AI hanya bisa dibuka owner: peran lain (dan alasan yang tersimpan di job, terlihat semua peran) hanya diminta menghubungi owner.
    if (u.harga_per_gambar === null) throw new ImageGenError(role === 'owner' ? 'Batas biaya AI gambar aktif: isi "perkiraan harga per gambar" dulu (menu AI → AI gambar)' : 'Harga AI gambar belum diisi owner, hubungi owner', 'config');
    if (u.biaya + u.harga_per_gambar * (dipesan + 1) > u.batas) throw new ImageGenError('Batas biaya AI gambar bulan ini tercapai, hubungi owner', 'quota'); // tanpa angka: isian ini terlihat semua peran (angka batas hanya untuk owner)
  };

  const queued = (p: string, j: string, fid: string) => [...queue, ...jalan].some((q) => q.p === p && q.j === j && q.fid === fid);

  // Pictures being made count against the limit too: checking and recording take turns, so three at once cannot pass it together.
  let dipesan = 0;
  let giliran: Promise<unknown> = Promise.resolve();
  const bergantian = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = giliran.then(fn);
    giliran = next.catch(() => undefined);
    return next;
  };

  /** All pictures ready → (re)assemble once; a changed picture cleared `rakit_job`. */
  const rakitLock = new Map<string, Promise<void>>();
  const maybeRakit = (p: string, j: string): Promise<void> => {
    const k = `${p}/${j}`;
    const next = (rakitLock.get(k) ?? Promise.resolve()).then(() => maybeRakitOnce(p, j));
    const tail = next.catch(() => undefined);
    rakitLock.set(k, tail);
    void tail.then(() => {
      if (rakitLock.get(k) === tail) rakitLock.delete(k);
    });
    return next;
  };
  const maybeRakitOnce = async (p: string, j: string) => {
    const doc = await readSiapkanDoc(ws, p, j);
    if (!doc) return;
    const st = await readOutfitState(ws, p, j);
    if (st.berhenti || !doc.items.every((it) => st.gambar[it.footage]?.status === 'siap')) return;
    if (st.rakit_job) {
      const r = await readEngineStatus(ws, p, st.rakit_job).catch(() => null);
      if (r && (r.state !== 'gagal' || deps.engine.isActive(p, st.rakit_job))) return;
    }
    const input = await outfitRakitInput(ws, p, j);
    const s = await deps.engine.enqueue(p, () => prepareEngineJob(ws, input));
    await updateOutfitState(ws, p, j, (x) => {
      x.rakit_job = s.job_id;
    });
  };

  const pump = () => {
    while (!stopped && queue.length && pekerja.size < GAMBAR_SEKALIGUS) {
      const t = queue.shift()!;
      jalan.add(t);
      const w: Promise<void> = (async () => {
        try {
          await makeOne(t.p, t.j, t.fid);
          await maybeRakit(t.p, t.j);
        } catch (e) {
          deps.onError?.(e);
        } finally {
          jalan.delete(t);
        }
      })().finally(() => {
        pekerja.delete(w);
        pump();
      });
      pekerja.add(w);
    }
  };

  const makeOne = async (p: string, j: string, fid: string) => {
    const st = await readOutfitState(ws, p, j);
    if (st.berhenti) return;
    await updateOutfitState(ws, p, j, (x) => {
      x.gambar[fid] = { ...(x.gambar[fid] ?? { ulang: 0, model: null }), status: 'membuat', alasan: null, at: now() };
    });
    const cfg = deps.imageAi.raw();
    let model: string | null = null;
    let pesan = false;
    const catat = (x: Pakai) =>
      bergantian(async () => {
        await appendLedger(x);
        if (pesan) dipesan -= 1;
        pesan = false;
      });
    try {
      await bergantian(async () => {
        await checkBudget(undefined, dipesan);
        dipesan += 1;
        pesan = true;
      });
      const req = await outfitRequest(ws, p, j, fid);
      const minta = { images: req.images, prompt: req.prompt, size: req.size };
      const mesin = st.mesin ?? 'otomatis';
      // A manual choice always goes to that engine; 'otomatis' keeps the owner's own "AI gambar" key first.
      const r = deps.gambarMt && (mesin !== 'otomatis' || !(await kunciGambarSendiri(deps.imageAi))) ? await deps.gambarMt.buat(minta, mesin) : await generateImageEdit(deps.imageAi, minta, deps.fetchImpl ?? fetch, { devEndpoints: deps.devEndpoints === true });
      model = r.model;
      await fsp.writeFile(req.hasil, r.bytes);
      await catat({ at: now(), project_id: p, job_id: j, footage: fid, model, ok: true, biaya: cfg.harga_per_gambar, mata_uang: cfg.budget.currency });
      await updateOutfitState(ws, p, j, (x) => {
        x.gambar[fid] = { ...(x.gambar[fid] ?? { ulang: 0 }), status: 'siap', alasan: null, model, at: now(), dipakai_ulang: false };
      });
      await audit(ws, { op: 'outfit.gambar', actor: 'system', outcome: 'ok', project_id: p, job_id: j, footage: fid, model });
    } catch (e) {
      const alasan = e instanceof ImageGenError ? e.message : `Gagal membuat gambar: ${e instanceof Error ? e.message : String(e)}`;
      if (!(e instanceof ImageGenError && e.kind === 'config')) await catat({ at: now(), project_id: p, job_id: j, footage: fid, model, ok: false, biaya: null, mata_uang: cfg.budget.currency });
      await updateOutfitState(ws, p, j, (x) => {
        x.gambar[fid] = { ...(x.gambar[fid] ?? { ulang: 0, model: null }), status: 'gagal', alasan, at: now() };
      });
      await audit(ws, { op: 'outfit.gambar', actor: 'system', outcome: 'failed', project_id: p, job_id: j, footage: fid, alasan: alasan.slice(0, 200) });
    } finally {
      if (pesan) dipesan -= 1; // nothing was recorded (a setting problem): give the reservation back
    }
  };
  const appendLedger = async (x: Pakai) => {
    await fsp.mkdir(deps.stateDir, { recursive: true, mode: 0o700 });
    await fsp.appendFile(ledgerFile, JSON.stringify(x) + '\n', { mode: 0o600 });
  };

  /**
   * Make sure every picture of a finished siapkan job is made, reused or queued (also after a server
   * restart: called when the page asks for the run).
   */
  // One ensure at a time per run: the engine hook and the page may ask at the same moment, and two
  // passes must never queue the same (paid) picture twice.
  const ensuring = new Map<string, Promise<void>>();
  const sedangMulai = new Set<string>(); // job yang sedang diproses "buat-gambar"
  const ensure = (p: string, j: string): Promise<void> => {
    const k = `${p}/${j}`;
    const next = (ensuring.get(k) ?? Promise.resolve()).then(() => ensureOnce(p, j));
    const tail = next.catch(() => undefined);
    ensuring.set(k, tail);
    void tail.then(() => {
      if (ensuring.get(k) === tail) ensuring.delete(k);
    });
    return next;
  };
  const ensureOnce = async (p: string, j: string) => {
    const doc = await readSiapkanDoc(ws, p, j);
    if (!doc) return;
    const st = await readOutfitState(ws, p, j);
    if (st.berhenti) return;
    const jdir = engineJobDir(ws, p, j);
    const mulai = st.mulai_gambar !== false;
    for (const it of doc.items) {
      const g = st.gambar[it.footage];
      // §33.4: ganti footage tanpa ganti baju tidak butuh gambar: langsung dianggap siap.
      if (it.perlu_gambar === false) {
        if (g?.status !== 'siap') {
          await updateOutfitState(ws, p, j, (x) => {
            x.gambar[it.footage] = { status: 'siap', ulang: 0, alasan: null, model: null, at: now(), dipakai_ulang: false };
          });
        }
        continue;
      }
      if (!mulai) continue; // gambar menunggu tim menekan "Buat gambar"
      const ada = await fsp.stat(path.join(jdir, 'out', it.hasil!)).then(() => true, () => false);
      if (g?.status === 'siap' && ada) continue;
      if (g?.status === 'gagal') continue; // the team decides (Ulang) — no silent retries that cost money
      if (g?.status === 'membuat' && queued(p, j, it.footage)) continue;
      if (queued(p, j, it.footage)) continue;
      // A look change: the same frame + prompt + catalog photos in the earlier run → reuse its picture.
      if (st.salin_dari && !g) {
        const lama = await readSiapkanDoc(ws, p, st.salin_dari).catch(() => null);
        const li = lama?.items.find((x) => x.footage === it.footage);
        const fpBaru = await outfitFingerprint(ws, p, j, it.footage);
        const fpLama = li ? await outfitFingerprint(ws, p, st.salin_dari, it.footage) : null;
        const fileLama = li?.hasil ? path.join(engineJobDir(ws, p, st.salin_dari), 'out', li.hasil) : null;
        if (fpBaru && fpBaru === fpLama && fileLama && (await fsp.stat(fileLama).then(() => true, () => false))) {
          await fsp.copyFile(fileLama, path.join(jdir, 'out', it.hasil!));
          const lst = await readOutfitState(ws, p, st.salin_dari);
          await updateOutfitState(ws, p, j, (x) => {
            x.gambar[it.footage] = { status: 'siap', ulang: lst.gambar[it.footage]?.ulang ?? 0, alasan: null, model: lst.gambar[it.footage]?.model ?? null, at: now(), dipakai_ulang: true };
          });
          continue;
        }
      }
      await updateOutfitState(ws, p, j, (x) => {
        x.gambar[it.footage] = { ...(x.gambar[it.footage] ?? { ulang: 0, model: null, alasan: null }), status: 'menunggu', at: now() };
      });
      queue.push({ p, j, fid: it.footage });
    }
    pump();
    await maybeRakit(p, j);
  };

  const onSettled = (s: EngineStatus) => {
    if (s.mode !== 'outfit' || s.state !== 'siap') return;
    void (async () => {
      if (await isOutfitSiapkan(ws, s.project_id, s.job_id)) await ensure(s.project_id, s.job_id);
    })().catch((e: unknown) => deps.onError?.(e));
  };

  /**
   * §33.4: `pola_dari` → pola.json oleh SERVER. Angka pola dari browser ditolak. Sound = video contoh pola
   * kalau browser tidak mengirim sendiri.
   */
  const bentukPola = async (projectId: string, sourcesIn: unknown, outfitIn: unknown) => {
    if (outfitIn === undefined) return { sources: sourcesIn, outfit: { tahap: 'siapkan' } };
    if (typeof outfitIn !== 'object' || outfitIn === null || Array.isArray(outfitIn)) throw new ApiError(400, 'BAD_REQUEST', 'Pengaturan ganti baju tidak sah: muat ulang halaman');
    const { pola_dari, ...rest } = outfitIn as Record<string, unknown>;
    for (const k of ['pola', 'pola_data']) {
      if (k in rest) throw new ApiError(400, 'BAD_REQUEST', 'Angka pola tidak diterima dari halaman: pilih pola lewat daftar pola');
    }
    // `tahap` dari browser tidak dipercaya: selalu ditimpa 'siapkan' (tahap rakit hanya dibuat server).
    const outfit: Record<string, unknown> = { ...rest, tahap: 'siapkan' };
    if (pola_dari === undefined) return { sources: sourcesIn, outfit };
    // Mode pola: gambar AI berbayar hanya boleh mulai lewat "buat-gambar" (cek kunci, batas, dan perkiraan total biaya).
    outfit.mulai_gambar = false;
    const dari = validatePolaDari(pola_dari);
    const pu = await polaUntukOutfit(ws, projectId, dari);
    outfit.pola_data = pu.pola;
    const sources = Array.isArray(sourcesIn) ? [...sourcesIn] : [];
    if (typeof outfit.sound !== 'string') {
      const sama = sources.find((s) => (s as { ref?: { version_id?: unknown } } | null)?.ref?.version_id === pu.sound.version_id) as { kunci?: unknown } | undefined;
      if (sama && typeof sama.kunci === 'string') outfit.sound = sama.kunci;
      else {
        if (sources.some((s) => (s as { kunci?: unknown } | null)?.kunci === '$sumber:sound')) throw new ApiError(400, 'BAD_REQUEST', 'Sound disebut dua kali: pilih satu sound saja');
        sources.push({ kunci: '$sumber:sound', ref: pu.sound });
        outfit.sound = '$sumber:sound';
      }
    }
    return { sources, outfit };
  };

  /** Perkiraan biaya gambar AI: jumlah gambar × harga per gambar (null bila harga belum diisi). */
  const perkiraanBiaya = async (jumlah: number, role: Role) => {
    const u = await usage();
    const dasar = { jumlah_gambar: jumlah, harga_per_gambar: u.harga_per_gambar, total: u.harga_per_gambar === null ? null : Math.round(u.harga_per_gambar * jumlah * 100) / 100, mata_uang: u.mata_uang };
    // Batas bulanan dan pemakaian AI gambar milik owner (roles.ts): peran lain hanya melihat harga dan total.
    return role === 'owner' ? { ...dasar, batas: u.batas, terpakai: u.biaya } : dasar;
  };

  /** Job lama bisa menyimpan alasan gambar berisi angka batas ("... tercapai (X dari Y IDR, N gambar)"): hanya owner boleh melihatnya. */
  const untukPeran = <V extends { items: { gambar: { alasan: string | null } }[] }>(v: V, role: Role): V => {
    if (role === 'owner') return v;
    const bersih = (t: string | null) => {
      if (t === null || !/\d/.test(t)) return t;
      const x = t.replace(/\s*\([^)]*\d[^)]*\)/g, '').replace(/\s{2,}/g, ' ').trim();
      return /batas biaya/i.test(x) && !/hubungi owner/i.test(x) ? `${x}, hubungi owner` : x;
    };
    return { ...v, items: v.items.map((i) => ({ ...i, gambar: { ...i.gambar, alasan: bersih(i.gambar.alasan) } })) };
  };

  const needSiapkan = async (p: string, j: string) => {
    await readProject(ws, p);
    if (!(await isOutfitSiapkan(ws, p, j))) throw new ApiError(400, 'BAD_REQUEST', 'Job ini bukan Ganti Outfit (tahap siapkan)');
  };

  /** Job ini berpola (outfit.pola ada di job.json)? */
  const readJobOutfitPola = async (p: string, j: string): Promise<boolean> => {
    const job = await fsp.readFile(path.join(engineJobDir(ws, p, j), 'job.json'), 'utf8').then((t) => JSON.parse(t) as { outfit?: { pola?: unknown } }).catch(() => null);
    return job?.outfit?.pola !== undefined;
  };

  /** Job berpola yang sudah diganti job baru, atau gambarnya masih dibuat: tidak boleh membuat job baru (gambar tidak dibayar dua kali). */
  const tolakBilaGambarJalan = async (p: string, j: string) => {
    const st = await readOutfitState(ws, p, j);
    if (st.diganti_oleh) throw new ApiError(409, 'BUSY', 'Pilihan ini sudah diganti di job baru, muat ulang halaman');
    if (st.mulai_gambar !== true) return;
    const doc = await readSiapkanDoc(ws, p, j);
    const belum = !doc || doc.items.some((i) => i.perlu_gambar !== false && !['siap', 'gagal'].includes(st.gambar[i.footage]?.status ?? ''));
    if (belum) throw new ApiError(409, 'BUSY', 'Gambar masih dibuat: tunggu selesai atau muat ulang halaman');
  };

  const routes: Route[] = [
    {
      method: 'GET',
      path: '/api/katalog/:brand_id',
      handle: async ({ params }) => ({ katalog: await readKatalog(ws, params.brand_id!) }),
    },
    {
      method: 'POST',
      path: '/api/katalog/:brand_id',
      handle: async ({ req, params, actor }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh mengubah katalog');
        const body = await readJsonBody(req);
        onlyKeys(body, ['produk', 'expected_revision']);
        const k = await saveKatalog(ws, params.brand_id!, { produk: body.produk }, body.expected_revision);
        await audit(ws, { op: 'katalog.save', actor, outcome: 'ok', brand_id: params.brand_id!, produk: k.produk.length });
        return { katalog: k };
      },
    },
    {
      method: 'GET',
      path: '/api/ai/gambar/pakai',
      handle: async () => ({ pakai: await usage() }),
    },
    {
      method: 'POST',
      path: '/api/projects/:project_id/outfit',
      handle: async ({ req, params, actor }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const body = await readJsonBody(req);
        onlyKeys(body, ['sources', 'outfit']);
        const { sources, outfit } = await bentukPola(params.project_id!, body.sources, body.outfit);
        const input = validateEngineJob({ mode: 'outfit', project_id: params.project_id, sources, outfit });
        const tahan = input.outfit?.mulai_gambar === false;
        // Gambar belum dimulai (langkah 3): kunci AI baru dicek di "Buat gambar".
        if (!tahan) await harusSiap();
        const job = await deps.engine.enqueue(input.project_id, () =>
          prepareEngineJob(ws, input).then(async (s) => {
            if (tahan) {
              await updateOutfitState(ws, input.project_id, s.job_id, (x) => {
                x.mulai_gambar = false;
              });
            }
            return s;
          }),
        );
        return { job };
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:project_id/outfit/:job_id',
      handle: async ({ params, role }) => {
        const p = params.project_id!;
        const j = jobParam(params.job_id);
        await needSiapkan(p, j);
        const s = await readEngineStatus(ws, p, j);
        if (s.state === 'siap') await ensure(p, j).catch((e: unknown) => deps.onError?.(e));
        const view = await readOutfitView(ws, p, j);
        return { outfit: { ...untukPeran(view, role), perkiraan_biaya: await perkiraanBiaya(view.perkiraan_gambar, role) }, ulang_maks: ULANG_MAKS };
      },
    },
    {
      method: 'GET',
      path: '/api/projects/:project_id/outfit/:job_id/gambar/:footage/:jenis',
      handle: async ({ req, res, params }) => {
        const j = jobParam(params.job_id);
        await needSiapkan(params.project_id!, j);
        const img = await readOutfitImage(ws, params.project_id!, j, params.footage ?? '', params.jenis ?? '');
        await sendBytes(req, res, { size: img.bytes.length, mime: img.mime, open: async (r) => Readable.from(r ? img.bytes.subarray(r.start, r.end + 1) : img.bytes) });
        return undefined;
      },
    },
    {
      // Make one picture again (same look). Max ULANG_MAKS per footage; a failed picture may always be retried.
      method: 'POST',
      path: '/api/projects/:project_id/outfit/:job_id/ulang',
      handle: async ({ req, params, actor, role }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const p = params.project_id!;
        const j = jobParam(params.job_id);
        await needSiapkan(p, j);
        const body = await readJsonBody(req);
        onlyKeys(body, ['footage', 'mesin']);
        const mesin = mesinDari(body.mesin);
        if (mesin) await harusSiap(mesin);
        const fid = typeof body.footage === 'string' && FID.test(body.footage) ? body.footage : null;
        const doc = await readSiapkanDoc(ws, p, j);
        if (!fid || !doc?.items.some((i) => i.footage === fid)) throw new ApiError(400, 'BAD_REQUEST', 'footage tidak ada di job ini');
        const st = await readOutfitState(ws, p, j);
        if (doc.items.find((i) => i.footage === fid)?.perlu_gambar === false) throw new ApiError(400, 'BAD_REQUEST', 'Adegan ini tidak ganti baju: tidak ada gambar untuk diulang');
        if (st.mulai_gambar === false) throw new ApiError(409, 'BUSY', 'Gambar belum dimulai: tekan "Buat gambar" dulu');
        const g = st.gambar[fid];
        if (g?.status === 'membuat' || g?.status === 'menunggu') throw new ApiError(409, 'BUSY', 'Gambar ini sedang dibuat');
        const hitung = g?.status === 'siap';
        if (hitung && (g?.ulang ?? 0) >= ULANG_MAKS) throw new ApiError(409, 'BUSY', `Gambar ini sudah dibuat ulang ${ULANG_MAKS}x; ganti look kalau masih kurang pas`);
        await updateOutfitState(ws, p, j, (x) => {
          x.berhenti = false;
          x.rakit_job = null;
          if (mesin) x.mesin = mesin;
          x.gambar[fid] = { ...(x.gambar[fid] ?? { model: null }), status: 'menunggu', ulang: (x.gambar[fid]?.ulang ?? 0) + (hitung ? 1 : 0), alasan: null, at: now(), dipakai_ulang: false };
        });
        queue.push({ p, j, fid });
        pump();
        await audit(ws, { op: 'outfit.ulang', actor, outcome: 'ok', project_id: p, job_id: j, footage: fid });
        return { outfit: untukPeran(await readOutfitView(ws, p, j), role) };
      },
    },
    {
      // Change looks / whose clothes / texts: a new siapkan job; unchanged pictures are reused.
      method: 'POST',
      path: '/api/projects/:project_id/outfit/:job_id/ubah',
      handle: async ({ req, params, actor }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const p = params.project_id!;
        const j = jobParam(params.job_id);
        await needSiapkan(p, j);
        const body = await readJsonBody(req);
        onlyKeys(body, ['look', 'target', 'teks_atas', 'judul_akhir', 'sub_akhir', 'kunci', 'logo_pola', 'penutup', 'lambat_ketukan']);
        // Job berpola: gambar AI berbayar hanya boleh dimulai lewat "buat-gambar" (cek kunci AI gambar, batas, perkiraan total).
        // Jadi job baru dari sini SELALU menahan gambar, walau job lamanya sudah membuat gambar; job lama yang sudah diganti
        // atau gambarnya masih dibuat tidak bisa diubah lagi (dua tab / dua anggota tim tidak membayar dua kali).
        const berpola = (await readJobOutfitPola(p, j)) === true;
        const kunciMulai = `${p}/${j}`;
        if (berpola) {
          if (sedangMulai.has(kunciMulai)) throw new ApiError(409, 'BUSY', 'Permintaan lain untuk pilihan ini sedang diproses; muat ulang halaman dulu');
          sedangMulai.add(kunciMulai);
        }
        try {
          if (berpola) await tolakBilaGambarJalan(p, j);
          const input = await outfitChangeInput(ws, p, j, berpola ? { ...body, mulai_gambar: false } : body);
          const lama = await readOutfitState(ws, p, j);
          const job = await deps.engine.enqueue(p, () =>
            prepareEngineJob(ws, input).then(async (s) => {
              await updateOutfitState(ws, p, s.job_id, (x) => {
                x.salin_dari = j;
                if (lama.mesin) x.mesin = lama.mesin;
                if (berpola || lama.mulai_gambar === false) x.mulai_gambar = false;
              });
              if (berpola) {
                await updateOutfitState(ws, p, j, (x) => {
                  x.diganti_oleh = s.job_id;
                });
              }
              return s;
            }),
          );
          return { job };
        } finally {
          if (berpola) sedangMulai.delete(kunciMulai);
        }
      },
    },
    {
      // §33.4 langkah 3 "Buat gambar": mulai gambar AI. Isi sama dengan job ini → job ini jalan; beda → job siapkan baru
      // (gambar dengan sidik sama dipakai lagi). Kunci AI gambar dan anggaran dicek SEBELUM mulai.
      method: 'POST',
      path: '/api/projects/:project_id/outfit/:job_id/buat-gambar',
      handle: async ({ req, params, actor, role }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const p = params.project_id!;
        const j = jobParam(params.job_id);
        await needSiapkan(p, j);
        const body = await readJsonBody(req);
        const { mesin: mesinIn, ...isi } = body as Record<string, unknown>;
        onlyKeys(isi, ['look', 'kunci', 'logo_pola', 'penutup', 'lambat_ketukan', 'teks_atas']);
        const mesin = mesinDari(mesinIn);
        // Gambar berbayar tidak boleh dimulai dua kali dari job yang sama (dua tab, dua anggota tim, halaman lama):
        // satu permintaan sekali jalan per job, dan job yang sudah digantikan job baru tidak bisa dipakai lagi.
        const kunciMulai = `${p}/${j}`;
        if (sedangMulai.has(kunciMulai)) throw new ApiError(409, 'BUSY', 'Gambar sedang dimulai oleh permintaan lain; muat ulang halaman dulu');
        sedangMulai.add(kunciMulai);
        try {
          if ((await readOutfitState(ws, p, j)).diganti_oleh) throw new ApiError(409, 'BUSY', 'Gambar sudah dimulai di job baru, muat ulang halaman');
          const dipilih = mesin ?? (await readOutfitState(ws, p, j)).mesin ?? 'otomatis';
          await harusSiap(dipilih);
          const input = await outfitChangeInput(ws, p, j, { ...isi, mulai_gambar: true });
          const jumlah = (await readSiapkanDoc(ws, p, j))?.items.filter((i) => i.perlu_gambar !== false).length ?? 0;
          try {
            await checkBudget(role);
            const u = await usage();
            if (u.batas !== null && u.harga_per_gambar !== null && jumlah > 0 && u.biaya + u.harga_per_gambar * jumlah > u.batas) {
              throw new ImageGenError(
                role === 'owner'
                  ? `Perkiraan biaya ${jumlah} gambar (${Math.round(u.harga_per_gambar * jumlah * 100) / 100} ${u.mata_uang}) melewati batas bulan ini (terpakai ${u.biaya} dari ${u.batas} ${u.mata_uang})`
                  : `Perkiraan biaya ${jumlah} gambar melewati batas bulan ini, hubungi owner`,
                'quota',
              );
            }
          } catch (e) {
            if (e instanceof ImageGenError) throw new ApiError(409, 'BUSY', e.message);
            throw e;
          }
          if (await outfitSama(ws, p, j, input)) {
            await updateOutfitState(ws, p, j, (x) => {
              x.mulai_gambar = true;
              x.berhenti = false;
              x.mesin = dipilih;
            });
            await audit(ws, { op: 'outfit.buat_gambar', actor, outcome: 'ok', project_id: p, job_id: j, baru: false });
            await ensure(p, j).catch((e: unknown) => deps.onError?.(e));
            return { job: await readEngineStatus(ws, p, j), baru: false };
          }
          await tolakBilaGambarJalan(p, j); // look beda selagi gambar job ini masih dibuat: ditolak, bukan job baru yang membayar ulang
          const job = await deps.engine.enqueue(p, () =>
            prepareEngineJob(ws, input).then(async (s) => {
              await updateOutfitState(ws, p, s.job_id, (x) => {
                x.salin_dari = j;
                x.mulai_gambar = true;
                x.mesin = dipilih;
              });
              await updateOutfitState(ws, p, j, (x) => {
                x.diganti_oleh = s.job_id;
              });
              return s;
            }),
          );
          await audit(ws, { op: 'outfit.buat_gambar', actor, outcome: 'ok', project_id: p, job_id: job.job_id, baru: true });
          return { job, baru: true };
        } finally {
          sedangMulai.delete(kunciMulai);
        }
      },
    },
    {
      // Pratinjau kasar klip jalan satu adegan (hanya out/outfit/<id>_jalan.mp4 job ini).
      method: 'GET',
      path: '/api/projects/:project_id/outfit/:job_id/klip/:footage',
      handle: async ({ req, res, params }) => {
        const p = params.project_id!;
        const j = jobParam(params.job_id);
        await needSiapkan(p, j);
        const fid = params.footage ?? '';
        const doc = await readSiapkanDoc(ws, p, j);
        if (!FID.test(fid) || !doc?.items.some((i) => i.footage === fid)) throw new ApiError(404, 'NOT_FOUND', 'Adegan tidak ada di job ini');
        const dir = await fsp.realpath(path.join(engineJobDir(ws, p, j), 'out', 'outfit')).catch(() => null);
        const file = dir ? await fsp.realpath(path.join(dir, `${fid}_jalan.mp4`)).catch(() => null) : null;
        if (!dir || !file || path.dirname(file) !== dir) throw new ApiError(404, 'NOT_FOUND', 'Klip belum ada');
        const st = await fsp.stat(file);
        await sendBytes(req, res, { size: st.size, mime: 'video/mp4', open: async (range) => createReadStream(file, range ? { start: range.start, end: range.end } : {}) });
        return undefined;
      },
    },
    {
      method: 'POST',
      path: '/api/projects/:project_id/outfit/:job_id/berhenti',
      handle: async ({ params, actor, role }) => {
        if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh menjalankan mesin');
        const p = params.project_id!;
        const j = jobParam(params.job_id);
        await needSiapkan(p, j);
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i]!.p === p && queue[i]!.j === j) queue.splice(i, 1);
        await updateOutfitState(ws, p, j, (x) => {
          x.berhenti = true;
          for (const g of Object.values(x.gambar)) {
            if (g.status !== 'menunggu') continue;
            g.status = 'gagal';
            g.alasan = 'Dihentikan tim';
          }
        });
        return { outfit: untukPeran(await readOutfitView(ws, p, j), role) };
      },
    },
  ];

  return {
    routes,
    onSettled,
    /** Server stop: no new picture starts; those in flight finish (or time out). */
    stop: async () => {
      stopped = true;
      queue.length = 0;
      await Promise.all(pekerja);
    },
    /** Test helper: wait until the picture queue is empty. */
    idle: async () => {
      while (pekerja.size) await Promise.all(pekerja);
    },
  };
}
export type Outfit = ReturnType<typeof createOutfit>;
