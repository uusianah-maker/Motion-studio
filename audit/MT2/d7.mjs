// Cancel (Batalkan) while a paid clip is being made + manual replace of a clip with an own video.
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const s = await buka();
const { page, shot, api } = s;
try {
  const daftar = await api('GET', '/api/mt2/proyek');
  const pid = daftar.body.proyek[0].project_id;
  await api('POST', `/api/mt2/proyek/${pid}/qc/v2/a2/putuskan`, { keputusan: 'ulang' });
  const p = await api('POST', `/api/mt2/proyek/${pid}/gerak/perkiraan`, { item: [{ variasi_id: 'v2', kunci: 'a2' }] });
  const b = await api('POST', `/api/mt2/proyek/${pid}/gerak/buat`, { item: [{ variasi_id: 'v2', kunci: 'a2' }], token: p.body.perkiraan.token });
  console.log('buat', b.status);
  await page.waitForTimeout(1500);
  const c = await api('POST', `/api/mt2/proyek/${pid}/gerak/batal`, {});
  console.log('batal', c.status, c.body.dibatalkan);
  await page.waitForTimeout(8000);
  const pr = (await api('GET', `/api/mt2/proyek/${pid}`)).body.proyek;
  console.log('potongan v2/a2', JSON.stringify(pr.potongan.find((x) => x.variasi_id === 'v2' && x.kunci === 'a2')));
  console.log('qc v2/a2', JSON.stringify(pr.potongan.find((x) => x.variasi_id === 'v2' && x.kunci === 'a2')?.keputusan));
  console.log('tugas', JSON.stringify(pr.tugas.filter((t) => t.sasaran === 'v2/a2').map((t) => [t.state, t.alasan])));
  // UI: step 7 + step 6 after the cancel
  await page.locator('select').first().selectOption(pid).catch(() => undefined);
  await page.waitForTimeout(1500);
  await page.locator('.mt2Nav button').nth(5).click();
  await page.waitForTimeout(1500);
  await shot('28-langkah6-setelah-batal');
  await page.locator('.mt2Nav button').nth(6).click();
  await page.waitForTimeout(1500);
  // manual replace of v2/a2 with an own video
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Ganti video V2 potongan 2 dengan file sendiri' }).click()]);
  await fc.setFiles(path.join(SCRATCH, 'fix', 'klip.mp4'));
  await page.waitForTimeout(6000);
  await shot('29-langkah7-ganti-manual');
  const kp = await api('GET', `/api/mt2/proyek/${pid}/keputusan`);
  console.log('keputusan terakhir', JSON.stringify(kp.body.keputusan.slice(-4).map((k) => [k.apa, k.sasaran])));
  console.log('ERR', JSON.stringify(s.errors));
} finally {
  await s.browser.close();
}
