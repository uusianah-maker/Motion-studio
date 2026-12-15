# PRD: Beat Spot, ganti baju ikut video contoh

Versi 0.1 · 15 Des 2026 · Penyusun: Rangga (Claude) · **Status: contoh tampilan DISETUJUI owner; PK-0 sampai PK-6 sudah dikerjakan (cabang `fitur/beatspot-pola`), PK-7 (audit akhir + rilis) menunggu izin owner (pertanyaan untuk owner dalam bahasa sehari-hari ada di `docs/HANDOFF-BEATSPOT-POLA-2026-12-15.md`). Yang masih menunggu keputusan owner: H1c (diam terakhir 3 → 1 ketukan, penutup 2 ketukan, frame hitam di awal dan frame diam di akhir `ending2`) dan 1 kali uji AI sungguhan (biaya kecil, ±40 gambar) untuk ukuran berhasil "sistem dan AI sepakat di ≥ 5 dari 6 titik"**

Contoh tampilan: `docs/preview/beatspot-v2.html` (dibuka di browser).
Paket kerja: `docs/PAKET-KERJA-BEATSPOT-IKUT-VIDEO-CONTOH-2026-12-15.md`.
Kode dikerjakan dengan workflow setelah owner setuju contoh tampilannya.

---

## 1. Kenapa ini dibuat

Beat Spot sekarang sudah bisa mengganti baju dengan AI. Tapi ada tiga masalah:

1. **Pola ketukannya dipatok.** Orang jalan 4 ketukan (3 kalau footage pendek), gambar AI 4 ketukan, kartu penutup 4 ketukan. Kalau video contoh pakai pola lain, hasilnya tidak mirip.
2. **Video contoh cuma diambil sound-nya.** Sistem tidak melihat kapan orang di video contoh ganti baju.
3. **Halamannya ribet.** Potong biasa dan ganti baju AI ada di satu formulir panjang: brand, proyek, link Drive, BPM, ketukan per potong, durasi, preset, suara, tagline, katalog, centang model, dan lain-lain.

## 2. Yang owner mau (15 Des 2026, lewat telepon)

- Owner memberi **1 video contoh**.
- Video contoh **dibaca dua kali**: oleh **sistem** (hitungan) dan oleh **AI** (melihat gambarnya). Tujuannya supaya ketukan gantinya benar-benar sesuai keinginan owner.
- Tim mengunggah footage. Di ketukan yang sama dengan video contoh, orang di footage **berganti baju memakai produk katalog yang sudah dikunci**. AI tidak mengarang baju sendiri, cuma menempelkan produk katalog ke orangnya.
- Sesudah ganti baju, orangnya **diam seperti foto**, lalu lanjut ke footage berikutnya.
- Tampilan dibuat **lebih gampang dipakai**.
- Nama fitur tetap **Beat Spot**.
- Tidak ada render sebelum owner/tim melihat dan menyetujui hasilnya.

## 3. Istilah

| Istilah | Artinya |
|---|---|
| Video contoh | Video reel yang ditiru gayanya (sound + kapan ganti baju). |
| Ketukan | Ketukan musik. Contoh: 120 ketukan per menit = 1 ketukan tiap 0,5 detik. |
| Adegan | 1 footage di video contoh: bagian **jalan** (bergerak), lalu bagian **diam** (sudah ganti baju). |
| Pola | Daftar adegan dalam hitungan ketukan, misalnya "jalan 2 ketukan, diam 4 ketukan". |
| Look | 1 atasan + 1 bawahan dari Katalog Produk. |
| Produk terkunci | Produk katalog yang owner pilih dan tidak boleh diganti AI. |

## 4. Hasil baca video contoh yang dipakai owner (diukur 15 Des)

Video contoh "kata siapa cowok item gak boleh pakai warna cerah", 23,4 detik, 720×1280:

- Tempo **119,9 ketukan per menit** (1 ketukan ≈ 0,50 detik). Ketukan pertama di 0,54 detik.
- **6 adegan.** Tiap adegan berisi orang jalan, lalu gambar diam dengan baju baru.
- Baju selalu ganti **±0,1 detik sebelum ketukan** (1,47 · 5,43 · 9,47 · 13,40 · 17,43 · 21,50 detik).
- Pergantian ke footage berikutnya tidak selalu tepat di ketukan (3,70 · 7,20 · 10,90 · 15,07 · 19,73 detik).

