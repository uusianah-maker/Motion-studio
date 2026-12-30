import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDemoMt2 } from '../src/demo/mockMt2';
import { DaftarTugas, SkorQc } from '../src/views/mt2/pieces';
import {
  LANGKAH_TIM,
  MT2_MAKS_VARIASI,
  aturAktif,
  aturLokasiPakai,
  belumTersedia,
  bolehSetuju,
  durasiDariPilihan,
  jumlahAktif,
  perluSusun,
  pilMesin,
  pilihanDurasi,
  ringkasGerak,
  rupiah,
  saringLokasi,
  skorRataVariasi,
  statusAdegan,
  statusLangkahTim,
  tambahKombinasi,
  tandaLangkah,
  teksHariIni,
  teksPerkiraan,
  warnaNilai,
  warnaSkor,
} from '../src/views/mt2/helpers';
import type { Mt2GambarAdegan, Mt2Perkiraan, Mt2Potongan, Mt2Variasi } from '../src/mt2Api';

const perk = (o: Partial<Mt2Perkiraan> = {}): Mt2Perkiraan => ({ token: 't', jenis: 'adegan', jumlah: 30, satuan: 'gambar', rincian: '6 variasi × 5 adegan = 30 gambar', mesin: 'gpt_image', biaya: 39000, mata_uang: 'IDR', hari_ini: { terpakai: 12000, batas: 300000 }, batas_permintaan: null, dalam_batas: true, catatan: null, berlaku_sampai: Date.now() + 60_000, ...o });
const vari = (n: number, aktif = true): Mt2Variasi => ({ variasi_id: `v${n}`, karakter_id: 'sinta', atasan_id: `a${n}`, bawahan_id: 'b1', lain_id: null, lokasi_id: 'kafe', aktif, asal: 'mesin' });
const klip = (v: string, k: string, status: Mt2Potongan['status'], total?: number): Mt2Potongan => ({ variasi_id: v, adegan_id: k.slice(1), kunci: k, status, sumber: null, model: null, versi: 1, durasi: 3, alasan: null, qc: total === undefined ? null : { total, nilai: { wajah: total, produk: total, gerak: total, bersih: total, lokasi: total }, alasan: [], cara: 'lokal', dinilai_at: 1 }, keputusan: 'belum', diubah_at: null });

describe('rupiah + estimate text', () => {
  it('formats Rupiah with dots', () => {
    expect(rupiah(0)).toBe('Rp 0');
    expect(rupiah(39000)).toBe('Rp 39.000');
    expect(rupiah(1234567)).toBe('Rp 1.234.567');
    expect(rupiah(1299.6)).toBe('Rp 1.300');
  });
  it('writes the estimate line the way the owner approved', () => {
    expect(teksPerkiraan(perk())).toBe('6 variasi × 5 adegan = 30 gambar · ± Rp 39.000');
    expect(teksPerkiraan(perk({ biaya: null }))).toBe('6 variasi × 5 adegan = 30 gambar · harga belum diisi');
    expect(teksHariIni({ terpakai: 12000, batas: 300000 })).toBe('Biaya hari ini Rp 12.000 dari batas Rp 300.000');
    expect(teksHariIni({ terpakai: 0, batas: null })).toContain('tanpa batas');
  });
  it('only lets the owner approve something real, inside the cap and not expired', () => {
    expect(bolehSetuju(null).ok).toBe(false);
    expect(bolehSetuju(perk()).ok).toBe(true);
    expect(bolehSetuju(perk({ biaya: null, dalam_batas: false })).alasan).toMatch(/Harga per item belum diisi/);
    expect(bolehSetuju(perk({ biaya: 60000, batas_permintaan: 50000, dalam_batas: false })).alasan).toMatch(/batas sekali jalan/);
    expect(bolehSetuju(perk({ jumlah: 0 })).ok).toBe(false);
    expect(bolehSetuju(perk({ dalam_batas: false })).alasan).toMatch(/batas/);
    expect(bolehSetuju(perk({ berlaku_sampai: 5 }), 10).alasan).toMatch(/kedaluwarsa/);
  });
});

