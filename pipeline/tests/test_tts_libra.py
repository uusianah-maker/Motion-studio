"""§37 pembaca Libra: .venv/Scripts/python -m unittest pipeline/tests/test_tts_libra.py
Libra asli diganti proses tiruan; yang diuji kontrak (gaya/tempo/suara), tukar suara atau tidak, pilihan perangkat,
kunci AI, proses anak tidak macet, dan laporan. Uji nyata (model sungguhan) hanya bila MOTION_LIBRA_UJI_NYATA=1."""

import contextlib
import json
import math
import os
import shutil
import struct
import sys
import tempfile
import textwrap
import unittest
import wave
from pathlib import Path
from unittest import mock

PIPE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PIPE))
sys.path.insert(0, str(PIPE / "visual"))
import tts  # noqa: E402
import tts_libra  # noqa: E402

GAYA12 = "warm cheerful excited sad frightened calm serious wry tender whispering dramatic documentary".split()
SUARA8 = "nina sofia aliya omar jon bob maya sam".split()


def nada(p: Path, detik: float, sr: int = 24000, sunyi: float = 0.2) -> None:
    n, s = int(sr * detik), int(sr * sunyi)
    data = [0] * s + [int(8000 * math.sin(2 * math.pi * 220 * i / sr)) for i in range(n)] + [0] * s
    with wave.open(str(p), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(sr)
        w.writeframes(struct.pack(f"<{len(data)}h", *data))


class TesPilihan(unittest.TestCase):
    def test_dua_belas_gaya_delapan_suara(self):
        self.assertEqual(sorted(tts_libra.GAYA), sorted(GAYA12))
        self.assertEqual(sorted(tts_libra.SUARA), sorted(SUARA8))
        self.assertEqual(tts_libra.GAYA["wry"], "Sinis (menyindir)")
        for g in GAYA12:
            self.assertEqual(tts_libra.cek_pilihan(g, None, None), (g, None, "nina"))
        for s in SUARA8:
            self.assertEqual(tts_libra.cek_pilihan(None, None, s)[2], s)

    def test_tempo_dan_gaya_otomatis(self):
        self.assertEqual(tts_libra.cek_pilihan("calm", "pelan", "jon"), ("calm", "slow", "jon"))
        self.assertEqual(tts_libra.cek_pilihan("calm", "cepat", None)[1], "fast")
        # Libra hanya menerima tempo bersama gaya: tanpa gaya dipakai Hangat
        self.assertEqual(tts_libra.cek_pilihan(None, "pelan", None)[:2], ("warm", "slow"))
        self.assertEqual(tts_libra.cek_pilihan(None, None, None), (None, None, "nina"))

    def test_pilihan_salah_ditolak_bahasa_biasa(self):
        for args, kata in [(("natural", None, None), "gaya 'natural'"), (("warm", "sedang", None), "'pelan' atau 'cepat'"),
                           (("warm", None, "budi"), "suara bawaan 'budi'")]:
            with self.assertRaises(tts.Ditolak) as c:
                tts_libra.cek_pilihan(*args)
            self.assertIn(kata, str(c.exception))
            self.assertNotRegex(str(c.exception), r"(?i)backend|seed|tts\b")


class TesPerangkat(unittest.TestCase):
    ST = {"siap": True, "cpu": True, "gpu": True, "cpu_onnx": True, "alasan": ""}

    def pilih(self, st=None, kosong=3000, env=None):
        with mock.patch.dict(os.environ, env or {}, clear=False):
            os.environ.pop("MOTION_LIBRA_PERANGKAT", None) if not env else None
            return tts_libra.pilih_perangkat(st or self.ST, kosong=lambda: kosong)

    def test_gpu_hanya_bila_cukup_kosong(self):
        self.assertEqual(self.pilih(kosong=3000), "gpu")
        self.assertEqual(self.pilih(kosong=2048), "gpu")
        self.assertEqual(self.pilih(kosong=2047), "cpu")
        self.assertEqual(tts_libra.pilih_perangkat(self.ST, kosong=lambda: None), "cpu")  # tanpa kartu grafis (VPS)

    def test_tanpa_venv_gpu_selalu_cpu(self):
        self.assertEqual(self.pilih({**self.ST, "gpu": False}, kosong=9000), "cpu")

    def test_hanya_gpu_terpasang_tetap_jalan(self):
        self.assertEqual(self.pilih({**self.ST, "cpu": False, "cpu_onnx": False}, kosong=100), "gpu")

    def test_paksa_dan_tidak_terpasang(self):
        self.assertEqual(self.pilih(kosong=9000, env={"MOTION_LIBRA_PERANGKAT": "cpu"}), "cpu")
        self.assertEqual(self.pilih(kosong=0, env={"MOTION_LIBRA_PERANGKAT": "gpu"}), "gpu")
        with self.assertRaises(tts.Ditolak) as c:
            tts_libra.pilih_perangkat({"siap": False, "cpu": False, "gpu": False, "cpu_onnx": False, "alasan": "pembaca Libra belum terpasang di server ini"})
        self.assertIn("belum terpasang", str(c.exception))

    def test_batas_gpu_dari_env(self):
        self.assertEqual(self.pilih(kosong=3000, env={"MOTION_LIBRA_GPU_MIN_MB": "4000"}), "cpu")


def runner_tiruan(d: Path, gagal_gpu: bool = False) -> Path:
    """Pengganti tts_libra_runner.py: tulis WAV, cetak progres, banjiri stderr 300 KB (bukti tidak macet)."""
    f = d / "runner_tiruan.py"
    f.write_text(textwrap.dedent(f'''
        import json, sys, math, struct, wave
        c = json.load(open(sys.argv[1], encoding="utf-8"))
        sys.stderr.write("x" * 100 + " 5it/s\\n" * 0)
        for i in range(3000):
            sys.stderr.write("tqdm " + "y" * 100 + "\\n")
        if {gagal_gpu!r} and c["perangkat"] == "gpu":
            sys.stderr.write("CUDA out of memory\\n"); sys.exit(1)
        json.dump(c, open(sys.argv[1] + ".dilihat", "w"))
        for i, it in enumerate(c["item"]):
            n = 2400
            with wave.open(it["keluar"], "wb") as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000)
                w.writeframes(struct.pack("<%dh" % n, *[int(5000*math.sin(k/10)) for k in range(n)]))
            print(json.dumps({{"kalimat": i+1, "dari": len(c["item"]), "perangkat": c["perangkat"], "dtk_bikin": 1.5, "dtk_suara": 0.1}}), flush=True)
    '''), encoding="utf-8")
    return f


class TesProsesAnak(unittest.TestCase):
    def setUp(self):
        self.d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.d, True)
        self.item = [{"teks": f"Kalimat {i}.", "keluar": str(self.d / f"o{i}.wav"), "suara": "jon", "gaya": "calm", "tempo": "slow"} for i in range(3)]

    def patch(self, st, kosong, gagal_gpu=False):
        r = runner_tiruan(self.d, gagal_gpu)
        L = {"onnx_py": Path(sys.executable), "gpu_py": Path(sys.executable), "model": self.d / "m", "kode": self.d / "k"}
        for p in (mock.patch.object(tts_libra, "RUNNER", r), mock.patch.object(tts_libra, "lokasi", lambda: L),
                  mock.patch.object(tts_libra, "status", lambda: st), mock.patch.object(tts_libra, "gpu_kosong_mb", lambda: kosong)):
            p.start()
            self.addCleanup(p.stop)

    def test_cpu_tidak_macet_walau_stderr_banjir_dan_thread_diteruskan(self):
        self.patch({"siap": True, "cpu": True, "gpu": True, "cpu_onnx": True, "alasan": ""}, kosong=500)
        kabar = []
        r = tts_libra.ucapkan(self.item, 7, 0.3, self.d, 2, kabar.append)
        self.assertEqual(r["perangkat"], "cpu")
        self.assertEqual(r["dtk_bikin"], 4.5)
        self.assertTrue(all(Path(i["keluar"]).exists() for i in self.item))
        self.assertEqual([k["kalimat"] for k in kabar], [1, 2, 3])
        dilihat = json.loads((self.d / "libra_cpu.json.dilihat").read_text(encoding="utf-8")) if (self.d / "libra_cpu.json.dilihat").exists() else None
        self.assertEqual(dilihat["seed"], 7)
        self.assertEqual(dilihat["thread"], 2)
        self.assertEqual(dilihat["item"][0]["gaya"], "calm")

    def test_gpu_gagal_diulang_di_cpu(self):
        self.patch({"siap": True, "cpu": True, "gpu": True, "cpu_onnx": True, "alasan": ""}, kosong=3500, gagal_gpu=True)
        kabar = []
        r = tts_libra.ucapkan(self.item, 0, 0.3, self.d, 2, kabar.append)
        self.assertEqual(r["perangkat"], "cpu")
        self.assertTrue(any("diulang" in str(k.get("info", "")) for k in kabar))
        self.assertTrue((self.d / "libra_cpu.json").exists() and (self.d / "libra_gpu.json").exists())

    def test_gagal_tanpa_cadangan_pesan_sederhana(self):
        self.patch({"siap": True, "cpu": False, "gpu": True, "cpu_onnx": False, "alasan": ""}, kosong=3500, gagal_gpu=True)
        with self.assertRaises(RuntimeError) as c:
            tts_libra.ucapkan(self.item, 0, 0.3, self.d, 2)
        self.assertIn("pembaca Libra gagal", str(c.exception))
        self.assertIn("out of memory", str(c.exception))

    def test_kalimat_tanda_baca_jadi_sunyi_dan_tidak_ke_libra(self):
        import wave
        self.patch({"siap": True, "cpu": True, "gpu": True, "cpu_onnx": True, "alasan": ""}, kosong=500)
        item = [dict(self.item[0]), dict(self.item[1], teks="...", keluar=str(self.d / "sunyi.wav")),
                dict(self.item[2], teks="?!", keluar=str(self.d / "sunyi2.wav"))]
        r = tts_libra.ucapkan(item, 0, 0.3, self.d, 2)
        dilihat = json.loads((self.d / "libra_cpu.json.dilihat").read_text(encoding="utf-8"))
        self.assertEqual([i["teks"] for i in dilihat["item"]], ["Kalimat 0."])
        for n in ("sunyi.wav", "sunyi2.wav"):
            with wave.open(str(self.d / n)) as w:
                self.assertEqual(w.getframerate(), 24000)
                self.assertAlmostEqual(w.getnframes() / 24000, 0.5, places=2)
                self.assertEqual(set(w.readframes(w.getnframes())), {0})
        self.assertEqual(r["dtk_bikin"], 1.5)

    def test_semua_sunyi_tanpa_menjalankan_libra(self):
        self.patch({"siap": True, "cpu": True, "gpu": True, "cpu_onnx": True, "alasan": ""}, kosong=500)
        item = [dict(self.item[0], teks="...")]
        r = tts_libra.ucapkan(item, 0, 0.3, self.d, 2)
        self.assertTrue(Path(item[0]["keluar"]).exists())
        self.assertFalse((self.d / "libra_cpu.json").exists())
        self.assertEqual(r["dtk_bikin"], 0.0)

    def test_pesan_gaya_salah_memakai_label_indonesia(self):
        with self.assertRaises(tts_libra.Ditolak) as c:
            tts_libra.cek_pilihan("jualan", None, None)
        m = str(c.exception)
        self.assertIn("Hangat", m)
        self.assertIn("Sinis (menyindir)", m)
        self.assertNotIn("cheerful", m)

    def test_env_thread(self):
        e = tts_libra.env_anak(2)
        for k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "ORT_NUM_THREADS"):
            self.assertEqual(e[k], "2")
        self.assertEqual(e["HF_HUB_OFFLINE"], "1")

    def test_thread_ikut_pengaturan_beban_server(self):
        # tts.THREAD_AI = MOTION_PEKERJA (bawaan 2), sama dengan pembaca neural lain
        self.assertEqual(tts.THREAD_AI, max(1, min(os.cpu_count() or 2, int(os.environ.get("MOTION_PEKERJA") or 2))))


