# Batch Remix (modul yuki)

Bikin banyak varian video dari footage campuran: **VO dari satu footage + shot dari footage lain + musik**.
Mesin **tidak merender**. Hasilnya rencana edit (`batch.json`, `rencana.json`, `ops.json`) sesuai
`docs/KONTRAK-ENGINE.md` v0.3; Motion Studio (U5) menampilkan tabel, tim mencoret/menyetujui sekali,
lalu Motion Studio merender varian yang disetujui.

## Modul

| # | File | Isi |
|---|---|---|
| Y1 | `pipeline/pisah.py` | Pisah Audio + Stem Splitter → `konten/2-dipisah/<batch>/{video-bisu,audio-asli,vokal,musik}` |
| Y2 | `shotlib.py` | Shot Library: potong per shot (≤ 3 dtk) + label → `konten/2-dipisah/<batch>/shots.json` |
| Y3 | `vo.py`, `matcher.py` | Pilih VO + kalimat; susun shot per kalimat |
| Y4 | `musik.py` | Musik berlisensi, tempo & ketukan; potongan ikut ketukan |
| Y5 | `perencana.py` | N varian unik → `<job_dir>/out/batch.json` + `varian-NNN/{rencana,ops,qc_rencana}.json` |
| – | `pratinjau.py` | Pratinjau kasar 540×960 (bukan render final) untuk mengecek rencana. Alat terminal untuk tim mesin: TIDAK tersambung ke Motion Studio |
| – | `pola.py`, `test_pola.py` | Beat Spot ikut video contoh (§33.1): baca video contoh jadi pola ketukan (`engine pola`) |
| – | `common.py` | Topik, pemecah kalimat, aturan kalimat terlarang (memakai modul inti venus) |
| – | `beku.py` | Tandai potongan gambar diam (`beku`); cek per video baru; `peringatan_pustaka` untuk batch lama |
| – | `daftar.py`, `riwayat.py`, `jalur.py` | Daftar batch (dropdown), riwayat pakai lintas batch (+ `lepas_bahan`), path/pembatas beban bersama |
| – | `klaim.py`, `brand_lain.py`, `musik.py`, `beatspot.py`, `outfit.py` | Klaim per shot, kalimat merek lain, musik, Beat Spot, Ganti Outfit (lihat KONTRAK-ENGINE) |
| – | `test_batch.py` | Uji unit |

## Dua Python

- `.venv` (repo): `perencana.py`, `pratinjau.py`, tes. Butuh `transcribe.py` / `edit.py` / `brandkit.py` (milik venus, hanya diimpor).
- `<TOOLS>\demucs-venv`: Demucs (`pisah.py`) + OpenCV + RapidOCR (`shotlib.py`).
  Perencana memanggil Shot Library sendiri lewat Python ini kalau `shots.json` belum ada.

Tes: `test_batch.py` dijalankan dengan `.venv`. `test_pola.py` dan `test_outfit.py` butuh Pillow + OpenCV yang TIDAK ada di `.venv`,
jadi jalankan dengan Python Batch (`<TOOLS>\demucs-venv\Scripts\python`) dan atur `MOTION_TOOLS_DIR=<TOOLS>`:

```
set MOTION_TOOLS_DIR=D:\VIBECODING\tools
D:\VIBECODING\tools\demucs-venv\Scripts\python -m unittest pipeline/batch/test_pola.py pipeline/batch/test_outfit.py
.venv\Scripts\python -m unittest pipeline/batch/test_batch.py
```

`test_validator_motion_studio` memakai validator ASLI Motion Studio. Cara paling aman dari worktree: atur
`MOTION_STUDIO_CORE=<folder packages/core/dist hasil build Motion Studio>` (diisi tetapi salah = tes GAGAL).
Tanpa itu tes mencari build di samping repo mesin, urutannya: build PASANGAN (`rm-<nama>` -> `vm-<nama>`), lalu `Video motion`,
lalu folder `vm-*` dengan build paling baru. Folder yang dipakai selalu ditulis ke keluaran tes ("build Motion Studio yang dipakai: ..."); bila tidak ada sama sekali tes dilewati dengan pesan.

