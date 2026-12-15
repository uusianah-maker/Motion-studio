# Paket kerja: Beat Spot, ganti baju ikut video contoh

15 Des 2026 · Dasar: `docs/PRD-BEATSPOT-IKUT-VIDEO-CONTOH-2026-12-15.md` · **Status: PK-0 sampai PK-6 SELESAI (cabang `fitur/beatspot-pola`, belum digabung); PK-7 (audit akhir + rilis) menunggu izin owner. Contoh tampilan sudah disetujui owner.**

## Cara kerja (aturan owner 15 Des)

- Urutannya (sudah dijalani): owner melihat contoh tampilan → revisi → setuju → dikerjakan dengan **workflow**. PK-0 sampai PK-6 selesai; sisa PK-7 dan keputusan owner (lihat PRD, status di atas).
- Di workflow:
  - **Sonnet** mengerjakan pekerjaan biasa: menulis kode, tes, dan halaman.
  - **Opus** memegang bagian krusial: rancangan cara baca video contoh, pemeriksaan mutu (QC) tiap paket, dan audit akhir.
  - Kalau Opus menemukan kesalahan → dikembalikan ke Sonnet untuk diperbaiki → Opus cek ulang. Ulang sampai lulus (maks 3 putaran, lalu lapor ke owner).
- Dua folder kerja (git worktree, cabang `fitur/beatspot-pola` di masing-masing): mesin di `C:\VIBE-hotfix\rm-beatspot-pola`, Motion Studio di `C:\VIBE-hotfix\vm-beatspot-pola`. Folder utama (`D:\VIBECODING\remotion`, `D:\VIBECODING\Video motion`) tidak disentuh karena berisi pekerjaan orang lain; mesin disinkron ke `engine/` saat rilis.
- Rilis ke situs hanya setelah audit lulus + izin owner (`rilis.ps1`).

## Daftar paket

| Paket | Isi | Dikerjakan | Diperiksa | Butuh paket | Selesai bila |
|---|---|---|---|---|---|
| **PK-0 Rancangan** | Rancang bentuk data "pola" (adegan, ketukan, waktu asli, hasil sistem vs AI) + bagian baru di KONTRAK-ENGINE (cek nomor bagian terakhir dulu). | **Opus** | Opus | – | Kontrak + contoh pola dari video contoh §4 PRD tertulis. |
| **PK-1 Mesin: baca video contoh** | S1–S4: sound + ketukan (`musik.tempo`), deteksi diam & ganti footage, ubah ke pola ketukan, gambar kecil per titik ganti. Mode mesin baru `pola`. | Sonnet | **Opus** (QC angka) | PK-0 | Video contoh terbaca 6 adegan, 119,9 ketukan per menit, sesuai tabel §4 PRD. Tes otomatis lulus. |
| **PK-2 Server: AI pemeriksa** | A1–A3: kirim gambar kecil + hasil sistem ke AI (kunci Copilot), bandingkan, tandai hijau/kuning. Gagal/mati → tetap jalan pakai hasil sistem. | Sonnet | **Opus** (QC keamanan kunci + biaya) | PK-1 | Kunci tidak ada di log/berkas. Biaya tercatat. Tes dengan AI palsu lulus. |
| **PK-3 Pola tersimpan** | P1–P3: geser ±1 ketukan, tambah/hapus adegan, simpan pola per brand. Ganti baju selalu tepat di ketukan (pilihan "persis video contoh" sudah dihapus, PRD §7 butir 2). | Sonnet | Opus | PK-0 | Pola tersimpan muncul lagi setelah server dinyalakan ulang. |
| **PK-4 Mesin: ganti baju ikut pola** | F1–F4, H1: mesin Ganti Outfit membaca pola (bukan 4-4-4 tetap), panjang jalan/diam per adegan, produk terkunci, kartu penutup opsional. | Sonnet | **Opus** (QC ketepatan ketukan) | PK-1, PK-3 | Hasil 4–6 footage latihan: semua potongan ≤ 1 frame dari target. Pola lama 4-4-4 masih bisa dipakai. |
| **PK-5 Halaman baru** | Halaman 5 langkah sesuai contoh tampilan yang disetujui owner + tab "Potong di ketukan (tanpa AI)". Tampil baik di HP. | Sonnet | **Opus** (QC tampilan vs contoh yang disetujui) | PK-2, PK-3, PK-4 | Tangkapan layar desktop + HP sama dengan contoh tampilan. |
| **PK-6 Uji ujung ke ujung** | Pakai video contoh §4 + footage latihan (konten ai 1, DJI_0023, IMG_0799, IMG_0795) + katalog. Uji juga: tanpa centang model (ditolak), footage kurang, AI mati, akun anggota tim. | Sonnet | **Opus** | PK-5 | Semua uji lulus. Draf video ditunjukkan ke owner **sebelum render**. |
| **PK-7 Audit + rilis** | Audit menyeluruh, nama fitur tampil "Beat Spot", sinkron mesin, rilis setelah izin owner. | Sonnet | **Opus** (audit akhir) | PK-6 + izin owner | Situs live, tim bisa pakai. |

## Urutan

```
PK-0 ──► PK-1 ──► PK-2 ─┐
   └───► PK-3 ──────────┼─► PK-4 ──► PK-5 ──► PK-6 ──► PK-7
                         (PK-4 butuh PK-1 + PK-3)
```

PK-2 dan PK-3 bisa dikerjakan bersamaan. Yang lain berurutan.

## Perkiraan

- Biaya AI pemeriksa: kecil (1 kali baca per video contoh, ±40 gambar kecil).
- Biaya AI ganti baju: sama seperti sekarang, 1 gambar per adegan.
- Workflow: ±8–10 agen (Sonnet untuk kerja, Opus untuk QC).

## Yang ditunggu dari owner

1. Melihat contoh tampilan (`docs/preview/beatspot-v2.html`), lalu revisi sampai cocok.
2. ~~Menjawab 4 pertanyaan di PRD §7~~ → sudah dijawab 15 Des (footage ikut video contoh, tepat di ketukan, penutup = video penutup brand, pola 4-4-4 jadi pilihan).
3. Bilang "kerjakan" → workflow dijalankan.