describe('step list', () => {
  it('has four steps; one mark covers the statuses underneath', () => {
    expect(LANGKAH_TIM.map((l) => l.nama)).toEqual(['Video contoh', 'Bahan', 'Generate gambar', 'Generate video']);
    const l = { video: 'selesai', karakter: 'selesai', lokasi: 'selesai', produk: 'belum', adegan: 'belum', gerak: 'selesai', qc: 'belum', gabung: 'berjalan' } as const;
    expect(LANGKAH_TIM.map((x) => statusLangkahTim(l, x.dari))).toEqual(['selesai', 'perlu_dicek', 'belum', 'berjalan']);
    expect(statusLangkahTim({ ...l, produk: 'selesai' }, ['karakter', 'lokasi', 'produk'])).toBe('selesai');
    expect(statusLangkahTim(undefined, ['adegan'])).toBe('belum');
  });
  it('"Lanjut" mixes products into videos only when something is not used yet', () => {
    const inti = { karakter_id: 'sinta', lokasi_ids: ['kafe'] };
    const produk = [{ produk_id: 'a1', gambar: { status: 'siap' } }, { produk_id: 'b1', gambar: { status: 'siap' } }];
    const p = (o: object) => perluSusun({ inti, produk, variasi: [vari(1)], ...o } as never);
    expect(p({ variasi: [] })).toBe(true);
    expect(p({})).toBe(false);
    expect(p({ variasi: [vari(1), vari(2, false)] })).toBe(false); // an unticked video stays unticked
    expect(p({ produk: [...produk, { produk_id: 'a9', gambar: { status: 'siap' } }] })).toBe(true);
    expect(p({ inti: { ...inti, karakter_id: 'lain' } })).toBe(true);
    expect(p({ inti: { ...inti, lokasi_ids: ['kafe', 'taman'] } })).toBe(true);
    expect(p({ inti: { ...inti, lokasi_ids: ['taman'] } })).toBe(true);
    // the team's own row at another place does not trigger a new mix each time
    expect(p({ variasi: [vari(1), { ...vari(2), asal: 'manual', lokasi_id: 'pantai' }] })).toBe(false);
  });
  it('maps a server status to the mark in the list', () => {
    expect(tandaLangkah('selesai', 2)).toMatchObject({ tanda: '✓', kelas: 'done' });
    expect(tandaLangkah('berjalan', 6)).toMatchObject({ tanda: '⏳', kelas: 'run' });
    expect(tandaLangkah('perlu_dicek', 5)).toMatchObject({ tanda: '!', kelas: 'check' });
    expect(tandaLangkah('gagal', 5)).toMatchObject({ tanda: '✕', kelas: 'fail' });
    expect(tandaLangkah('belum', 7)).toMatchObject({ tanda: '7', kelas: '' });
    expect(tandaLangkah(undefined, 3).tanda).toBe('3');
  });
  it('shows an engine pill per engine, connected or not', () => {
    const p = pilMesin({ gpt_image: true, nano_9router: false, nano_banana: false, omni: true, motion_control: false, penilai: false, biaya_hari_ini: { terpakai: 0, batas: null, mata_uang: 'IDR' } });
    expect(p.map((x) => x.ok)).toEqual([true, false, false, false]);
    expect(p[0]?.teks).toBe('● GPT Image tersambung');
    expect(p[1]?.teks).toContain('belum tersambung');
    const r = pilMesin({ gpt_image: true, nano_9router: false, nano_banana: false, omni: false, motion_control: false, penilai: false, bermasalah: ['gpt_image', 'nano_9router'], biaya_hari_ini: { terpakai: 0, batas: null, mata_uang: 'IDR' } });
    expect(r.map((x) => x.rusak)).toEqual([false, true, false, false]);
    expect(r[1]?.teks).toBe('✕ Nano Banana 3 bermasalah, cek kunci');
    expect(pilMesin(null).every((x) => !x.ok)).toBe(true);
  });
});

describe('QC colours', () => {
  it('green from 80, yellow 60-79, red below 60', () => {
    expect(warnaSkor(80)).toBe('hijau');
    expect(warnaSkor(79)).toBe('kuning');
    expect(warnaSkor(60)).toBe('kuning');
    expect(warnaSkor(59)).toBe('merah');
    expect(warnaNilai(91)).toBe('var(--green)');
    expect(warnaNilai(64)).toBe('var(--gold)');
    expect(warnaNilai(40)).toBe('var(--red)');
  });
  it('draws the five values with the reasons, and the colour class of the total', () => {
    const html = renderToStaticMarkup(<SkorQc qc={{ total: 64, nilai: { wajah: 58, produk: 80, gerak: 70, bersih: 55, lokasi: 78 }, alasan: ['Wajah agak beda di detik 1,2–1,8'], cara: 'lokal', dinilai_at: 1 }} />);
    for (const t of ['Wajah sama', 'Produk benar', 'Gerak mirip', 'Gambar bersih', 'Lokasi konsisten']) expect(html).toContain(t);
    expect(html).toContain('mt2Score warn');
    expect(html).toContain('Wajah agak beda di detik 1,2–1,8');
    expect(html).toContain('width:58%');
  });
  it('averages the scored clips of one variation', () => {
    expect(skorRataVariasi([klip('v1', 'a1', 'siap', 90), klip('v1', 'a2', 'siap', 80), klip('v1', 'a3', 'siap'), klip('v2', 'a1', 'siap', 10)], 'v1')).toBe(85);
    expect(skorRataVariasi([], 'v1')).toBeNull();
  });
});