## Batas pekerja (PC server)

PC kantor juga server situs live, jadi job berat dibatasi 2 pekerja: ffmpeg di `outfit.py` selalu dikirimi `-filter_threads` dan `-threads`
(sebelum tiap `-i` dan sebelum berkas keluaran). OpenCV membuka video lewat `jalur.buka_video` (pembaca video dibatasi 2 thread;
`cv2.setNumThreads(2)` saja tidak membatasi pembuka video), dan deteksi orang dipanggil dengan `MOTION_VISUAL_THREAD=2`.
FFmpeg bisa diatur lewat variabel lingkungan `BATCH_FFMPEG_THREADS` (bawaan 2, maksimum 2: angka lebih besar dipotong ke 2;
isi yang bukan angka dianggap 2, angka di bawah 1 dianggap 1). Jalankan job berat dengan prioritas rendah (Idle).

Pisah dan Shot Library (`pisah.py`, `shotlib.py`, `beku.py`) juga dibatasi: `jalur.batasi_beban()` di awal skrip menurunkan prioritas
proses sendiri ke Idle dan mengisi `OMP_NUM_THREADS`/`MKL_NUM_THREADS`/`ORT_NUM_THREADS` = 2 (dipakai Demucs/torch, Whisper/CTranslate2,
ONNX); proses anak (ffmpeg, Demucs, Whisper) dibuat lewat `jalur.kw_proses_ringan()` (Idle + thread 2), ffmpeg lewat
`jalur.ffmpeg_hemat()`. OCR (RapidOCR) memakai 2 thread, OpenCV dibuka lewat `jalur.buka_video`. Cek beku memperkecil gambar ke
lebar 360 sebelum dibaca (hanya jalur Batch/shotlib, `ketat=True`; Beat Spot tetap tanpa pengecilan seperti semula). Cek gambar diam bahan lama disimpan per footage dan melapor kemajuannya, jadi terputus pun hasilnya tidak hilang. `shotlib --lanjut` juga mengecek gambar diam bahan lama secara otomatis. Alasan video gagal (`video_gagal[].alasan`) selalu kalimat biasa; rincian teknis hanya ke stderr.

Bila dijalankan dengan `.venv`, kedua tes pertama berhenti dengan pesan jelas (modul Pillow/OpenCV tidak ada), bukan galat membingungkan.

## Alur

```
.venv\Scripts\python pipeline\pisah.py <batch>                                   # Y1
<TOOLS>\demucs-venv\Scripts\python pipeline\batch\shotlib.py <batch>  # Y2 (sekali per batch, ±1 mnt/footage)
.venv\Scripts\python pipeline\batch\perencana.py <job_dir>                        # Y3-Y5
.venv\Scripts\python pipeline\batch\pratinjau.py <job_dir> varian-001 [--blur]    # opsional, cek visual
```

### Tahan terputus (audit A10)

Server memotong setiap proses di menit ke-30, jadi Pisah dan Shot Library menyimpan hasil per video:
- Berkas hasil (video bisu, audio, vokal/musik, gambar kecil, transkrip, `shots.json`) ditulis lewat nama sementara lalu diganti nama.
  Berkas setengah jadi tidak pernah dianggap beres (folder `_sementara`, `*.tmp*` dibuang saat jalan ulang).
- `shotlib.py --lanjut` hanya menganalisa video yang belum ada di `shots.json`; video yang vokalnya masih menunggu pemisahan suara
  ditunda. `--hanya <nama...>` = analisa ulang video itu (koreksi tim dicocokkan lewat rentang waktu, gambar kecil dibuat ulang).
- Cek beku hanya untuk video yang baru dianalisa. `beku.py <batch>` untuk batch lama mengecek footage yang shot-nya belum punya `beku`
  (`--semua` mengulang semuanya). Pemutar video gagal = footage itu tetap "belum dicek" dan dicatat di `shots.json` `beku_gagal`.
