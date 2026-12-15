// Putaran 14 (audit): batas 12 variasi + durasi di luar batas + kunci tidak bocor di log server.
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { buka, SCRATCH } from './lib.mjs';

const s = await buka();
const { api } = s;
try {
  const P = (await api('GET', '/api/mt2/proyek')).body.proyek[0].project_id;
  const U = `/api/mt2/proyek/${P}`;
  const pr = (await api('GET', U)).body.proyek;
  const v = pr.variasi[0];
  const rows = Array.from({ length: 13 }, () => ({ karakter_id: v.karakter_id, atasan_id: v.atasan_id, bawahan_id: v.bawahan_id, lain_id: null, lokasi_id: v.lokasi_id, aktif: true }));
  const r = await api('POST', `${U}/variasi`, { variasi: [...pr.variasi.map((x) => ({ variasi_id: x.variasi_id, karakter_id: x.karakter_id, atasan_id: x.atasan_id, bawahan_id: x.bawahan_id, lain_id: x.lain_id, lokasi_id: x.lokasi_id, aktif: x.aktif })), ...rows] });
  console.log('J 17 variasi aktif ->', r.status, JSON.stringify(r.body).slice(0, 200));
  for (const d of [0, 2, 61, 1000]) {
    const a = await api('POST', `${U}/atur`, { expected_revision: (await api('GET', U)).body.proyek.inti.revision, durasi_target: d });
    console.log('J durasi', d, '->', a.status, JSON.stringify(a.body).slice(0, 160));
  }
  const log = await fsp.readFile(path.join(SCRATCH, 'server.log'), 'utf8');
  console.log('J kunci di log?', /auditPalsu/.test(log));
} finally {
  await s.browser.close();
}