describe('variation limit of 12', () => {
  const dua = (n: number) => Array.from({ length: n }, (_, i) => vari(i + 1));
  it('allows ticking up to 12 and refuses the 13th', () => {
    const list = [...dua(12), vari(13, false)];
    expect(jumlahAktif(list)).toBe(MT2_MAKS_VARIASI);
    const r = aturAktif(list, 'v13', true);
    expect(r.ok).toBe(false);
    expect(r.pesan).toMatch(/12/);
    expect(r.masuk.filter((v) => v.aktif)).toHaveLength(12);
  });
  it('unticking frees a place', () => {
    const list = [...dua(12), vari(13, false)];
    const kosong = aturAktif(list, 'v1', false);
    expect(kosong.ok).toBe(true);
    const lagi = aturAktif(list.map((v) => (v.variasi_id === 'v1' ? { ...v, aktif: false } : v)), 'v13', true);
    expect(lagi.ok).toBe(true);
    expect(lagi.masuk.filter((v) => v.aktif)).toHaveLength(12);
  });
  it('a manual combination needs products + a location, no duplicates, and the limit', () => {
    const base = { karakter_id: 'sinta', atasan_id: 'a1', bawahan_id: 'b1', lain_id: null, lokasi_id: 'kafe' };
    expect(tambahKombinasi([], base).ok).toBe(true);
    expect(tambahKombinasi([], { ...base, atasan_id: null, bawahan_id: null }).pesan).toMatch(/produk/);
    expect(tambahKombinasi([], { ...base, lokasi_id: '' }).pesan).toMatch(/lokasi/);
    expect(tambahKombinasi([vari(1)], { ...base, atasan_id: 'a1', bawahan_id: 'b1', lokasi_id: 'kafe' }).pesan).toMatch(/sudah ada/);
    expect(tambahKombinasi(dua(12), { ...base, atasan_id: 'zz' }).pesan).toMatch(/12/);
    const ok = tambahKombinasi(dua(2), { ...base, atasan_id: 'zz' });
    expect(ok.masuk.at(-1)).toMatchObject({ atasan_id: 'zz', aktif: true });
  });
});

