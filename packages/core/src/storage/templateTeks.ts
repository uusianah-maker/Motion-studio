/**
 * Template Batch Remix: pilihan dan kalimat yang dipakai server DAN layar (tanpa kode Node, boleh diimpor browser).
 */
export const TEMPLATE_LOGO = ['tidak', 'sepanjang', 'hingga_footage', 'akhir', 'sepanjang_akhir'] as const;
export type TemplateLogo = (typeof TEMPLATE_LOGO)[number];
export const TEMPLATE_NAMA_MAKS = 40;

/** Label pilihan "Logo merek" di layar. */
export const TEMPLATE_LOGO_LABEL: Record<TemplateLogo, string> = { tidak: 'Tidak ada', sepanjang: 'Sepanjang video', hingga_footage: 'Hingga footage terakhir', akhir: 'Di akhir video', sepanjang_akhir: 'Sepanjang + di akhir' };

/** Satu kalimat sehari-hari: apa yang terjadi pada video dengan pilihan ini. */
export function ringkasTemplate(logo: TemplateLogo, adaPenutup: boolean): string {
  const penutup = adaPenutup ? 'lalu video penutup di akhir' : 'tanpa video penutup';
  switch (logo) {
    case 'tidak':
      return adaPenutup ? 'Video narasi tanpa logo, lalu video penutup di akhir.' : 'Video narasi saja, tanpa logo dan tanpa video penutup.';
    case 'sepanjang':
      return `Logo kecil di pojok sepanjang video, ${penutup}.`;
    case 'hingga_footage':
      return adaPenutup ? 'Logo kecil di pojok sampai footage terakhir, lalu hilang saat video penutup diputar.' : 'Logo kecil di pojok sepanjang video, tanpa video penutup.';
    case 'akhir':
      return adaPenutup ? 'Video narasi seperti biasa, lalu video penutup dengan logo besar di bagian atas.' : 'Video narasi seperti biasa, logo besar di bagian atas pada 2 detik terakhir (tanpa video penutup).';
    case 'sepanjang_akhir':
      return adaPenutup ? 'Logo kecil di pojok sepanjang video, lalu video penutup dengan logo besar di bagian atas.' : 'Logo kecil di pojok sepanjang video, logo besar di bagian atas pada 2 detik terakhir (tanpa video penutup).';
  }
}
