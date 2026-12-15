# Catatan serah terima: Beat Spot ikut video contoh (cabang `fitur/beatspot-pola`)

Diperbarui 15 Des 2026, sesudah perbaikan audit ronde 6 (ronde 4, 5 dan 6 di bagian "Perbaikan ronde 4, 5 dan 6"). Dibaca bersama `PRD-BEATSPOT-IKUT-VIDEO-CONTOH-2026-12-15.md`
dan `KONTRAK-ENGINE.md` §33 (repo mesin).

## Siapa mengerjakan apa

- Hampir semua commit memakai baris `Co-Authored-By: Claude Opus 5.5`.
- Dua commit lama memakai baris `Co-Authored-By: Claude Sonnet 5.5` karena memang dikerjakan Sonnet:
  `61ce349` (app, PK-6 uji ujung ke ujung) dan `dbadef6` (mesin, PK-4 Ganti Outfit membaca pola).
  Riwayat tidak diubah (tanpa rebase dan tanpa force). Commit berikutnya memakai baris Opus.

## Yang masih menunggu owner (belum boleh rilis)

Pertanyaan dalam bahasa sehari-hari, untuk ditanyakan sebelum PK-7:

1. **Diam di adegan terakhir.** Supaya video penutup brand muat di dalam lagu, orang di adegan terakhir hanya diam
   1 ketukan (sekitar 0,5 detik), padahal di video contoh 3 ketukan. Mau begini, atau biarkan videonya lebih panjang
   dari lagu supaya diamnya tetap 3 ketukan?
2. **Awal video penutup.** File penutup brand (`ending2`) dimulai dengan sekitar 3 gambar hitam. Mau dibiarkan,
   dipotong supaya mulai dari gambar ke-3, atau owner mengganti file penutupnya?
3. **Akhir video penutup.** File yang sama berakhir dengan beberapa gambar diam. Mau dibiarkan atau dipotong?

Kalau owner memilih lain: ubah `DIAM_AKHIR_MIN` di `pipeline/batch/outfit.py`, ubah PRD H1c, lalu sesuaikan tesnya.
Sampai ada jawaban, syarat lulus H1c ("tidak ada gambar diam atau hitam di akhir") belum terpenuhi dan teks kontrak
§33.5 tetap menandainya SEMENTARA.

## Yang butuh bahan atau izin tambahan

- **Video contoh kedua.** Ambang pembaca (gambar beku, bingkai kembar, lonjakan) baru dicoba pada satu video contoh.
  Minta owner 1 video contoh lagi untuk uji nyata (potongan semu bisa terlewat atau muncul palsu di video lain).
  Halaman sudah selalu mengirim lembar titik dan lembar kontak ke AI pemeriksa, jadi beda pendapat tetap ditandai kuning.
- **Satu kali uji AI sungguhan** (biaya kecil) pada video contoh untuk ukuran "sistem dan AI sepakat di minimal 5 dari 6 titik".
  Sampai sekarang hanya diuji dengan AI palsu yang diatur setuju.
- **Draf ditunjukkan ke owner sebelum render** (PK-6): belum dilakukan; tidak ada render sebelum owner setuju.

## Perbaikan ronde 3 (ringkas)

- Mesin: adegan jalan/diam lebih dari 16 ketukan ditolak dengan pesan jelas; `diam[].sampai` sama dengan `adegan[].akhir`;
  pesan tolak memakai nomor adegan dan nama produk; klip jalan dan penutup bersih (satu aliran video); `outfit.pola`
  hanya boleh `pola.json`; teks sehari-hari; contoh §33.2 sesuai hasil baca nyata.
- Server: batas dan pemakaian AI gambar hanya terlihat owner; "buat gambar" ganda tidak membuat gambar dua kali
  (`diganti_oleh` + kunci per job); mode pola selalu menahan gambar sampai "buat gambar" (cek perkiraan total biaya);
  nomor revisi pilihan tim tidak naik karena status AI; rute pratinjau pola wajib `brand_id`.
- Halaman: foto produk terpilih selalu terlihat; penutup tanpa kartu foto katalog; kalimat pemeriksa gambar sehari-hari;
  alasan tombol nonaktif; keterangan garis waktu saat AI mati; label tombol geser memakai nomor adegan; lencana tidak
  patah di HP; tempo satu angka di belakang koma dan jumlah titik ganti baju dari hasil baca; pesan mesin belum siap
  ramah bagi bukan owner.

