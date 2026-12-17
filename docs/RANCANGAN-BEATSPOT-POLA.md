# Rancangan: Beat Spot, ganti baju ikut video contoh (PK-0)

15 Des 2026 · Penyusun: Opus (PK-0) · Dasar: `docs/PRD-BEATSPOT-IKUT-VIDEO-CONTOH-2026-12-15.md`, `docs/PAKET-KERJA-BEATSPOT-IKUT-VIDEO-CONTOH-2026-12-15.md`, contoh tampilan yang disetujui `docs/preview/beatspot-v2.html`.
Kontrak mesin: **KONTRAK-ENGINE §33 (v0.5.6)** di repo mesin (`C:/VIBE-hotfix/rm-beatspot-pola/docs/KONTRAK-ENGINE.md`). Dokumen ini menjelaskan sisi app (Motion Studio) dan pembagian tes per paket. Kalau dokumen ini dan kontrak berbeda, **kontrak menang** untuk bentuk data mesin.

Istilah tetap: nama fitur **Beat Spot** (tidak pernah "Beat Spot Spot"). Teks yang dilihat tim memakai bahasa Indonesia sehari-hari ("ketukan", "adegan", "jalan", "diam", "titik ganti", "Pola tersimpan", "Katalog Produk", "video penutup").

---

## 1. Gambaran alur

```
Langkah 1  Video contoh  ──► POST /api/projects/:p/pola ──► engine pola (mesin, tanpa AI)
                                                         └─► out/pola.json + gambar kecil
                              server: AI pemeriksa (kunci Copilot, gambar lembar kontak)
                              server: banding sistem vs AI (≤ 1 ketukan = sepakat)
           tim memilih yang kuning, geser ±1 ketukan, hapus/tambah adegan ──► POST …/pola/:job/pilih
           (atau pilih "Pola tersimpan"; "Pola 4-4-4 (lama)" = jalur §29 lama)
Langkah 2  Footage per adegan + centang "model/kreator sendiri"
           ──► POST /api/projects/:p/outfit (mode pola, mulai_gambar: false) ──► engine outfit siapkan
Langkah 3  Produk per adegan (usulan mesin, klik foto, gembok) + penutup + logo
           ──► POST …/outfit/:job/buat-gambar  (look berubah → job siapkan baru; lalu gambar AI dibuat)
Langkah 4  Cek hasil: sebelum/sesudah per adegan, "Ulang gambar ini", "Ganti look", pratinjau kasar + sound
           (semua gambar siap → engine outfit rakit otomatis, seperti §29)
Langkah 5  Setujui → draf ke Edit (1 langkah undo). Render dilakukan di Edit. TIDAK ADA render sebelum ini.
```

Tab kedua **"Potong di ketukan (tanpa AI)"** berisi formulir Beat Spot tahap 1 yang sekarang (§16), tanpa sakelar ganti baju.

---

## 2. Bentuk data

### 2.1 Hasil baca mesin: `beatspot-pola-baca/1`
Persis kontrak §33.2 (`out/pola.json` job `pola`). App memvalidasinya dengan `validatePolaBaca` (core) sebelum dipakai: angka hingga, maksimal 15 adegan, id `g\d+|f\d+|s\d+`, nama gambar cocok pola di §4.3. Path lokal tidak pernah dikirim ke browser (`scrubPaths`).

### 2.2 Tanda di ketukan (model internal pembanding)
Supaya sistem, AI, pilihan tim, geser, dan hapus/tambah memakai satu cara hitung, pola diolah sebagai **daftar tanda di garis ketukan**:

```ts
type Tanda = { id: string; k: number; jenis: 'ganti' | 'batas' };
// ganti = titik ganti baju (mulai diam); batas = ganti footage (akhir adegan)
```

Aturan turunkan adegan dari tanda (`tandaKeAdegan`):
- Urutkan tanda menurut `k`. Adegan dimulai di `ketukan_mulai` atau di `batas` sebelumnya.
- Dari awal adegan sampai `ganti` = jalan. Dari `ganti` sampai `batas` berikutnya (atau `ketukan_akhir`) = diam.
- Dua `batas` berurutan tanpa `ganti` di antaranya = adegan `diam_ketukan: 0` (ganti footage tanpa ganti baju).
- Dua `ganti` berurutan tanpa `batas` = **tidak sah**. Pesan: "Dua titik ganti baju tanpa ganti footage di antaranya, pilih salah satu". Tombol lanjut mati.
- Jalan atau diam (yang bukan 0) < 1 ketukan = tidak sah. Pesan: "Adegan N terlalu pendek".

Hasil baca mesin → tanda: tiap adegan memberi `ganti` (id `g<n>`, kecuali `diam_ketukan` 0) dan `batas` (id `f<n>`, kecuali adegan terakhir yang berakhir di `ketukan_akhir`). Potongan semu `s<n>` **bukan** tanda sampai dipilih "pecah".

### 2.3 Jawaban AI pemeriksa: `pola-ai/1`
AI diminta menjawab JSON saja:
```json
{ "ganti_baju":    [{ "detik": 1.5,   "alasan": "baju berubah, gambar berhenti" }],
  "ganti_footage": [{ "detik": 3.7,   "alasan": "orang dan tempat berbeda" }],
  "potongan_semu": [{ "detik": 11.67, "alasan": "orang sama, kamera bergeser" }],
  "diam":          [{ "dari": 1.5, "sampai": 3.7 }],
  "catatan": "…" }
```
Validasi (`validateAiPola`):
- `detik` dalam 0…durasi; maks 40 entri per daftar;
- `alasan` ≤ 120 huruf dan `catatan` ≤ 300 huruf, keduanya di-`scrubPaths` dan dibuang karakter kontrolnya;
- entri rusak dibuang, tidak menggagalkan semuanya;
- jawaban bukan JSON → status AI `gagal` (biaya tetap dicatat).

### 2.4 Hasil banding: `PolaGabungan`
```ts
interface ButirBanding {
  id: string;                   // id sistem (g1/f1/s1) atau "ai-<jenis>-<n>" untuk temuan AI saja
  jenis: 'ganti_baju' | 'ganti_footage' | 'potongan_semu';
  status: 'sepakat' | 'beda_waktu' | 'hanya_sistem' | 'hanya_ai' | 'tanpa_ai';
  warna: 'hijau' | 'kuning' | 'abu';  // abu = AI tidak memeriksa
  sistem: { detik: number; k: number } | null;
  ai: { detik: number; k: number; alasan: string } | null;
  bawaan: 'sistem' | 'ai';      // pilihan awal (radio yang tercentang)
  pilihan: 'sistem' | 'ai';     // pilihan tim (= bawaan sampai diubah)
  adegan: number;               // adegan tempat butir ini jatuh (untuk teks kartu kuning)
  gambar: { sebelum: string; sesudah: string } | null;
}
```
Cara banding (`bandingkanPola(baca, ai, { toleransi: 1 })`, fungsi murni di core):
1. Detik AI diubah ke ketukan terdekat memakai **ketukan sistem** (`tempo.ketukan`, diperpanjang dengan tempo rata-rata).
2. Per jenis (`ganti_baju` ↔ tanda `ganti`, `ganti_footage` ↔ tanda `batas`), pasangkan secara serakah berdasar jarak terkecil. Satu titik AI hanya dipakai sekali.
   - **|Δk| ≤ 1 → `sepakat` (hijau)**, dipakai ketukan sistem.
   - 1 < |Δk| ≤ 3 → `beda_waktu` (kuning), bawaan `sistem`. Sistem diukur per frame, AI dari gambar ±4 per detik.
   - Titik sistem tanpa pasangan → `hanya_sistem` (kuning), bawaan `sistem`.
   - Titik AI tanpa pasangan → `hanya_ai` (kuning), bawaan `sistem` (= tidak dipakai). Tim yang memutuskan memakainya.
