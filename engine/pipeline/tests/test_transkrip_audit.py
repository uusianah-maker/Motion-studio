"""Audit suara 17 Des (temuan 10, 11, 15): "ulang" biasa dan daftar ukuran tidak boleh hilang; take ulang
dan deret angka karangan Whisper tetap dibuang."""
import sys
import unittest
from pathlib import Path

PIPELINE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PIPELINE))
sys.path.insert(0, str(PIPELINE / "batch"))
from autocut import mark_removals  # noqa: E402
from karangan import bersihkan  # noqa: E402


def W(teks, prob=0.9, jeda=()):
    """jeda = {indeks kata: ms jeda tambahan SEBELUM kata itu}."""
    jeda, t, out = dict(jeda), 0, []
    for i, x in enumerate(teks.split()):
        t += jeda.get(i, 0)
        out.append({"text": x, "startMs": t, "endMs": t + 250, "prob": prob})
        t += 300
    return out


def sisa(words):
    mark_removals(words)
    return " ".join(w["text"] for w in words if not w["cut"])


class Ulang(unittest.TestCase):
    def test_ulang_biasa_tidak_dipotong(self):
        for s in ["Banyak yang order ulang karena bahannya adem.",
                  "Aku udah beli ulang tiga kali lho.",
                  "Ini cocok buat kado ulang tahun.",
                  "Ulang tahun toko kita, diskon semua.",
                  "Kalau habis tinggal pesan ulang ya kak.",
                  "Cuci, jemur, pakai ulang.",
                  "Kalau salah ulang aja ordernya.",
                  "Jangan lupa order ulang jangan lupa follow."]:
            with self.subTest(s):
                self.assertEqual(sisa(W(s)), s)

    def test_ulang_sesudah_jeda_tapi_masih_bagian_kalimat(self):
        s = "Hari ini ulang tahun toko kami."
        self.assertEqual(sisa(W(s, jeda={2: 800})), s)

    def test_aba_aba_eh_bentar(self):
        w = W("Jadi celana ini tuh eh bentar, ulang. Jadi celana ini bagus banget.")
        self.assertEqual(sisa(w), "Jadi celana ini bagus banget.")

    def test_aba_aba_berdiri_sendiri_di_antara_jeda(self):
        w = W("Jadi bahannya itu ulang Bahannya adem.", jeda={3: 600, 4: 900})
        self.assertEqual(sisa(w), "Bahannya adem.")

    def test_aba_aba_karena_kalimat_diulang(self):
        w = W("Celana ini tuh ulang ya celana ini adem.")
        self.assertEqual(sisa(w), "ya celana ini adem.")

    def test_ulang_tanpa_bukti_ditandai_ragu(self):
        w = W("Nanti videonya aku ulang biar jelas.")
        mark_removals(w)
        self.assertTrue(all(not x["cut"] for x in w))
        self.assertIn("tidak dipotong", w[3]["doubt"])


class DeretAngka(unittest.TestCase):
    def bersih(self, teks, prob=0.9):
        w = W(teks, prob)
        r = bersihkan(w, 3)
        return " ".join(x["text"] for x in w), r

    def test_daftar_ukuran_tetap(self):
        for s in ["ukuran ada 28, 30, 32, 34, 36 ya kak", "nomor 36 37 38 39 40 41 ready",
                  "harganya 30 .000, 40 .000, 50 .000 aja", "satu paket 1 2 3 4 5"]:
            with self.subTest(s):
                self.assertEqual(self.bersih(s), (s, {}))

    def test_karangan_angka_kembar_dibuang(self):
        self.assertEqual(self.bersih("5 .5 .5 .5 .4 Visi"), ("Visi", {"angka": 5}))
        self.assertEqual(self.bersih("halo 0 0 0 0 0 kak"), ("halo kak", {"angka": 5}))
        self.assertEqual(self.bersih("halo . . . . . kak"), ("halo kak", {"angka": 5}))

    def test_karangan_angka_ragu_dibuang(self):
        self.assertEqual(self.bersih("12 7 93 4 18", prob=0.1), ("", {"angka": 5}))

    def test_kembar_di_dalam_deret_wajar_dibuang_sebagian(self):
        teks, r = self.bersih("28 30 32 34 36 38 5 5 5 5")
        self.assertEqual((teks, r), ("28 30 32 34 36 38", {"angka": 4}))


class KosakataNarasi(unittest.TestCase):
    def test_kosakata_brand_tidak_diubah_kamus(self):
        import json
        import tempfile

        import vo

        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "transkrip").mkdir()
            kata = W("Bahan katun rayon adem.")
            (Path(d) / "transkrip" / "a.json").write_text(json.dumps({"words": kata, "gaya": "vo"}), encoding="utf-8")
            lib = {"footage": {"a": {"vokal": True, "durasi": 5.0}}}
            asli = vo.cek_ucapan
            vo.cek_ucapan = lambda tr: {"status": "ok"}
            try:
                def teks(kosakata):
                    brand = {"kamus_kata": {"katun rayion": "katun premium"}, "kosakata_whisper": kosakata}
                    layak, _ = vo.kandidat(Path(d), lib, brand, [])
                    return layak[0]["kalimat"][0]["teks"]

                self.assertEqual(teks([]), "Bahan katun premium adem.")  # tanpa kosakata: kamus toleran mengubah
                self.assertEqual(teks(["katun rayon"]), "Bahan katun rayon adem.")
            finally:
                vo.cek_ucapan = asli


if __name__ == "__main__":
    unittest.main()
