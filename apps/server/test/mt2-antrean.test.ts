import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/errors.js';
import { createMt2Antrean } from '../src/mt2/antrean.js';
import { Mt2MesinError, type Mt2Tugas } from '../src/mt2/kontrak.js';

const jeda = (ms = 10) => new Promise((r) => setTimeout(r, ms));

/** A task body held until the test releases it; aborting rejects like a real cancel. */
function tahanan() {
  const lepas: (() => void)[] = [];
  const dipanggil: string[] = [];
  const buat = (nama: string) => (signal: AbortSignal) =>
    new Promise<void>((res, rej) => {
      dipanggil.push(nama);
      lepas.push(res);
      signal.addEventListener('abort', () => rej(new Error('batal')));
    });
  return { buat, dipanggil, lepasSemua: () => lepas.splice(0).forEach((f) => f()) };
}
const tambah = (q: ReturnType<typeof createMt2Antrean>, jalur: Mt2Tugas['jalur'], nama: string, jalan: (s: AbortSignal) => Promise<void>, extra: Partial<Parameters<typeof q.tambah>[0]> = {}) =>
  q.tambah({ jenis: jalur === 'ai' ? 'gerak' : 'qc', jalur, project_id: 'p1', brand_id: 'b1', label: nama, sasaran: nama, jalan, ...extra });