3. Potongan semu sistem `s<n>`. Pendapat sistem = "pecah" (ada potongan).
   - AI menyebut `ganti_footage` di ±1 ketukan → `sepakat` (hijau), pilihan `sistem` = adegan **dipecah**: tanda `batas` baru, potongan pertama `diam_ketukan` 0.
   - AI menyebut `potongan_semu` di situ, atau AI diam → `hanya_sistem` (kuning), **bawaan `ai`** = 1 adegan (seperti contoh tampilan: "Ikut AI: 1 adegan").
4. AI mati / gagal / belum selesai → semua butir `tanpa_ai` (abu), pilihan = sistem, potongan semu = gabung. Pesan "AI tidak memeriksa: <alasan>". Alur tetap jalan (PRD A2).
5. Ringkasan: `{ sepakat: n, perlu_dipilih: m, total_titik_ganti: t }` → teks "Sepakat di 5 dari 6 titik · 1 perlu Abang pilih".

### 2.5 Pilihan tim: `pola-app/1` (file `<job pola>/pola_app.json`)
```json
{ "schema": "pola-app/1", "revisi": 3,
  "ai": { "status": "selesai", "alasan": null, "provider": "anthropic", "model": "…",
          "biaya_usd": 0.012, "percobaan": 1, "mulai_at": 0, "selesai_at": 0 },
  "ai_jawaban": { "…": "hasil validateAiPola, tanpa kunci" },
  "pilihan": { "s1": "ai", "g4": "sistem" },
  "geser":   { "g2": 1 },
  "hapus":   ["a3"],
  "tambah":  0 }
```
- `ai.status`: `menunggu` | `memeriksa` | `selesai` | `gagal` | `mati` (tim mematikan, atau belum ada koneksi AI).
- `geser`: id tanda → ketukan (−1, 0, +1 dari posisi hasil banding; PRD P1 "±1 ketukan"). Pergeseran yang membuat pola tidak sah ditolak 422.
- `hapus`: id adegan pola akhir yang dibuang. Tandanya dihapus: `ganti` adegan itu dan `batas` di akhirnya. Diam adegan sebelumnya menyambung ke situ, jadi jumlah ketukan tetap.
- `tambah`: jumlah adegan salinan adegan terakhir yang ditambahkan di akhir (0–5). Peringatan kalau melebihi panjang sound.
- **Tidak pernah ada kunci API, path lokal, atau isi permintaan AI di file ini.**

### 2.6 Pola akhir: `beatspot-pola/1`
Persis kontrak §33.3. Dihitung `polaAkhir(baca, gabungan, pilihan)` → `{schema, asal, bpm, ketukan_mulai, adegan: [{id: "a1", jalan_ketukan, diam_ketukan}]}`. Id adegan dinomori ulang berurutan sesudah hapus/tambah.

Contoh dari video contoh PRD §4 (sistem & AI sepakat, potongan semu digabung):
```json
{ "schema": "beatspot-pola/1", "asal": "video_contoh", "bpm": 119.93, "ketukan_mulai": 0,
  "adegan": [ { "id": "a1", "jalan_ketukan": 2, "diam_ketukan": 4 },
              { "id": "a2", "jalan_ketukan": 4, "diam_ketukan": 3 },
              { "id": "a3", "jalan_ketukan": 5, "diam_ketukan": 3 },
              { "id": "a4", "jalan_ketukan": 5, "diam_ketukan": 3 },
              { "id": "a5", "jalan_ketukan": 5, "diam_ketukan": 4 },
              { "id": "a6", "jalan_ketukan": 4, "diam_ketukan": 3 } ] }
```

---

## 3. Pola tersimpan per brand (PRD P3, PK-3)

- File: `<workspace>/.motionstudio/beatspot-pola/<brand_id>.json` (di samping `katalog/`). Modul core baru `packages/core/src/storage/polaSimpan.ts`.
- Bentuk:
  ```json
  { "schema": "beatspot-pola-simpan/1", "brand_id": "b-4ceebfba66a0", "revision": 4, "updated_at": 0,
    "pola": [ { "id": "p-kemeja-kulot", "nama": "Kemeja + Kulot (24 Nov)", "catatan": "",
                "pola": { "schema": "beatspot-pola/1", "…": "…" },
                "sound": { "media_id": "…", "version_id": "…" }, "nama_sound": "kata siapa cowok item.mp4",
                "durasi_sound": 23.43, "sampul": { "media_id": "…", "version_id": "…" } | null,
                "dari_job": { "project_id": "…", "job_id": "…" } | null,
                "dibuat_at": 0, "dibuat_oleh": "user" } ] }
  ```
- Batas:
  - **30 pola per brand**; `nama` 1–60 huruf, unik per brand (tanpa beda huruf besar/kecil); `catatan` ≤ 200;
  - `id` `^p-[a-z0-9-]{1,40}$` (dari nama, lewat `katalogId`);
  - `pola` divalidasi ulang dengan aturan §33.3.
- `sound` = media video contoh (media bersama `scope: shared`; disalin ke media bersama saat disimpan, kalau masih media proyek). Sound dan sampul dilindungi Auto Trash: indeks dependensi holder `brand`, slot `pola`, sama seperti katalog (`katalogReferences` → `polaReferences`; daftarkan di `deps.ts`).
- Kunci optimis `expected_revision` (409 `CONFLICT` kalau berubah). Penulisan lewat `withWorkspaceLock(ws, 'pola.save', …)` + `writeJsonAtomic`.
- **"Pola 4-4-4 (lama)"** tidak disimpan di file. Server selalu menaruhnya paling atas: `{id: "lama-444", nama: "Pola 4-4-4 (lama)", bawaan: true}`.
  - Dipilih → Ganti Outfit jalur §29 lama: tanpa `outfit.pola`, maks 5 footage, end card katalog. Sound harus diunggah tim.
  - Langkah 1 menampilkan pesan "Pola lama: jalan 4 ketukan, diam 4 ketukan, ditutup kartu foto katalog".
- Hak: baca = semua peran yang bisa membuka Beat Spot; simpan/ubah nama/hapus = Owner/Editor (`actor === 'user'` + peran bukan reviewer, sama dengan katalog). Tiap perubahan dicatat `audit` (`pola.save` / `pola.hapus`).
- Bertahan setelah server dinyalakan ulang, karena berupa file (uji PK-3).

---

## 4. Server

