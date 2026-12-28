"""Beat Spot tahap 2 "Ganti Outfit" (KONTRAK-ENGINE §29; owner 24-25 Nov 2026).

Tim mengunggah 1-5 footage model sendiri + sound template. Untuk setiap footage: video jalan 3-4 ketukan,
lalu terpotong TEPAT di ketukan ke gambar diam AI. Di gambar itu orang yang sama memakai 1 look katalog
(1 atasan + 1 bawahan 1 warna). Ditutup end card berisi foto katalog ASLI semua look.

Dua tahap, masing-masing satu job mesin. Gambar AI dibuat oleh APP di antara kedua tahap, karena API key
tidak pernah sampai ke mesin:
  siapkan  -> deteksi orang (MediaPipe, visual-venv), pilih segmen jalan + crop 9:16 yang mengikuti orang,
              render klip jalan 1080x1920, frame diam = frame TERAKHIR klip itu, usulan look otomatis,
              prompt + gambar acuan untuk API. Hasil: out/outfit.json (status "menunggu_gambar").
  rakit    -> baca hasil gambar dari folder job siapkan, QC tiap gambar, end card, ops ms-ops/1 tepat di
              ketukan. Hasil: out/ops.json + out/outfit.json (status "siap") + qc_rencana.json.
Mesin TIDAK merender video akhir. Klip jalan, gambar, dan end card dikirim sebagai aset_lokal ($outfit:*)
di folder out/outfit/ job ini.

Mode pola (§33.3-33.6, `outfit.pola: "pola.json"`): panjang jalan/diam per adegan dibaca dari pola (bukan 4-4-4), satu footage
per adegan (boleh dipakai ulang, maks 15), look dikunci per adegan (`kunci`), penutup video Brand Kit pas kelipatan ketukan, logo
pindah posisi tiap adegan (`logo_pola`). Job tanpa `outfit.pola` berjalan persis seperti di atas.

Pakai: engine outfit <job_dir>   (jalan di Python Batch, punya OpenCV + Pillow)

job.json (mode "outfit"):
  sumber: [{kunci: "$sumber:<id>", path}]   1-5 footage + 1 sound template
  katalog: "katalog.json"   {schema: "katalog-produk/1", produk: [{id, nama, jenis: atasan|bawahan, deskripsi,
                             warna: [{id, nama, path}]}]}
  outfit: {
    tahap: "siapkan" | "rakit",
    sound: "$sumber:<id>",            sound template (ketukan dibaca dari sini)
    model_sendiri: true,              wajib: AI ganti pakaian hanya untuk model/kreator sendiri (§16, K6)
    teks_atas: str | null,            teks tetap di atas sampai end card
    judul_akhir: str | null, sub_akhir: str | null   teks end card
    look: {"<id footage>": {atasan: "<produk>/<warna>" | null, bawahan: "<produk>/<warna>" | null}}   pilihan tim
    target: {"<id footage>": "utama" | "semua"}      siapa yang diganti bajunya (bawaan: otomatis)
    seed: int,
    siapkan: "<path folder job siapkan>"              hanya tahap rakit
  }
Kode keluar: 0 siap · 2 ditolak (alasan di out/rencana.json) · 1 gagal teknis. Progres JSON-lines di stdout.
"""

from __future__ import annotations

import colorsys
import json
import math
import os
import random
import shutil
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from jalur import DATA, PEKERJA_MAKS, TOOLS, buka_video, venv_py  # noqa: E402
import musik as musik_mod  # noqa: E402

SCHEMA = "beatspot-outfit/1"
EXT_AUDIO = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".opus", ".flac"}
FPS = 30
W, H = 1080, 1920
MAKS_FOOTAGE = 5
POLA = {"jalan": (4, 3), "diam": 4, "end": 4}  # ketukan: jalan 4 (atau 3 kalau footage pendek), diam 4, end card 4
API_W, API_H = 1024, 1536  # ukuran edit gambar API (2:3); frame 9:16 diberi bingkai kiri-kanan
PAD_W = int(round(H * API_W / API_H))  # 1280: lebar frame + bingkai pada tinggi 1920
DETEKSI_HZ = 6.0


def cari_huruf(env: str, *calon: str) -> str | None:
    """Berkas huruf pertama yang ada: setelan server (env), Arial di Windows, lalu huruf bawaan Linux."""
    return next((p for p in (os.environ.get(env), *calon) if p and Path(p).is_file()), None)


FONT = cari_huruf("MOTION_FONT_REGULAR", "C:/Windows/Fonts/arial.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
                  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
FONT_B = cari_huruf("MOTION_FONT", "C:/Windows/Fonts/arialbd.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
                    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf")
VISUAL_PY = Path(os.environ.get("MOTION_VISUAL_PY") or venv_py(TOOLS / "visual-venv"))


class Ditolak(Exception):
    pass


def progres(tahap: str, persen: int, pesan: str = "") -> None:
    print(json.dumps({"tahap": tahap, "persen": persen, "pesan": pesan}, ensure_ascii=False), flush=True)


def tolak(out_dir: Path, alasan: str) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "rencana.json").write_text(json.dumps({"schema": "engine-rencana/1", "status": "ditolak", "alasan": alasan},
                                                     ensure_ascii=False, indent=1), encoding="utf-8")
    progres("ditolak", 100, alasan)
    return 2


def tulis_json(p: Path, d) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, p)


def koma(x: float, digit: int = 1) -> str:
    """Angka untuk teks yang dilihat tim: koma desimal ("2,6"), bukan titik."""
    return f"{x:.{digit}f}".replace(".", ",")


# kode pemeriksaan gambar -> kalimat sehari-hari (peringatan yang dilihat tim)
KET_CEK = {"ukuran": "ukuran gambar belum sesuai", "latar_tetap": "latar berubah", "baju_berubah": "baju belum berubah",
           "warna_bawahan": "warna celana belum sesuai"}


def ket_cek(q: dict) -> str:
    return "; ".join(KET_CEK.get(c["cek"], c["cek"]) for c in q["cek"] if not c["lulus"])


MIN_KETUKAN = 8


def tempo_sah(bpm, beats) -> bool:
    """Batas tempo yang SAMA untuk pembaca pola dan Ganti Outfit: 70-170 ketukan per menit, minimal 8 ketukan terbaca."""
    return bpm is not None and musik_mod.BPM_MIN <= bpm <= musik_mod.BPM_MAKS and len(beats) >= MIN_KETUKAN


def _thread_env() -> int:
    """BATCH_FFMPEG_THREADS (bawaan 2; PC server: maks 2 pekerja, jadi nilai di atas 2 dipotong ke 2).
    Isi bukan angka -> 2, kurang dari 1 -> 1, bukan galat teknis."""
    try:
        return min(PEKERJA_MAKS, max(1, int(os.environ.get("BATCH_FFMPEG_THREADS", "2") or 2)))
    except ValueError:
        return PEKERJA_MAKS


FFMPEG_THREADS = _thread_env()


def ffmpeg(args: list[str]) -> None:
    """Jalankan ffmpeg dengan jumlah thread terbatas: pembaca (sebelum tiap -i), penyaring, dan penyandi (sebelum berkas keluaran)."""
    t = str(FFMPEG_THREADS)
    a: list[str] = []
    for x in args[:-1]:
        if x == "-i":
            a += ["-threads", t]
        a.append(x)
    a += ["-threads", t, args[-1]]
    r = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-filter_threads", t, *a], stdin=subprocess.DEVNULL,
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"ffmpeg gagal: {r.stderr.strip()[-400:]}")


def probe(p: Path) -> dict:
    """Ukuran tampil (sudah diputar sesuai metadata rotasi), fps, durasi."""
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                        "stream=width,height,r_frame_rate,duration:stream_side_data=rotation:format=duration",
                        "-of", "json", str(p)], capture_output=True, text=True, encoding="utf-8", stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        raise Ditolak(f"{p.name}: bukan video yang bisa dibaca")
    d = json.loads(r.stdout or "{}")
    st = (d.get("streams") or [{}])[0]
    if not st.get("width"):
        raise Ditolak(f"{p.name}: tidak ada gambar video")
    w, h = int(st["width"]), int(st["height"])
    rot = 0
    for sd in st.get("side_data_list") or []:
        if "rotation" in sd:
            rot = int(sd["rotation"])
    if abs(rot) % 180 == 90:
        w, h = h, w
    num, _, den = (st.get("r_frame_rate") or "30/1").partition("/")
    fps = float(num) / float(den or 1) if float(den or 1) else 30.0
    dur = float(st.get("duration") or d.get("format", {}).get("duration") or 0)
    return {"lebar": w, "tinggi": h, "fps": fps, "durasi": dur}


# ------------------------------------------------------------------ katalog & look

def muat_katalog(job_dir: Path, job: dict) -> dict:
    p = job_dir / (job.get("katalog") or "katalog.json")
    if not p.exists():
        raise Ditolak("katalog produk belum ada (isi Katalog Produk di Motion Studio)")
    k = json.loads(p.read_text(encoding="utf-8"))
    if k.get("schema") != "katalog-produk/1":
        raise Ditolak("katalog.json harus schema katalog-produk/1")
    item = {}
    for pr in k.get("produk") or []:
        if pr.get("jenis") not in ("atasan", "bawahan"):
            continue
        for w in pr.get("warna") or []:
            if not w.get("path") or not Path(w["path"]).exists():
                continue
            kid = f"{pr['id']}/{w['id']}"
            item[kid] = {"id": kid, "produk": pr["id"], "nama_produk": pr.get("nama") or pr["id"], "jenis": pr["jenis"],
                         "deskripsi": (pr.get("deskripsi") or "").strip(), "warna": w.get("nama") or w["id"], "path": w["path"]}
    if not item:
        raise Ditolak("katalog kosong: tambahkan produk atasan/bawahan dengan foto per warna")
    return item


def nama_produk_katalog(job_dir: Path, job: dict, kid: str) -> str:
    """Kode produk/warna -> "nama produk warna" dari katalog.json untuk pesan tolak (tim tidak melihat kode teknis)."""
    produk_id, _, warna_id = str(kid).partition("/")
    try:
        k = json.loads((job_dir / (job.get("katalog") or "katalog.json")).read_text(encoding="utf-8"))
        for pr in k.get("produk") or []:
            if pr.get("id") == produk_id:
                w = next((w for w in pr.get("warna") or [] if w.get("id") == warna_id), None)
                return " ".join(x for x in (pr.get("nama") or "", (w or {}).get("nama") or "") if x) or "yang dipilih"
    except (OSError, ValueError):
        pass
    return "yang dipilih"


def warna_rata(path: str) -> tuple[float, float, float]:
    """Warna rata-rata produk (Lab, latar terang/transparan dibuang): dasar usulan pasangan."""
    import numpy as np
    from PIL import Image
    im = Image.open(path)
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = np.asarray(im.convert("RGBA").resize((160, 160)))
        a = rgba[..., :3].reshape(-1, 3)[rgba[..., 3].reshape(-1) > 128]
    else:
        a = np.asarray(im.convert("RGB").resize((160, 160))).reshape(-1, 3)
    a = a.astype(float)
    if len(a) == 0:
        return (50.0, 0.0, 0.0)
    lat = a[0] if len(a) else a.mean(0)
    keep = (np.abs(a - lat).sum(1) > 40) & ~((a.min(1) > 235))
    if keep.sum() > 50:
        a = a[keep]
    r, g, b = (a.mean(0) / 255.0)
    return rgb_ke_lab(r, g, b)


def rgb_ke_lab(r: float, g: float, b: float) -> tuple[float, float, float]:
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = lin(r), lin(g), lin(b)
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883

    def f(t):
        return t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    fx, fy, fz = f(x), f(y), f(z)
    return (116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz))


def skor_pasangan(lab_a, lab_b) -> float:
    """Serasi = beda terang-gelap cukup jelas, bawahan cenderung netral, hindari dua warna kuat yang mirip."""
    dl = abs(lab_a[0] - lab_b[0])
    chroma_b = math.hypot(lab_b[1], lab_b[2])
    chroma_a = math.hypot(lab_a[1], lab_a[2])
    s = min(dl, 55) / 55  # kontras terang
    s += 0.35 * max(0.0, 1 - chroma_b / 40)  # bawahan netral
    if chroma_a > 18 and chroma_b > 18:
        ha, hb = math.atan2(lab_a[2], lab_a[1]), math.atan2(lab_b[2], lab_b[1])
        beda = abs((ha - hb + math.pi) % (2 * math.pi) - math.pi)
        if beda < 0.5 and dl < 15:
            s -= 0.6  # warna kuat yang hampir sama: tampak satu warna
    return s


