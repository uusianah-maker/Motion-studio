/**
 * Motion Transfer v2 client (DESAIN-TEKNIS.md §5). Signatures are FROZEN (the wizard, the demo fake
 * and the server routes follow them); bodies are thin calls. Pictures / clips need the auth header,
 * so they come as Blob (`URL.createObjectURL` in the view). Uploads send raw bytes + x-file-name.
 */
import type {
  BagianKarakter,
  Mt2AdeganPilihan,
  Mt2AtributBadan,
  Mt2AturProyek,
  Mt2CadanganAtur,
  Mt2CadanganBaru,
  Mt2CatatanKeputusan,
  Mt2GerakPilihan,
  Mt2JenisProduk,
  Mt2Karakter,
  Mt2KarakterPilihan,
  Mt2Keputusan,
  Mt2LokasiPilihan,
  Mt2LokasiPreset,
  Mt2MesinStatus,
  Mt2Perkiraan,
  Mt2PilihanMusik,
  Mt2ProyekRingkas,
  Mt2ProyekView,
  Mt2PustakaLokasi,
  Mt2Ref,
  Mt2SlotAtur,
  Mt2SlotDaftar,
  Mt2SlotId,
  Mt2SlotView,
  Mt2Tugas,
  Mt2VariasiInput,
  JenisLokasi,
} from '../../../packages/core/dist/storage/mt2.js';

export type * from '../../../packages/core/dist/storage/mt2.js';

export interface Mt2Transport {
  call: <T>(method: string, path: string, init?: { json?: unknown; body?: Blob | File; headers?: Record<string, string> }) => Promise<T>;
  /** GET bytes with the auth header (no browser cache: a remade picture keeps its URL). */
  blob: (path: string) => Promise<Blob>;
}

const e = encodeURIComponent;
/** 'kecil' = small preview for the screen; 'asli' = the full picture ("lihat ukuran asli"). */
/** A link `<video>` can stream. `gambar` = the demo build answers with a picture instead of a clip. */
export interface Mt2Putar {
  url: string;
  gambar?: boolean;
}
export type UkuranGambar = 'kecil' | 'asli';
const uk = (ukuran: UkuranGambar) => (ukuran === 'kecil' ? '?kecil=1' : '');
const fileHeaders = (f: File | Blob): Record<string, string> => ({ 'content-type': 'application/octet-stream', 'x-file-name': e(f instanceof File ? f.name : 'berkas') });