### 4.1 Modul dan tempatnya
| Berkas | Isi |
|---|---|
| `packages/core/src/storage/pola.ts` (baru) | tipe §2, `validatePolaJob` (job `pola`), `validatePolaBaca`, `validateAiPola`, `bandingkanPola`, `tandaKeAdegan`, `polaAkhir`, `terapkanPilihan`, `readPolaView`, `readPolaApp`/`updatePolaApp` (rantai per job seperti `updateOutfitState`), `polaGambarFile` (whitelist nama). Diekspor lewat `core.ts`. |
| `packages/core/src/storage/polaSimpan.ts` (baru) | §3. |
| `packages/core/src/storage/engine.ts` | `EngineMode` + `'pola'`; `validateEngineJob` → `validatePolaJob`; job.json menulis `pola: {lembar_hz}`; hasil yang ditunggu `pola.json` (baris `need`); mode `outfit` menerima field §33.4 (lihat 4.4). |
| `apps/server/src/pola.ts` (baru) | rute §4.3, antrean AI pemeriksa. Disambung di `main.ts` dengan `engine`, `aiRouter`, `aiStore`. |
| `apps/server/src/ai/adapters.ts` | `JsonRequest.images?: { mime: 'image/jpeg' \| 'image/png'; data: Buffer }[]` (lihat 4.2). |
| `apps/server/src/ai/polaAi.ts` (baru) | prompt + panggilan `router.call('planner', …)` + validasi jawaban. |
| `apps/server/src/outfit.ts` | field baru mode pola, `mulai_gambar`, rute `buat-gambar`, `klip`, tampilan per adegan (4.4). |
| `apps/server/src/engine.ts` | label draf: mode `outfit` dengan pola tetap "Beat Spot" (bukan "Beat Spot Ganti Outfit" ganda; **jangan pernah** menghasilkan "Beat Spot Spot"). |

### 4.2 AI pemeriksa (PRD A1–A3, PK-2)
- **Penyedia**: koneksi AI teks yang sudah ditempel di menu AI (Copilot), kemampuan `planner`, lewat `createRouter`. Jadi failover, jeda, batas biaya (`SpendGate`), audit `ai.call` (biaya, token), dan "kunci tidak pernah keluar" ikut aturan yang sudah ada. **Tidak** memakai kunci AI gambar (beliapi).
- **Gambar ke model**: `completeJson` diperluas, teks tetap jalur lama bila `images` kosong.
  - Anthropic: `content: [{type: "image", source: {type: "base64", media_type, data}}…, {type: "text", text: user}]`;
  - OpenAI / kompatibel: `content: [{type: "image_url", image_url: {url: "data:image/jpeg;base64,…"}}…, {type: "text", text: user}]`;
  - Gemini: `parts: [{inline_data: {mime_type, data}}…, {text: user}]`.

  Model tanpa kemampuan gambar menjawab 400 → `bad_request` → router mencoba koneksi berikutnya. Kalau semua gagal → status AI `gagal`.
- **Yang dikirim**:
  - semua `lembar_NN.jpg` (±4 lembar untuk 23 dtk);
  - 1 lembar tambahan berisi pasangan sebelum/sesudah tiap titik sistem (`titik_*`), dirangkai server dengan `sharp`/kanvas yang sudah ada atau disiapkan mesin. **PK-1 menyiapkan `out/pola/lembar_titik.jpg` supaya server tidak perlu pustaka gambar baru**;
  - teks: hasil sistem ringkas (tempo, daftar titik dengan detik, durasi), tanpa path.

  Gambar maks 8 dan maks 6 MB total; lebih → lembar dibuang dari belakang dan dicatat.
- **Perkiraan biaya**: `estimate = (1600 × jumlah gambar + token teks) × harga input + max_output (1200) × harga output`. `SpendGate.reserve` menolak sebelum memanggil kalau melebihi batas → status `gagal` dengan alasan "batas biaya AI". Biaya nyata dicatat `settle` (audit `ai.call`, `capability: planner`, `project_id`).
- **Kapan jalan**: otomatis sekali sesudah job `pola` selesai, kecuali `ai: false` di permintaan atau `router.available('planner')` tidak null (→ `mati` + alasan). Satu panggilan per server dalam satu waktu (antrean di memori; sesudah server restart, status `memeriksa` yang menggantung dianggap `gagal: "terputus, periksa ulang"`). **"Periksa ulang dengan AI" maks 2 kali per job** (biaya).
- **Keamanan kunci (QC Opus PK-2)**:
  - kunci hanya ada di header permintaan (dibuat `headersFor`);
  - pesan galat AI disimpan sesudah `scrubPaths` dan dipotong 300 huruf;
  - tes memastikan kunci palsu tidak muncul di `pola_app.json`, `engine.log`, `audit`, maupun respons API.
- **Uji tanpa biaya**: semua tes memakai `fetchImpl` palsu (server AI palsu lokal). **Dilarang memanggil API berbayar sungguhan**; uji nyata menunggu izin owner.

Isi prompt sistem (ringkas, bahasa Inggris untuk model, tidak tampil ke tim):
> You check a fashion reel. Each scene: a person walks, then the picture freezes and the outfit has changed. Contact sheets show 4 frames per second with timestamps. Return JSON only: times (seconds) where the OUTFIT changes (freeze starts), where the FOOTAGE changes (new shot/person/place), cuts that are only a camera move of the same person (`potongan_semu`), and frozen ranges. The system's measurement is given; correct it where the pictures disagree. Keep each reason under 15 words.

### 4.3 Endpoint baru
Semua di bawah aturan peran yang ada. Menjalankan mesin dan mengubah butuh `actor === 'user'` dan bukan reviewer. Galat memakai `ApiError`, dan teks galat dalam bahasa Indonesia.

| Metode & jalur | Badan / jawaban | Catatan |
|---|---|---|
| `POST /api/projects/:p/pola` | `{sources: [{kunci: "$sumber:contoh", ref}], ai?: boolean}` → `{job}` | `validatePolaJob`: tepat 1 video (mp4/mov/webm), 3–60 dtk (cek durasi dari registry kalau ada). Antre lewat `engine.enqueue` (prioritas rendah yang sudah ada). |
| `GET /api/projects/:p/pola/:job` | → `{pola: PolaView}` | `PolaView = {job: EngineStatus, baca: PolaBacaPublik \| null, ai: {status, alasan, model, biaya_usd, percobaan, sisa_ulang}, gabungan: ButirBanding[], ringkasan, adegan: AdeganTampil[], pola_akhir: beatspot-pola/1 \| null, sah: boolean, masalah: string[], revisi}`. `AdeganTampil = {id, no, jalan_ketukan, diam_ketukan, ketukan_ganti, detik_ganti, status, gambar}`. |
| `GET /api/projects/:p/pola/:job/gambar/:nama` | JPEG | `nama` harus cocok `^(titik_[gfs]\d{1,2}_(sebelum\|sesudah)\|lembar_\d{2}\|lembar_titik\|sampul)\.jpg$`; realpath harus di dalam `out/pola/`. |
| `POST /api/projects/:p/pola/:job/pilih` | `{pilihan?, geser?, hapus?, tambah?, expected_revisi}` → `{pola: PolaView}` | 409 kalau revisi beda; 422 `EDIT_INVALID` kalau hasilnya tidak sah. Kunci asing → 400. |
| `POST /api/projects/:p/pola/:job/periksa-ai` | `{}` → `{pola}` | maks 2 ulang; 409 kalau sedang memeriksa; 503 `AI_UNAVAILABLE` kalau tidak ada koneksi. |
| `GET /api/beatspot-pola/:brand_id` | → `{daftar: [lama-444, …], revision}` | daftar publik: tanpa path; `sound` sebagai MediaRef + nama. |
| `POST /api/beatspot-pola/:brand_id` | `{dari_job: {project_id, job_id}, nama, catatan?, expected_revision}` → `{daftar, revision}` | pola diambil dari `pola_akhir` job itu di server (tidak dari angka browser); job harus `sah`. |
| `POST /api/beatspot-pola/:brand_id/:id` | `{nama?, catatan?, expected_revision}` | ganti nama. |
| `DELETE /api/beatspot-pola/:brand_id/:id?expected_revision=N` | → `{daftar, revision}` | `lama-444` tidak bisa dihapus (400). |
| `POST /api/projects/:p/outfit` (diperluas) | lihat 4.4 | |
| `POST /api/projects/:p/outfit/:job/buat-gambar` | `{look?, kunci?, logo_pola?, penutup?, teks_atas?}` → `{job}` | Sama dengan isi job → `mulai_gambar = true` di job ini. Beda → job siapkan baru (seperti `ubah`; gambar dengan sidik sama dipakai lagi) dengan `mulai_gambar = true`. Cek kunci AI gambar + anggaran sebelum mulai. |
| `GET /api/projects/:p/outfit/:job/klip/:footage` | MP4 klip jalan (untuk pratinjau kasar) | hanya `out/outfit/<id>_jalan.mp4` job itu. Belum dipakai halaman (hanya demo). Bila nanti dipakai sebagai `<video src>`, permintaan tidak membawa header Bearer (gagal di mode token lokal): pakai alamat bertanda tangan (`createStreamSigner`) seperti stream media lain dulu. |

