import type { Route } from './app.js';
import { type Workspace, daftarTemplate, hapusTemplate, ingatTemplateTerakhir, simpanTemplate } from './core.js';
import { ApiError } from './errors.js';
import { readJsonBody } from './http.js';
import { onlyKeys } from './routes.js';

/**
 * Template Batch Remix (17 Des, keputusan owner): kartu template per merek.
 *  GET    /api/batch-template/:brand_id            tiga template bawaan + buatan tim + yang terakhir dipakai
 *  POST   /api/batch-template/:brand_id            simpan pilihan sekarang jadi template {nama, logo, penutup}
 *  POST   /api/batch-template/:brand_id/terakhir   ingat template yang baru dipakai {id}
 *  DELETE /api/batch-template/:brand_id/:id        hapus template buatan tim (bawaan ditolak)
 * Semua peran boleh membuat / menghapus (tanpa tingkatan). Tidak ada yang dirender di sini: template baru
 * dipakai saat Susun (`template` di permintaan Susun) dan diterapkan ke salinan Brand Kit milik job.
 */
export function batchTemplateRoutes(ws: Workspace): Route[] {
  const tulis = (actor: string) => {
    if (actor !== 'user') throw new ApiError(403, 'FORBIDDEN', 'Hanya pengguna yang boleh mengubah template');
  };
  return [
    {
      method: 'GET',
      path: '/api/batch-template/:brand_id',
      handle: async ({ params }) => ({ ...(await daftarTemplate(ws, params.brand_id!)) }),
    },
    {
      method: 'POST',
      path: '/api/batch-template/:brand_id',
      handle: async ({ req, params, actor }) => {
        tulis(actor);
        const body = await readJsonBody(req);
        onlyKeys(body, ['nama', 'logo', 'penutup']);
        const { id } = await simpanTemplate(ws, params.brand_id!, { nama: body.nama, logo: body.logo, penutup: body.penutup });
        return { id, ...(await daftarTemplate(ws, params.brand_id!)) };
      },
    },
    {
      method: 'POST',
      path: '/api/batch-template/:brand_id/terakhir',
      handle: async ({ req, params, actor }) => {
        tulis(actor);
        const body = await readJsonBody(req);
        onlyKeys(body, ['id']);
        await ingatTemplateTerakhir(ws, params.brand_id!, body.id);
        return { ...(await daftarTemplate(ws, params.brand_id!)) };
      },
    },
    {
      method: 'DELETE',
      path: '/api/batch-template/:brand_id/:id',
      handle: async ({ params, actor }) => {
        tulis(actor);
        await hapusTemplate(ws, params.brand_id!, params.id!);
        return { ...(await daftarTemplate(ws, params.brand_id!)) };
      },
    },
  ];
}
