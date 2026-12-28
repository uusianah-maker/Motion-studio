"""Beat Spot "ikut video contoh" (KONTRAK-ENGINE §33.1-33.2): baca video contoh menjadi pola dalam hitungan ketukan.

Mesin hanya membaca (tanpa AI, tanpa kunci API, tanpa render):
  1. ketukan   sound video contoh -> musik.tempo (pembaca presisi yang sama dengan Batch Remix / Beat Spot / Ganti Outfit)
  2. gambar    selisih antar-frame (abu-abu 96x170) + korelasi histogram warna (HSV 32x32)
  3. adegan    bagian DIAM (gambar beku) menutup satu adegan: titik ganti baju = awal diam, ganti footage = akhir diam
  4. gambar_kecil  gambar sebelum/sesudah tiap titik + lembar kontak (~4 gambar per detik) untuk pemeriksa AI di app
Potongan di bagian jalan TIDAK memecah adegan: dicatat sebagai potongan semu (kandidat ragu) untuk diputuskan tim/AI.

Pakai: engine pola <job_dir>   (Python Batch: OpenCV + Pillow + numpy; ffmpeg)

job.json: {mode: "pola", sumber: [{kunci: "$sumber:contoh", path}], pola: {lembar_hz: 2 | 4}}
Hasil: out/pola.json (beatspot-pola-baca/1), out/pola/*.jpg, out/rencana.json. Kode keluar 0 / 2 ditolak / 1 gagal.
"""

from __future__ import annotations

import json
import math
import subprocess
import sys
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np  # noqa: E402

import musik as musik_mod  # noqa: E402
from jalur import buka_video  # noqa: E402
from outfit import FONT, Ditolak, koma, probe, progres, tempo_sah, tolak, tulis_json  # noqa: E402

SCHEMA = "beatspot-pola-baca/1"
VERSI_DETEKSI = 1
GRAY_W, GRAY_H = 96, 170
HIST_W, HIST_H = 48, 85
FPS_MAKS = 60
DURASI_MIN, DURASI_MAKS = 3.0, 60.0
AMBANG_DIAM = 1.0          # d rata-rata selisih mutlak (0-255) di bawah ini = gambar diam
DIAM_MIN_DTK = 0.3         # bagian diam paling sedikit sepanjang ini
BEKU_MEDIAN = 0.3          # tambahan: gambar BEKU sungguhan (foto) hampir 0; kamera lambat (intro) 0,5-0,9 bukan diam
AMBANG_POTONG = 18.0
KALI_MEDIAN = 4.0
LONJAKAN = 1.8             # potongan = lonjakan 1 frame (bukan tanjakan gerak halus): d[i] > 1,8 x tetangga
HIST_POTONG = 0.50
JENDELA_SEMU = 0.15        # potongan semu: dalam (mulai + 0,15 ... ganti - 0,15)
DEKAT_TITIK = 3            # frame: potongan sedekat ini dengan awal/akhir diam = titik itu sendiri
GANDA_D = 0.3              # bingkai ganda (d ~ 0) di tengah gerak = tanda sambungan suntingan
GANDA_TETANGGA = 3.0
JALAN_AKHIR_MIN = 0.5      # sisa jalan sesudah diam terakhir sepanjang ini = adegan tanpa diam
POLA_MAKS_ADEGAN = 15
POLA_MAKS_KETUKAN = 16     # jalan / diam per adegan (sama dengan outfit.baca_pola dan POLA_LIMITS di aplikasi)
TARGET_SISI = 480
LEMBAR_W, LEMBAR_H, LEMBAR_KOLOM, LEMBAR_BARIS = 180, 320, 6, 4


# ------------------------------------------------------------------ ketukan

def baca_ketukan(video: Path) -> tuple[float, list[float]]:
    """(bpm, ketukan detik dari awal video) lewat musik.tempo; tolak bila tidak terbaca."""
    try:
        y = musik_mod._decode(video)
    except subprocess.CalledProcessError:
        raise Ditolak("sound video contoh tidak bisa dibaca")
    if len(y) < musik_mod.WIN + 400 * musik_mod.HOP_PRESISI:
        raise Ditolak("sound video contoh tidak punya ketukan yang terbaca")
    bpm, beats = musik_mod.tempo(y)
    if not tempo_sah(bpm, beats):  # batas yang sama dengan Ganti Outfit (outfit.tempo_sah): 70-170, minimal 8 ketukan
        raise Ditolak("sound video contoh tidak punya ketukan yang terbaca")
    return float(bpm), [float(b) for b in beats]