## Perbaikan ronde 4, 5 dan 6 (ringkas)

- Job berpola yang diubah lewat `/ubah` selalu menahan gambar dan job lama ditandai diganti; gambar yang tidak berubah
  dipakai ulang tanpa biaya setelah "Buat gambar" (ada tesnya: pemakaian AI gambar hanya bertambah untuk adegan yang berubah).
- Penutup brand yang lebih pendek dari 1 ketukan: frame terakhir diulang sampai pas ketukan, dan tim diberi peringatan
  `penutup_pendek` (kontrak §33.5). Thread ffmpeg dan OpenCV dibatasi 2 (`BATCH_FFMPEG_THREADS`, README mesin).
- Batas biaya bulanan dan biaya AI pemeriksa hanya terlihat owner: pesan galat dan alasan gambar untuk peran lain tanpa
  angka ("hubungi owner"); biaya AI pemeriksa pada rute pola disaring per peran.
- Simpan pola bersamaan dalam satu brand diantre satu per satu (tidak ada salinan media bersama tanpa pemilik).
- Tempo ditulis sama di semua tahap (satu angka di belakang koma, mis. 119,9). Pesan tolak memakai kalimat sehari-hari.
- Tabel pola di HP lebar 360 dan 375 muat tanpa geser; tombol "Tambah adegan" tidak keluar kartu; tab "Potong di ketukan"
  menempel ke kartu seperti tab pertama; judul Katalog Produk tanpa titik menggantung. Uji halaman kini juga memotret
  lebar 360 dan 375 dan memeriksa tombol tidak melewati tepi kartu.
- Skrip uji sementara auditor (`audit/**/_tmp_*`) diabaikan eslint; taruh skrip sementara di folder scratchpad, bukan di worktree.
- **Ronde 6 (mesin):** pembaca video OpenCV dibatasi 2 thread lewat `jalur.buka_video` (`cv2.setNumThreads` saja tidak membatasinya), deteksi
  orang dipanggil dengan 2 thread, `BATCH_FFMPEG_THREADS` paling banyak 2, ukuran gerak penutup menangkap pudar/zoom pelan.
- **Ronde 6 (aplikasi):** ubah dan hapus pola ikut antrean simpan per brand; pesan batas biaya AI memakai kalimat tetap tanpa angka
  ("batas biaya AI tercapai, hubungi owner") dan alasan gambar lama disaring untuk peran selain owner; pesan harga gambar belum diisi
  tidak menyuruh Editor membuka menu khusus owner; pesan tolak yang masih berbau istilah teknis diganti kalimat sehari-hari; tab
  "Potong di ketukan" rapi di HP (baris tombol boleh turun baris, formulir satu kolom di layar sempit); "ketukan ke-N" tidak patah;
  uji halaman memeriksa wadah yang memotong diam-diam dan kolom teks yang terlalu sempit; `npm test` memakai maksimal 2 pekerja.
- **Di luar paket ini (catat untuk owner):** menu samping aplikasi masih memakai kata Inggris "Storage" dan "Trash". Ganti menjadi
  "Penyimpanan" dan "Sampah" di tugas terpisah, lalu tambahkan keduanya ke daftar TERLARANG di `audit/BEATSPOT-V2/ui.mjs`.

## Catatan untuk owner: footage latihan

Dua dari empat footage latihan terlalu pendek untuk adegan 5 ketukan (butuh sekitar 2,6 detik): `IMG_0799` (1,8 dtk) dan
`IMG_0795` (2,48 dtk). Susunan "adegan 1-4 = footage 1-4" karena itu ditolak dengan pesan yang menyebut panjangnya. Untuk uji,
pakai footage yang lebih panjang atau susun ulang. Ide berikutnya (belum dikerjakan): di langkah 2, sarankan otomatis footage
terpanjang untuk adegan dengan bagian jalan terpanjang.

## Masih menunggu (tidak bisa dikerjakan tanpa owner)

Tiga pertanyaan H1c di atas (diam terakhir 1 ketukan, awal hitam dan akhir diam penutup `ending2`), video contoh kedua untuk
uji ambang pembaca, dan satu kali uji AI sungguhan. PRD §8 dan KONTRAK §33.2 baru bisa dicatat hasilnya sesudah itu.