class TesJob(unittest.TestCase):
    def setUp(self):
        self.d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.d, True)
        self.libra, self.konversi, self.kunci = [], [], []

        def ucapkan_libra(gaya, pace, suara, profil, item, tmp, seed=0):
            self.libra.append({"gaya": gaya, "pace": pace, "suara": suara, "profil": profil, "teks": [t for t, _ in item], "seed": seed})
            for t, p in item:
                nada(p, 0.05 * len(t))
            return {"perangkat": "cpu-onnx", "dtk_bikin": 3.2}
        for p in (mock.patch.object(tts, "ucapkan_libra", ucapkan_libra),
                  mock.patch.object(tts.Owner, "daftar", lambda s: [{"id": f"{s.nama}:x"}]),
                  mock.patch.object(tts, "transkrip_rekaman", lambda *a: []),
                  mock.patch.object(tts_libra, "status", lambda: {"siap": True, "cpu": True, "gpu": False, "cpu_onnx": True, "alasan": ""})):
            p.start()
            self.addCleanup(p.stop)

    def jalan(self, cfg, **job):
        (self.d / "job.json").write_text(json.dumps({"tts": cfg, **job}, ensure_ascii=False), encoding="utf-8")
        k = tts.jalankan(self.d)
        return k, json.loads((self.d / "out" / "tts.json").read_text(encoding="utf-8"))

    def test_suara_bawaan_tanpa_tukar_suara(self):
        for suara in (None, "bawaan", "Bawaan", ""):
            self.libra.clear()
            cfg = {"kalimat": ["Halo kak.", "Ini Loose Pants."], "model": "libra", "gaya": "excited", "libra_suara": "omar", "seed": 5}
            if suara is not None:
                cfg["suara"] = suara
            k, lap = self.jalan(cfg)
            self.assertEqual(k, 0, lap)
            self.assertEqual(self.libra[0]["profil"], None)  # tidak ada konversi Applio
            self.assertEqual((self.libra[0]["gaya"], self.libra[0]["pace"], self.libra[0]["suara"], self.libra[0]["seed"]), ("excited", None, "omar", 5))
            self.assertEqual((lap["model"], lap["backend"], lap["suara"], lap["tukar_suara"], lap["libra_suara"]), ("libra", "libra", "libra:omar", False, "omar"))
            self.assertEqual((lap["perangkat"], lap["dtk_bikin"], lap["kata_perkiraan"]), ("cpu-onnx", 3.2, True))
            self.assertEqual(len(lap["file"]), 2)
            self.assertTrue(lap["file"][0]["kata"])
            self.assertTrue((self.d / "out" / "vo" / "gabungan.wav").exists())

    def test_tukar_ke_profil(self):
        for s, profil in (("grace:Suara Grace", "grace"), ("owner", "owner"), ("julia", "julia")):
            self.libra.clear()
            k, lap = self.jalan({"kalimat": ["Halo kak."], "model": "libra", "gaya": "warm", "suara": s})
            self.assertEqual(k, 0, lap)
            self.assertEqual(self.libra[0]["profil"], profil)
            self.assertTrue(lap["tukar_suara"])
            self.assertEqual(lap["backend"], profil)

    def test_tempo_dan_gaya_otomatis(self):
        k, lap = self.jalan({"kalimat": ["Halo kak."], "model": "libra", "tempo": "pelan"})
        self.assertEqual(k, 0, lap)
        self.assertEqual((self.libra[0]["gaya"], self.libra[0]["pace"]), ("warm", "slow"))
        self.assertTrue(lap["gaya_otomatis"])
        k, lap = self.jalan({"kalimat": ["Halo kak."], "model": "libra", "gaya": "calm", "tempo": "cepat"})
        self.assertEqual((self.libra[-1]["gaya"], self.libra[-1]["pace"]), ("calm", "fast"))
        self.assertNotIn("gaya_otomatis", lap)

    def test_semua_dua_belas_gaya_lolos(self):
        for g in GAYA12:
            k, lap = self.jalan({"kalimat": ["Halo."], "model": "libra", "gaya": g})
            self.assertEqual(k, 0, (g, lap))
            self.assertEqual(lap["gaya"], g)

    def test_gaya_per_model(self):
        for cfg in ({"model": "libra", "gaya": "jualan"}, {"model": "libra", "gaya": "heboh", "suara": "grace"}):
            k, lap = self.jalan({"kalimat": ["Halo."], **cfg})
            self.assertEqual(k, 2)
            self.assertIn("tidak ada di pembaca Libra", lap["alasan"])
        k, lap = self.jalan({"kalimat": ["Halo."], "model": "chatterbox", "gaya": "warm", "suara": "grace:x"})
        self.assertEqual(k, 2)
        self.assertIn("gaya 'warm' tidak dikenal", lap["alasan"])

    def test_suara_windows_ditolak_untuk_libra(self):
        k, lap = self.jalan({"kalimat": ["Halo."], "model": "libra", "suara": "windows:Andika"})
        self.assertEqual(k, 2)
        self.assertIn("suara bawaan", lap["alasan"])
        self.assertEqual(self.libra, [])

    def test_profil_belum_siap(self):
        with mock.patch.object(tts.Owner, "daftar", lambda s: []):
            k, lap = self.jalan({"kalimat": ["Halo."], "model": "libra", "suara": "grace"})
        self.assertEqual(k, 2)
        self.assertIn("belum siap", lap["alasan"])

    def test_belum_terpasang(self):
        with mock.patch.object(tts_libra, "status", lambda: {"siap": False, "cpu": False, "gpu": False, "cpu_onnx": False, "alasan": "x"}):
            k, lap = self.jalan({"kalimat": ["Halo."], "model": "libra"})
        self.assertEqual(k, 2)
        self.assertEqual(lap["alasan"], "pembaca Libra belum terpasang di server ini")

    def test_batas_kalimat(self):
        k, lap = self.jalan({"kalimat": [f"Kalimat {i}." for i in range(26)], "model": "libra"})
        self.assertEqual(k, 2)
        self.assertIn("maksimal 25", lap["alasan"])

    def test_angka_kamus_seed_dan_tulisan_asli_sama_seperti_pembaca_lain(self):
        k, lap = self.jalan({"kalimat": ["Harga Rp 89.000 ukuran XL dari Aysilla."], "model": "libra", "pelafalan": {"Aysilla": "Ai sila"}})
        self.assertEqual(k, 0, lap)
        ucap = self.libra[0]["teks"][0]
        self.assertIn("ribu", ucap)
        self.assertIn("Ai sila", ucap)
        self.assertNotIn("89", ucap)
        self.assertEqual(lap["file"][0]["teks"], "Harga Rp 89.000 ukuran XL dari Aysilla.")  # tulisan asli untuk subtitle
        self.assertIn("Aysilla.", [w["teks"] for w in lap["file"][0]["kata"]])
        # kamus Brand Kit
        (self.d / "brand_kit.json").write_text(json.dumps({"teks": {"pelafalan": {"Loose": "Lus"}}}), encoding="utf-8")
        self.jalan({"kalimat": ["Loose Pants."], "model": "libra"})
        self.assertEqual(self.libra[-1]["teks"][0], "Lus Pants.")

    def test_kecepatan_dan_bagian_dan_seed(self):
        k, lap = self.jalan({"kalimat": ["Halo kak, apa kabar semuanya."], "model": "libra", "kecepatan": 1.25, "bagian": True, "seed": 9})
        self.assertEqual(k, 0, lap)
        self.assertTrue(lap["bagian"])
        self.assertEqual(self.libra[0]["seed"], 9)
        self.assertEqual(lap["kecepatan"], 1.25)

    def test_hanya_tulis_dan_ubah_suara_tidak_berubah(self):
        k, lap = self.jalan({"hanya_tulis": True, "audio": "$media:x", "model": "libra"}, sumber=[])
        self.assertIn(k, (0, 2))
        self.assertEqual(self.libra, [])  # Libra tidak dipakai untuk ubah suara / tulis

    def test_daftar_memuat_pilihan_libra(self):
        k, lap = self.jalan({"daftar_suara": True})
        self.assertEqual(k, 0)
        L = lap["libra"]
        self.assertEqual([g["id"] for g in L["gaya"]], list(tts_libra.GAYA))
        self.assertEqual(len(L["gaya"]), 12)
        self.assertEqual(sorted(s["id"] for s in L["suara"]), sorted(SUARA8))
        self.assertEqual(L["bawaan"], "nina")
        self.assertEqual([t["id"] for t in L["tempo"]], ["pelan", "cepat"])
        self.assertIn("libra", [m["id"] for m in lap["model"]])
        self.assertEqual([m["id"] for m in lap["model"]][:3], ["andika", "chatterbox", "zonos"])


