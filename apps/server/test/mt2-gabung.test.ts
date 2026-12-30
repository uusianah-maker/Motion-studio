import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { StorageService, loadRegistry } from '../src/core.js';
import type { Mt2Hasil, Mt2ProyekView } from '../src/mt2/kontrak.js';
import { crc32 } from '../src/mt2/lokal/zip.js';
import { bacaHasil, bacaInti, bacaMusik, fileProyek, hasilPath, musikPath, tulisJson } from '../src/mt2/simpan.js';
import { type Mt2Uji, siapkanMt2 } from './mt2/bantu.js';
import { PROYEK, ambil, buatM4a, semai, semaiKlip } from './mt2/bantu-gerak.js';

const U = `/api/mt2/proyek/${PROYEK}`;

const probe = (file: string) =>
  new Promise<{ w: number; h: number; fps: number; durasi: number; vcodec: string; acodec: string | null }>((res, rej) =>
    execFile('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,avg_frame_rate,duration', '-show_entries', 'format=duration', '-of', 'json', file], (e, out) => {
      if (e) return rej(e);
      const j = JSON.parse(out) as { streams: { codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate?: string }[]; format: { duration: string } };
      const v = j.streams.find((s) => s.codec_type === 'video')!;
      const a = j.streams.find((s) => s.codec_type === 'audio');
      const [n, d] = (v.avg_frame_rate ?? '0/1').split('/').map(Number);
      res({ w: v.width!, h: v.height!, fps: n! / d!, durasi: Number(j.format.duration), vcodec: v.codec_name, acodec: a?.codec_name ?? null });
    }),
  );

const setMusik = async (t: Mt2Uji, pilihan: string, ref: unknown = null) => tulisJson(fileProyek(t.ws, PROYEK, 'musik'), { pilihan, status: 'siap', durasi: 6, ref, alasan: null, diubah_at: 1 });

/** Reads the central directory of a ZIP the way unzip does. */
function bacaZip(buf: Buffer) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThan(0);
  const n = buf.readUInt16LE(eocd + 10);
  const pos = buf.readUInt32LE(eocd + 16);
  const ukPusat = buf.readUInt32LE(eocd + 12);
  expect(pos + ukPusat + 22).toBe(buf.length);
  const out: { nama: string; crc: number; ukuran: number; metode: number; data: Buffer }[] = [];
  let p = pos;
  for (let i = 0; i < n; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const metode = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const ukuran = buf.readUInt32LE(p + 24);
    const ln = buf.readUInt16LE(p + 28);
    const lx = buf.readUInt16LE(p + 30);
    const lk = buf.readUInt16LE(p + 32);
    const lokal = buf.readUInt32LE(p + 42);
    const nama = buf.toString('utf8', p + 46, p + 46 + ln);
    expect(buf.readUInt32LE(lokal)).toBe(0x04034b50);
    const mulai = lokal + 30 + buf.readUInt16LE(lokal + 26) + buf.readUInt16LE(lokal + 28);
    out.push({ nama, crc, ukuran, metode, data: buf.subarray(mulai, mulai + ukuran) });
    p += 46 + ln + lx + lk;
  }
  return out;
}