- Video rusak atau gagal diproses dilewati dan dilaporkan di `out/pisah.json` `video_gagal: [{file, alasan}]`; video lain selesai.
- `shotlib.py --jsonl` menulis kemajuan per video (`{"tahap","persen","pesan"}`) ke stdout; `pisah.py --job` meneruskannya sebagai
  progres `shot_library` 75-98%.

`<job_dir>/job.json` (mode batch, kontrak bagian 3):

```json
{ "schema": "engine-job/1", "job_id": "AYS-20261113-B01", "mode": "batch",
  "batch": "2026-11-13_video-winning", "jumlah": 20, "tujuan": "konversi", "seed": 42,
  "izinkan_musik_tanpa_lisensi": false, "brand_kit": "brand_kit.json",
  "brief": { "produk": "Loose Pants", "placement": "tiktok", "harga": "" },
  "akun_sendiri": ["@aysilla_factory", "@aln_store.id"],
  "hak_pakai_jelas": false, "mode_ops": "kompat" }
```

| Field tambahan | Arti |
|---|---|
| `buang_otomatis` | Default `[]` = tidak ada kalimat VO yang dibuang. Isi jenis yang boleh dibuang otomatis, mis. `["superlatif", "urgensi", "live", "musiman"]`. |
| `batas_durasi` | Default `null` = tanpa batas (durasi ikut VO). Isi `[min, maks]` detik supaya kalimat tengah dibuang sampai masuk dan VO di luar batas tidak dipakai. Saran per tujuan tetap ditulis di `rencana.json` `durasi.saran`. |
| `akun_sendiri` | Akun watermark milik brand. Footage ber-watermark akun lain tidak dipakai. Kosong = semua dipakai + peringatan. |
| `hak_pakai_jelas` | `true` = blur watermark/teks boleh dipasang (kontrak 5.3: blur hanya untuk footage milik brand). |
| `mode_ops` | `kompat` (default) = semua operasi yang sudah diterima Motion Studio: U3a (`set_loudness`, `volume`), U3b (track `music`, caption per kata `words` + `pop` + `highlight`), U3c (hook kotak kaca, `highlight.box`), U3d (`Clip.blur`, waktu = ms sumber, maks 8 area). `menunggu_u3` sekarang kosong. Caption memakai `kata_klip`/`_bersih` dari `pipeline/ops.py`, jadi bentuknya sama dengan Generate Otomatis. |
| `shot_tiktok` | Paksa anggap semua footage unduhan TikTok (watermark + footer) saat membuat Shot Library. |

## Aturan yang dipegang mesin

- **Bibir sinkron**: shot dari kreator VO dipakai di detik sumber yang sama dengan ucapannya. Shot dari footage lain
  hanya yang wajahnya tidak sedang bicara (wajah kecil < 7% tinggi frame boleh), tanpa teks bawaan, tidak buram.
- **Hook & CTA** diutamakan shot sinkron. Kalimat pertama tidak pernah dibuang; kalimat CTA terakhir juga.
- **Kalimat VO tidak dibuang (default, keputusan owner)**: semua kalimat dipakai, durasi mengikuti VO asli, tanpa batas.
  Kalimat yang kena aturan (superlatif `SUPERLATIF_UMUM` + Brand Kit + kata "paling", urgensi, ajakan live, musiman)
  hanya muncul sebagai peringatan `saran_buang` di `rencana.json` (`block` untuk kata terlarang Brand Kit). Tim yang
  memutuskan. Membuang otomatis baru jalan kalau job menulis `buang_otomatis` dan/atau `batas_durasi`.
  Yang selalu dibuang hanya potongan Whisper < 0,35 dtk (teknis: klip < 100 ms ditolak Motion Studio).