class TesUcapkanLibra(unittest.TestCase):
    def setUp(self):
        self.d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.d, True)
        self.urut = []
        import beban

        @contextlib.contextmanager
        def kunci(nama, *a, **k):
            self.urut.append(("kunci_masuk", nama))
            yield
            self.urut.append(("kunci_keluar", nama))

        def ucapkan(item, seed, jeda, tmp, thread, kabar=None):
            self.urut.append(("libra", seed, thread, [i["gaya"] for i in item]))
            for i in item:
                nada(Path(i["keluar"]), 0.2)
            kabar({"kalimat": 1, "dari": 1, "perangkat": "cpu-onnx"})
            return {"perangkat": "cpu-onnx", "dtk_bikin": 1.0}
        for p in (mock.patch.object(beban, "kunci_ai", kunci), mock.patch.object(beban, "tunggu_ram", lambda *a, **k: None),
                  mock.patch.object(tts_libra, "ucapkan", ucapkan)):
            p.start()
            self.addCleanup(p.stop)
        self.item = [("Halo.", self.d / "a.wav")]

    def test_di_bawah_kunci_ai_dan_salin_tanpa_konversi(self):
        with mock.patch("suara_profil.jalan_mesin") as jm:
            r = tts.ucapkan_libra("warm", None, "nina", None, self.item, self.d, 3)
        jm.assert_not_called()
        self.assertEqual(self.urut, [("kunci_masuk", "tts_libra"), ("libra", 3, tts.THREAD_AI, ["warm"]), ("kunci_keluar", "tts_libra")])
        self.assertTrue((self.d / "a.wav").exists())
        self.assertEqual(r["perangkat"], "cpu-onnx")

    def test_konversi_applio_sesudah_kunci_dilepas(self):
        def ubah(perintah, isi, rentang=(0, 100)):
            self.urut.append(("ubah", perintah, rentang))
            for m, k in zip(isi["masuk"], isi["keluar"]):
                shutil.copy2(m, k)
            return {}
        with mock.patch("suara_profil.jalan_mesin", ubah), mock.patch("suara_profil.folder_profil", lambda p: self.d / p):
            tts.ucapkan_libra("warm", None, "nina", "grace", self.item, self.d, 0)
        self.assertEqual([u[0] for u in self.urut], ["kunci_masuk", "libra", "kunci_keluar", "ubah"])  # tidak bersarang: tak buntu
        self.assertEqual(self.urut[-1][1], "ubah")
        self.assertTrue((self.d / "a.wav").exists())


