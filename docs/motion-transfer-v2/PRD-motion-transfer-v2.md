# PRD — Motion Transfer v2 (rombak total)

Tanggal: 15 Des 2026 · Penulis: Choper · Status: **DRAF revisi 3 — tunggu ACC owner, belum dikerjakan**

---

## 1. Masalahnya sekarang

Fitur Motion Transfer yang ada (`MotionTransferView.tsx`, mesin `engine transfer`) cuma:
1. upload 1 video referensi + pilih produk,
2. mesin memecah video jadi adegan + gambar + **prompt yang harus disalin manual** ke alat AI lain.

Akibatnya:
- Tidak ada hasil video jadi di dalam apps — tim harus bolak-balik ke alat AI lain.
- Wajah, badan model, lokasi, produk tidak "dikunci", jadi tiap adegan bisa beda orang/beda tempat.
- Istilah dan alurnya bingung (Brand, Proyek, Keterangan produk, "Pecah jadi adegan").
- Tidak ada pengecekan mutu hasil.

## 2. Tujuan

Siapa pun di tim (bukan cuma yang paham AI) bisa:
**pilih video referensi → kunci karakter, lokasi, produk, musik → tekan Buat → dapat video jadi + skor mutu**,
semuanya di dalam Motion Studio.

## 3. Hasil akhir yang diharapkan

Video 9:16 yang **gerakannya meniru video referensi**, tapi isinya **karakter kita sendiri**
(wajah, badan, baju/produk, lokasi, musik milik kita).

**Satu video contoh → BANYAK video hasil (variasi).** (keputusan owner 15 Des)
- Produk bisa dicampur otomatis: mis. atasan diganti foto produk atasan no. 5, bawahan warna lain, dst.
- Latar bisa banyak pilihan: mesin menyiapkan beberapa lokasi otomatis.
- Mesin menyusun kombinasi (produk × latar) → tiap kombinasi = 1 video hasil.
- Jumlah variasi ditentukan owner sebelum mulai (ada perkiraan biaya).

**Durasi:** bawaannya ikut panjang video contoh; owner boleh menentukan sendiri (mis. potong jadi 15 detik).

## 4. Bahan yang dikunci

Urutan dari owner (15 Des): **video contoh dulu, lalu karakter dikunci, baru lokasi, produk, musik.**

### 4.1 Video contoh (gaya + musik)
- Upload / tempel link → mesin memecah jadi adegan (mesin lama tetap dipakai).
- **Musik otomatis diambil dari video contoh** dan jadi musik bawaan video hasil.

### 4.2 Karakter (wajah + badan) — dibuat otomatis dari 1 foto
1. **Owner upload 1 foto muka tampak depan.**
2. **Muka semua sudut (otomatis):** depan, serong kiri, serong kanan, samping kiri, samping kanan, dongak, menunduk, senyum (8 gambar).
   Tujuannya: wajah di video tidak berubah-ubah saat kepala menoleh.
   Tiap sudut dapat nilai kemiripan dengan foto asli; sudut yang kurang mirip bisa dibuat ulang satu-satu.
3. **Badan 360° (otomatis, setelah muka beres):** depan, serong, samping kiri/kanan, belakang serong, belakang, badan penuh (8 gambar).
   Pilihan sederhana: bentuk badan, tinggi, rambut/hijab.
4. Hasilnya disimpan sebagai **Karakter** (mis. "Sinta") di pustaka brand → proyek berikutnya tinggal pilih.
- Mesin: GPT Image (Codex). Hanya foto talent yang sudah setuju wajahnya dipakai.

### 4.3 Lokasi / latar — pustaka disiapkan duluan
- Mesin membuat **pustaka lokasi** sekali per brand (lalu disimpan):
  - Dalam ruangan: kamar hotel, ruang tamu minimalis, walk-in closet, kafe, studio polos.
  - Luar ruangan: balkon, taman, jalan kota, pantai, rooftop.
- Owner centang lokasi yang dipakai → tiap lokasi jadi variasi.
- Bisa tambah lokasi dari teks atau upload foto sendiri.

### 4.4 Produk
- Owner **upload beberapa foto produk** (atau ambil dari Brand Kit).
- Mesin mengenali sendiri mana atasan / bawahan supaya bisa dicampur.

