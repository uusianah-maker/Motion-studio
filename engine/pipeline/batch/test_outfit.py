"""Tes Beat Spot Ganti Outfit (Â§29) dan Ganti Outfit membaca pola (Â§33.3-33.6, kelas OutfitPola). Jalankan (Python Batch: OpenCV + Pillow):
  <BATCH_PY> -m unittest pipeline/batch/test_outfit.py
Video & sound sintetis (ffmpeg), deteksi orang palsu; tanpa API, tanpa model.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import unittest.mock
from pathlib import Path

try:
    import PIL, cv2  # noqa: F401,E401
except ImportError as _e:  # pragma: no cover
    raise SystemExit("Tes ini butuh Pillow + OpenCV: jalankan dengan Python Batch (<TOOLS>\\demucs-venv\\Scripts\\python), bukan .venv. Lihat pipeline/batch/README.md")

sys.path.insert(0, str(Path(__file__).resolve().parent))
import outfit  # noqa: E402


def ff(*a):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", *a], check=True, stdin=subprocess.DEVNULL)


def jenis_aliran(p) -> list[str]:
    return subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", str(p)],
                          capture_output=True, text=True).stdout.split()


class Data:
    """Footage 1080x1920 (bergerak), sound klik 120 BPM, katalog 2 atasan + 2 bawahan."""

    def __init__(self, d: Path):
        from PIL import Image
        self.d = d
        self.vid = []
        for i, dur in enumerate((3.0, 1.8, 3.0)):
            p = d / f"f{i}.mp4"
            # -timecode menambah aliran data (tmcd) seperti footage kamera sungguhan (DJI): klip hasil harus bersih darinya.
            ff("-f", "lavfi", "-i", f"testsrc2=size=1080x1920:rate=30:duration={dur}", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-timecode", "00:00:00:00", str(p))
            assert "data" in jenis_aliran(p)  # bukti: footage uji memang punya aliran data
            self.vid.append(p)
        self.snd = d / "snd.wav"
        # Klik tajam tiap 0,5 dtk (120 BPM), mulai 0,25 dtk.
        ff("-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t-0.25\\,0.5)\\,0.012)\\,sin(2*PI*2000*t)\\,0)':s=22050:d=20", str(self.snd))
        kat = []
        for j, (jenis, nama, warna) in enumerate((("atasan", "Kemeja", [("biru", (120, 150, 230)), ("krem", (235, 215, 170))]),
                                                  ("bawahan", "Kulot", [("hitam", (20, 20, 20)), ("ivory", (240, 235, 220))]))):
            ws = []
            for wid, rgb in warna:
                im = Image.new("RGB", (400, 600), (255, 255, 255))
                im.paste(Image.new("RGB", (200, 400), rgb), (100, 100))
                f = d / f"{nama}-{wid}.png"
                im.save(f)
                ws.append({"id": wid, "nama": wid.title(), "path": str(f).replace("\\", "/")})
            kat.append({"id": nama.lower(), "nama": nama, "jenis": jenis, "deskripsi": "", "warna": ws})
        self.katalog = {"schema": "katalog-produk/1", "produk": kat}

    def job(self, nama: str, **o) -> Path:
        j = self.d / nama
        j.mkdir()
        (j / "katalog.json").write_text(json.dumps(self.katalog), encoding="utf-8")
        sumber = [{"kunci": f"$sumber:f{i}", "path": str(p)} for i, p in enumerate(self.vid)] + [{"kunci": "$sumber:snd", "path": str(self.snd)}]
        cfg = {"tahap": "siapkan", "sound": "$sumber:snd", "model_sendiri": True, "teks_atas": "uji", "seed": 1} | o
        (j / "job.json").write_text(json.dumps({"job_id": nama, "mode": "outfit", "katalog": "katalog.json", "sumber": sumber, "outfit": cfg}), encoding="utf-8")
        return j


def deteksi_palsu(video, tmp):
    """Satu orang di tengah, berjalan sedikit ke kanan, tinggi 45 % frame."""
    return [{"id": "person-1", "label": "person", "titik": [{"t": t / 6, "x": 0.35 + 0.01 * t / 6, "y": 0.35, "w": 0.2, "h": 0.45, "skor": 0.8} for t in range(0, 24)]}]


class GantiOutfit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="uji-outfit-"))
        cls.data = Data(cls.tmp)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def siapkan(self, nama, **o):
        j = self.data.job(nama, **o)
        kode = outfit.jalankan(j, deteksi=deteksi_palsu)
        return j, kode

    def test_ketukan_presisi(self):
        bpm, k = outfit.ketukan_sound(self.data.snd)
        self.assertAlmostEqual(bpm, 120.0, delta=0.3)
        self.assertAlmostEqual(k[0], 0.25, delta=0.02)
        self.assertAlmostEqual(k[30] - k[0], 15.0, delta=0.03)  # tidak bergeser di akhir

    def test_tolak_tanpa_model_sendiri(self):
        j = self.data.job("tanpa_izin", model_sendiri=False)
        with self.assertRaises(outfit.Ditolak):
            outfit.jalankan(j, deteksi=deteksi_palsu)

    def test_tolak_lebih_dari_5(self):
        j = self.data.job("enam")
        d = json.loads((j / "job.json").read_text(encoding="utf-8"))
        d["sumber"] = [{"kunci": f"$sumber:x{i}", "path": str(self.data.vid[0])} for i in range(6)] + [{"kunci": "$sumber:snd", "path": str(self.data.snd)}]
        (j / "job.json").write_text(json.dumps(d), encoding="utf-8")
        with self.assertRaisesRegex(outfit.Ditolak, "maksimal 5"):
            outfit.jalankan(j, deteksi=deteksi_palsu)

    def test_usul_look_beda_tiap_footage(self):
        import random
        kat = {}
        for p in self.data.katalog["produk"]:
            for w in p["warna"]:
                kid = f"{p['id']}/{w['id']}"
                kat[kid] = {"id": kid, "produk": p["id"], "nama_produk": p["nama"], "jenis": p["jenis"], "deskripsi": "", "warna": w["nama"], "path": w["path"]}
        lk = outfit.usul_look(["a", "b"], kat, {}, random.Random(1))
        self.assertNotEqual(lk["a"]["atasan"]["id"], lk["b"]["atasan"]["id"])
        self.assertNotEqual(lk["a"]["bawahan"]["warna"], lk["b"]["bawahan"]["warna"])
        # Pilihan tim menang; null = tanpa ganti bawahan.
        lk = outfit.usul_look(["a"], kat, {"a": {"atasan": "kemeja/krem", "bawahan": None}}, random.Random(1))
        self.assertEqual(lk["a"]["atasan"]["id"], "kemeja/krem")
        self.assertIsNone(lk["a"]["bawahan"])
        self.assertEqual(lk["a"]["dipilih"], "tim")

    def test_bingkai_api_bolak_balik(self):
        import cv2
        import numpy as np
        d = self.tmp / "bolak"
        d.mkdir()
        f = d / "frame.png"
        ff("-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=1", "-frames:v", "1", str(f))
        info = outfit.frame_api(f, d / "api.png")
        self.assertEqual(cv2.imread(str(d / "api.png")).shape[:2], (outfit.API_H, outfit.API_W))
        outfit.kembalikan_ukuran(d / "api.png", d / "balik.png", info["pad_kiri"], info["lebar_pad"])
        a, b = cv2.imread(str(f)).astype(float), cv2.imread(str(d / "balik.png")).astype(float)
        self.assertEqual(a.shape, b.shape)
        self.assertLess(np.abs(cv2.GaussianBlur(a, (0, 0), 3) - cv2.GaussianBlur(b, (0, 0), 3)).mean(), 6)  # tidak bergeser

    def test_hasil_9_16_diselaraskan(self):
        """beliapi mengembalikan 9:16 yang sedikit bergeser/membesar: tidak dipotong, lalu diselaraskan ke frame."""
        import cv2
        import numpy as np
        d = self.tmp / "selaras"
        d.mkdir()
        f = d / "frame.png"
        ff("-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=1", "-frames:v", "1", str(f))
        a = cv2.imread(str(f))
        M = np.float32([[1.03, 0, -25], [0, 1.03, -40]])  # zoom 3 % + geser
        b = cv2.warpAffine(a, M, (1080, 1920), borderMode=cv2.BORDER_REPLICATE)
        cv2.imwrite(str(d / "api_hasil.png"), cv2.resize(b, (1536, 2752)))
        outfit.kembalikan_ukuran(d / "api_hasil.png", d / "diam.png", 100, 1280)
        self.assertEqual(cv2.imread(str(d / "diam.png")).shape[:2], (1920, 1080))
        sebelum = np.abs(cv2.imread(str(d / "diam.png")).astype(float) - a).mean()
        sel = outfit.selaraskan(f, d / "diam.png", {"x": 0.4, "y": 0.4, "w": 0.2, "h": 0.3})
        sesudah = np.abs(cv2.imread(str(d / "diam.png")).astype(float) - a).mean()
        self.assertTrue(sel["diselaraskan"], sel)
        self.assertLess(sesudah, sebelum / 3)

    def test_siapkan_lalu_rakit(self):
        import cv2
        import numpy as np
        j, kode = self.siapkan("alur")
        self.assertEqual(kode, 0)
        doc = json.loads((j / "out" / "outfit.json").read_text(encoding="utf-8"))
        self.assertEqual(doc["status"], "menunggu_gambar")
        self.assertEqual(len(doc["items"]), 3)
        self.assertEqual([it["jalan"]["ketukan"] for it in doc["items"]], [4, 3, 4])  # footage 1,8 dtk -> 3 ketukan
        # Klip jalan tepat sejumlah frame segmennya; frame diam = frame terakhir klip.
        for it in doc["items"]:
            seg = next(s for s in doc["potongan"] if s["footage"] == it["footage"] and s["jenis"] == "jalan")
            n = subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames",
                                "-of", "csv=p=0", str(j / "out" / it["klip"])], capture_output=True, text=True).stdout.strip()
            self.assertEqual(int(n), seg["frame"] + 1)  # +1 frame cadangan (tidak tampil)
            st = jenis_aliran(j / "out" / it["klip"])
            self.assertEqual(st, ["video"])  # klip bersih: tanpa aliran data/suara bawaan sumber
            self.assertIn("Change ONLY the clothes", it["prompt"])
            self.assertEqual(len(it["acuan_katalog"]), 2)
        # Batas potong menempel di grid ketukan (dibulatkan ke frame): selisih <= 1/60 dtk.
        k = doc["ketukan"]
        for s in doc["potongan"]:
            self.assertLessEqual(abs(s["frame_awal"] / 30 - k[s["ketukan_awal"]]), 1 / 60 + 1e-6)
        # "Gambar AI": frame + kotak warna di area baju (latar tetap) untuk 2 footage; footage 3 digeser (latar rusak).
        for i, it in enumerate(doc["items"]):
            api = cv2.imread(str(j / "out" / it["api"]["gambar"]))
            if i < 2:
                x0, x1 = int(0.45 * outfit.API_W), int(0.55 * outfit.API_W)
                api[int(0.45 * outfit.API_H):int(0.75 * outfit.API_H), x0:x1] = (30, 30, 30)
            else:
                api = np.roll(api, 120, axis=1)
            cv2.imwrite(str(j / "out" / it["hasil"]), api)
        r = self.data.job("alur_rakit", tahap="rakit", siapkan=str(j))
        self.assertEqual(outfit.jalankan(r), 0)
        hasil = json.loads((r / "out" / "outfit.json").read_text(encoding="utf-8"))
        qc = {it["footage"]: it["qc"] for it in hasil["items"]}
        self.assertTrue(qc["f0"]["lulus"], qc["f0"])
        lat = {c["cek"]: c["lulus"] for c in qc["f2"]["cek"]}
        self.assertFalse(lat["latar_tetap"])  # gambar yang bergeser ketahuan
        self.assertFalse(hasil["qc_lulus"])
        ops = json.loads((r / "out" / "ops.json").read_text(encoding="utf-8"))
        video = [o for o in ops["ops"] if o.get("track_kind") == "video"]
        self.assertEqual(len(video), 3 * 2 + 1)
        for a, b in zip(video, video[1:]):
            self.assertEqual(a["start_ms"] + a["duration_ms"], b["start_ms"])  # tanpa celah
        self.assertTrue(all(a["kunci"].startswith("$outfit:") and (r / a["path"]).exists() for a in ops["aset_lokal"]))
        musik = next(o for o in ops["ops"] if o.get("track_kind") == "music")
        self.assertEqual(musik["in_ms"], round(doc["sound_mulai_detik"] * 1000))
        self.assertTrue((r / "out" / "outfit" / "end_card.png").exists())
        for a in ops["aset_lokal"]:  # semua klip video (renderer: gambar hanya di track overlay)
            self.assertTrue(a["path"].endswith(".mp4"), a)
            info = outfit.probe(r / a["path"])
            o = next(x for x in video if x["media"] == a["kunci"])
            self.assertGreaterEqual(info["durasi"] * 1000 + 0.5, o["duration_ms"])
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        from jaga_ops import validasi_motion_studio
        self.assertIsNone(validasi_motion_studio(r / "out" / "ops.json"))

    def test_rakit_tanpa_gambar_ditolak(self):
        j, kode = self.siapkan("kosong")
        self.assertEqual(kode, 0)
        r = self.data.job("kosong_rakit", tahap="rakit", siapkan=str(j))
        with self.assertRaisesRegex(outfit.Ditolak, "belum ada"):
            outfit.jalankan(r)


class DataPola(Data):
    """Tambahan data uji mode pola: Brand Kit (logo + penutup video bergerak 1,37 dtk), sound pendek, footage ke-4 pendek."""

    def __init__(self, d: Path):
        super().__init__(d)
        from PIL import Image
        self.logo = d / "logo.png"
        Image.new("RGBA", (200, 100), (255, 0, 0, 255)).save(self.logo)
        self.penutup = d / "penutup.mp4"
        ff("-f", "lavfi", "-i", "mandelbrot=size=540x960:rate=25:start_scale=3:end_scale=0.05", "-t", "1.37", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-timecode", "00:00:00:00", str(self.penutup))
        assert "data" in jenis_aliran(self.penutup)
        self.snd_pendek = d / "snd_pendek.wav"
        ff("-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t-0.25\\,0.5)\\,0.012)\\,sin(2*PI*2000*t)\\,0)':s=22050:d=9", str(self.snd_pendek))

    def brand_kit(self, penutup=True, logo=True) -> dict:
        aset = []
        if logo:
            aset.append({"kunci": "$logo", "jenis": "logo", "tag": ["logo"], "lisensi_iklan": True, "path": str(self.logo)})
        if penutup:
            aset.append({"kunci": "$penutup", "jenis": "penutup", "tag": ["penutup"], "lisensi_iklan": True, "path": str(self.penutup)})
        return {"schema": "brand-kit-export/1",
                "brand": {"id": "b-uji", "nama": "Uji", "kode": "UJI", "handle": {}, "target": "", "nada": [], "bahasa": "id", "produk": []},
                "visual": {"warna": ["#ffffff", "#000000"], "warna_teks": "#ffffff", "outline": {"warna": "#000000", "px": 3}, "font_judul": None, "font_caption": None,
                           "logo": {"aset": "$logo", "aset_terang": None, "pojok": "tr", "ukuran": 18, "opasitas": 1, "tampil": "sepanjang"} if logo else None,
                           "penutup": {"aset": "$penutup" if penutup else None, "detik": 2}, "gaya": "", "grading": ""},
                "teks": {"cta": {}, "cta_wajib": "", "disclaimer": None, "kapital": "normal", "kata_kunci": []},
                "aturan": {"terlarang": [], "level": "block", "area_bebas_teks": []}, "aset": aset, "preset": {}}

    def job_pola(self, nama: str, adegan: list, footage=None, pola_extra=None, brand=None, sound="snd", **o) -> Path:
        """adegan = [(jalan, diam, footage), ...]; footage = id sumber ("f0".."f2")."""
        j = self.d / nama
        j.mkdir()
        (j / "katalog.json").write_text(json.dumps(self.katalog), encoding="utf-8")
        (j / "brand_kit.json").write_text(json.dumps(brand if brand is not None else self.brand_kit()), encoding="utf-8")
        pola = {"schema": "beatspot-pola/1", "asal": "video_contoh", "bpm": 120, "ketukan_mulai": 0,
                "adegan": [{"id": f"a{i + 1}", "jalan_ketukan": a[0], "diam_ketukan": a[1]} for i, a in enumerate(adegan)]} | (pola_extra or {})
        (j / "pola.json").write_text(json.dumps(pola), encoding="utf-8")
        sumber = [{"kunci": f"$sumber:f{i}", "path": str(p)} for i, p in enumerate(self.vid)] + [{"kunci": "$sumber:snd", "path": str(self.snd if sound == "snd" else self.snd_pendek)}]
        cfg = {"tahap": "siapkan", "sound": "$sumber:snd", "model_sendiri": True, "teks_atas": "uji", "seed": 1, "pola": "pola.json",
               "adegan": [{"id": f"a{i + 1}", "footage": a[2]} for i, a in enumerate(adegan)]} | o
        (j / "job.json").write_text(json.dumps({"job_id": nama, "mode": "outfit", "katalog": "katalog.json", "brand_kit": "brand_kit.json", "sumber": sumber, "outfit": cfg}), encoding="utf-8")
        return j


POLA_UJI = [(2, 4, "f0"), (3, 0, "f1"), (4, 3, "f2"), (4, 6, "f0")]  # a2 ganti footage tanpa ganti baju; a4 memakai ulang f0


class OutfitPola(unittest.TestCase):
    """Â§33.3-33.6: Ganti Outfit membaca pola, penutup brand pas ketukan, logo pindah posisi. Tanpa API (gambar AI palsu)."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="uji-outfit-pola-"))
        cls.data = DataPola(cls.tmp)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def siapkan(self, nama, adegan=POLA_UJI, **kw):
        j = self.data.job_pola(nama, adegan, **kw)
        return j, outfit.jalankan(j, deteksi=deteksi_palsu)

    def baca(self, j, f="outfit.json"):
        return json.loads((j / "out" / f).read_text(encoding="utf-8"))

    def rakit(self, j, nama, gambar_palsu=True, **o):
        doc = self.baca(j)
        if gambar_palsu:
            for it in doc["items"]:
                if it["perlu_gambar"]:  # "gambar AI" palsu: frame API apa adanya (tanpa biaya)
                    shutil.copy2(j / "out" / it["api"]["gambar"], j / "out" / it["hasil"])
        r = self.data.d / nama
        shutil.copytree(j, r, ignore=shutil.ignore_patterns("out"))
        d = json.loads((r / "job.json").read_text(encoding="utf-8"))
        d["outfit"] = d["outfit"] | {"tahap": "rakit", "siapkan": str(j)} | o
        (r / "job.json").write_text(json.dumps(d), encoding="utf-8")
        return r, outfit.jalankan(r)

    def test_siapkan_isi_dokumen(self):
        j, kode = self.siapkan("p_isi")
        self.assertEqual(kode, 0)
        doc = self.baca(j)
        self.assertEqual(doc["mode"], "pola")
        self.assertEqual([it["footage"] for it in doc["items"]], ["a1", "a2", "a3", "a4"])  # footage = id adegan
        self.assertEqual([it["sumber_footage"] for it in doc["items"]], ["f0", "f1", "f2", "f0"])
        self.assertEqual([it["jalan"]["ketukan"] for it in doc["items"]], [2, 3, 4, 4])
        self.assertEqual([it["perlu_gambar"] for it in doc["items"]], [True, False, True, True])
        self.assertEqual([it["logo_posisi"] for it in doc["items"]], ["kiri", "tengah", "kanan", "kiri"])
        a2 = doc["items"][1]
        self.assertIsNone(a2["api"])
        self.assertIsNone(a2["prompt"])
        self.assertFalse((j / "out" / "outfit" / "a2_frame.png").exists())  # tanpa gambar untuk diam 0
        self.assertTrue((j / "out" / "outfit" / "a2_jalan.mp4").exists())
        self.assertEqual(doc["pola"]["adegan"], 4)
        self.assertEqual([s["jenis"] for s in doc["potongan"]], ["jalan", "diam", "jalan", "jalan", "diam", "jalan", "diam", "penutup"])
        self.assertEqual(doc["penutup"]["jenis"], "brand")
        for it in doc["items"]:
            if it["perlu_gambar"]:
                self.assertIn("Change ONLY the clothes", it["prompt"])
        # Footage dipakai ulang (a1 dan a4 = f0, 3 dtk): segmen 1 dtk + 2 dtk nyaris tidak tumpang tindih.
        a1, a4 = doc["items"][0]["jalan"], doc["items"][3]["jalan"]
        tindih = max(0.0, min(a1["mulai"] + a1["detik"], a4["mulai"] + a4["detik"]) - max(a1["mulai"], a4["mulai"]))
        self.assertLessEqual(tindih, 0.1, (a1, a4))

    def footage_tambahan(self, nama: str, dur: float) -> str:
        v = self.data.d / f"{nama}.mp4"
        if not v.exists():
            ff("-f", "lavfi", "-i", f"testsrc2=size=1080x1920:rate=30:duration={dur}", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(v))
        return v

    def siapkan_dengan(self, nama, adegan, extra):
        asli = self.data.vid
        self.data.vid = asli + extra
        try:
            return self.siapkan(nama, adegan)
        finally:
            self.data.vid = asli

    def test_footage_ulang_peringatan_dan_kebalikannya(self):
        pendek = self.footage_tambahan("ulang_pendek", 2.65)   # 2 adegan jalan 5 ketukan (2,5 dtk): segmen nyaris sama
        panjang = self.footage_tambahan("ulang_panjang", 8.0)  # 2 adegan jalan 3 ketukan: segmen berbeda
        j, kode = self.siapkan_dengan("p_ulang", [(5, 2, "f3"), (5, 2, "f3")], [pendek])
        self.assertEqual(kode, 0)
        warn = [x for x in self.baca(j)["peringatan"] if x["jenis"] == "footage_ulang"]
        self.assertEqual(len(warn), 1, warn)
        self.assertIn("adegan 2 (f3)", warn[0]["teks"])
        self.assertNotIn(".mp4", warn[0]["teks"])
        j2, kode2 = self.siapkan_dengan("p_tidak_ulang", [(3, 2, "f3"), (3, 2, "f3")], [panjang])
        self.assertEqual(kode2, 0)
        self.assertEqual([x for x in self.baca(j2)["peringatan"] if x["jenis"] == "footage_ulang"], [])

    def test_footage_terlalu_pendek_ditolak_sebelum_deteksi_orang(self):
        panggilan = []

        def deteksi_hitung(video, tmp):
            panggilan.append(video)
            return deteksi_palsu(video, tmp)

        j = self.data.job_pola("p_pendek_dulu", [(2, 1, "f0"), (2, 1, "f2"), (8, 1, "f1")])  # f1 1,8 dtk, butuh 4,1 dtk
        with self.assertRaises(outfit.Ditolak) as cm:
            outfit.jalankan(j, deteksi=deteksi_hitung)
        self.assertEqual(panggilan, [])  # tidak ada deteksi orang yang terbuang
        pesan = str(cm.exception)
        self.assertIn("adegan 3 (f1)", pesan)
        self.assertIn("4,1 dtk", pesan)
        self.assertNotIn("4.1", pesan)

    def test_teks_peringatan_dan_progres_bahasa_sehari_hari(self):
        j, kode = self.siapkan("p_teks")
        self.assertEqual(kode, 0)
        r, kode = self.rakit(j, "p_teks_rakit")  # gambar AI palsu = frame asli: baju tidak berubah
        self.assertEqual(kode, 0)
        teks = [x["teks"] for x in self.baca(r, "rencana.json")["peringatan"] if x.get("jenis") == "gambar_ai"]
        self.assertTrue(teks, "harus ada peringatan gambar perlu dicek")
        for t in teks:
            self.assertRegex(t, r"^adegan \d+: gambar perlu dicek \(")
            self.assertNotIn("baju_berubah", t)
            self.assertNotIn("warna_bawahan", t)
        self.assertIn("baju belum berubah", " ".join(teks))

    def test_alur_penuh_batas_di_ketukan(self):
        j, _ = self.siapkan("p_alur")
        r, kode = self.rakit(j, "p_alur_rakit")
        self.assertEqual(kode, 0)
        doc = self.baca(r)
        ops = json.loads((r / "out" / "ops.json").read_text(encoding="utf-8"))
        video = [o for o in ops["ops"] if o.get("track_kind") == "video"]
        self.assertEqual(len(video), 7 + 1)  # 4 jalan + 3 diam + penutup
        # Ukur dari ops: tiap batas potong <= 1 frame dari ketukan target (dihitung dari pola, bukan dari dokumen mesin).
        spb = 60.0 / 120
        urut = [2, 4, 3, 4, 3, 4, 6, 2]
        beat = 0
        for o, n in zip(video, urut):
            self.assertLessEqual(abs(o["start_ms"] / 1000 - beat * spb), 1 / 30 + 1e-6, (o, beat))
            beat += n
        akhir = video[-1]["start_ms"] + video[-1]["duration_ms"]
        self.assertLessEqual(abs(akhir / 1000 - beat * spb), 1 / 30 + 1e-6)
        for a, b in zip(video, video[1:]):
            self.assertEqual(a["start_ms"] + a["duration_ms"], b["start_ms"])  # tanpa celah
        self.assertEqual(video[-1]["media"], "$outfit:penutup")
        for a in ops["aset_lokal"]:
            self.assertTrue((r / a["path"]).exists(), a)
        self.assertEqual(sorted(a["kunci"] for a in ops["aset_lokal"] if "a2" in a["kunci"]), ["$outfit:a2_jalan"])  # a2 tanpa klip diam
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        from jaga_ops import validasi_motion_studio
        self.assertIsNone(validasi_motion_studio(r / "out" / "ops.json", r / "brand_kit.json"))  # $logo dideklarasikan Brand Kit
        self.assertEqual(doc["status"], "siap")
        self.assertEqual(doc["items"][1]["qc"], None)

    def test_validator_motion_studio(self):
        """Validator ASLI Motion Studio (validasi_ops.mjs --brand-kit): logo ($logo) dan penutup dikenali."""
        core = os.environ.get("MOTION_STUDIO_CORE") or ""
        node = shutil.which("node")
        if core:  # diisi tetapi salah = GAGAL (jangan diam-diam dilewati)
            self.assertTrue((Path(core) / "storage" / "timeline.js").exists(), f"MOTION_STUDIO_CORE salah: {core}")
        else:  # tanpa MOTION_STUDIO_CORE: utamakan build PASANGAN repo ini (rm-<nama> -> vm-<nama>), baru "Video motion", lalu build vm-* terbaru
            akar = Path(__file__).resolve().parents[2]
            dist = lambda c: c / "packages" / "core" / "dist"  # noqa: E731
            pasangan = [akar.parent / ("vm-" + akar.name[3:])] if akar.name.startswith("rm-") else []
            lain = sorted((c for c in akar.parent.glob("vm-*") if (dist(c) / "storage" / "timeline.js").exists()),
                          key=lambda c: (dist(c) / "storage" / "timeline.js").stat().st_mtime, reverse=True)
            kandidat = [dist(c) for c in pasangan + [akar.parent / "Video motion"] + lain + [akar.parent / "Motion Studio"]]
            core = next((str(c) for c in kandidat if (c / "storage" / "timeline.js").exists()), "")
        print(f"\n[test_validator_motion_studio] build Motion Studio yang dipakai: {core or '(tidak ditemukan)'}", file=sys.stderr)
        if not node or not core:
            self.skipTest("node / build Motion Studio tidak ada (atur MOTION_STUDIO_CORE=<folder packages/core/dist>)")
        j, _ = self.siapkan("p_valid")
        r, kode = self.rakit(j, "p_valid_rakit")
        self.assertEqual(kode, 0)
        h = subprocess.run([node, str(Path(__file__).resolve().parents[1] / "validasi_ops.mjs"), str(r / "out" / "ops.json"), "--brand-kit", str(r / "brand_kit.json")],
                           capture_output=True, text=True, env=os.environ | {"MOTION_STUDIO_CORE": core})
        self.assertEqual(h.returncode, 0, h.stderr[-600:])
        self.assertTrue(json.loads(h.stdout.strip().splitlines()[-1])["ok"])

    def test_penutup_pas_ketukan_tanpa_frame_beku(self):
        import cv2
        import numpy as np
        j, _ = self.siapkan("p_pen")
        doc = self.baca(j)
        pen = doc["penutup"]
        self.assertEqual((pen["ketukan"], pen["dipangkas_ketukan"]), (2, 0))  # 1,37 dtk -> 2 ketukan (1,0 dtk): tidak melebihi
        self.assertLessEqual(pen["ketukan"] * doc["detik_per_ketukan"], pen["detik_file"])
        self.assertTrue(0.79 < pen["faktor"] <= 1.0, pen)  # gerakan masih berlangsung sesudah 1,0 dtk: dimampatkan seperlunya
        seg = doc["potongan"][-1]
        self.assertEqual(seg["jenis"], "penutup")
        n, _ = outfit.jumlah_frame(j / "out" / "outfit" / "penutup.mp4")
        self.assertEqual(n, seg["frame"] + 1)  # +1 frame cadangan (tidak tampil)
        cap = cv2.VideoCapture(str(j / "out" / "outfit" / "penutup.mp4"))
        fr = []
        while True:
            ok, f = cap.read()
            if not ok:
                break
            fr.append(cv2.cvtColor(cv2.resize(f, (108, 192)), cv2.COLOR_BGR2GRAY).astype(float))
        tampil = fr[:seg["frame"]]
        self.assertEqual(len(tampil), seg["frame"])
        selisih = [float(np.abs(a - b).mean()) for a, b in zip(tampil, tampil[1:])]
        self.assertTrue(any(d > 0.5 for d in selisih[-6:]), selisih[-6:])  # akhir klip masih bergerak: tidak beku
        self.assertGreater(float(tampil[-1].mean()), 12)  # bukan frame hitam
        self.assertGreater(float(tampil[0].mean()), 12)
        self.assertEqual(outfit.rencana_penutup({"penutup": {"aset": None}, "aset": []}, 0.5), None)

    def test_klip_mode_pola_dan_penutup_hanya_video(self):
        """Footage dan penutup uji punya aliran data (tmcd); semua klip hasil (jalan, diam, penutup) hanya berisi video."""
        j, _ = self.siapkan("p_bersih")
        klip = sorted((j / "out" / "outfit").glob("*.mp4"))
        self.assertEqual(len(klip), 5)  # 4 klip jalan + penutup (klip diam dibuat saat rakit)
        self.assertIn("penutup.mp4", [k.name for k in klip])
        for k in klip:
            self.assertEqual(jenis_aliran(k), ["video"], k.name)

    def test_penutup_sangat_pendek_tetap_cukup_frame(self):
        """Penutup 0,3 dtk (lebih pendek dari 1 ketukan / 1,25): klip tetap frame + 1 cadangan, tidak kurang."""
        pen = self.data.d / "penutup_0_3.mp4"
        ff("-f", "lavfi", "-i", "mandelbrot=size=540x960:rate=30:start_scale=3:end_scale=0.05", "-t", "0.3", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(pen))
        brand = {"penutup": {"aset": "$p", "detik": 2}, "aset": [{"kunci": "$p", "path": str(pen)}]}
        info = outfit.rencana_penutup(brand, 0.5)
        self.assertEqual(info["ketukan"], 1, info)
        for frames in (15, 30):
            keluar = self.data.d / f"pen_pendek_{frames}.mp4"
            outfit.render_penutup(info, frames, keluar)
            n, _ = outfit.jumlah_frame(keluar)
            self.assertEqual(n, frames + 1, (frames, n))
            self.assertEqual(jenis_aliran(keluar), ["video"])

    def test_faktor_penutup_dalam_rentang(self):
        brand = {"penutup": {"aset": "$p", "detik": 2}, "aset": [{"kunci": "$p", "path": str(self.data.penutup)}]}
        for dur in (0.4, 1.0, 1.2, 1.37, 1.74, 2.0, 2.6, 3.9):
            with unittest.mock.patch.object(outfit, "durasi_media", return_value=dur):
                info = outfit.rencana_penutup(brand, 0.5)
            self.assertEqual(info["ketukan"], max(1, int(dur / 0.5 + 1e-9)), (dur, info))
            if dur >= 0.5:
                self.assertLessEqual(info["ketukan"] * 0.5, dur + 1e-9, (dur, info))  # tidak pernah melebihi panjang file
            self.assertGreaterEqual(info["faktor"], 0.8 - 1e-3, (dur, info))
            if dur >= 0.5:
                self.assertLessEqual(info["faktor"], 1.0 + 1e-3, (dur, info))  # tidak pernah diregang

    def test_penutup_ekor_diam_dipotong_tanpa_dimampatkan(self):
        """Seperti ending2: bergerak 0,8 dtk lalu diam sampai 1,37 dtk -> dipotong di 1,0 dtk, faktor 1."""
        pen = self.data.d / "penutup_ekor.mp4"
        ff("-f", "lavfi", "-t", "0.8", "-i", "mandelbrot=size=540x960:rate=30:start_scale=3:end_scale=0.05", "-vf", "tpad=stop_mode=clone:stop_duration=0.57",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", str(pen))
        info = outfit.rencana_penutup({"penutup": {"aset": "$p", "detik": 2}, "aset": [{"kunci": "$p", "path": str(pen)}]}, 0.5)
        self.assertEqual((info["ketukan"], info["faktor"]), (2, 1.0), info)

    def test_footage_dipakai_ulang_tidak_menghasilkan_klip_sama(self):
        """Footage 4 dtk dipakai 2 adegan jalan 5 ketukan; footage 2,5 dtk dipakai 2 adegan jalan 4 ketukan: segmen berbeda."""
        for dur, jumlah, deteksi in ((4.0, 5, False), (4.0, 5, True), (2.5, 4, False), (2.5, 4, True)):
            v = self.data.d / f"ulang_{dur}.mp4"
            if not v.exists():
                ff("-f", "lavfi", "-i", f"testsrc2=size=1080x1920:rate=30:duration={dur}", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(v))
            info = outfit.probe(v)
            jalur = deteksi_palsu(v, None) if deteksi else []
            pakai = []
            for _ in range(3):
                rj = outfit.rencana_jalan(v, info, jalur, 0.5, None, jumlah=jumlah, hindari=list(pakai))
                pakai.append((rj["mulai"], rj["mulai"] + rj["detik"]))
            for a, b in zip(pakai, pakai[1:]):
                self.assertGreater(abs(a[0] - b[0]), 0.05, (dur, deteksi, pakai))
            if dur == 4.0:  # tumpang tindih lebih kecil dari penuh
                tindih = max(0.0, min(pakai[0][1], pakai[1][1]) - max(pakai[0][0], pakai[1][0]))
                self.assertLess(tindih, 2.5 - 0.05, (deteksi, pakai))

    def test_stok_atasan_habis_disebar_tanpa_kembar_berurutan(self):
        """6 adegan, 4 atasan (a2 dikunci): tak ada dua adegan berurutan beratasan sama, tiap atasan maks 2 kali."""
        from PIL import Image
        import random
        kat = {}
        for i, rgb in enumerate(((120, 150, 230), (235, 215, 170), (200, 90, 90), (90, 160, 100))):
            f = self.data.d / f"at{i}.png"
            Image.new("RGB", (80, 80), rgb).save(f)
            kat[f"at{i}"] = {"id": f"at{i}", "produk": "kemeja", "nama_produk": "Kemeja", "jenis": "atasan", "warna": f"w{i}", "path": str(f)}
        fb = self.data.d / "bw.png"
        Image.new("RGB", (80, 80), (20, 20, 20)).save(fb)
        kat["bw"] = {"id": "bw", "produk": "celana", "nama_produk": "Celana", "jenis": "bawahan", "warna": "hitam", "path": str(fb)}
        fids = [f"a{i}" for i in range(1, 7)]
        for seed in range(12):
            pil = {"a2": {"atasan": "at1", "bawahan": "bw"}}
            h = outfit.usul_look(fids, kat, pil, random.Random(seed), kunci={"a2"}, sebar=True)
            atas = [h[f]["atasan"]["id"] for f in fids]
            self.assertEqual(atas[1], "at1")
            for x, y in zip(atas, atas[1:]):
                self.assertNotEqual(x, y, (seed, atas))
            self.assertLessEqual(max(atas.count(k) for k in set(atas)), 2, (seed, atas))

    def test_logo_pindah_di_batas_adegan(self):
        j, _ = self.siapkan("p_logo")
        r, _ = self.rakit(j, "p_logo_rakit")
        ops = json.loads((r / "out" / "ops.json").read_text(encoding="utf-8"))["ops"]
        video = [o for o in ops if o.get("track_kind") == "video"]
        logo = [o for o in ops if o.get("track_kind") == "overlay"]
        self.assertEqual([o["media"] for o in logo], ["$logo"] * 4)
        self.assertEqual([o["overlay"]["pos"] for o in logo], ["tl", "tl", "tr", "tl"])
        self.assertEqual([o["overlay"]["dx"] for o in logo], [0, 0.37, 0, 0])  # tengah = (1 - 0,18) / 2 - 0,04
        self.assertTrue(all(o["overlay"]["layer"] == 900 and o["overlay"]["skala"] == 18 for o in logo))
        # Batas adegan = awal klip jalan adegan berikutnya (a1 = video[0..1], a2 = video[2], a3 = video[3..4], a4 = video[5..6]).
        batas = [video[0]["start_ms"], video[2]["start_ms"], video[3]["start_ms"], video[5]["start_ms"], video[7]["start_ms"]]
        self.assertEqual([o["start_ms"] for o in logo], batas[:4])
        self.assertEqual([o["start_ms"] + o["duration_ms"] for o in logo], batas[1:])
        self.assertEqual(logo[-1]["start_ms"] + logo[-1]["duration_ms"], video[-1]["start_ms"])  # logo tidak tampil di penutup
        # Posisi tengah: kotak logo di tengah lebar kanvas 1080 (rumus overlayBox Motion Studio).
        skala, margin, dx = 18, 4, logo[1]["overlay"]["dx"]
        w = round(1080 * skala / 100 / 2) * 2
        x = round(round(1080 * margin / 100) + dx * 1080)
        self.assertLessEqual(abs(x + w / 2 - 540), 1)

    def test_logo_pola_lain(self):
        for pola, hasil in (("kiri_kanan", ["tl", "tr", "tl", "tr"]), ("tetap_kanan", ["tr"]), ("mati", [])):
            j, _ = self.siapkan(f"p_lp_{pola}", logo_pola=pola)
            r, _ = self.rakit(j, f"p_lp_{pola}_r")
            ops = json.loads((r / "out" / "ops.json").read_text(encoding="utf-8"))["ops"]
            logo = [o for o in ops if o.get("track_kind") == "overlay"]
            self.assertEqual([o["overlay"]["pos"] for o in logo], hasil, pola)
            if pola == "tetap_kanan":  # posisi sama berurutan digabung jadi satu klip dari 0 sampai awal penutup
                video = [o for o in ops if o.get("track_kind") == "video"]
                self.assertEqual((logo[0]["start_ms"], logo[0]["start_ms"] + logo[0]["duration_ms"]), (0, video[-1]["start_ms"]))

    def test_logo_dan_penutup_kosong(self):
        j, kode = self.siapkan("p_kosong", brand=self.data.brand_kit(penutup=False, logo=False))
        self.assertEqual(kode, 0)
        doc = self.baca(j)
        self.assertEqual(doc["penutup"]["jenis"], "tanpa")
        self.assertNotIn("penutup", [s["jenis"] for s in doc["potongan"]])
        self.assertIn("penutup_kosong", [p["jenis"] for p in doc["peringatan"]])
        r, _ = self.rakit(j, "p_kosong_r")
        ops = json.loads((r / "out" / "ops.json").read_text(encoding="utf-8"))["ops"]
        self.assertFalse([o for o in ops if o.get("track_kind") == "overlay"])
        self.assertIn("logo_kosong", [p["jenis"] for p in self.baca(r, "rencana.json")["peringatan"]])

    def test_diam_akhir_dipangkas_demi_penutup(self):
        j, kode = self.siapkan("p_pangkas", sound="pendek")  # sound 9 dtk: cuma muat 17 ketukan, pola 26 + penutup 2
        self.assertEqual(kode, 0)
        doc = self.baca(j)
        self.assertEqual(doc["items"][-1]["diam_ketukan"], 1)  # dipangkas dari 6, tidak di bawah DIAM_AKHIR_MIN
        self.assertEqual(doc["penutup"]["dipangkas_ketukan"], 5)
        r, _ = self.rakit(j, "p_pangkas_r")
        self.assertIn("sound", [p["jenis"] for p in self.baca(r, "rencana.json")["peringatan"]])  # masih kurang: dikabari, tidak diam-diam
        # Sound cukup panjang: tidak dipangkas.
        j2, _ = self.siapkan("p_utuh")
        self.assertEqual(self.baca(j2)["items"][-1]["diam_ketukan"], 6)

    def test_penutup_pendek_diberi_peringatan(self):
        """Penutup brand < 1 ketukan: ujungnya diam buatan mesin, tim dikabari (X dtk file, Y dtk diam)."""
        pen = self.data.d / "penutup_pendek_w.mp4"
        ff("-f", "lavfi", "-i", "mandelbrot=size=540x960:rate=30:start_scale=3:end_scale=0.05", "-t", "0.3", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(pen))
        brand = self.data.brand_kit()
        brand["aset"] = [a | ({"path": str(pen)} if a["kunci"] == "$penutup" else {}) for a in brand["aset"]]
        j, kode = self.siapkan("p_pen_pendek", brand=brand)
        self.assertEqual(kode, 0)
        doc = self.baca(j)
        ada = [p for p in doc["peringatan"] if p["jenis"] == "penutup_pendek"]
        self.assertEqual(len(ada), 1, doc["peringatan"])
        self.assertIn("terlalu pendek (0,3 dtk)", ada[0]["teks"])
        self.assertRegex(ada[0]["teks"], r"ujungnya dibuat diam \d,\d+ dtk")
        self.assertGreater(doc["penutup"]["ekor_diam"], 0.1)
        # penutup 1,37 dtk (cukup panjang): tidak ada peringatan
        j2, _ = self.siapkan("p_pen_cukup")
        self.assertNotIn("penutup_pendek", [p["jenis"] for p in self.baca(j2)["peringatan"]])

    def test_tempo_sama_dengan_pembaca_pola(self):
        """Angka tempo di teks tim: 1 angka desimal berkoma, sama dengan pola.py ("119,9", bukan "120")."""
        baris = []
        asli = outfit.progres
        with unittest.mock.patch.object(outfit, "progres", lambda *a, **k: (baris.append(a), asli(*a, **k))[1]):
            j, kode = self.siapkan("p_tempo_koma", pola_extra={"bpm": 119.93})
        self.assertEqual(kode, 0)
        akhir = [a for a in baris if a[0] == "selesai"][-1][2]
        self.assertRegex(akhir, r"\d+,\d ketukan per menit")
        self.assertNotRegex(akhir, r"Â· \d+ ketukan per menit")
        # 119,93 vs sound 120 selisih 0,06 % (< 2 %): tidak ada peringatan tempo_beda yang dibuat-buat
        self.assertNotIn("tempo_beda", [p["jenis"] for p in self.baca(j)["peringatan"]])

    def test_penutup_katalog(self):
        j, kode = self.siapkan("p_katalog", penutup="katalog")
        self.assertEqual(kode, 0)
        doc = self.baca(j)
        self.assertEqual(doc["potongan"][-1]["jenis"], "end")
        self.assertEqual(doc["potongan"][-1]["ketukan_akhir"] - doc["potongan"][-1]["ketukan_awal"], 4)
        r, _ = self.rakit(j, "p_katalog_r")
        self.assertTrue((r / "out" / "outfit" / "end_card.mp4").exists())

    def test_kunci_produk(self):
        # Adegan terkunci tidak diganti usulan, dan atasannya tidak dipakai ulang oleh usulan adegan lain.
        look = {"a4": {"atasan": "kemeja/biru", "bawahan": "kulot/hitam"}}
        j, kode = self.siapkan("p_kunci", look=look, kunci=["a4"])
        self.assertEqual(kode, 0)
        doc = self.baca(j)
        it = {x["footage"]: x for x in doc["items"]}
        self.assertEqual((it["a4"]["look"]["atasan"]["id"], it["a4"]["look"]["bawahan"]["id"]), ("kemeja/biru", "kulot/hitam"))
        self.assertTrue(it["a4"]["terkunci"])
        self.assertFalse(it["a1"]["terkunci"])
        self.assertNotEqual(it["a1"]["look"]["atasan"]["id"], "kemeja/biru")
        self.assertNotEqual(it["a1"]["look"]["bawahan"]["warna"], "Hitam")
        self.assertIsNone(it["a2"]["look"])
        # Tanpa kunci, hasil usulan berubah-ubah; dengan kunci, hasilnya tetap sama untuk seed yang sama.
        j2, _ = self.siapkan("p_kunci2", look=look, kunci=["a4"])
        self.assertEqual([x["look"] for x in self.baca(j2)["items"] if x["look"]], [x["look"] for x in doc["items"] if x["look"]])

    def test_tolak_pola_tidak_sah(self):
        casos = [
            ("kunci tanpa look lengkap", dict(kunci=["a1"], look={"a1": {"atasan": "kemeja/biru"}}), "terkunci: look wajib lengkap"),
            ("kunci produk hilang", dict(kunci=["a1"], look={"a1": {"atasan": "kemeja/ungu", "bawahan": None}}), "tidak ada di katalog"),
            ("kunci adegan tanpa diam", dict(kunci=["a2"], look={"a2": {"atasan": None, "bawahan": "kulot/hitam"}}), "tidak bisa dikunci"),
            ("kunci id asing", dict(kunci=["a9"]), "outfit.kunci"),
            ("logo_pola salah", dict(logo_pola="melayang"), "logo_pola"),
            ("penutup salah", dict(penutup="ghoib"), "outfit.penutup"),
            ("tanpa izin model", dict(model_sendiri=False), "model/kreator sendiri"),
        ]
        for nama, kw, pesan in casos:
            with self.subTest(nama):
                j = self.data.job_pola("p_tolak_" + nama.replace(" ", "_"), POLA_UJI, **kw)
                with self.assertRaisesRegex(outfit.Ditolak, pesan):
                    outfit.jalankan(j, deteksi=deteksi_palsu)

    def test_tolak_footage_terlalu_pendek_dan_adegan_tak_cocok(self):
        j = self.data.job_pola("p_pendek", [(2, 2, "f0"), (4, 2, "f1")])  # f1 = 1,8 dtk, butuh 4 x 0,5 + 0,1 = 2,1
        with self.assertRaisesRegex(outfit.Ditolak, r"adegan 2 \(f1\): footage terlalu pendek \(1,8 dtk\), butuh 2,1 dtk"):
            outfit.jalankan(j, deteksi=deteksi_palsu)
        j = self.data.job_pola("p_adegan_beda", [(2, 2, "f0"), (2, 2, "f2")])
        d = json.loads((j / "job.json").read_text(encoding="utf-8"))
        d["outfit"]["adegan"] = [{"id": "a2", "footage": "f0"}, {"id": "a1", "footage": "f2"}]
        (j / "job.json").write_text(json.dumps(d), encoding="utf-8")
        with self.assertRaisesRegex(outfit.Ditolak, "id adegan yang sama"):
            outfit.jalankan(j, deteksi=deteksi_palsu)
        j = self.data.job_pola("p_footage_asing", [(2, 2, "f9")])
        with self.assertRaisesRegex(outfit.Ditolak, "adegan 1: footage f9 tidak ada di sumber"):
            outfit.jalankan(j, deteksi=deteksi_palsu)

    def test_pesan_tolak_pakai_nomor_adegan_dan_nama_produk(self):
        """Pesan tolak tidak menampilkan id internal (a3) atau kode produk (kemeja/putih)."""
        j = self.data.job_pola("p_pesan_ramah", POLA_UJI, kunci=["a1"], look={"a1": {"atasan": "kemeja/ungu", "bawahan": None}})
        with self.assertRaises(outfit.Ditolak) as c:
            outfit.jalankan(j, deteksi=deteksi_palsu)
        self.assertIn("adegan 1 terkunci", str(c.exception))
        self.assertNotIn("kemeja/ungu", str(c.exception))
        self.assertNotRegex(str(c.exception), r"\ba\d\b")
        j = self.data.job_pola("p_footage_asing2", [(2, 2, "f9")])
        with self.assertRaises(outfit.Ditolak) as c:
            outfit.jalankan(j, deteksi=deteksi_palsu)
        self.assertNotIn("'", str(c.exception))

    def test_nama_berkas_pola_dikunci(self):
        d = self.tmp / "pj_nama"
        d.mkdir()
        (d / "lain.json").write_text(json.dumps({"schema": "beatspot-pola/1", "adegan": [{"id": "a1", "jalan_ketukan": 2, "diam_ketukan": 2}]}), encoding="utf-8")
        for nama in ("lain.json", "..\\pola.json", "../pola.json", "sub/pola.json"):
            with self.subTest(nama):
                with self.assertRaisesRegex(outfit.Ditolak, "harus pola.json"):
                    outfit.baca_pola(d, nama)

    def test_validasi_pola_json(self):
        buruk = [
            ({"adegan": []}, "1-15 adegan"),
            ({"adegan": [{"id": "a1", "jalan_ketukan": 0, "diam_ketukan": 2}]}, "jalan_ketukan"),
            ({"adegan": [{"id": "a1", "jalan_ketukan": 2, "diam_ketukan": 17}]}, "diam_ketukan"),
            ({"adegan": [{"id": "a1", "jalan_ketukan": 2, "diam_ketukan": 0}]}, "paling sedikit 1 adegan dengan diam"),
            ({"adegan": [{"id": "x1", "jalan_ketukan": 2, "diam_ketukan": 2}]}, "tidak sah"),
            ({"adegan": [{"id": "a1", "jalan_ketukan": 2, "diam_ketukan": 2}, {"id": "a1", "jalan_ketukan": 2, "diam_ketukan": 2}]}, "kembar"),
            ({"adegan": [{"id": f"a{i}", "jalan_ketukan": 1, "diam_ketukan": 1} for i in range(1, 17)]}, "1-15 adegan"),
            ({"schema": "lain/1"}, "beatspot-pola/1"),
        ]
        for i, (extra, pesan) in enumerate(buruk):
            d = self.tmp / f"pj{i}"
            d.mkdir()
            (d / "pola.json").write_text(json.dumps({"schema": "beatspot-pola/1", "asal": "video_contoh", "adegan": [{"id": "a1", "jalan_ketukan": 2, "diam_ketukan": 2}]} | extra), encoding="utf-8")
            with self.subTest(pesan):
                with self.assertRaisesRegex(outfit.Ditolak, pesan):
                    outfit.baca_pola(d, "pola.json")

    def test_banyak_footage_lebih_dari_5(self):
        # Batas 5 hanya untuk mode lama: pola 8 adegan, footage sama dipakai berulang, 8 file sumber.
        j = self.data.job_pola("p_banyak", [(2, 2, f"f{i % 3}") for i in range(8)])
        d = json.loads((j / "job.json").read_text(encoding="utf-8"))
        d["sumber"] = [{"kunci": f"$sumber:g{i}", "path": str(self.data.vid[i % 3])} for i in range(8)] + [d["sumber"][-1]]
        d["outfit"]["adegan"] = [{"id": f"a{i + 1}", "footage": f"g{i}"} for i in range(8)]
        (j / "job.json").write_text(json.dumps(d), encoding="utf-8")
        self.assertEqual(outfit.jalankan(j, deteksi=deteksi_palsu), 0)
        self.assertEqual(len(self.baca(j)["items"]), 8)

    def test_tempo_beda_diperingatkan(self):
        j, kode = self.siapkan("p_tempo", pola_extra={"bpm": 100})
        self.assertEqual(kode, 0)
        ada = [p for p in self.baca(j)["peringatan"] if p["jenis"] == "tempo_beda"]
        self.assertEqual(len(ada), 1, ada)
        # angka satu desimal berkoma, sama dengan pembaca pola
        self.assertRegex(ada[0]["teks"], r"sound ini \d+,\d ketukan per menit, pola dibaca dari 100,0 ketukan per menit")

    def test_mode_lama_sama_dengan_rujukan(self):
        """Job tanpa pola: outfit.json (siapkan) dan ops.json (rakit) sama persis dengan hasil rujukan yang dibuat dari kode
        sebelum Â§33 (commit c5569d7), input dan seed sama, deteksi palsu. Path dinormalkan jadi <DIR>."""
        j = self.data.job("lama_a")
        self.assertEqual(outfit.jalankan(j, deteksi=deteksi_palsu), 0)
        doc = json.loads((j / "out" / "outfit.json").read_text(encoding="utf-8"))
        for it in doc["items"]:
            if it.get("perlu_gambar", True):
                shutil.copy2(j / "out" / it["api"]["gambar"], j / "out" / it["hasil"])
        r = self.data.d / "lama_a_rakit"
        shutil.copytree(j, r, ignore=shutil.ignore_patterns("out"))
        d = json.loads((r / "job.json").read_text(encoding="utf-8"))
        d["outfit"] = d["outfit"] | {"tahap": "rakit", "siapkan": str(j)}
        (r / "job.json").write_text(json.dumps(d), encoding="utf-8")
        self.assertEqual(outfit.jalankan(r), 0)

        def baca_norm(base: Path, f: str):
            t = (base / "out" / f).read_text(encoding="utf-8")
            for b in (r, j, self.data.d):
                for v in (str(b), str(b).replace("\\", "/"), str(b).replace("\\", "\\\\")):
                    t = t.replace(v, "<DIR>")
            return json.loads(t)
        ruj = json.loads((Path(__file__).resolve().parent / "rujukan" / "outfit_mode_lama.json").read_text(encoding="utf-8"))
        self.assertEqual(baca_norm(j, "outfit.json"), ruj["outfit.json"])
        self.assertEqual(baca_norm(r, "ops.json"), ruj["ops.json"])

    def test_mode_lama_tidak_berubah(self):
        """Job tanpa outfit.pola: dokumen dan ops sama dengan jalur Â§29 (POLA 4-4-4, end card katalog, tanpa logo bergerak)."""
        d1 = self.data
        j = d1.job("lama_cek")
        self.assertEqual(outfit.jalankan(j, deteksi=deteksi_palsu), 0)
        doc = json.loads((j / "out" / "outfit.json").read_text(encoding="utf-8"))
        self.assertNotIn("mode", doc)
        self.assertEqual(doc["pola"], {"jalan": [4, 3], "diam": 4, "end": 4})
        self.assertEqual([s["jenis"] for s in doc["potongan"]], ["jalan", "diam"] * 3 + ["end"])
        self.assertEqual([it["footage"] for it in doc["items"]], ["f0", "f1", "f2"])


class LambatSebelumBerhenti(unittest.TestCase):
    """Â§33.10: beberapa ketukan terakhir jalan diputar pelan (50 %), sambungan ke gambar diam tetap di ketukan. Footage uji
    "tanjakan": kecerahan = waktu footage, jadi kecepatan putar dan frame akhir bisa diukur dari piksel."""

    siapkan, baca, rakit = OutfitPola.siapkan, OutfitPola.baca, OutfitPola.rakit  # pembantu yang sama dengan kelas OutfitPola

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="uji-outfit-lambat-"))
        cls.data = DataPola(cls.tmp)
        cls.tanjakan = cls.tmp / "tanjakan.mp4"
        ff("-f", "lavfi", "-i", "nullsrc=size=1080x1920:rate=30:duration=3,geq=lum='20+200*T/3':cb=128:cr=128",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", str(cls.tanjakan))
        cls.tanjakan60 = cls.tmp / "tanjakan60.mp4"
        ff("-f", "lavfi", "-i", "nullsrc=size=1080x1920:rate=60:duration=3,geq=lum='20+200*T/3':cb=128:cr=128",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", str(cls.tanjakan60))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def siapkan_tanjakan(self, nama, adegan, lambat, fps60=False, **kw):
        asli = self.data.vid
        self.data.vid = asli + [self.tanjakan60 if fps60 else self.tanjakan]
        try:
            o = {} if lambat is None else {"lambat_ketukan": lambat}
            return self.siapkan(nama, [(a[0], a[1], "f3") for a in adegan], **o, **kw)
        finally:
            self.data.vid = asli

    def kecerahan(self, klip):
        import cv2
        cap = cv2.VideoCapture(str(klip))
        hasil = []
        while True:
            ok, fr = cap.read()
            if not ok:
                break
            hasil.append(float(fr.mean()))
        cap.release()
        return hasil

    def ukur(self, j, aid="a1"):
        doc = self.baca(j)
        it = next(x for x in doc["items"] if x["footage"] == aid)
        n = next(sg["frame"] for sg in doc["potongan"] if sg["footage"] == aid and sg["jenis"] == "jalan")
        return doc, it, n, self.kecerahan(j / "out" / "outfit" / f"{aid}_jalan.mp4")

    def periksa_kecepatan(self, kecerahan, n, n_pelan):
        """(selisih per frame di bagian cepat, di bagian pelan) dan detik footage sumber yang terpakai sampai frame ke-(n-1)."""
        cepat = kecerahan[1:n - n_pelan - 2]
        pelan = kecerahan[n - n_pelan + 2:n - 1]
        d_cepat = (cepat[-1] - cepat[0]) / (len(cepat) - 1)
        d_pelan = (pelan[-1] - pelan[0]) / (len(pelan) - 1)
        sumber = (kecerahan[n - 1] - kecerahan[0]) / (d_cepat * 30)
        return d_cepat, d_pelan, sumber

    def test_dua_ketukan_pelan_separuh_kecepatan_dan_sumber_lebih_pendek(self):
        j, kode = self.siapkan_tanjakan("l_dua", [(4, 2)], 2)
        self.assertEqual(kode, 0)
        doc, it, n, k = self.ukur(j)
        jl = it["jalan"]
        self.assertEqual(jl["detik"], 2.0)  # klip tetap 4 ketukan
        self.assertEqual(n, 60)
        self.assertEqual(jl["lambat"]["ketukan"], 2)
        self.assertEqual(jl["lambat"]["kecepatan"], 0.5)
        self.assertEqual(jl["lambat"]["detik_sumber"], 1.5)  # 2 ketukan normal + 2 ketukan pelan (= 1 ketukan footage) = 3 ketukan
        self.assertEqual(doc["lambat"], {"ketukan": 2, "kecepatan": 0.5})
        self.assertEqual(len(k), n + 1)
        d_cepat, d_pelan, sumber = self.periksa_kecepatan(k, n, 30)
        self.assertAlmostEqual(d_pelan / d_cepat, 0.5, delta=0.08)
        self.assertAlmostEqual(sumber, 1.5, delta=0.07)  # akhir klip = akhir footage yang diperlambat

    def test_jumlah_ketukan_pelan_1_2_3(self):
        for lambat, sumber_harus in ((1, 1.75), (2, 1.5), (3, 1.25)):
            j, kode = self.siapkan_tanjakan(f"l_n{lambat}", [(4, 2)], lambat)
            self.assertEqual(kode, 0)
            doc, it, n, k = self.ukur(j)
            self.assertEqual(it["jalan"]["detik"], 2.0)
            self.assertEqual(it["jalan"]["lambat"]["detik_sumber"], sumber_harus)
            d_cepat, d_pelan, sumber = self.periksa_kecepatan(k, n, lambat * 15)
            self.assertAlmostEqual(d_pelan / d_cepat, 0.5, delta=0.1, msg=lambat)
            self.assertAlmostEqual(sumber, sumber_harus, delta=0.07, msg=lambat)

    def test_fase_pelan_gambar_terakhir_jatuh_di_gambar_asli(self):
        for fps in (24, 25, 29.97, 30):
            for n in (12, 15, 24, 29, 30, 45):
                for t1 in (0.4, 0.5, 1.0, 47 / 30):
                    mulai, buang = outfit.fase_pelan(t1, n, 0.5, fps)
                    akhir = mulai + (n - 1 + buang) * 0.5 * fps / 30
                    self.assertAlmostEqual(akhir, round(akhir), delta=0.051, msg=(fps, n, t1))
                    geser = (mulai + buang * 0.5 * fps / 30) / fps - t1  # awal bagian pelan tidak mundur melewati gambar cepat terakhir
                    self.assertGreater(geser, -1 / 30, (fps, n, t1))
                    self.assertLess(geser, 0.025, (fps, n, t1))

    def test_gerak_lambat_halus_tanpa_bayangan_dan_gambar_diam_asli(self):
        """Kotak bertekstur bergeser: gambar pelan tidak diulang, tidak berbayang, dan gambar diam = gambar asli footage."""
        import cv2
        import numpy as np
        vid = self.tmp / "geser.mp4"
        rng = np.random.default_rng(3)
        tekstur = cv2.resize(rng.integers(0, 255, (24, 64, 3), dtype=np.uint8), (2560, 960), interpolation=cv2.INTER_CUBIC)
        w = cv2.VideoWriter(str(self.tmp / "geser_mentah.avi"), cv2.VideoWriter_fourcc(*"MJPG"), 30, (540, 960))
        for i in range(60):
            w.write(tekstur[:, i * 12:i * 12 + 540])
        w.release()
        ff("-i", str(self.tmp / "geser_mentah.avi"), "-c:v", "libx264", "-crf", "8", "-pix_fmt", "yuv420p", str(vid))
        rj = {"mulai": 0.0, "detik": 1.0, "crop": {"x_awal": 0, "x_akhir": 0, "y": 0, "w": 540, "h": 960},
              "lambat": {"ketukan": 1, "kecepatan": 0.5, "detik": 0.5, "detik_sumber": 0.75}}
        klip, png = self.tmp / "geser_jalan.mp4", self.tmp / "geser_diam.png"
        outfit.render_jalan(vid, rj, 30, klip, png)
        self.assertEqual(outfit.jumlah_frame(klip)[0], 31)
        cap, g = cv2.VideoCapture(str(klip)), []
        while True:
            ok, fr = cap.read()
            if not ok:
                break
            g.append(cv2.resize(cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY), (540, 960), interpolation=cv2.INTER_AREA).astype(np.float32))
        cap.release()
        abu = cv2.cvtColor(tekstur, cv2.COLOR_BGR2GRAY).astype(np.float32)

        def posisi(im):  # geseran (px footage) yang paling cocok + sisa bedanya; gambar berbayang = sisa besar
            nilai = [(float(np.abs(im[200:760, 60:480] - abu[200:760, x + 60:x + 480]).mean()), x) for x in range(0, 720, 2)]
            return min(nilai)
        pos = [posisi(im) for im in g[15:30]]
        langkah = np.diff([p[1] for p in pos])
        self.assertTrue(all(4 <= d <= 8 for d in langkah), [p for p in pos])  # 12 px per gambar x 50 % = 6 px, rata
        self.assertLess(max(p[0] for p in pos), 12, pos)
        self.assertEqual(pos[-1][1] % 12, 0, pos[-1])  # gambar terakhir (= gambar diam) tepat di gambar asli

    def test_footage_60_fps_tanpa_campuran_frame(self):
        j, kode = self.siapkan_tanjakan("l_60", [(4, 2)], 2, fps60=True)
        self.assertEqual(kode, 0)
        doc, it, n, k = self.ukur(j)
        self.assertEqual(len(k), n + 1)
        d_cepat, d_pelan, sumber = self.periksa_kecepatan(k, n, 30)
        self.assertAlmostEqual(d_pelan / d_cepat, 0.5, delta=0.08)
        self.assertAlmostEqual(sumber, 1.5, delta=0.07)

    def test_frame_diam_adalah_frame_terakhir_footage_yang_diperlambat(self):
        import cv2
        j, kode = self.siapkan_tanjakan("l_frame", [(4, 2)], 2)
        self.assertEqual(kode, 0)
        doc, it, n, k = self.ukur(j)
        frame = cv2.imread(str(j / "out" / "outfit" / "a1_frame.png"))
        self.assertAlmostEqual(float(frame.mean()), k[n - 1], delta=1.0)  # gambar sumber AI = frame terakhir klip (ujung bagian pelan)
        self.assertGreater(abs(k[n - 1] - k[n - 2]), 0.3)  # dan masih frame bergerak, bukan frame beku
        r, kode = self.rakit(j, "l_frame_rakit")
        self.assertEqual(kode, 0)
        diam = cv2.imread(str(r / "out" / "outfit" / "a1_diam.png"))
        self.assertAlmostEqual(float(diam.mean()), float(frame.mean()), delta=3.0)  # gambar AI palsu = frame itu, jadi sama
        ops = json.loads((r / "out" / "ops.json").read_text(encoding="utf-8"))
        video = [o for o in ops["ops"] if o.get("track_kind") == "video"]
        self.assertEqual([(o["media"], o["start_ms"], o["duration_ms"]) for o in video[:2]],
                         [("$outfit:a1_jalan", 0, 2000), ("$outfit:a1_diam", 2000, 1000)])  # batas tetap di ketukan
        self.assertEqual(video[0]["volume"], 0)  # suara footage tidak dipakai
        self.assertNotIn("audio", jenis_aliran(r / "out" / "outfit" / "a1_jalan.mp4"))

    def test_jalan_pendek_pelan_dikurangi_atau_dilewati(self):
        self.assertEqual([outfit.lambat_efektif(j, 2) for j in (1, 2, 3, 4, 8)], [0, 1, 2, 2, 2])
        self.assertEqual([outfit.lambat_efektif(j, 3) for j in (1, 2, 3, 4, 8)], [0, 1, 2, 3, 3])
        self.assertEqual(outfit.lambat_efektif(5, 0), 0)
        j, kode = self.siapkan_tanjakan("l_pendek", [(1, 2), (2, 2), (3, 2)], 3)
        self.assertEqual(kode, 0)
        doc = self.baca(j)
        jl = [it["jalan"] for it in doc["items"]]
        self.assertNotIn("lambat", jl[0])  # jalan 1 ketukan: tanpa pelan
        self.assertEqual(jl[1]["lambat"]["ketukan"], 1)
        self.assertEqual(jl[2]["lambat"]["ketukan"], 2)
        self.assertEqual([jj["detik"] for jj in jl], [0.5, 1.0, 1.5])  # panjang klip = jumlah ketukan jalan, tidak berubah
        teks = " ".join(x["teks"] for x in doc["peringatan"] if x["jenis"] == "lambat_dikurangi")
        self.assertIn("adegan 1: jalannya hanya 1 ketukan, jadi melambatnya dilewati", teks)
        self.assertIn("adegan 2: jalannya hanya 2 ketukan, jadi melambatnya dipendekkan jadi 1 ketukan", teks)

    def test_job_lama_tanpa_field_sama_dengan_mati(self):
        j0, k0 = self.siapkan_tanjakan("l_lama", [(4, 2), (3, 1)], None)
        j1, k1 = self.siapkan_tanjakan("l_mati", [(4, 2), (3, 1)], 0)
        self.assertEqual((k0, k1), (0, 0))
        d0, d1 = self.baca(j0), self.baca(j1)
        for d in (d0, d1):
            self.assertNotIn("lambat", d)
            for it in d["items"]:
                self.assertNotIn("lambat", it["jalan"])
        self.assertEqual([it["jalan"] for it in d0["items"]], [it["jalan"] for it in d1["items"]])
        self.assertEqual(d0["potongan"], d1["potongan"])
        doc, it, n, k = self.ukur(j0)  # kecepatan tetap: tanpa bagian pelan
        paruh1, paruh2 = (k[n // 2 - 2] - k[2]) / (n // 2 - 4), (k[n - 3] - k[n // 2 + 2]) / (n // 2 - 5)
        self.assertAlmostEqual(paruh2 / paruh1, 1.0, delta=0.06)  # laju sama di awal dan akhir klip
        self.assertNotIn("lambat", doc["items"][0]["jalan"])
        self.assertEqual(self.baca(j0)["peringatan"], [x for x in self.baca(j0)["peringatan"] if x["jenis"] != "lambat_dikurangi"])

    def test_nilai_tidak_sah_ditolak(self):
        for i, nilai in enumerate((-1, 4, "2", True, 1.5)):
            j = self.data.job_pola(f"l_salah{i}", [(4, 2, "f0")], lambat_ketukan=nilai)
            with self.assertRaises(outfit.Ditolak) as cm:
                outfit.jalankan(j, deteksi=deteksi_palsu)
            self.assertIn("lambat_ketukan", str(cm.exception))

    def test_cek_footage_pendek_memakai_kebutuhan_baru(self):
        # f1 = 1,8 dtk. Jalan 4 ketukan tanpa pelan butuh 2,1 dtk (ditolak); dengan 2 ketukan pelan butuh 1,6 dtk (lolos).
        j = self.data.job_pola("l_pendek_tolak", [(4, 2, "f1")])
        with self.assertRaises(outfit.Ditolak) as cm:
            outfit.jalankan(j, deteksi=deteksi_palsu)
        self.assertIn("butuh 2,1 dtk", str(cm.exception))
        j2, kode = self.siapkan("l_pendek_lolos", [(4, 2, "f1")], lambat_ketukan=2)
        self.assertEqual(kode, 0)
        j3 = self.data.job_pola("l_pendek_tolak3", [(8, 2, "f1")], lambat_ketukan=2)  # butuh (8 - 1) x 0,5 + 0,1 = 3,6 dtk (tanpa pelan 4,1)
        with self.assertRaises(outfit.Ditolak) as cm:
            outfit.jalankan(j3, deteksi=deteksi_palsu)
        self.assertIn("butuh 3,6 dtk", str(cm.exception))


class PenutupBeatSpot(unittest.TestCase):
    """Beat Spot tahap 1: end card video tanpa durasi_ms (penutup pilihan job) tetap dipotong sepanjang filenya."""

    def test_durasi_file(self):
        import beatspot
        with tempfile.TemporaryDirectory() as d:
            v, g = Path(d) / "p.mp4", Path(d) / "p.png"
            ff("-f", "lavfi", "-i", "testsrc2=size=320x568:rate=30:duration=1.37", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(v))
            ff("-f", "lavfi", "-i", "testsrc2=size=320x568:rate=1", "-frames:v", "1", str(g))
            self.assertAlmostEqual(beatspot.durasi_file_ms(v), 1370, delta=40)
            self.assertIsNone(beatspot.durasi_file_ms(g))  # gambar: panjang bebas
            self.assertIsNone(beatspot.durasi_file_ms(Path(d) / "tidak-ada.mp4"))
            ops, _, _ = beatspot.buat_ops([], None, 16.0, 18.0, {"penutup": {"aset": "$penutup", "detik": 2}, "aset": [{"kunci": "$penutup", "path": str(v)}]}, None, logo=False)
            pen = next(o for o in ops if o.get("media") == "$penutup")
            self.assertEqual(pen["duration_ms"], beatspot.durasi_file_ms(v) - 34)  # tidak melebihi file


class BatasThreadFfmpeg(unittest.TestCase):
    """Aturan PC server (PRD H4): maks 2 pekerja. Helper ffmpeg() harus selalu mengirim -filter_threads dan -threads."""

    def jalankan_palsu(self, args, threads="2"):
        tangkap = []

        def palsu(cmd, **kw):
            tangkap.append(cmd)
            return subprocess.CompletedProcess(cmd, 0, "", "")

        with unittest.mock.patch.object(outfit, "FFMPEG_THREADS", int(threads)), unittest.mock.patch.object(outfit.subprocess, "run", palsu):
            outfit.ffmpeg(args)
        return tangkap[0]

    def test_thread_dikirim_sebelum_input_dan_keluaran(self):
        cmd = self.jalankan_palsu(["-i", "a.mp4", "-i", "b.mp4", "-vf", "fps=30", "keluar.mp4"])
        self.assertEqual(cmd[cmd.index("-filter_threads") + 1], "2")
        for i, x in enumerate(cmd):
            if x == "-i":
                self.assertEqual(cmd[i - 2:i], ["-threads", "2"], cmd)  # sebelum tiap -i
        self.assertEqual(cmd[-3:], ["-threads", "2", "keluar.mp4"])  # sebelum berkas keluaran
        self.assertEqual(cmd.count("-threads"), 3)

    def test_nilai_lain_dihormati(self):
        cmd = self.jalankan_palsu(["-i", "a.mp4", "k.mp4"], threads="1")
        self.assertEqual(cmd[cmd.index("-filter_threads") + 1], "1")
        self.assertEqual(cmd[-3:], ["-threads", "1", "k.mp4"])

    def test_env_bukan_angka_jatuh_ke_2(self):
        for nilai, harapan in (("dua", 2), ("", 2), ("0", 1), ("-3", 1), ("1", 1), ("2", 2), ("8", 2), ("16", 2)):
            with unittest.mock.patch.dict(os.environ, {"BATCH_FFMPEG_THREADS": nilai}):
                self.assertEqual(outfit._thread_env(), harapan, nilai)

    def test_nilai_lebih_dari_2_dipotong(self):
        """README/PRD H4: maks 2 pekerja, jadi BATCH_FFMPEG_THREADS=8 tidak boleh menjalankan ffmpeg dengan 8 thread."""
        with unittest.mock.patch.dict(os.environ, {"BATCH_FFMPEG_THREADS": "8"}):
            self.assertEqual(outfit._thread_env(), 2)

    def test_pembuka_video_dibatasi_2(self):
        """cv2.setNumThreads TIDAK membatasi pembuka video: bukti lewat CAP_PROP_N_THREADS pada video sintetis."""
        import cv2
        from jalur import buka_video
        with tempfile.TemporaryDirectory() as d:
            v = Path(d) / "u.mp4"
            ff("-f", "lavfi", "-i", "testsrc2=size=320x568:rate=30:duration=0.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(v))
            cap = buka_video(cv2, v)
            try:
                self.assertTrue(cap.isOpened())
                n = cap.get(cv2.CAP_PROP_N_THREADS)
                self.assertLessEqual(n, 2, f"pembaca video memakai {n} thread")
                ok, _ = cap.read()
                self.assertTrue(ok)
            finally:
                cap.release()

    def test_semua_pembuka_video_lewat_pembantu(self):
        """Tidak ada cv2.VideoCapture langsung di kode Beat Spot / Ganti Outfit / deteksi: semuanya lewat buka_video."""
        akar = Path(__file__).resolve().parents[1]
        for f in (akar / "batch" / "outfit.py", akar / "batch" / "pola.py", akar / "visual" / "deteksi.py"):
            kode = [b for b in f.read_text(encoding="utf-8").splitlines() if "VideoCapture(" in b and not b.lstrip().startswith("#")]
            self.assertEqual(kode, [], f"{f.name}: {kode}")

    def test_deteksi_orang_membatasi_thread_ke_2(self):
        """deteksi.py (beban.siapkan_env memakai 4 thread) dipanggil dengan MOTION_VISUAL_THREAD=2."""
        tangkap = []

        def palsu(cmd, **kw):
            tangkap.append(kw.get("env") or {})
            return subprocess.CompletedProcess(cmd, 1, "", "")

        with tempfile.TemporaryDirectory() as d, unittest.mock.patch.object(outfit, "VISUAL_PY", Path(sys.executable)), \
                unittest.mock.patch.object(outfit.subprocess, "run", palsu):
            self.assertEqual(outfit.deteksi_orang(Path(d) / "x.mp4", Path(d)), [])
        self.assertEqual(tangkap[0].get("MOTION_VISUAL_THREAD"), "2")

    def test_beban_thread_dipotong_sesuai_permintaan(self):
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "visual"))
        import beban
        for minta, harapan in (("2", 2), ("1", 1), ("9", beban.MAKS_THREAD), ("dua", beban.MAKS_THREAD), ("", beban.MAKS_THREAD), ("0", 1)):
            with unittest.mock.patch.dict(os.environ, {"MOTION_VISUAL_THREAD": minta}):
                self.assertEqual(beban.thread_dipakai(), harapan, minta)


class PosisiSesuaiFootage(unittest.TestCase):
    """Letak model di hasil = letaknya di footage, bukan selalu ditarik ke tengah (owner 25 Des 2026)."""

    INFO = {"durasi": 4.0, "fps": 30.0, "lebar": 1080, "tinggi": 1920}

    def rencana(self, x0, x1, w=0.16, h=0.3, info=None):
        titik = [{"t": t / 6, "x": x0 + (x1 - x0) * t / 24, "y": 0.4, "w": w, "h": h, "skor": 0.8} for t in range(25)]
        with unittest.mock.patch.object(outfit, "tajam", return_value=100.0):
            return outfit.rencana_jalan(Path("x.mp4"), info or self.INFO, [{"id": "p", "label": "person", "titik": titik}], 0.5, None, jumlah=4)

    def test_model_di_kiri_tetap_kiri_di_kanan_tetap_kanan(self):
        for x in (0.10, 0.25, 0.42, 0.60, 0.74):
            r = self.rencana(x, x)
            self.assertLess(r["crop"]["w"], 1080)  # tetap diperbesar
            k = r["kotak"]
            self.assertAlmostEqual(k["x"] + k["w"] / 2, x + 0.08, delta=0.05, msg=str(x))

    def test_model_selalu_utuh_di_dalam_gambar(self):
        for x in (0.0, 0.03, 0.5, 0.81, 0.84):
            c = self.rencana(x, x)["crop"]
            self.assertLessEqual(c["x_awal"], x * 1080 + 1)
            self.assertGreaterEqual(c["x_awal"] + c["w"], (x + 0.16) * 1080 - 1)

    def test_model_berjalan_menyeberang_diikuti_dan_tidak_terpotong(self):
        lebar = {"durasi": 4.0, "fps": 30.0, "lebar": 1920, "tinggi": 1080}
        r = self.rencana(0.05, 0.85, w=0.08, h=0.5, info=lebar)
        c = r["crop"]
        self.assertGreater(c["x_akhir"], c["x_awal"] + 200)
        for tepi, t in ((c["x_awal"], r["mulai"]), (c["x_akhir"], r["mulai"] + 2.0)):
            x = (0.05 + 0.80 * t / 4) * 1920
            self.assertLessEqual(tepi, x + 2)
            self.assertGreaterEqual(tepi + c["w"], x + 0.08 * 1920 - 2)

    def test_peringatan_membedakan_alat_rusak_dan_tanpa_orang(self):
        v = Path("x.mp4")

        def palsu(kode):
            def jalan(cmd, **kw):
                if kode == 0:
                    Path(cmd[3]).write_text('{"jalur": []}', encoding="utf-8")
                return subprocess.CompletedProcess(cmd, kode, "", "libEGL.so.1: cannot open")
            return jalan

        with tempfile.TemporaryDirectory() as d, unittest.mock.patch.object(outfit, "VISUAL_PY", Path(sys.executable)):
            with unittest.mock.patch.object(outfit.subprocess, "run", palsu(1)):
                self.assertEqual(outfit.deteksi_orang(v, Path(d)), [])
            self.assertIn("gagal jalan", outfit.teks_tanpa_orang(v))
            with unittest.mock.patch.object(outfit.subprocess, "run", palsu(0)):
                self.assertEqual(outfit.deteksi_orang(v, Path(d)), [])
            self.assertIn("tidak ada orang", outfit.teks_tanpa_orang(v))


class HurufPenutup(unittest.TestCase):
    """Tulisan penutup katalog harus besar di server mana pun (dulu huruf tidak ketemu di Linux = tulisan 10 titik)."""

    def test_urutan_pencarian(self):
        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d) / "a.ttf", Path(d) / "b.ttf"
            a.touch(); b.touch()  # noqa: E702
            with unittest.mock.patch.dict(os.environ, {"UJI_HURUF": str(a)}):
                self.assertEqual(outfit.cari_huruf("UJI_HURUF", str(b)), str(a))
            with unittest.mock.patch.dict(os.environ, {"UJI_HURUF": str(Path(d) / "hilang.ttf")}):
                self.assertEqual(outfit.cari_huruf("UJI_HURUF", str(b)), str(b))
            with unittest.mock.patch.dict(os.environ):
                os.environ.pop("UJI_HURUF", None)
                self.assertIsNone(outfit.cari_huruf("UJI_HURUF", str(Path(d) / "hilang.ttf")))

    def test_huruf_ada_di_mesin_ini(self):
        self.assertTrue(outfit.FONT and outfit.FONT_B)

    def _tinggi_judul(self):
        import numpy as np
        from PIL import Image
        with tempfile.TemporaryDirectory() as d:
            foto = Path(d) / "k.png"
            Image.new("RGB", (300, 400), (30, 60, 120)).save(foto)
            lk = {"atasan": {"path": str(foto), "nama_produk": "Kemeja", "warna": "Navy"}}
            outfit.end_card([lk], "JUDUL", "sub", Path(d) / "e.png")
            a = np.asarray(Image.open(Path(d) / "e.png").convert("L")).astype(int)[300:465]
            ys = np.where((a < 120).any(axis=1))[0]
            return int(ys.max() - ys.min() + 1)

    def test_judul_besar(self):
        self.assertGreater(self._tinggi_judul(), 60)

    def test_judul_tetap_besar_tanpa_berkas_huruf(self):
        with unittest.mock.patch.object(outfit, "FONT", None), unittest.mock.patch.object(outfit, "FONT_B", None):
            self.assertGreater(self._tinggi_judul(), 60)


class WaktuAktifPenutup(unittest.TestCase):
    """waktu_aktif menangkap gerakan pelan (pudar) yang selisih antar-framenya kecil tetapi menumpuk."""

    def pudar(self, d: str, nama: str, total: float, lama_pudar: float) -> Path:
        """Abu-abu sangat gelap (0x0a) yang memudar dari hitam: selisih per frame ~0,17 (< 0,3) tetapi total ~10."""
        v = Path(d) / nama
        ff("-f", "lavfi", "-i", f"color=c=0x0a0a0a:s=320x568:r=30:d={total}", "-vf", f"fade=in:st=0:d={lama_pudar},format=yuv420p",
           "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "10", str(v))
        return v

    def test_pudar_pelan_terhitung(self):
        with tempfile.TemporaryDirectory() as d:
            aktif = outfit.waktu_aktif(self.pudar(d, "pudar.mp4", 3.0, 2.0))
            self.assertIsNotNone(aktif)
            self.assertGreater(aktif, 1.5, f"gerakan pelan terlewat: {aktif}")
            self.assertLessEqual(aktif, 2.6)

    def test_gambar_diam_langsung_selesai(self):
        with tempfile.TemporaryDirectory() as d:
            v = Path(d) / "diam.mp4"
            ff("-f", "lavfi", "-i", "color=c=0x303030:s=320x568:r=30:d=1.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(v))
            self.assertLessEqual(outfit.waktu_aktif(v), 0.1)

    def test_penutup_pudar_dimampatkan_bukan_dipotong(self):
        """Animasi pelan yang berlangsung lebih lama dari N ketukan: faktor < 1 (dimampatkan), bukan dipotong diam-diam."""
        with tempfile.TemporaryDirectory() as d:
            v = self.pudar(d, "pudar2.mp4", 2.4, 2.4)
            brand = {"penutup": {"aset": "$p", "detik": 2}, "aset": [{"kunci": "$p", "path": str(v), "lisensi_iklan": True}]}
            r = outfit.rencana_penutup(brand, 0.5)  # 4 ketukan = 2,0 dtk dari file 2,4 dtk
            self.assertIsNotNone(r)
            self.assertEqual(r["ketukan"], 4)
            self.assertLess(r["faktor"], 1.0)
            self.assertGreaterEqual(r["faktor"], outfit.FAKTOR_MIN)


if __name__ == "__main__":
    unittest.main()
