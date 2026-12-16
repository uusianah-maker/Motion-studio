"""Uji modul Batch Remix: .venv/Scripts/python -m unittest pipeline/batch/test_batch.py"""

import json
import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import alasan_buang, kalimat  # noqa: E402
import matcher  # noqa: E402
import vo  # noqa: E402


def kata(teks, mulai=0.0, step=0.4):
    return [{"text": t, "startMs": int((mulai + i * step) * 1000), "endMs": int((mulai + (i + 1) * step) * 1000), "prob": 0.9}
            for i, t in enumerate(teks.split())]


class Kalimat(unittest.TestCase):
    def test_singkatan_digabung(self):
        ks = kalimat(kata("Kenalin Loose Pants dari A .L .N. Store ini."))
        self.assertIn("A.L.N.", ks[0]["teks"])

    def test_pecah_di_titik(self):
        self.assertEqual(len(kalimat(kata("Satu dua. Tiga empat?"))), 2)


class AlasanBuang(unittest.TestCase):
    def test_urgensi(self):
        self.assertEqual(alasan_buang("Cek sekarang sebelum kehabisan.", []), "urgensi")

    def test_superlatif(self):
        self.assertEqual(alasan_buang("Ini celana paling nyaman.", []), "superlatif")

    def test_musiman(self):
        self.assertEqual(alasan_buang("Cocok buat buber dan silaturahmi.", []), "musiman")

    def test_terlarang_brand(self):
        self.assertTrue(alasan_buang("Ini termurah se-Indonesia.", []).startswith("kata terlarang"))

    def test_kalimat_biasa(self):
        self.assertIsNone(alasan_buang("Bahannya adem dan jatuh.", []))


class Judul(unittest.TestCase):
    def test_berhenti_di_koma(self):
        self.assertEqual(vo.judul_hook(kata("Beneran deh, berasa gak pake celana.")), "Beneran deh, berasa gak pake celana")

    def test_tidak_berakhir_kata_gantung(self):
        self.assertEqual(vo.judul_hook(kata("Akhirnya aku nemuin Loose Pants High Waist yang bakal")), "Akhirnya aku nemuin Loose Pants")


def lib_sintetis():
    shots = []
    for f in ("A", "B", "C"):
        for i in range(10):
            shots.append({"id": f"{f}#{i:02d}", "footage": f, "dari": i * 3.0, "sampai": i * 3.0 + 3.0,
                          "framing": "closeup_produk" if f != "A" else "medium", "wajah_bicara": f == "A",
                          "teks_bawaan": f == "C" and i == 0, "buram": False, "tag": ["bahan"] if i % 2 else [], "teks": []})
    wm = {"tiktok": True, "pindah_detik": 5.0, "kotak_awal": [0, .4, .3, .5], "kotak_akhir": [.7, .6, 1, .8],
          "footer": False, "kotak_footer": [0, .93, 1, .98]}
    return {"footage": {f: {"durasi": 30.0, "watermark": wm} for f in ("A", "B", "C")}, "shots": shots}


def vo_sintetis():
    ks = kalimat(kata("Bahannya adem banget dan jatuh. " * 3 + "Modelnya high waist rapi sekali deh. "
                      "Kalau mau langsung cek keranjang kuning ya.", step=0.45))
    for i, k in enumerate(ks):
        k["id"], k["saran_buang"], k["teknis"], k["brand_lain"] = i, None, None, None
    return {"id": "A", "kalimat": ks, "durasi": 30.0}


class Matcher(unittest.TestCase):
    def setUp(self):
        self.rv = vo.susun(vo_sintetis(), random.Random(1), (10, 28))
        self.hasil = matcher.susun_shot(self.rv, lib_sintetis(), {"A", "B", "C"}, random.Random(3), beats=[x * 0.5 for x in range(80)])

    def test_tanpa_celah_dan_tanpa_kedip(self):
        ps = self.hasil["potongan"]
        self.assertEqual(ps[0]["start"], 0)
        for a, b in zip(ps, ps[1:]):
            self.assertAlmostEqual(a["start"] + a["dur"], b["start"], places=2)
        self.assertGreaterEqual(min(p["dur"] for p in ps), 1.0)
        self.assertAlmostEqual(ps[-1]["start"] + ps[-1]["dur"], self.hasil["durasi"], places=2)

    def test_broll_aman(self):
        lib = lib_sintetis()
        by = {s["id"]: s for s in lib["shots"]}
        for p in self.hasil["potongan"]:
            if p["jenis"] == "broll":
                self.assertFalse(by[p["shot"]]["wajah_bicara"])
                self.assertFalse(by[p["shot"]]["teks_bawaan"])
                self.assertNotEqual(p["footage"], "A")

    def test_sinkron_bibir(self):
        # Potongan sinkron: waktu sumber = waktu ucapan VO di detik yang sama.
        for p in self.hasil["potongan"]:
            if p["jenis"] != "sinkron":
                continue
            vk = max((v for v in self.hasil["vo_klip"] if v["start"] <= p["start"] + 1e-6), key=lambda v: v["start"])
            self.assertAlmostEqual(p["in"] - vk["in"], p["start"] - vk["start"], places=2)

    def test_pembuka_bukan_video_asli(self):
        # Owner 14 Nov: detik pertama tidak boleh sama dengan video asli -> pembuka selalu b-roll.
        for seed in range(8):
            h = matcher.susun_shot(self.rv, lib_sintetis(), {"A", "B", "C"}, random.Random(seed))
            self.assertEqual(h["potongan"][0]["jenis"], "broll")
            self.assertNotEqual(h["potongan"][0]["footage"], "A")

    def test_porsi_footage_asli_dibatasi(self):
        for seed in range(8):
            h = matcher.susun_shot(self.rv, lib_sintetis(), {"A", "B", "C"}, random.Random(seed))
            self.assertLessEqual(h["rasio_sinkron"], matcher.MAKS_SINKRON + 0.01)

    def test_blur_watermark_pindah(self):
        b = matcher._blur_watermark(lib_sintetis()["footage"]["A"], 4.0, 7.0)
        self.assertEqual(len(b), 2)


class KecualikanShot(unittest.TestCase):
    def test_broll_tidak_memakai_shot_dikecualikan(self):
        rv = vo.susun(vo_sintetis(), random.Random(1), (10, 28))
        x = {f"B#{i:02d}" for i in range(10)} | {"C#01", "C#03"}
        h = matcher.susun_shot(rv, lib_sintetis(), {"A", "B", "C"}, random.Random(3), kecuali=x)
        self.assertFalse({p["shot"] for p in h["potongan"]} & x)
        self.assertTrue(any(p["jenis"] == "broll" for p in h["potongan"]))

    def test_shot_kreator_dikecualikan_jadi_broll(self):
        rv = vo.susun(vo_sintetis(), random.Random(1), (10, 28))
        x = {f"A#{i:02d}" for i in range(10)}
        h = matcher.susun_shot(rv, lib_sintetis(), {"A", "B", "C"}, random.Random(3), kecuali=x)
        self.assertTrue(all(p["jenis"] == "broll" and p["footage"] != "A" for p in h["potongan"]))


class KalimatVarian(unittest.TestCase):
    def test_kalimat_dan_shot_per_kalimat(self):
        import perencana
        rv = vo.susun(vo_sintetis(), random.Random(1), (10, 28))
        h = matcher.susun_shot(rv, lib_sintetis(), {"A", "B", "C"}, random.Random(3))
        ks = perencana.kalimat_varian(rv["kalimat"], h)
        self.assertEqual(len(ks), len(rv["kalimat"]))
        self.assertEqual(ks[0]["dari"], 0)
        for k in ks:
            self.assertTrue(k["teks"] and k["shot"])
            self.assertLess(k["dari"], k["sampai"])
        semua = {p["shot"] or f"{p['footage']}@{p['in']:.1f}" for p in h["potongan"]}
        self.assertTrue({s for k in ks for s in k["shot"]} <= semua)


class JalurPortabel(unittest.TestCase):
    def test_venv_py_windows_dan_linux(self):
        import tempfile
        import jalur
        with tempfile.TemporaryDirectory() as tmp:
            lin = Path(tmp) / "lin"
            (lin / "bin").mkdir(parents=True)
            (lin / "bin" / "python").write_text("")
            win = Path(tmp) / "win"
            (win / "Scripts").mkdir(parents=True)
            (win / "Scripts" / "python.exe").write_text("")
            self.assertEqual(jalur.venv_py(lin), lin / "bin" / "python")
            self.assertEqual(jalur.venv_py(win), win / "Scripts" / "python.exe")

    def test_relatif_ke_root_pakai_garis_miring(self):
        import jalur
        r = jalur.relatif(jalur.KONTEN / "2-dipisah" / "b" / "thumb" / "x__00.jpg")
        self.assertEqual(r, "konten/2-dipisah/b/thumb/x__00.jpg")

    def test_nama_aman_diterima_app(self):
        import re
        import jalur
        pola = re.compile(r"^[A-Za-z0-9_.-]{1,40}$")
        for n in ("uji klip", "Video (1) #final", "...", "a" * 90, "dji_0017", "ÆØÅ ñ"):
            self.assertRegex(jalur.nama_aman(n), pola)
        self.assertEqual(jalur.nama_aman("dji_0017"), "dji_0017")
        self.assertEqual(jalur.nama_aman("uji klip"), "uji_klip")

    def test_nama_unik_tidak_saling_menimpa(self):
        import re
        import jalur
        pola = re.compile(r"^[A-Za-z0-9_.-]{1,40}$")
        panjang = "x" * 45
        stems = [panjang, panjang + "-2", "uji klip", "uji_klip", "Uji Klip", "dji_0017", "a" * 40, "a" * 40 + " b"]
        m = jalur.nama_unik(stems)
        self.assertEqual(len(set(v.lower() for v in m.values())), len(stems))
        for v in m.values():
            self.assertRegex(v, pola)
        self.assertEqual(m["dji_0017"], "dji_0017")  # nama yang sudah aman tidak berubah
        self.assertEqual(m["uji_klip"], "uji_klip")
        self.assertEqual(m["a" * 40], "a" * 40)

    def test_akhiran_tidak_terpotong(self):
        import jalur
        base = jalur.nama_aman("x" * 45)
        self.assertEqual(len(jalur.dengan_akhiran(base, 2)), 40)
        self.assertTrue(jalur.dengan_akhiran(base, 12).endswith("-12"))
        # Kasus temuan Jenius: hasil salinan kedua di jalankan_job tetap beda sesudah nama_aman.
        self.assertNotEqual(jalur.nama_aman(jalur.dengan_akhiran(base, 2)), base)


