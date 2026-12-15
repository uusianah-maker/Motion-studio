# CHANGELOG
## 2026-12-15 — Motion Transfer v2 (cabang fitur/motion-transfer-v2)
- Alur 8 langkah (Bahan 1-4: video contoh, karakter, lokasi, produk; Proses 5-8: gambar adegan, gerak, penilaian, gabung & unduh) plus layar Kunci API (4 slot: GPT Image, Nano Banana, Omni, penilai).
- Server: rute di `/api/mt2/*` dan `/api/ai/mt2-slot/*`; semua langkah berbiaya wajib perkiraan lalu persetujuan (token sekali pakai, 428 bila tanpa), batas harian, maks 12 variasi, maks 2 tugas AI bersamaan.
- Setiap hasil mesin bisa ditimpa manual dan koreksi dicatat. Penilaian lokal (wajah, produk, gerak, bersih, lokasi), tidak menolak otomatis.
- Tampilan web memakai endpoint sungguhan; data tiruan hanya di demo. Tombol "Buka di Editor" tersambung ke App.
- Tes lama `mt2-kerangka` diperbarui (rute gabung sudah dibangun). Belum diuji dengan penyedia AI sungguhan.

## 2026-11-03 — T02 perbaikan prototype
- F-01..F-11 + I03 diperbaiki di `prototype/prototype_v0.5_FIXED.html`; suite regresi 56/56 PASS.
- T01 ditandai DONE (sign-off via /gasngoding, PC-0).

## 2026-11-03 — T01 audit dijalankan
- Workspace kerja dibuat di `D:\VIBECODING\Video motion` (docs, prototype, audit).
- T01: audit browser otomatis & bisa diulang (Playwright + Chrome), 49 cek: 34 PASS, 14 FAIL, 1 NOT TESTED.
- Temuan F-01 (crash prompt rasio berspasi) s/d F-11; detail di `audit/T01/T01_AUDIT_REPORT.md`.
- Status T01: TESTING, belum sign-off. Tidak ada perubahan pada prototype. Commit: belum tersedia.

## v1.0 — 2026-10-27
- Menggabungkan sumber PRD v0.6 dan addendum storage v0.8 dalam satu dokumen master.
- Menetapkan prioritas keputusan dan menyelesaikan konflik yang teridentifikasi.
- Menambahkan implementation plan berurutan, progress checklist, dan paket referensi.
- Tidak ada coding, commit, atau klaim fitur storage sudah berjalan.
