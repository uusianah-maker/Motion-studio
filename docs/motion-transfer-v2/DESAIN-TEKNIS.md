# Desain Teknis — Motion Transfer v2

Tanggal: 15 Des 2026 · Dasar: `PRD-motion-transfer-v2.md` (draf revisi 3) + `preview-motion-transfer-v2.html` (tampilan yang disetujui owner).
Cabang: `fitur/motion-transfer-v2` · Status: **kerangka siap** (build + typecheck lulus, rute terdaftar dan menjawab 501 "belum dibuat").

> Dokumen ini untuk 4 tim yang bekerja paralel. Kontrak (§2, §5) **dibekukan**: perubahan lewat integrator.
> Semua teks yang dilihat pengguna: bahasa Indonesia sehari-hari, tanpa istilah Inggris.

---

## 1. Gambaran besar

```
[1 Video contoh] ── mesin transfer lama (engine.ts, mode 'transfer') → adegan + frame pose + prompt salin
        │                                                └─ musik.ts: ambil audio video contoh (FFmpeg)
[2 Karakter] karakter.ts: 1 foto muka → 8 sudut muka (+kemiripan) → 8 arah badan   (pustaka brand)
[3 Lokasi]   lokasi.ts:   preset / teks / upload                                   (pustaka brand)
[4 Produk]   produk.ts + variasi.ts: produk atasan/bawahan × lokasi → maks 12 variasi, durasi
──────────────────────────────── Proses (semua lewat antrean + konfirmasi biaya) ─────────────────
[5 Gambar adegan] adegan.ts: karakter+produk+lokasi+frame pose → GPT Image / Nano Banana
[6 Gerakkan]      gerak.ts:  gambar + gerak adegan → Omni Flash 1.2 (beliapi omni-1.2)
[7 Cek mutu]      qc.ts:     5 nilai lokal (+ penilai AI opsional) → skor 0–100, keputusan dicatat
[8 Gabung]        gabung.ts: potongan disetujui + musik → MP4 9:16 per variasi, unduh / ZIP
```

Modul server baru ada di `apps/server/src/mt2/` (satu file per bagian), dipasang sekali di `main.ts`
lewat `createMt2(...)` (`mt2/index.ts`). Fitur lama tidak diubah: mesin transfer, "AI gambar",
"Tempel API key", Video AI.

## 2. Kontrak bersama (BEKU)

| File | Isi | Pemilik |
|---|---|---|
| `packages/core/src/storage/mt2.ts` | Semua tipe + konstanta bersama (server & web). Tanpa I/O. | integrator |
| `apps/server/src/mt2/kontrak.ts` | Antarmuka server: `Mt2MesinAi`, `Mt2Antrean`, `Mt2Konfirmasi`, `Mt2Biaya`, `Mt2Deps`, `Mt2MesinError`, `belumDibuat` | integrator |
| `apps/server/src/mt2/simpan.ts` | Jalur simpan, baca/tulis JSON (satu penulis per file), unggah gambar/video mentah, kirim berkas, catatan keputusan | integrator |
| `apps/server/src/mt2/index.ts` | Perakitan modul + rute umum (`/api/mt2/mesin`, `/api/mt2/tugas…`) | integrator |
| `apps/web/src/mt2Api.ts` | Klien web: tanda tangan method FINAL (`api.mt2.*`) | integrator (tim web boleh memperbaiki isi, bukan tanda tangan) |
| `apps/server/test/mt2/bantu.ts` | Alat uji: workspace sementara + `createMt2` dengan **mesin palsu** + `panggil()` | integrator |

Aturan: modul **tidak** saling impor file tim lain, kecuali yang disebut di §9 (fungsi ekspor yang
sudah ada di kerangka: `mulaiAmbilMusik` di musik.ts, `antreQc` di qc.ts — keduanya milik tim yang
memanggilnya). Data tim lain dibaca lewat `simpan.ts` (`bacaKarakter`, `bacaPustakaLokasi`,
`bacaInti`, `bacaProduk`, `bacaMusik`, `bacaVariasi`, `bacaAdegan`, `bacaPotongan`, `bacaQc`, `bacaHasil`).

## 3. Tempat simpan (workspace)