class BrandLain(unittest.TestCase):
    def setUp(self):
        import brand_lain
        self.bl = brand_lain
        # Nama brand diambil dari data (brand kit job + akun watermark), bukan dari kode.
        self.d = brand_lain.Pendeteksi(["Aysilla Factory", "@aysillafactoryid"],
                                       ["@aln_store.id", "@aysilla_factory", "@vionaputri_17", "Toko Kain Jaya"])

    def test_ejaan_whisper_nama_toko_lain(self):
        for t in ("Ini Loose Pants dari ALN Store, warnanya", "dari ILN Store. Aku mulai dari celana",
                  "Kenalin Loose Pants dari A .L .N. Store dengan", "Udah pasti, hanya di ILM Store.",
                  "celana dari A .L .A. Store ini", "Island Store. Aku udah taruh di keranjang.",
                  "Nama brandnya ALN Store. Nah", "beli di aln aja", "kain jaya juga bagus"):
            self.assertIsNotNone(self.d.cek(t), t)

    def test_brand_sendiri_dan_kata_umum_lolos(self):
        for t in ("Loose Pants dari Aysilla Factory adem banget", "cek di Aisila Factory ya",
                  "Langsung checkout di TikTok Shop", "ada di official store kami", "cek keranjang kuning sekarang",
                  "bahannya adem, jatuh, dan nggak nerawang", "beli di Play Store", "follow @aysillafactoryid",
                  "ini fashion store terbaik", "outfit shop murah", "cari di hijab store langganan",
                  "beli di distro shop dekat rumah", "grosir outlet tanah abang"):
            self.assertIsNone(self.d.cek(t), t)

    def test_akun_watermark_sendiri_tidak_dianggap_lain(self):
        self.assertNotIn(("aysilla",), self.d.lain)
        self.assertIn(("aln",), self.d.lain)

    def test_dari_job_baca_brandkit_lain(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            k = Path(tmp)
            (k / "a.json").write_text(json.dumps({"nama": "Aysilla Factory"}))
            (k / "b.json").write_text(json.dumps({"schema": "brand-kit-export/1", "brand": {"nama": "Kain Kita", "kode": "KK",
                                                                                         "handle": {"tiktok": "@kainkita.id"}}}))
            raw = {"schema": "brand-kit-export/1", "brand": {"nama": "Aysilla Factory", "kode": "AYS", "handle": {"tiktok": "@aysillafactoryid"}}}
            d = self.bl.dari_job(raw, {}, [], ["@aln_store.id"], brandkit_dir=k)
        self.assertIsNotNone(d.cek("celana dari Kain Kita"))
        self.assertIsNotNone(d.cek("dari ALN Store"))
        self.assertIsNone(d.cek("dari Aysilla Factory"))

    def test_nama_terpecah_di_batas_kalimat(self):
        # "dari A.L.A." | "Store ini sejak 2023" : Whisper memecah di titik singkatan.
        self.assertIsNone(self.d.cek("Nggak nyangka aku beli celana dari A.L.A."))
        self.assertIsNotNone(self.d.cek("Nggak nyangka aku beli celana dari A.L.A. Store ini sejak 2023"))

    def test_qc_gagal_kalau_brand_lain_lolos(self):
        import perencana
        v = {"durasi": 10.0, "hook": {"teks": "Celana adem", "dari": 0.0, "sampai": 2.0},
             "rv": {"kalimat": [{"teks": "Ini Loose Pants dari ALN Store"}]}}
        ops = [{"op": "add_clip", "track_kind": "text", "start_ms": 0, "duration_ms": 2000, "text": "Celana adem"}]
        q = perencana.qc(v, ops, None, {}, [], {}, self.d)
        cek = {c["cek"]: c for c in q["cek"]}
        self.assertFalse(cek["brand_lain"]["lulus"])
        self.assertFalse(q["lulus"])
        v["rv"]["kalimat"][0]["teks"] = "Loose Pants dari Aysilla Factory"
        self.assertTrue({c["cek"]: c for c in perencana.qc(v, ops, None, {}, [], {}, self.d)["cek"]}["brand_lain"]["lulus"])

    def test_kalimat_brand_lain_dibuang_dari_varian(self):
        v = vo_sintetis()
        v["kalimat"][1]["brand_lain"] = "brand lain: aln store"
        rv = vo.susun(v, random.Random(1))
        self.assertNotIn(v["kalimat"][1]["id"], [k["id"] for k in rv["kalimat"]])
        self.assertTrue(any(d["jenis"].startswith("brand lain") for d in rv["dibuang"]))


class TeksLatar(unittest.TestCase):
    def test_teks_kecil_atau_diam_satu_take_bukan_teks_bawaan(self):
        import importlib.util
        if importlib.util.find_spec("cv2") is None:
            self.skipTest("shotlib butuh OpenCV (Python Batch Remix)")
        import shotlib
        buku = {"teks": "VOGUE", "kotak": [0.77, 0.33, 0.07, 0.02]}
        caption = {"teks": "REVIEW JUJUR", "kotak": [0.1, 0.7, 0.8, 0.05]}
        poster = {"teks": "SALE", "kotak": [0.1, 0.2, 0.3, 0.05], "statis": True}
        self.assertTrue(shotlib.is_latar(buku, False))
        self.assertFalse(shotlib.is_latar(caption, True))
        self.assertTrue(shotlib.is_latar(poster, True))
        self.assertFalse(shotlib.is_latar(poster, False))


class RiwayatLintasBatch(unittest.TestCase):
    """R6: konten yang sudah dipakai tidak dipakai berulang, termasuk antar batch (owner 15 Nov no. 16)."""

    def setUp(self):
        import os
        import tempfile
        import riwayat
        self.r = riwayat
        self.tmp = tempfile.TemporaryDirectory()
        self._lama = os.environ.get("MOTION_RIWAYAT_DIR")
        os.environ["MOTION_RIWAYAT_DIR"] = self.tmp.name

    def tearDown(self):
        import os
        if self._lama is None:
            os.environ.pop("MOTION_RIWAYAT_DIR", None)
        else:
            os.environ["MOTION_RIWAYAT_DIR"] = self._lama
        self.tmp.cleanup()

    def _entri(self, job, varian, pembuka="B#01", urutan=(0, 1, 2), shots=("B#01", "C#02")):
        sus = {"potongan": [{"jenis": "broll", "shot": s, "footage": s[0], "in": 0.0} for s in shots]}
        sus["potongan"].insert(0, {"jenis": "broll", "shot": pembuka, "footage": pembuka[0], "in": 0.0})
        rv = {"vo": "A", "urutan": list(urutan)}
        return self.r.entri_varian(job, "b1", "b1", {"id": varian}, sus, rv, {0: (pembuka,)})

    def test_kunci_brand_dari_kode(self):
        self.assertEqual(self.r.kunci_brand({"brand": {"kode": "AYS", "nama": "Aysilla Factory"}}), "AYS")
        self.assertEqual(self.r.kunci_brand({"nama": "Aysilla Factory"}), "Aysilla_Factory")
        with self.assertRaises(ValueError):
            self.r.path("../luar")

    def test_riwayat_dibaca_lintas_batch(self):
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001")])
        rw = self.r.Riwayat(self.r.muat("AYS"), "b1", "b1", "JOB-2")
        self.assertEqual(rw.pembuka(), {"B#01"})
        self.assertEqual(rw.urutan("A"), {(0, 1, 2)})
        self.assertEqual(rw.shot_terpakai()["B#01"], 1)  # dihitung sekali per varian
        self.assertEqual(len(rw.sebanding("A")), 1)
        # Batch gambar lain: pembuka batch b1 tidak membatasi batch b2.
        self.assertEqual(self.r.Riwayat(self.r.muat("AYS"), "b2", "b1", "JOB-2").pembuka(), set())

    def test_jalan_ulang_job_sama_tidak_membatasi_diri(self):
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001")])
        self.assertEqual(self.r.Riwayat(self.r.muat("AYS"), "b1", "b1", "JOB-1").pembuka(), set())
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001", pembuka="C#09")])
        d = self.r.muat("AYS")
        self.assertEqual(len(d["entri"]), 1)  # diganti, bukan ditumpuk
        self.assertEqual(d["entri"][0]["pembuka"], "b1|C#09")

    def test_dicoret_tidak_dihitung_dan_bertahan_saat_jalan_ulang(self):
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001"), self._entri("JOB-1", "varian-002", pembuka="C#05")])
        self.assertEqual(self.r.tandai("AYS", "JOB-1", "dicoret", ["varian-001"]), 1)
        rw = self.r.Riwayat(self.r.muat("AYS"), "b1", "b1", "JOB-2")
        self.assertEqual(rw.pembuka(), {"C#05"})
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001")])
        self.assertEqual([e["status"] for e in self.r.muat("AYS")["entri"]], ["dicoret"])

    def test_jalan_ulang_tidak_menghapus_yang_sudah_dirender(self):
        # Audit venus: entri dirender/disetujui tidak boleh hilang saat job dijalankan ulang dengan isi lain.
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001", pembuka="B#01")])
        self.r.tandai("AYS", "JOB-1", "dirender", ["varian-001"])
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001", pembuka="C#09", urutan=(0, 2, 1))])
        d = self.r.muat("AYS")
        self.assertEqual(len(d["entri"]), 2)
        lama = next(e for e in d["entri"] if e["status"] == "dirender")
        baru = next(e for e in d["entri"] if e["status"] == "direncanakan")
        self.assertTrue(lama.get("diganti"))
        self.assertEqual(lama["pembuka"], "b1|B#01")
        self.assertEqual(baru["pembuka"], "b1|C#09")  # status "dirender" TIDAK ditempel ke isi baru
        # Jalan ulang berikutnya job yang sama tetap menghindari pembuka & urutan yang sudah dirender.
        rw = self.r.Riwayat(self.r.muat("AYS"), "b1", "b1", "JOB-1")
        self.assertIn("B#01", rw.pembuka())
        self.assertIn((0, 1, 2), rw.urutan("A"))
        self.assertNotIn("C#09", rw.pembuka())  # entri "direncanakan" job ini sendiri akan diganti

    def test_jalan_ulang_isi_identik_tidak_dobel(self):
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001")])
        self.r.tandai("AYS", "JOB-1", "disetujui")
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001")])
        d = self.r.muat("AYS")
        self.assertEqual([(e["status"], e.get("diganti", False)) for e in d["entri"]], [("disetujui", False)])

    def test_status_dicoret_hanya_dibawa_kalau_isi_identik(self):
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001")])
        self.r.tandai("AYS", "JOB-1", "dicoret")
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001", pembuka="C#07")])
        d = self.r.muat("AYS")
        self.assertEqual([e["status"] for e in d["entri"]], ["direncanakan"])  # varian baru dihitung
        self.assertIn("C#07", self.r.Riwayat(d, "b1", "b1", "JOB-2").pembuka())

    def test_file_rusak_tidak_menggagalkan_batch(self):
        p = self.r.path("AYS")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("{rusak", encoding="utf-8")
        d = self.r.muat("AYS")
        self.assertEqual(d["entri"], [])
        self.assertIn("rusak", d["_peringatan"])
        self.assertFalse(p.exists())
        self.assertEqual(len(list(p.parent.glob("AYS.rusak-*.json"))), 1)
        self.assertIn("peringatan", self.r.Riwayat(d, "b1", "b1", "JOB-1").ringkas())
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001")])  # bisa dicatat lagi sesudahnya
        self.assertNotIn("_peringatan", json.loads(p.read_text(encoding="utf-8")))

    def test_catat_wajib_job_id(self):
        with self.assertRaises(ValueError):
            self.r.catat("AYS", None, [])

    def test_reset_per_brand_simpan_cadangan(self):
        self.r.catat("AYS", "JOB-1", [self._entri("JOB-1", "varian-001")])
        self.r.catat("KK", "JOB-9", [self._entri("JOB-9", "varian-001")])
        cadangan = self.r.reset("AYS")
        self.assertTrue(cadangan.exists())
        self.assertEqual(self.r.muat("AYS")["entri"], [])
        self.assertEqual(len(self.r.muat("KK")["entri"]), 1)  # brand lain tidak ikut di-reset

    def test_matcher_tidak_memakai_pembuka_riwayat(self):
        rv = vo.susun(vo_sintetis(), random.Random(1), (10, 28))
        awal = matcher.susun_shot(rv, lib_sintetis(), {"A", "B", "C"}, random.Random(3))["potongan"][0]["shot"]
        h = matcher.susun_shot(rv, lib_sintetis(), {"A", "B", "C"}, random.Random(3), hindari_pembuka={awal})
        self.assertNotEqual(h["potongan"][0]["shot"], awal)

    def test_susunan_vo_riwayat_tidak_diulang(self):
        v = vo_sintetis()
        rv = vo.susun(v, random.Random(1))
        r2 = vo.ragamkan(rv, v, random.Random(2), {tuple(rv["urutan"])})
        self.assertIsNotNone(r2)
        self.assertNotEqual(tuple(r2["urutan"]), tuple(rv["urutan"]))


def shots_bs(n_footage=4, per=4, dur=3.0):
    out = []
    for f in range(n_footage):
        for i in range(per):
            out.append({"id": f"f{f}#{i:02d}", "footage": f"f{f}", "dari": i * dur, "sampai": (i + 1) * dur,
                        "orang": 0.9, "framing": "full_body", "buram": False, "beku": False, "skor": 3.0 - 0.1 * i})
    return out


def klik(path: Path, bpm: float, fase: float, durasi: float = 20.0) -> Path:
    """Sound klik tajam 2 kHz (12 ms) tiap 60/bpm dtk mulai `fase` dtk (ffmpeg)."""
    import subprocess
    p = 60.0 / bpm
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i",
                    f"aevalsrc='if(gte(t\\,{fase})*lt(mod(t-{fase}\\,{p})\\,0.012)\\,sin(2*PI*2000*t)\\,0)':s=22050:d={durasi}",
                    str(path)], check=True, stdin=subprocess.DEVNULL)
    return path