### 4.5 Musik
- Bawaan: **musik dari video contoh**. Pilihan lain: upload sendiri / pustaka.

### 4.6 Variasi
- Mesin mencampur **karakter × produk (atasan + bawahan) × lokasi** → daftar kombinasi.
- Owner buang/tambah kombinasi, maks 12 video sekali jalan (usul).

## 5. Alur kerja (yang dilihat pengguna)

Satu halaman, 8 langkah dalam 2 kelompok:

**Bahan**
1. **Video contoh** — adegan + musik diambil otomatis.
2. **Karakter** — 1 foto muka → muka 8 sudut → badan 360°. Atau pilih karakter tersimpan.
3. **Lokasi** — centang dari pustaka dalam/luar ruangan.
4. **Produk, musik & variasi** — upload produk, musik bawaan dari contoh, durasi, daftar variasi.

**Proses**
5. **Gambar adegan** — GPT Image bikin 1 gambar per adegan per variasi; setujui / ulang / ganti manual.
6. **Gerakkan** — Omni Flash 1.2 menggerakkan gambar mengikuti video contoh.
7. **Cek mutu** — skor per potongan, owner putuskan.
8. **Gabung & unduh** — potongan + musik → semua variasi; unduh satu-satu atau ZIP.

**Wajib konfirmasi sebelum proses yang makan biaya**: sebelum langkah 2 (buat sudut muka/badan), 3 (buat pustaka lokasi), 5 dan 6 muncul ringkasan jumlah + perkiraan biaya → tombol Setuju.

## 6. Quality Control (QC)

Keputusan owner: **skor saja, dicek manual, tidak ada tolak otomatis.**

Skor 0–100 per potongan, dari 5 nilai:

| Nilai | Yang dicek | Cara |
|-------|-----------|------|
| Wajah sama | Wajah di video mirip Kunci Wajah | bandingkan wajah (pengenal wajah lokal) |
| Produk benar | Warna/bentuk produk sesuai Brand Kit | bandingkan gambar + warna |
| Gerak mirip | Gerakan mirip video referensi | bandingkan titik tubuh (pose) |
| Gambar bersih | Tidak ada jari aneh, wajah meleleh, kedip | cek kedip lokal; + AI penilai kalau ada kunci teks (lihat §7) |
| Lokasi konsisten | Latar sama dengan Kunci Lokasi | bandingkan gambar |

Tampilan: warna hijau (≥80), kuning (60–79), merah (<60) + alasan singkat bahasa Indonesia.
Tombol per potongan: ✓ Setujui · ↻ Ulang · ✎ Ganti manual. Semua keputusan dicatat (untuk belajar mesin).

## 7. Mesin AI & pengaturan kunci API

Owner: gambar pakai **Codex**, gerak video pakai **Gemini**. Setelah dicek owner (15 Des), kunci yang dimiliki
ternyata dari **beliapi.com** (penjual ulang, bukan Google langsung) dan isinya:

| Model di kunci owner | Jenis | Dipakai untuk |
|---|---|---|
| **Omni Flash 1.2** (`omni-1.2`) | video | **Menggerakkan gambar** (langkah 4) |
| **Nano Banana** (`nano-banana-2.1`) | gambar, maks 4 foto acuan | Cadangan / pilihan untuk gambar adegan |

Catatan penting dari riwayat:
- Penyedia beliapi **sudah tersambung** di Motion Studio (AI gambar + Video AI, live 25 Nov).
- Uji 25 Nov gagal: "Sesi akun layanan habis" — masalah di akun beliapi, bukan di apps. **Perlu dites ulang** sebelum mulai.
- Paket beliapi UNLIMITED **sampai 24 Des 2026** → setelah itu perlu perpanjang.
- beliapi **tidak punya AI teks**, jadi penilai mutu (QC "gambar bersih") pakai cara lokal; kalau mau lebih tajam bisa pakai kunci teks yang sudah ada (apimart/Gemini AI Studio).

Menu **Pengaturan AI** — slot terpisah (tetap gaya "cukup tempel kunci, otomatis dites"):