class Grid:
    """Ketukan sebagai grid seragam (musik.tempo memang menghasilkan grid): indeks 0 = ketukan pertama."""

    def __init__(self, bpm: float, beats: list[float]):
        self.b0 = beats[0]
        self.spb = (beats[-1] - beats[0]) / (len(beats) - 1) if len(beats) > 1 else 60.0 / bpm

    def waktu(self, k: int) -> float:
        return self.b0 + k * self.spb

    def terdekat(self, t: float) -> int:
        return int(round((t - self.b0) / self.spb))

    def terakhir_sampai(self, t: float) -> int:
        return int(math.floor((t - self.b0) / self.spb + 1e-6))


# ------------------------------------------------------------------ selisih antar-frame

def baca_selisih(video: Path) -> dict:
    import cv2
    cap = buka_video(cv2, video)
    if not cap.isOpened():
        raise Ditolak("video contoh tidak bisa dibuka")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 0)
    d: list[float] = []
    hc: list[float] = []
    prev = ph = None
    ukuran = None
    while True:
        ok, f = cap.read()
        if not ok:
            break
        if ukuran is None:
            ukuran = (f.shape[1], f.shape[0])
        g = cv2.cvtColor(cv2.resize(f, (GRAY_W, GRAY_H), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32)
        hsv = cv2.cvtColor(cv2.resize(f, (HIST_W, HIST_H), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2HSV)
        h = cv2.calcHist([hsv], [0, 1], None, [32, 32], [0, 180, 0, 256])
        cv2.normalize(h, h)
        if prev is None:
            d.append(0.0)
            hc.append(1.0)
        else:
            d.append(float(np.abs(g - prev).mean()))
            hc.append(float(cv2.compareHist(ph, h, cv2.HISTCMP_CORREL)))
        prev, ph = g, h
    cap.release()
    if len(d) < 10 or not fps or fps > FPS_MAKS + 0.5:
        raise Ditolak("video contoh terlalu pendek atau kecepatan gambarnya tidak wajar")
    return {"d": d, "hc": hc, "fps": fps, "lebar": ukuran[0], "tinggi": ukuran[1]}


# ------------------------------------------------------------------ diam & potongan

def cari_diam(d: list[float], fps: float, beku: bool) -> list[tuple[int, int]]:
    """Rentang frame [s, e) dengan d < AMBANG_DIAM selama >= DIAM_MIN_DTK. Satu frame berisik (sampai 2x ambang)
    di tengah rentang tidak memutus. beku=True menambah syarat median d <= BEKU_MEDIAN (gambar beku sungguhan)."""
    n = len(d)
    mask = [x < AMBANG_DIAM for x in d]
    for i in range(1, n - 1):
        if not mask[i] and d[i] < 2 * AMBANG_DIAM and mask[i - 1] and mask[i + 1]:
            mask[i] = True
    min_frame = max(2, int(math.ceil(DIAM_MIN_DTK * fps - 1e-9)))
    hasil, s = [], None
    for i in range(n + 1):
        ya = i < n and mask[i]
        if ya and s is None:
            s = i
        elif not ya and s is not None:
            if i - s >= min_frame and (not beku or float(np.median(d[s:i])) <= BEKU_MEDIAN):
                hasil.append((s, i))
            s = None
    return hasil


def cari_potongan(d: list[float], hc: list[float]) -> list[dict]:
    """Potongan = lonjakan selisih 1 frame (d > max(18, 4 x median lokal)) atau korelasi histogram < 0,5.
    Potongan berdekatan (<= 3 frame) digabung, ambil yang terkuat."""
    n = len(d)
    mentah = []
    for i in range(1, n):
        lo, hi = max(1, i - 7), min(n, i + 8)
        tetangga = [d[j] for j in range(lo, hi) if j != i]
        med = float(np.median(tetangga)) if tetangga else 0.0
        lonjakan = d[i] > LONJAKAN * max(d[i - 1], d[i + 1] if i + 1 < n else 0.0)
        if (d[i] > max(AMBANG_POTONG, KALI_MEDIAN * med) and lonjakan) or hc[i] < HIST_POTONG:
            mentah.append(i)
    hasil: list[dict] = []
    for i in mentah:
        if hasil and i - hasil[-1]["frame"] <= 3:
            if d[i] > hasil[-1]["beda"]:
                hasil[-1] = {"frame": i, "beda": d[i], "deteksi": "selisih" if d[i] > AMBANG_POTONG else "histogram"}
            continue
        hasil.append({"frame": i, "beda": d[i], "deteksi": "selisih" if d[i] > AMBANG_POTONG else "histogram"})
    return hasil


def cari_bingkai_ganda(d: list[float], dalam_diam, jauh_dari: list[int]) -> list[dict]:
    """Bingkai kembar (d ~ 0) di tengah gerak = sambungan suntingan tanpa lonjakan (mis. kamera geser):
    kandidat ragu. Titik = frame sesudahnya (gerak berlanjut)."""
    hasil = []
    for i in range(2, len(d) - 2):
        if d[i] < GANDA_D and d[i - 1] > GANDA_TETANGGA and d[i + 1] > GANDA_TETANGGA and not dalam_diam(i):
            if all(abs(i - j) > DEKAT_TITIK for j in jauh_dari):
                hasil.append({"frame": i + 1, "beda": d[i + 1], "deteksi": "bingkai_ganda"})
    return hasil


# ------------------------------------------------------------------ adegan

def susun_adegan(diam: list[tuple[int, int]], potongan: list[dict], d: list[float], fps: float, durasi: float,
                 grid: Grid, peringatan: list[dict]) -> tuple[list[dict], list[dict], list[dict]]:
    """(adegan, titik, potongan_semu). Waktu dalam detik video; ketukan = indeks grid."""
    n = len(d)
    mentah = []
    prev_akhir = 0.0
    for i, (s, e) in enumerate(diam):
        akhir = durasi if e >= n - 1 else e / fps
        if i == len(diam) - 1 and durasi - akhir < JALAN_AKHIR_MIN:
            akhir = durasi  # sisa terlalu pendek untuk adegan sendiri: diam terakhir diperpanjang sampai akhir video (tanpa titik ganti footage)
        mentah.append({"mulai": prev_akhir, "ganti": s / fps, "akhir": akhir, "s": s, "e": e})
        prev_akhir = akhir
    # sisa jalan sesudah diam terakhir yang tidak diikuti diam = adegan tanpa diam
    if durasi - prev_akhir >= JALAN_AKHIR_MIN:
        mentah.append({"mulai": prev_akhir, "ganti": durasi, "akhir": durasi, "s": None, "e": None})
    if len(mentah) > POLA_MAKS_ADEGAN:
        raise Ditolak(f"video contoh punya {len(mentah)} adegan; batas {POLA_MAKS_ADEGAN}. Pilih video yang lebih sederhana atau pola tersimpan")

    # batas dekat titik (awal/akhir diam): potongan di sana = titik itu sendiri
    batas = [x for m in mentah for x in (m["s"], m["e"]) if x is not None]
    def dekat_batas(fr): return any(abs(fr - b) <= DEKAT_TITIK for b in batas)  # noqa: E704
    def dalam_diam(fr): return any(s <= fr < e for s, e in diam)  # noqa: E704

    # ke ketukan (urut, tiap adegan minimal 1 ketukan jalan; diam >= 1 kecuali memang tanpa diam)
    ketukan_mulai = max(0, grid.terdekat(0.0))
    k_terakhir = grid.terakhir_sampai(durasi)
    adegan, semu = [], []
    cur = ketukan_mulai
    for no, m in enumerate(mentah, 1):
        tanpa_diam = m["s"] is None
        akhir_video = m["akhir"] >= durasi - 1e-6
        kg_asli = k_terakhir if tanpa_diam else grid.terdekat(m["ganti"])
        ka_asli = k_terakhir if akhir_video else grid.terdekat(m["akhir"])
        kg = max(kg_asli, cur + 1)
        ka = kg if tanpa_diam else max(ka_asli, kg + 1)
        bulat = kg != kg_asli or (not tanpa_diam and ka != ka_asli)
        if ka > k_terakhir:
            peringatan.append({"jenis": "lewat_akhir", "adegan": no,
                               "teks": f"adegan {no} berakhir di ketukan {ka}, melewati akhir video (ketukan {k_terakhir})"})
        asal_akhir = "akhir_video" if akhir_video else (
            "potongan" if any(abs(p["frame"] - (m["e"] or -99)) <= DEKAT_TITIK for p in potongan) else "diam")
        adegan.append({
            "no": no, "mulai": round(m["mulai"], 2), "ganti": round(m["ganti"], 2), "akhir": round(m["akhir"], 2),
            "ketukan_mulai": cur, "ketukan_ganti": kg, "ketukan_akhir": ka,
            "jalan_ketukan": kg - cur, "diam_ketukan": ka - kg,
            "selisih_ketukan": {"ganti": round(grid.waktu(kg) - m["ganti"], 2), "akhir": round(grid.waktu(ka) - m["akhir"], 2)},
            "sumber_deteksi": {"ganti": "tanpa_diam" if tanpa_diam else "diam", "akhir": asal_akhir},
            "dibulatkan": bool(bulat), "potongan_dalam": [],
        })
        for k_nama, v in (("jalan", kg - cur), ("diam", ka - kg)):
            if v > POLA_MAKS_KETUKAN:  # batas yang sama dengan outfit.baca_pola dan aplikasi (POLA_LIMITS): tolak, jangan tulis pola yang tidak bisa dipakai
                raise Ditolak(f"adegan {no} terlalu panjang ({k_nama} {v} ketukan, batas {POLA_MAKS_KETUKAN}); pilih pola tersimpan")
        cur = ka

    # potongan semu: potongan di bagian jalan (bukan di sekitar titik), ditambah bingkai ganda
    kandidat = [p for p in potongan if not dalam_diam(p["frame"]) and not dekat_batas(p["frame"])]
    ganda = cari_bingkai_ganda(d, dalam_diam, batas + [p["frame"] for p in potongan])
    if len(ganda) > max(3, durasi / 3):  # terlalu rapat = konversi fps, bukan suntingan
        peringatan.append({"jenis": "bingkai_ganda_abaikan", "teks": f"{len(ganda)} bingkai kembar di tengah gerak: dianggap hasil ubah kecepatan gambar, tidak dipakai"})
        ganda = []
    kandidat += ganda
    for p in sorted(kandidat, key=lambda x: x["frame"]):
        t = p["frame"] / fps
        for a in adegan:
            if a["mulai"] + JENDELA_SEMU < t < a["ganti"] - JENDELA_SEMU:
                semu.append({"frame": p["frame"], "detik": round(t, 2), "ketukan": grid.terdekat(t), "adegan": a["no"],
                             "beda": round(p["beda"], 1), "deteksi": p["deteksi"]})
                break
    for i, p in enumerate(semu, 1):
        p["id"] = f"s{i}"
        adegan[p["adegan"] - 1]["potongan_dalam"].append(p["id"])

    titik = []
    gi = fi = 0
    for a, m in zip(adegan, mentah):
        if m["s"] is not None:
            gi += 1
            seg = d[max(0, m["s"] - 3):m["s"] + 2]
            titik.append({"id": f"g{gi}", "jenis": "ganti_baju", "detik": a["ganti"], "ketukan": a["ketukan_ganti"], "adegan": a["no"],
                          "beda": round(max(seg), 1), "frame": m["s"]})
        if m["akhir"] < durasi - 1e-6 and m["e"] is not None:
            fi += 1
            titik.append({"id": f"f{fi}", "jenis": "ganti_footage", "detik": a["akhir"], "ketukan": a["ketukan_akhir"], "adegan": a["no"],
                          "beda": round(d[m["e"]] if m["e"] < n else 0.0, 1), "frame": m["e"]})
    return adegan, titik, semu


# ------------------------------------------------------------------ gambar kecil

def _ukuran(lebar: int, tinggi: int, sisi: int) -> tuple[int, int]:
    k = sisi / max(lebar, tinggi)
    return max(2, int(round(lebar * k / 2) * 2)), max(2, int(round(tinggi * k / 2) * 2))


def _label(im, teks: str, besar: bool = False):
    from PIL import ImageDraw, ImageFont
    dr = ImageDraw.Draw(im)
    f = ImageFont.truetype(FONT, 20 if besar else 16) if FONT else ImageFont.load_default(20 if besar else 16)
    box = dr.textbbox((0, 0), teks, font=f)
    w, h = box[2] - box[0] + 8, box[3] - box[1] + 6
    dr.rectangle((0, 0, w, h), fill=(0, 0, 0))
    dr.text((4, 1), teks, fill=(255, 255, 255), font=f)


def buat_gambar(video: Path, info: dict, adegan: list[dict], titik: list[dict], semu: list[dict], lembar_hz: int,
                out_dir: Path) -> tuple[list[dict], list[str]]:
    """Satu kali baca ulang video: ambil frame yang diperlukan saja (memori kecil), tulis JPEG. Hasil: daftar lembar + file."""
    import cv2
    from PIL import Image
    fps, durasi, n = info["fps"], info["durasi"], info["n_frame"]
    pola_dir = out_dir / "pola"
    pola_dir.mkdir(parents=True, exist_ok=True)
    for lama in pola_dir.glob("*.jpg"):
        lama.unlink()

    def clamp(i): return int(min(max(i, 0), n - 1))  # noqa: E704
    perlu: dict[int, list[tuple]] = {}
    def minta(i, *tag): perlu.setdefault(clamp(i), []).append(tag)  # noqa: E704

    sesudah_fr = int(round(0.10 * fps))
    semua = [(t["id"], t["frame"], t["jenis"] == "ganti_baju") for t in titik] + [(s["id"], s["frame"], False) for s in semu]
    for tid, fr, ganti_baju in semua:
        minta(fr - (4 if ganti_baju else 1), "titik", tid, "sebelum")
        minta(fr + sesudah_fr, "titik", tid, "sesudah")
    waktu_lembar = []
    n_lembar_tile = int(math.ceil(durasi * lembar_hz - 1e-9))
    for k in range(n_lembar_tile):
        waktu_lembar.append(k / lembar_hz)
        minta(int(round(k / lembar_hz * fps)), "lembar", k)
    tengah = (adegan[0]["ganti"] + adegan[0]["akhir"]) / 2 if adegan and adegan[0]["diam_ketukan"] else durasi / 2
    minta(int(round(tengah * fps)), "sampul")

    kecil: dict[tuple, Image.Image] = {}
    cap = buka_video(cv2, video)
    maks = max(perlu)
    for i in range(maks + 1):
        ok, f = cap.read()
        if not ok:
            break
        if i not in perlu:
            continue
        rgb = Image.fromarray(cv2.cvtColor(f, cv2.COLOR_BGR2RGB))
        for tag in perlu[i]:
            if tag[0] in ("titik", "sampul"):
                tw, th = _ukuran(rgb.width, rgb.height, TARGET_SISI)
                kecil[tag] = rgb.resize((tw, th), Image.LANCZOS)
            else:
                kecil[tag] = rgb.resize((LEMBAR_W, LEMBAR_H), Image.LANCZOS)
    cap.release()

    berkas = []
    def simpan(im, nama):  # noqa: E306
        im.save(pola_dir / nama, "JPEG", quality=85)
        berkas.append(f"pola/{nama}")

    for tid, _fr, _g in semua:
        for sisi in ("sebelum", "sesudah"):
            im = kecil.get(("titik", tid, sisi))
            if im is None:
                raise RuntimeError(f"frame untuk titik {tid} tidak terbaca")
            simpan(im, f"titik_{tid}_{sisi}.jpg")
    if ("sampul",) in kecil:
        simpan(kecil[("sampul",)], "sampul.jpg")

    per = LEMBAR_KOLOM * LEMBAR_BARIS
    lembar = []
    for a in range(0, n_lembar_tile, per):
        kanvas = Image.new("RGB", (LEMBAR_W * LEMBAR_KOLOM, LEMBAR_H * LEMBAR_BARIS), (20, 20, 20))
        akhir_tile = min(a + per, n_lembar_tile)
        for k in range(a, akhir_tile):
            tile = kecil.get(("lembar", k))
            if tile is None:
                continue
            tile = tile.copy()
            _label(tile, koma(waktu_lembar[k], 2))
            j = k - a
            kanvas.paste(tile, ((j % LEMBAR_KOLOM) * LEMBAR_W, (j // LEMBAR_KOLOM) * LEMBAR_H))
        nama = f"lembar_{a // per + 1:02d}.jpg"
        simpan(kanvas, nama)
        lembar.append({"file": f"pola/{nama}", "dari": round(waktu_lembar[a], 2), "sampai": round(min(waktu_lembar[akhir_tile - 1] + 1 / lembar_hz, durasi), 2),
                       "hz": lembar_hz, "kolom": LEMBAR_KOLOM, "baris": LEMBAR_BARIS})

    # lembar_titik: pasangan sebelum/sesudah semua titik (sistem + potongan semu), 3 pasangan per baris
    pasang = [(tid, t) for tid, t in ((x["id"], x["detik"]) for x in titik + semu)]
    kol = 3
    baris = int(math.ceil(len(pasang) / kol)) or 1
    cw, ch = LEMBAR_W, LEMBAR_H
    kanvas = Image.new("RGB", (cw * 2 * kol, ch * baris), (20, 20, 20))
    for j, (tid, t) in enumerate(pasang):
        x0, y0 = (j % kol) * cw * 2, (j // kol) * ch
        for q, sisi in enumerate(("sebelum", "sesudah")):
            im = kecil[("titik", tid, sisi)].resize((cw, ch), Image.LANCZOS)
            if q == 0:
                _label(im, f"{tid} {koma(t, 2)}")
            kanvas.paste(im, (x0 + q * cw, y0))
    simpan(kanvas, "lembar_titik.jpg")
    return lembar, berkas


# ------------------------------------------------------------------ job

def baca_job(job_dir: Path) -> tuple[dict, Path, Path, int]:
    jp = job_dir / "job.json"
    if not jp.exists():
        raise Ditolak("job.json tidak ada")
    job = json.loads(jp.read_text(encoding="utf-8"))
    if job.get("mode") != "pola":
        raise Ditolak("job.json bukan mode pola")
    sumber = job.get("sumber") or []
    if len(sumber) != 1 or sumber[0].get("kunci") != "$sumber:contoh":
        raise Ditolak("mode pola butuh tepat 1 sumber: $sumber:contoh (video contoh)")
    video = Path(sumber[0].get("path") or "")
    if not video.is_file():
        raise Ditolak("video contoh tidak ditemukan")
    hz = (job.get("pola") or {}).get("lembar_hz", 4)
    if hz not in (2, 4):
        raise Ditolak("pola.lembar_hz harus 2 atau 4")
    return job, video, job_dir / "out", hz


def ada_audio(video: Path) -> bool:
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type", "-of", "csv=p=0", str(video)],
                       capture_output=True, text=True, stdin=subprocess.DEVNULL)
    return r.returncode == 0 and "audio" in r.stdout


def jalankan(job_dir: Path) -> int:
    job, video, out, hz = baca_job(job_dir)
    out.mkdir(parents=True, exist_ok=True)
    progres("cek_input", 3, "memeriksa video contoh")
    pr = probe(video)
    durasi = pr["durasi"]
    if not (DURASI_MIN <= durasi <= DURASI_MAKS):
        raise Ditolak(f"video contoh {koma(durasi)} dtk: harus {DURASI_MIN:.0f}-{DURASI_MAKS:.0f} dtk")
    if not ada_audio(video):
        raise Ditolak("video contoh tidak ada suaranya (sound dipakai untuk membaca ketukan)")

    progres("ketukan", 10, "membaca ketukan sound")
    bpm, beats = baca_ketukan(video)
    grid = Grid(bpm, beats)

    progres("gambar", 25, "membaca selisih antar-frame")
    sel = baca_selisih(video)
    d, hc, fps = sel["d"], sel["hc"], sel["fps"]
    n = len(d)
    if abs(durasi - n / fps) > 0.5:
        durasi = n / fps  # metadata durasi meleset dari jumlah frame: pakai yang terbaca
    peringatan: list[dict] = []

    progres("adegan", 60, "mencari bagian diam dan titik ganti")
    diam = cari_diam(d, fps, beku=True)
    if not diam:
        diam = cari_diam(d, fps, beku=False)
        if diam:
            peringatan.append({"jenis": "diam_longgar", "teks": "tidak ada gambar beku sungguhan; memakai bagian yang hampir diam (cek hasilnya)"})
    if not diam:
        raise Ditolak("video contoh tidak punya bagian diam (gambar beku); pilih pola tersimpan")
    potongan = cari_potongan(d, hc)
    adegan, titik, semu = susun_adegan(diam, potongan, d, fps, durasi, grid, peringatan)
    # bagian hampir diam yang bukan beku sungguhan (intro lambat): beri tahu supaya terlihat, bukan diam-diam
    longgar = [r for r in cari_diam(d, fps, beku=False) if r not in diam and not any(s <= r[0] < e for s, e in diam)]
    for s, e in longgar:
        peringatan.append({"jenis": "diam_lembut", "dari": round(s / fps, 2), "sampai": round(e / fps, 2),
                           "teks": f"{koma(s / fps, 2)}-{koma(e / fps, 2)} dtk hampir diam tapi bukan gambar beku: tidak dihitung sebagai ganti baju"})

    progres("gambar_kecil", 75, "menyimpan gambar kecil untuk pemeriksa")
    info = {"fps": fps, "durasi": durasi, "n_frame": n}
    lembar, _ = buat_gambar(video, info, adegan, titik, semu, hz, out)
    for t in titik + semu:
        t["gambar"] = {"sebelum": f"pola/titik_{t['id']}_sebelum.jpg", "sesudah": f"pola/titik_{t['id']}_sesudah.jpg"}
        t["detik"] = round(t["detik"], 2)
        t.pop("frame", None)

    ketukan = [round(grid.waktu(k), 3) for k in range(0, grid.terakhir_sampai(durasi) + 1)]
    hasil = {
        "schema": SCHEMA, "versi_deteksi": VERSI_DETEKSI, "job_id": job.get("job_id"),
        "video": {"durasi": round(durasi, 2), "fps": round(fps, 2), "lebar": sel["lebar"], "tinggi": sel["tinggi"]},
        "tempo": {"bpm": round(bpm, 2), "detik_per_ketukan": round(grid.spb, 4), "ketukan_pertama": round(grid.b0, 3), "ketukan": ketukan},
        "ketukan_mulai": adegan[0]["ketukan_mulai"], "ketukan_akhir": adegan[-1]["ketukan_akhir"],
        "adegan": adegan, "titik": titik, "potongan_semu": semu,
        "diam": [{"dari": round(s / fps, 2), "sampai": adegan[i]["akhir"]} for i, (s, _e) in enumerate(diam)],  # sampai = akhir adegan yang dipakai (diam terakhir bisa diperpanjang)
        "lembar": lembar, "peringatan": peringatan,
    }
    tulis_json(out / "pola.json", hasil)
    tulis_json(out / "rencana.json", {"schema": "engine-rencana/1", "status": "siap", "peringatan": peringatan,
                                      "pola": {"adegan": len(adegan), "bpm": round(bpm, 2)}})
    progres("selesai", 100, f"{len(adegan)} adegan · {koma(bpm)} ketukan per menit · {len(semu)} potongan ragu")
    return 0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    job_dir = Path(sys.argv[1])
    try:
        sys.exit(jalankan(job_dir))
    except Ditolak as e:
        sys.exit(tolak(job_dir / "out", str(e)))
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        sys.exit(1)


if __name__ == "__main__":
    main()