describe('duration, locations, scene pictures, clips', () => {
  it('maps the duration choice both ways and checks the range', () => {
    expect(pilihanDurasi(null)).toBe('contoh');
    expect(pilihanDurasi(15)).toBe('15');
    expect(pilihanDurasi(30)).toBe('30');
    expect(pilihanDurasi(22)).toBe('sendiri');
    expect(durasiDariPilihan('contoh', null)).toMatchObject({ ok: true, nilai: null });
    expect(durasiDariPilihan('sendiri', 22.26)).toMatchObject({ ok: true, nilai: 22.3 });
    expect(durasiDariPilihan('sendiri', 2).ok).toBe(false);
    expect(durasiDariPilihan('sendiri', 181).ok).toBe(false);
    expect(durasiDariPilihan('sendiri', null).ok).toBe(false);
  });
  it('filters the location tabs', () => {
    const l = [
      { jenis: 'dalam' as const, favorit: true },
      { jenis: 'luar' as const, favorit: false },
      { jenis: 'dalam' as const, favorit: false },
    ];
    expect(saringLokasi(l, 'semua')).toHaveLength(3);
    expect(saringLokasi(l, 'dalam')).toHaveLength(2);
    expect(saringLokasi(l, 'luar')).toHaveLength(1);
    expect(saringLokasi(l, 'favorit')).toHaveLength(1);
    expect(aturLokasiPakai(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(aturLokasiPakai(['a', 'b'], 'a', false)).toEqual(['b']);
    expect(aturLokasiPakai(['a'], 'a', true)).toEqual(['a']);
  });
  it('names the state of a scene picture', () => {
    const a = (status: Mt2GambarAdegan['gambar']['status'], keputusan: Mt2GambarAdegan['keputusan']): Mt2GambarAdegan => ({ variasi_id: 'v1', adegan_id: '1', kunci: 'a1', gambar: { status, sumber: 'mesin', mesin: 'gpt_image', model: null, versi: 1, alasan: null, diubah_at: 1 }, keputusan, prompt: '' });
    expect(statusAdegan(undefined).teks).toBe('belum dibuat');
    expect(statusAdegan(a('membuat', 'belum')).teks).toBe('sedang dibuat');
    expect(statusAdegan(a('gagal', 'belum')).kelas).toBe('b');
    expect(statusAdegan(a('siap', 'belum')).teks).toBe('perlu dicek');
    expect(statusAdegan(a('siap', 'setuju')).teks).toBe('✓ disetujui');
  });
  it('counts the motion progress over the active variations only', () => {
    const r = ringkasGerak([klip('v1', 'a1', 'siap'), klip('v1', 'a2', 'membuat'), klip('v2', 'a1', 'antre'), klip('v3', 'a1', 'siap'), klip('v2', 'a2', 'gagal')], ['v1', 'v2']);
    expect(r).toMatchObject({ total: 4, siap: 1, membuat: 1, antre: 1, gagal: 1, persen: 25 });
    expect(ringkasGerak([], ['v1']).persen).toBe(0);
  });
  it('recognises a route the server has not built yet', () => {
    expect(belumTersedia({ status: 501, code: 'NOT_IMPLEMENTED' })).toBe(true);
    expect(belumTersedia({ status: 409, code: 'CONFLICT' })).toBe(false);
    expect(belumTersedia(new Error('x'))).toBe(false);
    expect(belumTersedia(null)).toBe(false);
  });
});

describe('demo fake follows the server rules (no AI is called)', () => {
  it('refuses to make anything without an approved estimate, and a token is used once', async () => {
    const mt2 = createDemoMt2();
    const p = await mt2.proyek('mt2-demo');
    const sasaran = { variasi_ids: ['v1'], item: [{ variasi_id: 'v1', kunci: 'a3' }] };
    await expect(mt2.adeganBuat('mt2-demo', sasaran, 'asal-asalan')).rejects.toMatchObject({ status: 428, code: 'NOT_APPROVED' });
    const perkiraan = await mt2.adeganPerkiraan('mt2-demo', { item: sasaran.item });
    expect(perkiraan.jumlah).toBe(1);
    expect(perkiraan.biaya).toBe(1300);
    // a changed selection no longer matches the approved one
    await expect(mt2.adeganBuat('mt2-demo', { item: [{ variasi_id: 'v1', kunci: 'a1' }] }, perkiraan.token)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    const r = await mt2.adeganBuat('mt2-demo', { item: sasaran.item }, perkiraan.token);
    expect(r.tugas).toHaveLength(1);
    expect(r.proyek.adegan.find((a) => a.variasi_id === 'v1' && a.kunci === 'a3')?.gambar.status).toBe('antre');
    await expect(mt2.adeganBuat('mt2-demo', { item: sasaran.item }, perkiraan.token)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(p.variasi.length).toBe(7);
  });
  it('keeps at most 12 ticked variations', async () => {
    const mt2 = createDemoMt2();
    const p = await mt2.proyek('mt2-demo');
    const masuk = Array.from({ length: 13 }, (_, i) => ({ karakter_id: 'sinta', atasan_id: 'p1', bawahan_id: 'p3', lokasi_id: `l${i}`, aktif: true }));
    await expect(mt2.variasiSimpan(p.inti.project_id, masuk)).rejects.toMatchObject({ status: 422 });
    const ok = await mt2.variasiSimpan(p.inti.project_id, masuk.slice(0, 12));
    expect(ok.variasi.filter((v) => v.aktif)).toHaveLength(12);
  });
  it('a hand-fixed product type is kept and logged as a lesson', async () => {
    const mt2 = createDemoMt2();
    const p = await mt2.produkAtur('mt2-demo', 'p1', { jenis: 'bawahan' });
    expect(p.produk.find((x) => x.produk_id === 'p1')).toMatchObject({ jenis: 'bawahan', jenis_sumber: 'manual', yakin: 1 });
    const log = await mt2.keputusan('mt2-demo');
    expect(log.some((c) => c.apa === 'produk.jenis' && c.jadi === 'bawahan')).toBe(true);
  });
  it('a character needs talent consent before anything is made', async () => {
    const mt2 = createDemoMt2();
    await expect(mt2.karakterBaru('b-demo', { nama: 'Uji', persetujuan_talent: false })).rejects.toMatchObject({ status: 422 });
    const k = await mt2.karakterBaru('b-demo', { nama: 'Uji', persetujuan_talent: true });
    expect(k.status).toBe('draf');
    await expect(mt2.karakterPerkiraan('b-demo', k.karakter_id, { bagian: 'muka' })).rejects.toMatchObject({ status: 422 });
  });
  it('has the sample data the screens need: 8 + 8 angles, a library, 4 products, 6 ticked variations', async () => {
    const mt2 = createDemoMt2();
    const [sinta] = (await mt2.karakterDaftar('b-demo')).filter((k) => k.karakter_id === 'sinta');
    expect(Object.values(sinta?.muka ?? {}).filter((m) => m.status === 'siap')).toHaveLength(8);
    expect(Object.values(sinta?.badan ?? {}).filter((m) => m.status === 'siap')).toHaveLength(8);
    const lok = await mt2.lokasi('b-demo');
    expect(lok.preset).toHaveLength(10);
    expect(lok.pustaka.lokasi.length).toBeGreaterThanOrEqual(5);
    const p = await mt2.proyek('mt2-demo');
    expect(p.produk).toHaveLength(4);
    expect(p.variasi.filter((v) => v.aktif)).toHaveLength(6);
    expect(p.potongan.some((x) => x.qc && warnaSkor(x.qc.total) === 'merah')).toBe(true);
    expect(p.potongan.some((x) => x.qc && warnaSkor(x.qc.total) === 'kuning')).toBe(true);
    expect(p.hasil.filter((h) => h.status === 'siap').length).toBeGreaterThan(0);
    expect(Object.keys(p.langkah)).toHaveLength(8);
  });
});

describe('putaran 2: pesan galat tanpa kode teknis', () => {
  it('Galat memperlihatkan pesan Indonesia tanpa "(PRECONDITION)"', async () => {
    const { Galat } = await import('../src/views/mt2/pieces');
    const { ApiError } = await import('../src/api');
    const html = renderToStaticMarkup(<Galat error={new ApiError(409, 'PRECONDITION', 'Tidak ada gambar adegan yang perlu dibuat')} />);
    expect(html).toContain('Tidak ada gambar adegan yang perlu dibuat');
    expect(html).not.toContain('PRECONDITION');
  });
  it('pesanTenang: "tidak ada yang perlu dibuat" (400/409/422) dianggap biasa, galat lain tidak', async () => {
    const { pesanTenang } = await import('../src/views/mt2/helpers');
    const { ApiError } = await import('../src/api');
    expect(pesanTenang(new ApiError(422, 'BAD_REQUEST', 'Semua sudut muka sudah ada atau sedang dibuat.'))).toBe('Semua sudut muka sudah ada atau sedang dibuat.');
    expect(pesanTenang(new ApiError(409, 'PRECONDITION', 'Tidak ada gambar adegan yang perlu dibuat'))).toMatch(/Tidak ada/);
    expect(pesanTenang(new ApiError(402, 'BUDGET_EXCEEDED', 'Batas tercapai'))).toBeNull();
    expect(pesanTenang(new ApiError(500, 'INTERNAL', 'x'))).toBeNull();
    expect(pesanTenang(new Error('x'))).toBeNull();
    expect(pesanTenang(null)).toBeNull();
  });
});

describe('ringkasan proses', () => {
  it('menyebut tugas yang dibatalkan, supaya jelas kenapa tidak semua selesai', () => {
    const t = (i: number, state: string) => ({ tugas_id: `t${i}`, label: `Adegan ${i}`, state, alasan: null }) as never;
    const html = renderToStaticMarkup(<DaftarTugas tugas={[t(1, 'siap'), t(2, 'siap'), t(3, 'batal')]} judul="Proses gambar adegan" />);
    expect(html).toContain('2 dari 3 selesai');
    expect(html).toContain('1 dibatalkan');
  });
});

describe('ringkasGerak: potongan dari gambar adegan lama tidak dihitung selesai', () => {
  it('dihitung sebagai usang', () => {
    const p = [{ ...klip('v1', 'a1', 'siap'), adegan_versi: 1 }, klip('v1', 'a2', 'siap')];
    const adegan = [{ variasi_id: 'v1', kunci: 'a1', gambar: { versi: 2 } }] as never;
    const r = ringkasGerak(p, ['v1'], adegan);
    expect(r).toMatchObject({ total: 2, siap: 1, usang: 1, persen: 50 });
  });
});
