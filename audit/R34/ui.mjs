// R34 "VO Gen" (owner 16 Nov; KONTRAK-ENGINE §21) — Chrome asli + server BUILD + mesin palsu:
// kartu di Buat video, daftar suara, pelafalan Brand Kit terkirim, VO per kalimat + lengkap masuk
// Media & Brand → Aset (VO), ulang satu kalimat, tambah ke linimasa + subtitle dari teks (tanpa
// Whisper), di Edit klip VO bisa membuat subtitle dari teksnya.
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const EVID = path.join(here, 'evidence');
const FAKE = path.join(root, 'packages/core/test/fixtures/fake-engine.mjs');
const core = await import(pathToFileURL(path.join(root, 'packages/core/dist/index.js')).href);
const { start } = await import(pathToFileURL(path.join(root, 'apps/server/dist/main.js')).href);

const results = [];
const check = (id, ok, detail = '') => {
  results.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` — ${detail}` : ''}`);
};
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn().catch(() => false)) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
};

await fsp.mkdir(EVID, { recursive: true });
const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'msc-r34-'));
const wsRoot = path.join(work, 'ws');
const ws = await core.initWorkspace(wsRoot);
const svc = new core.StorageService(ws);
const engine = path.join(work, 'engine');
await fsp.mkdir(engine, { recursive: true });
const brandId = (await svc.createBrand({ kit: { name: 'Aysilla Factory', kode: 'AYS' }, actor: 'user' })).result.brand_id;

const server = await start({ MOTION_WORKSPACE: wsRoot, MOTION_PORT: '0', MOTION_GC: 'off', MOTION_UPLOAD_TMP: work, MOTION_RENDER_TMP: work, MOTION_STATE_DIR: path.join(work, 'state'), MOTION_ENGINE_ROOT: engine, MOTION_ENGINE_PYTHON: process.execPath, MOTION_ENGINE_SCRIPT: FAKE }, () => undefined);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 4') && errors.push(m.text()));
  await page.goto(`http://127.0.0.1:${server.port}/#token=${server.app.token}`);
  const nav = page.getByRole('navigation', { name: 'Navigasi utama' });

  // 0. Brand → C: pronunciation.
  await nav.getByRole('button', { name: /Brand/ }).first().click();
  const form = page.getByRole('region', { name: 'Pengaturan Brand Kit' });
  await form.getByRole('button', { name: '＋ Pelafalan' }).click();
  await form.getByLabel('Pelafalan tulisan 1').fill('Aysilla');
  await form.getByLabel('Pelafalan ucapan 1').fill('Ay-si-la');
  await form.getByRole('button', { name: 'Simpan Brand Kit' }).click();
  await form.getByText(/Tersimpan \(revisi/).waitFor();
  const kit = await core.readBrandFor(await core.openWorkspace(wsRoot), brandId);
  check('R34-01 Brand → C: pelafalan "Aysilla → Ay-si-la" tersimpan', JSON.stringify(kit.pelafalan) === JSON.stringify([{ tulisan: 'Aysilla', ucapan: 'Ay-si-la' }]));

  // 1. Buat video → card → page.
  await nav.getByRole('button', { name: /Buat video/ }).click();
  check('R34-02 Kartu "VO Gen" ada di 1. Buat video', await page.getByRole('region', { name: 'VO Gen' }).isVisible());
  await page.getByRole('button', { name: /^Buka VO Gen/ }).click();
  await page.getByRole('heading', { name: 'VO Gen', level: 1 }).waitFor();
  check('R34-03 Alamat #/buat/suara-dari-teks', (await page.evaluate(() => location.hash)) === '#/buat/suara-dari-teks');
  const sec = page.getByRole('region', { name: 'Teks dan suara' });
  const andika = sec.getByRole('radio', { name: 'Suara komputer (Andika)' });
  check('R34-04 Pilihan suara dari mesin (Andika id-ID terpilih; dua tab besar)', (await until(async () => (await andika.getAttribute('aria-checked')) === 'true')) && (await page.getByRole('tab', { name: /Ketik jadi suara/ }).isVisible()) && (await page.getByRole('tab', { name: /Ubah rekaman saya/ }).isVisible()));
  await sec.getByLabel('Teks yang diucapkan').fill('Halo kak, ini Aysilla. Bahannya adem banget! Cek keranjang kuning sekarang.');
  await sec.getByText('Pengaturan lanjutan').click();
  check('R34-05 Teks dipecah jadi 3 kalimat + perkiraan waktu; pelafalan brand di Pengaturan lanjutan', (await sec.getByText(/3 kalimat · ±/).isVisible()) && (await sec.getByText(/Aysilla → Ay-si-la/).isVisible()));
  await page.screenshot({ path: path.join(EVID, 'suara-ketik.png') });
  await sec.getByRole('button', { name: /Buat suara/ }).click();
  const hasil = page.getByRole('region', { name: 'Hasil suara' });
  check('R34-06 Mesin selesai → hasil: suara lengkap + 3 kalimat dengan ▶', await until(() => hasil.isVisible(), 30000) && (await hasil.getByRole('table', { name: 'Kalimat suara' }).locator('tr').count()) === 3 && (await hasil.locator('audio').count()) >= 4);
  await page.screenshot({ path: path.join(EVID, 'suara-dari-teks.png') });
  const w2 = await core.openWorkspace(wsRoot);
  const pid = (await core.listProjectIds(w2))[0];
  const jobId = (await core.listEngineJobs(w2, pid))[0].job_id;
  const kitJob = JSON.parse(await fsp.readFile(path.join(wsRoot, 'PROJECTS', pid, '06_ENGINE', jobId, 'brand_kit.json'), 'utf8'));
  check('R34-07 Pelafalan brand terkirim ke mesin (teks.pelafalan)', kitJob.teks?.pelafalan?.Aysilla === 'Ay-si-la');
  const kit2 = await core.readBrandFor(w2, brandId);
  const media = Object.values((await core.loadRegistry(w2)).media).map((m) => m.display_name);
  check('R34-08 VO masuk Brand → Aset (jenis vo) + Media (lengkap + 3 kalimat)', kit2.aset.filter((a) => a.jenis === 'vo').length === 1 && media.filter((n) => n.startsWith(`VO ${jobId}`)).length === 4, media.filter((n) => n.startsWith('VO')).join(', '));

  // 2. Redo one sentence with new text.
  const row2 = hasil.getByRole('table', { name: 'Kalimat suara' }).locator('tr').nth(1);
  await row2.getByRole('button', { name: 'Ulang' }).click();
  await row2.getByLabel('Teks ulang kalimat 2').fill('Bahannya adem dan tidak menerawang!');
  await row2.getByRole('button', { name: /Buat ulang/ }).click();
  check('R34-09 Ulang kalimat 2 → pengganti dengan ▶ (hybrid)', await until(() => row2.getByLabel('Dengar pengganti kalimat 2').isVisible(), 30000));

  // 3. Onto the project's timeline with subtitles from the text.
  const revBefore = (await core.readProject(await core.openWorkspace(wsRoot), pid)).revision;
  check('R34-09b Sebelum ditambahkan: tertulis kalimat pengganti ikut dipakai', await hasil.getByText('1 kalimat pengganti ikut dipakai').isVisible());
  await hasil.getByRole('button', { name: /Tambah ke linimasa/ }).click();
  const placed = await until(async () => (await core.readProject(await core.openWorkspace(wsRoot), pid)).timeline.tracks.some((t) => t.kind === 'subtitle' && t.clips.length === 3));
  const p = await core.readProject(await core.openWorkspace(wsRoot), pid);
  const subs = p.timeline.tracks.find((t) => t.kind === 'subtitle')?.clips ?? [];
  const auds = p.timeline.tracks.find((t) => t.kind === 'audio')?.clips ?? [];
  // Audit 4 Des: the redone sentence is used (its own take + its new text), the others keep theirs.
  check('R34-10 Linimasa: 3 klip suara per kalimat (kalimat 2 = pengganti) + 3 subtitle (kalimat 2 = teks baru, waktu per kata), satu revisi', placed && auds.length === 3 && auds[0].start_ms === 0 && auds[1].start_ms >= auds[0].end_ms && subs[0]?.text === 'Halo kak, ini Aysilla.' && (subs[0]?.words?.length ?? 0) === 4 && subs[1]?.text === 'Bahannya adem dan tidak menerawang!' && subs[1]?.start_ms === auds[1].start_ms && p.revision === revBefore + 1, `${subs.map((c) => `${c.text}@${c.start_ms}/${c.words?.length}`).join(' | ')} · audio ${auds.map((c) => `${c.start_ms}-${c.end_ms}`).join(' ')} · rev ${p.revision}/${revBefore}`);
  check('R34-10b Tombol berubah "✓ Sudah ditambahkan" dan tidak bisa diklik lagi (tidak dobel)', await until(() => hasil.getByRole('button', { name: '✓ Sudah ditambahkan' }).isDisabled()));

  // 4. Edit: the VO clip offers subtitles from its text; delete subtitles first, then add them back.
  await hasil.getByRole('button', { name: /Buka di Edit/ }).click();
  await page.getByRole('heading', { name: p.name }).waitFor();
  await page.locator('.track[data-kind="audio"] .clip').first().click();
  const voNote = page.getByRole('status', { name: 'VO dari teks' });
  check('R34-11 Edit: klip VO dikenali ("VO dari VO Gen")', await until(() => voNote.isVisible()) && (await voNote.innerText()).includes('kalimat'));
  await page.locator('.track[data-kind="subtitle"] .clip').first().click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await until(async () => !(await core.readProject(await core.openWorkspace(wsRoot), pid)).timeline.tracks.find((t) => t.kind === 'subtitle')?.clips.length);
  await page.locator('.track[data-kind="audio"] .clip').first().click();
  await voNote.getByRole('button', { name: '＋ Subtitle dari teks' }).click();
  check('R34-12 "＋ Subtitle dari teks" membuat lagi subtitle kalimat itu tanpa Whisper', await until(async () => (await core.readProject(await core.openWorkspace(wsRoot), pid)).timeline.tracks.find((t) => t.kind === 'subtitle')?.clips[0]?.text === 'Halo kak, ini Aysilla.'));

  // 5. Brand → Aset lists the VO.
  await nav.getByRole('button', { name: /Brand/ }).first().click();
  check('R34-13 Brand → Aset: jenis "VO (suara)" tersedia', (await page.getByText('VO (suara)').count()) > 0);
  // 6. A long story: made in parts, joined into one take.
  await nav.getByRole('button', { name: /Buat video/ }).click();
  await page.getByRole('button', { name: /^Buka VO Gen/ }).click().catch(() => undefined);
  await page.getByRole('tab', { name: /Ketik jadi suara/ }).waitFor();
  await sec.getByLabel('Teks yang diucapkan').fill(Array.from({ length: 70 }, (_, i) => `Kalimat ke ${i + 1} ya.`).join(' '));
  check('R34-14 70 kalimat: tertulis dibuat dalam 2 bagian, tombol tetap aktif', (await sec.getByText(/70 kalimat .*2 bagian/).isVisible()) && (await sec.getByRole('button', { name: /Buat suara/ }).isEnabled()));
  check('R34-14b Lebih dari 60 kalimat: diperingatkan tidak bisa dipakai di video', await sec.getByText(/lebih dari 60 kalimat: hasilnya tidak bisa dipakai/).isVisible());
  const vosebelum = Object.values((await core.loadRegistry(await core.openWorkspace(wsRoot))).media).map((m) => m.display_name);
  await sec.getByRole('button', { name: /Buat suara/ }).click();
  check('R34-15 Dua bagian jadi lalu disambung: satu hasil berisi 70 kalimat', await until(async () => (await hasil.getByRole('table', { name: 'Kalimat suara' }).locator('tr').count()) === 70, 60000));
  const namaVo = Object.values((await core.loadRegistry(await core.openWorkspace(wsRoot))).media).map((m) => m.display_name).filter((n) => n.startsWith('VO ') && !n.includes(' kalimat ') && !vosebelum.includes(n));
  check('R34-15b Media: hanya satu suara lengkap untuk cerita panjang (tidak ada file gabungan per bagian)', namaVo.length === 1 && namaVo[0].startsWith('VO lengkap '), namaVo.join(', '));
  await page.getByRole('tab', { name: /Ubah rekaman saya/ }).click();
  check('R34-16 Tab "Ubah rekaman saya": dua pilihan cara bicara', (await sec.getByRole('radio', { name: 'Ikuti rekaman saya' }).isVisible()) && (await sec.getByRole('radio', { name: 'Pakai gaya baru' }).isVisible()));
  await page.screenshot({ path: path.join(EVID, 'suara-rekaman.png'), fullPage: true });
  // 7. With trained characters and an expressive reader (answer of /api/engine/suara replaced).
  await page.route('**/api/engine/suara', (r) => r.fulfill({ json: { tersedia: true, suara: [{ id: 'grace:Suara Grace', nama: 'Suara Grace', bahasa: 'id-ID', gender: '', backend: 'grace' }, { id: 'owner:Suara owner', nama: 'Suara owner', bahasa: 'id-ID', gender: '', backend: 'owner' }, { id: 'windows:Andika', nama: 'Microsoft Andika', bahasa: 'id-ID', gender: 'Male', backend: 'windows' }], model: [{ id: 'andika', nama: 'Andika', siap: true, gaya: false }, { id: 'chatterbox', nama: 'Chatterbox', siap: true, gaya: true }], gaya: [{ id: 'natural', label: 'Natural', jeda_ms: 300 }, { id: 'jualan', label: 'Semangat jualan', jeda_ms: 200 }] } }));
  await page.reload();
  await page.getByRole('tab', { name: /Ubah rekaman saya/ }).click();
  const rekaman = path.join(work, 'rekaman.wav');
  const h = Buffer.alloc(44 + 96000);
  h.write('RIFF', 0); h.writeUInt32LE(36 + 96000, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(48000, 24); h.writeUInt32LE(96000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(96000, 40);
  await fsp.writeFile(rekaman, h);
  await sec.getByLabel('Rekaman VO').setInputFiles(rekaman);
  check('R34-16b Suara profil "owner" tampil sebagai Ayu', (await sec.getByRole('radio', { name: 'Ayu', exact: true }).isVisible()) && (await sec.getByRole('radio', { name: /owner/i }).count()) === 0);
  await sec.getByRole('radio', { name: 'Pakai gaya baru' }).click();
  await sec.getByRole('button', { name: /Tulis isi rekaman/ }).click();
  const naskah = sec.getByLabel('Tulisan dari rekaman');
  check('R34-17 Pakai gaya baru: isi rekaman ditulis dan bisa dibetulkan', await until(async () => (await naskah.inputValue()) === 'Halo kak.\nCuma 99rb aja.', 30000));
  await naskah.fill('Halo kak. Cuma 99rb saja.');
  await sec.getByRole('radio', { name: 'Semangat jualan' }).click();
  await sec.getByRole('button', { name: /Buat suara/ }).click();
  const jobTts = async () => {
    const w = await core.openWorkspace(wsRoot);
    const out = [];
    for (const id of await core.listProjectIds(w)) for (const j of await core.listEngineJobs(w, id)) out.push(JSON.parse(await fsp.readFile(path.join(wsRoot, 'PROJECTS', id, '06_ENGINE', j.job_id, 'job.json'), 'utf8')).tts);
    return out;
  };
  check('R34-18 Dibacakan ulang oleh karakter + gaya (pembaca bergaya otomatis)', await until(async () => (await jobTts()).some((t) => t?.model === 'chatterbox' && t.gaya === 'jualan' && t.suara === 'grace:Suara Grace' && t.kalimat.join(' ') === 'Halo kak. Cuma 99rb saja.'), 30000));
  await sec.getByRole('radio', { name: 'Ikuti rekaman saya' }).click();
  await sec.getByRole('button', { name: /Ubah suara/ }).click();
  check('R34-19 Ikuti rekaman saya: hasil bertulisan, tanpa tombol Ulang', (await until(async () => (await hasil.getByRole('table', { name: 'Kalimat suara' }).innerText()).includes('Halo kak.') && (await hasil.locator('tr').count()) === 1, 30000)) && (await hasil.getByRole('button', { name: 'Ulang' }).count()) === 0);
  await page.screenshot({ path: path.join(EVID, 'suara-hasil-ubah.png'), fullPage: true });
  check('R34-19b "Dengar contoh Grace" aktif setelah suara itu dipakai; Ayu belum', (await until(() => sec.getByRole('button', { name: '▶ Dengar contoh Grace' }).isEnabled())) && (await sec.getByRole('radio', { name: 'Ayu', exact: true }).click().then(() => sec.getByRole('button', { name: '▶ Dengar contoh Ayu' }).isDisabled())));
  // A failed part of a long story is retried alone.
  await page.getByRole('tab', { name: /Ketik jadi suara/ }).click();
  // Reader chips (§37): the computer's voice is a reader of its own; its voice list appears after picking it.
  await sec.getByRole('radio', { name: 'Suara komputer', exact: true }).click();
  await sec.getByRole('radio', { name: 'Suara komputer (Andika)' }).click();
  await sec.getByLabel('Teks yang diucapkan').fill(Array.from({ length: 70 }, (_, i) => (i === 65 ? 'GAGALSEKALI ya.' : `Baris ${i + 1} ya.`)).join(' '));
  const sebelum = (await jobTts()).length;
  await sec.getByRole('button', { name: /Buat suara/ }).click();
  const coba = page.getByRole('button', { name: 'Coba lagi bagian 2' });
  check('R34-20 Bagian 2 gagal: ada tombol coba lagi bagian itu saja', await until(() => coba.isVisible(), 40000));
  await page.screenshot({ path: path.join(EVID, 'suara-gagal.png') });
  await coba.click();
  check('R34-21 Coba lagi: hasil utuh 70 kalimat, bagian 1 tidak diulang (3 job)', (await until(async () => (await hasil.locator('tr').count()) === 70, 60000)) && (await jobTts()).length === sebelum + 3, `${(await jobTts()).length - sebelum} job`);
  // 8. §37 Libra (DRAF): reader chips, 12 styles, pace, own voices, turning into a trained voice. The engine list
  //    says Libra is ready and that there are trained voices; Chatterbox is not installed here.
  const libraList = (profil) => ({ tersedia: true, suara: [...(profil ? [{ id: 'owner:Suara owner', nama: 'Suara owner', bahasa: 'id-ID', gender: '', backend: 'owner' }, { id: 'grace:Suara Grace', nama: 'Suara Grace', bahasa: 'id-ID', gender: '', backend: 'grace' }, { id: 'julia:Suara Julia', nama: 'Suara Julia', bahasa: 'id-ID', gender: '', backend: 'julia' }] : []), { id: 'windows:Andika', nama: 'Microsoft Andika', bahasa: 'id-ID', gender: 'Male', backend: 'windows' }], model: [{ id: 'andika', nama: 'Andika', siap: true, gaya: false }, { id: 'libra', nama: 'Libra', siap: true, gaya: true }], gaya: [] });
  await page.unroute('**/api/engine/suara').catch(() => undefined);
  await page.route('**/api/engine/suara', (r) => r.fulfill({ json: libraList(false) }));
  await page.reload();
  await page.getByRole('tab', { name: /Ketik jadi suara/ }).click();
  const chip = (nama) => sec.getByRole('radio', { name: nama, exact: true });
  check('R34-22 Pilihan pembaca terlihat langsung (bukan di lanjutan): Libra, Chatterbox, Suara komputer', (await chip('Libra (cepat, 12 gaya)').isVisible()) && (await chip('Chatterbox').isVisible()) && (await chip('Suara komputer').isVisible()));
  check('R34-22b Chatterbox mati (belum terpasang) dan Libra menyala di server ini; Suara komputer terpilih lebih dulu', (await chip('Chatterbox').isDisabled()) && (await chip('Libra (cepat, 12 gaya)').isEnabled()) && (await chip('Suara komputer').getAttribute('aria-checked')) === 'true');
  await chip('Libra (cepat, 12 gaya)').click();
  const gayaLabel = ['Hangat', 'Ceria', 'Semangat', 'Sedih', 'Takut', 'Tenang', 'Serius', 'Sinis (menyindir)', 'Lembut', 'Berbisik', 'Dramatis', 'Dokumenter'];
  const gayaGrup = sec.getByRole('radiogroup', { name: 'Gaya bicara' });
  check('R34-23 Libra: 12 gaya dengan nama Indonesia, Hangat terpilih lebih dulu', (await gayaGrup.getByRole('radio').count()) === 12 && (await gayaGrup.getByRole('radio').allInnerTexts()).join('|') === gayaLabel.join('|') && (await gayaGrup.getByRole('radio', { name: 'Hangat' }).getAttribute('aria-checked')) === 'true');
  const suaraGrup = sec.getByRole('radiogroup', { name: 'Suara bawaan Libra' });
  const tempoGrup = sec.getByRole('radiogroup', { name: 'Kecepatan bicara' });
  check('R34-24 Libra: 8 suara bawaan (Nina terpilih), kecepatan Pelan / Biasa / Cepat (Biasa terpilih)', (await suaraGrup.getByRole('radio').allInnerTexts()).join() === 'Nina,Sofia,Aliya,Omar,Jon,Bob,Maya,Sam' && (await suaraGrup.getByRole('radio', { name: 'Nina' }).getAttribute('aria-checked')) === 'true' && (await tempoGrup.getByRole('radio').allInnerTexts()).join() === 'Biasa,Pelan,Cepat' && (await tempoGrup.getByRole('radio', { name: 'Biasa' }).getAttribute('aria-checked')) === 'true');
  const ubahGrup = sec.getByRole('radiogroup', { name: 'Ubah jadi suara' });
  check('R34-25 "Ubah jadi suara": tanpa karakter terlatih hanya "Tanpa diubah (suara bawaan)", terpilih', (await ubahGrup.getByRole('radio').count()) === 1 && (await ubahGrup.getByRole('radio', { name: 'Tanpa diubah (suara bawaan)' }).getAttribute('aria-checked')) === 'true');
  check('R34-25b Pilihan Chatterbox (jualan, heboh) dan geser kecepatan lama tidak tampil di Libra', (await sec.getByRole('radio', { name: 'Semangat jualan' }).count()) === 0 && (await sec.locator('input[type=range]').count()) === 0);
  await gayaGrup.getByRole('radio', { name: 'Sinis (menyindir)' }).click();
  check('R34-26 Pilih gaya: keterangan satu kalimat tampil', (await sec.getByLabel('Keterangan gaya').innerText()).includes('menyindir'));
  await suaraGrup.getByRole('radio', { name: 'Omar' }).click();
  await tempoGrup.getByRole('radio', { name: 'Pelan' }).click();
  await sec.getByLabel('Teks yang diucapkan').fill('Halo kak. Cuma 99rb saja!');
  check('R34-27 Libra: perkiraan waktu berupa angka dari ukuran mesin (tanpa teks "belum diukur")', (await sec.getByText(/selesai dalam ±/).isVisible()) && (await sec.getByText(/belum diukur/).count()) === 0);
  await page.screenshot({ path: path.join(EVID, 'suara-libra.png'), fullPage: true });
  await sec.getByRole('button', { name: /Buat suara/ }).click();
  const libraJob = async () => (await jobTts()).find((t) => t?.model === 'libra' && t.libra_suara === 'omar');
  check('R34-28 Job ke mesin: model libra, gaya wry, suara omar, tempo pelan, suara "bawaan" (tanpa ubah suara), tanpa perkuat_warna', await until(async () => { const t = await libraJob(); return t && t.gaya === 'wry' && t.tempo === 'pelan' && t.suara === 'bawaan' && t.kecepatan === 1 && t.perkuat_warna === undefined && t.kalimat.join(' ') === 'Halo kak. Cuma 99rb saja!'; }, 30000), JSON.stringify(await libraJob()));
  check('R34-29 Hasil Libra tampil dengan 2 kalimat dan suara lengkap', (await until(async () => (await hasil.getByRole('table', { name: 'Kalimat suara' }).locator('tr').count()) === 2 && (await hasil.locator('audio').count()) >= 3, 30000)));
  check('R34-29b "Dengar contoh suara ini" aktif setelah dipakai', await until(() => sec.getByRole('button', { name: '▶ Dengar contoh suara ini' }).isEnabled()));
  // "Buat ulang" a sentence: every Libra choice is kept.
  const rowL = hasil.getByRole('table', { name: 'Kalimat suara' }).locator('tr').nth(1);
  await rowL.getByRole('button', { name: 'Ulang' }).click();
  await rowL.getByRole('button', { name: /Buat ulang/ }).click();
  check('R34-30 Buat ulang satu kalimat: gaya, suara, tempo Libra tetap sama, satu kalimat, angka acak baru', await until(async () => (await jobTts()).some((t) => t?.model === 'libra' && t.bagian === true && t.seed !== undefined && t.kalimat.length === 1 && t.gaya === 'wry' && t.libra_suara === 'omar' && t.tempo === 'pelan' && t.suara === 'bawaan'), 30000));
  check('R34-30b Pengganti kalimat bisa didengar', await until(() => rowL.getByLabel('Dengar pengganti kalimat 2').isVisible(), 30000));
  // Turn into a trained voice (Ayu / Grace / Julia).
  await page.unroute('**/api/engine/suara').catch(() => undefined);
  await page.route('**/api/engine/suara', (r) => r.fulfill({ json: libraList(true) }));
  await page.reload();
  await page.getByRole('tab', { name: /Ketik jadi suara/ }).click();
  await chip('Libra (cepat, 12 gaya)').click();
  const ubah2 = sec.getByRole('radiogroup', { name: 'Ubah jadi suara' });
  check('R34-31 "Ubah jadi suara": Tanpa diubah (terpilih), Ayu, Grace, Julia', (await ubah2.getByRole('radio').allInnerTexts()).join() === 'Tanpa diubah (suara bawaan),Ayu,Grace,Julia' && (await ubah2.getByRole('radio', { name: 'Tanpa diubah (suara bawaan)' }).getAttribute('aria-checked')) === 'true');
  await ubah2.getByRole('radio', { name: 'Grace' }).click();
  check('R34-31b Setelah Grace dipilih: tertulis hasil Libra diubah jadi suara karakter', await sec.getByText(/diubah warnanya jadi suara karakter ini \(lebih lama, tambah sekitar 1 menit per bagian\)/).isVisible());
  await sec.getByRole('radiogroup', { name: 'Gaya bicara' }).getByRole('radio', { name: 'Berbisik' }).click();
  await sec.getByLabel('Teks yang diucapkan').fill('Ssst, ini rahasia kita ya.');
  await sec.getByRole('button', { name: /Buat suara/ }).click();
  check('R34-32 Job: libra + suara grace:Suara Grace + gaya whispering + suara bawaan nina (diubah dengan jalur lama)', await until(async () => (await jobTts()).some((t) => t?.model === 'libra' && t.suara === 'grace:Suara Grace' && t.gaya === 'whispering' && t.libra_suara === 'nina' && t.tempo === undefined), 30000));
  // A recording redone in a new style can use Libra too (Chatterbox is not installed here).
  await page.getByRole('tab', { name: /Ubah rekaman saya/ }).click();
  await sec.getByLabel('Rekaman VO').setInputFiles(rekaman);
  await sec.getByRole('radio', { name: 'Pakai gaya baru' }).click();
  await sec.getByRole('button', { name: /Tulis isi rekaman/ }).click();
  await until(async () => (await sec.getByLabel('Tulisan dari rekaman').inputValue()).length > 0, 30000).catch(() => undefined);
  check('R34-33 Rekaman + gaya baru: Libra terpilih sendiri karena Chatterbox tidak ada; Suara komputer mati', (await chip('Libra (cepat, 12 gaya)').getAttribute('aria-checked')) === 'true' && (await chip('Suara komputer').isDisabled()) && (await sec.getByRole('radiogroup', { name: 'Ubah jadi suara' }).count()) === 0);
  await page.screenshot({ path: path.join(EVID, 'suara-libra-rekaman.png'), fullPage: true });
  check('R34-99 0 error JS', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('R34-XX run selesai tanpa exception', false, String(e).split('\n').slice(0, 3).join(' '));
} finally {
  await browser.close();
  await server.stop();
  await fsp.writeFile(path.join(EVID, 'results.json'), JSON.stringify(results, null, 2));
  await fsp.rm(work, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
}
const pass = results.filter((r) => r.ok).length;
console.log(`R34 UI: ${pass}/${results.length} lulus`);
process.exit(pass === results.length ? 0 : 1);