@unittest.skipUnless(os.environ.get("MOTION_LIBRA_UJI_NYATA"), "uji nyata: set MOTION_LIBRA_UJI_NYATA=cpu|gpu")
class TesNyata(unittest.TestCase):
    """Satu kalimat pendek lewat model sungguhan. Keluaran ke MOTION_LIBRA_UJI_KELUAR."""

    def test_nyata(self):
        dev = os.environ["MOTION_LIBRA_UJI_NYATA"]
        keluar = Path(os.environ.get("MOTION_LIBRA_UJI_KELUAR") or tempfile.mkdtemp())
        keluar.mkdir(parents=True, exist_ok=True)
        with mock.patch.dict(os.environ, {"MOTION_LIBRA_PERANGKAT": dev}):
            d = keluar / f"job_{dev}"
            d.mkdir(exist_ok=True)
            (d / "job.json").write_text(json.dumps({"tts": {"kalimat": ["Halo kak, celana ini adem banget dan harganya Rp 89.000."],
                                                           "model": "libra", "gaya": "cheerful", "libra_suara": "nina"}}), encoding="utf-8")
            self.assertEqual(tts.jalankan(d), 0)
        lap = json.loads((d / "out" / "tts.json").read_text(encoding="utf-8"))
        print("\nUJI NYATA", dev, {k: lap[k] for k in ("perangkat", "dtk_bikin", "total_durasi")})
        self.assertGreater(lap["total_durasi"], 2)
        self.assertTrue(lap["perangkat"].startswith("gpu" if dev == "gpu" else "cpu"))


if __name__ == "__main__":
    unittest.main()