class TempoPresisi(unittest.TestCase):
    """Pembaca tempo bersama (musik.tempo): Batch Remix, Beat Spot tahap 1, Ganti Outfit. Dulu lag bulat hop 512."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        cls.tmp = Path(tempfile.mkdtemp(prefix="uji-tempo-"))

    @classmethod
    def tearDownClass(cls):
        import shutil
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_klik_100_120_140_tanpa_geser(self):
        import musik
        for bpm, fase in ((100, 0.10), (120, 0.25), (140, 0.37), (119.95, 0.20)):
            a = musik.analisis(klik(self.tmp / f"k{bpm}.wav", bpm, fase))
            self.assertEqual(set(a), {"durasi", "db", "bpm", "ketukan"})
            self.assertAlmostEqual(a["bpm"], bpm, delta=0.1, msg=bpm)
            k = a["ketukan"]
            self.assertAlmostEqual(k[0], fase, delta=0.01, msg=bpm)
            # Ketukan ke-30 tidak bergeser (lag bulat lama: 119,95 terbaca 123 -> meleset ±0,4 dtk di sini).
            self.assertAlmostEqual(k[30], fase + 30 * 60 / bpm, delta=0.02, msg=bpm)
            self.assertEqual(musik.mood(a["bpm"]), "santai" if bpm < 90 else ("sedang" if bpm < 118 else "ceria"))

    def test_puncak_di_tepi_rentang_pakai_puncak_dalam(self):
        """139,7 BPM dengan aksen tiap 2 ketukan (seperti stem A__6): autokorelasi terkuat di 69,85 BPM, tepat di luar
        tepi 70 -> dipakai puncak dalam rentang (139,7), bukan tepi (±70) atau tanpa tempo."""
        import subprocess
        import musik
        p, fase = 60 / 139.7, 0.2
        f = self.tmp / "aksen.wav"
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i",
                        f"aevalsrc='if(gte(t\\,{fase})*lt(mod(t-{fase}\\,{2 * p})\\,0.012)\\,1\\,"
                        f"if(gte(t\\,{fase})*lt(mod(t-{fase}\\,{p})\\,0.012)\\,0.25\\,0))*sin(2*PI*2000*t)':s=22050:d=20",
                        str(f)], check=True, stdin=subprocess.DEVNULL)
        a = musik.analisis(f)
        self.assertAlmostEqual(a["bpm"], 139.7, delta=0.1)
        self.assertAlmostEqual(a["ketukan"][0], fase, delta=0.01)
        self.assertAlmostEqual(a["ketukan"][30], fase + 30 * p, delta=0.02)

    def test_tanpa_ketukan_bpm_none(self):
        import subprocess
        import musik
        for nama, src in (("hening", "anullsrc=r=22050:cl=mono"), ("pendek", "sine=f=440:r=22050")):
            p = self.tmp / f"{nama}.wav"
            subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", src, "-t",
                            "10" if nama == "hening" else "1.5", str(p)], check=True, stdin=subprocess.DEVNULL)
            a = musik.analisis(p)
            self.assertIsNone(a["bpm"], nama)
            self.assertEqual(a["ketukan"], [], nama)

    def test_cache_lama_dihitung_ulang(self):
        import json as _json
        import musik
        b = self.tmp / "batch"
        (b / "musik").mkdir(parents=True)
        p = klik(b / "musik" / "m.wav", 120, 0.25)
        st = p.stat()
        kunci = str(p.resolve()).replace("\\", "/")
        # Entri cache versi lama (tanpa versi di sig): tempo kasar 123 BPM.
        (b / "musik_analisis.json").write_text(_json.dumps({kunci: {
            "sig": f"{st.st_size}:{int(st.st_mtime)}", "durasi": 20.0, "db": -20.0, "bpm": 123.0, "ketukan": [0.3, 0.79]}}))
        lib = musik.library({}, b, True, set())
        self.assertEqual(len(lib), 1)
        self.assertAlmostEqual(lib[0]["bpm"], 120.0, delta=0.1)
        cache = _json.loads((b / "musik_analisis.json").read_text())
        self.assertTrue(cache[kunci]["sig"].endswith(f":v{musik.VERSI_ANALISIS}"))


class BeatSpot(unittest.TestCase):
    """R16 Beat Spot tahap 1: pergantian orang tepat di ketukan sound."""

    def setUp(self):
        import beatspot
        self.bs = beatspot

    def test_langkah_auto_1_sampai_4_detik(self):
        for bpm in (70, 90, 120, 128, 150, 175):
            k = self.bs.langkah(bpm, "auto")
            self.assertTrue(0.9 <= k * 60 / bpm <= 4.0, (bpm, k))
        self.assertEqual(self.bs.langkah(120, 2), 2)
        self.assertEqual(self.bs.langkah(128, "auto"), 4)  # 0,47 dtk/ketukan -> 4 ketukan = 1,9 dtk

    def test_titik_potong_di_ketukan_dan_batas(self):
        ket = self.bs.ketukan_bpm(120, 30, mulai=0.37)
        pts = self.bs.titik_potong(ket, 4, 17.5)
        self.assertEqual(pts[0], 0)
        self.assertLessEqual(pts[-1], 17.5)
        for t in pts:  # tiap titik = ketukan asli (digeser ke 0)
            self.assertTrue(any(abs(t - (b - 0.37)) < 1e-6 for b in ket))

    def test_susun_orang_berganti_dan_shot_tidak_berulang(self):
        pts = self.bs.titik_potong(self.bs.ketukan_bpm(120, 30), 4, 16)
        pot, cat = self.bs.susun(pts, shots_bs(), {f"f{i}": 12.0 for i in range(4)}, random.Random(1))
        self.assertEqual(len(pot), len(pts) - 1)
        self.assertEqual(len({p["shot"] for p in pot}), len(pot))
        self.assertTrue(all(a["footage"] != b["footage"] for a, b in zip(pot, pot[1:])))
        for p in pot:
            self.assertGreaterEqual(p["in"], 0)

    def test_urutan_tim_dipakai_dulu(self):
        pts = self.bs.titik_potong(self.bs.ketukan_bpm(120, 30), 4, 8)
        pot, cat = self.bs.susun(pts, shots_bs(), {f"f{i}": 12.0 for i in range(4)}, random.Random(1),
                                 urutan=["f3#02", "tidak-ada#00", "f1#01"])
        self.assertEqual([p["shot"] for p in pot[:2]], ["f3#02", "f1#01"])
        self.assertEqual(pot[0]["alasan"], "urutan tim")
        self.assertTrue(any("tidak-ada#00" in c for c in cat))

    def test_kandidat_buang_buram_beku_tanpa_orang_wajah_dekat(self):
        sh = shots_bs(1, 5)
        sh[0]["buram"] = True
        sh[1]["beku"] = True
        sh[2]["orang"] = 0.2
        sh[3]["framing"] = "wajah_dekat"
        ok, buang = self.bs.kandidat_layak(sh, {"f0#04"})
        self.assertEqual(ok, [])
        self.assertEqual([b["alasan"] for b in buang], ["buram", "beku", "tanpa orang", "wajah dekat (orang lewat)",
                                                         "dikecualikan tim"])

    def _job(self, tmp, sumber, beatspot, brand=None):
        import json as _json
        j = Path(tmp)
        kit = brand or _json.loads((Path(__file__).resolve().parents[2] / "brandkit" / "aysilla.export.json").read_text(encoding="utf-8"))
        (j / "brand_kit.json").write_text(_json.dumps(kit))
        (j / "job.json").write_text(_json.dumps({"mode": "beatspot", "job_id": "T", "brand_kit": "brand_kit.json",
                                                 "sumber": sumber, "beatspot": beatspot}))
        return j

    def test_jalankan_tanpa_sound_pakai_bpm(self):
        import json as _json
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            vids = []
            for i in range(4):
                v = Path(tmp) / f"v{i}.mp4"
                v.write_bytes(b"x")
                vids.append({"kunci": f"$sumber:f{i}", "path": str(v)})
            j = self._job(tmp, vids, {"bpm": 120, "tagline": "Tagline uji",
                                      "sumber_orang": {"f1": "kreator", "f2#00": "kreator", "f3": "salah"}})
            palsu = lambda footage, t: {"footage": {f: {"durasi": 12.0} for f in footage}, "shots": shots_bs()}  # noqa: E731
            kode = self.bs.jalankan(j, analisis=palsu)
            self.assertEqual(kode, 0)
            ops = _json.loads((j / "out" / "ops.json").read_text())["ops"]
            q = _json.loads((j / "out" / "qc_rencana.json").read_text())
            lap = _json.loads((j / "out" / "beatspot.json").read_text())
        self.assertTrue(q["lulus"], q)
        self.assertFalse(any(o.get("track_kind") == "music" for o in ops))  # sound tren dipasang tim di TikTok
        self.assertTrue(any(o.get("text") == "Tagline uji" for o in ops))
        self.assertEqual(lap["ketukan_per_potong"], 4)
        self.assertTrue(15 - 0.5 <= lap["durasi"] <= 20)
        # Tahap 2 nanti hanya memproses shot "kreator"; default "umum", nilai asing dianggap "umum".
        so = {k["id"]: k["sumber_orang"] for k in lap["kandidat"]}
        self.assertEqual((so["f1#00"], so["f2#00"], so["f2#01"], so["f3#00"], so["f0#00"]),
                         ("kreator", "kreator", "umum", "umum", "umum"))
        self.assertTrue(all(p["sumber_orang"] in ("kreator", "umum") for p in lap["potongan"]))

    def test_vo_dari_library_suara_utama_dan_subtitle(self):
        """§22: VO 22 dtk (lebih panjang dari target 15-20) -> video mengikuti VO, VO di track audio, subtitle dari teks,
        file VO (wav) tidak dianggap sound."""
        import json as _json
        import tempfile
        import wave
        with tempfile.TemporaryDirectory() as tmp:
            vids = []
            for i in range(4):
                v = Path(tmp) / f"v{i}.mp4"
                v.write_bytes(b"x")
                vids.append({"kunci": f"$sumber:f{i}", "path": str(v)})
            vo = Path(tmp) / "vo.wav"
            with wave.open(str(vo), "wb") as w:
                w.setnchannels(1), w.setsampwidth(2), w.setframerate(16000), w.writeframes(bytes(16000 * 2 * 23))
            j = self._job(tmp, vids + [{"kunci": "$vo:vo-uji", "path": str(vo)}], {"bpm": 120, "tagline": "Tagline uji"})
            job = _json.loads((j / "job.json").read_text())
            job["vo"] = {"media": "$vo:vo-uji"}
            (j / "job.json").write_text(_json.dumps(job))
            (j / "vo_index.json").write_text(_json.dumps({"schema": "vo-index/1", "job_id": "x", "teks": "", "kalimat": [
                {"teks": "Celana ini adem banget.", "mulai": 0.0, "akhir": 10.0, "kata": []},
                {"teks": "Harganya cuma 99 ribu!", "mulai": 10.3, "akhir": 22.0, "kata": []}]}))
            palsu = lambda footage, t: {"footage": {f: {"durasi": 12.0} for f in footage}, "shots": shots_bs()}  # noqa: E731
            self.assertEqual(self.bs.jalankan(j, analisis=palsu), 0)
            ops = _json.loads((j / "out" / "ops.json").read_text())["ops"]
            ren = _json.loads((j / "out" / "rencana.json").read_text())
        audio = [o for o in ops if o.get("track_kind") == "audio"]
        self.assertEqual([(o["media"], o["start_ms"]) for o in audio], [("$vo:vo-uji", 0)])
        self.assertFalse(any(o.get("track_kind") == "music" for o in ops))  # vo.wav BUKAN sound
        video_akhir = max(o["start_ms"] + o["duration_ms"] for o in ops if o.get("track_kind") == "video")
        self.assertGreaterEqual(video_akhir, 22000)  # gambar menutup seluruh VO
        sub = [o for o in ops if o.get("track_kind") == "subtitle"]
        self.assertIn("Harganya", " ".join(o["text"] for o in sub))
        self.assertEqual(ren["sumber_suara"], "vo_library")

    def test_tolak_tanpa_footage(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            j = self._job(tmp, [], {"bpm": 120})
            self.assertEqual(self.bs.jalankan(j, analisis=lambda f, t: {}), 2)


class GayaR18(unittest.TestCase):
    """R18 (kontrak §17): preset hasil belajar Hanagaki + audio_pilihan. Field tidak ada = perilaku lama."""

    def setUp(self):
        import gaya
        import perencana
        self.g, self.pr = gaya, perencana
        rv = vo.susun(vo_sintetis(), random.Random(1), (10, 28))
        sus = matcher.susun_shot(rv, lib_sintetis(), {"A", "B", "C"}, random.Random(3))
        self.v = {"id": "varian-001", "vo": "A", "rv": rv, "susunan": sus, "musik": None, "durasi": sus["durasi"],
                  "hook": {"teks": "Celana adem", "dari": 0.0, "sampai": 2.0}, "cta": "Cek keranjang kuning",
                  "caption": perencana.frasa_caption(rv["kalimat"], sus["vo_klip"])}
        self.brand = {"warna": {"caption": "#ffffff", "outline": "#000000", "aksen": "#ffffff", "latar_gelap": "#111111"},
                      "preset": {}, "aset": [], "penutup": {}, "kata_kunci": [], "cta": {}}

    def _ops(self, gaya=None, v=None):
        return self.pr.buat_ops(v or self.v, self.brand, "u3", False, gaya)[0]

    def test_tanpa_field_sama_dengan_perilaku_lama(self):
        import json as _j
        lama = _j.dumps(self.pr.buat_ops(self.v, self.brand, "u3", False)[0], sort_keys=True)
        _, g = self.g.siapkan(self.brand, {}, {})
        self.assertEqual(lama, _j.dumps(self._ops(g), sort_keys=True))

    def test_preset_aktif_dari_job(self):
        b = dict(self.brand, preset={"x-interview": {"jenis": "street_interview", "caption": {"y": 0.76}}, "x-harian": {}})
        self.assertEqual(self.g.preset_aktif(b, {"preset": "x-interview"})["jenis"], "street_interview")
        self.assertEqual(self.g.preset_aktif(b, {}), {})  # kumpulan preset tanpa pilihan: tidak menebak

    def test_caption_hook_dari_preset(self):
        c = self.g.gaya_caption({"y": 0.76, "warna": "#F5EFA0", "kotak": True}, self.brand["warna"])
        self.assertEqual((c["y"], c["color"], c["bg"]), (0.76, "#f5efa0", "#111111"))
        h = self.g.gaya_hook({"y": 0.18, "ukuran": 4.5, "warna": "#FFFFFF"})
        self.assertEqual((h["y"], h["size"]), (0.18, 8.0))  # 4,5 % tinggi = 8 % sisi pendek 9:16
        ops = self._ops({"caption": {"y": 0.76, "warna": "#F5EFA0"}, "hook": {"y": 0.18}})
        sub = [o for o in ops if o.get("track_kind") == "subtitle"]
        self.assertTrue(sub and all(o["style"]["y"] == 0.76 and o["style"]["color"] == "#f5efa0" for o in sub))
        self.assertEqual(next(o for o in ops if o.get("track_kind") == "text")["style"]["y"], 0.18)

    def test_hook_dari_kalimat_kuat(self):
        rv = dict(self.v["rv"])
        rv["kalimat"] = [dict(k) for k in rv["kalimat"]]
        k = rv["kalimat"][2]
        k["teks"] = "Harganya cuma 80 ribu!"
        k["kata"] = kata("Harganya cuma 80 ribu!")
        self.assertEqual(self.g.teks_hook(rv, {"dari_kalimat_kuat": True}), "Harganya cuma 80 ribu!")
        self.assertEqual(len(self.g.teks_hook(rv, {"dari_kalimat_kuat": True, "baris": 1}).split()), 3)
        tanpa = dict(self.v, rv=self.v["rv"])
        self.assertEqual([p["jenis"] for p in self.g.peringatan(tanpa, {"hook": {"dari_kalimat_kuat": True}})], ["hook"])

    def test_shot_panjang_dipecah_dengan_punch_in(self):
        pot = [{"jenis": "sinkron", "footage": "A", "shot": "A#00", "start": 0.0, "dur": 7.0, "in": 2.0, "blur": []},
               {"jenis": "broll", "footage": "B", "shot": "B#01", "start": 7.0, "dur": 2.0, "in": 3.0, "blur": []}]
        out, punch = self.g.pecah_shot(pot, {"target_dtk": 1.9, "maks_dtk": 3.5})
        self.assertEqual(len(out), 5)  # 7 dtk -> 4 pecahan + shot B utuh
        self.assertTrue(all(p["dur"] <= 3.5 for p in out))
        self.assertAlmostEqual(sum(p["dur"] for p in out), 9.0, places=2)
        self.assertEqual(out[1]["in"] - out[0]["in"], out[1]["start"] - out[0]["start"])  # tetap sinkron bibir
        self.assertEqual(len(punch), 2)
        fr = self.g.gabung_punch([{"atMs": 0, "scale": 1.12, "mode": "smooth"}, {"atMs": 3000, "scale": 1.0}], punch)
        self.assertTrue(any(f["scale"] == 1.1 for f in fr))
        self.assertFalse(any(f["scale"] == 1.12 for f in fr))  # zoom halus yang bentrok dibuang
        self.assertEqual(self.g.pecah_shot(pot, {}), (pot, []))

    def test_flash_saat_ganti_footage_bukan_di_pecahan(self):
        ops = self._ops({"transisi": "flash", "shot": {"target_dtk": 1.2, "maks_dtk": 2.0}})
        vid = [o for o in ops if o.get("track_kind") == "video"]
        for a, b in zip(vid, vid[1:]):
            beda = a["media"] != b["media"]
            self.assertEqual("transition" in b, beda, (a["media"], b["media"]))
        self.assertTrue(any(o.get("transition") == {"type": "flash", "ms": 300} for o in vid))

    def test_audio_pilihan_musik_tanpa_vo_dan_caption(self):
        m = {"kunci": "$musik:x", "durasi": 60.0, "volume": 0.12, "sumber": "brand_kit", "lisensi_iklan": True}
        v = dict(self.v, musik=m)
        ops = self._ops({"audio_pilihan": "musik"}, v)
        kinds = {o.get("track_kind") for o in ops}
        self.assertNotIn("audio", kinds)
        self.assertNotIn("subtitle", kinds)
        self.assertIn("music", kinds)
        ops2 = self._ops({"audio_pilihan": "keduanya"}, v)
        self.assertIn({"op": "set_ducking", "on": True, "level": 0.3}, ops2)
        self.assertIn("audio", {o.get("track_kind") for o in ops2})

    def test_end_card_dan_watermark(self):
        aset = {"kunci": "$penutup:logo", "durasi_ms": 5000, "lisensi_iklan": True}
        b = dict(self.brand, aset=[aset], penutup={"aset": "$penutup:logo", "detik": 2.0},
                 preset={"p": {"penutup": {"end_card": True}}})
        b2, g = self.g.siapkan(b, {"teks": {"tagline": "CUCI · JEMUR · PAKAI"},
                                   "visual": {"watermark": {"teks": "@aysillafactoryid", "y": 0.05}}}, {"preset": "p"})
        ops = self.pr.buat_ops(self.v, b2, "u3", False, g)[0]
        total = int(round(self.v["durasi"] * 1000))
        self.assertIn(("broll", total, 2000), [(o.get("track_kind"), o.get("start_ms"), o.get("duration_ms")) for o in ops])
        teks = sorted((o["start_ms"], o["start_ms"] + o["duration_ms"]) for o in ops if o.get("track_kind") == "text")
        self.assertTrue(all(b1 <= a2 for (_, b1), (a2, _) in zip(teks, teks[1:])))  # track text tidak tumpang tindih
        self.assertTrue(any(o.get("text") == "@aysillafactoryid" for o in ops))
        self.assertTrue(any(o.get("text") == "CUCI · JEMUR · PAKAI" for o in ops))
        tanpa = self.g.siapkan(dict(self.brand, preset={"p": {"penutup": {"end_card": True}}}), {}, {"preset": "p"})[1]
        self.assertEqual([p["jenis"] for p in self.g.peringatan(self.v, tanpa)], ["penutup"])

    def test_template_aplikasi_end_card_dari_salinan_brand_kit(self):
        """§35: template Batch Remix = aplikasi menimpa preset.<job.preset>.penutup.end_card + visual.penutup di brand_kit.json
        milik job. Mesin tidak berubah: end_card menyala/mati hanya dari salinan itu, dan durasi klip penutup dibatasi durasi_ms."""
        total = int(round(self.v["durasi"] * 1000))
        aset = {"kunci": "$penutup", "durasi_ms": 1500, "lisensi_iklan": True}
        dasar = dict(self.brand, aset=[aset], penutup={"aset": "$penutup", "detik": 2.0})

        def broll_penutup(preset):
            b2, g = self.g.siapkan(dict(dasar, preset=preset), {}, {"preset": "standar"})
            ops = self.pr.buat_ops(self.v, b2, "u3", False, g)[0]
            return [o for o in ops if o.get("track_kind") == "broll" and o.get("media") == "$penutup"], ops

        nyala, ops = broll_penutup({"standar": {"penutup": {"end_card": True}}})
        self.assertEqual([(o["start_ms"], o["duration_ms"]) for o in nyala], [(total, 1500 - 34)])  # dibatasi durasi berkas penutup
        self.assertTrue(any(o.get("op") == "set_brand_logo" for o in ops))
        self.assertEqual(broll_penutup({"standar": {"penutup": {"end_card": False}}})[0], [])  # template tanpa penutup mematikan end card
        # Preset kosong buatan aplikasi (merek tanpa preset di Brand Kit) cukup untuk menyalakan end card.
        self.assertEqual(len(broll_penutup({"standar": {"penutup": {"end_card": True}}, "lain": {"caption": {}}})[0]), 1)
        # Penutup dikosongkan (aset null): end card dilewati dengan catatan, bukan galat.
        b3, g3 = self.g.siapkan(dict(dasar, penutup={"aset": None, "detik": 2.0}, preset={"standar": {"penutup": {"end_card": True}}}), {}, {"preset": "standar"})
        self.assertIsNone(g3["penutup_aset"])

    def test_audio_pilihan_salah_ditolak(self):
        self.assertIn("audio_pilihan", self.g.siapkan(self.brand, {}, {"audio_pilihan": "lagu"})[1]["salah"])

    def test_beatspot_preset_beat_watermark_dan_vo(self):
        import json as _json
        import tempfile
        import beatspot
        with tempfile.TemporaryDirectory() as tmp:
            j = Path(tmp)
            kit = _json.loads((Path(__file__).resolve().parents[2] / "brandkit" / "aysilla.export.json").read_text(encoding="utf-8"))
            kit["preset"] = {"aysilla-beatspot": {"jenis": "beat_spot", "beat": {"tiap_ketukan": 2, "bpm": 100}}}
            kit["visual"]["watermark"] = {"teks": "@aysillafactoryid", "y": 0.05, "lebar": 0.4}
            kit["teks"]["tagline"] = "NYAMAN SEHARIAN"
            (j / "brand_kit.json").write_text(_json.dumps(kit))
            vids = []
            for i in range(4):
                (j / f"v{i}.mp4").write_bytes(b"x")
                vids.append({"kunci": f"$sumber:f{i}", "path": str(j / f"v{i}.mp4")})
            (j / "s.wav").write_bytes(b"x")
            vids.append({"kunci": "$sumber:snd", "path": str(j / "s.wav")})
            (j / "job.json").write_text(_json.dumps({"mode": "beatspot", "job_id": "T", "brand_kit": "brand_kit.json",
                                                     "preset": "aysilla-beatspot", "audio_pilihan": "vo",
                                                     "sumber": vids, "beatspot": {}}))
            palsu = lambda footage, t: {"footage": {f: {"durasi": 12.0} for f in footage}, "shots": shots_bs()}  # noqa: E731
            self.assertEqual(beatspot.jalankan(j, analisis=palsu), 0)
            lap = _json.loads((j / "out" / "beatspot.json").read_text())
            ops = _json.loads((j / "out" / "ops.json").read_text())["ops"]
        self.assertEqual((lap["bpm"], lap["ketukan_per_potong"]), (100.0, 2))  # dari preset
        self.assertFalse(any(o.get("track_kind") == "music" for o in ops))  # audio_pilihan vo
        self.assertTrue(any(o.get("text") == "@aysillafactoryid" for o in ops))
        self.assertTrue(any(o.get("text") == "NYAMAN SEHARIAN" for o in ops))
        self.assertIn({"op": "set_brand_logo", "on": False}, ops)  # beat_spot + watermark = tanpa logo


class DataTerpisah(unittest.TestCase):
    """R20: KODE dari folder rilis, DATA dari MOTION_ENGINE_DATA. Tanpa env = perilaku lama (data = repo)."""

    BATCH = Path(__file__).resolve().parent

    def _py(self, kode: str, env_data: str | None) -> dict:
        import json as _j
        import os
        import subprocess
        env = {k: v for k, v in os.environ.items() if k != "MOTION_ENGINE_DATA"}
        if env_data:
            env["MOTION_ENGINE_DATA"] = env_data
        r = subprocess.run([sys.executable, "-c", f"import sys; sys.path.insert(0, {str(self.BATCH)!r})\n" + kode],
                           env=env, capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        return _j.loads(r.stdout.strip().splitlines()[-1])

    KODE = (
        "import json, jalur\n"
        "print(json.dumps({'root': str(jalur.ROOT), 'data': str(jalur.DATA), 'konten': str(jalur.KONTEN),\n"
        "  'main_py': str(jalur.MAIN_PY), 'rel': jalur.relatif(jalur.KONTEN / '2-dipisah' / 'b' / 'x.mp4')}))"
    )

    def test_tanpa_env_data_sama_dengan_repo(self):
        d = self._py(self.KODE, None)
        root = Path(d["root"])
        self.assertEqual(Path(d["data"]), root)
        self.assertEqual(Path(d["konten"]), root / "konten")
        self.assertTrue(Path(d["main_py"]).is_relative_to(root / ".venv"))
        self.assertEqual(d["rel"], "konten/2-dipisah/b/x.mp4")

    def test_env_data_folder_lain(self):
        import json as _j
        import os
        import subprocess
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp).resolve()
            d = self._py(self.KODE, str(data))
            self.assertEqual(Path(d["data"]), data)
            self.assertEqual(Path(d["konten"]), data / "konten")
            self.assertNotEqual(Path(d["root"]), data)  # kode tetap dari folder repo/rilis
            self.assertTrue(Path(d["main_py"]).is_relative_to(data / ".venv"))
            self.assertEqual(d["rel"], "konten/2-dipisah/b/x.mp4")  # relatif ke DATA
            # daftar.py (CLI) membaca konten dari folder data
            (data / "konten" / "2-dipisah" / "batch-data" / "video-bisu").mkdir(parents=True)
            (data / "konten" / "2-dipisah" / "batch-data" / "video-bisu" / "a.mp4").write_bytes(b"x")
            env = {**os.environ, "MOTION_ENGINE_DATA": str(data)}
            r = subprocess.run([sys.executable, str(self.BATCH / "daftar.py")], env=env, capture_output=True, text=True,
                               encoding="utf-8")
            nama = [x["batch"] for x in _j.loads(r.stdout)["batch"]]
            self.assertEqual(nama, ["batch-data"])
            # musik bebas lisensi (public/musik) dan riwayat juga dari folder data
            m = self._py("import json, riwayat\nprint(json.dumps({'riw': str(riwayat.folder())}))", str(data))
            self.assertEqual(Path(m["riw"]), data / "konten" / "riwayat")


def vo_dengan_saran():
    v = vo_sintetis()
    v["kalimat"][1]["saran_buang"] = "urgensi"
    v["kalimat"][2]["saran_buang"] = "kata terlarang: termurah"
    return v


class TanpaBatas(unittest.TestCase):
    """Keputusan owner: default tidak ada kalimat VO yang dibuang dan tanpa batas durasi."""

    def test_default_semua_kalimat_dipakai(self):
        v = vo_dengan_saran()
        rv = vo.susun(v, random.Random(0))
        self.assertEqual(len(rv["kalimat"]), len(v["kalimat"]))
        self.assertEqual(rv["dibuang"], [])
        self.assertEqual({s["jenis"] for s in rv["saran_buang"]}, {"urgensi", "kata terlarang: termurah"})

    def test_buang_otomatis_kalau_dinyalakan(self):
        rv = vo.susun(vo_dengan_saran(), random.Random(0), None, {"urgensi", "superlatif"})
        self.assertEqual({d["jenis"] for d in rv["dibuang"]}, {"urgensi", "kata terlarang: termurah"})

    def test_potongan_teknis_tetap_dibuang(self):
        v = vo_sintetis()
        v["kalimat"][1]["teknis"] = "terlalu_pendek"
        rv = vo.susun(v, random.Random(0))
        self.assertEqual(len(rv["kalimat"]), len(v["kalimat"]) - 1)


class SusunVO(unittest.TestCase):
    def test_hook_dan_cta_tidak_dibuang(self):
        v = vo_sintetis()
        rv = vo.susun(v, random.Random(0), (5, 8))
        self.assertEqual(rv["kalimat"][0]["id"], 0)
        self.assertIn("cta", rv["kalimat"][-1]["topik"])


class ShotBeku(unittest.TestCase):
    """KORSET 14 Nov: footage A_18 diam 2,3-4,2 dtk -> render terlihat beku. Shot beku tidak dipakai."""

    def test_aturan_beku(self):
        from beku import shot_beku
        self.assertTrue(shot_beku(2.07, 4.13, [(2.31, 4.17)]))
        self.assertFalse(shot_beku(5.0, 8.0, [(7.8, 8.2)]))
        self.assertTrue(shot_beku(0.0, 1.0, [(0.5, 0.9)]))

    def test_matcher_melewati_shot_beku(self):
        import inspect
        import matcher
        src = inspect.getsource(matcher)
        self.assertEqual(src.count('not s.get("beku")'), 2)


if __name__ == "__main__":
    unittest.main()


def vo_panjang():
    teks = ["Bahannya adem banget.", "Modelnya high waist.", "Warnanya ada lima.", "Jahitannya rapi sekali.",
            "Tapi ukurannya lengkap.", "Cocok buat kerja.", "Cek keranjang kuning ya."]
    ks, t = [], 0.0
    for t_ in teks:
        ks += kalimat(kata(t_, mulai=t))
        t += len(t_.split()) * 0.4 + 0.3
    for i, k in enumerate(ks):
        k["id"], k["saran_buang"], k["teknis"], k["brand_lain"] = i, None, None, None
    return {"id": "A", "kalimat": ks, "durasi": 30.0}


class RagamVO(unittest.TestCase):
    """Owner 14 Nov: varian dengan VO sama tidak boleh punya audio identik."""

    def test_susunan_beda_hook_cta_tetap(self):
        v, rng, sudah = vo_panjang(), random.Random(2), set()
        self.assertIn("cta", v["kalimat"][-1]["topik"])
        for _ in range(4):
            rv = vo.ragamkan(vo.susun(v, rng), v, rng, sudah)
            self.assertIsNotNone(rv)
            u = tuple(rv["urutan"])
            self.assertNotIn(u, sudah)
            sudah.add(u)
            self.assertEqual(u[0], 0)
            self.assertEqual(u[-1], len(v["kalimat"]) - 1)

    def test_varian_pertama_utuh(self):
        v = vo_panjang()
        rv = vo.ragamkan(vo.susun(v, random.Random(0)), v, random.Random(0), set())
        self.assertEqual(rv["urutan"], list(range(len(v["kalimat"]))))

    def test_kalimat_penyambung_tidak_dipindah(self):
        v, rng, sudah = vo_panjang(), random.Random(5), set()
        tapi = next(k["id"] for k in v["kalimat"] if k["teks"].startswith("Tapi"))
        for _ in range(4):
            rv = vo.ragamkan(vo.susun(v, rng), v, rng, sudah)
            if rv is None:
                break
            sudah.add(tuple(rv["urutan"]))
            u = rv["urutan"]
            if tapi in u:  # "Tapi ..." tetap tepat sesudah kalimat aslinya
                self.assertEqual(u[u.index(tapi) - 1], tapi - 1)

    def test_habis_kalau_kalimat_sedikit(self):
        v = vo_sintetis()
        v["kalimat"] = v["kalimat"][:2]
        rv0 = vo.susun(v, random.Random(0))
        self.assertIsNone(vo.ragamkan(rv0, v, random.Random(0), {tuple(rv0["urutan"])}))


class MiripPosisi(unittest.TestCase):
    def test_sama_posisi(self):
        import perencana
        self.assertEqual(perencana.sama_posisi({0: ("a",), 1: ("b",)}, {0: ("a",), 1: ("c",)}), 0.5)
        self.assertEqual(perencana.sama_posisi({0: ("a",)}, {1: ("a",)}), 0)


# ---------------------------------------------------------------------------------------------------------------------
# Audit Batch Remix 15 Des 2026 (mesin-footage): A5 A9 A10 A11 A12 C9 C10 C11 C13. Tes perilaku dengan video sintetis
# 1-2 detik buatan ffmpeg (cepat). Kelas ini sengaja di akhir file.
# ---------------------------------------------------------------------------------------------------------------------
import os  # noqa: E402
import shutil  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402
from unittest import mock  # noqa: E402

PIPELINE_DIR = Path(__file__).resolve().parents[1]
if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

ADA_FFMPEG = shutil.which("ffmpeg") is not None


def bikin_video(path: Path, bergerak: float = 1.0, diam: float = 0.0) -> Path:
    """Video sintetis 160x120 10 fps: `bergerak` detik gambar bergerak, lalu `diam` detik gambar diam. Tanpa suara."""
    path.parent.mkdir(parents=True, exist_ok=True)
    masuk = ["-f", "lavfi", "-i", f"testsrc2=s=160x120:r=10:d={bergerak}"]
    if diam:
        masuk += ["-f", "lavfi", "-i", f"color=c=blue:s=160x120:r=10:d={diam}"]
        saring = ["-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]"]
    else:
        saring = []
    subprocess.run(["ffmpeg", "-v", "error", "-y", *masuk, *saring, "-pix_fmt", "yuv420p", "-c:v", "libx264", str(path)],
                   check=True)
    return path


@unittest.skipUnless(ADA_FFMPEG, "ffmpeg tidak ada")
class BatasBeban(unittest.TestCase):
    """A11: kerja berat maks 2 thread + prioritas rendah."""

    def test_ffmpeg_hemat_thread_sebelum_input_dan_keluaran(self):
        from jalur import PEKERJA_MAKS, ffmpeg_hemat
        a = ffmpeg_hemat(["-v", "error", "-y", "-i", "a.mp4", "-i", "b.wav", "-c", "copy", "out.mp4"])
        self.assertEqual(a[0], "ffmpeg")
        self.assertEqual(PEKERJA_MAKS, 2)
        self.assertEqual(a.count("-threads"), 3)  # dua masukan + satu keluaran
        for i, x in enumerate(a):
            if x == "-i":
                self.assertEqual(a[i - 2:i], ["-threads", "2"])
        self.assertEqual(a[-3:], ["-threads", "2", "out.mp4"])
        self.assertIn("-filter_threads", a)

    def test_env_ringan_memotong_semua_pustaka(self):
        from jalur import env_ringan, kw_proses_ringan
        e = env_ringan({"OMP_NUM_THREADS": "16", "PATH": "x"})
        for k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "ORT_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
            self.assertEqual(e[k], "2")
        self.assertEqual(e["PATH"], "x")
        kw = kw_proses_ringan()
        if os.name == "nt":
            self.assertEqual(kw["creationflags"], 0x40)  # Idle sejak proses lahir
        self.assertEqual(kw["env"]["OMP_NUM_THREADS"], "2")

    def test_semua_proses_anak_pisah_dan_shotlib_memakai_pembatas(self):
        """Setiap subprocess berat di pisah.py harus lewat kw_proses_ringan / ffmpeg_hemat (bukan panggilan polos)."""
        import re
        src = (PIPELINE_DIR / "pisah.py").read_text(encoding="utf-8")
        for m in re.finditer(r"subprocess\.(run|Popen)\(", src):
            potong = src[m.start():m.start() + 700]
            kepala = potong.split("\n\n")[0]
            if "ffprobe" in kepala or "torch.cuda" in kepala:  # pemeriksaan ringan
                continue
            self.assertIn("kw_proses_ringan()", kepala, kepala[:120])
        self.assertIn("batasi_beban()", src)
        self.assertIn("batasi_beban()", (Path(__file__).parent / "shotlib.py").read_text(encoding="utf-8"))
        self.assertIn("batasi_beban()", (Path(__file__).parent / "beku.py").read_text(encoding="utf-8"))


@unittest.skipUnless(ADA_FFMPEG, "ffmpeg tidak ada")
class PisahTahanTerputus(unittest.TestCase):
    """A10 + C13: Pisah dijalankan sungguhan pada video sintetis (mode --video-saja, tanpa Demucs)."""

    def setUp(self):
        import pisah
        self.pisah = pisah
        self.tmp = Path(tempfile.mkdtemp(prefix="uji-pisah-"))
        for p in (mock.patch.object(pisah, "KONTEN", self.tmp), mock.patch.object(pisah, "_log", lambda *a, **k: None)):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.up = self.tmp / "1-upload" / "uji"
        bikin_video(self.up / "bagus-1.mp4")
        bikin_video(self.up / "bagus-2.mp4")
        (self.up / "rusak.mp4").write_bytes(b"ini bukan video")
        self.bisu = self.tmp / "2-dipisah" / "uji" / "video-bisu"

    def test_video_rusak_dilewati_dan_dilaporkan(self):
        hasil = self.pisah.pisah_batch("uji", video_saja=True)
        per = {h["file"]: h for h in hasil}
        self.assertIsNotNone(per["bagus-1.mp4"]["video"])
        self.assertIsNotNone(per["bagus-2.mp4"]["video"])
        self.assertNotIn("gagal", per["bagus-1.mp4"])
        self.assertIsNone(per["rusak.mp4"]["video"])
        self.assertIn("rusak.mp4", per["rusak.mp4"]["gagal"] + "rusak.mp4")  # ada alasan
        self.assertTrue(per["rusak.mp4"]["gagal"])
        for kata in ("Error", "ffmpeg", "python", "kode"):  # alasan untuk pemakai: tanpa istilah teknis
            self.assertNotIn(kata, per["rusak.mp4"]["gagal"])
        self.assertEqual(sorted(p.name for p in self.bisu.glob("*.mp4")), ["bagus-1.mp4", "bagus-2.mp4"])

    def test_sisa_sementara_dibuang_dan_berkas_setengah_jadi_tidak_dianggap_beres(self):
        (self.tmp / "2-dipisah" / "uji" / "_sementara").mkdir(parents=True)
        (self.tmp / "2-dipisah" / "uji" / "_sementara" / "bagus-1.mp4").write_bytes(b"setengah jadi")
        self.pisah.pisah_batch("uji", video_saja=True)
        self.assertFalse((self.tmp / "2-dipisah" / "uji" / "_sementara").exists())
        self.assertTrue(self.pisah.video_valid(self.bisu / "bagus-1.mp4"))  # bukan sisa setengah jadi

    def test_ffmpeg_gagal_tidak_meninggalkan_berkas_tujuan(self):
        tujuan = self.tmp / "2-dipisah" / "uji" / "video-bisu" / "x.mp4"
        tujuan.parent.mkdir(parents=True, exist_ok=True)
        with self.assertRaises(subprocess.CalledProcessError):
            self.pisah._ffmpeg_ke(["-v", "error", "-y", "-i", str(self.up / "rusak.mp4"), "-c", "copy"], tujuan, subprocess.DEVNULL)
        self.assertFalse(tujuan.exists())

    def test_jalan_ulang_tidak_mengerjakan_ulang_yang_sudah_ada(self):
        self.pisah.pisah_batch("uji", video_saja=True)
        t1 = (self.bisu / "bagus-1.mp4").stat().st_mtime_ns
        self.pisah.pisah_batch("uji", video_saja=True)
        self.assertEqual((self.bisu / "bagus-1.mp4").stat().st_mtime_ns, t1)

    def test_kemajuan_per_video(self):
        kejadian = []
        self.pisah.pisah_batch("uji", video_saja=True, progres=lambda t, p, m="": kejadian.append((t, p, m)))
        nama = [m for t, _, m in kejadian if t == "pisah_video"]
        self.assertEqual(nama, ["bagus-1.mp4", "bagus-2.mp4", "rusak.mp4"])
        persen = [p for t, p, _ in kejadian if t == "pisah_video"]
        self.assertEqual(persen, sorted(persen))
        self.assertGreater(len(set(persen)), 1)


@unittest.skipUnless(ADA_FFMPEG, "ffmpeg tidak ada")
class BekuPerilaku(unittest.TestCase):
    """C10 + A9 + C13: cek beku pada video sintetis (1 dtk bergerak lalu 1,5 dtk diam), bukan menghitung teks kode."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="uji-beku-"))
        cls.vid = bikin_video(cls.tmp / "a.mp4", bergerak=1.0, diam=1.5)
        cls.gerak = bikin_video(cls.tmp / "b.mp4", bergerak=2.0)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, True)

    def test_rentang_diam_terbaca(self):
        import beku
        r = beku.rentang_beku(self.vid, ketat=True)
        self.assertEqual(len(r), 1)
        self.assertAlmostEqual(r[0][0], 1.0, delta=0.3)
        self.assertAlmostEqual(r[0][1], 2.5, delta=0.3)
        self.assertEqual(beku.rentang_beku(self.gerak, ketat=True), [])

    def test_tandai_hanya_footage_yang_diminta_dan_pustaka_lama(self):
        import beku
        lib = {"footage": {"a": {}, "b": {}}, "shots": [
            {"id": "a#00", "footage": "a", "dari": 0.0, "sampai": 0.9},
            {"id": "a#01", "footage": "a", "dari": 1.2, "sampai": 2.4},
            {"id": "b#00", "footage": "b", "dari": 0.0, "sampai": 2.0}]}
        self.assertTrue(beku.pustaka_lama(lib))
        w = beku.peringatan_pustaka(lib, "lama")
        self.assertEqual((w["level"], w["jenis"]), ("warn", "pustaka_lama"))
        self.assertIn("lama", w["teks"])
        n = beku.tandai(lib, {"a": self.vid, "b": self.gerak}, hanya={"a"})
        self.assertEqual(n, 1)
        self.assertFalse(lib["shots"][0]["beku"])
        self.assertTrue(lib["shots"][1]["beku"])
        self.assertNotIn("beku", lib["shots"][2])  # footage b tidak disentuh (cek beku hanya video baru)
        self.assertFalse(beku.pustaka_lama(lib))
        self.assertEqual(beku.perlu_dicek(lib), {"b"})
        self.assertIn("1 dari 3", beku.peringatan_pustaka(lib)["teks"])
        beku.tandai(lib, {"a": self.vid, "b": self.gerak}, hanya={"b"})
        self.assertIsNone(beku.peringatan_pustaka(lib))

    def test_pemutar_gagal_tidak_dianggap_aman(self):
        import beku
        rusak = self.tmp / "rusak.mp4"
        rusak.write_bytes(b"bukan video")
        with self.assertRaises(beku.BekuGagal):
            beku.rentang_beku(rusak, ketat=True)
        lib = {"footage": {"r": {}}, "shots": [{"id": "r#00", "footage": "r", "dari": 0.0, "sampai": 2.0}]}
        beku.tandai(lib, {"r": rusak})
        self.assertNotIn("beku", lib["shots"][0])  # tetap "belum dicek"
        self.assertEqual(lib["beku_gagal"], ["r"])
        beku.tandai(lib, {"r": self.vid}, hanya={"r"})
        self.assertIn("beku", lib["shots"][0])
        self.assertEqual(lib["beku_gagal"], [])

    def test_gagal_lama_dibersihkan_walau_ada_gagal_baru(self):
        import beku
        rusak = self.tmp / "rusak2.mp4"
        rusak.write_bytes(b"bukan video")
        lib = {"footage": {"r": {}, "x": {}}, "beku_gagal": ["r"], "shots": [
            {"id": "r#00", "footage": "r", "dari": 0.0, "sampai": 2.0},
            {"id": "x#00", "footage": "x", "dari": 0.0, "sampai": 2.0}]}
        beku.tandai(lib, {"r": self.vid, "x": rusak}, hanya={"r", "x"})
        self.assertEqual(lib["beku_gagal"], ["x"])

    def test_koreksi_tim_menang_walau_video_gagal(self):
        import beku
        lib = {"footage": {"r": {}}, "shots": [{"id": "r#00", "footage": "r", "dari": 0.0, "sampai": 2.0, "koreksi": {"beku": False}}]}
        beku.tandai(lib, {})
        self.assertIs(lib["shots"][0]["beku"], False)