def usul_look(fids: list[str], katalog: dict, pilihan: dict, rng: random.Random, kunci=(), sebar=False) -> dict:
    """Satu look per footage: atasan berbeda tiap footage selama stok ada, warna bawahan tidak berulang.
    `kunci` (mode pola, §33.4): id yang produknya dikunci tim diproses LEBIH DULU, jadi look-nya sudah terhitung
    "dipakai" saat usulan untuk yang lain disusun; look terkunci tidak pernah diubah mesin.
    `sebar` (mode pola): saat stok warna atasan habis, pilih yang paling jarang dipakai dan bukan atasan adegan
    sebelum/sesudahnya (urutan `fids` = urutan adegan). Mode lama (sebar=False) tidak berubah."""
    atas = [k for k in katalog.values() if k["jenis"] == "atasan"]
    bawah = [k for k in katalog.values() if k["jenis"] == "bawahan"]
    lab = {k["id"]: warna_rata(k["path"]) for k in katalog.values()}
    # Atasan: bergiliran antar produk lalu antar warna (urutan acak ber-seed) -> variasi maksimal.
    per_produk: dict[str, list] = {}
    for k in atas:
        per_produk.setdefault(k["produk"], []).append(k)
    for v in per_produk.values():
        rng.shuffle(v)
    giliran, keys = [], list(per_produk)
    rng.shuffle(keys)
    while any(per_produk.values()):
        for p in keys:
            if per_produk[p]:
                giliran.append(per_produk[p].pop())
    hasil, dipakai_atas, dipakai_bawah, dipakai_produk_bawah = {}, set(), set(), {}
    pakai_atas: dict[str, int] = {}
    urut = [f for f in fids if f in kunci] + [f for f in fids if f not in kunci]
    for fid in urut:
        mau = pilihan.get(fid) or {}
        a = katalog.get(mau.get("atasan")) if mau.get("atasan") else None
        if a is None and "atasan" not in mau and giliran:
            sisa = [k for k in giliran if k["id"] not in dipakai_atas]
            if sisa or not sebar:
                a = (sisa or giliran)[0]
            else:
                n = fids.index(fid)
                tetangga = {hasil[x]["atasan"]["id"] for x in fids[max(0, n - 1):n] + fids[n + 1:n + 2]
                            if x in hasil and hasil[x]["atasan"]}
                calon_a = [k for k in giliran if k["id"] not in tetangga] or giliran
                a = min(calon_a, key=lambda k: (pakai_atas.get(k["id"], 0), giliran.index(k)))
        b = katalog.get(mau.get("bawahan")) if mau.get("bawahan") else None
        if b is None and "bawahan" not in mau and bawah:
            calon = [k for k in bawah if k["warna"].lower() not in dipakai_bawah] or bawah
            def nilai(k):
                s = skor_pasangan(lab[a["id"]], lab[k["id"]]) if a else 0.0
                s -= 0.15 * dipakai_produk_bawah.get(k["produk"], 0)  # sebar antar produk bawahan
                return s + 0.08 * rng.random()
            b = max(calon, key=nilai)
        if a is None and b is None:
            raise Ditolak(f"footage {fid}: look kosong (pilih atasan atau bawahan)")
        if a:
            dipakai_atas.add(a["id"])
            pakai_atas[a["id"]] = pakai_atas.get(a["id"], 0) + 1
        if b:
            dipakai_bawah.add(b["warna"].lower())
            dipakai_produk_bawah[b["produk"]] = dipakai_produk_bawah.get(b["produk"], 0) + 1
        hasil[fid] = {"atasan": a, "bawahan": b, "dipilih": "tim" if mau else "otomatis"}
    return hasil


# ------------------------------------------------------------------ deteksi orang

DETEKSI_RUSAK: set[str] = set()  # nama file yang pengenal orangnya GAGAL jalan (beda dari "jalan, tetapi tidak ada orang")


def teks_tanpa_orang(video: Path) -> str:
    """Isi peringatan saat potongan tidak bisa mengikuti orang: alat rusak dibedakan dari footage tanpa orang."""
    if video.name in DETEKSI_RUSAK:
        return "pengenal orang di server gagal jalan, jadi gambar diambil dari tengah; laporkan ke pengembang"
    return "tidak ada orang yang terlihat jelas, jadi gambar diambil dari tengah"


def deteksi_orang(video: Path, tmp: Path) -> list[dict]:
    """Jalur orang (jalur-posisi/1, MediaPipe di visual-venv). Gagal / tidak terpasang -> [] (crop tengah)."""
    keluar = tmp / f"{video.stem}.deteksi.json"
    DETEKSI_RUSAK.discard(video.name)
    if not VISUAL_PY.exists():
        DETEKSI_RUSAK.add(video.name)
        return []
    r = subprocess.run([str(VISUAL_PY), str(Path(__file__).resolve().parents[1] / "visual" / "deteksi.py"), str(video), str(keluar),
                        "--jenis", "objek", "--label", "person", "--hz", str(DETEKSI_HZ)],
                       cwd=DATA, capture_output=True, text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL,
                       env={**os.environ, "MOTION_VISUAL_THREAD": str(PEKERJA_MAKS)})  # PC server: maks 2 pekerja (beban.siapkan_env)
    if r.returncode != 0 or not keluar.exists():
        print(f"[outfit] deteksi {video.name} gagal: {r.stderr.strip()[-300:]}", file=sys.stderr)
        DETEKSI_RUSAK.add(video.name)
        return []
    d = json.loads(keluar.read_text(encoding="utf-8"))
    return [j for j in d.get("jalur") or [] if j.get("label") == "person" and j.get("titik")]


def kotak_di(jalur: dict, t: float, toleransi: float = 0.35) -> dict | None:
    """Kotak jalur pada waktu t (interpolasi linear antar sampel); None kalau jauh dari sampel."""
    ts = jalur["titik"]
    if t < ts[0]["t"] - toleransi or t > ts[-1]["t"] + toleransi:
        return None
    if t <= ts[0]["t"]:
        return ts[0]
    for a, b in zip(ts, ts[1:]):
        if a["t"] <= t <= b["t"]:
            if b["t"] - a["t"] > 2 * toleransi:
                return None
            u = (t - a["t"]) / max(b["t"] - a["t"], 1e-6)
            return {k: a[k] + (b[k] - a[k]) * u for k in ("x", "y", "w", "h", "skor")} | {"t": t}
    return ts[-1]


def skor_jalur(j: dict, durasi: float) -> float:
    """Subjek utama: lama terlihat, cukup besar, utuh (tidak terpotong tepi), bukan kepala besar di depan kamera."""
    ts = j["titik"]
    lama = min(1.0, (ts[-1]["t"] - ts[0]["t"] + 1 / DETEKSI_HZ) / max(durasi, 0.5))
    h = sum(k["h"] for k in ts) / len(ts)
    sk = sum(k["skor"] for k in ts) / len(ts)
    tepi = sum(1 for k in ts if k["x"] < 0.01 or k["x"] + k["w"] > 0.99) / len(ts)
    besar = min(h, 0.6) - 2.0 * max(0.0, h - 0.62)  # setinggi > 62 % frame = orang terlalu dekat / terpotong
    return lama * besar * sk * (1 - 0.8 * tepi)


def pilih_subjek(jalur: list[dict], durasi: float, target: str | None) -> tuple[dict | None, list[dict]]:
    if not jalur:
        return None, []
    urut = sorted(jalur, key=lambda j: -skor_jalur(j, durasi))
    utama = urut[0]
    if skor_jalur(utama, durasi) <= 0:
        return None, []
    teman = []
    if target != "utama":
        hu = sum(k["h"] for k in utama["titik"]) / len(utama["titik"])
        for j in urut[1:]:
            bareng = [(a, kotak_di(j, a["t"], 0.2)) for a in utama["titik"]]
            bareng = [(a, b) for a, b in bareng if b]
            if len(bareng) < 0.5 * len(utama["titik"]):
                continue
            ok = 0
            for a, b in bareng:
                sejajar = abs((a["y"] + a["h"]) - (b["y"] + b["h"])) < 0.08  # kaki di garis yang sama
                mirip = 0.7 <= b["h"] / max(a["h"], 1e-6) <= 1.4
                dekat = abs((a["x"] + a["w"] / 2) - (b["x"] + b["w"] / 2)) < 2.2 * max(a["w"], b["w"])
                ok += sejajar and mirip and dekat
            if ok >= 0.6 * len(bareng) and sum(k["h"] for k in j["titik"]) / len(j["titik"]) > 0.6 * hu:
                teman.append(j)
    return utama, teman


