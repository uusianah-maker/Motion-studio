# Catatan serah terima: Beat Spot ikut video contoh (cabang `fitur/beatspot-pola`)

Diperbarui 15 Des 2026, sesudah perbaikan audit ronde 3. Dibaca bersama `PRD-BEATSPOT-IKUT-VIDEO-CONTOH-2026-12-15.md`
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