```
<ws>/.motionstudio/mt2/brand/<brand_id>/
    karakter/<karakter_id>/karakter.json          ← karakter.ts   (Mt2Karakter)
    karakter/<karakter_id>/img/asli.img, muka-<sudut>.img, badan-<arah>.img
    lokasi/lokasi.json                            ← lokasi.ts     (Mt2PustakaLokasi)
    lokasi/img/<lokasi_id>.img
    keputusan.jsonl                               ← semua (append; koreksi tingkat brand)
<ws>/PROJECTS/<project_id>/03_PROJECT/mt2/
    proyek.json   ← proyek.ts  (Mt2ProyekInti)
    produk.json   ← produk.ts  (Mt2Produk[])      produk/<produk_id>.img
    musik.json    ← musik.ts   (Mt2Musik)         musik.m4a
    variasi.json  ← variasi.ts (Mt2Variasi[])
    adegan.json   ← adegan.ts  (Mt2GambarAdegan[]) adegan/<v>-<kunci>.img
    potongan.json ← gerak.ts   (Mt2Potongan[], qc/keputusan diabaikan di file ini) klip/<v>-<kunci>.mp4
    qc.json       ← qc.ts      (Record<"v1/a3", Mt2QcEntri>; berlaku untuk `versi` potongan itu saja)
    hasil.json    ← gabung.ts  (Mt2Hasil[])        hasil/<v>.mp4 (+ diimpor ke Media proyek)
    keputusan.jsonl ← semua (append)
<stateDir>/  (di luar workspace, ~/.motion-studio)
    mt2-slot.json    ← slot.ts (kunci tersegel, key_hint 4 huruf terakhir)
    mt2-pakai.jsonl  ← biaya.ts (angka & id saja)
```