describe('MT2 antrean', () => {
  it('lane ai runs 2 at a time, lane lokal 1, and the two lanes do not block each other; FIFO inside a lane', async () => {
    const q = createMt2Antrean();
    const h = tahanan();
    for (const n of ['a1', 'a2', 'a3', 'a4']) tambah(q, 'ai', n, h.buat(n));
    for (const n of ['l1', 'l2']) tambah(q, 'lokal', n, h.buat(n));
    await jeda();
    expect(h.dipanggil).toEqual(['a1', 'a2', 'l1']);
    expect(q.daftar().filter((t) => t.state === 'jalan')).toHaveLength(3);
    h.lepasSemua();
    await jeda();
    expect(h.dipanggil).toEqual(['a1', 'a2', 'l1', 'a3', 'a4', 'l2']);
    h.lepasSemua();
    await q.diam();
    expect(q.daftar().every((t) => t.state === 'siap' && t.mulai_at !== null && t.selesai_at !== null)).toBe(true);
  });

  it('cancel: a queued task never runs, a running one is aborted, and the freed lane takes the next', async () => {
    const q = createMt2Antrean();
    const h = tahanan();
    const [t1, t2, t3] = ['x1', 'x2', 'x3'].map((n) => tambah(q, 'ai', n, h.buat(n)));
    const t4 = tambah(q, 'ai', 'x4', h.buat('x4'));
    await jeda();
    expect(h.dipanggil).toEqual(['x1', 'x2']);
    expect(q.batal(t3!.tugas_id)).toBe(true); // queued
    expect(q.daftar().find((t) => t.tugas_id === t3!.tugas_id)).toMatchObject({ state: 'batal', alasan: 'Dibatalkan' });
    expect(q.batal(t1!.tugas_id)).toBe(true); // running
    await jeda();
    expect(q.daftar().find((t) => t.tugas_id === t1!.tugas_id)?.state).toBe('batal');
    expect(h.dipanggil).toEqual(['x1', 'x2', 'x4']); // x3 skipped, x4 took the freed place
    expect(q.batal(t1!.tugas_id)).toBe(false); // already over
    expect(q.batal('tidak-ada')).toBe(false);
    h.lepasSemua();
    await q.diam();
    expect(q.daftar().find((t) => t.tugas_id === t2!.tugas_id)?.state).toBe('siap');
    expect(q.daftar().find((t) => t.tugas_id === t4.tugas_id)?.state).toBe('siap');
  });

  it('a task that finishes OK after being cancelled still ends as batal', async () => {
    const q = createMt2Antrean();
    let selesai!: () => void;
    const t = tambah(q, 'ai', 'y1', () => new Promise<void>((r) => (selesai = r)));
    await jeda();
    q.batal(t.tugas_id);
    selesai();
    await q.diam();
    expect(q.daftar()[0]).toMatchObject({ state: 'batal', alasan: 'Dibatalkan' });
  });

  it('batalSemua filters by project, kind and target prefix', async () => {
    const q = createMt2Antrean();
    const h = tahanan();
    tambah(q, 'ai', 'v1/a1', h.buat('1'), { project_id: 'p1' });
    tambah(q, 'ai', 'v1/a2', h.buat('2'), { project_id: 'p1' });
    tambah(q, 'ai', 'v2/a1', h.buat('3'), { project_id: 'p1' });
    tambah(q, 'ai', 'v1/a1', h.buat('4'), { project_id: 'p2' });
    tambah(q, 'lokal', 'v1/a1', h.buat('5'), { project_id: 'p1', jenis: 'qc' });
    await jeda();
    expect(q.batalSemua({ project_id: 'p1', jenis: 'gerak', sasaranAwalan: 'v1/' })).toBe(2);
    await jeda();
    expect(q.daftar({ project_id: 'p1', jenis: 'gerak' }).map((t) => t.state)).toEqual(['batal', 'batal', 'jalan']);
    expect(q.daftar({ project_id: 'p2' })[0]!.state).toBe('jalan');
    expect(q.batalSemua({ project_id: 'p1' })).toBe(2); // the rest of p1: v2/a1 and the qc task
    h.lepasSemua();
    await jeda();
    q.batalSemua({});
    await q.diam();
  });

  it('sedangDibuat is true only while queued or running', async () => {
    const q = createMt2Antrean();
    const h = tahanan();
    tambah(q, 'ai', 'v9/a9', h.buat('z'));
    expect(q.sedangDibuat('v9/a9')).toBe(true);
    expect(q.sedangDibuat('v9/a8')).toBe(false);
    await jeda();
    h.lepasSemua();
    await q.diam();
    expect(q.sedangDibuat('v9/a9')).toBe(false);
  });

  it('failures: known errors show their message; unknown ones show a generic text (no leak) and reach onError', async () => {
    const galat: unknown[] = [];
    const q = createMt2Antrean({ onError: (e) => galat.push(e) });
    tambah(q, 'ai', 'e1', async () => {
      throw new Mt2MesinError('Kuota habis', 'quota');
    });
    tambah(q, 'ai', 'e2', async () => {
      throw new ApiError(402, 'BUDGET_EXCEEDED', 'Batas harian terlewati');
    });
    tambah(q, 'ai', 'e3', async () => {
      throw new Error('C:\\rahasia\\kunci sk-abc123 gagal');
    });
    tambah(q, 'ai', 'e4', async () => {
      throw new Mt2MesinError('x'.repeat(500), 'lain');
    });
    await q.diam();
    const t = Object.fromEntries(q.daftar().map((x) => [x.sasaran, x]));
    expect(t.e1).toMatchObject({ state: 'gagal', alasan: 'Kuota habis' });
    expect(t.e2).toMatchObject({ state: 'gagal', alasan: 'Batas harian terlewati' });
    expect(t.e3!.state).toBe('gagal');
    expect(t.e3!.alasan).not.toContain('sk-abc123');
    expect(t.e3!.alasan).not.toContain('rahasia');
    expect(t.e4!.alasan).toHaveLength(300);
    expect(galat).toHaveLength(1);
    // a failing task does not block the lane
    let jalan = false;
    tambah(q, 'ai', 'ok', async () => {
      jalan = true;
    });
    await q.diam();
    expect(jalan).toBe(true);
  });

  it('keeps only the last `simpan` finished tasks but never drops a live one', async () => {
    const q = createMt2Antrean({ simpan: 3 });
    for (let i = 0; i < 8; i++) tambah(q, 'lokal', `s${i}`, async () => undefined);
    await q.diam();
    expect(q.daftar().map((t) => t.sasaran)).toEqual(['s5', 's6', 's7']);
    const h = tahanan();
    tambah(q, 'lokal', 'hidup', h.buat('hidup'));
    for (let i = 0; i < 4; i++) tambah(q, 'ai', `t${i}`, async () => undefined);
    await jeda(30);
    expect(q.daftar().some((t) => t.sasaran === 'hidup' && t.state === 'jalan')).toBe(true);
    h.lepasSemua();
    await q.diam();
  });

  it('diam resolves at once when idle; stopAll aborts everything and refuses new work', async () => {
    const q = createMt2Antrean();
    await q.diam();
    const h = tahanan();
    for (const n of ['b1', 'b2', 'b3']) tambah(q, 'ai', n, h.buat(n));
    await jeda();
    await q.stopAll();
    expect(q.daftar().map((t) => t.state)).toEqual(['batal', 'batal', 'batal']);
    expect(h.dipanggil).toEqual(['b1', 'b2']);
    expect(() => tambah(q, 'ai', 'b4', h.buat('b4'))).toThrowError(/berhenti/);
  });

  it('ids are unique and tasks start as antre with null times', () => {
    const q = createMt2Antrean({ now: () => 1000 });
    const a = tambah(q, 'lokal', 'u1', async () => undefined);
    const b = tambah(q, 'lokal', 'u2', async () => undefined);
    expect(a.tugas_id).not.toBe(b.tugas_id);
    expect(a).toMatchObject({ state: 'antre', mulai_at: null, selesai_at: null, dibuat_at: 1000, alasan: null });
    return q.diam();
  });
});