| Slot | Dipakai untuk | Kunci |
|------|---------------|-------|
| Gambar — Codex / GPT Image (utama) | Kunci 1–4, gambar adegan | `sk-…` atau apimart (gpt-image) |
| Gambar — Nano Banana (cadangan) | Alternatif gambar adegan | kunci beliapi |
| Video — Omni Flash 1.2 | Menggerakkan gambar | kunci beliapi (sama dengan di atas) |
| Penilai mutu (opsional) | QC lebih tajam | kunci teks yang sudah ada |

Di langkah 3 ada pilihan mesin gambar: **Codex (GPT Image)** bawaan, **Nano Banana** cadangan.

## 8. Yang TIDAK berubah / tetap dijaga

- Pemecahan adegan mesin lama tetap dipakai (langkah 1), dan prompt salin manual tetap ada (tombol kecil "salin prompt").
- Hasil mesin selalu bisa ditimpa tim (prinsip hybrid).
- Kunci API tidak pernah tampil utuh dan hanya dikirim ke server penyedia.
- Kerja berat di PC server tetap prioritas rendah, maks 2 pekerja.
- Rilis ke situs live hanya setelah audit + izin owner.

## 9. Paket kerja

| Paket | Isi | Bergantung pada |
|-------|-----|-----------------|
| **P1 — Slot kunci API** | Slot Codex/OpenAI, Nano Banana, Omni Flash 1.2, penilai di Pengaturan AI, tes otomatis (pakai ulang koneksi beliapi yang sudah ada) | — |
| **P2 — Pembuat Karakter** | 1 foto muka → 8 sudut muka (+nilai kemiripan) → badan 360° 8 arah; simpan ke pustaka karakter per brand | P1 |
| **P2b — Pustaka Lokasi** | Buat & simpan lokasi dalam/luar ruangan per brand, tambah dari teks/upload | P1 |
| **P2c — Produk & Musik** | Upload banyak produk + kenali atasan/bawahan; ambil musik dari video contoh | — |
| **P3 — Pembuat Gambar Adegan** | Karakter + produk + lokasi + pose adegan → 1 gambar per adegan lewat GPT Image; setujui/ulang/ganti manual | P2, P2b, P2c |
| **P3b — Penyusun Variasi** | Campur karakter × produk × lokasi → daftar kombinasi, owner centang/buang, atur durasi | P2c |
| **P4 — Penggerak Video** | Gambar + potongan referensi → video lewat Omni Flash 1.2; antrean maks 2, batal, biaya | P1, P3 |
| **P5 — QC Skor** | 5 nilai skor per potongan + tampilan hijau/kuning/merah + catat keputusan | P4 |
| **P6 — Gabung & Musik** | Sambung potongan + musik/suara asli → video jadi 9:16 | P4 |
| **P7 — Halaman baru (wizard)** | Tampilan ramah pengguna 8 langkah (Bahan 1–4, Proses 5–8) (lihat `preview-motion-transfer-v2.html`) | P1–P6 (bisa mulai paralel pakai data contoh) |
| **P8 — Audit & uji** | Uji ujung ke ujung, cek HP, cek biaya, bukti gambar | Semua |

Rencana pengerjaan pakai **workflow** (beberapa agen jalan bareng):
- Gelombang 1 (paralel): P1, P2c, P7-tampilan.
- Gelombang 2 (paralel): P2, P2b, P3b.
- Gelombang 3: P3 → P4.
- Gelombang 4 (paralel): P5, P6.
- Gelombang 5: P8 audit, lalu lapor owner. Rilis live tunggu izin owner.

## 10. Keputusan owner (15 Des)

- ✅ QC: skor saja, cek manual, tidak ada tolak otomatis.
- ✅ Satu proyek = satu video contoh, hasilnya banyak variasi (campur produk & latar otomatis).
- ✅ Durasi: ikut video contoh, atau owner tentukan sendiri.
- ✅ Urutan: video contoh dulu → karakter dikunci (1 foto muka → semua sudut → badan 360°) → lokasi dari pustaka otomatis → produk upload → musik dari video contoh.
- ✅ Gerak video: sepakat pakai kunci yang ada → Omni Flash 1.2 (beliapi).
- ✅ Gambar: **Codex = GPT Image (OpenAI)** sebagai mesin gambar utama. Nano Banana (beliapi) jadi pilihan cadangan.

## 11. Masih perlu dijawab owner

1. Batas variasi per proyek? Usul: maks 12 video sekali jalan (biar server tidak berat).