| Adegan | Jalan | Diam (baju baru) |
|---|---|---|
| 1 | 0,6–1,47 dtk (±2 ketukan) | 1,47–3,70 dtk (±4,5 ketukan) |
| 2 | 3,77–5,43 dtk (±3 ketukan) | 5,43–7,20 dtk (±3,5 ketukan) |
| 3 | 7,27–9,47 dtk (±4 ketukan) | 9,47–10,90 dtk (±3 ketukan) |
| 4 | 10,97–13,40 dtk (±5 ketukan) | 13,40–15,07 dtk (±3,5 ketukan) |
| 5 | 15,13–17,43 dtk (±4,5 ketukan) | 17,43–19,73 dtk (±4,5 ketukan) |
| 6 | 19,80–21,50 dtk (±3,5 ketukan) | 21,50–23,43 dtk (±4 ketukan) |

Pelajaran:
- Cara sistem mendeteksi "bagian diam" (gambar tidak berubah sama sekali) **sangat jelas** di video ini.
- **Ganti baju di latar yang sama tidak selalu terbaca** oleh deteksi potongan biasa. Karena itu AI perlu ikut memeriksa.
- Pola tiap adegan **tidak sama**, jadi pola tetap "4-4-4" tidak cocok.

## 5. Alur yang dilihat tim (5 langkah)

1. **Video contoh.** Unggah video contoh (atau pilih **Pola tersimpan**). Sistem dan AI membacanya. Hasilnya tampil sebagai garis waktu berwarna: jalan / diam / ketukan. Kalau sistem dan AI tidak sepakat, ada tanda kuning, dan tim memilih mana yang benar. Tim bisa menggeser titik ganti ±1 ketukan.
2. **Footage.** Satu kotak per adegan ("Adegan 1 — jalan 2 ketukan"). Tim mengisi footage dari komputer atau link Google Drive. Ada centang wajib "orangnya model/kreator sendiri".
3. **Produk.** Tiap adegan dapat 1 look dari Katalog Produk (diusulkan otomatis, bisa diganti). Ada gembok 🔒 untuk mengunci produk.
4. **Cek hasil.** Tampil sebelum/sesudah per adegan, ada tombol "Ulang gambar ini" dan "Ganti look". Tim bisa memutar pratinjau kasar dengan sound.
5. **Setujui.** Draf masuk ke Edit (satu langkah undo). Render dilakukan di Edit.

Pengaturan jarang dipakai (nama proyek, teks atas) ada di **"Pengaturan lain"** yang tertutup secara bawaan.

Potong biasa tanpa ganti baju (Beat Spot tahap 1) tetap ada, tapi dipindah ke tab terpisah: **"Potong di ketukan (tanpa AI)"**.

## 6. Kebutuhan

### 6.1 Membaca video contoh: sistem (S)
| ID | Kebutuhan | Selesai bila |
|---|---|---|
| S1 | Membaca sound dan ketukan memakai pembaca presisi yang sudah ada (`musik.tempo`). | Video contoh di §4 terbaca 119,9 ketukan per menit. |
| S2 | Mendeteksi bagian **diam** (gambar tidak berubah ≥ 0,3 dtk) dan **pergantian footage** (gambar berubah total). | 6 adegan di §4 terbaca semua. |
| S3 | Mengubah hasil itu menjadi **pola dalam ketukan**: per adegan = jalan N ketukan, diam M ketukan. Waktu aslinya juga disimpan. | Pola §4 keluar sebagai 6 baris. |
| S4 | Mengambil **gambar kecil** sebelum dan sesudah tiap titik ganti (untuk AI dan untuk ditampilkan ke tim). | Ada 2 gambar per titik ganti. |