### 4.4 Ganti Outfit membaca pola (PK-4, sisi app)
- Badan `POST /api/projects/:p/outfit`:
  ```json
  { "sources": [ { "kunci": "$sumber:f1", "ref": {…} }, …, { "kunci": "$sumber:sound", "ref": {…} } ],
    "outfit": { "sound": "$sumber:sound", "model_sendiri": true,
                "pola_dari": { "job_id": "AYS-20261215-001" } | { "tersimpan": "p-kemeja-kulot" },
                "adegan": [ { "id": "a1", "footage": "f1" }, …, { "id": "a5", "footage": "f1" } ],
                "look": { "a1": { "atasan": "kemeja/putih", "bawahan": "loose-pants/ash-green" } },
                "kunci": ["a1"], "logo_pola": "kiri_tengah_kanan", "penutup": "brand",
                "teks_atas": "…", "mulai_gambar": false } }
  ```
- Server mengubah `pola_dari` menjadi `pola.json` di folder job, dari `pola_akhir` job pola (harus `sah`) atau dari Pola tersimpan. **Angka pola tidak pernah diterima langsung dari browser.** Di job.json tertulis `outfit.pola: "pola.json"`.
  - Sound: dari `pola_dari.job_id` → video contoh job itu (ref di `refs.json` job pola), ditambahkan sendiri oleh server sebagai `$sumber:sound` kalau browser tidak mengirim.
  - Dari tersimpan → `sound` pola tersimpan.
- `validateOutfitSettings` mode pola:
  - `adegan` wajib, sama jumlah dan id dengan pola, `footage` harus id sumber selain sound;
  - `look`/`target`/`kunci` per id adegan;
  - `kunci` ⊆ id adegan; adegan terkunci wajib punya look atasan **dan** bawahan tertulis;
  - `logo_pola` ∈ 4 nilai; `penutup` ∈ `brand|katalog|tanpa`;
  - sumber footage 1–15 (konstanta baru `OUTFIT_MAKS_FOOTAGE_POLA = 15`); file yang sama dua kali tetap ditolak (pakai ulang lewat `adegan`).
- Mode lama (tanpa `pola_dari`): tidak berubah sama sekali (tes §29 tetap lulus).
- `OutfitAppState` tambah `mulai_gambar?: boolean`.
  - Tidak ada = `true` (run lama berjalan seperti dulu).
  - `ensureOnce` tidak membuat gambar selama `false`.
  - Item `perlu_gambar: false` dianggap `siap` tanpa gambar, jadi rakit tetap jalan.
- `OutfitView` tambah:
  - `pola: {asal, adegan, bpm} | null`, `penutup: {jenis, ketukan, detik, peringatan} | null`, `logo: {pola, posisi[]}`;
  - per item: `adegan`, `sumber_footage`, `diam_ketukan`, `perlu_gambar`, `terkunci`, `logo_posisi`;
  - `perkiraan_biaya = jumlah item perlu_gambar × harga_per_gambar`.

  Nama tampil item = "Adegan N · <nama file>".
- Rakit tetap otomatis sesudah semua gambar siap. Draf lewat `rencana` biasa (setujui = 1 undo, render ditahan).

---

## 5. Halaman (PK-5)

Mengikuti `docs/preview/beatspot-v2.html` yang disetujui owner: warna, susunan, kata-kata, dan tampilan HP (`@media (max-width:760px)`: kolom "Cek" disembunyikan, tombol penuh lebar).

### 5.1 Struktur berkas web
| Berkas | Isi |
|---|---|
| `apps/web/src/views/BeatSpotView.tsx` | jadi wadah tab: **"👗 Ganti baju ikut video contoh"** (bawaan) dan **"✂️ Potong di ketukan (tanpa AI)"**. Formulir tahap 1 yang sekarang pindah utuh ke tab kedua (sakelar ganti baju lama dibuang dari tab itu). Riwayat job lama outfit tetap bisa dibuka (`OutfitRun`). |
| `apps/web/src/views/BeatSpotPola.tsx` (baru) | 5 langkah + baris langkah (`steps`), pilih brand di atas, state per langkah, tombol Kembali/Lanjut. |
| `apps/web/src/views/PolaTimeline.tsx` (baru) | garis waktu berwarna: jalan (teal), diam (ungu), garis tipis per ketukan (tebal tiap 4), penanda titik ganti hijau ✓ / kuning ?, sumbu detik; tabel pola (gambar sebelum/sesudah, titik ganti + "ketukan ke-N", jalan dengan tombol − / +, diam, kolom Cek). |
| `apps/web/src/views/PilihProduk.tsx` (baru) | kartu per adegan: atasan & bawahan, tab jenis produk (mis. Loose Pants / Lucy Pants), chip foto per warna (bingkai ungu = terpilih), gembok 🔒/🔓. |
| `apps/web/src/views/KatalogView.tsx` (baru) | halaman **Brand → Katalog Produk** (memakai ulang `KatalogPanel` + form tambah produk). |
| `apps/web/src/App.tsx` | `View` tambah `'katalog'`; menu samping di bawah "Brand": "📚 Katalog Produk" (Owner/Editor); rute `#/brand/katalog`. |
| `apps/web/src/api.ts` | fungsi untuk endpoint §4.3. |

### 5.2 Lima langkah
1. **Video contoh**
   - Isian: unggah dari komputer, atau tempel link Google Drive (impor Drive yang ada), atau pilih **Pola tersimpan…** (paling atas "Pola 4-4-4 (lama)").
   - Dua kotak status: "🧮 Dibaca sistem" (BPM · adegan · titik ganti) dan "🤖 Dicek AI" ("Sepakat di 5 dari 6 titik · 1 perlu Abang pilih", atau "AI tidak memeriksa: …").
   - Garis waktu + tabel. Kartu kuning per butir yang beda, berisi alasan sistem dan alasan AI, dengan dua pilihan radio ("Ikut AI: …" / "Ikut sistem: …").
   - Baris tetap "Waktu ganti baju: **selalu tepat di ketukan**" (tidak ada pilihan "persis video contoh", keputusan owner).
   - Tombol "💾 Simpan sebagai pola tersimpan" (minta nama) dan "Lanjut: isi footage →" (mati kalau pola tidak sah).