- **Ritme**: potongan 2–3 dtk, tidak ada potongan < 1 dtk, titik potong ditarik ke ketukan musik (±0,35 dtk).
- **Unik**: varian dengan VO sama harus beda shot (b-roll + sinkron; Jaccard ≤ 0,4, `MAKS_MIRIP` di `perencana.py`; dulu 0,6). Kalau bahan habis, `batch.json`
  menulis `alasan_kurang` (tidak dipaksa).
- **Musik**: hanya Brand Kit (`lisensi_iklan: true`) atau `public/musik` + `lisensi.txt`. Stem dari footage lain hanya
  kalau `izinkan_musik_tanpa_lisensi`, dan varian ditandai `bukan_iklan` + peringatan `block`.
- **Track** (mode `u3`): video, audio (VO), music, subtitle (caption per frasa ≤ 3 kata, `words` + `anim: pop` + `highlight`),
  text (judul hook + CTA). Tidak ada klip tumpang tindih dalam satu track (dicek `qc_rencana.json`).

Placeholder di luar `$sumber:<id>` (`$vokal:<id>`, `$musik:<id>`) ditulis di `ops.json` `aset_lokal` (kontrak v0.3.1 §8).
Cek dengan validator asli Motion Studio: `node pipeline/validasi_ops.mjs <job_dir>/out/varian-001/ops.json`.

## Label Shot Library (`shots.json`)

| Label | Cara |
|---|---|
| `framing` | Deteksi wajah (OpenCV Haar): tanpa wajah = `closeup_produk`; tinggi wajah > 14% = `wajah_dekat`; < 7% = `full_body`; sisanya `medium` |
| `wajah_bicara` | Wajah ≥ 7% + ada ucapan ≥ 40% durasi shot. Konservatif: gerak mulut belum bisa membedakan bicara vs pose |
| `teks_bawaan` + `teks[]` | OCR (RapidOCR) di 2 frame per shot; watermark TikTok, @akun, dan footer dipisahkan. Kotak teks dipakai untuk blur |
| `watermark` per footage | Posisi awal/akhir + detik pindah, footer, dan `akun` (@handle dari OCR) sebagai petunjuk hak pakai. `logo_tanpa_akun: true` = logo TikTok ada tapi nama akun tidak terbaca (pemilik tidak bisa dipastikan) |
| `beku` | Gambar diam (`beku.py`): shot tidak dipakai matcher. Tidak ada field = pustaka lama, belum dicek (`beku.peringatan_pustaka(lib)` memberi peringatan siap pakai) |
| `tag` | Topik dari ucapan kreator di detik itu (anti_kusut, bahan, high_waist, warna, styling, cta, ...) |
| `koreksi` | Tim boleh menulis `"koreksi": {"wajah_bicara": false}` di satu shot; dipertahankan saat Shot Library dijalankan ulang |

## Antarmuka untuk Motion Studio (app tidak menulis ke folder mesin)

| Perintah | Isi | Keluaran |
|---|---|---|
| `pipeline/batch/daftar.py` (read-only) | Daftar batch untuk dropdown | stdout `{"schema":"daftar-batch/1","batch":[{batch, upload, footage, vo, musik, dipisah, dipisah_pada, diubah_pada, shot_library, pustaka_rusak, jumlah_shot, thumb, beku_dicek, peringatan:[kalimat], siap_batch}]}`, yang terakhir diubah (termasuk unggahan) di atas; pustaka rusak → `siap_batch: false` |
| `pipeline/engine.py lepas_bahan <kode_brand> <job_id>` | Alat darurat tim mesin, tidak tersambung ke aplikasi (A12 tidak dikerjakan; keputusan owner 16 Des: varian gantung tetap terpakai) | Varian job itu yang tidak pernah disetujui dilepas dari riwayat (bahannya bisa dipakai lagi). stdout `{"schema":"lepas-bahan/1","brand","job_id","dilepas","dipertahankan","menggantung_sisa"}` |
| `pipeline/pisah.py --job <job_dir>` | job.json `{"mode":"pisah","batch","video_saja"?,"shot_tiktok"?}`, video unggahan di `<job_dir>/masuk/` | Disalin ke `konten/1-upload/<batch>` (nama sama + isi beda → `-2`), dipisah, Shot Library + thumbnail dibuat untuk footage baru. Progres JSON-lines. `out/pisah.json` `{schema:"pisah/1", status, batch, dipisah_pada, video_saja, hasil:[{file, video, vokal, musik, gagal?}], file_ditolak, video_gagal:[{file, alasan}], shot_library, jumlah_shot}`. Kode 0 / 2 ditolak / 1 gagal |
| `pipeline/batch/perencana.py <job_dir>` | job.json batch + `kecualikan_shot: [id]` (pilihan tim, disimpan di app) | Shot itu tidak dipakai (b-roll maupun sinkron). Per varian di `batch.json`: `kalimat: [{teks, dari, sampai, shot:[id]}]` (detik di timeline varian) |

