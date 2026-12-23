"""Y2 Shot Library (Batch Remix): potong tiap footage jadi shot pendek + label otomatis.

Pakai (dari D:\\VIBECODING\\remotion, Python Batch Remix punya OpenCV):
  <TOOLS>\\demucs-venv\\Scripts\\python pipeline\\batch\\shotlib.py 2026-11-13_video-winning

Butuh hasil pipeline/pisah.py: konten/2-dipisah/<batch>/video-bisu/ dan vokal/.
Menulis konten/2-dipisah/<batch>/shots.json + thumb/<footage>__NN.jpg (1 frame tengah tiap shot, 270x480). Label dibuat dengan aturan (tanpa AI) dan boleh
dikoreksi tim: shot yang punya "koreksi": {...} di shots.json lama dipertahankan saat dijalankan ulang.

Label per shot:
  framing      closeup_produk (tanpa wajah) | wajah_dekat | medium | full_body
  wajah_bicara wajah kreator terlihat + ia sedang bicara -> dipakai hanya tersinkron dengan VO-nya sendiri
  teks_bawaan  ada teks tertanam (bukan watermark) -> perlu blur / dihindari
  buram        gambar blur karena gerak
  tag          topik dari ucapan kreator di detik itu (anti_kusut, bahan, high_waist, ...)
  wajah_tengah [cx, cy] pusat wajah (median, pecahan frame); tidak ada bila tanpa wajah / library lama
  potong_awal, potong_akhir  "adegan" | "pecah" | "tepi": jenis batas shot (margin aman b-roll di matcher)
Per footage: watermark TikTok (kiri sebelum detik pindah, kanan bawah sesudahnya) + footer.
  watermark.akun            @akun yang terbaca OCR (petunjuk pemilik footage)
  watermark.logo_tanpa_akun logo TikTok terdeteksi tapi nama akun TIDAK terbaca: pemilik tidak bisa dipastikan (audit A5),
                            perencana/app menampilkannya sebagai peringatan "logo akun tidak terbaca"

Tahan terputus + hemat beban (audit A10/A11): shots.json disimpan SEGERA setelah tiap video selesai (lewat nama sementara
lalu ganti nama); `--lanjut` hanya menganalisa video yang belum ada di shots.json; cek beku hanya untuk video yang baru
dianalisa; video rusak dilewati dan dilaporkan; `--jsonl` menulis kemajuan per video (JSON per baris) di stdout.
Semua kerja berat maks 2 thread + prioritas Idle (jalur.batasi_beban): OpenCV, OCR, Whisper, ffmpeg.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path

import cv2
import numpy as np

from common import topik_dari  # noqa: E402
from jalur import (DATA, KONTEN, MAIN_PY, PEKERJA_MAKS, ROOT, batasi_beban, buka_video, kw_proses_ringan,  # noqa: E402
                   relatif, tulis_atomik)  # (R20: ROOT = kode, DATA = data)
SAMPLE_FPS = 5
MAX_SHOT = 3.0  # detik; shot panjang dipecah supaya label tetap lokal
MIN_SHOT = 0.6
WAJAH_KECIL = 0.07  # tinggi wajah < 7% frame: bibir tidak terbaca, aman dipakai lintas kreator
AW, AH = 288, 512  # resolusi analisis
THUMB_W = 270  # lebar thumbnail shot (tinggi ikut rasio sumber)
# Teks latar (judul buku di rak, poster): tinggi kotak < 2,5% frame, atau diam di banyak shot pada footage satu take.
# Caption tertanam selalu lebih besar. Teks latar tetap dicatat (dan di-blur) tapi tidak membuat shot "teks_bawaan".
TEKS_KECIL = 0.025

# Kotak watermark TikTok & footer (pecahan lebar/tinggi), diukur dari batch 2026-11-13.
WM_KIRI = (0.0, 0.425, 0.34, 0.55)
WM_KANAN = (0.66, 0.655, 1.0, 0.795)
FOOTER = (0.0, 0.93, 1.0, 0.985)



def box_px(box, w, h):
    x0, y0, x1, y1 = box
    return int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h)


def bright_frac(gray, box):
    x0, y0, x1, y1 = box_px(box, gray.shape[1], gray.shape[0])
    return float((gray[y0:y1, x0:x1] > 235).mean())




def analyse_video(path: Path):
    cv2.setNumThreads(PEKERJA_MAKS)  # deteksi wajah/orang (Haar, HOG) memakai semua inti kalau tidak dibatasi
    cap = buka_video(cv2, path)
    if not cap.isOpened():
        raise ValueError("video tidak bisa dibuka")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    step = max(1, round(fps / SAMPLE_FPS))
    cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    hog = cv2.HOGDescriptor()
    hog.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())
    rows, prev_hist, prev_mouth = [], None, None
    pos = 0  # dibaca berurutan: melompat per sampel mendekode ulang dari keyframe terdekat tiap kali (sangat lambat)
    for i in range(0, n, step):
        while pos < i and cap.grab():
            pos += 1
        ok, frame = cap.read() if pos == i else (False, None)
        pos += 1
        if not ok:
            break
        small = cv2.resize(frame, (AW, AH))
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
        hist = cv2.calcHist([hsv], [0, 1], None, [32, 32], [0, 180, 0, 256])
        cv2.normalize(hist, hist)
        diff = 0.0 if prev_hist is None else float(cv2.compareHist(prev_hist, hist, cv2.HISTCMP_BHATTACHARYYA))
        prev_hist = hist
        faces = cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=7, minSize=(14, 14))
        # Wajah hanya di 60% atas frame (tangan/kain di bawah sering salah terbaca wajah).
        faces = [f for f in faces if (f[1] + f[3] / 2) / AH < 0.6]
        face = max(faces, key=lambda f: f[3]) if len(faces) else None
        # Gerak mulut: beda piksel area mulut antar sampel -> membedakan bicara vs pose diam.
        mulut, mouth = None, None
        if face is not None:
            x, y, w, h = face
            crop = gray[y + int(0.65 * h): y + int(0.95 * h), x + int(0.25 * w): x + int(0.75 * w)]
            if crop.size:
                mouth = (cv2.resize(crop, (24, 12)).astype(np.float32), x + w / 2, w)
                if prev_mouth is not None and abs(prev_mouth[1] - mouth[1]) < 0.3 * w and abs(prev_mouth[2] - w) < 0.25 * w:
                    a, b = prev_mouth[0], mouth[0]
                    mulut = float(np.abs((a - a.mean()) - (b - b.mean())).mean())
        prev_mouth = mouth
        full = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        rows.append({
            "t": i / fps,
            "diff": diff,
            "face_h": float(face[3] / AH) if face is not None else 0.0,
            "face_top": float(face[1] / AH) if face is not None else None,
            # Pusat wajah (pecahan frame): titik zoom/jangkar di mesin (KONTRAK: shot.wajah_tengah). Murah: wajah
            # sudah dideteksi di sini, tidak ada analisa tambahan.
            "face_cx": float((face[0] + face[2] / 2) / AW) if face is not None else None,
            "face_cy": float((face[1] + face[3] / 2) / AH) if face is not None else None,
            "mulut": mulut,
            "wm_kiri": bright_frac(full, WM_KIRI),
            "wm_kanan": bright_frac(full, WM_KANAN),
            "footer": bright_frac(full, FOOTER),
            "tajam": float(cv2.Laplacian(gray, cv2.CV_64F).var()),
            # Ada orang (badan utuh HOG atau wajah): untuk footage satu take, bagian tanpa orang tidak dipakai.
            "orang": bool(face is not None) or any(h > 0.3 * AH for (_, _, _, h) in
                                                  hog.detectMultiScale(gray, winStride=(8, 8), scale=1.05)[0]),
        })
    cap.release()
    return rows, n / fps


def watermark_info(rows, paksa_tiktok=False):
    """Watermark TikTok: kiri di awal, pindah ke kanan bawah. Cari detik pindahnya."""
    kiri = np.array([r["wm_kiri"] for r in rows])
    kanan = np.array([r["wm_kanan"] for r in rows])
    t = np.array([r["t"] for r in rows])
    early, late = t < 4.5, t > 6
    # Watermark pindah posisi: kotak kiri terang di awal lalu redup, kotak kanan sebaliknya.
    # Dibandingkan awal vs akhir supaya latar terang tidak terbaca sebagai watermark.
    ada = bool(early.any() and late.any()
               and kiri[early].mean() - kiri[late].mean() > 0.015
               and kanan[late].mean() - kanan[early].mean() > 0.015)
    pindah = 5.0
    if ada:
        lo_k, hi_k = kiri[late].mean(), kiri[early].mean()
        for i in range(1, len(rows)):
            if t[i] > 2 and kiri[i] < (lo_k + hi_k) / 2:
                pindah = round(float(t[i]), 1)
                break
    footer = bool(np.median([r["footer"] for r in rows]) > 0.02)
    if paksa_tiktok:  # unduhan TikTok: deteksi bisa gagal di latar terang/watermark tipis
        ada, footer = True, True
    return {
        "tiktok": ada,
        "pindah_detik": pindah,
        "kotak_awal": WM_KIRI,
        "kotak_akhir": WM_KANAN,
        "footer": footer,
        "kotak_footer": FOOTER,
    }


def ada_orang(rows):
    """Kehadiran orang per sampel, dihaluskan (mayoritas 5 sampel) supaya tidak berkedip."""
    raw = [r["orang"] for r in rows]
    return [sum(raw[max(0, i - 2): i + 3]) * 2 > len(raw[max(0, i - 2): i + 3]) for i in range(len(raw))]


def cut_shots_jenis(rows, dur, pakai_orang=False):
    """Seperti cut_shots, plus jenis batas awal/akhir tiap shot: "adegan" (potongan adegan nyata, terdeteksi di
    sampel 5 fps -> bisa terlambat <= 0,2 dtk, jadi beberapa frame adegan tetangga ikut), "pecah" (shot panjang
    dipecah MAX_SHOT, gambarnya menyambung) atau "tepi" (awal/akhir file). Matcher memakai ini untuk margin aman."""
    cuts = [0.0] + [r["t"] for r in rows if r["diff"] > 0.35] + [dur]
    if pakai_orang:  # potong juga saat orang masuk/keluar frame (kamera diam)
        hadir = ada_orang(rows)
        cuts += [rows[i]["t"] for i in range(1, len(rows)) if hadir[i] != hadir[i - 1]]
        cuts = sorted(set(cuts))
    shots = []  # [a, b, jenis_awal, jenis_akhir]
    for a, b in zip(cuts, cuts[1:]):
        if b - a < MIN_SHOT and shots:
            shots[-1] = [shots[-1][0], b, shots[-1][2], "adegan"]
            continue
        k = max(1, int(np.ceil((b - a) / MAX_SHOT)))
        for j in range(k):
            shots.append([a + (b - a) * j / k, a + (b - a) * (j + 1) / k,
                          "adegan" if j == 0 else "pecah", "adegan" if j == k - 1 else "pecah"])
    for s in shots:
        if s[0] <= 1e-6:
            s[2] = "tepi"
        if s[1] >= dur - 1e-6:
            s[3] = "tepi"
    return [(round(a, 2), round(b, 2), ja, jb) for a, b, ja, jb in shots if b - a >= 0.3]


def cut_shots(rows, dur, pakai_orang=False):
    return [(a, b) for a, b, _, _ in cut_shots_jenis(rows, dur, pakai_orang)]


_OCR = None


def _buat_ocr(RapidOCR):
    """RapidOCR dengan sesi ONNX dibatasi PEKERJA_MAKS thread (bawaannya semua inti)."""
    try:
        return RapidOCR(det_limit_side_len=1600, intra_op_num_threads=PEKERJA_MAKS, inter_op_num_threads=1)
    except Exception:  # noqa: BLE001 - versi RapidOCR lain tanpa opsi thread
        return RapidOCR(det_limit_side_len=1600)


def ocr_frame(frame) -> list[dict]:
    """Teks di frame (RapidOCR, model ONNX bawaan paket). Kotak dalam pecahan frame."""
    global _OCR
    if _OCR is None:
        from rapidocr_onnxruntime import RapidOCR
        # Batas sisi deteksi dinaikkan: footage 4K (mis. DJI 1728x3072) diperkecil ke 736 px secara default,
        # tulisan kecil di latar (VOGUE di rak) jadi terlewat.
        _OCR = _buat_ocr(RapidOCR)
    h, w = frame.shape[:2]
    res, _ = _OCR(frame, use_det=True, use_cls=False, use_rec=True)
    out = []
    for box, teks, conf in res or []:
        xs, ys = [p[0] for p in box], [p[1] for p in box]
        if float(conf) < 0.6:
            continue
        out.append({"teks": teks, "kotak": [round(min(xs) / w, 3), round(min(ys) / h, 3),
                                            round((max(xs) - min(xs)) / w, 3), round((max(ys) - min(ys)) / h, 3)]})
    return out


def _di_kotak(k, box, pad=0.03):
    cx, cy = k[0] + k[2] / 2, k[1] + k[3] / 2
    return box[0] - pad <= cx <= box[2] + pad and box[1] - pad <= cy <= box[3] + pad


def pilah_teks(items):
    """Pisahkan watermark TikTok (logo + @akun), footer hak cipta, dan teks bawaan lain."""
    wm, footer, lain = [], [], []
    for it in items:
        t = it["teks"].strip()
        low = t.lower().replace(" ", "")
        if sum(ch.isalnum() for ch in t) < 2:
            continue  # sampah OCR
        k = it["kotak"]
        # Watermark TikTok = logo "TikTok" atau nama akun. Posisi saja tidak cukup: buku/poster di latar
        # (mis. "OCULUS" di rak footage DJI) bisa kebetulan ada di area watermark.
        mirip_akun = bool(re.fullmatch(r"@?[\w.]{4,}", t)) and ("_" in t or "." in t or t.startswith("@"))
        di_area = _di_kotak(k, WM_KIRI) or _di_kotak(k, WM_KANAN)
        if ("tik" in low and len(low) <= 8) or t.startswith("@") or (di_area and mirip_akun):
            wm.append(it)
        elif "unauthor" in low or "prohibit" in low or k[1] > 0.92:
            footer.append(it)
        else:
            lain.append(it)
    return wm, footer, lain


def _iou(a, b):
    ax0, ay0, aw, ah = a
    bx0, by0, bw, bh = b
    ix = max(0.0, min(ax0 + aw, bx0 + bw) - max(ax0, bx0))
    iy = max(0.0, min(ay0 + ah, by0 + bh) - max(ay0, by0))
    inter = ix * iy
    return inter / max(aw * ah + bw * bh - inter, 1e-9)


def _dekat(a, b, pad=0.012):
    """Dua kotak bersentuhan/tumpang tindih (dengan sedikit kelonggaran)."""
    return not (a[0] + a[2] + pad < b[0] or b[0] + b[2] + pad < a[0] or a[1] + a[3] + pad < b[1] or b[1] + b[3] + pad < a[1])


def gabung_kotak(lst: list[dict]) -> list[dict]:
    """Kotak teks yang bersentuhan digabung jadi satu (hemat jatah 8 area blur Motion Studio)."""
    out = [dict(t) for t in lst]
    berubah = True
    while berubah:
        berubah = False
        for i in range(len(out)):
            for j in range(i + 1, len(out)):
                a, b = out[i]["kotak"], out[j]["kotak"]
                if _dekat(a, b):
                    x0, y0 = min(a[0], b[0]), min(a[1], b[1])
                    x1, y1 = max(a[0] + a[2], b[0] + b[2]), max(a[1] + a[3], b[1] + b[3])
                    out[i] = {**out[i], "teks": out[i]["teks"] + " " + out[j]["teks"],
                              "statis": bool(out[i].get("statis") and out[j].get("statis")),
                              "kotak": [round(x0, 3), round(y0, 3), round(x1 - x0, 3), round(y1 - y0, 3)]}
                    out.pop(j)
                    berubah = True
                    break
            if berubah:
                break
    return out


def teks_statis(per_shot: list[list[dict]], ambang: float = 0.2, min_shot: int | None = None) -> list[dict]:
    """Kotak teks yang posisinya sama di >= ambang bagian shot (kamera diam, tulisan di latar)."""
    kelompok = []  # [kotak wakil, jumlah shot]
    for lst in per_shot:
        sudah = set()
        for t in lst:
            for i, g in enumerate(kelompok):
                if i not in sudah and _dekat(g[0]["kotak"], t["kotak"], 0.0):
                    g[1] += 1
                    sudah.add(i)
                    break
            else:
                kelompok.append([t, 1])
                sudah.add(len(kelompok) - 1)
    n = max(len(per_shot), 1)
    batas = min_shot if min_shot is not None else ambang * n
    return [dict(g[0], statis=True) for g in kelompok if n >= 3 and g[1] >= batas]


def ocr_shot(cap, a, b, fps):
    items = []
    for f in (0.3, 0.75):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int((a + (b - a) * f) * fps))
        ok, frame = cap.read()
        if ok:
            items += ocr_frame(frame)
    return items


def words_in(words, a, b):
    return [w for w in words if w["startMs"] / 1000 < b and w["endMs"] / 1000 > a]


def is_latar(t: dict, satu_take: bool) -> bool:
    """Teks latar: kecil, atau diam lintas shot di footage satu take (tanpa potongan = tidak ada caption edit)."""
    return t["kotak"][3] < TEKS_KECIL or bool(satu_take and t.get("statis"))


def label_shot(rows, words, a, b, teks_lain, cek_kosong=False):
    rs = [r for r in rows if a <= r["t"] < b] or [min(rows, key=lambda r: abs(r["t"] - a))]
    fh = [r["face_h"] for r in rs]
    face_ratio = float(np.mean([h > 0 for h in fh]))
    face_h = float(np.median([h for h in fh if h > 0])) if face_ratio > 0 else 0.0
    if face_ratio < 0.25:
        framing = "closeup_produk"
    elif face_h > 0.14:
        framing = "wajah_dekat"
    elif face_h < 0.07:
        framing = "full_body"
    else:
        framing = "medium"
    mv = [r["mulut"] for r in rs if r["mulut"] is not None]
    mulut = round(float(np.mean(mv)), 2) if mv else None
    ws = words_in(words, a, b)
    spoken = sum(min(w["endMs"] / 1000, b) - max(w["startMs"] / 1000, a) for w in ws)
    bicara = round(min(1.0, spoken / max(b - a, 1e-6)), 2)
    text = " ".join(w["text"] for w in ws)
    tags = topik_dari(text)
    cx = [r["face_cx"] for r in rs if r.get("face_cx") is not None]
    cy = [r["face_cy"] for r in rs if r.get("face_cy") is not None]
    tengah = {"wajah_tengah": [round(float(np.median(cx)), 3), round(float(np.median(cy)), 3)]} if cx and cy else {}
    return {
        "framing": framing,
        "wajah": {"rasio": round(face_ratio, 2), "tinggi": round(face_h, 3),
                  "atas": round(float(np.median([r["face_top"] for r in rs if r["face_top"] is not None])), 3) if face_ratio > 0 else None},
        "bicara": bicara,
        "gerak_mulut": mulut,
        # gerak_mulut hanya info: diuji 13 Nov, pose diam & bicara nilainya mirip (gerak kepala ikut terbaca).
        # Jadi aturannya konservatif: wajah cukup besar + ada ucapan = dianggap bicara.
        "wajah_bicara": bool(face_ratio >= 0.4 and face_h >= WAJAH_KECIL and bicara >= 0.4),
        # teks_bawaan = caption/teks tertanam (shot dihindari kalau hak pakai belum jelas); teks_latar = info saja.
        "teks_bawaan": any(not is_latar(t, cek_kosong) for t in teks_lain),
        "teks_latar": any(is_latar(t, cek_kosong) for t in teks_lain),
        "teks": [{"teks": t["teks"], "kotak": t["kotak"], "latar": is_latar(t, cek_kosong)} for t in teks_lain],
        "buram": bool(np.median([r["tajam"] for r in rs]) < 40),
        "kosong": bool(cek_kosong and np.mean([r.get("hadir", True) for r in rs]) < 0.5),
        "tag": tags,
        "ucapan": text,
        **tengah,
    }


def thumb_id(sid: str) -> str:
    """Nama file thumbnail aman untuk URL: '#' di id shot diganti '__'."""
    return sid.replace("#", "__")


def tulis_thumbs(video: Path, shots: list, thumb_dir: Path, timpa: bool = False) -> dict:
    """Satu JPG per shot dari frame tengahnya. File yang sudah ada tidak dibuat ulang, KECUALI timpa=True (analisa ulang:
    potongan bisa bergeser, jadi gambar kecil lama bukan lagi milik shot dengan nomor itu). Ditulis lewat nama sementara."""
    thumb_dir.mkdir(exist_ok=True)
    cap = buka_video(cv2, video)
    hasil = {}
    for sid, a, b in shots:
        out = thumb_dir / f"{thumb_id(sid)}.jpg"
        if timpa or not out.exists():
            cap.set(cv2.CAP_PROP_POS_MSEC, (a + b) / 2 * 1000)
            ok, fr = cap.read()
            if not ok:
                out.unlink(missing_ok=True)
                continue
            h, w = fr.shape[:2]
            fr = cv2.resize(fr, (THUMB_W, int(round(h * THUMB_W / w))), interpolation=cv2.INTER_AREA)
            tmp = out.with_name(out.stem + ".tmp.jpg")
            cv2.imwrite(str(tmp), fr, [cv2.IMWRITE_JPEG_QUALITY, 82])
            os.replace(tmp, out)
        hasil[sid] = relatif(out)  # relatif ke root mesin, '/' (portabel Windows/Linux; app menggabung dengan root)
    cap.release()
    return hasil


def hapus_thumbs(thumb_dir: Path, footage: str, kecuali: set[str] | None = None) -> None:
    """Buang gambar kecil footage ini (dan sisa .tmp), kecuali yang namanya ada di `kecuali`."""
    pola = re.compile(rf"^{re.escape(footage)}__\d+(\.tmp)?\.jpg$")
    if thumb_dir.is_dir():
        for f in thumb_dir.iterdir():
            if pola.match(f.name) and f.name not in (kecuali or set()):
                f.unlink(missing_ok=True)


def cocokkan_koreksi(shot_lama: list[dict], rentang_baru: list[tuple[float, float]], ambang: float = 0.5) -> dict[int, dict]:
    """Koreksi tim dari shot LAMA yang punya `koreksi`, dipasang ke shot BARU berdasarkan rentang waktu (bukan nomor urut):
    shot lama dan baru dicocokkan bila tumpang tindihnya >= `ambang` dari shot yang lebih pendek. Satu koreksi hanya
    dipakai sekali (shot baru dengan tumpang tindih terbesar). Kembalikan {indeks shot baru: koreksi}."""
    hasil, terpakai = {}, set()
    pasangan = []
    for i, (a, b) in enumerate(rentang_baru):
        for j, o in enumerate(shot_lama):
            if not o.get("koreksi"):
                continue
            tumpang = min(b, o["sampai"]) - max(a, o["dari"])
            pendek = min(b - a, o["sampai"] - o["dari"])
            if pendek > 0 and tumpang / pendek >= ambang:
                pasangan.append((tumpang, i, j))
    for tumpang, i, j in sorted(pasangan, reverse=True):
        if i not in hasil and j not in terpakai:
            hasil[i] = shot_lama[j]["koreksi"]
            terpakai.add(j)
    return hasil


# Brand Kit untuk kosakata Whisper (multi-brand, venus 16 Nov): job pisah memberi brand_kit.json job-nya lewat
# --brandkit; tanpa itu (CLI lama) = brandkit/aysilla.json di folder kode.
BRANDKIT = ROOT / "brandkit" / "aysilla.json"


def transkrip_utuh(p: Path) -> bool:
    try:
        return isinstance(json.loads(p.read_text(encoding="utf-8")).get("words"), list)
    except (OSError, ValueError, AttributeError):
        return False


def ensure_transcript(batch_dir: Path, name: str) -> Path:
    out = batch_dir / "transkrip" / f"{name}.json"
    if not out.exists() or not transkrip_utuh(out):  # berkas setengah jadi (proses terputus) dibuat ulang
        out.parent.mkdir(exist_ok=True)
        vokal = batch_dir / "vokal" / f"{name}.wav"
        print(f"  transkrip {name} ...", file=sys.stderr)
        tmp = out.with_name(out.stem + ".tmp.json")
        subprocess.run([str(MAIN_PY), str(ROOT / "pipeline" / "transcribe.py"), str(vokal), str(tmp),
                        "--brandkit", str(BRANDKIT), "--gaya", "vo"],
                       check=True, stdout=subprocess.DEVNULL, cwd=DATA, **kw_proses_ringan())
        os.replace(tmp, out)
    return out


def analisa_footage(v: Path, batch_dir: Path, lib: dict, old_shots: list[dict], tiktok: bool) -> list[dict]:
    """Analisa SATU video bisu, isi lib["footage"][nama] dan kembalikan shot barunya (belum dimasukkan ke lib["shots"])."""
    name = v.stem
    has_vokal = (batch_dir / "vokal" / f"{name}.wav").exists()
    words = []
    if has_vokal:
        tr = json.loads(ensure_transcript(batch_dir, name).read_text(encoding="utf-8"))
        words = tr["words"]
    rows, dur = analyse_video(v)
    if not rows:
        raise ValueError("tidak ada gambar yang bisa dibaca")
    satu_take = not any(r["diff"] > 0.35 for r in rows)
    for r, h in zip(rows, ada_orang(rows)):
        r["hadir"] = h
    shots_j = cut_shots_jenis(rows, dur, pakai_orang=satu_take)
    shots = [(a, b) for a, b, _, _ in shots_j]
    cap = buka_video(cv2, v)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    ocr_per_shot, akun, ada_logo, ada_footer = [], Counter(), False, False
    for a, b in shots:
        wm, footer, lain = pilah_teks(ocr_shot(cap, a, b, fps))
        # OCR kadang membaca "_" sebagai spasi: "@aysilla factory" -> "@aysilla_factory".
        akun.update(x["teks"].strip().replace(" ", "_") for x in wm if x["teks"].strip().startswith("@"))
        ada_logo |= bool(wm)
        ada_footer |= bool(footer)
        # Teks sama yang terbaca di 2 frame cukup dicatat sekali.
        uniq = {}
        for x in lain:
            uniq.setdefault(x["teks"].lower(), x)
        ocr_per_shot.append(list(uniq.values()))
    cap.release()
    # Tulisan latar yang diam (rak, poster) muncul di banyak shot tapi kadang tertutup model di frame contoh.
    # Kotak yang terbaca di >= 30% shot ditambahkan ke semua shot footage ini supaya blur-nya konsisten.
    # Satu take tanpa potongan adegan (kamera diam, mis. DJI try-on): tulisan yang terbaca di >= 2 shot
    # sudah pasti tulisan latar. Footage berpotongan (TikTok) pakai ambang 20% supaya caption tidak menyebar.
    statis = teks_statis(ocr_per_shot, min_shot=2 if satu_take else None)
    for k2, lst in enumerate(ocr_per_shot):
        for t in statis:
            if not any(_dekat(t["kotak"], x["kotak"], 0.0) for x in lst):
                lst.append(t)
        ocr_per_shot[k2] = gabung_kotak(lst)
    lib["footage"][name] = {
        "video": relatif(v),
        "vokal": relatif(batch_dir / "vokal" / f"{name}.wav") if has_vokal else None,
        "musik": relatif(batch_dir / "musik" / f"{name}.wav") if has_vokal else None,
        "durasi": round(dur, 2),
        "jumlah_kata": len(words),
        "watermark": watermark_info(rows, tiktok or ada_logo),
    }
    wmi = lib["footage"][name]["watermark"]
    wmi["footer"] = wmi["footer"] or ada_footer
    # Akun di watermark = petunjuk pemilik footage (hak pakai). Bacaan OCR yang jarang = salah baca.
    wmi["akun"] = [a for a, c in akun.most_common() if c >= max(akun.values(), default=0) / 3][:2]
    # Logo TikTok ada tapi nama akun tidak terbaca: pemilik footage tidak bisa dipastikan. Tetap ditandai (audit A5).
    wmi["logo_tanpa_akun"] = bool(ada_logo and not wmi["akun"])  # logo benar-benar terlihat (bukan hanya tanda --tiktok)
    # Analisa ulang: potongan bisa bergeser. Koreksi tim dicocokkan lewat rentang waktu. Gambar kecil lama baru dibuang
    # setelah semua langkah yang bisa gagal selesai (kalau gagal, footage lama tetap punya gambarnya).
    koreksi = cocokkan_koreksi(old_shots, shots)
    baru = []
    for k, (a, b) in enumerate(shots):
        sid = f"{name}#{k:02d}"
        s = {"id": sid, "footage": name, "dari": a, "sampai": b, "thumb": None,
             "potong_awal": shots_j[k][2], "potong_akhir": shots_j[k][3],
             **label_shot(rows, words, a, b, ocr_per_shot[k], cek_kosong=satu_take)}
        if k in koreksi:
            s["koreksi"] = koreksi[k]
            s.update(koreksi[k])
        baru.append(s)
    thumbs = tulis_thumbs(v, [(s["id"], s["dari"], s["sampai"]) for s in baru], batch_dir / "thumb", timpa=True)
    for s in baru:
        s["thumb"] = thumbs.get(s["id"])
    hapus_thumbs(batch_dir / "thumb", name, kecuali={Path(t).name for t in thumbs.values()})
    return baru


def pilih_video(batch_dir: Path, old: dict, hanya: list[str] | None, lanjut: bool) -> tuple[list[Path], list[str]]:
    """Video bisu yang dianalisa. --hanya = daftar itu saja; --lanjut = yang belum ada di shots.json (belum punya
    potongan), kecuali yang vokalnya masih menunggu pemisahan suara (nanti, supaya ucapannya ikut terbaca).
    Kembalikan (video, yang_menunggu)."""
    vids = sorted((batch_dir / "video-bisu").glob("*.mp4"), key=lambda p: (len(p.stem), p.stem))
    if hanya:
        vids = [v for v in vids if v.stem in hanya]
    menunggu = []
    if lanjut:
        vids = [v for v in vids if v.stem not in old["footage"]]
        menunggu = [v.stem for v in vids if (batch_dir / "audio-asli" / f"{v.stem}.wav").exists()
                    and not (batch_dir / "vokal" / f"{v.stem}.wav").exists()]
        vids = [v for v in vids if v.stem not in menunggu]
    return vids, menunggu


MAKS_CEK_LAMA = 5  # footage lama yang dicek gambar diamnya per Pisah
MAKS_DETIK_CEK_LAMA = 300


def main() -> None:
    batasi_beban()  # PC server: prioritas Idle + maks 2 thread (OpenCV, OCR, Whisper, ffmpeg)
    ap = argparse.ArgumentParser()
    ap.add_argument("batch")
    ap.add_argument("--tiktok", action="store_true", help="semua footage unduhan TikTok: paksa blur watermark + footer")
    ap.add_argument("--hanya", nargs="*", help="proses footage tertentu saja (nama tanpa .mp4)")
    ap.add_argument("--lanjut", action="store_true", help="hanya video yang belum punya potongan di shots.json (melanjutkan proses terputus)")
    ap.add_argument("--jsonl", action="store_true", help="kemajuan per video sebagai JSON per baris di stdout (dipakai pisah.py)")
    ap.add_argument("--brandkit", help="brand kit job (kosakata Whisper); bawaan brandkit/aysilla.json")
    ap.add_argument("--thumb-saja", action="store_true", help="lengkapi thumbnail shots.json yang sudah ada tanpa analisis ulang")
    args = ap.parse_args()
    if args.brandkit:
        global BRANDKIT
        BRANDKIT = Path(args.brandkit).resolve()

    def lapor(teks: str, **d) -> None:
        if args.jsonl:
            if d:
                print(json.dumps(d, ensure_ascii=False), flush=True)
            print(teks, file=sys.stderr, flush=True)
        else:
            print(teks, flush=True)

    batch_dir = KONTEN / "2-dipisah" / args.batch
    if args.thumb_saja:
        lib_path = batch_dir / "shots.json"
        lib = json.loads(lib_path.read_text(encoding="utf-8"))
        for name, meta in lib["footage"].items():
            mine = [s for s in lib["shots"] if s["footage"] == name]
            th = tulis_thumbs(DATA / meta["video"], [(s["id"], s["dari"], s["sampai"]) for s in mine], batch_dir / "thumb")
            for s in mine:
                s["thumb"] = th.get(s["id"])
        tulis_atomik(lib_path, json.dumps(lib, ensure_ascii=False, indent=1))
        lapor(f"-> {lib_path}: thumbnail {sum(1 for s in lib['shots'] if s.get('thumb'))}/{len(lib['shots'])} shot")
        return
    lib_path = batch_dir / "shots.json"
    old = {"footage": {}, "shots": []}
    if lib_path.exists():
        try:
            old = json.loads(lib_path.read_text(encoding="utf-8"))
            if not (isinstance(old, dict) and isinstance(old.get("footage"), dict) and isinstance(old.get("shots"), list)):
                raise ValueError("struktur shots.json salah")
        except (ValueError, OSError):  # pustaka rusak: simpan salinannya, mulai dari kosong (semua video dianalisa ulang)
            rusak = lib_path.with_name(f"shots.rusak-{time.strftime('%Y%m%d-%H%M%S')}.json")
            try:
                os.replace(lib_path, rusak)
            except OSError:
                pass
            print(f"  ! shots.json tidak terbaca, dipindah ke {rusak.name}; semua video dianalisa ulang", file=sys.stderr, flush=True)
            old = {"footage": {}, "shots": []}
    vids, menunggu = pilih_video(batch_dir, old, args.hanya, args.lanjut)
    for m in menunggu:
        lapor(f"  {m}: menunggu pemisahan suara, dianalisa nanti")

    lib = {"schema": "shot-library/1", "batch": args.batch, **{k: v for k, v in old.items() if k not in ("schema", "batch")},
           "footage": dict(old["footage"]), "shots": list(old["shots"])}
    from beku import tandai as tandai_beku
    n_video, gagal = len(vids), []
    for i, v in enumerate(vids):
        name = v.stem
        lapor(f"{name}: menganalisa ({i + 1}/{n_video}) ...", tahap="shot_library", persen=int(100 * i / max(1, n_video)),
              pesan=f"Membaca potongan gambar {i + 1}/{n_video}: {name}")
        old_footage = lib["footage"].get(name)
        try:
            shots_baru = analisa_footage(v, batch_dir, lib, [s for s in lib["shots"] if s["footage"] == name], args.tiktok)
        except Exception as e:  # noqa: BLE001 - satu video rusak tidak boleh menggagalkan yang lain
            if old_footage is not None:
                lib["footage"][name] = old_footage
            else:
                lib["footage"].pop(name, None)
            alasan = "Video ini gagal dianalisa potongannya, jadi dilewati."
            gagal.append(name)
            print(f"  ! rincian {name}: {type(e).__name__}: {e}"[:300], file=sys.stderr, flush=True)
            lapor(f"  ! {name} dilewati: {alasan}", tahap="video_gagal", file=v.name, alasan=alasan)
            continue
        lib["shots"] = [s for s in lib["shots"] if s["footage"] != name] + shots_baru
        # Cek beku HANYA untuk video baru ini (video lain tidak dibaca ulang).
        video_fid = {name: v}
        n_beku = tandai_beku(lib, video_fid, hanya={name})
        lib["shots"].sort(key=lambda s: (len(s["footage"]), s["footage"], s["dari"]))
        tulis_atomik(lib_path, json.dumps(lib, ensure_ascii=False, indent=1))  # tersimpan per video
        wmi = lib["footage"][name]["watermark"]
        n_wb = sum(1 for s in shots_baru if s["wajah_bicara"])
        n_tx = sum(1 for s in shots_baru if s["teks_bawaan"])
        lapor(f"{name}: {lib['footage'][name]['durasi']:.1f}s, {len(shots_baru)} shot, {n_wb} wajah bicara, {n_tx} teks bawaan, "
              f"{n_beku} beku, watermark={wmi['tiktok']} akun={','.join(wmi['akun']) or '-'}"
              f"{' (logo tanpa nama akun)' if wmi['logo_tanpa_akun'] else ''}",
              tahap="shot_library", persen=int(100 * (i + 1) / max(1, n_video)),
              pesan=f"Membaca potongan gambar {i + 1}/{n_video}: {name} selesai")
    if args.lanjut:  # bahan lama yang belum dicek gambar diam: dicek pelan, dengan anggaran per Pisah
        # Anggaran: maks 5 footage atau 5 menit sekali jalan; sisanya lanjut di Pisah berikutnya. Footage yang baru
        # saja diperiksa di jalan ini dan yang tercatat gagal (beku_gagal) dilewati; yang gagal cukup dicoba lewat `beku.py <batch>`.
        baru = {v.stem for v in vids}
        lewati = baru | set(lib.get("beku_gagal", []))
        lama = {n for n in {s["footage"] for s in lib["shots"] if "beku" not in s} if n in lib["footage"] and n not in lewati}
        urut = sorted(lama)
        jatah = urut[:MAKS_CEK_LAMA]
        t0 = time.monotonic()
        for k, n in enumerate(jatah):
            if k and time.monotonic() - t0 > MAKS_DETIK_CEK_LAMA:
                break
            lapor(f"{n}: memeriksa gambar diam ({k + 1}/{len(jatah)}) ...", tahap="shot_library",
                  persen=98, pesan=f"Memeriksa gambar diam bahan lama {k + 1}/{len(jatah)}: {n}")
            tandai_beku(lib, {n: DATA / lib["footage"][n]["video"]}, hanya={n})
            tulis_atomik(lib_path, json.dumps(lib, ensure_ascii=False, indent=1))
            urut.remove(n)
        sisa_cek = [n for n in urut if n in {s["footage"] for s in lib["shots"] if "beku" not in s}]
        if sisa_cek:
            lapor(f"{len(sisa_cek)} video bahan lama belum diperiksa gambar diamnya, dilanjutkan di Pisah berikutnya.",
                  tahap="shot_library", persen=99,
                  pesan=f"{len(sisa_cek)} video bahan lama belum diperiksa gambar diamnya, dilanjutkan nanti")
    if vids and len(gagal) == len(vids):
        lapor("Tidak ada video yang berhasil dianalisa.")
    elif not lib_path.exists() and not args.lanjut:
        tulis_atomik(lib_path, json.dumps(lib, ensure_ascii=False, indent=1))
    lapor(f"-> {lib_path} ({len(lib['shots'])} shot, {len(vids) - len(gagal)} video baru, {len(gagal)} dilewati)")


if __name__ == "__main__":
    main()