### 6.2 Membaca video contoh: AI (A)
| ID | Kebutuhan | Selesai bila |
|---|---|---|
| A1 | AI diberi gambar kecil video contoh (±4 per detik, ditandai waktunya) dan hasil sistem. AI menjawab: di detik berapa orangnya **ganti baju**, di detik berapa **ganti orang/footage**, dan bagian mana yang diam. | Jawaban AI berupa daftar waktu + alasan singkat. |
| A2 | Hasil sistem dan hasil AI **dibandingkan**. Sepakat (selisih ≤ 1 ketukan) → hijau. Tidak sepakat → kuning, tim memilih. | Kalau AI dimatikan/gagal, alur tetap jalan dengan hasil sistem, plus pesan "AI tidak memeriksa". |
| A3 | Memakai kunci AI yang sudah ditempel di menu AI (Copilot). Biaya dicatat seperti biasa. | Kunci tidak pernah muncul di log/berkas job. |

### 6.3 Pola (P)
| ID | Kebutuhan | Selesai bila |
|---|---|---|
| P1 | Tim bisa menggeser titik ganti ±1 ketukan dan menghapus/menambah adegan. | Perubahan langsung terlihat di garis waktu. |
| P2 | **Waktu ganti selalu tepat di ketukan** (owner 15 Des): titik ganti dari video contoh ditarik ke ketukan terdekat, walau video contoh memotong sedikit meleset. | Potongan ≤ 1 frame dari ketukan. |
| P3 | Pola bisa **disimpan** per brand ("Pola tersimpan") beserta sound-nya, supaya tim tidak perlu unggah video contoh lagi. | Pola tersimpan muncul di langkah 1. |

### 6.4 Footage, produk, gambar AI (F)
| ID | Kebutuhan | Selesai bila |
|---|---|---|
| F1 | Jumlah kotak footage = jumlah adegan di pola (owner 15 Des: batas footage ikut video contoh, bukan maks 5 lagi). Footage kurang → adegan sisanya bisa dihapus atau diisi ulang footage yang sama. | Tombol lanjut aktif hanya kalau semua kotak terisi/dihapus. |
| F2 | Bagian jalan dipotong dari footage dengan crop 9:16 yang mengikuti orang (sudah ada). Panjangnya sesuai pola adegan itu. | Footage yang terlalu pendek diberi tanda dan saran. |
| F3 | Gambar diam = frame terakhir bagian jalan, diganti bajunya oleh AI memakai foto produk katalog (cara yang sudah ada, disetujui 24 Nov). | Wajah, latar dan pose tidak berubah (cek otomatis yang sudah ada). |
| F4 | Produk **terkunci** tidak pernah diganti oleh usulan otomatis. | Diuji: kunci 1 look, jalankan ulang, look tetap. |

### 6.4b Katalog Produk (K) — owner 15 Des: "tinggal upload, ada library-nya"
Katalog Produk sudah ada sejak 25 Nov (per brand, atasan/bawahan, 1 foto = 1 warna). Yang ditambah:
| ID | Kebutuhan | Selesai bila |
|---|---|---|
| K1 | Katalog Produk bisa dibuka dari menu **Brand → Katalog Produk**, bukan hanya dari dalam Beat Spot. | Menu tampil untuk Owner/Editor. |
| K2 | Tombol **"+ Tambah produk"**: pilih atasan/bawahan, nama, keterangan untuk AI, lalu unggah foto per warna. Unggah 1 folder dan folder Google Drive tetap ada. | 1 produk baru bisa ditambah tanpa menyiapkan folder. |
| K3 | Di langkah 3, produk dipilih **dengan klik foto**: atasan dan bawahan per adegan, dan jenis produk (mis. Loose Pants / Lucy Pants) bisa dipilih. | Foto terpilih diberi bingkai ungu. Adegan terkunci tidak bisa diubah. |