`shots.json` per shot punya `thumb`: path JPG (lebar 270, relatif ke folder data, `/`) di `konten/2-dipisah/<batch>/thumb/<footage>__NN.jpg`.
Batch lama dilengkapi dengan `shotlib.py <batch> --thumb-saja` (tanpa analisis ulang).
Koreksi label dari app: lewat job.json `koreksi_shot` (sudah jalan, kontrak §32.4), bukan menulis `shots.json`.

## Klaim, jangkar zoom, dan potongan (kontrak §32)

- **Tag klaim owner**: app menulis `koreksi_shot: {"<shot_id>": {"klaim": [id...], "sumber": "owner"}}` di job.json (hanya dari server, maks 5000 shot, 12 klaim per shot). `klaim: []` = shot tidak memperlihatkan apa pun. `klaim.terapkan_klaim` dipanggil `perencana.jalankan` sesudah `shots.json` dimuat.
- **Kosakata** (`klaim.KLAIM_IDS`): anti_kusut, adem, melar, jatuh_flowy, tebal_tidak_nerawang, high_waist, saku, warna, ukuran, styling, cta, harga. Brand Kit boleh menulis `klaim: {id: [frasa]}` (atau `teks.klaim`) untuk mengganti/mematikan/menambah frasa.
- **Prioritas tag**: `koreksi_shot` → `koreksi.klaim` di `shots.json` → ucapan kreator (hanya `closeup_produk`/`full_body`) → kosong.
- **Matcher**: kalimat berklaim hanya memakai shot yang klaimnya cocok bila ada; laporan `kalimat_klaim[]`, `vo_klip[].klaim/cocok`, peringatan info `klaim_tanpa_shot`; `batch.json` `varian[].kalimat[]` boleh membawa `klaim`/`cocok`.
- **Shot Library** menulis `wajah_tengah: [cx, cy]` (bila ada wajah) dan `potong_awal`/`potong_akhir` (`adegan`|`pecah`|`tepi`). Library lama: jangkar (0,5, 0,42) dan batas adegan ditebak, sampai dianalisis ulang (Idle, maks 2 pekerja).
- **Potongan**: titik potong di dalam kalimat ditarik ke jeda kata VO (±0,6 dtk; ketukan hanya bila di dalam jeda); in-point b-roll ≥ 0,07 dtk sesudah dan ≥ 0,25 dtk sebelum potongan adegan asli.
- **Gerak**: zoom-through dan zoom kalimat (dorong 1,12) kini keyframe klip video berjangkar wajah (`x`/`y`), bukan efek `zoom_through`; track `effects` hanya punch-in `mode: "cut"`.
- **Caption bawaan**: x 0,47, y 0,75 (dulu 0,5 / 0,36); `caption.y` preset tetap menang. Judul hook tetap 0,5 / 0,2.
- **Preset `shot.punch_sambung`** (Generate, bawaan `true`): punch-in bergantian 1,0/1,08 di jump cut sumber sama; `false` mematikannya.