- Gambar disimpan tanpa ekstensi (`.img`), jenisnya dikenali dari byte (`mimeGambar`).
- **Satu penulis per file JSON** (`PENULIS` di simpan.ts). Baca–ubah–tulis selalu lewat `ubahJson()` (antre per file).
- Item yang tertinggal `antre`/`membuat` setelah server mulai ulang ditandai `gagal` ("terhenti karena
  server mulai ulang") oleh modul pemiliknya saat dibaca bila `antrean.sedangDibuat(sasaran)` false.
- Proyek MT2 = proyek Motion Studio biasa (`fitur: 'transfer'`), jadi Trash/duplikat/hapus tetap jalan.

## 4. Model data (ringkas; definisi lengkap di `packages/core/src/storage/mt2.ts`)

### 4.1 Karakter (per brand) — `Mt2Karakter`
`foto_asli` + `muka: Record<SudutMuka, Mt2SudutMuka>` (8: depan, serong kiri/kanan, samping kiri/kanan,
dongak, menunduk, senyum; tiap sudut `kemiripan` 0–100) + `badan: Record<ArahBadan, Mt2Gambar>` (8 arah)
+ `atribut` (bentuk, tinggi_cm 140–190, rambut/hijab, catatan) + `status` draf → muka_siap → terkunci,
`persetujuan_talent` wajib true sebelum membuat apa pun, `dipakai`, `revision` (kunci optimis).
Kemiripan dihitung lokal (tanpa AI): mis. perbandingan histogram + struktur area wajah tengah dari
foto asli vs sudut (cukup kasar; sudut samping wajar lebih rendah — tampilkan apa adanya).

### 4.2 Pustaka lokasi (per brand) — `Mt2PustakaLokasi`
`lokasi: Mt2Lokasi[]` (asal preset | teks | upload, jenis dalam | luar, `gambar`, `favorit` = "⭐ Tersimpan brand").
Preset = `MT2_LOKASI_PRESET` (10 lokasi PRD §4.3). Maks `MT2_MAKS_LOKASI_PUSTAKA`.

### 4.3 Proyek — `Mt2ProyekInti`
`transfer_job_id`, `referensi`, `durasi_contoh`, `durasi_target` (null = ikut contoh; 3–180 dtk),
`karakter_id`, `lokasi_ids`, `mesin_gambar` (bawaan `gpt_image`), `revision`.

### 4.4 Produk — `Mt2Produk`
`jenis` atasan | bawahan | terusan | lain, `jenis_sumber` mesin | manual, `yakin` 0–1, `asal` upload | katalog
(Brand Kit `readKatalog`: jenis katalog dipercaya, yakin 1), `warna_utama` "#rrggbb" (untuk QC produk).

### 4.5 Musik — `Mt2Musik`
Bawaan `pilihan: 'contoh'` = audio video contoh. Lainnya upload (ref Media) / pustaka (aset Brand Kit) / tanpa.

### 4.6 Variasi — `Mt2Variasi`
`v1…v12` (id tidak dipakai ulang), karakter × (atasan + bawahan | lain) × lokasi, `aktif` (dicentang),
`asal` mesin | manual. Maks `MT2_MAKS_VARIASI` = 12 yang aktif.

### 4.7 Gambar adegan — `Mt2GambarAdegan`
Satu per (variasi aktif × adegan transfer). `kunci = kunciAdegan(adegan_id)` ("3+4" → "a3-4").
`gambar: Mt2Gambar` (status, sumber, mesin, model, versi), `keputusan` belum | setuju, `prompt`.

### 4.8 Potongan gerak — `Mt2Potongan`
Satu per gambar adegan yang disetujui. `versi` naik tiap video baru; `durasi`; `sumber` mesin | manual.

### 4.9 Skor QC — `Mt2Qc` (5 nilai)
`nilai: { wajah, produk, gerak, bersih, lokasi }` 0–100, `total` (rata-rata berbobot, bobot sama di
v1), `alasan[]` bahasa Indonesia untuk nilai < 80, `cara` lokal | lokal+ai. Warna: `warnaSkor()` hijau ≥80,
kuning 60–79, merah <60. **Tidak pernah menolak otomatis.** Keputusan setuju | ulang | ganti dicatat.

Cara lokal (masuk akal, tanpa AI berbayar; FFmpeg di jalur 'lokal', prioritas rendah):
| Nilai | Cara lokal v1 |
|---|---|
| Wajah sama | ambil 3 frame → potong area wajah (sepertiga atas tengah) → bandingkan histogram warna + rata-rata tepi dengan sudut muka karakter terdekat |
| Produk benar | warna dominan area badan frame vs `warna_utama` produk (jarak warna) |
| Gerak mirip | selisih gerak antar-frame (beda piksel per detik) potongan vs potongan yang sama di video contoh, bentuk kurva dibandingkan |
| Gambar bersih | kedip/lompatan: lonjakan beda antar-frame berurutan; frame gelap/kosong; + `mesin.penilai` bila slot penilai tersambung (cara 'lokal+ai') |
| Lokasi konsisten | histogram warna latar (pinggir frame) vs gambar lokasi |

### 4.10 Hasil video — `Mt2Hasil`
Per variasi aktif: `status`, `durasi`, `skor_rata`, `ref` (Media proyek, bisa dibuka di Editor), `nama_file`.

### 4.11 Status tiap langkah — `Mt2ProyekView.langkah`
`belum | berjalan | perlu_dicek | selesai | gagal`, dihitung di server (`tampilan.ts hitungLangkah`).

## 5. Endpoint HTTP

Semua jawaban JSON; error `{ error: { code, message } }` (pesan bahasa Indonesia). Unggah gambar/video:
body = byte mentah, header `x-file-name` (seperti `/api/media/import`). Peran: GET boleh semua;
POST editor + owner; `/api/ai/mt2-slot*` owner saja (roles.ts). "→ P" = `{ proyek: Mt2ProyekView }`.

### 5.1 Mesin, kunci, tugas
| Metode & jalur | Body | Jawaban | Tim |
|---|---|---|---|
| GET `/api/mt2/mesin` | – | `{ mesin: Mt2MesinStatus }` | index (pakai mesin.ts) |
| GET `/api/ai/mt2-slot` | – | `Mt2SlotDaftar` | kunci |
| POST `/api/ai/mt2-slot/batas` | `{ batas_harian }` | `Mt2SlotDaftar` | kunci |
| POST `/api/ai/mt2-slot/:slot/kunci` | `{ api_key: string\|null }` | `{ slot: Mt2SlotView }` (langsung dites) | kunci |
| POST `/api/ai/mt2-slot/:slot/tes` | `{}` | `{ slot }` | kunci |
| POST `/api/ai/mt2-slot/:slot/atur` | `Mt2SlotAtur` | `{ slot }` | kunci |
| GET `/api/mt2/tugas?project_id=&brand_id=` | – | `{ tugas: Mt2Tugas[] }` | index |
| POST `/api/mt2/tugas/:tugas_id/batal` | `{}` | `{ batal: boolean }` | index |

### 5.2 Karakter & lokasi (per brand)
| Metode & jalur | Body | Jawaban |
|---|---|---|
| GET `/api/mt2/brand/:brand_id/karakter` | – | `{ karakter: Mt2Karakter[] }` |
| POST `/api/mt2/brand/:brand_id/karakter` | `{ nama, persetujuan_talent, atribut? }` | `{ karakter }` |
| GET `…/karakter/:karakter_id` | – | `{ karakter }` |
| POST `…/karakter/:karakter_id/atur` | `{ expected_revision, nama?, atribut?, persetujuan_talent? }` | `{ karakter }` |
| POST `…/karakter/:karakter_id/hapus` | `{ expected_revision }` | `{ ok }` |
| POST `…/karakter/:karakter_id/foto` | gambar mentah | `{ karakter }` (sudut lama tetap, kemiripan dihitung ulang) |
| POST `…/karakter/:karakter_id/perkiraan` | `Mt2KarakterPilihan` | `{ perkiraan: Mt2Perkiraan }` |
| POST `…/karakter/:karakter_id/buat` | `Mt2KarakterPilihan & { token }` | `{ karakter, tugas }` |
| POST `…/karakter/:karakter_id/batal` | `{}` | `{ karakter, dibatalkan }` |
| GET/POST `…/karakter/:karakter_id/gambar/:bagian/:sudut` | – / gambar mentah | byte gambar / `{ karakter }` (ganti manual) — bagian `asli`\|`muka`\|`badan` |
| GET `/api/mt2/brand/:brand_id/lokasi` | – | `{ pustaka, preset }` |
| POST `…/lokasi/perkiraan` · `…/lokasi/buat` | `Mt2LokasiPilihan` (+ `token`) | `{ perkiraan }` · `{ pustaka, tugas }` |
| POST `…/lokasi/batal` | `{}` | `{ pustaka, dibatalkan }` |
| POST `…/lokasi/unggah?nama=&jenis=` | gambar mentah | `{ pustaka }` (gratis) |
| POST `…/lokasi/:lokasi_id/atur` · `/hapus` | `{ expected_revision, nama?, jenis?, favorit? }` | `{ pustaka }` |
| GET/POST `…/lokasi/:lokasi_id/gambar` | – / gambar mentah | byte / `{ pustaka }` |

### 5.3 Proyek, produk, musik, variasi, gambar adegan
| Metode & jalur | Body | Jawaban |
|---|---|---|
| GET `/api/mt2/proyek` | – | `{ proyek: Mt2ProyekRingkas[] }` |
| POST `/api/mt2/proyek` | `{ nama, brand_id }` | → P (membuat proyek `fitur:'transfer'`) |
| GET `/api/mt2/proyek/:project_id` | – | → P (sekalian sinkron: bila job transfer sudah siap → isi `referensi`, `durasi_contoh`, mulai ambil musik) |
| POST `…/atur` | `Mt2AturProyek` | → P (409 bila `expected_revision` lama) |
| GET `…/keputusan` | – | `{ keputusan: Mt2CatatanKeputusan[] }` (200 terakhir) |
| POST `…/produk/unggah` | gambar mentah | → P |
| POST `…/produk/katalog` | `{ produk_id, warna_id }` | → P |
| POST `…/produk/:produk_id/atur` · `/hapus` | `{ jenis?, nama? }` · `{}` | → P |
| GET `…/produk/:produk_id/gambar` | – | byte |
| POST `…/musik` | `{ pilihan, ref? }` | → P |
| POST `…/musik/ambil` | `{}` | `{ proyek, tugas }` |
| GET `…/musik/dengar` | – | byte audio |
| POST `…/variasi/susun` | `{ jumlah?, acak? }` | → P |
| POST `…/variasi` | `{ variasi: Mt2VariasiInput[] }` | → P |
| POST `…/adegan/perkiraan` · `…/adegan/buat` | `Mt2AdeganPilihan` (+ `token`) | `{ perkiraan }` · `{ proyek, tugas }` |
| POST `…/adegan/batal` · `…/adegan/setujui-semua` | `{}` · `{ variasi_ids? }` | → P (+ `dibatalkan`) |
| GET/POST `…/adegan/:variasi_id/:kunci/gambar` | – / gambar mentah | byte / → P (ganti manual) |
| POST `…/adegan/:variasi_id/:kunci/putuskan` | `{ keputusan: 'setuju'\|'belum' }` | → P |

"Buat ulang satu" = perkiraan + buat dengan `item: [{ variasi_id, kunci }]` (selalu lewat konfirmasi biaya).

### 5.4 Gerak, mutu, gabung
| Metode & jalur | Body | Jawaban |
|---|---|---|
| POST `…/gerak/perkiraan` · `…/gerak/buat` | `Mt2GerakPilihan` (+ `token`) | `{ perkiraan }` · `{ proyek, tugas }` |
| POST `…/gerak/batal` | `{}` | → P + `dibatalkan` |
| GET/POST `…/gerak/:variasi_id/:kunci/video` | – / video mentah | byte MP4 (Range) / → P |
| POST `…/qc/nilai` | `{ variasi_ids? }` | `{ proyek, tugas }` (gratis, lokal) |
| POST `…/qc/:variasi_id/:kunci/putuskan` | `{ keputusan: 'setuju'\|'ulang'\|'ganti', catatan? }` | → P |
| POST `…/gabung` | `{ variasi_ids? }` | `{ proyek, tugas }` |
| GET `…/hasil/:variasi_id/unduh` | – | MP4 (`Content-Disposition: attachment`) |
| GET `…/hasil/zip` | – | ZIP semua hasil siap (tanpa kompresi) |

## 6. Slot kunci API (menu AI) tanpa merusak "Tempel API key"

- Slot baru **terpisah**: `<stateDir>/mt2-slot.json`, disegel dengan `createSecretBox` + `loadSecretKey`
  (secrets.ts), AAD per slot (mis. `mt2-slot/gpt_image`). Yang dikirim ke browser hanya `Mt2SlotView`
  (`key_hint` = 4 huruf terakhir). Kunci tidak pernah masuk log, pesan error, atau jawaban.
- Slot kosong **meminjam** kunci yang sudah ada (`asal_kunci: 'pinjam'`), tanpa mengubah file lama:
  - `gpt_image` ← "AI gambar" (`imageAi.keyOf()`) bila penyedianya `openai`/`apimart`;
  - `nano_banana` ← "AI gambar" bila penyedianya `beliapi`;
  - `omni` ← kunci slot `nano_banana` (beliapi sama), lalu "AI gambar" beliapi;
  - `penilai` ← koneksi teks dari "Tempel API key" (`aiStore`), lewat router/adapters yang ada.
- "Tempel → otomatis dites": `POST …/:slot/kunci` menyimpan lalu langsung tes ringan **tanpa membuat
  gambar/video** (daftar model: OpenAI `GET /v1/models`, apimart `GET /v1/models`, beliapi cek akun/model
  — sama seperti tes "AI gambar" sekarang). Uji pakai fetch palsu saja.
- Layar: AiView.tsx mendapat kartu baru "Motion Transfer — Kunci API" (4 baris slot, gaya preview:
  tempel kunci, status tersambung, harga per gambar/potongan, catatan "berlaku s/d …", batas harian).
  Kartu "Tempel API key" dan "AI gambar" yang lama tidak diubah. Wizard punya tombol "⚙ Kunci API"
  yang membuka layar yang sama (komponen dipakai ulang, bukan disalin).

## 7. Alur konfirmasi biaya (server menolak tanpa itu)

1. Web memanggil `…/perkiraan` dengan pilihan (mis. `{ variasi_ids: ['v1','v2'] }`).
2. Modul menghitung **lingkup** = daftar persis item yang akan dibuat (mis. `["v1/a1", …]`, urut),
   lalu `konfirmasi.terbit({ jenis, lingkup, jumlah, rincian, mesin })` → `Mt2Perkiraan` dengan
   `token` sekali pakai, berlaku 15 menit, biaya = harga slot × jumlah (null bila harga belum diisi),
   biaya hari ini & batas, `dalam_batas`.
3. Layar menampilkan ringkasan "6 variasi × 5 adegan = 30 gambar · ± Rp 21.000" + tombol **✓ Setuju**.
4. `…/buat` dengan pilihan **sama** + `token`. Modul menghitung lingkup lagi lalu `konfirmasi.pakai(token,
   jenis, lingkup)`: tolak 428 `NOT_APPROVED` bila token tidak ada / sudah dipakai / kedaluwarsa / pilihan
   berubah; 402 `BUDGET_EXCEEDED` bila melewati batas harian.
5. Tiap item lalu masuk antrean; sebelum tiap panggilan AI: `biaya.cekSatu(harga)`; sesudahnya
   `biaya.catat({...ok, biaya})` (gagal = biaya 0).

Jenis biaya: `muka`, `badan`, `lokasi`, `adegan`, `gerak`. Unggah manual, QC lokal, musik, gabung = gratis (tanpa konfirmasi).

## 8. Antrean tugas AI

`mt2/antrean.ts` (sudah jalan + diuji): satu antrean untuk seluruh server, jalur `ai` maks **2**
sekaligus (aturan PC server), jalur `lokal` (FFmpeg/QC) maks 1. Tiap tugas punya `AbortSignal`:
tombol **Batalkan** (`/api/mt2/tugas/:id/batal`, atau `…/batal` per langkah memakai
`antrean.batalSemua({ project_id, jenis })`) dan server berhenti. `sasaran` unik per hasil
("v2/a3", "karakter/<id>/muka/dongak", "lokasi/<id>") → `sedangDibuat()` mencegah bayar dua kali.
Tugas disimpan di memori (300 terakhir); status tetap di JSON tiap modul. FFmpeg memakai
`runFfmpeg` core (prioritas di bawah normal otomatis).

## 9. Pembagian tim & file (TIDAK tumpang tindih)

| Tim | File milik (boleh dibuat/diubah) |
|---|---|
| **kunci-karakter-lokasi** | `apps/server/src/mt2/slot.ts`, `mesin.ts`, `karakter.ts`, `lokasi.ts`, `konfirmasi.ts`, `biaya.ts`; `apps/server/src/mt2/lokal/wajah.ts` (baru, kemiripan); tes `apps/server/test/mt2-slot.test.ts`, `mt2-mesin.test.ts`, `mt2-karakter.test.ts`, `mt2-lokasi.test.ts` |
| **produk-variasi-adegan** | `apps/server/src/mt2/proyek.ts`, `produk.ts`, `musik.ts`, `variasi.ts`, `adegan.ts`, `tampilan.ts`; `apps/server/src/mt2/lokal/produk.ts` (baru, tebak jenis + warna); tes `apps/server/test/mt2-proyek.test.ts`, `mt2-produk.test.ts`, `mt2-variasi.test.ts`, `mt2-adegan.test.ts` |
| **gerak-qc-gabung** | `apps/server/src/mt2/gerak.ts`, `qc.ts`, `gabung.ts`, `antrean.ts`; `apps/server/src/mt2/lokal/qc*.ts`, `apps/server/src/mt2/lokal/zip.ts` (baru); tes `apps/server/test/mt2-gerak.test.ts`, `mt2-qc.test.ts`, `mt2-gabung.test.ts`, `mt2-antrean.test.ts` |
| **tampilan-web** | `apps/web/src/views/MotionTransferView.tsx`, folder baru `apps/web/src/views/mt2/**`, `apps/web/src/views/AiView.tsx`, `apps/web/src/styles.css`, `apps/web/src/demo/mockApi.ts`, `apps/web/src/demo/mockMt2.ts`; tes `apps/web/test/mt2*.test.ts(x)` |

Beku (hanya integrator): `packages/core/src/storage/mt2.ts`, `apps/server/src/mt2/kontrak.ts`,
`simpan.ts`, `index.ts`, `apps/web/src/mt2Api.ts`, `apps/web/src/api.ts`, `apps/server/src/main.ts`,
`errors.ts`, `roles.ts`, `apps/server/test/mt2/bantu.ts`, `apps/server/test/mt2-kerangka.test.ts`.
Butuh tipe/rute baru? Tulis di catatan hasil tim → integrator yang menambah.

Panggilan antar-file yang diizinkan (semuanya di dalam tim yang sama):
`proyek.ts → musik.ts mulaiAmbilMusik()`, `gerak.ts → qc.ts antreQc()`. Lintas tim hanya lewat
`Mt2Deps` (mesin, antrean, konfirmasi, biaya) dan pembaca `simpan.ts`.

## 10. Uji

- Vitest di `apps/server/test`, pakai `siapkanMt2()` dari `test/mt2/bantu.ts` (mesin palsu; `fetchImpl`
  palsu untuk slot/mesin). **Dilarang** memanggil API AI sungguhan. Cek juga: kunci tidak muncul di
  jawaban/log/error (cari string kunci palsu di semua keluaran).
- FFmpeg di tes: video uji kecil dibuat sendiri (`-f lavfi testsrc`/`sine`, 1–2 detik), prioritas rendah,
  maks 2 pekerja (`vitest --maxWorkers=2`).
- Web: build + typecheck; layar diuji dengan `demo/mockMt2.ts` (data contoh).
- Sebelum serah: `npm run build && npm run typecheck && npm run lint` + tes tim sendiri.