### 6.5 Hasil dan aturan (H)
| ID | Kebutuhan | Selesai bila |
|---|---|---|
| H1 | Susunan akhir: jalan → diam per adegan, lalu **video penutup brand dari Brand Kit** (owner 15 Des), mulai tepat di ketukan, dengan sound video contoh. Brand belum punya video penutup → peringatan + tautan ke Brand Kit. Potongan ≤ 1 frame dari ketukan. | Diukur ulang dari hasil. |
| H1b | **Logo brand pindah-pindah** (owner 15 Des): logo dari Brand Kit tampil di atas, posisinya berganti tiap adegan, bawaan **kiri → tengah → kanan** (pilihan lain: kiri ↔ kanan, tetap di kanan). Pindahnya tepat di ketukan saat adegan berganti. | Posisi per adegan sesuai pilihan, terlihat di langkah 4. |
| H1c | **Penutup pas ketukan**: video penutup brand (ending2, aslinya 1,37 dtk) dipasang selama kelipatan ketukan terbesar yang tidak melebihi panjang videonya, mis. 1,37 dtk = 2 ketukan (1,0 dtk) di 120 BPM. Durasi di Brand Kit (2 dtk) tidak perlu diubah owner. **Catatan pelaksana 15 Des: contoh di sini diperbaiki dari "1,5 dtk = 3 ketukan" menjadi "2 ketukan (1,0 dtk)" agar sesuai aturan "tidak melebihi"; akibatnya diam adegan terakhir dipangkas dari 3 ke 1 ketukan supaya penutup muat di dalam sound. BELUM DIKONFIRMASI OWNER, wajib ditanyakan sebelum rilis.** | Tidak ada frame diam/hitam di akhir. |
| H2 | Tidak ada render sebelum disetujui di langkah 5. | Sesuai aturan "tunjukkan rencana, tahan render". |
| H3 | Ganti baju AI hanya untuk footage yang dicentang "model/kreator sendiri". | Tanpa centang, tombol tidak aktif dan mesin menolak. |
| H4 | Mesin berjalan dengan prioritas rendah di PC kantor (maks 2 pekerja). | Situs tidak melambat saat membaca video contoh. |

## 7. Pertanyaan untuk owner

1. ~~Batas footage~~ → **DIJAWAB 15 Des: ikut jumlah adegan video contoh** (video contoh 6 adegan = 6 footage).
2. ~~Waktu ganti~~ → **DIJAWAB 15 Des: selalu tepat di ketukan.** Alasan owner: editan video contoh belum tentu halus. Pilihan "persis video contoh" dihapus.
3. ~~Kartu penutup~~ → **DIJAWAB 15 Des: video diakhiri dengan video penutup milik brand sendiri** (Brand Kit → Penutup). Kartu foto katalog tidak dipakai.
4. ~~Pola lama 4-4-4~~ → **DIJAWAB 15 Des: disimpan sebagai salah satu pilihan di "Pola tersimpan".**

Pertanyaan 1 sampai 4 sudah dijawab. Pertanyaan 5 sampai 8 di bawah **masih TERBUKA** (muncul sesudah pekerjaan jalan) dan wajib ditanyakan
ke owner, dengan bahasa sehari-hari, sebelum rilis:

5. **Diam di adegan terakhir (H1c).** Supaya video penutup brand muat di dalam lagu, orang di adegan terakhir hanya diam 1 ketukan
   (sekitar 0,5 detik), padahal di video contoh 3 ketukan. Mau begini, atau biarkan videonya lebih panjang dari lagu supaya diamnya tetap 3 ketukan?
6. **Awal video penutup (H1c).** File penutup brand (`ending2`) dimulai dengan sekitar 3 gambar hitam. Dibiarkan, dipotong, atau file diganti owner?
7. **Akhir video penutup (H1c).** File yang sama berakhir dengan beberapa gambar diam. Dibiarkan atau dipotong?
8. **Bahan uji tambahan.** Satu video contoh kedua (untuk uji ambang pembaca) dan izin satu kali uji AI sungguhan (biaya kecil) pada video contoh.

Selama 5 sampai 8 belum dijawab, syarat lulus H1c ("tidak ada frame diam atau hitam di akhir") BELUM terpenuhi dan fitur belum boleh dirilis.
Setelah dijawab: ubah `DIAM_AKHIR_MIN` dan/atau titik mulai penutup di mesin, sesuaikan H1c dan tesnya.

## 8. Ukuran berhasil

- Video contoh §4 terbaca 6 adegan, dan sistem dengan AI sepakat di ≥ 5 dari 6 titik ganti. **Status: baru diukur dengan AI palsu yang diatur setuju; belum diukur dengan AI sungguhan (menunggu izin owner, pertanyaan 8). Ambang pembaca baru dicoba pada satu video contoh.**
- Hasil dari 4–6 footage latihan: semua potongan ≤ 1 frame dari target.
- Tim bisa membuat 1 video dari awal sampai disetujui **tanpa membuka "Pengaturan lain"**.
- Halaman tetap enak dipakai di HP.