export function createMt2Api({ call, blob }: Mt2Transport) {
  const up = <T>(path: string, f: File | Blob) => call<T>('POST', path, { body: f, headers: fileHeaders(f) });
  const pb = (brandId: string) => `/api/mt2/brand/${e(brandId)}`;
  const pp = (projectId: string) => `/api/mt2/proyek/${e(projectId)}`;
  type P = { proyek: Mt2ProyekView };
  type PT = { proyek: Mt2ProyekView; tugas: Mt2Tugas[] };
  // Pictures on screen come as a small preview (?kecil=1): full ones took minutes on the office line (15 Des).
  return {
    // ---- engines + key slots (Pengaturan AI; slots are owner only)
    mesin: () => call<{ mesin: Mt2MesinStatus }>('GET', '/api/mt2/mesin').then((r) => r.mesin),
    slot: () => call<Mt2SlotDaftar>('GET', '/api/ai/mt2-slot'),
    slotBatas: (batas_harian: number | null, batas_permintaan?: number | null) => call<Mt2SlotDaftar>('POST', '/api/ai/mt2-slot/batas', { json: batas_permintaan === undefined ? { batas_harian } : { batas_harian, batas_permintaan } }),
    /** Paste a key (null = remove): the server detects, saves sealed and tests it at once. */
    slotKunci: (slot: Mt2SlotId, api_key: string | null) => call<{ slot: Mt2SlotView }>('POST', `/api/ai/mt2-slot/${slot}/kunci`, { json: { api_key } }).then((r) => r.slot),
    slotTes: (slot: Mt2SlotId) => call<{ slot: Mt2SlotView }>('POST', `/api/ai/mt2-slot/${slot}/tes`, { json: {} }).then((r) => r.slot),
    slotAtur: (slot: Mt2SlotId, atur: Mt2SlotAtur) => call<{ slot: Mt2SlotView }>('POST', `/api/ai/mt2-slot/${slot}/atur`, { json: atur }).then((r) => r.slot),

    // spare 9router keys behind GPT Image: every call answers the whole list
    cadanganBaru: (b: Mt2CadanganBaru) => call<Mt2SlotDaftar>('POST', '/api/ai/mt2-slot/cadangan', { json: b }),
    cadanganAtur: (id: string, a: Mt2CadanganAtur) => call<Mt2SlotDaftar>('POST', `/api/ai/mt2-slot/cadangan/${e(id)}/atur`, { json: a }),
    cadanganTes: (id: string) => call<Mt2SlotDaftar>('POST', `/api/ai/mt2-slot/cadangan/${e(id)}/tes`, { json: {} }),
    cadanganHapus: (id: string) => call<Mt2SlotDaftar>('POST', `/api/ai/mt2-slot/cadangan/${e(id)}/hapus`, { json: {} }),

    // ---- background tasks
    tugas: (q: { project_id?: string; brand_id?: string } = {}) => {
      const p = new URLSearchParams(q as Record<string, string>);
      return call<{ tugas: Mt2Tugas[] }>('GET', `/api/mt2/tugas?${p}`).then((r) => r.tugas);
    },
    batalTugas: (tugasId: string) => call<{ batal: boolean }>('POST', `/api/mt2/tugas/${e(tugasId)}/batal`, { json: {} }).then((r) => r.batal),

    // ---- step 2: characters (per brand)
    karakterDaftar: (brandId: string) => call<{ karakter: Mt2Karakter[] }>('GET', `${pb(brandId)}/karakter`).then((r) => r.karakter),
    karakterBaru: (brandId: string, input: { nama: string; persetujuan_talent: boolean; atribut?: Mt2AtributBadan }) =>
      call<{ karakter: Mt2Karakter }>('POST', `${pb(brandId)}/karakter`, { json: input }).then((r) => r.karakter),
    karakter: (brandId: string, karakterId: string) => call<{ karakter: Mt2Karakter }>('GET', `${pb(brandId)}/karakter/${e(karakterId)}`).then((r) => r.karakter),
    karakterAtur: (brandId: string, karakterId: string, expected_revision: number, patch: { nama?: string; atribut?: Mt2AtributBadan; persetujuan_talent?: boolean }) =>
      call<{ karakter: Mt2Karakter }>('POST', `${pb(brandId)}/karakter/${e(karakterId)}/atur`, { json: { expected_revision, ...patch } }).then((r) => r.karakter),
    karakterHapus: (brandId: string, karakterId: string, expected_revision: number) => call<{ ok: true }>('POST', `${pb(brandId)}/karakter/${e(karakterId)}/hapus`, { json: { expected_revision } }),
    karakterFoto: (brandId: string, karakterId: string, f: File) => up<{ karakter: Mt2Karakter }>(`${pb(brandId)}/karakter/${e(karakterId)}/foto`, f).then((r) => r.karakter),
    karakterPerkiraan: (brandId: string, karakterId: string, pilihan: Mt2KarakterPilihan) =>
      call<{ perkiraan: Mt2Perkiraan }>('POST', `${pb(brandId)}/karakter/${e(karakterId)}/perkiraan`, { json: pilihan }).then((r) => r.perkiraan),
    karakterBuat: (brandId: string, karakterId: string, pilihan: Mt2KarakterPilihan, token: string) =>
      call<{ karakter: Mt2Karakter; tugas: Mt2Tugas[] }>('POST', `${pb(brandId)}/karakter/${e(karakterId)}/buat`, { json: { ...pilihan, token } }),
    karakterBatal: (brandId: string, karakterId: string) => call<{ karakter: Mt2Karakter; dibatalkan: number }>('POST', `${pb(brandId)}/karakter/${e(karakterId)}/batal`, { json: {} }),
    /** bagian 'asli' = the uploaded face photo (sudut 'asli'). */
    karakterGambar: (brandId: string, karakterId: string, bagian: BagianKarakter | 'asli', sudut: string, ukuran: UkuranGambar = 'kecil') => blob(`${pb(brandId)}/karakter/${e(karakterId)}/gambar/${bagian}/${e(sudut)}${uk(ukuran)}`),
    karakterGanti: (brandId: string, karakterId: string, bagian: BagianKarakter, sudut: string, f: File) =>
      up<{ karakter: Mt2Karakter }>(`${pb(brandId)}/karakter/${e(karakterId)}/gambar/${bagian}/${e(sudut)}`, f).then((r) => r.karakter),

    // ---- step 3: location library (per brand)
    lokasi: (brandId: string) => call<{ pustaka: Mt2PustakaLokasi; preset: Mt2LokasiPreset[] }>('GET', `${pb(brandId)}/lokasi`),
    lokasiPerkiraan: (brandId: string, pilihan: Mt2LokasiPilihan) => call<{ perkiraan: Mt2Perkiraan }>('POST', `${pb(brandId)}/lokasi/perkiraan`, { json: pilihan }).then((r) => r.perkiraan),
    lokasiBuat: (brandId: string, pilihan: Mt2LokasiPilihan, token: string) => call<{ pustaka: Mt2PustakaLokasi; tugas: Mt2Tugas[] }>('POST', `${pb(brandId)}/lokasi/buat`, { json: { ...pilihan, token } }),
    lokasiBatal: (brandId: string) => call<{ pustaka: Mt2PustakaLokasi; dibatalkan: number }>('POST', `${pb(brandId)}/lokasi/batal`, { json: {} }),
    lokasiUnggah: (brandId: string, f: File, nama: string, jenis: JenisLokasi) =>
      up<{ pustaka: Mt2PustakaLokasi }>(`${pb(brandId)}/lokasi/unggah?${new URLSearchParams({ nama, jenis })}`, f).then((r) => r.pustaka),
    lokasiAtur: (brandId: string, lokasiId: string, expected_revision: number, patch: { nama?: string; jenis?: JenisLokasi; favorit?: boolean }) =>
      call<{ pustaka: Mt2PustakaLokasi }>('POST', `${pb(brandId)}/lokasi/${e(lokasiId)}/atur`, { json: { expected_revision, ...patch } }).then((r) => r.pustaka),
    lokasiHapus: (brandId: string, lokasiId: string, expected_revision: number) =>
      call<{ pustaka: Mt2PustakaLokasi }>('POST', `${pb(brandId)}/lokasi/${e(lokasiId)}/hapus`, { json: { expected_revision } }).then((r) => r.pustaka),
    lokasiGambar: (brandId: string, lokasiId: string, ukuran: UkuranGambar = 'kecil') => blob(`${pb(brandId)}/lokasi/${e(lokasiId)}/gambar${uk(ukuran)}`),
    lokasiGanti: (brandId: string, lokasiId: string, f: File) => up<{ pustaka: Mt2PustakaLokasi }>(`${pb(brandId)}/lokasi/${e(lokasiId)}/gambar`, f).then((r) => r.pustaka),

    // ---- project (step 1 links the existing engine transfer job: api.engineTransfer / api.transfer)
    proyekDaftar: () => call<{ proyek: Mt2ProyekRingkas[] }>('GET', '/api/mt2/proyek').then((r) => r.proyek),
    proyekBaru: (nama: string, brand_id: string) => call<P>('POST', '/api/mt2/proyek', { json: { nama, brand_id } }).then((r) => r.proyek),
    proyek: (projectId: string) => call<P>('GET', pp(projectId)).then((r) => r.proyek),
    proyekAtur: (projectId: string, atur: Mt2AturProyek) => call<P>('POST', `${pp(projectId)}/atur`, { json: atur }).then((r) => r.proyek),
    keputusan: (projectId: string) => call<{ keputusan: Mt2CatatanKeputusan[] }>('GET', `${pp(projectId)}/keputusan`).then((r) => r.keputusan),

    // ---- step 4: products, music, variations
    produkUnggah: (projectId: string, f: File) => up<P>(`${pp(projectId)}/produk/unggah`, f).then((r) => r.proyek),
    produkKatalog: (projectId: string, produk_id: string, warna_id: string) => call<P>('POST', `${pp(projectId)}/produk/katalog`, { json: { produk_id, warna_id } }).then((r) => r.proyek),
    produkAtur: (projectId: string, produkId: string, patch: { jenis?: Mt2JenisProduk; nama?: string }) => call<P>('POST', `${pp(projectId)}/produk/${e(produkId)}/atur`, { json: patch }).then((r) => r.proyek),
    produkHapus: (projectId: string, produkId: string) => call<P>('POST', `${pp(projectId)}/produk/${e(produkId)}/hapus`, { json: {} }).then((r) => r.proyek),
    produkGambar: (projectId: string, produkId: string, ukuran: UkuranGambar = 'kecil') => blob(`${pp(projectId)}/produk/${e(produkId)}/gambar${uk(ukuran)}`),
    musikPilih: (projectId: string, pilihan: Mt2PilihanMusik, ref?: Mt2Ref) => call<P>('POST', `${pp(projectId)}/musik`, { json: { pilihan, ...(ref ? { ref } : {}) } }).then((r) => r.proyek),
    musikAmbil: (projectId: string) => call<PT>('POST', `${pp(projectId)}/musik/ambil`, { json: {} }),
    musikDengar: (projectId: string) => blob(`${pp(projectId)}/musik/dengar`),
    variasiSusun: (projectId: string, opts: { jumlah?: number; acak?: number } = {}) => call<P>('POST', `${pp(projectId)}/variasi/susun`, { json: opts }).then((r) => r.proyek),
    variasiSimpan: (projectId: string, variasi: Mt2VariasiInput[]) => call<P>('POST', `${pp(projectId)}/variasi`, { json: { variasi } }).then((r) => r.proyek),

    // ---- step 5: scene pictures
    adeganPerkiraan: (projectId: string, pilihan: Mt2AdeganPilihan = {}) => call<{ perkiraan: Mt2Perkiraan }>('POST', `${pp(projectId)}/adegan/perkiraan`, { json: pilihan }).then((r) => r.perkiraan),
    adeganBuat: (projectId: string, pilihan: Mt2AdeganPilihan, token: string) => call<PT>('POST', `${pp(projectId)}/adegan/buat`, { json: { ...pilihan, token } }),
    adeganBatal: (projectId: string) => call<P & { dibatalkan: number }>('POST', `${pp(projectId)}/adegan/batal`, { json: {} }),
    adeganSetujuiSemua: (projectId: string, variasi_ids?: string[]) => call<P>('POST', `${pp(projectId)}/adegan/setujui-semua`, { json: variasi_ids ? { variasi_ids } : {} }).then((r) => r.proyek),
    adeganGambar: (projectId: string, variasiId: string, kunci: string, ukuran: UkuranGambar = 'kecil') => blob(`${pp(projectId)}/adegan/${e(variasiId)}/${e(kunci)}/gambar${uk(ukuran)}`),
    adeganGanti: (projectId: string, variasiId: string, kunci: string, f: File) => up<P>(`${pp(projectId)}/adegan/${e(variasiId)}/${e(kunci)}/gambar`, f).then((r) => r.proyek),
    adeganPutuskan: (projectId: string, variasiId: string, kunci: string, keputusan: Extract<Mt2Keputusan, 'setuju' | 'belum'>) =>
      call<P>('POST', `${pp(projectId)}/adegan/${e(variasiId)}/${e(kunci)}/putuskan`, { json: { keputusan } }).then((r) => r.proyek),

    // ---- step 6: motion
    gerakPerkiraan: (projectId: string, pilihan: Mt2GerakPilihan = {}) => call<{ perkiraan: Mt2Perkiraan }>('POST', `${pp(projectId)}/gerak/perkiraan`, { json: pilihan }).then((r) => r.perkiraan),
    gerakBuat: (projectId: string, pilihan: Mt2GerakPilihan, token: string) => call<PT>('POST', `${pp(projectId)}/gerak/buat`, { json: { ...pilihan, token } }),
    gerakBatal: (projectId: string, hanyaUlang = false) => call<P & { dibatalkan: number }>('POST', `${pp(projectId)}/gerak/batal`, { json: hanyaUlang ? { hanya_ulang: true } : {} }),
    gerakPutar: (projectId: string, variasiId: string, kunci: string) => call<Mt2Putar>('GET', `${pp(projectId)}/gerak/${e(variasiId)}/${e(kunci)}/putar`),
    gerakGanti: (projectId: string, variasiId: string, kunci: string, f: File) => up<P>(`${pp(projectId)}/gerak/${e(variasiId)}/${e(kunci)}/video`, f).then((r) => r.proyek),

    // ---- step 7: quality check
    qcNilai: (projectId: string, variasi_ids?: string[]) => call<PT>('POST', `${pp(projectId)}/qc/nilai`, { json: variasi_ids ? { variasi_ids } : {} }),
    qcPutuskan: (projectId: string, variasiId: string, kunci: string, keputusan: Mt2Keputusan, catatan?: string) =>
      call<P>('POST', `${pp(projectId)}/qc/${e(variasiId)}/${e(kunci)}/putuskan`, { json: { keputusan, ...(catatan ? { catatan } : {}) } }).then((r) => r.proyek),

    // ---- step 8: join + download
    gabung: (projectId: string, variasi_ids?: string[], short_side?: number) => call<PT & { ditolak?: { variasi_id: string; alasan: string }[] }>('POST', `${pp(projectId)}/gabung`, { json: { ...(variasi_ids ? { variasi_ids } : {}), ...(short_side && short_side !== 1080 ? { short_side } : {}) } }),
    hasilUnduh: (projectId: string, variasiId: string) => blob(`${pp(projectId)}/hasil/${e(variasiId)}/unduh`),
    hasilPutar: (projectId: string, variasiId: string) => call<Mt2Putar>('GET', `${pp(projectId)}/hasil/${e(variasiId)}/putar`),
    hasilZip: (projectId: string) => blob(`${pp(projectId)}/hasil/zip`),
  };
}
export type Mt2Api = ReturnType<typeof createMt2Api>;