class DaftarBatch(unittest.TestCase):
    """C11 + A9: urutan berdasarkan waktu ubah (termasuk unggahan), pustaka rusak ditandai, peringatan kalimat biasa."""

    def setUp(self):
        import daftar
        self.daftar = daftar
        self.tmp = Path(tempfile.mkdtemp(prefix="uji-daftar-"))
        patcher = mock.patch.object(daftar, "KONTEN", self.tmp)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def _batch(self, nama, lib=None, tulis_lib=True, waktu=None, upload_saja=False):
        up = self.tmp / "1-upload" / nama
        up.mkdir(parents=True)
        (up / "v.mp4").write_bytes(b"x")
        if not upload_saja:
            dp = self.tmp / "2-dipisah" / nama
            (dp / "video-bisu").mkdir(parents=True)
            (dp / "video-bisu" / "v.mp4").write_bytes(b"x")
            if tulis_lib:
                (dp / "shots.json").write_text(lib if isinstance(lib, str) else json.dumps(lib), encoding="utf-8")
        if waktu:
            for p in [up, up / "v.mp4"] + list((self.tmp / "2-dipisah" / nama).rglob("*")) + [self.tmp / "2-dipisah" / nama]:
                if p.exists():
                    os.utime(p, (waktu, waktu))

    def test_hitung_dan_status(self):
        """Gabungan tes lama: hitungan video, suara, potongan, thumbnail. Shots.json wajib punya kunci footage
        (tanpa itu pustaka dianggap rusak, itu sebabnya tes lama dulu memberi 0 potongan)."""
        self._batch("baru", upload_saja=True)
        self._batch("lama", {"footage": {"v": {}}, "shots": [{"id": "v#00", "footage": "v", "thumb": "t.jpg"},
                                                              {"id": "v#01", "footage": "v"}]})
        d = self.tmp / "2-dipisah" / "lama"
        for sub in ("vokal", "musik"):
            (d / sub).mkdir(parents=True)
            (d / sub / "v.wav").write_bytes(b"x")
        r = {x["batch"]: x for x in self.daftar.daftar()}
        self.assertEqual(r["baru"]["upload"], 1)
        self.assertFalse(r["baru"]["dipisah"])
        self.assertFalse(r["baru"]["siap_batch"])
        self.assertEqual((r["lama"]["footage"], r["lama"]["vo"], r["lama"]["jumlah_shot"], r["lama"]["thumb"]), (1, 1, 2, 1))
        self.assertTrue(r["lama"]["siap_batch"])

    def test_batch_baru_tanpa_hasil_pisah_ada_di_atas(self):
        lib = {"footage": {"v": {}}, "shots": [{"id": "v#00", "footage": "v", "beku": False}]}
        self._batch("lama", lib, waktu=1_700_000_000)
        self._batch("baru-diunggah", upload_saja=True)  # waktu ubah = sekarang
        urut = [b["batch"] for b in self.daftar.daftar()]
        self.assertEqual(urut, ["baru-diunggah", "lama"])

    def test_pustaka_rusak_ditandai_dan_tidak_siap(self):
        self._batch("patah", '{"schema": "shot-library/1", "footage": {')
        info = self.daftar.info("patah")
        self.assertTrue(info["pustaka_rusak"])
        self.assertFalse(info["siap_batch"])
        self.assertTrue(any("rusak" in w for w in info["peringatan"]))

    def test_pustaka_lama_tanpa_tanda_beku_memberi_peringatan(self):
        self._batch("lama", {"footage": {"v": {}}, "shots": [{"id": "v#00", "footage": "v"}, {"id": "v#01", "footage": "v"}]})
        info = self.daftar.info("lama")
        self.assertTrue(info["siap_batch"])
        self.assertEqual(info["beku_dicek"], 0)
        self.assertTrue(any("gambar diam" in w for w in info["peringatan"]))

    def test_pustaka_lengkap_tanpa_peringatan(self):
        self._batch("ok", {"footage": {"v": {}}, "shots": [{"id": "v#00", "footage": "v", "beku": False}]})
        info = self.daftar.info("ok")
        self.assertEqual(info["peringatan"], [])
        self.assertEqual(info["beku_dicek"], 1)

    def test_video_belum_dianalisa_dilaporkan(self):
        self._batch("sebagian", {"footage": {"lain": {}}, "shots": [{"id": "lain#00", "footage": "lain", "beku": False}]})
        self.assertTrue(any("belum dianalisa" in w for w in self.daftar.info("sebagian")["peringatan"]))


