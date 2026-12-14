import type { Api, BrandKit, TransferView } from '../../api';
import type { Mt2Api, Mt2Karakter, Mt2LokasiPreset, Mt2MesinStatus, Mt2ProyekView, Mt2PustakaLokasi } from '../../mt2Api';

/** What every screen has, even before a project exists. */
export interface Mt2Dasar {
  api: Api;
  mt2: Mt2Api;
  readOnly: boolean;
  brandId: string;
  brand: BrandKit | null;
  busy: boolean;
  /** Runs a call with the busy flag + error notice; resolves undefined when it failed. */
  jalankan: <T>(fn: () => Promise<T>, ok?: string) => Promise<T | undefined>;
  /** Shows a short note under the page header (null clears it). */
  catat: (teks: string | null) => void;
  pindah: (nomor: number) => void;
  bukaProyek?: ((projectId: string) => void) | undefined;
}

/** Everything a wizard step needs once a project is open (MotionTransferView loads and refreshes it). */
export interface Mt2Ctx extends Mt2Dasar {
  projectId: string;
  proyek: Mt2ProyekView;
  mesin: Mt2MesinStatus | null;
  karakter: Mt2Karakter[];
  pustaka: Mt2PustakaLokasi | null;
  preset: Mt2LokasiPreset[];
  transfer: TransferView | null;
  /** Reference frames of the transfer scenes by `gambar_no` (blob URLs). */
  frames: Record<number, string>;
  /** Reload the project (and what it shows). */
  muat: () => Promise<void>;
  muatKarakter: () => Promise<void>;
  muatLokasi: () => Promise<void>;
  setProyek: (p: Mt2ProyekView) => void;
}