2. **Footage**
   - Satu kotak per adegan: "Adegan N" + lencana "jalan J ketukan". Kotak diisi dengan klik/seret, dari komputer atau link Drive.
   - Tanda di kotak: "✓ cukup panjang · orang terdeteksi" / "Belum diisi · hapus adegan ini" / "Terlalu pendek: butuh X dtk".
   - Footage yang sama boleh dipilih untuk beberapa adegan ("Pakai footage adegan 1").
   - Tombol "📁 Isi banyak sekaligus" dan "🔗 Dari folder Google Drive". Kotak centang wajib "Orang di semua footage ini **model / kreator sendiri** …".
   - Lanjut aktif hanya kalau semua kotak terisi/dihapus dan dicentang (PRD F1, H3). Lanjut → `POST …/outfit` dengan `mulai_gambar: false`.
3. **Produk**
   - Usulan mesin tampil sesudah job siapkan selesai (sambil menunggu: "Menyiapkan klip jalan…").
   - Klik foto untuk mengganti; adegan terkunci tidak bisa diklik. Tombol "🎲 Usulkan ulang yang tidak dikunci" (seed baru, `kunci` dikirim) dan "📚 Buka Katalog Produk".
   - Kartu "Penutup: video penutup brand" (dari Brand Kit, durasi N ketukan). Brand tanpa penutup → peringatan + tautan Brand Kit.
   - Kartu "Logo brand pindah-pindah tiap adegan" (pilihan Kiri → Tengah → Kanan / Kiri ↔ Kanan / Tetap di kanan) + daftar posisi per adegan.
   - "Pengaturan lain" tertutup: teks atas, nama proyek.
   - Tombol "✨ Buat gambar (N gambar AI)" + "Perkiraan biaya: N gambar × harga per gambar di menu AI".
4. **Cek hasil**
   - Ponsel pratinjau kasar: klip jalan lalu gambar AI per adegan, logo di posisi adegan itu, sound video contoh mulai di ketukan pertama, tombol "▶ Putar pratinjau kasar".
   - Kartu sebelum/sesudah per adegan dengan lencana QC, "↻ Ulang gambar ini" (sisa ulang), dan "👕 Ganti look" (kembali ke langkah 3 untuk adegan itu).
   - "Belum ada yang dirender."
5. **Setujui**
   - Ringkasan: durasi, tempo, adegan, "Ketepatan potong ≤ 1 frame" (dari `qc_rencana.json`), gambar AI lolos cek.
   - Tombol "Tolak" dan "✓ Setujui & buka di Edit" (rencana biasa → 1 langkah undo → buka Edit).

### 5.3 Katalog Produk di menu Brand (PRD K1–K3)
- Halaman sendiri, memakai ulang `KatalogPanel` (daftar atasan/bawahan, foto per warna, unggah 1 folder, folder Drive).
- Tombol **"＋ Tambah produk"** membuka form: Jenis (Atasan/Bawahan), Nama produk, Keterangan untuk AI (opsional), lalu foto per warna + nama warna ("＋ Foto warna N"). Simpan = unggah foto sebagai media bersama (jalur unggah katalog yang ada) lalu `POST /api/katalog/:brand_id` seluruh daftar dengan `expected_revision`. Tidak perlu endpoint baru.
- "✏️ Ubah" dan "＋ Tambah warna" per produk.
- Catatan: teks "Latar foto dibersihkan jadi putih otomatis" di contoh tampilan **belum ada fiturnya**. Jangan tampilkan teks itu sampai fiturnya dibuat (perlu keputusan owner, bukan bagian paket ini).

---

## 6. Daftar tes per paket

Semua tes berat dijalankan dengan prioritas rendah (Idle), maks 2 pekerja (`vitest --maxWorkers=2`). **Tanpa API AI berbayar, tanpa render video final.**

| Paket | Tes otomatis | Uji nyata (baca saja) |
|---|---|---|
| **PK-1 Mesin: baca video contoh** | `pipeline/batch/test_pola.py`: video sintetis 30 fps (latar + kotak bergerak = jalan, frame beku = diam, ganti warna kotak di awal beku, potongan footage, potongan semu = geser kamera) + klik 120 BPM → jumlah adegan, `ganti`/`akhir` ±1 frame, `jalan_ketukan`/`diam_ketukan`, potongan semu di adegan yang benar, gambar sebelum/sesudah & lembar ada dengan ukuran benar, `lembar_titik.jpg`; tolak: tanpa suara, tanpa ketukan, tanpa diam, > 15 adegan, > 60 dtk; `engine.py pola` terdaftar. `test_batch.TempoPresisi` & `test_outfit` tetap lulus. | Video contoh §4: BPM 119,93 ± 0,1, ketukan pertama 0,54 ± 0,02, 6 adegan dengan angka kontrak §33.2 (ganti/akhir ± 0,07 dtk; jalan 2-4-5-5-5-4, diam 4-3-3-3-4-3), `s1` ≈ 11,67. |
| **PK-2 Server: AI pemeriksa** | core `pola.test.ts`: `bandingkanPola` (sepakat ≤ 1 ketukan, beda 2 ketukan = kuning, hanya_sistem, hanya_ai, potongan semu gabung/pecah, tanpa AI = abu), `validateAiPola` (jawaban rusak/di luar durasi/terlalu panjang), `tandaKeAdegan` (diam 0, dua ganti berurutan = tidak sah). server `pola.test.ts` dengan AI palsu: gambar terkirim dalam format tiap penyedia (anthropic/openai/gemini), AI mati → alur jalan + pesan, AI gagal/400 → failover lalu `gagal`, jawaban bukan JSON → `gagal` + biaya tercatat, batas biaya menolak sebelum memanggil, **kunci palsu tidak ada di `pola_app.json`, `engine.log`, audit, dan respons**, periksa ulang maks 2. `ai/adapters` tes teks lama tetap lulus. | — (uji AI nyata menunggu izin owner) |
| **PK-3 Pola tersimpan** | core `polaSimpan.test.ts`: simpan/baca/ganti nama/hapus, batas 30 & nama unik, revisi bentrok 409, pola tidak sah ditolak, `lama-444` selalu ada & tak terhapus, sound terlindung Auto Trash (indeks dependensi), **muncul lagi sesudah workspace dibuka ulang**. core: `terapkanPilihan` geser ±1, hapus/tambah adegan, nomor ulang id. server: rute §4.3 (peran reviewer 403, kunci asing 400, path tidak bocor). | — |
| **PK-4 Mesin: ganti baju ikut pola** | `test_outfit.py` kelas `OutfitPola`: pola 2/4/0, footage dipakai ulang (segmen tidak tumpang tindih bila bisa), `kunci` (look tidak berubah walau seed beda; terkunci tanpa look → tolak), penutup video dipotong di N ketukan tanpa diregang (N = lantai panjang file / ketukan, faktor 1; jumlah frame tepat, frame terakhir bukan hitam/beku), penutup gambar, pemangkasan diam akhir + peringatan sound, tanpa penutup brand → peringatan, logo kiri→tengah→kanan & kiri↔kanan & tetap kanan (posisi tengah dicek dengan rumus `overlayBox`, ±1 px), `validasi_ops.mjs --brand-kit` lulus, semua potongan ≤ 1 frame dari ketukan, footage terlalu pendek → tolak dengan nama adegan; **mode lama: ops & outfit.json sama untuk seed yang sama**. App core/server: `validateOutfitSettings` mode pola, `pola_dari` → `pola.json` (angka dari browser ditolak), `mulai_gambar: false` menahan gambar, `buat-gambar` sama/beda look, item `perlu_gambar: false` tidak minta gambar, `autoLogoOp` tidak menambah logo kedua, label draf tanpa "Beat Spot Spot". | 4–6 footage latihan (adegan 5–6 pakai ulang footage 1–2) + katalog Aysilla, AI gambar **palsu** (salin frame + ubah warna): semua potongan ≤ 1 frame dari ketukan, penutup 2 ketukan (ending2 1,37 dtk, KONTRAK §33.5; sebelumnya diperkirakan 3 ketukan), logo pindah. |
| **PK-5 Halaman baru** | web: `beatspotPola.test.ts` (urutan langkah, tombol lanjut aktif/mati, kartu kuning memilih, − / + mengubah tabel, kotak footage per adegan, centang model wajib, gembok mengunci klik foto, teks "Beat Spot" tanpa pengulangan), `polaTimeline.test.ts` (posisi segmen & garis ketukan). `npm run verify` lulus. | Tangkapan layar desktop + HP (375×812) dibandingkan dengan contoh tampilan. |
| **PK-6 Uji ujung ke ujung** | skenario server lengkap dengan mesin sungguhan + AI palsu: video contoh → pilih → footage → produk → gambar palsu → rakit → rencana siap; tanpa centang model (ditolak app & mesin), footage kurang (hapus adegan), AI mati, akun anggota tim (editor bisa, reviewer hanya lihat). | Draf ditunjukkan ke owner **sebelum render**. |