describe('MT2 gabung (langkah 8)', () => {
  it('the light copy for the Editor is asked for before the result shows as ready; a failed copy does not fail the video', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    await semaiKlip(t, lad, { setuju: true });
    await setMusik(t, 'tanpa');
    const dilihat: { vid: string; status: string | undefined }[] = [];
    t.mt2.deps.salinanRingan = async (vid) => {
      dilihat.push({ vid, status: (await bacaHasil(t.ws, PROYEK))[0]?.status });
      throw new Error('ffmpeg');
    };
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    const [h] = await bacaHasil(t.ws, PROYEK);
    expect(h!.status).toBe('siap');
    expect(dilihat).toEqual([{ vid: h!.ref!.version_id, status: 'menggabung' }]);
    // "Buka di Editor": the empty timeline takes the video at its full measured length
    const ms = (await loadRegistry(t.ws)).versions[h!.ref!.version_id]!.probe!.duration_ms;
    const svc = new StorageService(t.ws);
    const p = await svc.editTimeline({ project_id: PROYEK, expected_revision: 0, ops: [{ op: 'add_clip', track_kind: 'video', media: h!.ref!, start_ms: 0, duration_ms: ms }], actor: 'user' });
    expect(p.result.timeline.tracks.flatMap((x) => x.clips)).toHaveLength(1);
  }, 60_000);

  it('joins approved clips into a 1080x1920 30 fps H.264+AAC MP4 of the video length, music cut to it, imported as media', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    await semaiKlip(t, lad, { setuju: true });
    await buatM4a(musikPath(t.ws, PROYEK), 6); // music longer than the 3 s of video
    await setMusik(t, 'contoh');
    const r = await t.panggil<{ proyek: Mt2ProyekView; tugas: { jenis: string; jalur: string }[]; ditolak: unknown[] }>('POST', `${U}/gabung`, {});
    expect(r.tugas).toHaveLength(1);
    expect(r.tugas[0]).toMatchObject({ jenis: 'gabung', jalur: 'lokal' });
    expect(r.ditolak).toEqual([]);
    expect(r.proyek.hasil[0]).toMatchObject({ variasi_id: 'v1', status: 'menggabung' });
    await t.diam();
    const h = (await bacaHasil(t.ws, PROYEK))[0]!;
    expect(h).toMatchObject({ variasi_id: 'v1', status: 'siap', skor_rata: 90, nama_file: 'Motion Transfer V1.mp4', alasan: null });
    expect(h.ref).not.toBeNull();
    const info = await probe(hasilPath(t.ws, PROYEK, 'v1'));
    expect(info).toMatchObject({ w: 1080, h: 1920, fps: 30, vcodec: 'h264', acodec: 'aac' });
    expect(info.durasi).toBeGreaterThan(2.8);
    // 2 clips of 1.5 s fitted to the 4 s of the reference video; the 6 s music is cut to the same length
    expect(info.durasi).toBeGreaterThan(3.8);
    expect(info.durasi).toBeLessThan(4.3);
    expect(h.durasi).toBeGreaterThan(3.8);
    // in the project media, ready for the Editor
    const reg = await loadRegistry(t.ws);
    expect(reg.versions[h.ref!.version_id]).toMatchObject({ media_id: h.ref!.media_id, lifecycle: 'active' });
    // temp folder cleaned
    expect((await fsp.readdir(t.mt2.deps.tmpDir).catch(() => [])).filter((n) => n.startsWith('msc-mt2-k-'))).toEqual([]);
    // joining again adds a version to the same media instead of a new one
    await t.panggil('POST', `${U}/gabung`, { variasi_ids: ['v1'] });
    await t.diam();
    const h2 = (await bacaHasil(t.ws, PROYEK))[0]!;
    expect(h2.status).toBe('siap');
    expect(h2.ref!.media_id).toBe(h.ref!.media_id);
  }, 60_000);

  it('the length follows the owner (durasi_target) or else the reference video, not what the engine returned', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 2, durasiTarget: 6 });
    await semaiKlip(t, lad, { setuju: true });
    await setMusik(t, 'tanpa');
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    let info = await probe(hasilPath(t.ws, PROYEK, 'v1'));
    expect(info.durasi).toBeGreaterThan(5.8);
    expect(info.durasi).toBeLessThan(6.3);
    expect((await bacaHasil(t.ws, PROYEK))[0]!.durasi).toBeGreaterThan(5.8);
    // shorter than the clips: cut
    const inti = await bacaInti(t.ws, PROYEK);
    await tulisJson(fileProyek(t.ws, PROYEK, 'proyek'), { ...inti!, durasi_target: 2 });
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    info = await probe(hasilPath(t.ws, PROYEK, 'v1'));
    expect(info.durasi).toBeGreaterThan(1.8);
    expect(info.durasi).toBeLessThan(2.3);
  }, 90_000);

  it('music shorter than the video: still the video length; "tanpa" gives silence; an uploaded music (media ref) is used', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 2 });
    await semaiKlip(t, lad, { setuju: true });
    await buatM4a(musikPath(t.ws, PROYEK), 1);
    await setMusik(t, 'contoh');
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    let info = await probe(hasilPath(t.ws, PROYEK, 'v1'));
    expect(info.durasi).toBeGreaterThan(2.8);
    expect(info.acodec).toBe('aac');

    await setMusik(t, 'tanpa');
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    info = await probe(hasilPath(t.ws, PROYEK, 'v1'));
    expect(info).toMatchObject({ w: 1080, h: 1920, acodec: 'aac' });
    expect(info.durasi).toBeLessThan(4.3);

    const lagu = path.join(t.dir, 'bahan', 'lagu.m4a');
    await buatM4a(lagu, 5);
    const { StorageService } = await import('../src/core.js');
    const imp = await new StorageService(t.ws).importMedia({ sourcePath: lagu, scope: { kind: 'project', project_id: PROYEK }, display_name: 'lagu.m4a', actor: 'user' });
    await setMusik(t, 'upload', { media_id: imp.media.media_id, version_id: imp.version.version_id });
    expect((await bacaMusik(t.ws, PROYEK)).pilihan).toBe('upload');
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    expect((await bacaHasil(t.ws, PROYEK))[0]).toMatchObject({ status: 'siap' });
    // a chosen music without a file is refused with a reason
    await setMusik(t, 'pustaka', null);
    await expect(t.panggil('POST', `${U}/gabung`, {})).rejects.toMatchObject({ status: 409 });
    expect((await bacaHasil(t.ws, PROYEK))[0]).toMatchObject({ status: 'siap' }); // the ready result is kept
  }, 90_000);

  it('refuses a variation that lacks an approved clip (clear reason), still joins the others; all refused → 409', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 2, adegan: 2 });
    // v2/a2 has a clip but it is not approved; v1 complete
    await semaiKlip(t, lad, { setuju: ['v1/a1', 'v1/a2', 'v2/a1'] });
    await setMusik(t, 'tanpa');
    const r = await t.panggil<{ tugas: unknown[]; ditolak: { variasi_id: string; alasan: string }[] }>('POST', `${U}/gabung`, {});
    expect(r.tugas).toHaveLength(1);
    expect(r.ditolak).toHaveLength(1);
    expect(r.ditolak[0]).toMatchObject({ variasi_id: 'v2' });
    expect(r.ditolak[0]!.alasan).toContain('Adegan 2');
    expect(r.ditolak[0]!.alasan).toContain('disetujui');
    await t.diam();
    const hasil = await bacaHasil(t.ws, PROYEK);
    expect(hasil.find((h) => h.variasi_id === 'v1')!.status).toBe('siap');
    expect(hasil.find((h) => h.variasi_id === 'v2')).toMatchObject({ status: 'gagal', ref: null });
    expect(hasil.find((h) => h.variasi_id === 'v2')!.alasan).toContain('Adegan 2');
    await expect(t.panggil('POST', `${U}/gabung`, { variasi_ids: ['v2'] })).rejects.toMatchObject({ status: 409 });
    await expect(t.panggil('POST', `${U}/gabung`, { variasi_ids: ['v7'] })).rejects.toMatchObject({ status: 400 });
    // no clip at all, music of the example not taken yet
    await setMusik(t, 'contoh');
    await expect(t.panggil('POST', `${U}/gabung`, { variasi_ids: ['v1'] })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('Musik') });
    await expect(fsp.stat(hasilPath(t.ws, PROYEK, 'v2'))).rejects.toThrow();
  }, 60_000);

  it('download: attachment headers, whole file and Range; not ready → 404', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 1, adegan: 1 });
    await semaiKlip(t, lad, { setuju: true });
    await setMusik(t, 'tanpa');
    await expect(ambil(t, `${U}/hasil/v1/unduh`)).rejects.toMatchObject({ status: 404 });
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    const berkas = await fsp.readFile(hasilPath(t.ws, PROYEK, 'v1'));
    const r = await ambil(t, `${U}/hasil/v1/unduh`);
    expect(r.status).toBe(200);
    expect(r.headers['Content-Type']).toBe('video/mp4');
    expect(String(r.headers['Content-Disposition'])).toMatch(/^attachment; filename="Motion Transfer V1\.mp4"; filename\*=UTF-8''Motion%20Transfer%20V1\.mp4$/);
    expect(r.headers['Content-Length']).toBe(berkas.length);
    expect(r.bytes.equals(berkas)).toBe(true);
    const sebagian = await ambil(t, `${U}/hasil/v1/unduh`, { range: 'bytes=10-19' });
    expect(sebagian.status).toBe(206);
    expect(sebagian.bytes.equals(berkas.subarray(10, 20))).toBe(true);
    await expect(ambil(t, `${U}/hasil/zz/unduh`)).rejects.toMatchObject({ status: 400 });
  }, 60_000);

  it('ZIP holds every ready result, stored, with right CRCs and a readable central directory', async () => {
    const t = await siapkanMt2();
    const lad = await semai(t, { variasi: 3, adegan: 1 });
    await semaiKlip(t, lad, { setuju: ['v1/a1', 'v2/a1'] }); // v3 not approved → no result
    await setMusik(t, 'tanpa');
    await expect(ambil(t, `${U}/hasil/zip`)).rejects.toMatchObject({ status: 404 });
    await t.panggil('POST', `${U}/gabung`, {});
    await t.diam();
    const z = await ambil(t, `${U}/hasil/zip`);
    expect(z.status).toBe(200);
    expect(z.headers['Content-Type']).toBe('application/zip');
    expect(String(z.headers['Content-Disposition'])).toContain('attachment;');
    expect(z.headers['Content-Length']).toBe(z.bytes.length);
    const isi = bacaZip(z.bytes);
    expect(isi.map((e) => e.nama)).toEqual(['Motion Transfer V1.mp4', 'Motion Transfer V2.mp4']);
    for (const e of isi) {
      expect(e.metode).toBe(0);
      expect(e.data).toHaveLength(e.ukuran);
      expect(crc32(e.data)).toBe(e.crc);
    }
    for (const [i, v] of ['v1', 'v2'].entries()) expect(isi[i]!.data.equals(await fsp.readFile(hasilPath(t.ws, PROYEK, v)))).toBe(true);
    // the same archive opens with python's zipfile too, when python is around (extra check)
    const tmp = path.join(t.dir, 'x.zip');
    await fsp.writeFile(tmp, z.bytes);
    const hasilPy = await new Promise<string | null>((res) => execFile('python', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip() or "ok", len(z.namelist()))', tmp], (e, out) => res(e ? null : out.trim())));
    if (hasilPy !== null) expect(hasilPy).toBe('ok 2');
    // a failed result is not packed
    const h = await bacaHasil(t.ws, PROYEK);
    expect(h.filter((x: Mt2Hasil) => x.status === 'siap')).toHaveLength(2);
  }, 90_000);

  it('results left "menggabung" after a restart become gagal', async () => {
    const t = await siapkanMt2();
    await semai(t, { variasi: 1, adegan: 1 });
    await tulisJson(fileProyek(t.ws, PROYEK, 'hasil'), [{ variasi_id: 'v1', status: 'menggabung', durasi: null, skor_rata: null, ref: null, nama_file: null, alasan: null, dibuat_at: null }]);
    const { tandaiGabungTerhenti } = await import('../src/mt2/gabung.js');
    await tandaiGabungTerhenti(t.ws, t.mt2.deps, PROYEK);
    expect((await bacaHasil(t.ws, PROYEK))[0]).toMatchObject({ status: 'gagal' });
  });
});