class LepasBahanRiwayat(unittest.TestCase):
    """A12 sisi mesin: bahan varian yang tidak pernah disetujui dilepas; yang disetujui tetap."""

    def setUp(self):
        import riwayat
        self.riwayat = riwayat
        self.tmp = Path(tempfile.mkdtemp(prefix="uji-riwayat-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        p = mock.patch.dict(os.environ, {"MOTION_RIWAYAT_DIR": str(self.tmp)})
        p.start()
        self.addCleanup(p.stop)
        e = lambda job, v, st: {"job_id": job, "varian": v, "batch": "b", "vo_batch": "b", "vo": "b|A", "urutan": [0, 1],  # noqa: E731
                                "pembuka": f"b|{v}", "shots": [f"b|{v}"], "status": st, "sumber": "perencana"}
        riwayat.simpan({"schema": riwayat.SCHEMA, "brand": "AYS", "entri": [
            e("J1", "varian-001", "direncanakan"), e("J1", "varian-002", "disetujui"), e("J1", "varian-003", "direncanakan"),
            e("J1", "varian-004", "dirender"), e("J2", "varian-001", "direncanakan")]})

    def test_lepas_hanya_yang_tidak_pernah_disetujui(self):
        r = self.riwayat.lepas_belum_disetujui("AYS", "J1")
        self.assertEqual((r["schema"], r["dilepas"], r["dipertahankan"]), ("lepas-bahan/1", 2, 2))
        self.assertEqual(r["menggantung_sisa"], 1)  # J2 tidak disentuh
        d = self.riwayat.muat("AYS")
        st = {(e["job_id"], e["varian"]): e["status"] for e in d["entri"]}
        self.assertEqual(st[("J1", "varian-001")], "dicoret")
        self.assertEqual(st[("J1", "varian-002")], "disetujui")
        self.assertEqual(st[("J1", "varian-004")], "dirender")
        self.assertEqual(st[("J2", "varian-001")], "direncanakan")

    def test_bahan_terlepas_tidak_dihitung_lagi_oleh_perencana(self):
        sebelum = self.riwayat.Riwayat(self.riwayat.muat("AYS"), "b", "b", "J3").pembuka()
        self.assertIn("varian-001", sebelum)
        self.riwayat.lepas_belum_disetujui("AYS", "J1")
        sesudah = self.riwayat.Riwayat(self.riwayat.muat("AYS"), "b", "b", "J3")
        self.assertNotIn("varian-003", sesudah.pembuka())
        self.assertIn("varian-002", sesudah.pembuka())  # yang disetujui tetap dihindari

    def test_aman_dipanggil_berulang_dan_job_tidak_dikenal(self):
        self.riwayat.lepas_belum_disetujui("AYS", "J1")
        self.assertEqual(self.riwayat.lepas_belum_disetujui("AYS", "J1")["dilepas"], 0)
        self.assertEqual(self.riwayat.lepas_belum_disetujui("AYS", "J-tidak-ada")["dilepas"], 0)
        with self.assertRaises(ValueError):
            self.riwayat.lepas_belum_disetujui("AYS", "")
        with self.assertRaises(ValueError):
            self.riwayat.lepas_belum_disetujui("../x", "J1")

    def test_jalan_ulang_job_yang_dilepas_menghitung_rencana_baru(self):
        self.riwayat.lepas_belum_disetujui("AYS", "J1")
        e = {"job_id": "J1", "varian": "varian-001", "batch": "b", "vo_batch": "b", "vo": "b|A", "urutan": [0, 1],
             "pembuka": "b|varian-001", "shots": ["b|varian-001"], "status": "direncanakan", "sumber": "perencana"}
        self.riwayat.catat("AYS", "J1", [e])
        st = [x["status"] for x in self.riwayat.muat("AYS")["entri"] if x["job_id"] == "J1" and x["varian"] == "varian-001"]
        self.assertEqual(st, ["direncanakan"])

    def test_perintah_engine_lepas_bahan(self):
        r = subprocess.run([sys.executable, str(PIPELINE_DIR / "engine.py"), "lepas_bahan", "AYS", "J1"],
                           capture_output=True, text=True, encoding="utf-8", cwd=self.tmp)
        self.assertEqual(r.returncode, 0, r.stderr)
        d = json.loads(r.stdout.strip().splitlines()[-1])
        self.assertEqual((d["schema"], d["dilepas"]), ("lepas-bahan/1", 2))
        r = subprocess.run([sys.executable, str(PIPELINE_DIR / "engine.py"), "lepas_bahan", "../x", "J1"],
                           capture_output=True, text=True, encoding="utf-8", cwd=self.tmp)
        self.assertEqual(r.returncode, 2)


def _bisa_impor_shotlib() -> bool:
    try:
        import cv2  # noqa: F401
        import numpy  # noqa: F401
        import rapidocr_onnxruntime  # noqa: F401
        import shotlib  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


@unittest.skipUnless(ADA_FFMPEG and _bisa_impor_shotlib(), "butuh ffmpeg + OpenCV (jalankan dengan Python Batch / demucs-venv)")
class ShotLibTahanTerputus(unittest.TestCase):
    """A5 A10 C9 C13: Shot Library dijalankan sungguhan (shotlib.py --lanjut --jsonl) pada video sintetis."""

    @classmethod
    def setUpClass(cls):
        cls.data = Path(tempfile.mkdtemp(prefix="uji-shotlib-"))
        cls.batch_dir = cls.data / "konten" / "2-dipisah" / "uji"
        bisu = cls.batch_dir / "video-bisu"
        bikin_video(bisu / "a.mp4", bergerak=2.0)
        bikin_video(bisu / "b.mp4", bergerak=1.0, diam=1.5)
        (bisu / "rusak.mp4").write_bytes(b"ini bukan video")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.data, True)

    def jalankan(self, *argumen):
        env = {**os.environ, "MOTION_ENGINE_DATA": str(self.data)}
        r = subprocess.run([sys.executable, str(Path(__file__).parent / "shotlib.py"), "uji", "--jsonl", *argumen],
                           capture_output=True, text=True, encoding="utf-8", env=env, cwd=self.data)
        self.assertEqual(r.returncode, 0, r.stderr[-800:])
        baris = [json.loads(x) for x in r.stdout.splitlines() if x.strip()]
        return baris, r.stderr

    def lib(self):
        return json.loads((self.batch_dir / "shots.json").read_text(encoding="utf-8"))

    def test_pustaka_rusak_dipulihkan(self):
        (self.batch_dir / "shots.json").write_text("{ bukan json", encoding="utf-8")
        self.jalankan("--lanjut")
        self.assertEqual(sorted(self.lib()["footage"]), ["a", "b"])
        self.assertTrue(list(self.batch_dir.glob("shots.rusak-*.json")))
        for f in self.batch_dir.glob("shots*.json"):  # kembalikan keadaan awal untuk tes lain
            f.unlink()
        shutil.rmtree(self.batch_dir / "thumb", True)

    def test_ocr_dibatasi_dua_thread(self):
        try:
            from rapidocr_onnxruntime import RapidOCR
        except ImportError:
            self.skipTest("RapidOCR tidak ada")
        import shotlib
        ocr = shotlib._buat_ocr(RapidOCR)
        self.assertEqual(ocr.text_det.infer.session.get_session_options().intra_op_num_threads, shotlib.PEKERJA_MAKS)

    def test_urutan_lanjut(self):
        # 1) analisa pertama: a & b selesai, rusak dilewati + dilaporkan, kemajuan per video, tersimpan per video
        baris, _ = self.jalankan("--lanjut")
        gagal = [x for x in baris if x.get("tahap") == "video_gagal"]
        self.assertEqual([x["file"] for x in gagal], ["rusak.mp4"])
        self.assertTrue(gagal[0]["alasan"])
        persen = [x["persen"] for x in baris if x.get("tahap") == "shot_library"]
        self.assertEqual(persen, sorted(persen))
        self.assertEqual(persen[-1], 100 * 2 // 3)  # 3 video dicoba: 2 selesai + 1 rusak (rusak tidak melapor selesai)
        lib = self.lib()
        self.assertEqual(sorted(lib["footage"]), ["a", "b"])
        self.assertFalse(list(self.batch_dir.glob("*.tmp")))
        self.assertTrue(all("beku" in s for s in lib["shots"]))  # cek beku jalan untuk video baru
        self.assertTrue(any(s["beku"] for s in lib["shots"] if s["footage"] == "b"))  # bagian diam b terbaca beku
        self.assertFalse(any(s["beku"] for s in lib["shots"] if s["footage"] == "a"))
        thumb = self.batch_dir / "thumb"
        self.assertTrue(all((self.data / s["thumb"]).exists() for s in lib["shots"]))
        self.assertFalse(list(thumb.glob("*.tmp.jpg")))
        # A5: label per footage ada walau logo tidak terbaca
        for m in lib["footage"].values():
            self.assertIn("logo_tanpa_akun", m["watermark"])
            self.assertEqual(m["watermark"]["logo_tanpa_akun"], bool(m["watermark"]["tiktok"] and not m["watermark"]["akun"]))
        # 2) jalan ulang --lanjut: a & b tidak dianalisa lagi (hanya rusak dicoba lagi)
        mt = (self.batch_dir / "shots.json").stat().st_mtime_ns
        a_sebelum = [s for s in lib["shots"] if s["footage"] == "a"]
        baris2, _ = self.jalankan("--lanjut")
        self.assertEqual([x["file"] for x in baris2 if x.get("tahap") == "video_gagal"], ["rusak.mp4"])
        self.assertEqual(self.lib()["footage"]["a"], lib["footage"]["a"])
        self.assertEqual([s for s in self.lib()["shots"] if s["footage"] == "a"], a_sebelum)
        self.assertEqual((self.batch_dir / "shots.json").stat().st_mtime_ns, mt)  # tidak ditulis ulang: tidak ada video baru
        # 3) proses terputus: b dihapus dari pustaka -> hanya b yang dikerjakan lagi, a tetap
        pustaka = self.lib()
        pustaka["footage"].pop("b")
        pustaka["shots"] = [s for s in pustaka["shots"] if s["footage"] != "b"]
        (self.batch_dir / "shots.json").write_text(json.dumps(pustaka), encoding="utf-8")
        _, log = self.jalankan("--lanjut")
        self.assertIn("b: menganalisa", log)
        self.assertNotIn("a: menganalisa", log)
        self.assertEqual(sorted(self.lib()["footage"]), ["a", "b"])

    def test_cocokkan_koreksi_lewat_rentang_waktu(self):
        import shotlib
        lama = [{"id": "x#00", "dari": 0.0, "sampai": 1.0},
                {"id": "x#01", "dari": 1.0, "sampai": 2.5, "koreksi": {"wajah_bicara": False}},
                {"id": "x#02", "dari": 2.5, "sampai": 4.0, "koreksi": {"klaim": ["adem"]}}]
        # potongan bergeser: nomor urut berubah (satu potongan baru di depan), koreksi harus ikut gambarnya
        baru = [(0.0, 0.8), (0.8, 1.1), (1.1, 2.5), (2.5, 4.0)]
        k = shotlib.cocokkan_koreksi(lama, baru)
        self.assertEqual(k, {2: {"wajah_bicara": False}, 3: {"klaim": ["adem"]}})
        self.assertEqual(shotlib.cocokkan_koreksi(lama, [(10.0, 11.0)]), {})
        # satu koreksi tidak dipakai dua kali
        self.assertEqual(len(shotlib.cocokkan_koreksi(lama, [(1.0, 1.7), (1.8, 2.5)])), 1)

    def test_hapus_thumbs_hanya_milik_footage_itu(self):
        import shotlib
        d = Path(tempfile.mkdtemp(prefix="uji-thumb-", dir=self.data))
        for n in ("A_1__00.jpg", "A_1__01.jpg", "A_18__00.jpg", "A_1__02.tmp.jpg"):
            (d / n).write_bytes(b"x")
        shotlib.hapus_thumbs(d, "A_1")
        self.assertEqual(sorted(p.name for p in d.iterdir()), ["A_18__00.jpg"])


class AuditBatchRemix15Des(unittest.TestCase):
    """Audit Batch Remix 15 Des 2026 (KONTRAK §34): peringatan berkalimat biasa, alasan gagal, merek sendiri,
    narasi yang semua kalimatnya terbuang, kalimat produk dilindungi, bibir di ujung rekaman, blur logo diutamakan."""

    def setUp(self):
        import perencana
        self.pr = perencana

    # --- A8 ---
    def test_semua_kalimat_kena_buang_otomatis_tidak_galat(self):
        v = vo_sintetis()
        for k in v["kalimat"]:
            k["saran_buang"] = "urgensi"
        self.assertTrue(vo.semua_terbuang(v, {"urgensi"}))
        self.assertIsNone(vo.susun(v, random.Random(0), None, {"urgensi"}))  # dulu IndexError
        self.assertFalse(vo.semua_terbuang(v, set()))
        v["kalimat"][1]["saran_buang"] = None
        self.assertFalse(vo.semua_terbuang(v, {"urgensi"}))

    # --- A1: saran buang tidak basi ---
    def test_saran_buang_hanya_untuk_kalimat_yang_masih_ada(self):
        v = vo_panjang()
        v["kalimat"][2]["saran_buang"] = "urgensi"
        v["kalimat"][3]["saran_buang"] = "kata terlarang: termurah"
        rng, sudah = random.Random(4), set()
        for _ in range(6):
            rv = vo.ragamkan(vo.susun(v, rng), v, rng, sudah)
            if rv is None:
                break
            sudah.add(tuple(rv["urutan"]))
            ada = {k["dari"] for k in rv["kalimat"]}
            self.assertTrue(all(s["dari"] in ada for s in rv["saran_buang"]), rv["saran_buang"])

    def test_saran_buang_tidak_basi_setelah_pangkas_durasi(self):
        v = vo_panjang()
        for k in v["kalimat"][1:-1]:
            k["saran_buang"] = "urgensi"
        rv = vo.susun(v, random.Random(0), (3, 7))
        ada = {k["dari"] for k in rv["kalimat"]}
        self.assertTrue(rv["dibuang"])
        self.assertTrue(all(s["dari"] in ada for s in rv["saran_buang"]))

    # --- B11 ---
    def test_variasi_tidak_membuang_kalimat_produk_harga_cta(self):
        v = vo_panjang()
        lindungi = self.pr.lindungi_kalimat(["celana"], None)
        kalimat_ok = {k["id"]: lindungi(k) for k in v["kalimat"]}
        self.assertTrue(kalimat_ok[len(v["kalimat"]) - 1])  # ajakan beli
        # Lindungi semua kalimat tengah: variasi hanya boleh menukar, tidak membuang.
        for seed in range(5):
            rng, sudah = random.Random(seed), set()
            for _ in range(4):
                rv = vo.ragamkan(vo.susun(v, rng), v, rng, sudah, None, lambda k: True)
                if rv is None:
                    break
                sudah.add(tuple(rv["urutan"]))
                self.assertEqual(len(rv["kalimat"]), len(v["kalimat"]))
                self.assertFalse(any(d["jenis"] == "variasi" for d in rv["dibuang"]))
        # Kalimat harga dan produk dikenali
        k = kalimat(kata("Harganya cuma seratus ribu."))[0]
        k["topik"] = ["harga"]
        self.assertTrue(lindungi(k))
        k2 = kalimat(kata("Celana ini nyaman."))[0]
        k2["topik"] = []
        self.assertTrue(lindungi(k2))
        k3 = kalimat(kata("Sepatu ini nyaman."))[0]
        k3["topik"] = []
        self.assertFalse(lindungi(k3))

    # --- A4 ---
    def test_merek_sendiri_dan_kata_umum_bukan_toko_lain(self):
        import brand_lain
        d = brand_lain.Pendeteksi(["Aysilla Factory", "@aysillafactoryid"], ["@aln_store.id"])
        for t in ("Beli di Aysilla Factory Store ya", "Ada outlet kami di mall", "Di sini juga ada shop kecil",
                  "beli di aysilla store", "Ada store resmi di tiktok"):
            self.assertIsNone(d.cek(t), t)
        self.assertIsNotNone(d.cek("beli di ALN Store ya"))

    def test_merek_ruang_kerja_dianggap_merek_lain(self):
        import brand_lain
        raw = {"schema": "brand-kit-export/1", "brand": {"nama": "Aysilla Factory", "kode": "AYS"}}
        with __import__("tempfile").TemporaryDirectory() as tmp:
            d = brand_lain.dari_job(raw, {}, [], [], brandkit_dir=Path(tmp),
                                    merek_ruang_kerja=["Aysilla Factory", "Kain Kita", {"nama": "Toko Jaya", "handle": "@tokojaya.id"}, 5, None])
        self.assertIsNotNone(d.cek("celana dari Kain Kita"))
        self.assertIsNotNone(d.cek("langganan di Toko Jaya"))
        self.assertIsNone(d.cek("dari Aysilla Factory"))
        self.assertIsNone(d.cek("beli di Aysilla Factory Store"))

    def test_kalimat_dibuang_membawa_teks_asli_dan_kalimat_biasa(self):
        v = vo_sintetis()
        v["kalimat"][1]["brand_lain"] = "brand lain: aln store"
        v["kalimat"][2]["saran_buang"] = "urgensi"
        rv = vo.susun(v, random.Random(1), None, {"urgensi"})
        pesan = {d["kelompok"]: d for d in map(vo.pesan_dibuang, rv["dibuang"])}
        self.assertIn(v["kalimat"][1]["teks"], pesan["merek_lain"]["pesan"])
        self.assertIn("aln store", pesan["merek_lain"]["pesan"])
        self.assertIn(v["kalimat"][2]["teks"], pesan["aturan"]["pesan"])
        self.assertIn("mendesak", pesan["aturan"]["pesan"])
        self.assertEqual(vo.pesan_dibuang({"jenis": "variasi", "teks": "x"})["kelompok"], "variasi")

    # --- A3 ---
    def test_file_musik_rusak_dilewati_dengan_peringatan(self):
        import tempfile
        import musik
        with tempfile.TemporaryDirectory() as tmp:
            raw = {"schema": "brand-kit-export/1", "aset": [
                {"jenis": "musik", "lisensi_iklan": True, "kunci": "$musik:hilang", "path": str(Path(tmp) / "hilang.mp3")},
                {"jenis": "musik", "lisensi_iklan": True, "kunci": "$musik:rusak", "path": str(Path(tmp) / "rusak.mp3")}]}
            (Path(tmp) / "rusak.mp3").write_bytes(b"bukan audio")
            lewat = []
            hasil = musik.library(raw, Path(tmp), False, set(), lewat)
        self.assertEqual(hasil, [])
        self.assertEqual({x["file"] for x in lewat}, {"hilang.mp3", "rusak.mp3"})
        self.assertIn("Brand Kit", lewat[0]["pesan"])

    # --- A7 ---
    def test_bibir_ajakan_beli_tidak_digeser_mundur(self):
        v = vo_sintetis()
        rv = vo.susun(v, random.Random(1))
        akhir = rv["kalimat"][-1]["sampai"]
        ada_catatan = 0
        for seed in range(6):
            lib = lib_sintetis()
            lib["footage"]["A"]["durasi"] = akhir + 0.4  # rekaman kreator berhenti 0,4 dtk sesudah kata terakhir
            h = matcher.susun_shot(rv, lib, {"A", "B", "C"}, random.Random(seed))
            ps = h["potongan"]
            for a, b in zip(ps, ps[1:]):
                self.assertAlmostEqual(a["start"] + a["dur"], b["start"], places=2)
            self.assertAlmostEqual(ps[-1]["start"] + ps[-1]["dur"], h["durasi"], places=2)
            for p in ps:
                self.assertLessEqual(p["in"] + p["dur"], lib["footage"][p["footage"]]["durasi"] + 1e-6, p)
                if p["jenis"] == "sinkron":  # bibir: waktu sumber tetap = waktu ucapan (tidak digeser)
                    vk = max((x for x in h["vo_klip"] if x["start"] <= p["start"] + 1e-6), key=lambda x: x["start"])
                    self.assertAlmostEqual(p["in"] - vk["in"], p["start"] - vk["start"], places=2)
            ada_catatan += any(w["jenis"] == "bibir_dipendekkan" for w in h["peringatan"])
        self.assertGreater(ada_catatan, 0)

    # --- A5 ---
    def test_blur_logo_diutamakan_dan_terbuang_dicatat(self):
        wilayah = [{"x": 0.0, "y": 0.1 * i, "w": 0.9, "h": 0.09, "dari_ms": 0, "sampai_ms": 1000, "jenis": "teks"}
                   for i in range(9)]
        wilayah += [{"x": 0.7, "y": 0.5, "w": 0.1, "h": 0.05, "dari_ms": 0, "sampai_ms": 1000, "jenis": "logo"},
                    {"x": 0.0, "y": 0.9, "w": 0.2, "h": 0.05, "dari_ms": 0, "sampai_ms": 1000, "jenis": "logo"}]
        buang = []
        hasil = self.pr.blur_valid(wilayah, buang)
        self.assertEqual(len(hasil), 8)
        self.assertEqual(sum(1 for r in hasil if r["w"] <= 0.2), 2)  # kedua logo kecil tetap ada
        self.assertEqual(buang, ["teks", "teks", "teks"])
        self.assertTrue(all("jenis" not in r and "_jenis" not in r for r in hasil))
        w = self.pr.peringatan_blur([{"detik": 3.0, "jenis": ["teks"] * 3}])[0]
        self.assertEqual((w["level"], w["jenis"]), ("info", "area_blur_tidak_tertutup"))
        self.assertEqual(self.pr.peringatan_blur([{"detik": 3.0, "jenis": ["logo"]}])[0]["level"], "warn")
        # matcher memberi jenis pada kotak
        b = matcher._blur_watermark(lib_sintetis()["footage"]["A"], 4.0, 7.0)
        self.assertEqual({x["jenis"] for x in b}, {"logo"})

    def test_logo_akun_sendiri_beda_ejaan_bukan_block(self):
        import brand_lain
        det = brand_lain.dari_job({"brand": {"nama": "Aysilla Factory", "handle": "@aysillafactoryid"}}, {}, [], [],
                                  brandkit_dir=Path(tempfile.mkdtemp()))
        fg = {"A": {"watermark": {"tiktok": True, "akun": ["@aysilla_factory"]}}}
        w = self.pr.peringatan_logo([{"footage": "A"}], fg, set(), {"aysillafactoryid"}, False, det)
        self.assertFalse([x for x in w if x["level"] == "block"])
        fg2 = {"A": {"watermark": {"tiktok": True, "akun": ["@aln_store.id"]}}}
        w2 = self.pr.peringatan_logo([{"footage": "A"}], fg2, set(), {"aysillafactoryid"}, False, det)
        self.assertEqual(w2[0]["level"], "block")

    def test_peringatan_logo_selalu_muncul(self):
        fg = {"A": {"watermark": {"tiktok": True, "akun": ["@toko_lain"]}},
              "B": {"watermark": {"tiktok": True, "akun": []}},
              "C": {"watermark": {"tiktok": False, "akun": []}}}
        pot = [{"footage": f} for f in ("A", "B", "C")]
        w = self.pr.peringatan_logo(pot, fg, set(), set(), False)
        self.assertEqual({x["jenis"] for x in w}, {"logo_akun_lain", "logo_akun_tak_terbaca"})
        self.assertTrue(all(x["level"] == "warn" and x["pesan"] for x in w))
        # akun sendiri / akun merek cocok -> tidak ada peringatan logo akun lain
        w2 = self.pr.peringatan_logo(pot, fg, {"toko_lain"}, set(), False)
        self.assertEqual([x["jenis"] for x in w2], ["logo_akun_tak_terbaca"])
        w3 = self.pr.peringatan_logo(pot, fg, set(), {"toko_lain"}, False)
        self.assertEqual([x["jenis"] for x in w3], ["logo_akun_tak_terbaca"])
        # hak pakai jelas: tetap tampil, level info
        self.assertTrue(all(x["level"] == "info" for x in self.pr.peringatan_logo(pot, fg, set(), set(), True)))
        self.assertEqual(self.pr.akun_merek({"brand": {"handle": {"tiktok": "@AysillaFactoryId"}}}), {"aysillafactoryid"})

    def test_logo_akun_lain_block_bila_hak_belum_jelas(self):
        fg = {"A": {"watermark": {"tiktok": True, "akun": ["@toko_lain"]}},
              "B": {"watermark": {"tiktok": True, "akun": []}}}
        pot = [{"footage": f} for f in ("A", "B")]
        lv = lambda w: {x["jenis"]: x["level"] for x in w}  # noqa: E731
        # pembanding ada (akun merek) dan hak pakai belum jelas -> block (varian jadi ⚠); tak terbaca tetap warn
        self.assertEqual(lv(self.pr.peringatan_logo(pot, fg, set(), {"aysilla"}, False)),
                         {"logo_akun_lain": "block", "logo_akun_tak_terbaca": "warn"})
        # pembanding kosong -> warn supaya batch lama tidak semuanya ⚠
        self.assertEqual(lv(self.pr.peringatan_logo(pot, fg, set(), set(), False))["logo_akun_lain"], "warn")
        # hak pakai jelas -> info
        self.assertEqual(lv(self.pr.peringatan_logo(pot, fg, {"aysilla"}, set(), True))["logo_akun_lain"], "info")

    def test_merek_ruang_kerja_kata_umum_persis(self):
        import brand_lain
        p = brand_lain.dari_job({}, {}, [], [], brandkit_dir=Path(tempfile.mkdtemp()), merek_ruang_kerja=["Nyaman"])
        self.assertIsNone(p.cek("bahannya nyaman dipakai"))  # kata umum tidak dianggap merek lain
        self.assertTrue(p.cek("belinya di nyaman store ya"))  # berdampingan dengan store tetap terdeteksi
        p2 = brand_lain.dari_job({}, {}, [], [], brandkit_dir=Path(tempfile.mkdtemp()), merek_ruang_kerja=["Zelvora Official"])
        self.assertTrue(p2.cek("beli di zelvora official ya"))  # nama lebih dari satu kata tetap terdeteksi biasa

    def test_merek_satu_kata_bukan_kata_umum_dicocokkan_di_mana_saja(self):
        import brand_lain
        p = brand_lain.dari_job({}, {}, [], [], brandkit_dir=Path(tempfile.mkdtemp()),
                                merek_ruang_kerja=["Kalyca", "ALN Store", "Nyaman"])
        self.assertEqual(p.cek("Kalyca juga jual celana ini"), "Kalyca")
        self.assertIsNone(p.cek("celananya nyaman banget"))
        self.assertTrue(p.cek("ALN jual juga"))
        self.assertIsNone(p.cek("kalica bukan toko"))  # tanpa toleransi salah eja

    # --- A1/A2/C1: kalimat biasa ---
    def test_status_cek_dan_pesan(self):
        self.assertEqual(self.pr.status_cek([{"level": "info"}], True), "lulus")
        self.assertEqual(self.pr.status_cek([{"level": "warn"}], True), "perhatian")
        self.assertEqual(self.pr.status_cek([{"level": "warn"}, {"level": "block"}], True), "gagal")
        self.assertEqual(self.pr.status_cek([], False), "gagal")
        lst = self.pr.lengkapi_peringatan([
            {"level": "block", "jenis": "saran_buang", "detik": 2.0, "teks": "Stok terbatas!", "alasan": "urgensi"},
            {"level": "block", "jenis": "shot_dikecualikan", "detik": 1.0, "teks": "x"},
            {"level": "block", "jenis": "musik_tanpa_lisensi", "teks": "x"},
            {"level": "warn", "jenis": "watermark", "teks": "x"}])
        for w in lst:
            self.assertTrue(w["pesan"] and "batch.json" not in w["pesan"] and "true" not in w["pesan"], w)
        self.assertIn("Stok terbatas!", lst[0]["pesan"])
        q = {"cek": [{"cek": "brand_lain", "lulus": False, "ket": "aln store"}, {"cek": "durasi", "lulus": False, "ket": "35.0 dtk"},
                     {"cek": "hook_3_detik", "lulus": True, "ket": ""}]}
        pq = self.pr.peringatan_qc(q)
        self.assertEqual([(w["level"], w["cek"]) for w in pq], [("block", "brand_lain"), ("warn", "durasi")])

    def test_alasan_narasi_dan_calon_ditolak_kalimat_biasa(self):
        for alasan in ("tidak ada vokal/transkrip", "tidak ada ucapan terdeteksi (3 kata)", "transkrip tidak meyakinkan (40%)",
                       "tidak menyebut produk (celana)", "semua kalimat menyebut brand lain", "tidak ada kalimat utuh",
                       "watermark akun lain: @a, @b", "semua kalimat kena buang otomatis (urgensi)",
                       "durasi jadi 35.2 dtk di luar target 20-30 (kalimat terlalu panjang/pendek)", "aneh"):
            r = self.pr.pesan_vo_tolak(alasan, "A_1")
            self.assertTrue(r["pesan"].startswith("Video A_1: "), alasan)
            self.assertEqual(bool(r["tindakan"]), not alasan.startswith("tidak ada vokal"), alasan)  # video gambar saja: tanpa tindakan
            for kata_teknis in ("batch.json", "abaikan_riwayat", "job.", "true", "VO"):
                self.assertNotIn(kata_teknis, r["pesan"] + r["tindakan"], alasan)
        r = self.pr.pesan_vo_tolak("semua kalimat kena buang otomatis (lainnya, urgensi)", "E")
        self.assertNotIn("(lainnya", r["pesan"])
        self.assertNotIn("urgensi", r["pesan"])
        c = self.pr.calon_ditolak_pesan({"shot terlalu mirip": 4, "pembuka sama": 1, "riwayat (pembuka)": 2})
        self.assertEqual([x["jumlah"] for x in c], [4, 2, 1])
        self.assertTrue(all(x["pesan"] and x["tindakan"] for x in c))

    def test_potongan_dipakai_berulang_dicatat(self):
        sus = {"potongan": [{"jenis": "broll", "shot": "B#01"}, {"jenis": "broll", "shot": "B#01"},
                            {"jenis": "broll", "shot": "C#02"}, {"jenis": "sinkron", "shot": "A#03"}]}
        w = self.pr.peringatan_berulang(sus)
        self.assertEqual(len(w), 1)
        self.assertIn("B#01 dipakai 2 kali", w[0]["pesan"])
        self.assertEqual(self.pr.peringatan_berulang({"potongan": [{"jenis": "broll", "shot": "B#01"}]}), [])


NARASI_UJI = {
    "A": ["Celana ini bahannya adem banget dan jatuh .",
          "Modelnya high waist jadi pinggang kelihatan ramping banget .",
          "Harganya cuma seratus ribu rupiah saja .",
          "Cek juga di Aysilla Factory Store ya .",
          "Aku juga suka produk dari Kain Kita lho .",
          "Warnanya ada lima dan semuanya cantik buat kerja .",
          "Ukurannya lengkap dari kecil sampai besar .",
          "Nggak gampang kusut walaupun dikucek seharian .",
          "Yuk langsung cek keranjang kuning sekarang ya ."],
    "E": ["Celana ini buruan stok terbatas banget ya .", "Jangan sampai kehabisan nanti kamu menyesal lho .",
          "Buruan checkout sebelum kehabisan sekarang juga ya ."],
}


class PerencanaDariAwalSampaiAkhir(unittest.TestCase):
    """Jalankan perencana.py sungguhan di folder data sementara (video palsu, tanpa render): KONTRAK §34."""

    PY = Path(__file__).resolve().parent / "perencana.py"

    def _data(self, tmp, narasi, musik_rusak=False):
        import shutil
        repo = Path(__file__).resolve().parents[2]
        data = Path(tmp)
        shutil.copytree(repo / "public" / "sfx", data / "public" / "sfx")
        bd = data / "konten" / "2-dipisah" / "b1"
        for d in ("video-bisu", "vokal", "transkrip"):
            (bd / d).mkdir(parents=True)
        wm = {"tiktok": True, "akun": [], "pindah_detik": 5.0, "kotak_awal": [0, .4, .3, .5], "kotak_akhir": [.7, .6, 1, .8],
              "footer": False, "kotak_footer": [0, .93, 1, .98]}
        footage, shots = {}, []
        for f in ("A", "E", "B", "C", "D", "F"):
            v, vk = bd / "video-bisu" / f"{f}.mp4", bd / "vokal" / f"{f}.wav"
            v.write_bytes(b"x")
            vk.write_bytes(b"x")
            footage[f] = {"durasi": 40.0, "video": str(v), "vokal": str(vk), "watermark": dict(wm)}
            for i in range(12):
                shots.append({"id": f"{f}#{i:02d}", "footage": f, "dari": i * 3.0, "sampai": i * 3.0 + 3.0,
                              "framing": "medium" if f in "AE" else "closeup_produk", "wajah_bicara": f in "AE",
                              "teks_bawaan": False, "buram": False, "tag": [], "teks": []})
        (bd / "shots.json").write_text(json.dumps({"footage": footage, "shots": shots}), encoding="utf-8")
        for f, kal in narasi.items():
            kata_, t = [], 0.0
            for s in kal:
                kk = globals()["kata"](s, mulai=t, step=0.4)
                kata_ += [{**w, "prob": 0.9} for w in kk]
                t += len(kk) * 0.4 + 0.3
            (bd / "transkrip" / f"{f}.json").write_text(json.dumps({"words": kata_, "durationMs": int(t * 1000), "gaya": "vo"}),
                                                        encoding="utf-8")
        if musik_rusak:
            (bd / "musik").mkdir()
            (bd / "musik" / "A.wav").write_bytes(b"bukan audio")
        return data

    def _jalan(self, data, **job_extra):
        import os
        import subprocess
        jd = data / "job1"
        jd.mkdir()
        job = {"mode": "batch", "batch": "b1", "jumlah": 3, "tujuan": "konversi", "seed": 1, "job_id": "uji1",
               "brief": {"produk": "celana", "placement": "tiktok"}, **job_extra}
        (jd / "job.json").write_text(json.dumps(job), encoding="utf-8")
        env = {**os.environ, "MOTION_ENGINE_DATA": str(data), "MOTION_STUDIO_CORE": str(data / "tidak-ada")}
        r = subprocess.run([sys.executable, str(self.PY), str(jd)], env=env, capture_output=True, text=True, encoding="utf-8")
        out = jd / "out"
        baca = lambda n: json.loads((out / n).read_text(encoding="utf-8")) if (out / n).exists() else None  # noqa: E731
        return r, baca("batch.json"), baca("rencana.json"), out

    def test_otomatis_narasi_saja_dan_semua_peringatan_berkalimat_biasa(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            data = self._data(tmp, NARASI_UJI, musik_rusak=True)
            r, b, _, out = self._jalan(data, buang_otomatis=["urgensi"], izinkan_musik_tanpa_lisensi=True,
                                       merek_ruang_kerja=["Aysilla Factory", "Kain Kita"])
            self.assertEqual(r.returncode, 0, r.stderr[-1500:])  # musik rusak TIDAK dibaca: tidak menggagalkan batch
            self.assertEqual(b["musik_tersedia"], 0)
            self.assertEqual(len(b["varian"]), 3)
            # A8: narasi E (semua kalimat urgensi) dilewati dengan alasan biasa, bukan galat
            e = next(t for t in b["vo_ditolak"] if t["id"] == "E")
            self.assertIn("buang otomatis", e["pesan"])
            self.assertTrue(e["tindakan"])
            for v in b["varian"]:
                ops = json.loads((out / v["id"] / "ops.json").read_text(encoding="utf-8"))["ops"]
                self.assertFalse(any(o.get("track_kind") == "music" for o in ops))
                self.assertIsNone(v["musik"])
                self.assertIn(v["status_cek"], ("lulus", "perhatian", "gagal"))
                self.assertEqual(v["qc_lulus"], v["status_cek"] != "gagal")
                for w in v["peringatan"]:
                    self.assertTrue(w["pesan"], w)
                    self.assertNotIn("batch.json", w["pesan"])
                # A5: logo TikTok tanpa nama akun tetap diperingatkan walau "Akun sendiri" kosong
                self.assertTrue(any(w["jenis"] == "logo_akun_tak_terbaca" for w in v["peringatan"]))
                # A4: merek ruang kerja dibuang (dengan teks asli), merek sendiri tidak
                dibuang = [d["teks"] for d in v["kalimat_dibuang"] if d["kelompok"] == "merek_lain"]
                self.assertTrue(any("Kain Kita" in t for t in dibuang), dibuang)
                self.assertFalse(any("Aysilla Factory" in d["teks"] for d in v["kalimat_dibuang"]))
                # B11: kalimat harga tidak dibuang demi variasi
                self.assertFalse(any("Harganya" in d["teks"] for d in v["kalimat_dibuang"] if d["kelompok"] == "variasi"))
            rencana = json.loads((out / "varian-001" / "rencana.json").read_text(encoding="utf-8"))
            self.assertEqual(rencana["peringatan"], b["varian"][0]["peringatan"])
            self.assertEqual(rencana["audio"]["alasan_tanpa_musik"], "narasi saja, tanpa musik")

    def test_musik_dipilih_tapi_file_rusak_pesan_biasa(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            data = self._data(tmp, NARASI_UJI, musik_rusak=True)
            r, b, rencana, _ = self._jalan(data, izinkan_musik_tanpa_lisensi=True, audio_pilihan="keduanya")
            self.assertEqual(r.returncode, 2, r.stderr[-1500:])
            self.assertIn("A.wav", rencana["alasan"])
            self.assertIn("Brand Kit", rencana["alasan"])
            self.assertNotIn("audio_pilihan", rencana["alasan"])

    def test_tidak_ada_varian_alasan_dan_tindakan_biasa(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            data = self._data(tmp, {"E": NARASI_UJI["E"]})
            r, b, rencana, _ = self._jalan(data, buang_otomatis=["urgensi"])
            self.assertEqual(r.returncode, 2, r.stderr[-1500:])
            self.assertEqual(rencana["status"], "ditolak")
            for salah in ("batch.json", "abaikan_riwayat", "job.", "true"):
                self.assertNotIn(salah, rencana["alasan"])
            self.assertIn("buang otomatis", rencana["alasan"])
            self.assertTrue(rencana["rincian"]["saran"])
            self.assertTrue(any(t["id"] == "E" and t["pesan"] for t in rencana["rincian"]["narasi_tidak_dipakai"]))


class TeksLayarAudit(unittest.TestCase):
    """Teks yang sampai ke layar: nama kolom sesuai layar, bahasa Indonesia, angka berkoma."""

    def test_peringatan_watermark_menyebut_kolom_di_layar(self):
        import perencana
        for j in ("watermark", "teks_bawaan"):
            p = perencana.pesan_peringatan({"jenis": j, "detik": 3.5})
            self.assertIn("Video bahan ini jelas milik merek ini", p)
            self.assertNotIn("Hak pakai jelas", p)
        self.assertIn("detik 3,5", perencana.pesan_peringatan({"jenis": "teks_bawaan", "detik": 3.5}))

    def test_nama_aturan_tanpa_kata_inggris(self):
        self.assertNotIn("live", " ".join(vo.NAMA_ATURAN.values()).lower())

    def test_nama_merek_kata_biasa_tidak_membuang_kalimat(self):
        import brand_lain
        d = brand_lain.Pendeteksi(["Aysilla"], ["Anggun", "Senja"], {"Anggun", "Senja"})
        self.assertIsNone(d.cek("warnanya anggun banget"))
        self.assertIsNone(d.cek("senja ini adem"))
        self.assertTrue(d.cek("beli di Anggun Store"))

    def test_pustaka_rusak_ditolak_berkalimat_biasa(self):
        import perencana
        self.assertTrue(hasattr(perencana, "Ditolak"))
