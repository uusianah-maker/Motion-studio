"""§23.7 pengaman suara jadi (tanpa GPU, mesin latih dipalsukan):
.venv/Scripts/python -m unittest pipeline/tests/test_suara_pengaman.py"""

import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

PIPE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(PIPE), str(PIPE / "tests"), str(PIPE / "visual")]
import beban  # noqa: E402
import suara_mesin as sm  # noqa: E402
import suara_profil as sp  # noqa: E402
from test_suara_profil import tulis, ucapan  # noqa: E402

LATIH = "2026-11-24T02:09:28"
CID = "m20261124020928"


class Pengaman(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.f = self.tmp / "konten" / "suara" / "owner"
        (self.f / "model" / "applio").mkdir(parents=True)
        (self.f / "contoh").mkdir()
        (self.f / "model" / "info.json").write_text('{"backend":"applio"}', encoding="utf-8")
        (self.f / "model" / "openvoice_se.pth").write_bytes(b"se-asli")
        (self.f / "model" / "applio" / "owner.pth").write_bytes(b"suara-ayu")
        (self.f / "model" / "applio" / "owner.index").write_bytes(b"index-ayu")
        (self.f / "contoh" / "ayu.wav").write_bytes(b"rekaman-ayu")
        self.profil({"$media:ayu": self.entri("contoh/ayu.wav", "ayu", 448.0, "2026-11-23T01:59:02")})
        p = mock.patch.object(sp, "DATA", self.tmp)
        p.start(), self.addCleanup(p.stop)
        p = mock.patch.object(beban, "kunci_ai", lambda *a, **k: contextlib.nullcontext())
        p.start(), self.addCleanup(p.stop)

    @staticmethod
    def entri(file, sha, dtk, kapan):
        return {"sha256": sha, "file": file, "durasi": dtk, "durasi_bersih": dtk, "snr_db": 40.0, "musik": False,
                "clipping": False, "dipakai": True, "alasan": None, "ditambah": kapan}

    def profil(self, contoh):
        (self.f / "profil.json").write_text(json.dumps({
            "schema": "suara-profil-data/1", "profil": "owner", "nama": "Suara owner", "contoh": contoh, "versi_model": 1,
            "dilatih_pada": LATIH, "backend": "applio", "perlu_latih_ulang": False, "suara_dasar": "Andika"}), encoding="utf-8")

    def data(self):
        return json.loads((self.f / "profil.json").read_text(encoding="utf-8"))

    def jalan(self, cfg, sumber=None):
        job = self.tmp / "job"
        job.mkdir(exist_ok=True)
        (job / "job.json").write_text(json.dumps({"suara_profil": cfg, "sumber": [
            {"kunci": k, "path": str(p)} for k, p in (sumber or {}).items()]}), encoding="utf-8")
        with contextlib.redirect_stdout(io.StringIO()):
            kode = sp.jalankan(job)
        return kode, json.loads((job / "out" / "suara_profil.json").read_text(encoding="utf-8"))

    def model(self):
        return (self.f / "model" / "applio" / "owner.pth").read_bytes()

    def baru(self):
        return tulis(self.tmp / "baru.wav", ucapan(30, 2.0, seed=7))

    def test_periksa_rekaman_baru_tidak_menyembunyikan_suara(self):
        kode, lap = self.jalan({"tambah_contoh": ["$media:x"]}, {"$media:x": self.baru()})
        self.assertEqual(kode, 0)
        d = self.data()
        self.assertFalse(d["perlu_latih_ulang"])  # syarat tts.py menampilkan suara
        self.assertTrue(d["versi_model"] and d["contoh_baru"])
        self.assertEqual((lap["status"], lap["suara_terpasang"], lap["contoh_baru"]), ("perlu_latih_ulang", True, True))
        self.assertEqual(self.model(), b"suara-ayu")
        self.assertEqual((self.f / "cadangan" / CID / "model" / "applio" / "owner.pth").read_bytes(), b"suara-ayu")
        self.assertEqual(list(d["contoh_model"]), ["$media:ayu"])  # rekaman baru bukan bagian suara jadi

    def test_hapus_rekaman_pembentuk_suara_filenya_disimpan(self):
        kode, _ = self.jalan({"hapus_contoh": ["$media:ayu"]})
        self.assertEqual(kode, 0)
        self.assertFalse(self.data()["perlu_latih_ulang"])
        self.assertTrue((self.f / "contoh" / "ayu.wav").is_file())

    def test_profil_lama_yang_sudah_tersembunyi_muncul_lagi(self):
        d = self.data()
        d["perlu_latih_ulang"] = True
        (self.f / "profil.json").write_text(json.dumps(d), encoding="utf-8")
        self.jalan({})
        self.assertEqual((self.data()["perlu_latih_ulang"], self.data()["contoh_baru"]), (False, True))

    def latih_palsu(self, perintah, isi, rentang=(0, 100)):
        self.assertEqual((self.f / "cadangan" / CID / "model" / "applio" / "owner.pth").read_bytes(), b"suara-ayu")
        (self.f / "model" / "applio" / "owner.pth").write_bytes(b"suara-campur")
        (self.f / "model" / "applio" / "owner.index").write_bytes(b"index-campur")
        return {"backend": "applio"}

    def test_latih_ulang_dicadangkan_lalu_bisa_dikembalikan(self):
        import tts
        backend = mock.Mock()
        with mock.patch.object(sp, "jalan_mesin", self.latih_palsu), mock.patch.dict(tts.BACKEND, {"owner": backend}):
            kode, lap = self.jalan({"tambah_contoh": ["$media:x"], "latih": True}, {"$media:x": self.baru()})
        self.assertEqual((kode, lap["status"], self.model()), (0, "siap", b"suara-campur"))
        self.assertEqual([c["id"] for c in lap["cadangan"]], [CID])
        self.assertEqual(sorted(self.data()["contoh_model"]), ["$media:ayu", "$media:x"])

        kode, lap = self.jalan({"pulihkan": CID})
        self.assertEqual((kode, lap["status"], self.model()), (0, "siap", b"suara-ayu"))
        self.assertEqual((self.f / "model" / "applio" / "owner.index").read_bytes(), b"index-ayu")
        d = self.data()
        self.assertEqual((list(d["contoh"]), d["dilatih_pada"], d["versi_model"]), (["$media:ayu"], LATIH, 1))
        self.assertEqual(len(lap["cadangan"]), 1)  # hasil latihan yang diganti juga tersimpan

    def test_rekaman_kurang_tidak_menurunkan_suara_jadi(self):
        self.profil({"$media:ayu": self.entri("contoh/ayu.wav", "ayu", 100.0, "2026-11-23T01:59:02")})
        with mock.patch.object(sp, "jalan_mesin") as mesin:
            kode, lap = self.jalan({"latih": True})
        mesin.assert_not_called()
        self.assertEqual((kode, lap["status"], self.model()), (0, "siap", b"suara-ayu"))
        self.assertIn("tetap dipakai", lap["alasan"])

    def test_cadangan_gagal_berarti_tidak_ada_yang_diubah(self):
        with mock.patch.object(sp.shutil, "copy2", side_effect=OSError("disk penuh")):
            with self.assertRaises(RuntimeError):
                self.jalan({"hapus_contoh": ["$media:ayu"]})
        self.assertEqual(list(self.data()["contoh"]), ["$media:ayu"])
        self.assertEqual(self.model(), b"suara-ayu")

    def test_id_salinan_tidak_sah_ditolak(self):
        for cfg in ({"pulihkan": "../x"}, {"pulihkan": "m1"}, {"pulihkan": CID, "latih": True}):
            kode, lap = self.jalan(cfg)
            self.assertEqual((kode, lap["status"]), (2, "ditolak"), cfg)
        self.assertEqual(self.model(), b"suara-ayu")

    def test_salinan_lama_dibatasi_yang_asli_tetap(self):
        for i in range(8):
            d = self.data()
            d["dilatih_pada"] = f"2026-12-0{i + 1}T00:00:00"
            sp.cadangkan_suara(self.f, d)
        ids = [n for n, _ in sp.daftar_cadangan(self.f)]
        self.assertEqual((len(ids), ids[0], ids[-1]), (5, "m20261201000000", "m20261208000000"))

    def test_pasang_model_gagal_menyalin_tidak_merusak_model(self):
        bobot = self.tmp / "g.pth"
        bobot.write_bytes(b"baru")
        with self.assertRaises(OSError):
            sm.pasang_model(self.f / "model", bobot, self.tmp / "tidak-ada.index")
        self.assertEqual(self.model(), b"suara-ayu")
        sm.pasang_model(self.f / "model", bobot, None)
        self.assertEqual(self.model(), b"baru")
        self.assertFalse((self.f / "model" / "applio" / "owner.index").exists())


if __name__ == "__main__":
    unittest.main()
