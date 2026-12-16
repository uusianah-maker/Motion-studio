"""Tes mode pola (§33.1-33.2): membaca video contoh jadi pola ketukan. Jalankan (Python Batch: OpenCV + Pillow):
  <BATCH_PY> -m unittest pipeline/batch/test_pola.py
Video sintetis (ffmpeg): bagian jalan bergerak + gambar beku + potongan + potongan semu, klik 120 BPM.
Uji nyata memakai video contoh PRD §4 bila ada di komputer ini (dilewati kalau tidak ada); tanpa AI.
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

try:
    import PIL, cv2  # noqa: F401,E401
except ImportError as _e:  # pragma: no cover
    raise SystemExit("Tes ini butuh Pillow + OpenCV: jalankan dengan Python Batch (<TOOLS>\\demucs-venv\\Scripts\\python), bukan .venv. Lihat pipeline/batch/README.md")

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pola  # noqa: E402

SCRIPT = Path(__file__).resolve().parent / "pola.py"
CONTOH_NYATA = Path(os.environ.get("MOTION_VIDEO_CONTOH") or
                    "D:/VIBECODING/Motion Studio Workspace/PROJECTS/p-36dddf579dfb/01_INPUT/m_c6b54a35b60b04f5/v_4d0582e87fbf8ba4.mp4")


def ff(*a):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", *a], check=True, stdin=subprocess.DEVNULL)


SUMBER = ["cellauto=size=360x640:rate=30",
          "life=size=360x640:rate=30:mold=10:life_color=#00ff00:death_color=#aa0000:random_seed=1:ratio=0.3",
          "gradients=size=360x640:rate=30:speed=0.5",
          "mandelbrot=size=360x640:rate=30:start_scale=3:end_scale=0.01"]  # semuanya bergerak (d jauh di atas 1)
VF = "format=yuv420p"


def jalan(d: Path, nama: str, sumber: int, dur: float) -> Path:
    p = d / f"{nama}.mp4"
    ff("-f", "lavfi", "-i", SUMBER[sumber % len(SUMBER)], "-t", f"{dur}", "-vf", VF, "-r", "30", "-c:v", "libx264", "-g", "30", str(p))
    return p


def diam(d: Path, nama: str, sumber: int, dur: float) -> Path:
    png = d / f"{nama}.png"
    ff("-f", "lavfi", "-i", SUMBER[sumber % len(SUMBER)], "-ss", "1.5", "-frames:v", "1", str(png))
    p = d / f"{nama}.mp4"
    ff("-loop", "1", "-i", str(png), "-t", f"{dur}", "-vf", VF, "-r", "30", "-c:v", "libx264", "-g", "30", str(p))
    return p


def gabung(d: Path, bagian: list[Path], nama: str, suara: str | None = "klik", dur_suara: float = 0) -> Path:
    lst = d / f"{nama}.txt"
    lst.write_text("".join(f"file '{b.as_posix()}'\n" for b in bagian), encoding="utf-8")
    bisu = d / f"{nama}_bisu.mp4"
    ff("-f", "concat", "-safe", "0", "-i", str(lst), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30", "-g", "30", str(bisu))
    if suara is None:
        return bisu
    hasil = d / f"{nama}.mp4"
    total = dur_suara or 100
    # Klik tajam tiap 0,5 dtk (120 BPM) mulai 0,25 dtk; "senyap" = tanpa ketukan.
    ekspr = "aevalsrc='if(lt(mod(t-0.25\\,0.5)\\,0.012)\\,sin(2*PI*2000*t)\\,0)':s=22050" if suara == "klik" else "anullsrc=r=22050:cl=mono"
    ff("-i", str(bisu), "-f", "lavfi", "-i", ekspr, "-t", f"{total}", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", str(hasil))
    return hasil


def buat_job(d: Path, nama: str, video: Path, **pola_cfg) -> Path:
    j = d / nama
    j.mkdir()
    (j / "job.json").write_text(json.dumps({"schema": "engine-job/1", "job_id": nama, "mode": "pola",
                                            "sumber": [{"kunci": "$sumber:contoh", "path": str(video)}],
                                            "pola": {"lembar_hz": 4} | pola_cfg}), encoding="utf-8")
    return j


def jalankan(j: Path) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPT), str(j)], capture_output=True, text=True, encoding="utf-8", stdin=subprocess.DEVNULL)


def alasan(j: Path) -> str:
    return json.loads((j / "out" / "rencana.json").read_text(encoding="utf-8"))["alasan"]


class Sintetis(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        d = cls.d = Path(cls.tmp.name)
        # Beat 0,25 + 0,5k: jalan 0-2,25 | diam -3,75 | jalan (potongan semu di 5,0) -6,25 | diam -7,75 | jalan -9,4 (tanpa diam; ketukan terakhir 18 di 9,25)
        bagian = [jalan(d, "j1", 0, 2.25), diam(d, "d1", 0, 1.5),
                  jalan(d, "j2a", 1, 1.25), jalan(d, "j2b", 2, 1.25), diam(d, "d2", 1, 1.5),
                  jalan(d, "j3", 3, 1.8)]
        cls.video = gabung(d, bagian, "contoh", dur_suara=9.6)
        cls.j = buat_job(d, "job-a", cls.video)
        cls.r = jalankan(cls.j)
        cls.p = json.loads((cls.j / "out" / "pola.json").read_text(encoding="utf-8")) if (cls.j / "out" / "pola.json").exists() else None

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_selesai_kode_0_dan_progres(self):
        self.assertEqual(self.r.returncode, 0, self.r.stderr[-800:])
        tahap = [json.loads(x)["tahap"] for x in self.r.stdout.splitlines() if x.startswith("{")]
        self.assertEqual(tahap, ["cek_input", "ketukan", "gambar", "adegan", "gambar_kecil", "selesai"])

    def test_tempo_dan_ketukan(self):
        t = self.p["tempo"]
        self.assertAlmostEqual(t["bpm"], 120, delta=0.3)
        self.assertAlmostEqual(t["ketukan_pertama"], 0.25, delta=0.03)
        self.assertAlmostEqual(t["detik_per_ketukan"], 0.5, delta=0.01)
        self.assertEqual(self.p["schema"], "beatspot-pola-baca/1")

    def test_tiga_adegan_dalam_ketukan(self):
        a = self.p["adegan"]
        self.assertEqual(len(a), 3)
        self.assertEqual([(x["jalan_ketukan"], x["diam_ketukan"]) for x in a], [(4, 3), (5, 3), (3, 0)])
        self.assertEqual([x["ketukan_ganti"] for x in a], [4, 12, 18])
        self.assertEqual([x["ketukan_akhir"] for x in a], [7, 15, 18])
        self.assertEqual(self.p["ketukan_mulai"], 0)
        self.assertEqual(self.p["ketukan_akhir"], 18)
        self.assertEqual(a[2]["sumber_deteksi"]["ganti"], "tanpa_diam")
        for x, (g, ak) in zip(a, [(2.25, 3.75), (6.25, 7.75)]):
            self.assertAlmostEqual(x["ganti"], g, delta=0.12)
            self.assertAlmostEqual(x["akhir"], ak, delta=0.12)
            self.assertFalse(x["dibulatkan"])

    def test_titik_dan_potongan_semu(self):
        self.assertEqual([(t["id"], t["jenis"], t["ketukan"]) for t in self.p["titik"]],
                         [("g1", "ganti_baju", 4), ("f1", "ganti_footage", 7), ("g2", "ganti_baju", 12), ("f2", "ganti_footage", 15)])
        semu = self.p["potongan_semu"]
        self.assertEqual(len(semu), 1, semu)
        self.assertEqual(semu[0]["id"], "s1")
        self.assertEqual(semu[0]["adegan"], 2)
        self.assertAlmostEqual(semu[0]["detik"], 5.0, delta=0.07)
        self.assertEqual(self.p["adegan"][1]["potongan_dalam"], ["s1"])
        self.assertEqual(self.p["adegan"][0]["potongan_dalam"], [])  # potongan di awal/akhir diam = titik, bukan semu

    def test_gambar_kecil_tersimpan(self):
        pola_dir = self.j / "out" / "pola"
        from PIL import Image
        for tid in ("g1", "f1", "g2", "f2", "s1"):
            for sisi in ("sebelum", "sesudah"):
                with Image.open(pola_dir / f"titik_{tid}_{sisi}.jpg") as im:
                    self.assertEqual(max(im.size), 480)
        self.assertTrue((pola_dir / "sampul.jpg").exists())
        with Image.open(pola_dir / "lembar_titik.jpg") as lt:
            self.assertEqual(lt.width, 180 * 2 * 3)
        # ±9,4 dtk x 4 per detik = 38 petak -> 2 lembar (24 petak per lembar), 6 x 4 petak 180 x 320
        self.assertEqual([x["file"] for x in self.p["lembar"]], ["pola/lembar_01.jpg", "pola/lembar_02.jpg"])
        with Image.open(pola_dir / "lembar_01.jpg") as lb:
            self.assertEqual(lb.size, (1080, 1280))
        self.assertEqual(self.p["lembar"][0]["hz"], 4)
        for t in self.p["titik"] + self.p["potongan_semu"]:
            self.assertEqual(set(t["gambar"]), {"sebelum", "sesudah"})
            self.assertNotIn("frame", t)

    def test_rencana_siap(self):
        r = json.loads((self.j / "out" / "rencana.json").read_text(encoding="utf-8"))
        self.assertEqual((r["schema"], r["status"], r["pola"]["adegan"]), ("engine-rencana/1", "siap", 3))

    def test_lembar_2hz(self):
        j = buat_job(self.d, "job-2hz", self.video, lembar_hz=2)
        self.assertEqual(jalankan(j).returncode, 0)
        p = json.loads((j / "out" / "pola.json").read_text(encoding="utf-8"))
        self.assertEqual([x["file"] for x in p["lembar"]], ["pola/lembar_01.jpg"])  # 19 petak
        self.assertEqual(p["lembar"][0]["hz"], 2)
        self.assertEqual(len(p["adegan"]), 3)


class Ditolak(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.d = Path(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def tolak(self, nama, video, kata, **cfg):
        j = buat_job(self.d, nama, video, **cfg)
        r = jalankan(j)
        self.assertEqual(r.returncode, 2, r.stderr[-500:])
        self.assertIn(kata, alasan(j))
        self.assertFalse((j / "out" / "pola.json").exists())

    def test_tanpa_suara(self):
        v = gabung(self.d, [jalan(self.d, "a1", 0, 2.0), diam(self.d, "a2", 0, 1.5)], "bisu", suara=None)
        self.tolak("tanpa-suara", v, "tidak ada suaranya")

    def test_tanpa_bagian_diam(self):
        v = gabung(self.d, [jalan(self.d, "b1", 0, 3.0), jalan(self.d, "b2", 1, 3.0)], "gerak", dur_suara=6)
        self.tolak("tanpa-diam", v, "tidak punya bagian diam")

    def test_diam_terakhir_diperpanjang_konsisten_di_pola_json(self):
        """Sisa jalan < 0,5 dtk sesudah diam terakhir: diam[-1].sampai harus sama dengan adegan[-1].akhir (= akhir video)."""
        bagian = [jalan(self.d, "e1", 0, 2.25), diam(self.d, "e2", 0, 1.5), jalan(self.d, "e3", 1, 1.25), diam(self.d, "e4", 1, 1.5),
                  jalan(self.d, "e5", 2, 0.3)]
        v = gabung(self.d, bagian, "ekor-pendek", dur_suara=6.8)
        j = buat_job(self.d, "ekor-pendek-job", v)
        self.assertEqual(jalankan(j).returncode, 0)
        p = json.loads((j / "out" / "pola.json").read_text(encoding="utf-8"))
        self.assertEqual(len(p["adegan"]), len(p["diam"]))
        self.assertEqual(p["diam"][-1]["sampai"], p["adegan"][-1]["akhir"])
        self.assertEqual(p["adegan"][-1]["akhir"], p["video"]["durasi"])
        for dm, a in zip(p["diam"], p["adegan"]):
            self.assertEqual(dm["sampai"], a["akhir"])

    def test_peringatan_lewat_akhir_tetap_menulis_pola(self):
        """Adegan terakhir yang ketukan akhirnya melewati ketukan terakhir video: peringatan lewat_akhir (nomor adegan + angka ketukan), pola.json tetap ditulis."""
        bagian = [jalan(self.d, "w1", 0, 2.25), diam(self.d, "w2", 0, 1.5), jalan(self.d, "w3", 1, 1.3), diam(self.d, "w4", 1, 0.45)]
        v = gabung(self.d, bagian, "lewat-akhir", dur_suara=5.5)
        j = buat_job(self.d, "lewat-akhir-job", v)
        self.assertEqual(jalankan(j).returncode, 0)
        p = json.loads((j / "out" / "pola.json").read_text(encoding="utf-8"))
        ada = [x for x in p["peringatan"] if x["jenis"] == "lewat_akhir"]
        self.assertEqual(len(ada), 1, p["peringatan"])
        self.assertEqual(ada[0]["adegan"], len(p["adegan"]))
        self.assertRegex(ada[0]["teks"], rf"^adegan {ada[0]['adegan']} berakhir di ketukan \d+, melewati akhir video \(ketukan \d+\)$")
        self.assertEqual(p["adegan"][-1]["ketukan_akhir"], int(ada[0]["teks"].split("ketukan ")[1].split(",")[0]))
        rencana = json.loads((j / "out" / "rencana.json").read_text(encoding="utf-8"))
        self.assertIn("lewat_akhir", [x["jenis"] for x in rencana["peringatan"]])

    def test_tanpa_ketukan(self):
        v = gabung(self.d, [jalan(self.d, "c1", 0, 3.0), diam(self.d, "c2", 0, 2.0)], "senyap", suara="senyap", dur_suara=5)
        self.tolak("tanpa-ketukan", v, "tidak punya ketukan")

    def test_lebih_dari_15_adegan(self):
        bagian = []
        for i in range(16):
            bagian += [jalan(self.d, f"m{i}", i, 0.5), diam(self.d, f"n{i}", i, 0.5)]
        v = gabung(self.d, bagian, "banyak", dur_suara=16)
        self.tolak("banyak", v, "batas 15")

    def test_kependekan_dan_kepanjangan(self):
        pendek = gabung(self.d, [jalan(self.d, "p1", 0, 1.0), diam(self.d, "p2", 0, 1.0)], "pendek", dur_suara=2)
        self.tolak("pendek", pendek, "harus 3-60 dtk")
        png = self.d / "panjang.png"
        ff("-f", "lavfi", "-i", "testsrc2=size=64x64:rate=1", "-frames:v", "1", str(png))
        bisu = self.d / "panjang_bisu.mp4"
        ff("-loop", "1", "-framerate", "1", "-i", str(png), "-t", "61", "-vf", "format=yuv420p", "-r", "5", "-c:v", "libx264", str(bisu))
        panjang = self.d / "panjang.mp4"
        ff("-i", str(bisu), "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono", "-t", "61", "-c:v", "copy", "-c:a", "aac", str(panjang))
        self.tolak("panjang", panjang, "harus 3-60 dtk")

    def test_job_tidak_sah(self):
        v = gabung(self.d, [jalan(self.d, "q1", 0, 3.0), diam(self.d, "q2", 0, 2.0)], "sah", dur_suara=5)
        self.tolak("hz", v, "lembar_hz", lembar_hz=3)
        j = buat_job(self.d, "dua-sumber", v)
        job = json.loads((j / "job.json").read_text(encoding="utf-8"))
        job["sumber"].append({"kunci": "$sumber:lain", "path": str(v)})
        (j / "job.json").write_text(json.dumps(job), encoding="utf-8")
        self.assertEqual(jalankan(j).returncode, 2)
        self.assertIn("tepat 1 sumber", alasan(j))
        j2 = buat_job(self.d, "salah-mode", v)
        job = json.loads((j2 / "job.json").read_text(encoding="utf-8"))
        job["mode"] = "outfit"
        (j2 / "job.json").write_text(json.dumps(job), encoding="utf-8")
        self.assertEqual(jalankan(j2).returncode, 2)


class Unit(unittest.TestCase):
    def test_grid(self):
        g = pola.Grid(120.0, [0.25, 0.75, 1.25, 1.75])
        self.assertEqual(g.terdekat(0.0), 0)
        self.assertEqual(g.terdekat(1.0), 2)  # tepat di tengah ketukan 1 dan 2: pembulatan genap
        self.assertEqual(g.terdekat(5.2), 10)
        self.assertEqual(g.terakhir_sampai(9.25), 18)
        self.assertAlmostEqual(g.waktu(4), 2.25)

    def test_diam_beku_dan_longgar(self):
        fps = 30
        d = [20.0] * 10 + [0.6] * 12 + [20.0] * 10 + [0.05] * 12 + [20.0] * 5   # 0,4 dtk "lembut" lalu 0,4 dtk beku
        self.assertEqual(pola.cari_diam(d, fps, beku=True), [(32, 44)])
        self.assertEqual(pola.cari_diam(d, fps, beku=False), [(10, 22), (32, 44)])
        # terlalu pendek (< 0,3 dtk) tidak dihitung; satu frame berisik di tengah tidak memutus
        d2 = [20.0] * 5 + [0.0] * 5 + [20.0] * 5 + [0.0] * 6 + [1.5] + [0.0] * 6 + [20.0] * 5
        self.assertEqual(pola.cari_diam(d2, fps, beku=True), [(15, 28)])

    def test_potongan_lonjakan_bukan_tanjakan(self):
        d = [0.5] * 20 + [26.0] + [24.0, 22.0, 20.0, 18.0] + [10.0] * 15  # tanjakan zoom: bukan potongan
        hc = [0.95] * len(d)
        self.assertEqual(pola.cari_potongan(d, hc), [])
        d = [6.0] * 20 + [30.0] + [6.0] * 20
        self.assertEqual([p["frame"] for p in pola.cari_potongan(d, [0.95] * len(d))], [20])
        hc = [0.95] * len(d)
        hc[10] = 0.2  # histogram berubah drastis
        self.assertEqual(sorted(p["frame"] for p in pola.cari_potongan(d, hc)), [10, 20])

    def test_bingkai_ganda(self):
        d = [6.0] * 10 + [0.0] + [9.0] + [6.0] * 10
        h = pola.cari_bingkai_ganda(d, lambda i: False, [])
        self.assertEqual([x["frame"] for x in h], [11])
        self.assertEqual(pola.cari_bingkai_ganda(d, lambda i: False, [12]), [])  # dekat potongan lain = bukan kandidat baru
        self.assertEqual(pola.cari_bingkai_ganda(d, lambda i: True, []), [])

    def test_pembulatan_jalan_diam_minimal_1(self):
        fps = 30
        d = [10.0] * 70
        grid = pola.Grid(120.0, [0.25 + 0.5 * k for k in range(40)])
        # diam pertama mulai 0,4 dtk (ketukan 0 dari sisi 0,25): jalan harus >= 1 -> digeser, ditandai dibulatkan
        diam = [(12, 30), (31, 60)]
        peringatan = []
        adegan, titik, semu = pola.susun_adegan(diam, [], d, fps, 70 / 30, grid, peringatan)
        self.assertEqual(len(adegan), 2)
        for a in adegan[:2]:
            self.assertGreaterEqual(a["jalan_ketukan"], 1)
            self.assertGreaterEqual(a["diam_ketukan"], 1)
        self.assertTrue(adegan[0]["dibulatkan"] or adegan[1]["dibulatkan"])
        self.assertEqual(adegan[1]["ketukan_mulai"], adegan[0]["ketukan_akhir"])
        self.assertEqual(semu, [])

    def test_sisa_jalan_pendek_diperpanjang_tanpa_titik_footage(self):
        """Sisa sesudah diam terakhir < 0,5 dtk: diam diperpanjang sampai akhir video, tidak ada titik ganti footage tanpa adegan sesudahnya."""
        fps = 30
        d = [10.0] * 90
        grid = pola.Grid(120.0, [0.25 + 0.5 * k for k in range(40)])
        durasi = 3.0
        diam = [(15, 40), (55, 80)]  # diam terakhir berakhir di 2,67 dtk; sisa 0,33 dtk
        adegan, titik, _ = pola.susun_adegan(diam, [], d, fps, durasi, grid, [])
        self.assertEqual(len(adegan), 2)
        self.assertEqual(adegan[-1]["akhir"], durasi)
        self.assertEqual(adegan[-1]["ketukan_akhir"], grid.terakhir_sampai(durasi))
        self.assertEqual([t["id"] for t in titik], ["g1", "f1", "g2"])  # tidak ada f2

    def test_adegan_terlalu_panjang_ditolak(self):
        """Jalan atau diam lebih dari 16 ketukan: ditolak dengan pesan jelas (sama dengan outfit.baca_pola dan aplikasi), bukan ditulis ke pola.json."""
        fps = 30
        d = [10.0] * (30 * 12)
        grid = pola.Grid(120.0, [0.25 + 0.5 * k for k in range(40)])
        with self.assertRaisesRegex(pola.Ditolak, r"adegan 1 terlalu panjang \(jalan 18 ketukan, batas 16\); pilih pola tersimpan"):
            pola.susun_adegan([(270, 300)], [], d, fps, 12.0, grid, [])
        with self.assertRaisesRegex(pola.Ditolak, r"adegan 1 terlalu panjang \(diam 20 ketukan, batas 16\)"):
            pola.susun_adegan([(30, 330)], [], [10.0] * 345, fps, 11.5, grid, [])

    def test_lewat_akhir_unit(self):
        fps = 30
        grid = pola.Grid(120.0, [0.25 + 0.5 * k for k in range(40)])
        per = []
        adegan, _, _ = pola.susun_adegan([(15, 40), (50, 56)], [], [10.0] * 60, fps, 2.0, grid, per)
        self.assertEqual([p["jenis"] for p in per], ["lewat_akhir"])
        self.assertEqual(per[0]["adegan"], 2)
        self.assertIn("adegan 2 berakhir di ketukan", per[0]["teks"])
        self.assertIn(f"{adegan[-1]['ketukan_akhir']}", per[0]["teks"])

    def test_sisa_jalan_cukup_jadi_adegan_tanpa_diam(self):
        fps = 30
        d = [10.0] * 90
        grid = pola.Grid(120.0, [0.25 + 0.5 * k for k in range(40)])
        adegan, titik, _ = pola.susun_adegan([(15, 40)], [], d, fps, 3.0, grid, [])  # sisa 1,67 dtk >= 0,5
        self.assertEqual(len(adegan), 2)
        self.assertEqual(adegan[1]["sumber_deteksi"]["ganti"], "tanpa_diam")
        self.assertEqual([t["id"] for t in titik], ["g1", "f1"])

    def test_batas_tempo_sama_dengan_ganti_outfit(self):
        import outfit
        ok = [0.1 * k for k in range(8)]
        self.assertTrue(outfit.tempo_sah(70.0, ok))
        self.assertTrue(outfit.tempo_sah(170.0, ok))
        self.assertFalse(outfit.tempo_sah(69.5, ok))
        self.assertFalse(outfit.tempo_sah(170.5, ok))
        self.assertFalse(outfit.tempo_sah(120.0, ok[:7]))
        self.assertFalse(outfit.tempo_sah(None, ok))

    def test_angka_pakai_koma(self):
        import outfit
        self.assertEqual(outfit.koma(119.93), "119,9")
        self.assertEqual(outfit.koma(2.6, 1), "2,6")
        self.assertEqual(outfit.koma(0.13, 2), "0,13")


@unittest.skipUnless(CONTOH_NYATA.exists(), "video contoh PRD §4 tidak ada di komputer ini")
class VideoContohNyata(unittest.TestCase):
    """Angka §33.2: 119,93 BPM, 6 adegan, titik ganti baju <= 1 ketukan dari ukuran manual, potongan semu 11,67 dtk."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.j = buat_job(Path(cls.tmp.name), "nyata", CONTOH_NYATA)
        cls.r = jalankan(cls.j)
        cls.p = json.loads((cls.j / "out" / "pola.json").read_text(encoding="utf-8")) if (cls.j / "out" / "pola.json").exists() else None

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_tempo(self):
        self.assertEqual(self.r.returncode, 0, self.r.stderr[-800:])
        self.assertAlmostEqual(self.p["tempo"]["bpm"], 119.93, delta=0.1)
        self.assertAlmostEqual(self.p["tempo"]["ketukan_pertama"], 0.54, delta=0.02)

    def test_enam_adegan_sesuai_ukuran_manual(self):
        a = self.p["adegan"]
        self.assertEqual(len(a), 6)
        ganti = [1.47, 5.43, 9.47, 13.40, 17.43, 21.50]
        akhir = [3.70, 7.20, 10.90, 15.07, 19.73]
        spb = self.p["tempo"]["detik_per_ketukan"]
        for x, g in zip(a, ganti):
            self.assertAlmostEqual(x["ganti"], g, delta=0.07)
            self.assertLessEqual(abs(x["ganti"] - g), spb)  # <= 1 ketukan (syarat PK-1)
        for x, e in zip(a, akhir):
            self.assertAlmostEqual(x["akhir"], e, delta=0.07)
        self.assertEqual([x["ketukan_ganti"] for x in a], [2, 10, 18, 26, 34, 42])
        self.assertEqual([x["ketukan_akhir"] for x in a], [6, 13, 21, 29, 38, 45])
        self.assertEqual([x["jalan_ketukan"] for x in a], [2, 4, 5, 5, 5, 4])
        self.assertEqual([x["diam_ketukan"] for x in a], [4, 3, 3, 3, 4, 3])
        self.assertEqual((self.p["ketukan_mulai"], self.p["ketukan_akhir"]), (0, 45))
        self.assertFalse(any(x["dibulatkan"] for x in a))

    def test_potongan_semu_bukan_adegan_baru(self):
        semu = self.p["potongan_semu"]
        self.assertEqual([(s["id"], s["adegan"], s["ketukan"]) for s in semu], [("s1", 4, 22)])
        self.assertAlmostEqual(semu[0]["detik"], 11.67, delta=0.07)
        self.assertEqual(self.p["adegan"][3]["potongan_dalam"], ["s1"])
        self.assertEqual([t["id"] for t in self.p["titik"]], ["g1", "f1", "g2", "f2", "g3", "f3", "g4", "f4", "g5", "f5", "g6"])

    def test_gambar_kecil_di_folder_job(self):
        d = self.j / "out" / "pola"
        for tid in [t["id"] for t in self.p["titik"] + self.p["potongan_semu"]]:
            self.assertTrue((d / f"titik_{tid}_sebelum.jpg").exists())
            self.assertTrue((d / f"titik_{tid}_sesudah.jpg").exists())
        self.assertEqual(len(list(d.glob("lembar_[0-9][0-9].jpg"))), 4)  # 23,43 dtk x 4 = 94 petak / 24
        self.assertTrue((d / "lembar_titik.jpg").exists() and (d / "sampul.jpg").exists())


if __name__ == "__main__":
    unittest.main()