---

## 7. Hal yang perlu dikonfirmasi owner (tidak menghambat PK-1–PK-3)

1. **Penutup vs panjang sound** (MENUNGGU KONFIRMASI OWNER, PRD H1c). Contoh owner: sound video contoh 23,43 dtk, adegan 6 diam sampai akhir video.
   - Yang dibangun (KONTRAK-ENGINE §33.5): penutup **2 ketukan** (1,0 dtk), dan diam adegan terakhir dipangkas sampai minimal **1 ketukan** (`DIAM_AKHIR_MIN = 1`, sementara) supaya video tidak melewati sound dan tidak lebih panjang dari video contoh. Video contoh §4: diam adegan 6 dipangkas 3 → 1, total 45 ketukan (22,5 dtk).
   - Pilihan lain bila owner mau: minimal 2 ketukan diam (video melewati sound, ada peringatan) atau penutup tanpa sound.
2. **Video penutup dipotong, tidak diregang.** Jumlah ketukan = lantai (panjang file / detik per ketukan): ending2 1,37 dtk → 2 ketukan (1,0 dtk), faktor 1,0. Diregang hanya bila file lebih pendek dari 1 ketukan (maks 1,25) dan dimampatkan seperlunya (faktor ≥ 0,8) bila gerakan masih berlangsung sesudah N ketukan. Tanyakan juga: file ending2 sendiri mulai dengan ±3 frame hitam (fade masuk) dan berakhir dengan beberapa frame diam; apakah boleh, atau penutup dimulai dari frame ke-3.
3. **Logo di video penutup** sengaja tidak ditampilkan (penutup sudah berisi brand).
4. Teks "latar foto dibersihkan jadi putih otomatis" di form tambah produk belum ada fiturnya (lihat 5.3).

---

## 8. Catatan pemasangan PK-3 (Pola tersimpan)

Terpasang 15 Des 2026. Yang berbeda dari rancangan di atas:

- **Pola dari job mesin** dibaca `packages/core/src/storage/polaJob.ts` langsung dari `out/pola.json` (+ `refs.json` untuk sound, `out/pola/sampul.jpg`), tanpa menunggu `EngineMode 'pola'` dari PK-2. Syaratnya: `job.json` bermode `pola` dan `status.json` berstatus `siap`.
- **Ubahan dihitung di server** dari pola yang sudah ada, bukan dari angka browser. Bentuknya `ubah: { geser: [{id: "g1"|"f2", delta: -1|1}], hapus: ["a3"], tambah: 0–5 }` (urutan geser, hapus, tambah). `g<n>` = titik ganti baju adegan n (jalan dan diam bertukar), `f<n>` = titik ganti footage (diam adegan n dan jalan adegan berikutnya bertukar). Hapus adegan: ketukannya menyambung ke diam adegan sebelumnya (adegan pertama: ke jalan adegan berikutnya). Tambah: salinan adegan terakhir. Logika murni ada di `storage/pola.ts` (`terapkanUbah`).
- **Potongan semu** s1, s2, … tetap digabung (satu adegan) kecuali tim memilih `pecah: ["s1"]` saat menyimpan / pratinjau.
- **Pratinjau**: `POST /api/beatspot-pola-hitung` `{dari_job + brand_id tujuan (wajib) | brand_id + id, pecah?, ubah?}` menghitung hasil tanpa menyimpan. Keputusan ronde 2: rute ini TIDAK dipakai halaman (geser/hapus/tambah dihitung lewat `/pilih` dan rute ubah pola tersimpan), jadi tetap hanya untuk peran yang boleh menulis (Reviewer 403) seperti rute simpan; bila dipakai halaman nanti, buka akses baca untuk semua peran. `dari_job` tanpa `brand_id` → 400; `brand_id` yang beda dengan brand proyek video contoh → 422.
- **Rute umum `/api/projects/:p/engine/jobs` menolak mode `outfit` dan `pola`** (400): angka pola, cek kunci AI gambar, perkiraan biaya, dan penahan gambar hanya ada di rute khusus (`/outfit`, `/pola`).
- **Simpan pola**: video contoh harus milik brand yang sama dengan brand tujuan (422 `Video contoh ini milik brand lain`); nama, batas 30, dan revisi dicek SEBELUM sound/sampul disalin ke media bersama (permintaan yang ditolak tidak meninggalkan salinan yatim).
- **Simpan**: `POST /api/beatspot-pola/:brand_id` `{dari_job, nama, catatan?, pecah?, ubah?, expected_revision}`. Sound (video contoh proyek) disalin ke media bersama (dedup hash) dan dipegang brand lewat slot `pola`.
- Ganti baju selalu tepat di ketukan karena pola hanya berisi hitungan ketukan (tidak ada pilihan "persis video contoh").
- File: core `storage/pola.ts`, `storage/polaSimpan.ts`, `storage/polaJob.ts`; server `apps/server/src/pola.ts` (`polaRoutes`, disambung di `main.ts`). Tes: `packages/core/test/pk3-pola*.test.ts`, `apps/server/test/pk3-pola.test.ts`.
- Yang masih di paket lain: `validatePolaBaca` penuh, banding sistem vs AI, `pola_app.json` (PK-2); `pola_dari` di Ganti Outfit (PK-4); halaman (PK-5).

---

## 9. Catatan pemasangan PK-2 (AI pemeriksa video contoh)

Terpasang 15 Des 2026. Yang berbeda dari rancangan di atas:

- **Mode mesin `pola`** terdaftar di app: `EngineMode 'pola'`, `validateEngineJob` (`storage/polaMesin.ts`: tepat satu `$sumber:contoh`, `pola.lembar_hz` 2 atau 4, bawaan 4), `job.json` memuat `pola`, hasil yang ditunggu `out/pola.json`. Diuji dengan hasil mesin asli (video contoh PRD: 6 adegan, jalan/diam 2-4 4-3 5-3 5-3 5-4 4-3, `s1` di ketukan 22) dan dengan mesin palsu (`fixtures/fake-engine.mjs` mode `pola`).
- **Nama gambar di alamat tanpa `.jpg`** (parameter alamat tidak boleh memuat titik): `GET /api/projects/:p/pola/:job/gambar/titik_g1_sebelum`. Daftar yang diizinkan: `titik_[gfs]<n>_(sebelum|sesudah)`, `lembar_NN`, `lembar_titik`, `sampul`. Nama di tampilan (`gambar.sebelum`, `lembar[]`) juga tanpa `.jpg`.
- **Core (murni)**: `storage/polaBanding.ts` — `validatePolaBaca`, `validateAiPola` (entri rusak / di luar durasi dibuang, teks dibersihkan: karakter kontrol, path lokal, panjang), `bandingkanPola`, `tandaKeAdegan`, `polaAkhir`. `storage/polaApp.ts` — `pola_app.json` (`pola-app/1`), `readPolaView`, `pilihPola`, `polaGambarFile`.
- **Cara banding**: titik sistem diturunkan dari adegan (`g<n>` ganti baju bila diam ≥ 1, `f<n>` ganti footage untuk semua adegan kecuali yang terakhir). Detik AI ditarik ke ketukan sistem terdekat. Per jenis dipasangkan serakah menurut jarak terkecil, maksimal 3 ketukan. ≤ 1 ketukan sepakat (hijau); 2–3 ketukan `beda_waktu` (kuning, bawaan sistem); tanpa pasangan `hanya_sistem` / `hanya_ai` (kuning, bawaan sistem; `hanya_ai` tidak dipakai kecuali dipilih). Potongan semu: AI menyebutnya ganti footage di ±1 ketukan = sepakat dan dipecah; selain itu kuning dengan bawaan satu adegan (`bawaan: "ai"`; untuk potongan semu `pilihan: "sistem"` berarti pecah). AI mati / gagal = semua butir abu, pola = hasil sistem.
- **Pilihan tim** (`POST …/pilih`): `{pilihan: {id: "sistem"|"ai"}, geser: {g1: -1|0|1}, hapus: ["a3"], tambah: 0–5, expected_revisi}`. Revisi beda 409, id tidak dikenal atau hasil tidak sah 422 (tidak ada yang tersimpan). Dua titik ganti baju tanpa ganti footage di antaranya = pola tidak sah (`sah: false`, `masalah[]`), bukan galat.
- **AI pemeriksa** (`ai/polaAi.ts`): memakai `router.call('planner')` (kunci Copilot) jadi failover, jeda, batas biaya, buku biaya, dan audit `ai.call` sama dengan fitur AI lain. Gambar: `lembar_NN` menurut waktu + `lembar_titik` terakhir, maksimal 8 gambar dan 6 MB (lembar belakang dibuang dulu). Perkiraan biaya dihitung sebelum memanggil (1600 token per gambar). `JsonRequest.images` di `adapters.ts`: tanpa gambar jalur teks lama tidak berubah.
- **Kapan jalan**: otomatis sekali sesudah job selesai (`createPola().onSettled`, disambung di `main.ts` bersama Ganti Outfit), kecuali `ai: false` di permintaan (status `mati`, "dimatikan tim") atau tidak ada koneksi AI (status `mati` + alasan). Satu pemeriksaan pada satu waktu untuk seluruh server. `POST …/periksa-ai` periksa ulang: maksimal 2 kali sesudah pemeriksaan pertama (percobaan ke-4 = 409), 409 bila sedang memeriksa, 503 bila AI tidak siap. Batas biaya habis ditolak sebelum memanggil dan tidak memakai jatah percobaan. Status `memeriksa` yang menggantung sesudah server mati dibaca sebagai `gagal` "terputus, periksa ulang".
- **Kunci**: hanya ada di header permintaan yang dibuat adapter. `pola_app.json` hanya berisi status, alasan (sudah `scrubPaths`, ≤ 300 huruf), nama penyedia / model, biaya, jawaban AI yang sudah dibersihkan, dan pilihan tim. Tes memeriksa semua berkas job, audit, buku biaya, dan semua respons API.
- **Tes**: `packages/core/test/pk2-pola-banding.test.ts`, `pk2-pola-job.test.ts`; `apps/server/test/pk2-pola-ai.test.ts` (AI palsu: sepakat, beda, gagal, jawaban rusak, batas biaya habis, periksa ulang, peran, ketiga format penyedia), `pk2-pola-adapters.test.ts`.
- Yang masih di paket lain: `pola_dari` di Ganti Outfit (PK-4); halaman (PK-5). Uji dengan AI sungguhan menunggu izin owner (biaya).
- **Ronde perbaikan 2 (video panjang, biaya, label)**:
  - *Video panjang*: bila tim tidak memilih `lembar_hz`, server membaca durasi video dari data media dan memakai 2 gambar per detik di atas 42 dtk (4 gambar per detik = 6 dtk per lembar; 7 lembar + lembar titik = 8 gambar = batas kirim). Bila gambar tetap tidak muat (pilihan `lembar_hz: 4` atau berkas besar), lembar belakang dibuang; AI diberi `rentang_terlihat_detik` dan hanya titik di rentang itu yang dikirim; jawaban AI di luar rentang dibuang; titik sistem di luar rentang berstatus `tanpa_ai` (abu), bukan `hanya_sistem` (kuning). `pola_app.json` menyimpan `ai.gambar_dibuang` dan `ai.terlihat_sampai`; tampilan memuat `gabungan.terlihat_sampai` dan `ai.pesan` "AI hanya memeriksa 0–X dtk; bagian sesudahnya tidak dilihat AI" (PK-5 menampilkannya).
  - *Biaya*: `ApiError.spent_usd` dari router dijumlahkan ke `ai.biaya_usd` saat semua koneksi gagal, sehingga biaya job = jumlah di buku biaya. Perkiraan gambar 1900 token (lembar 1080x1280: w*h/750 = 1840).
  - *Label sisa*: `ai.sisa_periksa` = jatah panggilan AI yang masih ada (3 di awal); `ai.sisa_ulang` = berapa kali tombol "Periksa ulang" masih boleh (maks 2, tidak pernah lebih dari 2). PK-5 memakai `sisa_ulang` untuk tombol.
  - *Kesehatan koneksi*: `router.call(..., {images: true})` tidak menandai koneksi `error` bila model menjawab 400 (tidak menerima gambar); failover tetap jalan.

---

## 10. Catatan pemasangan PK-4 (Ganti Outfit membaca pola, sisi app)

Terpasang 15 Des 2026 (mesin: KONTRAK-ENGINE §33.3-33.6 di repo mesin). Yang berbeda dari rancangan di atas:

- **`pola_dari`** `{job_id}` atau `{tersimpan}` dibaca server (`storage/outfitPola.ts`: `validatePolaDari`, `polaUntukOutfit`). Job: harus `sah` (pola akhir hasil pilihan tim), sound = `$sumber:contoh` job itu. Tersimpan: pola dan sound brand proyek (proyek tanpa brand memakai brand bawaan seperti mesin). `lama-444` tidak lewat jalur ini (jalur lama tanpa `pola_dari`).
- **Angka pola dari browser ditolak** 400: `outfit.pola`, `outfit.pola_data`, dan `pola_dari` dengan field selain `job_id`/`tersimpan`. Server menulis `pola.json` di folder job (`prepareEngineJob` dari `outfit.pola_data`, isian internal yang tidak masuk `outfit` di job.json); `outfit.pola = "pola.json"` di job.json.
- **Sound**: bila `outfit.sound` tidak dikirim, server memakai sumber yang sama dengan video contoh, atau menambah `$sumber:sound`.
- **`validateOutfitSettings` mode pola** (mode pola = ada `adegan`/`pola`/`pola_data`): `adegan` sama dengan pola (jumlah dan id), footage harus id sumber selain sound dan semua footage dipakai paling sedikit satu adegan, `look`/`target`/`kunci` memakai id adegan, adegan terkunci wajib punya look atasan dan bawahan tertulis (`null` boleh, keduanya `null` tidak) dan tidak boleh diam 0, `logo_pola` 4 nilai, `penutup` `brand|katalog|tanpa`, `mulai_gambar` boolean. `OUTFIT_MAKS_FOOTAGE_POLA = 15`; mode lama tetap 5. Field pola di mode lama ditolak.
- **`mulai_gambar: false`**: disimpan di `outfit_app.json` (`OutfitAppState.mulai_gambar`), tidak di job.json. `ensureOnce` tidak mengantre gambar selama `false`; tahap tampilan `menunggu_gambar`. Item `perlu_gambar: false` (diam 0) langsung `siap` tanpa gambar dan tanpa panggilan AI, jadi rakit tetap jalan. Ulang gambar ditolak 409 selama belum dimulai.
- **`POST …/outfit/:job/buat-gambar`** `{look?, kunci?, logo_pola?, penutup?, teks_atas?}`: kunci AI gambar dan anggaran (jumlah gambar x harga, terhadap batas bulan ini) dicek SEBELUM apa pun; isi sama dengan job (`outfitSama`) = job ini jalan (`baru: false`), beda = job siapkan baru dengan `salin_dari` (gambar dengan sidik sama dipakai lagi) dan `mulai_gambar` true (`baru: true`). `POST …/ubah` ikut menerima `kunci`, `logo_pola`, `penutup`.
- **`GET …/outfit/:job/klip/:adegan`**: hanya `out/outfit/<id>_jalan.mp4` job itu (realpath harus tepat di folder itu), dengan rentang byte.
- **`OutfitView`** bertambah `pola`, `penutup`, `logo`, `mulai_gambar`, `perkiraan_gambar`, per item `adegan`, `sumber_footage`, `diam_ketukan`, `perlu_gambar`, `terkunci`, `logo_posisi`; nama item "Adegan N · nama file". Respons GET menambah `perkiraan_biaya {jumlah_gambar, harga_per_gambar, total, mata_uang, batas, terpakai}` (hanya dihitung server dari harga yang diisi owner).
- **Label draf**: `labelDrafMesin` (core): pola = "Beat Spot", jalur lama tetap "Beat Spot Ganti Outfit"; pola "Spot" ganda dibuang. Logo: mesin memasang klip `$logo` per adegan; `autoLogoOp` tidak menambah logo kedua karena sudah ada klip logo yang sama, dan `logo_pola: "mati"` mematikan logo otomatis juga.
- **Tes**: `packages/core/test/pk4-outfit-pola.test.ts`, `apps/server/test/pk4-outfit-pola.test.ts` (mesin palsu `fake-engine.mjs` mode pola, AI gambar palsu: pola_dari job dan tersimpan, tahan gambar, buat gambar sama/beda, klip, peran, mode lama tetap). Halaman 5 langkah: PK-5.


---

## 11. Catatan pemasangan PK-5 (halaman 5 langkah, sisi app)

- `BeatSpotView` jadi wadah dua tab. Tab 2 = halaman lama tahap 1 tanpa sakelar "Ganti outfit (AI)". "Pola 4-4-4 (lama)" dijalankan dari tab 1 (pilih di "Pola tersimpan", sound dari berkas di langkah 1, maks 5 footage, langkah 4 memakai `OutfitRun` lama).
- Satu proyek Beat Spot dibuat otomatis per putaran kerja (nama diubah di "Pengaturan lain" langkah 3), jadi pilihan proyek tidak ada di halaman baru.
- Server: `POST /api/beatspot-pola/:brand` menerima `pakai_pilihan: true` (simpan pola AKHIR pilihan tim). `PolaView.tim` memuat pilihan / geser / hapus / tambah yang tersimpan supaya halaman utuh setelah dimuat ulang.
- "Usulkan ulang yang tidak dikunci" dihitung di layar (atasan tidak sama dengan tetangga, produk merata, adegan terkunci tidak disentuh); mesin tidak punya seed ulang lewat `ubah`.
- Pratinjau kasar memakai gambar sebelum/sesudah (bukan klip video) dan sound video contoh.
- Teks "latar foto dibersihkan jadi putih otomatis" TIDAK dipasang (fiturnya belum ada).
- Demo browser: `polaDemo.ts` memalsukan seluruh alur dengan data video contoh asli; `fs-shim.ts` memperbaiki build demo yang rusak karena `node:fs`. Bukti: `audit/BEATSPOT-V2/` (`node audit/BEATSPOT-V2/ui.mjs`, 30 pemeriksaan, desktop + HP).

## Catatan untuk PK-6/PK-7 (ronde 2 PK-5)

- Pola 4-4-4 lama di langkah 4 masih memakai tampilan OutfitRun lama, jadi penomoran dan susunannya belum sama dengan 5 langkah. Rapikan judulnya di PK-6/PK-7.
- Teks contoh "latar foto dibersihkan putih otomatis" belum dipasang karena fiturnya belum ada.

## Tambahan 17 Des: "Melambat sebelum berhenti" (KONTRAK-ENGINE §33.10)

- Langkah 3 punya pilihan **Melambat sebelum berhenti**: Mati, 1 ketukan, 2 ketukan (bawaan), 3 ketukan. Kecepatan bagian pelan tetap setengah. Footage-nya sungguhan, jadi baju tetap asli dan tidak ada biaya AI tambahan.
- Field `outfit.lambat_ketukan` (0-3) ikut tersimpan di job seperti `logo_pola`/`penutup`: dikirim saat job dibuat (bawaan 2), diubah lewat `ubah` dan `buat-gambar` (job baru bila beda; gambar AI dibuat ulang karena gambar sumbernya, yaitu gambar terakhir yang sudah melambat, ikut berubah). Job lama tanpa field itu = mati, perilaku persis seperti dulu. Jalur lama 4-4-4 menolak field ini.
- Aturan jalan pendek: jalan 1 ketukan tidak diperlambat; selain itu paling banyak `jalan - 1` ketukan (jalan 2 = 1 pelan). Kebutuhan footage per adegan: `(jalan - pelan x 0,5) x detik per ketukan + 0,1 dtk` (`butuhDetik` di `beatspotLib.ts`, sama dengan mesin).
- Tes: `packages/core/test/pk4-outfit-pola.test.ts` (validasi), `apps/web/test/beatspotPola.test.ts` (pilihan, aturan, kebutuhan footage, demo), `audit/BEATSPOT-LAMBAT/ui.mjs` (halaman, tangkapan layar). Contoh hasil: `audit/BEATSPOT-LAMBAT/contoh-melambat.mp4`.