def kotak_grup(grup: list[dict], t: float) -> dict | None:
    ks = [k for k in (kotak_di(j, t) for j in grup) if k]
    if not ks or grup and kotak_di(grup[0], t) is None:
        return None
    x0 = min(k["x"] for k in ks)
    y0 = min(k["y"] for k in ks)
    x1 = max(k["x"] + k["w"] for k in ks)
    y1 = max(k["y"] + k["h"] for k in ks)
    return {"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0, "skor": min(k["skor"] for k in ks), "n": len(ks)}


def tajam(video: Path, t: float) -> float:
    """Ketajaman frame (variansi Laplacian, frame kecil): frame diam harus tidak buram."""
    import cv2
    cv2.setNumThreads(2)  # PC server: maks 2 pekerja
    import numpy as np
    with tempfile.TemporaryDirectory(prefix="outfit-tajam-") as d:
        p = Path(d) / "f.png"
        try:
            ffmpeg(["-ss", f"{max(t, 0):.3f}", "-i", str(video), "-frames:v", "1", "-vf", "scale=360:-2", str(p)])
        except RuntimeError:
            return 0.0
        g = cv2.imread(str(p), cv2.IMREAD_GRAYSCALE)
        return float(cv2.Laplacian(g, cv2.CV_64F).var()) if g is not None else 0.0


def posisi_footage(kiri: float, kanan: float, sw: float, cw: float) -> float:
    """Tepi kiri crop supaya letak orang di hasil = letaknya di footage (orang di kiri footage tetap di kiri; tidak ditarik ke
    tengah). Dibatasi supaya orangnya utuh dengan jarak 4 % lebar crop; orang lebih lebar dari itu: ditengahkan."""
    pusat = (kiri + kanan) / 2
    lo, hi = kanan + 0.04 * cw - cw, kiri - 0.04 * cw
    x0 = min(max(pusat * (1 - cw / sw), lo), hi) if lo <= hi else pusat - cw / 2
    return min(max(x0, 0.0), sw - cw)


def rencana_jalan(video: Path, info: dict, jalur: list[dict], spb: float, target: str | None,
                  jumlah: int | None = None, hindari=(), lambat: int = 0) -> dict:
    """Pilih segmen jalan (4 atau 3 ketukan; mode pola: `jumlah` ketukan dari pola) + crop 9:16 yang mengikuti orang;
    frame diam = akhir segmen. `hindari` (mode pola, footage dipakai ulang): [(mulai, akhir)] segmen adegan sebelumnya
    dari footage yang sama; kandidat yang tumpang tindih diberi skor -50 % (diutamakan, bukan syarat).
    `lambat` (mode pola, §33.10): jumlah ketukan TERAKHIR jalan yang diputar pelan (kecepatan LAMBAT_KECEPATAN). Panjang klip tetap
    `jumlah` ketukan, tetapi footage sumber yang dipakai lebih pendek: (jumlah - lambat x (1 - kecepatan)) ketukan."""
    dur = info["durasi"] - 1.0 / max(info["fps"], 1)  # frame terakhir yang aman
    ketukan = jumlah if jumlah else next((k for k in POLA["jalan"] if k * spb <= dur - 0.05), None)
    if ketukan is None:
        raise Ditolak(f"{video.name}: footage terlalu pendek ({koma(info['durasi'])} dtk); minimal {koma(min(POLA['jalan']) * spb + 0.1)} dtk")
    L = (ketukan - lambat * (1 - LAMBAT_KECEPATAN)) * spb  # panjang footage SUMBER yang dipakai (sama dengan panjang klip bila tanpa pelan)
    utama, teman = pilih_subjek(jalur, info["durasi"], target)
    grup = [utama] + teman if utama else []
    sw, sh = info["lebar"], info["tinggi"]
    # Kandidat akhir segmen tiap 1/15 dtk: subjek terlihat, utuh, besar, skor tinggi; frame tajam di akhir.
    calon = []
    t = L
    ujung = dur - 1.0 / FPS  # sisakan 1 frame cadangan sesudah frame diam
    while t <= ujung + 1e-6:
        kg = kotak_grup(grup, t) if grup else None
        if kg:
            # Utuh = tidak menyentuh tepi frame sumber (margin 3 %); orang yang keluar frame tidak boleh jadi frame diam.
            jarak_tepi = min(kg["x"], 1 - (kg["x"] + kg["w"]), 1 - (kg["y"] + kg["h"]))
            utuh = 1.0 if jarak_tepi >= 0.06 else 0.05 if jarak_tepi < 0.005 else 0.35
            # Kotak deteksi sering lebih sempit dari badan asli: utamakan saat grup dekat tengah frame.
            tengah = max(0.3, 1 - 1.4 * abs(kg["x"] + kg["w"] / 2 - 0.5))
            hadir = sum(1 for u in [t - L + L * i / 6 for i in range(7)] if kotak_grup(grup, u)) / 7
            skor = kg["h"] * kg["skor"] * utuh * tengah * (0.5 + 0.5 * hadir) + 0.02 * t / dur
            if hindari:  # tumpang tindih sebanding: penuh = -50 %, sedikit saja (footage pendek) hampir tidak dihukum
                tindih = sum(max(0.0, min(t, b) - max(t - L, a)) for a, b in hindari)
                frak = min(1.0, tindih / L)
                skor *= 0.2 if frak >= 0.9 else 1 - 0.5 * frak  # nyaris sama dengan adegan sebelumnya: hampir dibuang
            calon.append((skor, t))
        t += 1 / 15
    if calon:
        calon.sort(reverse=True)
        terbaik = calon[:4]
        nilai = [(s * (0.7 + 0.3 * min(1.0, tajam(video, tt) / 120)), tt) for s, tt in terbaik]
        akhir = max(nilai)[1]
        if hindari:  # skor masih dalam 30 % dari yang terbaik: utamakan yang tumpang tindihnya paling kecil
            def tindih_di(tt):
                return sum(max(0.0, min(tt, b) - max(tt - L, a)) for a, b in hindari)
            puncak = max(s for s, _ in calon)
            layak = [tt for s, tt in calon if s >= 0.7 * puncak]
            akhir = min(layak, key=lambda tt: (round(tindih_di(tt), 3), -tt))
    elif hindari:  # tanpa deteksi: akhir segmen yang paling sedikit tumpang tindih dengan yang sudah dipakai (sama: paling akhir)
        def tindih_di(tt):
            return sum(max(0.0, min(tt, b) - max(tt - L, a)) for a, b in hindari)
        pilihan, tt = [], L
        while tt <= ujung + 1e-6:
            pilihan.append(tt)
            tt += 1 / 15
        akhir = min(pilihan or [ujung], key=lambda tt: (round(tindih_di(tt), 3), -tt))
    else:
        akhir = ujung
    mulai = max(0.0, akhir - L)
    # Crop: tinggi supaya grup ±45 % tinggi frame (maks 2x zoom), lebar 9:16; geser linear kalau perlu.
    sampel = [mulai + L * i / 12 for i in range(13)]
    kot = [kotak_grup(grup, u) for u in sampel] if grup else []
    kot = [(u, k) for u, k in zip(sampel, kot) if k]
    if kot:
        hmax = max(k["h"] for _, k in kot) * sh
        wmax = max(k["w"] for _, k in kot) * sw
        ch = min(sh, max(hmax / 0.45, wmax * 1.35 * 16 / 9, H / 2))
    else:
        ch = sh
    cw = ch * 9 / 16
    if cw > sw:
        cw, ch = sw, sw * 16 / 9
    cw, ch = int(cw) // 2 * 2, int(ch) // 2 * 2
    if kot:
        cx = [(k["x"] + k["w"] / 2) * sw for _, k in kot]
        kiri = min(k["x"] for _, k in kot) * sw
        kanan = max(k["x"] + k["w"] for _, k in kot) * sw
        atas = min(k["y"] for _, k in kot) * sh
        bawah = max(k["y"] + k["h"] for _, k in kot) * sh
        y0 = min(max(0.0, (atas + bawah) / 2 - 0.55 * ch), sh - ch)
        y0 = min(y0, max(0.0, atas - 0.10 * ch))  # kepala tidak terpotong
        y0 = max(y0, min(bawah + 0.04 * ch - ch, sh - ch))  # kaki masuk
        if kanan - kiri <= 0.92 * cw:  # muat diam: crop tetap (tanpa gerak kamera palsu)
            # Geser dalam rentang yang masih memuat grup, menjauhi orang lain yang besar (kepala di depan kamera).
            lain = [j for j in jalur if j not in grup]
            lo_x, hi_x = max(0.0, kanan + 0.04 * cw - cw), min(sw - cw, kiri - 0.04 * cw)
            asal = posisi_footage(kiri, kanan, sw, cw)
            if lain and hi_x > lo_x:
                def tabrak(x0):
                    s = 0.0
                    for u, _ in kot:
                        for j in lain:
                            k = kotak_di(j, u, 0.2)
                            if not k or k["h"] < 0.25:
                                continue
                            a0, a1 = max(x0, k["x"] * sw), min(x0 + cw, (k["x"] + k["w"]) * sw)
                            if a1 > a0:
                                s += (a1 - a0) * k["h"]
                    return s
                xs = [lo_x + (hi_x - lo_x) * i / 20 for i in range(21)]
                # Tabrakan (lebar x tinggi orang lain, rata-rata per sampel) vs geser dari letak asli di footage: imbang.
                xa = xb = min(xs, key=lambda x0: tabrak(x0) / (cw * len(kot)) + 0.35 * abs(x0 - asal) / cw)
            else:
                xa = xb = asal
        else:  # geser linear mengikuti letak grup di footage (garis lurus kuadrat terkecil)
            us = [u - mulai for u, _ in kot]
            mu, mc = sum(us) / len(us), sum(cx) / len(cx)
            var = sum((u - mu) ** 2 for u in us) or 1e-6
            b = sum((u - mu) * (c - mc) for u, c in zip(us, cx)) / var
            lg = max(k["w"] for _, k in kot) * sw / 2
            xa, xb = (posisi_footage(c - lg, c + lg, sw, cw) for c in (mc + b * (0 - mu), mc + b * (L - mu)))
    else:
        xa = xb = (sw - cw) / 2
        y0 = (sh - ch) / 2
    lim = lambda v: int(round(min(max(v, 0.0), sw - cw)))  # noqa: E731
    xa, xb, y0 = lim(xa), lim(xb), int(round(min(max(y0, 0.0), sh - ch)))
    kg_akhir = kotak_grup(grup, akhir) if grup else None
    if kg_akhir:  # kotak grup di koordinat frame hasil (0-1), untuk prompt & QC
        xe = xb
        kotak = {"x": (kg_akhir["x"] * sw - xe) / cw, "y": (kg_akhir["y"] * sh - y0) / ch,
                 "w": kg_akhir["w"] * sw / cw, "h": kg_akhir["h"] * sh / ch}
        kotak = {k: round(min(max(v, 0.0), 1.0), 4) for k, v in kotak.items()}
    else:
        kotak = None
    hasil = {"mulai": round(mulai, 3), "ketukan": ketukan, "detik": round(ketukan * spb, 3),
             "crop": {"w": cw, "h": ch, "x_awal": xa, "x_akhir": xb, "y": y0},
             "orang": len(grup), "kotak": kotak, "deteksi": bool(grup)}
    if lambat:  # hanya ada bila dipakai: dokumen tanpa pelan tetap sama persis dengan sebelum §33.10
        hasil["lambat"] = {"ketukan": lambat, "kecepatan": LAMBAT_KECEPATAN, "detik": round(lambat * spb, 3),
                           "detik_sumber": round(L, 3), "mulai_sumber": round(mulai + (ketukan - lambat) * spb, 3)}
    return hasil


def detik_sumber(rj: dict) -> float:
    """Panjang footage sumber yang dipakai segmen jalan (lebih pendek dari klip bila ada bagian pelan, §33.10)."""
    return float((rj.get("lambat") or {}).get("detik_sumber") or rj["detik"])


def fase_pelan(t1: float, n: int, v: float, fps: float) -> tuple[int, int]:
    """Gerak lambat halus (§33.10a): (frame sumber tempat bagian pelan mulai dibaca, jumlah gambar awal yang dibuang) supaya gambar
    pelan TERAKHIR (ke-n) jatuh tepat di gambar ASLI footage, bukan gambar hitungan: gambar itu jadi gambar diam dan sumber AI.
    Titik mulai bergeser paling banyak setengah frame sumber. Tidak ada yang pas -> mulai di t1, tanpa buangan."""
    langkah = v * fps / FPS  # frame sumber per gambar keluaran
    akhir = math.ceil(t1 * fps + (n - 1) * langkah - 0.5 - 1e-6)
    for buang in range(25):
        jarak = (n - 1 + buang) * langkah
        if abs(jarak - round(jarak)) <= 0.05 and akhir - round(jarak) >= 0:
            return akhir - round(jarak), buang
    return round(t1 * fps), 0


def filter_pelan(t1: float, n: int, v: float, fps: float) -> str:
    """Cabang pelan. Footage dengan gambar cukup (mis. 60 fps di 50 %) memakai gambar aslinya; selain itu gambar antaranya dihitung
    dari arah gerak (optical flow, minterpolate) - campuran 50/50 yang dulu membuat orang berbayang."""
    if fps * v >= FPS - 0.1:
        return f"trim=start={t1:.6f},setpts=(PTS-STARTPTS)/{v:.4f},framerate=fps={FPS}"
    mulai, buang = fase_pelan(t1, n, v, fps)
    # Sumber dibatasi (+4 frame): minterpolate melihat ke depan; tpad menahan gambar akhir bila footage habis di situ.
    baca = math.ceil((n + 1 + buang) * v * fps / FPS) + 4
    return (f"trim=start_frame={mulai}:end_frame={mulai + baca},setpts=(PTS-STARTPTS)/{v:.4f},tpad=stop_mode=clone:stop_duration={4 / fps / v:.3f},"
            f"minterpolate=fps={FPS}:mi_mode=mci:mc_mode=obmc:me_mode=bidir:scd=fdiff,trim=start_frame={buang},setpts=PTS-STARTPTS")


def render_jalan(video: Path, rj: dict, frames: int, keluar: Path, frame_png: Path) -> None:
    c = rj["crop"]
    dx = c["x_akhir"] - c["x_awal"]
    T = max(detik_sumber(rj), 1e-3)  # geser crop dihitung pada waktu footage sumber (crop dipasang SEBELUM bagian pelan)
    x = f"{c['x_awal']}" if dx == 0 else f"'{c['x_awal']}+({dx})*min(t/{T:.4f}\\,1)'"
    pangkal = f"crop={c['w']}:{c['h']}:{x}:{c['y']},scale={W}:{H}:flags=lanczos"
    lb = rj.get("lambat")
    sarana = ["-c:v", "libx264", "-crf", "17", "-preset", "medium", "-pix_fmt", "yuv420p",
              "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-r", str(FPS), str(keluar)]
    # +1 frame cadangan: durasi klip (ms dibulatkan) tidak pernah melebihi panjang file; frame itu tidak tampil.
    if lb:
        # Bagian pelan = `n_pelan` frame TERAKHIR klip; bagian cepat sebelumnya `frames - n_pelan` frame. Bagian pelan memakai footage
        # sumber 1/kecepatan kali lebih sedikit. Dua cabang dari satu masukan, disambung: cepat apa adanya (fps), pelan = filter_pelan.
        n_pelan = max(1, min(round(float(lb["detik"]) * FPS), frames - 1))
        t1 = (frames - n_pelan) / FPS
        v = float(lb["kecepatan"])
        graf = (f"[0:v:0]{pangkal},setsar=1,split=2[a][b];"
                f"[a]trim=start=0:end={t1:.6f},setpts=PTS-STARTPTS,fps={FPS}[a1];"
                f"[b]{filter_pelan(t1, n_pelan, v, probe(video)['fps'])}[b1];"
                f"[a1][b1]concat=n=2:v=1:a=0,setsar=1[v]")
        ffmpeg(["-ss", f"{rj['mulai']:.3f}", "-i", str(video), "-dn", "-map_metadata", "-1", "-an", "-filter_complex", graf, "-map", "[v]",
                "-frames:v", str(frames + 1), *sarana])
    else:
        vf = f"{pangkal},fps={FPS},setsar=1"
        ffmpeg(["-ss", f"{rj['mulai']:.3f}", "-i", str(video), "-map", "0:v:0", "-dn", "-map_metadata", "-1", "-an", "-vf", vf, "-frames:v", str(frames + 1), *sarana])
    # Frame diam = frame TERAKHIR klip (sambungan jalan -> diam mulus); dengan bagian pelan = frame terakhir footage yang diperlambat.
    ffmpeg(["-i", str(keluar), "-vf", f"select=eq(n\\,{frames - 1})", "-frames:v", "1", "-fps_mode", "passthrough", str(frame_png)])
    if not frame_png.exists():
        ffmpeg(["-sseof", "-0.2", "-i", str(keluar), "-update", "1", "-frames:v", "1", str(frame_png)])


def zoom_halus(n: int, akhir: float = 1.04) -> str:
    """Filter ffmpeg zoom tengah 1 -> `akhir` selama n frame, sub-piksel (perspective, sense=source).
    Jendela sumber frame ke-i = tengah 1/z, z = 1 + (akhir-1)*i/n."""
    m = f"(1-1/(1+{akhir - 1:.4f}*in/{max(int(n), 1)}))/2"
    x0, y0, x1, y1 = f"W*{m}", f"H*{m}", f"W-W*{m}", f"H-H*{m}"
    return (f"perspective=x0='{x0}':y0='{y0}':x1='{x1}':y1='{y0}':x2='{x0}':y2='{y1}':x3='{x1}':y3='{y1}'"
            f":interpolation=cubic:sense=source:eval=frame")


def klip_diam(png: Path, frames: int, keluar: Path, zoom: bool = False) -> None:
    """Gambar diam -> klip MP4 1080x1920 30 fps (renderer Motion Studio hanya menerima gambar di track overlay).
    +1 frame cadangan seperti klip jalan. End card: zoom pelan 100 -> 104 % (gaya draf v2)."""
    n = frames + 1
    vf = f"scale={W}:{H},setsar=1"
    if zoom:
        # Des 2026 (keluhan "zoom patah-patah"): zoompan membulatkan jendela ke piksel utuh -> zoom tangga/getar.
        # perspective (interpolasi kubik, dihitung per frame) = zoom sub-piksel yang mulus, 100 -> 104 %.
        vf = f"scale={W}:{H},setsar=1,{zoom_halus(n)}"
    ffmpeg(["-loop", "1", "-framerate", str(FPS), "-i", str(png), "-vf", vf, "-frames:v", str(n), "-c:v", "libx264", "-crf", "17",
            "-preset", "medium", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
            "-r", str(FPS), str(keluar)])


def frame_api(frame_png: Path, keluar: Path) -> dict:
    """Frame 9:16 -> 2:3 untuk API: bingkai kiri-kanan dari tepi frame (dipantulkan + diburamkan)."""
    import cv2
    cv2.setNumThreads(2)  # PC server: maks 2 pekerja
    im = cv2.imread(str(frame_png))
    pad = (PAD_W - W) // 2
    besar = cv2.copyMakeBorder(im, 0, 0, pad, PAD_W - W - pad, cv2.BORDER_REFLECT)
    blur = cv2.GaussianBlur(besar, (0, 0), 18)
    blur[:, pad:pad + W] = im
    cv2.imwrite(str(keluar), cv2.resize(blur, (API_W, API_H), interpolation=cv2.INTER_AREA))
    return {"ukuran": f"{API_W}x{API_H}", "pad_kiri": pad, "lebar_pad": PAD_W}


def kalimat_target(n: int, kotak: dict | None, target: str | None) -> str:
    if n >= 2 and target != "utama":
        return (f"ALL {n} people walking together in the middle of the photo; they all wear the same new outfit"
                if n > 2 else "BOTH people walking side by side in the middle of the photo; both wear the same new outfit")
    if kotak:
        sisi = "on the left" if kotak["x"] + kotak["w"] / 2 < 0.38 else "on the right" if kotak["x"] + kotak["w"] / 2 > 0.62 else "in the middle"
        return f"ONLY the main person walking {sisi} of the photo; do not change anyone else"
    return "ONLY the main person walking in the photo; do not change anyone else"


def prompt_look(siapa: str, look: dict) -> tuple[str, list[str]]:
    bagian, acuan = [], []
    if look.get("atasan"):
        a = look["atasan"]
        acuan.append(a["path"])
        desk = f" ({a['deskripsi']})" if a["deskripsi"] else ""
        bagian.append(f"the top becomes the garment in image {len(acuan) + 1}: '{a['nama_produk']}'{desk} in {a['warna']}; "
                      f"copy its exact colour, pattern, collar, sleeves and details from image {len(acuan) + 1}")
    if look.get("bawahan"):
        b = look["bawahan"]
        acuan.append(b["path"])
        desk = f" ({b['deskripsi']})" if b["deskripsi"] else ""
        bagian.append(f"the trousers / bottom become the garment in image {len(acuan) + 1}: '{b['nama_produk']}'{desk} in {b['warna']}; "
                      f"copy its exact colour, cut, length and details from image {len(acuan) + 1}")
    ubah = "; ".join(f"({i + 1}) {s}" for i, s in enumerate(bagian))
    p = ("EDIT image 1 (a real photo). Keep EVERYTHING else identical: same people, faces, hijabs or hair, bags, shoes, "
         "hands, pose, background, lighting, camera angle, framing and size. The blurred strips on the far left and right "
         "are only padding: keep them as they are. "
         f"Change ONLY the clothes of {siapa}: {ubah}. Natural folds that follow the walking pose, realistic shadows. "
         "No text, no logo, no extra people.")
    return p, acuan


# ------------------------------------------------------------------ ketukan

def ketukan_sound(sound: Path) -> tuple[float, list[float]]:
    """Tempo + ketukan presisi sub-frame lewat pembaca bersama musik.tempo (dulu algoritma ini tinggal di sini)."""
    try:
        y = musik_mod._decode(sound)
    except subprocess.CalledProcessError:
        raise Ditolak("sound template tidak bisa dibaca")
    if len(y) < musik_mod.WIN + 400 * musik_mod.HOP_PRESISI:
        raise Ditolak("sound template terlalu pendek untuk dibaca ketukannya")
    bpm, beats = musik_mod.tempo(y)
    if not tempo_sah(bpm, beats):
        raise Ditolak("ketukan sound template tidak terbaca (sound terlalu pendek atau tanpa ketukan)")
    return bpm, beats


def potongan(items: list[dict], ketukan: list[float]) -> tuple[list[dict], float]:
    """Batas potong di grid ketukan (dibulatkan ke frame), urut: jalan, diam per footage, lalu end card."""
    s0 = ketukan[0]
    k = [b - s0 for b in ketukan]
    spb = (k[-1] - k[0]) / max(len(k) - 1, 1)
    def di(i):  # ketukan ke-i (diperpanjang dengan tempo rata-rata kalau sound habis)
        return k[i] if i < len(k) else k[-1] + (i - len(k) + 1) * spb
    seg, b = [], 0
    for it in items:
        for jenis, n in (("jalan", it["jalan"]["ketukan"]), ("diam", POLA["diam"])):
            seg.append({"footage": it["footage"], "jenis": jenis, "ketukan_awal": b, "ketukan_akhir": b + n})
            b += n
    seg.append({"footage": None, "jenis": "end", "ketukan_awal": b, "ketukan_akhir": b + POLA["end"]})
    for s in seg:
        f0, f1 = round(di(s["ketukan_awal"]) * FPS), round(di(s["ketukan_akhir"]) * FPS)
        s.update({"frame_awal": f0, "frame": f1 - f0, "start_ms": round(f0 * 1000 / FPS), "duration_ms": round(f1 * 1000 / FPS) - round(f0 * 1000 / FPS),
                  "ketukan_detik": round(di(s["ketukan_awal"]), 3)})
    return seg, di(seg[-1]["ketukan_akhir"])


# ------------------------------------------------------------------ tahap siapkan

def baca_job(job_dir: Path) -> tuple[dict, dict, Path]:
    job = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    out = job_dir / "out"
    out.mkdir(parents=True, exist_ok=True)
    if job.get("mode") != "outfit":
        raise Ditolak("job.json bukan mode outfit")
    o = job.get("outfit") or {}
    if o.get("tahap") not in ("siapkan", "rakit"):
        raise Ditolak("outfit.tahap harus siapkan atau rakit")
    return job, o, out


def siapkan(job_dir: Path, deteksi=deteksi_orang) -> int:
    job, o, out = baca_job(job_dir)
    if o.get("pola"):
        return siapkan_pola(job_dir, job, o, out, deteksi)
    if o.get("model_sendiri") is not True:
        raise Ditolak("AI ganti pakaian hanya untuk footage model/kreator sendiri: centang \"model sendiri\" dulu")
    progres("cek_input", 2, "Ganti Outfit")
    sumber = {s["kunci"]: Path(s["path"]) for s in job.get("sumber", []) if s.get("kunci") and s.get("path")}
    sk = o.get("sound")
    if not sk or sk not in sumber:
        raise Ditolak("sound template wajib (outfit.sound harus salah satu kunci sumber)")
    footage = [(k.partition(":")[2], p) for k, p in sumber.items() if k != sk and k.startswith("$sumber:")]
    if not footage:
        raise Ditolak("tidak ada footage")
    if len(footage) > MAKS_FOOTAGE:
        raise Ditolak(f"maksimal {MAKS_FOOTAGE} footage per video (ada {len(footage)})")
    hilang = [p.name for _, p in footage if not p.exists()] + ([sumber[sk].name] if not sumber[sk].exists() else [])
    if hilang:
        raise Ditolak("file tidak ditemukan: " + ", ".join(hilang))
    katalog = muat_katalog(job_dir, job)
    rng = random.Random(o.get("seed", 1))

    progres("ketukan", 5, "membaca ketukan sound template")
    bpm, ketukan = ketukan_sound(sumber[sk])
    spb = 60.0 / bpm
    target = o.get("target") or {}
    od = out / "outfit"
    od.mkdir(exist_ok=True)
    items, peringatan = [], []
    with tempfile.TemporaryDirectory(prefix="outfit-") as tmpd:
        tmp = Path(tmpd)
        for i, (fid, p) in enumerate(footage):
            progres("orang", 10 + 60 * i // len(footage), f"mencari orang di {p.name}")
            info = probe(p)
            rj = rencana_jalan(p, info, deteksi(p, tmp), spb, target.get(fid))
            if not rj["deteksi"]:
                peringatan.append({"level": "warn", "jenis": "orang", "teks": f"{p.name}: {teks_tanpa_orang(p)}"})
            items.append({"footage": fid, "nama": p.name, "sumber": {"lebar": info["lebar"], "tinggi": info["tinggi"], "fps": round(info["fps"], 3),
                                                                      "durasi": round(info["durasi"], 3)},
                          "jalan": rj})
    looks = usul_look([it["footage"] for it in items], katalog, o.get("look") or {}, rng)
    seg, total = potongan(items, ketukan)
    for i, it in enumerate(items):
        fid = it["footage"]
        progres("klip", 72 + 20 * i // len(items), f"klip jalan {it['nama']}")
        n = next(s["frame"] for s in seg if s["footage"] == fid and s["jenis"] == "jalan")
        src = dict(footage)[fid]
        klip, frame = od / f"{fid}_jalan.mp4", od / f"{fid}_frame.png"
        render_jalan(src, it["jalan"], n, klip, frame)
        api = frame_api(frame, od / f"{fid}_api.png")
        siapa = kalimat_target(it["jalan"]["orang"], it["jalan"]["kotak"], target.get(fid))
        look = looks[fid]
        prompt, acuan = prompt_look(siapa, look)
        it.update({"klip": f"outfit/{fid}_jalan.mp4", "frame": f"outfit/{fid}_frame.png",
                   "api": {"gambar": f"outfit/{fid}_api.png", **api}, "acuan_katalog": acuan, "prompt": prompt,
                   "target": target.get(fid) or ("semua" if it["jalan"]["orang"] >= 2 else "utama"),
                   "look": {k: (None if v is None else {kk: v[kk] for kk in ("id", "produk", "nama_produk", "jenis", "warna", "path")})
                            for k, v in look.items() if k in ("atasan", "bawahan")} | {"dipilih": look["dipilih"]},
                   "hasil": f"outfit/{fid}_hasil.png"})
    doc = {"schema": SCHEMA, "tahap": "siapkan", "status": "menunggu_gambar", "job_id": job.get("job_id"),
           "bpm": round(bpm, 1), "detik_per_ketukan": round(spb, 4), "sound": sk, "sound_mulai_detik": round(ketukan[0], 3),
           "ketukan": [round(b - ketukan[0], 3) for b in ketukan], "pola": {"jalan": list(POLA["jalan"]), "diam": POLA["diam"], "end": POLA["end"]},
           "potongan": seg, "durasi": round(total, 3), "teks_atas": o.get("teks_atas"), "items": items, "peringatan": peringatan}
    tulis_json(out / "outfit.json", doc)
    tulis_json(out / "rencana.json", {"schema": "engine-rencana/1", "status": "siap", "peringatan": peringatan,
                                      "durasi": {"akhir": round(total, 2)}, "outfit": {"tahap": "siapkan", "footage": len(items)}})
    progres("selesai", 100, f"{len(items)} footage siap dibuatkan gambar · {koma(bpm)} ketukan per menit · {koma(total)} dtk")
    return 0


# ------------------------------------------------------------------ QC & tahap rakit

def kembalikan_ukuran(hasil: Path, keluar: Path, pad_kiri: int, lebar_pad: int) -> tuple[int, int]:
    """Gambar API -> 1080x1920. Hasil 2:3 (OpenAI: frame + bingkai) -> skala ke tinggi 1920 lalu buang bingkai.
    Hasil 9:16 (beliapi / Nano Banana: penyedia sudah memotong bingkainya) -> cukup diubah ukurannya."""
    import cv2
    cv2.setNumThreads(2)  # PC server: maks 2 pekerja
    im = cv2.imread(str(hasil), cv2.IMREAD_COLOR)
    if im is None:
        raise Ditolak(f"{hasil.name}: bukan gambar")
    h0, w0 = im.shape[:2]
    if abs(w0 / h0 - W / H) < 0.03:
        cv2.imwrite(str(keluar), cv2.resize(im, (W, H), interpolation=cv2.INTER_LANCZOS4))
        return w0, h0
    lebar = int(round(w0 * H / h0))
    im = cv2.resize(im, (lebar, H), interpolation=cv2.INTER_LANCZOS4)
    kiri = int(round(pad_kiri * lebar / lebar_pad))
    im = im[:, kiri:kiri + W]
    if im.shape[1] != W:
        im = cv2.resize(im, (W, H), interpolation=cv2.INTER_LANCZOS4)
    cv2.imwrite(str(keluar), im)
    return w0, h0


def selaraskan(frame: Path, hasil: Path, kotak: dict | None) -> dict:
    """Model AI sering menggeser / memperbesar komposisi sedikit (beliapi: skala 0,97, geser 32 px), sehingga
    sambungan jalan -> diam terlihat loncat. Cocokkan latar (di luar kotak orang) ke frame asli dengan ECC
    (affine), lalu tulis ulang hasilnya di posisi frame. Gagal / tidak masuk akal -> gambar dibiarkan."""
    import cv2
    cv2.setNumThreads(2)  # PC server: maks 2 pekerja
    import numpy as np
    a = cv2.imread(str(frame))
    b = cv2.imread(str(hasil))
    if a is None or b is None or a.shape != b.shape:
        return {"diselaraskan": False}
    s = 4
    ga = cv2.cvtColor(cv2.resize(a, (W // s, H // s), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32)
    gb = cv2.cvtColor(cv2.resize(b, (W // s, H // s), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32)
    m = np.full(ga.shape, 255, np.uint8)
    if kotak:
        y0, y1 = int((kotak["y"] - 0.05) * H / s), int((kotak["y"] + kotak["h"] + 0.05) * H / s)
        x0, x1 = int((kotak["x"] - 0.08) * W / s), int((kotak["x"] + kotak["w"] + 0.08) * W / s)
        m[max(y0, 0):max(y1, 0), max(x0, 0):max(x1, 0)] = 0
    w = np.eye(2, 3, dtype=np.float32)
    try:
        cc, w = cv2.findTransformECC(ga, gb, w, cv2.MOTION_AFFINE, (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-6), m, 5)
    except cv2.error:
        return {"diselaraskan": False}
    skala = (float(w[0, 0]), float(w[1, 1]))
    geser = (float(w[0, 2]) * s, float(w[1, 2]) * s)
    if cc < 0.6 or not all(0.85 < k < 1.15 for k in skala) or max(abs(geser[0]), abs(geser[1])) > 200:
        return {"diselaraskan": False, "ecc": round(float(cc), 3)}
    if max(abs(skala[0] - 1), abs(skala[1] - 1)) < 0.003 and max(abs(geser[0]), abs(geser[1])) < 1.5:
        return {"diselaraskan": False, "ecc": round(float(cc), 3), "ket": "sudah pas"}
    w2 = w.copy()
    w2[:, 2] *= s
    out = cv2.warpAffine(b, w2, (W, H), flags=cv2.INTER_LINEAR + cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    cv2.imwrite(str(hasil), out)
    return {"diselaraskan": True, "ecc": round(float(cc), 3), "skala": [round(k, 3) for k in skala], "geser_px": [round(g, 1) for g in geser]}


def qc_gambar(frame: Path, hasil: Path, kotak: dict | None, look: dict) -> dict:
    """Cek: latar & orang lain tidak berubah (di luar kotak orang), area baju memang berubah,
    warna bawahan mendekati warna katalog."""
    import cv2
    cv2.setNumThreads(2)  # PC server: maks 2 pekerja
    import numpy as np
    a = cv2.imread(str(frame))
    b = cv2.imread(str(hasil))
    cek = []
    ukuran_ok = a is not None and b is not None and a.shape == b.shape
    cek.append({"cek": "ukuran", "lulus": ukuran_ok, "ket": "1080x1920" if ukuran_ok else "ukuran beda"})
    if not ukuran_ok:
        return {"lulus": False, "cek": cek}
    s = 4
    ga = cv2.cvtColor(cv2.resize(a, (W // s, H // s), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(float)
    gb = cv2.cvtColor(cv2.resize(b, (W // s, H // s), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(float)
    m = np.ones_like(ga, bool)
    if kotak:
        x0, y0 = int((kotak["x"] - 0.06) * W / s), int((kotak["y"] - 0.04) * H / s)
        x1, y1 = int((kotak["x"] + kotak["w"] + 0.06) * W / s), int((kotak["y"] + kotak["h"] + 0.04) * H / s)
        m[max(y0, 0):max(y1, 0), max(x0, 0):max(x1, 0)] = False
    else:
        m[:, int(0.25 * W / s):int(0.75 * W / s)] = False
    ba, bb = cv2.GaussianBlur(ga, (0, 0), 2)[m], cv2.GaussianBlur(gb, (0, 0), 2)[m]
    korelasi = float(np.corrcoef(ba, bb)[0, 1]) if ba.size > 100 and ba.std() > 1 and bb.std() > 1 else 1.0
    selisih = float(np.abs(ba - bb).mean()) if ba.size else 0.0
    latar_ok = korelasi >= 0.80 and selisih <= 22
    cek.append({"cek": "latar_tetap", "lulus": latar_ok, "ket": f"korelasi {koma(korelasi, 2)}, selisih {koma(selisih)}"})
    if kotak:
        x0, y0 = int(kotak["x"] * W), int((kotak["y"] + 0.15 * kotak["h"]) * H)
        x1, y1 = int((kotak["x"] + kotak["w"]) * W), int((kotak["y"] + 0.95 * kotak["h"]) * H)
        da = a[y0:y1, x0:x1].astype(float)
        db = b[y0:y1, x0:x1].astype(float)
        berubah = float(np.abs(da - db).mean()) if da.size else 0.0
        cek.append({"cek": "baju_berubah", "lulus": berubah >= 6, "ket": f"perubahan {koma(berubah)}"})
        if look.get("bawahan") and da.size:
            yb0, yb1 = int((kotak["y"] + 0.58 * kotak["h"]) * H), int((kotak["y"] + 0.90 * kotak["h"]) * H)
            xb0, xb1 = int((kotak["x"] + 0.15 * kotak["w"]) * W), int((kotak["x"] + 0.85 * kotak["w"]) * W)
            area = b[yb0:yb1, xb0:xb1].reshape(-1, 3).astype(float)
            if len(area) > 50:
                rgb = np.median(area, axis=0)[::-1] / 255.0
                lab_h = rgb_ke_lab(*rgb)
                lab_k = warna_rata(look["bawahan"]["path"])
                de = math.dist(lab_h, lab_k)
                # Bayangan/pencahayaan foto berbeda dari foto katalog: toleransi besar, hanya menangkap warna salah.
                cek.append({"cek": "warna_bawahan", "lulus": de <= 38, "ket": f"beda warna {de:.0f} (maks 38)"})
    return {"lulus": all(c["lulus"] for c in cek), "cek": cek}


def end_card(looks: list[dict], judul: str, sub: str, keluar: Path) -> None:
    """Foto katalog ASLI tiap look berjajar (atasan di atas, bawahan di bawah) + nama; bukan AI."""
    from PIL import Image, ImageDraw, ImageFont
    import numpy as np

    def font(p, n):
        return ImageFont.truetype(p, n) if p else ImageFont.load_default(n)

    def bersih(path):
        src = Image.open(path)
        if src.mode in ("RGBA", "LA") or (src.mode == "P" and "transparency" in src.info):
            rgba = src.convert("RGBA")
            im = Image.new("RGB", rgba.size, (255, 255, 255))
            im.paste(rgba, mask=rgba.split()[3])
        else:
            im = src.convert("RGB")
            a = np.asarray(im).astype(int)
            pj = a[3, 3]
            if abs(int(pj[1]) - int(pj[0])) > 25 and abs(int(pj[1]) - int(pj[2])) > 15:  # latar warna polos (mis. hijau)
                kand = np.abs(a - pj).sum(axis=2) < 70
            else:  # putih / kotak-kotak transparan palsu
                kand = ((a.max(axis=2) - a.min(axis=2)) < 14) & (a.min(axis=2) > 222)
            bg = np.zeros_like(kand)
            bg[0, :], bg[-1, :], bg[:, 0], bg[:, -1] = kand[0, :], kand[-1, :], kand[:, 0], kand[:, -1]
            for _ in range(4000):
                n = bg.copy()
                n[1:, :] |= bg[:-1, :]; n[:-1, :] |= bg[1:, :]; n[:, 1:] |= bg[:, :-1]; n[:, :-1] |= bg[:, 1:]  # noqa: E702
                n &= kand
                if (n == bg).all():
                    break
                bg = n
            a = np.asarray(im).copy()
            a[bg] = 255
            im = Image.fromarray(a.astype("uint8"))
        a = np.asarray(im).astype(int)
        m = np.abs(a - 255).sum(axis=2) > 40
        ys, xs = np.where(m)
        if len(xs):
            im = im.crop((max(xs.min() - 10, 0), max(ys.min() - 10, 0), min(xs.max() + 10, im.width), min(ys.max() + 10, im.height)))
        return im

    bg = Image.new("RGB", (W, H), (245, 240, 232))
    d = ImageDraw.Draw(bg)
    n = max(len(looks), 1)
    gap = 16
    kw = min(240, (W - 60 - gap * (n - 1)) // n)
    kh_a, kh_b = (400, 430) if any(lk.get("atasan") for lk in looks) else (0, 760)
    kartu_h = (kh_a + kh_b + 30) if kh_a else kh_b + 20
    y_kartu = 580
    for teks, f, y, warna in ((judul, font(FONT_B, 104), 330, (40, 32, 26)), (sub, font(FONT, 46), 470, (90, 78, 66))):
        if not teks:
            continue
        ukuran = f.size
        while d.textlength(teks, font=f) > W - 80 and ukuran > 24:
            ukuran -= 4
            f = font(FONT_B if f is not None and ukuran and teks == judul else FONT, ukuran)
        w = d.textlength(teks, font=f)
        d.text(((W - w) / 2, y), teks, font=f, fill=warna)
    x0 = (W - (n * kw + (n - 1) * gap)) // 2
    for i, lk in enumerate(looks):
        x = x0 + i * (kw + gap)
        kartu = Image.new("RGB", (kw, kartu_h), (255, 255, 255))
        y = 10
        for jenis, hh in (("atasan", kh_a), ("bawahan", kh_b)):
            if not hh:
                continue
            if lk.get(jenis):
                foto = bersih(lk[jenis]["path"])
                foto.thumbnail((kw - 20, hh))
                kartu.paste(foto, ((kw - foto.width) // 2, y + (hh - foto.height) // 2))
            y += hh + 10
        bg.paste(kartu, (x, y_kartu))
        baris = [f"{lk[j]['nama_produk']} {lk[j]['warna']}" for j in ("atasan", "bawahan") if lk.get(j)]
        for j, teks in enumerate(baris):
            ukuran = 28 if j == 0 else 26
            f = font(FONT_B if j == 0 else FONT, ukuran)
            while d.textlength(teks, font=f) > kw + gap - 4 and ukuran > 14:
                ukuran -= 2
                f = font(FONT_B if j == 0 else FONT, ukuran)
            tw = d.textlength(teks, font=f)
            d.text((x + (kw - tw) / 2, y_kartu + kartu_h + 22 + 38 * j), teks, font=f, fill=(60, 50, 42))
    bg.save(keluar)


TEKS_GAYA = {"x": 0.5, "y": 0.13, "size": 4.2, "width": 0.86, "color": "#ffffff", "bg": "#000000", "bg_opacity": 0.0,
             "bold": False, "outline": True, "align": "center", "font": "brand"}


def rakit(job_dir: Path) -> int:
    job, o, out = baca_job(job_dir)
    sdir = Path(o.get("siapkan") or "")
    sfile = sdir / "out" / "outfit.json"
    if not sfile.exists():
        raise Ditolak("hasil tahap siapkan tidak ditemukan (outfit.siapkan)")
    s = json.loads(sfile.read_text(encoding="utf-8"))
    if s.get("schema") != SCHEMA or s.get("tahap") != "siapkan":
        raise Ditolak("outfit.json tahap siapkan tidak valid")
    if s.get("mode") == "pola":
        return rakit_pola(job_dir, job, o, out, s, sdir)
    sout = sdir / "out"
    od = out / "outfit"
    od.mkdir(parents=True, exist_ok=True)
    progres("qc", 10, "memeriksa gambar AI")
    items, qc_semua, aset = [], [], []
    for i, it in enumerate(s["items"]):
        fid = it["footage"]
        mentah = sout / it["hasil"]
        if not mentah.exists():
            raise Ditolak(f"gambar AI untuk {it['nama']} belum ada")
        shutil.copy2(sout / it["klip"], od / f"{fid}_jalan.mp4")
        shutil.copy2(sout / it["frame"], od / f"{fid}_frame.png")
        akhir = od / f"{fid}_diam.png"
        asli = kembalikan_ukuran(mentah, akhir, it["api"]["pad_kiri"], it["api"]["lebar_pad"])
        sel = selaraskan(od / f"{fid}_frame.png", akhir, it["jalan"]["kotak"])
        q = qc_gambar(od / f"{fid}_frame.png", akhir, it["jalan"]["kotak"], it["look"])
        q["ukuran_api"] = f"{asli[0]}x{asli[1]}"
        q["selaras"] = sel
        qc_semua.append({"footage": fid, **q})
        items.append(it | {"qc": q, "diam": f"outfit/{fid}_diam.png"})
        n_diam = next(sg["frame"] for sg in s["potongan"] if sg["footage"] == fid and sg["jenis"] == "diam")
        klip_diam(akhir, n_diam, od / f"{fid}_diam.mp4")
        aset += [{"kunci": f"$outfit:{fid}_jalan", "path": f"out/outfit/{fid}_jalan.mp4"},
                 {"kunci": f"$outfit:{fid}_diam", "path": f"out/outfit/{fid}_diam.mp4"}]
        progres("qc", 10 + 50 * (i + 1) // len(s["items"]), f"{it['nama']}: {'lulus' if q['lulus'] else 'perlu dicek'}")
    progres("end_card", 70, "end card foto katalog asli")
    looks = [it["look"] for it in items]
    nama_atas = sorted({lk["atasan"]["nama_produk"] for lk in looks if lk.get("atasan")})
    nama_bawah = sorted({lk["bawahan"]["nama_produk"] for lk in looks if lk.get("bawahan")})
    judul = (o.get("judul_akhir") or "").strip() or "Mix & Match"
    sub = (o.get("sub_akhir") or "").strip() or " · ".join(nama_atas + nama_bawah)
    end_card(looks, judul, sub, od / "end_card.png")
    klip_diam(od / "end_card.png", s["potongan"][-1]["frame"], od / "end_card.mp4", zoom=True)
    aset.append({"kunci": "$outfit:end_card", "path": "out/outfit/end_card.mp4"})
    seg = s["potongan"]
    ops = [{"op": "set_canvas", "ratio": "9:16"}, {"op": "set_brand_logo", "on": False}, {"op": "set_loudness", "lufs": -14}]
    for sg in seg:
        media = "$outfit:end_card" if sg["jenis"] == "end" else f"$outfit:{sg['footage']}_{'jalan' if sg['jenis'] == 'jalan' else 'diam'}"
        op = {"op": "add_clip", "track_kind": "video", "media": media, "start_ms": sg["start_ms"], "duration_ms": sg["duration_ms"], "in_ms": 0}
        if sg["jenis"] == "jalan":
            op["volume"] = 0
        ops.append(op)
    end_ms = seg[-1]["start_ms"]
    total_ms = seg[-1]["start_ms"] + seg[-1]["duration_ms"]
    teks = (o.get("teks_atas") if o.get("teks_atas") is not None else s.get("teks_atas")) or ""
    if teks.strip():
        ops.append({"op": "add_clip", "track_kind": "text", "text": teks.strip()[:120], "start_ms": 0, "duration_ms": end_ms, "style": dict(TEKS_GAYA)})
    in_ms = int(round(s["sound_mulai_detik"] * 1000))
    musik_ms = total_ms
    sumber = {x["kunci"]: Path(x["path"]) for x in job.get("sumber", []) if x.get("kunci") and x.get("path")}
    peringatan_sound = []
    if s["sound"] in sumber and sumber[s["sound"]].exists():
        r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(sumber[s["sound"]])],
                           capture_output=True, text=True, stdin=subprocess.DEVNULL)
        try:
            sisa = int(float(r.stdout.strip()) * 1000) - in_ms - 34  # Motion Studio menolak klip 1 ms lebih panjang dari file
        except ValueError:
            sisa = musik_ms
        if sisa < musik_ms:
            musik_ms = max(sisa, 0)
            peringatan_sound.append({"level": "warn", "jenis": "sound", "detik": round(musik_ms / 1000, 2), "teks": f"sound template habis di {koma(musik_ms / 1000)} dtk (video {koma(total_ms / 1000)} dtk): pakai sound yang lebih panjang atau kurangi footage"})
    if musik_ms >= 100:
        ops.append({"op": "add_clip", "track_kind": "music", "media": s["sound"], "start_ms": 0, "duration_ms": musik_ms, "in_ms": in_ms, "volume": 1.0})
    lulus = all(q["lulus"] for q in qc_semua)
    cek = [{"cek": f"gambar_{q['footage']}", "lulus": q["lulus"], "ket": "; ".join(c["ket"] for c in q["cek"])} for q in qc_semua]
    cek.append({"cek": "potong_di_ketukan", "lulus": True, "ket": "batas potong = ketukan sound, dibulatkan ke frame 30 fps"})
    tulis_json(out / "ops.json", {"schema": "ms-ops/1", "mode": "u3", "aset_lokal": aset, "ops": ops})
    tulis_json(out / "qc_rencana.json", {"schema": "engine-qc-rencana/1", "lulus": lulus, "cek": cek,
                                         "butir": [{"butir": c["cek"], "lulus": c["lulus"], "nilai": c["ket"]} for c in cek]})
    mulai_diam = {sg["footage"]: round(sg["start_ms"] / 1000, 2) for sg in seg if sg["jenis"] == "diam"}
    peringatan = list(s.get("peringatan") or []) + peringatan_sound + [
        {"level": "warn", "jenis": "gambar_ai", "detik": mulai_diam.get(q["footage"], 0),
         "teks": f"{q['footage']}: gambar perlu dicek ({ket_cek(q)})"}
        for q in qc_semua if not q["lulus"]]
    tulis_json(out / "rencana.json", {"schema": "engine-rencana/1", "status": "siap", "durasi": {"akhir": round(total_ms / 1000, 2)},
                                      "dibuang": [], "hook": None, "kata_kunci": [], "efek": [],
                                      "audio": {"sfx": 0, "musik": "sound template", "musik_bpm": s["bpm"], "alasan_tanpa_musik": None},
                                      "cta": "", "peringatan": peringatan, "ragu": [], "menunggu_u3": [],
                                      "outfit": {"tahap": "rakit", "footage": len(items), "qc_lulus": lulus}})
    tulis_json(out / "outfit.json", s | {"tahap": "rakit", "status": "siap", "job_id": job.get("job_id"), "siapkan_job": s.get("job_id"),
                                          "items": items, "qc_lulus": lulus, "end_card": "outfit/end_card.png",
                                          "judul_akhir": judul, "sub_akhir": sub, "teks_atas": teks or None})
    progres("selesai", 100, f"{len(items)} gambar · {koma(total_ms / 1000)} dtk · QC {'lulus' if lulus else 'ada yang perlu dicek'}")
    return 0


# ------------------------------------------------------------------ mode pola (§33.3-33.6)

MAKS_FOOTAGE_POLA = 15
MAKS_ADEGAN = 15
DIAM_AKHIR_MIN = 1          # ketukan: diam adegan terakhir tidak dipangkas di bawah ini demi penutup
FAKTOR_MIN, FAKTOR_MAKS = 0.8, 1.25
MARGIN_LOGO = 4             # % sisi pendek (bawaan overlay Motion Studio)
LAMBAT_KECEPATAN = 0.5      # §33.10: bagian pelan diputar 50 % (2 ketukan klip memakai 1 ketukan footage)
LAMBAT_MAKS = 3             # ketukan pelan yang boleh diminta (0 = mati)
LOGO_POLA = ("kiri_tengah_kanan", "kiri_kanan", "tetap_kanan", "mati")
URUTAN_LOGO = {"kiri_tengah_kanan": ("kiri", "tengah", "kanan"), "kiri_kanan": ("kiri", "kanan"), "tetap_kanan": ("kanan",)}


def lambat_efektif(jalan: int, minta: int) -> int:
    """§33.10: ketukan pelan yang benar-benar dipakai sebuah adegan. Jalan 1 ketukan: tidak pelan. Selalu menyisakan paling sedikit
    1 ketukan jalan normal di awal (jalan 2 ketukan: pelan 1, jalan 3: paling banyak 2, dst)."""
    if minta <= 0 or jalan < 2:
        return 0
    return min(minta, jalan - 1)


def baca_lambat(o: dict) -> int:
    """outfit.lambat_ketukan: tidak ada/null = 0 (mati, perilaku lama); bilangan bulat 0-3."""
    v = o.get("lambat_ketukan")
    if v is None:
        return 0
    if not (isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= LAMBAT_MAKS):
        raise Ditolak(f"outfit.lambat_ketukan harus bilangan bulat 0-{LAMBAT_MAKS} (0 = mati)")
    return v


def baca_pola(job_dir: Path, nama: str) -> dict:
    """pola.json (beatspot-pola/1, §33.3) -> dict yang sudah diperiksa."""
    import re
    if nama != "pola.json":  # aplikasi hanya menulis pola.json; jangan biarkan job.json menunjuk berkas lain (mis. lewat ..\\)
        raise Ditolak("outfit.pola harus pola.json")
    p = job_dir / nama
    if not p.exists():
        raise Ditolak(f"{nama} tidak ditemukan di folder job")
    try:
        d = json.loads(p.read_text(encoding="utf-8"))
    except ValueError:
        raise Ditolak(f"{nama} rusak (bukan JSON)")
    if not isinstance(d, dict) or d.get("schema") != "beatspot-pola/1":
        raise Ditolak(f"{nama} harus schema beatspot-pola/1")
    ad = d.get("adegan")
    if not isinstance(ad, list) or not 1 <= len(ad) <= MAKS_ADEGAN:
        raise Ditolak(f"pola harus punya 1-{MAKS_ADEGAN} adegan")
    ids = set()
    for no, a in enumerate(ad, 1):
        i = a.get("id") if isinstance(a, dict) else None
        if not isinstance(i, str) or not re.fullmatch(r"a\d{1,2}", i) or i in ids:
            raise Ditolak(f"id adegan ke-{no} tidak sah atau kembar")
        ids.add(i)
        j, m = a.get("jalan_ketukan"), a.get("diam_ketukan")
        if not (isinstance(j, int) and not isinstance(j, bool) and 1 <= j <= 16):
            raise Ditolak(f"adegan {no}: jalan_ketukan harus bilangan bulat 1-16")
        if not (isinstance(m, int) and not isinstance(m, bool) and 0 <= m <= 16):
            raise Ditolak(f"adegan {no}: diam_ketukan harus bilangan bulat 0-16")
    if not any(a["diam_ketukan"] >= 1 for a in ad):
        raise Ditolak("pola harus punya paling sedikit 1 adegan dengan diam (ganti baju)")
    return d


def durasi_media(path: Path) -> float | None:
    """Detik video/audio lewat ffprobe; None untuk gambar diam atau file tak terbaca."""
    if not path or not Path(path).exists():
        return None
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name", "-of", "json", str(path)],
                       capture_output=True, text=True, encoding="utf-8", stdin=subprocess.DEVNULL)
    try:
        d = json.loads(r.stdout or "{}")
        jenis = {(st.get("codec_type"), st.get("codec_name")) for st in d.get("streams") or []}
        if jenis and all(t == "video" and c in ("png", "mjpeg", "webp", "bmp", "gif") for t, c in jenis):
            return None
        return float(d["format"]["duration"])
    except (KeyError, ValueError, TypeError):
        return None


def jumlah_frame(path: Path) -> tuple[int, float]:
    """(jumlah frame, fps rata-rata) video."""
    r = subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries",
                        "stream=nb_read_frames,avg_frame_rate", "-of", "json", str(path)],
                       capture_output=True, text=True, encoding="utf-8", stdin=subprocess.DEVNULL)
    st = (json.loads(r.stdout or "{}").get("streams") or [{}])[0]
    num, _, den = (st.get("avg_frame_rate") or "30/1").partition("/")
    fps = float(num) / float(den or 1) if float(den or 1) else 30.0
    return int(st.get("nb_read_frames") or 0), fps


def grid_ketukan(ketukan: list[float]):
    """(di, spb): di(i) = detik ketukan ke-i dari ketukan pertama (diperpanjang dengan tempo rata-rata)."""
    k = [b - ketukan[0] for b in ketukan]
    spb = (k[-1] - k[0]) / max(len(k) - 1, 1)

    def di(i):
        return k[i] if i < len(k) else k[-1] + (i - len(k) + 1) * spb
    return di, spb


def muat_brand(job_dir: Path, job: dict) -> dict:
    p = job_dir / (job.get("brand_kit") or "brand_kit.json")
    if not p.exists():
        return {}
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from brandkit import muat as muat_brand_kit  # noqa: E402  (milik venus)
    try:
        return muat_brand_kit(p)
    except Exception as e:  # noqa: BLE001  Brand Kit rusak tidak boleh menjatuhkan job: penutup & logo dilewati
        print(f"[outfit] brand_kit tidak terbaca: {e}", file=sys.stderr)
        return {}


AMBANG_GERAK_FRAME = 0.3   # selisih antar-frame berurutan (0-255): gerakan jelas
AMBANG_GERAK_AKHIR = 0.3   # selisih dengan frame TERAKHIR file: gambar masih berubah pelan (pudar, zoom lambat)


def waktu_aktif(path: Path) -> float | None:
    """Detik terakhir video penutup yang masih bergerak; None bila tak terbaca. Dua ukuran, diambil yang paling akhir:
    (1) frame terakhir yang beda jelas dari frame sebelumnya, (2) frame terakhir yang masih beda dari frame TERAKHIR file
    (menangkap pudar/zoom pelan yang selisih antar-framenya kecil tetapi menumpuk)."""
    try:
        import cv2
        import numpy as np
    except ImportError:
        return None
    cap = buka_video(cv2, path)  # PC server: maks 2 pekerja
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    frames: list = []
    prev, terakhir = None, 0
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        g = cv2.resize(cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY), (96, 170)).astype("float32")
        if prev is not None and float(np.abs(g - prev).mean()) > AMBANG_GERAK_FRAME:
            terakhir = len(frames)
        frames.append(np.rint(g).astype("uint8"))  # hemat memori: 16 KB per frame
        prev = g
    cap.release()
    if not frames:
        return None
    akhir = frames[-1]
    for i in range(len(frames) - 1, -1, -1):
        if float(np.abs(frames[i].astype("float32") - akhir.astype("float32")).mean()) > AMBANG_GERAK_AKHIR:
            terakhir = max(terakhir, i)
            break
    return (terakhir + 1) / fps


def rencana_penutup(brand: dict, spb: float) -> dict | None:
    """Penutup Brand Kit (§33.5): N ketukan = floor(panjang / spb), minimal 1, tidak pernah melebihi panjang file.
    Video dipotong di N ketukan (faktor 1); hanya bila gerakannya masih berlangsung sesudah itu, dimampatkan seperlunya
    (faktor >= 0,8). None = brand tanpa penutup."""
    pen = brand.get("penutup") or {}
    aset = next((a for a in brand.get("aset", []) if pen.get("aset") and a.get("kunci") == pen["aset"] and a.get("lisensi_iklan", True)
                 and a.get("path") and Path(a["path"]).exists()), None)
    if not aset:
        return None
    dur = durasi_media(Path(aset["path"]))
    gambar = dur is None and Path(aset["path"]).suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".bmp")
    if dur is None:
        if not gambar:
            return None
        dur = float(pen.get("detik") or 2.0)
    n = max(1, int(dur / spb + 1e-9))
    faktor = 1.0
    if n * spb > dur + 1e-9:  # file lebih pendek dari 1 ketukan: terpaksa diregang sedikit (batas FAKTOR_MAKS)
        faktor = min(FAKTOR_MAKS, n * spb / dur)
    elif not gambar:
        aktif = waktu_aktif(Path(aset["path"]))
        if aktif and aktif > n * spb + 0.05:
            faktor = max(FAKTOR_MIN, n * spb / min(aktif, dur))
    # ekor buatan mesin: file lebih pendek dari 1 ketukan -> frame terakhir diulang sampai pas ketukan (§33.5)
    ekor = max(0.0, n * spb - dur * faktor) if (not gambar and n * spb > dur + 1e-9) else 0.0
    return {"kunci": aset["kunci"], "path": aset["path"], "gambar": gambar, "detik_file": round(dur, 3), "ketukan": n,
            "faktor": round(faktor, 4), "ekor_diam": round(ekor, 3)}


def render_penutup(info: dict, frames: int, keluar: Path) -> None:
    """Penutup -> klip 1080x1920 30 fps tepat `frames` frame tampil (+1 frame cadangan). Bawaan: dipotong di panjang
    ketukannya, tanpa diregang (faktor 1). Faktor < 1 (§33.5) hanya bila gerakan file masih berlangsung sesudah itu."""
    src = Path(info["path"])
    if info["gambar"]:
        klip_diam(src, frames, keluar)
        return
    faktor = float(info.get("faktor") or 1.0)
    vf = (f"setpts=(PTS-STARTPTS)*{faktor:.6f},fps={FPS},scale={W}:{H}:force_original_aspect_ratio=increase:flags=lanczos,"
          f"crop={W}:{H},setsar=1,tpad=stop_mode=clone:stop=-1")  # ulang frame terakhir sebanyak perlu; -frames:v memotong
    ffmpeg(["-i", str(src), "-map", "0:v:0", "-dn", "-map_metadata", "-1", "-an", "-vf", vf, "-frames:v", str(frames + 1), "-c:v", "libx264", "-crf", "17", "-preset", "medium",
            "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-r", str(FPS), str(keluar)])


def potongan_pola(items: list[dict], ketukan: list[float], penutup: dict | None) -> tuple[list[dict], float]:
    """Batas potong di grid ketukan (dibulatkan ke frame): jalan + diam per adegan (diam 0 dilewati), lalu penutup/end card."""
    di, _ = grid_ketukan(ketukan)
    seg, b = [], 0
    for it in items:
        for jenis, n in (("jalan", it["jalan"]["ketukan"]), ("diam", it["diam_ketukan"])):
            if n > 0:
                seg.append({"footage": it["footage"], "adegan": it["footage"], "jenis": jenis, "ketukan_awal": b, "ketukan_akhir": b + n})
                b += n
    if penutup:
        seg.append({"footage": None, "adegan": None, "jenis": penutup["jenis"], "ketukan_awal": b, "ketukan_akhir": b + penutup["ketukan"]})
    for s in seg:
        f0, f1 = round(di(s["ketukan_awal"]) * FPS), round(di(s["ketukan_akhir"]) * FPS)
        s.update({"frame_awal": f0, "frame": f1 - f0, "start_ms": round(f0 * 1000 / FPS),
                  "duration_ms": round(f1 * 1000 / FPS) - round(f0 * 1000 / FPS), "ketukan_detik": round(di(s["ketukan_awal"]), 3)})
    return seg, di(seg[-1]["ketukan_akhir"])


def posisi_logo(mode: str, n: int) -> list[str | None]:
    if mode == "mati":
        return [None] * n
    u = URUTAN_LOGO[mode]
    return [u[i % len(u)] for i in range(n)]


def siapkan_pola(job_dir: Path, job: dict, o: dict, out: Path, deteksi=deteksi_orang) -> int:
    if o.get("model_sendiri") is not True:
        raise Ditolak("AI ganti pakaian hanya untuk footage model/kreator sendiri: centang \"model sendiri\" dulu")
    progres("cek_input", 2, "Ganti Outfit (ikut pola)")
    pola = baca_pola(job_dir, str(o["pola"]))
    sumber = {s["kunci"]: Path(s["path"]) for s in job.get("sumber", []) if s.get("kunci") and s.get("path")}
    sk = o.get("sound")
    if not sk or sk not in sumber:
        raise Ditolak("sound template wajib (outfit.sound harus salah satu kunci sumber)")
    footage = {k.partition(":")[2]: p for k, p in sumber.items() if k != sk and k.startswith("$sumber:")}
    if not footage:
        raise Ditolak("tidak ada footage")
    if len(footage) > MAKS_FOOTAGE_POLA:
        raise Ditolak(f"maksimal {MAKS_FOOTAGE_POLA} footage per video (ada {len(footage)})")
    daftar = o.get("adegan")
    if not isinstance(daftar, list) or [a.get("id") if isinstance(a, dict) else None for a in daftar] != [a["id"] for a in pola["adegan"]]:
        raise Ditolak("outfit.adegan harus memuat id adegan yang sama dengan pola.json, dengan urutan yang sama")
    pakai = {}
    for no, a in enumerate(daftar, 1):
        if a.get("footage") not in footage:
            raise Ditolak(f"adegan {no}: footage {a.get('footage')} tidak ada di sumber")
        pakai[a["id"]] = a["footage"]
    hilang = sorted({footage[f].name for f in pakai.values() if not footage[f].exists()} | ({sumber[sk].name} if not sumber[sk].exists() else set()))
    if hilang:
        raise Ditolak("file tidak ditemukan: " + ", ".join(hilang))
    ids = [a["id"] for a in pola["adegan"]]
    perlu = {a["id"]: a["diam_ketukan"] >= 1 for a in pola["adegan"]}
    kunci = o.get("kunci") or []
    if not isinstance(kunci, list) or any(k not in ids for k in kunci):
        raise Ditolak("outfit.kunci harus berisi id adegan yang ada di pola")
    kunci = [k for k in ids if k in kunci]
    look_pil = o.get("look") or {}
    katalog = muat_katalog(job_dir, job)
    for k in kunci:
        no = ids.index(k) + 1
        if not perlu[k]:
            raise Ditolak(f"adegan {no} tidak ganti baju (diam 0): tidak bisa dikunci")
        lk = look_pil.get(k)
        if not isinstance(lk, dict) or "atasan" not in lk or "bawahan" not in lk:
            raise Ditolak(f"adegan {no} terkunci: look wajib lengkap (atasan dan bawahan; isi null bila tanpa)")
        for jenis in ("atasan", "bawahan"):
            if lk[jenis] is not None and lk[jenis] not in katalog:
                raise Ditolak(f"adegan {no} terkunci: produk {nama_produk_katalog(job_dir, job, lk[jenis])} tidak ada di katalog")
        if lk["atasan"] is None and lk["bawahan"] is None:
            raise Ditolak(f"adegan {no} terkunci: look kosong")
    logo_pola = o.get("logo_pola") or "kiri_tengah_kanan"
    if logo_pola not in LOGO_POLA:
        raise Ditolak(f"outfit.logo_pola harus salah satu dari {', '.join(LOGO_POLA)}")
    pen_pil = o.get("penutup") or "brand"
    if pen_pil not in ("brand", "katalog", "tanpa"):
        raise Ditolak("outfit.penutup harus brand, katalog, atau tanpa")
    lambat_minta = baca_lambat(o)
    rng = random.Random(o.get("seed", 1))

    progres("ketukan", 5, "membaca ketukan sound template")
    bpm, ketukan = ketukan_sound(sumber[sk])
    di, spb = grid_ketukan(ketukan)
    peringatan = []
    if pola.get("bpm") and abs(bpm - float(pola["bpm"])) / float(pola["bpm"]) > 0.02:
        peringatan.append({"level": "warn", "jenis": "tempo_beda", "teks": f"sound ini {koma(bpm)} ketukan per menit, pola dibaca dari {koma(float(pola['bpm']))} ketukan per menit: potongan tetap di ketukan, durasi bergeser"})
    target = o.get("target") or {}
    od = out / "outfit"
    od.mkdir(exist_ok=True)

    items, info_f, jalur_f, terpakai = [], {}, {}, {}
    # Cek panjang SEMUA footage dulu (murah) sebelum deteksi orang yang berat; nama yang ditampilkan = nama dari app (kunci sumber).
    for i, a in enumerate(pola["adegan"]):
        fid = pakai[a["id"]]
        if fid not in info_f:
            info_f[fid] = probe(footage[fid])
        lb = lambat_efektif(a["jalan_ketukan"], lambat_minta)
        butuh = (a["jalan_ketukan"] - lb * (1 - LAMBAT_KECEPATAN)) * spb + 0.1  # bagian pelan memakai footage lebih pendek
        if info_f[fid]["durasi"] < butuh:
            raise Ditolak(f"adegan {i + 1} ({fid}): footage terlalu pendek ({koma(info_f[fid]['durasi'])} dtk), butuh {koma(butuh)} dtk")
    with tempfile.TemporaryDirectory(prefix="outfit-") as tmpd:
        tmp = Path(tmpd)
        for i, a in enumerate(pola["adegan"]):
            aid, fid = a["id"], pakai[a["id"]]
            p = footage[fid]
            progres("orang", 10 + 55 * i // len(pola["adegan"]), f"adegan {i + 1}: mencari orang di {fid}")
            if fid not in jalur_f:
                jalur_f[fid] = deteksi(p, tmp)
            info = info_f[fid]
            rj = rencana_jalan(p, info, jalur_f[fid], spb, target.get(aid), jumlah=a["jalan_ketukan"], hindari=terpakai.get(fid, ()),
                              lambat=lambat_efektif(a["jalan_ketukan"], lambat_minta))
            seg_ini = (rj["mulai"], rj["mulai"] + detik_sumber(rj))
            for (m0, m1) in terpakai.get(fid, ()):
                tindih = max(0.0, min(m1, seg_ini[1]) - max(m0, seg_ini[0]))
                pendek = min(m1 - m0, seg_ini[1] - seg_ini[0])
                if pendek > 0 and tindih / pendek >= 0.9:
                    peringatan.append({"level": "warn", "jenis": "footage_ulang", "teks": f"adegan {i + 1} ({fid}): gerakan jalan sama dengan adegan sebelumnya dari footage ini; pilih footage lain bila ingin beda"})
                    break
            terpakai.setdefault(fid, []).append(seg_ini)
            if lambat_minta and lambat_efektif(a["jalan_ketukan"], lambat_minta) < lambat_minta:
                lb = lambat_efektif(a["jalan_ketukan"], lambat_minta)
                peringatan.append({"level": "info", "jenis": "lambat_dikurangi", "teks": f"adegan {i + 1}: jalannya hanya {a['jalan_ketukan']} ketukan, jadi melambatnya "
                                   + (f"dipendekkan jadi {lb} ketukan" if lb else "dilewati")})
            if not rj["deteksi"]:
                peringatan.append({"level": "warn", "jenis": "orang", "teks": f"adegan {i + 1} ({fid}): {teks_tanpa_orang(p)}"})
            items.append({"footage": aid, "adegan": aid, "sumber_footage": fid, "nama": p.name,
                          "sumber": {"lebar": info["lebar"], "tinggi": info["tinggi"], "fps": round(info["fps"], 3), "durasi": round(info["durasi"], 3)},
                          "jalan": rj, "diam_ketukan": a["diam_ketukan"], "terkunci": aid in kunci, "perlu_gambar": perlu[aid],
                          "logo_posisi": None})
    ada_gambar = [it["footage"] for it in items if it["perlu_gambar"]]
    looks = usul_look(ada_gambar, katalog, {k: look_pil[k] for k in ada_gambar if isinstance(look_pil.get(k), dict)}, rng, kunci=set(kunci), sebar=True)

    # Penutup: kelipatan ketukan, dipasang di dalam panjang sound (diam adegan terakhir dipangkas sampai DIAM_AKHIR_MIN).
    brand = muat_brand(job_dir, job)
    penutup, dipangkas, rencana_pen = None, 0, None
    if pen_pil == "brand":
        rencana_pen = rencana_penutup(brand, spb)
        if rencana_pen:
            penutup = {"jenis": "penutup", "ketukan": rencana_pen["ketukan"]}
            if rencana_pen["ekor_diam"] > 0.01:
                peringatan.append({"level": "warn", "jenis": "penutup_pendek", "teks": f"video penutup Brand Kit terlalu pendek ({koma(rencana_pen['detik_file'])} dtk), ujungnya dibuat diam {koma(rencana_pen['ekor_diam'])} dtk"})
        else:
            peringatan.append({"level": "warn", "jenis": "penutup_kosong", "teks": "Brand Kit belum punya video penutup"})
    elif pen_pil == "katalog":
        penutup = {"jenis": "end", "ketukan": POLA["end"]}
    sound_dur = durasi_media(sumber[sk])
    if penutup and pen_pil == "brand" and sound_dur:
        sisa = sound_dur - ketukan[0] - 0.034
        k_maks = 0
        while di(k_maks + 1) + 1 / 60 <= sisa:
            k_maks += 1
        total_k = sum(it["jalan"]["ketukan"] + it["diam_ketukan"] for it in items) + penutup["ketukan"]
        lebih = total_k - k_maks
        akhir = items[-1]
        if lebih > 0 and akhir["diam_ketukan"] > 0:
            baru = max(akhir["diam_ketukan"] - lebih, min(akhir["diam_ketukan"], DIAM_AKHIR_MIN))
            dipangkas = akhir["diam_ketukan"] - baru
            akhir["diam_ketukan"] = baru
    seg, total = potongan_pola(items, ketukan, penutup)
    for it, pos in zip(items, posisi_logo(logo_pola, len(items))):
        it["logo_posisi"] = pos

    for i, it in enumerate(items):
        aid = it["footage"]
        progres("klip", 68 + 24 * i // len(items), f"klip jalan adegan {i + 1}")
        n = next(s["frame"] for s in seg if s["footage"] == aid and s["jenis"] == "jalan")
        src = footage[it["sumber_footage"]]
        klip = od / f"{aid}_jalan.mp4"
        it["klip"] = f"outfit/{aid}_jalan.mp4"
        if not it["perlu_gambar"]:  # ganti footage tanpa ganti baju: klip jalan saja
            with tempfile.TemporaryDirectory(prefix="outfit-f-") as t2:
                render_jalan(src, it["jalan"], n, klip, Path(t2) / "f.png")
            it.update({"frame": None, "api": None, "acuan_katalog": [], "prompt": None, "target": None, "look": None, "hasil": None})
            continue
        frame = od / f"{aid}_frame.png"
        render_jalan(src, it["jalan"], n, klip, frame)
        api = frame_api(frame, od / f"{aid}_api.png")
        siapa = kalimat_target(it["jalan"]["orang"], it["jalan"]["kotak"], target.get(aid))
        look = looks[aid]
        prompt, acuan = prompt_look(siapa, look)
        it.update({"frame": f"outfit/{aid}_frame.png", "api": {"gambar": f"outfit/{aid}_api.png", **api}, "acuan_katalog": acuan, "prompt": prompt,
                   "target": target.get(aid) or ("semua" if it["jalan"]["orang"] >= 2 else "utama"),
                   "look": {k: (None if v is None else {kk: v[kk] for kk in ("id", "produk", "nama_produk", "jenis", "warna", "path")})
                            for k, v in look.items() if k in ("atasan", "bawahan")} | {"dipilih": look["dipilih"]},
                   "hasil": f"outfit/{aid}_hasil.png"})
    pen_doc = {"jenis": pen_pil if penutup else "tanpa", "aset": rencana_pen["kunci"] if rencana_pen else None,
               "ketukan": penutup["ketukan"] if penutup else 0, "detik_file": rencana_pen["detik_file"] if rencana_pen else None,
               "faktor": rencana_pen["faktor"] if rencana_pen else None, "ekor_diam": rencana_pen["ekor_diam"] if rencana_pen else 0.0,
               "dipangkas_ketukan": dipangkas}
    if rencana_pen:
        sg = seg[-1]
        progres("penutup", 94, "penutup brand pas ketukan")
        render_penutup(rencana_pen, sg["frame"], od / "penutup.mp4")
        pen_doc["file"] = "outfit/penutup.mp4"
    if dipangkas:
        peringatan.append({"level": "info", "jenis": "diam_dipangkas", "teks": f"diam adegan terakhir dipangkas {dipangkas} ketukan supaya penutup muat di dalam sound"})
    doc = {"schema": SCHEMA, "mode": "pola", "tahap": "siapkan", "status": "menunggu_gambar", "job_id": job.get("job_id"),
           "bpm": round(bpm, 1), "detik_per_ketukan": round(spb, 4), "sound": sk, "sound_mulai_detik": round(ketukan[0], 3),
           "ketukan": [round(b - ketukan[0], 3) for b in ketukan],
           "pola": {"asal": pola.get("asal"), "bpm_pola": pola.get("bpm"), "adegan": len(items), "ketukan_mulai": pola.get("ketukan_mulai", 0)},
           "potongan": seg, "durasi": round(total, 3), "teks_atas": o.get("teks_atas"), "items": items, "penutup": pen_doc,
           "logo": {"pola": logo_pola, "posisi": [it["logo_posisi"] for it in items]}, "peringatan": peringatan}
    if lambat_minta:  # field baru hanya bila dipakai: job lama menghasilkan dokumen yang sama persis
        doc["lambat"] = {"ketukan": lambat_minta, "kecepatan": LAMBAT_KECEPATAN}
    tulis_json(out / "outfit.json", doc)
    tulis_json(out / "rencana.json", {"schema": "engine-rencana/1", "status": "siap", "peringatan": peringatan,
                                      "durasi": {"akhir": round(total, 2)}, "outfit": {"tahap": "siapkan", "footage": len(items), "adegan": len(items)}})
    progres("selesai", 100, f"{len(items)} adegan siap dibuatkan gambar · {koma(bpm)} ketukan per menit · {koma(total)} dtk")
    return 0


def ops_logo(brand: dict, seg: list[dict], items: list[dict]) -> tuple[list[dict], list[dict]]:
    """Klip overlay logo per rentang posisi (§33.6): berganti tepat di batas adegan, tidak tampil di penutup."""
    posisi = {it["footage"]: it.get("logo_posisi") for it in items}
    if not any(posisi.values()):
        return [], []
    aturan = brand.get("logo_aturan") or {}
    if not (brand.get("logo") and aturan.get("aset")):
        return [], [{"level": "warn", "jenis": "logo_kosong", "teks": "Brand Kit belum punya logo: logo tidak dipasang"}]
    skala, opasitas = float(aturan.get("ukuran") or 18), float(aturan.get("opasitas") or 1)
    rentang: list[list] = []
    for sg in seg:
        pos = posisi.get(sg["footage"]) if sg["footage"] else None
        if not pos:
            continue
        akhir = sg["start_ms"] + sg["duration_ms"]
        if rentang and rentang[-1][0] == pos and rentang[-1][2] == sg["start_ms"]:
            rentang[-1][2] = akhir
        else:
            rentang.append([pos, sg["start_ms"], akhir])
    ops = []
    for pos, a, b in rentang:
        if pos == "kiri":
            ov = {"pos": "tl", "dx": 0, "dy": 0}
        elif pos == "kanan":
            ov = {"pos": "tr", "dx": 0, "dy": 0}
        else:
            ov = {"pos": "tl", "dx": round((1 - skala / 100) / 2 - MARGIN_LOGO / 100, 4), "dy": 0}
        ops.append({"op": "add_clip", "track_kind": "overlay", "media": aturan["aset"], "start_ms": a, "duration_ms": b - a,
                    "overlay": ov | {"skala": skala, "opasitas": opasitas, "margin": MARGIN_LOGO, "layer": 900}})
    return ops, []


def rakit_pola(job_dir: Path, job: dict, o: dict, out: Path, s: dict, sdir: Path) -> int:
    sout = sdir / "out"
    od = out / "outfit"
    od.mkdir(parents=True, exist_ok=True)
    progres("qc", 10, "memeriksa gambar AI")
    items, qc_semua, aset = [], [], []
    n_img = max(1, sum(1 for it in s["items"] if it.get("perlu_gambar", True)))
    selesai = 0
    for it in s["items"]:
        aid = it["footage"]
        shutil.copy2(sout / it["klip"], od / f"{aid}_jalan.mp4")
        aset.append({"kunci": f"$outfit:{aid}_jalan", "path": f"out/outfit/{aid}_jalan.mp4"})
        if not it.get("perlu_gambar", True):
            items.append(it | {"qc": None, "diam": None})
            continue
        mentah = sout / it["hasil"]
        if not mentah.exists():
            raise Ditolak(f"gambar AI untuk adegan {aid.lstrip('a')} ({it['nama']}) belum ada")
        shutil.copy2(sout / it["frame"], od / f"{aid}_frame.png")
        akhir = od / f"{aid}_diam.png"
        asli = kembalikan_ukuran(mentah, akhir, it["api"]["pad_kiri"], it["api"]["lebar_pad"])
        sel = selaraskan(od / f"{aid}_frame.png", akhir, it["jalan"]["kotak"])
        q = qc_gambar(od / f"{aid}_frame.png", akhir, it["jalan"]["kotak"], it["look"])
        q["ukuran_api"] = f"{asli[0]}x{asli[1]}"
        q["selaras"] = sel
        qc_semua.append({"footage": aid, **q})
        items.append(it | {"qc": q, "diam": f"outfit/{aid}_diam.png"})
        n_diam = next(sg["frame"] for sg in s["potongan"] if sg["footage"] == aid and sg["jenis"] == "diam")
        klip_diam(akhir, n_diam, od / f"{aid}_diam.mp4")
        aset.append({"kunci": f"$outfit:{aid}_diam", "path": f"out/outfit/{aid}_diam.mp4"})
        selesai += 1
        progres("qc", 10 + 50 * selesai // n_img, f"adegan {aid.lstrip('a')}: {'lulus' if q['lulus'] else 'perlu dicek'}")
    seg = s["potongan"]
    pen = s.get("penutup") or {}
    pen = pen | {"jenis": {"brand": "penutup", "katalog": "end"}.get(pen.get("jenis"), pen.get("jenis"))}
    judul = sub = None
    looks = [it["look"] for it in items if it.get("perlu_gambar", True)]
    if pen.get("jenis") == "end":
        progres("end_card", 70, "end card foto katalog asli")
        nama_atas = sorted({lk["atasan"]["nama_produk"] for lk in looks if lk.get("atasan")})
        nama_bawah = sorted({lk["bawahan"]["nama_produk"] for lk in looks if lk.get("bawahan")})
        judul = (o.get("judul_akhir") or "").strip() or "Mix & Match"
        sub = (o.get("sub_akhir") or "").strip() or " · ".join(nama_atas + nama_bawah)
        end_card(looks, judul, sub, od / "end_card.png")
        klip_diam(od / "end_card.png", seg[-1]["frame"], od / "end_card.mp4", zoom=True)
        aset.append({"kunci": "$outfit:end_card", "path": "out/outfit/end_card.mp4"})
    elif pen.get("jenis") == "penutup":
        if not (sout / "outfit" / "penutup.mp4").exists():
            raise Ditolak("klip penutup dari tahap siapkan tidak ditemukan")
        shutil.copy2(sout / "outfit" / "penutup.mp4", od / "penutup.mp4")
        aset.append({"kunci": "$outfit:penutup", "path": "out/outfit/penutup.mp4"})
    ops = [{"op": "set_canvas", "ratio": "9:16"}, {"op": "set_brand_logo", "on": False}, {"op": "set_loudness", "lufs": -14}]
    for sg in seg:
        media = {"end": "$outfit:end_card", "penutup": "$outfit:penutup"}.get(sg["jenis"]) or f"$outfit:{sg['footage']}_{sg['jenis']}"
        op = {"op": "add_clip", "track_kind": "video", "media": media, "start_ms": sg["start_ms"], "duration_ms": sg["duration_ms"], "in_ms": 0}
        if sg["jenis"] == "jalan":
            op["volume"] = 0
        ops.append(op)
    total_ms = seg[-1]["start_ms"] + seg[-1]["duration_ms"]
    end_ms = next((sg["start_ms"] for sg in seg if sg["jenis"] in ("penutup", "end")), total_ms)
    teks = (o.get("teks_atas") if o.get("teks_atas") is not None else s.get("teks_atas")) or ""
    if teks.strip() and end_ms >= 100:
        ops.append({"op": "add_clip", "track_kind": "text", "text": teks.strip()[:120], "start_ms": 0, "duration_ms": end_ms, "style": dict(TEKS_GAYA)})
    brand = muat_brand(job_dir, job)
    logo_ops, peringatan_logo = ops_logo(brand, seg, items)
    ops += logo_ops
    in_ms = int(round(s["sound_mulai_detik"] * 1000))
    musik_ms = total_ms
    sumber = {x["kunci"]: Path(x["path"]) for x in job.get("sumber", []) if x.get("kunci") and x.get("path")}
    peringatan_sound = []
    if s["sound"] in sumber and sumber[s["sound"]].exists():
        d = durasi_media(sumber[s["sound"]])
        sisa = int(d * 1000) - in_ms - 34 if d is not None else musik_ms  # Motion Studio menolak klip 1 ms lebih panjang dari file
        if sisa < musik_ms:
            musik_ms = max(sisa, 0)
            peringatan_sound.append({"level": "warn", "jenis": "sound", "detik": round(musik_ms / 1000, 2), "teks": f"sound template habis di {koma(musik_ms / 1000)} dtk (video {koma(total_ms / 1000)} dtk): pakai sound yang lebih panjang atau kurangi adegan"})
    if musik_ms >= 100:
        ops.append({"op": "add_clip", "track_kind": "music", "media": s["sound"], "start_ms": 0, "duration_ms": musik_ms, "in_ms": in_ms, "volume": 1.0})
    lulus = all(q["lulus"] for q in qc_semua)
    cek = [{"cek": f"gambar_{q['footage']}", "lulus": q["lulus"], "ket": "; ".join(c["ket"] for c in q["cek"])} for q in qc_semua]
    cek.append({"cek": "potong_di_ketukan", "lulus": True, "ket": "batas potong = ketukan sound, dibulatkan ke frame 30 fps"})
    tulis_json(out / "ops.json", {"schema": "ms-ops/1", "mode": "u3", "aset_lokal": aset, "ops": ops})
    tulis_json(out / "qc_rencana.json", {"schema": "engine-qc-rencana/1", "lulus": lulus, "cek": cek,
                                         "butir": [{"butir": c["cek"], "lulus": c["lulus"], "nilai": c["ket"]} for c in cek]})
    mulai_diam = {sg["footage"]: round(sg["start_ms"] / 1000, 2) for sg in seg if sg["jenis"] == "diam"}
    peringatan = list(s.get("peringatan") or []) + peringatan_logo + peringatan_sound + [
        {"level": "warn", "jenis": "gambar_ai", "detik": mulai_diam.get(q["footage"], 0),
         "teks": f"adegan {q['footage'].lstrip('a')}: gambar perlu dicek ({ket_cek(q)})"}
        for q in qc_semua if not q["lulus"]]
    tulis_json(out / "rencana.json", {"schema": "engine-rencana/1", "status": "siap", "durasi": {"akhir": round(total_ms / 1000, 2)},
                                      "dibuang": [], "hook": None, "kata_kunci": [], "efek": [],
                                      "audio": {"sfx": 0, "musik": "sound template", "musik_bpm": s["bpm"], "alasan_tanpa_musik": None},
                                      "cta": "", "peringatan": peringatan, "ragu": [], "menunggu_u3": [],
                                      "outfit": {"tahap": "rakit", "footage": len(items), "adegan": len(items), "qc_lulus": lulus}})
    tulis_json(out / "outfit.json", s | {"tahap": "rakit", "status": "siap", "job_id": job.get("job_id"), "siapkan_job": s.get("job_id"),
                                          "items": items, "qc_lulus": lulus, "end_card": "outfit/end_card.png" if pen.get("jenis") == "end" else None,
                                          "judul_akhir": judul, "sub_akhir": sub, "teks_atas": teks or None, "peringatan": peringatan})
    progres("selesai", 100, f"{len(items)} adegan · {koma(total_ms / 1000)} dtk · QC {'lulus' if lulus else 'ada yang perlu dicek'}")
    return 0


def jalankan(job_dir: Path, deteksi=deteksi_orang) -> int:
    job, o, out = baca_job(job_dir)
    return siapkan(job_dir, deteksi) if o["tahap"] == "siapkan" else rakit(job_dir)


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
