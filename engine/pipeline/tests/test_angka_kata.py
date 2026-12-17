"""§36 angka -> kata sebelum dibacakan: .venv/Scripts/python -m unittest pipeline/tests/test_angka_kata.py"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import angka_kata as a  # noqa: E402
import tts  # noqa: E402


class TesAngkaKata(unittest.TestCase):
    def test_bilang(self):
        for n, k in [(0, "nol"), (11, "sebelas"), (15, "lima belas"), (100, "seratus"), (1000, "seribu"),
                     (1100, "seribu seratus"), (99000, "sembilan puluh sembilan ribu"), (150000, "seratus lima puluh ribu"),
                     (1500000, "satu juta lima ratus ribu"), (2026, "dua ribu dua puluh enam")]:
            self.assertEqual(a.bilang(n), k)

    def test_kalimat_jualan(self):
        for tulis, baca in [
            ("Cuma 99rb aja!", "Cuma sembilan puluh sembilan ribu aja!"),
            ("Harga Rp 150.000 saja.", "Harga seratus lima puluh ribu rupiah saja."),
            ("Rp. 99.000,", "sembilan puluh sembilan ribu rupiah,"),
            ("cuma Rp99rb", "cuma sembilan puluh sembilan ribu rupiah"),
            ("omzet Rp 1,5 juta.", "omzet satu koma lima juta rupiah."),
            ("diskon 50% hari ini", "diskon lima puluh persen hari ini"),
            ("diskon 50 % ya", "diskon lima puluh persen ya"),
            ("ukuran S, M, L, XL, XXL.", "ukuran es, em, el, eks el, dobel eks el."),
            ("ada S-XL dan 3XL", "ada es sampai eks el dan tiga eks el"),
            ("ukuran 28-36", "ukuran dua puluh delapan sampai tiga puluh enam"),
            ("beli 2x lipat", "beli dua kali lipat"),
            ("no. 5 ke-2 ke-1", "nomor lima kedua pertama"),
            ("WA 0812-3456-7890", "WA nol delapan satu dua, tiga empat lima enam, tujuh delapan sembilan nol"),
            ("jam 10.30 ya", "jam sepuluh lewat tiga puluh ya"),
            ("berat 70kg, dll.", "berat tujuh puluh kilo, dan lain lain."),
            ("Halo kak, ini lus pens.", "Halo kak, ini lus pens."),
            ("saya no drama", "saya no drama"),
        ]:
            self.assertEqual(a.bacakan(tulis), baca, tulis)
            self.assertNotRegex(a.bacakan(tulis), r"\d|%")

    def test_temuan_auditor(self):
        for tulis, baca in [
            ("panjang 120 cm ya", "panjang seratus dua puluh senti ya"),
            ("berat 2 kg, 99 rb aja", "berat dua kilo, sembilan puluh sembilan ribu aja"),
            ("lebar 2 m dan 3m", "lebar dua meter dan tiga meter"),
            ("omzet 3M setahun", "omzet tiga miliar setahun"),
            ("promo 12.12 besok", "promo dua belas dua belas besok"),
            ("cuma 1.1 juta", "cuma satu koma satu juta"),
            ("potong 1/2 harga", "potong setengah harga"),
            ("sisa 3/4 stok", "sisa tiga per empat stok"),
            ("mulai 17/12 ya", "mulai tujuh belas desember ya"),
            ("tgl 1/2 ya", "tanggal satu februari ya"),
            ("17/12/2026", "tujuh belas desember dua ribu dua puluh enam"),
            ("ukuran 28/30", "ukuran dua puluh delapan, tiga puluh"),
            ("size M dan 28 M", "size em dan dua puluh delapan em"),
            ("pakai x ray", "pakai x ray"),
        ]:
            self.assertEqual(a.bacakan(tulis), baca, tulis)

    def test_subtitle_tetap_tulisan_asli(self):
        teks, grup = tts.susun_ucapan("Harga Rp 99.000 diskon 50% ya.", {})
        self.assertEqual(teks, "Harga sembilan puluh sembilan ribu rupiah diskon lima puluh persen ya.")
        self.assertEqual([w for g in grup for w in g["kata"]], ["Harga", "Rp", "99.000", "diskon", "50%", "ya."])
        self.assertEqual(teks[grup[1]["awal"]:grup[1]["akhir"] + 1], "sembilan puluh sembilan ribu rupiah")

    def test_kamus_brand_menang(self):
        self.assertEqual(tts.susun_ucapan("Ukuran XL dan 50%", {"XL": "ekstra lardj", "50%": "setengah"})[0],
                         "Ukuran ekstra lardj dan setengah")
        self.assertEqual(tts.susun_ucapan("Paket A", {"Paket A": "paket 2 in 1"})[0], "paket dua in satu")


class TesThread(unittest.TestCase):
    def test_suara_mesin_maks_2_thread(self):
        import os
        import subprocess
        kode = ("import sys,os; sys.path.insert(0, sys.argv[1]); import suara_mesin; "
                "print([os.environ[k] for k in ('OMP_NUM_THREADS','MKL_NUM_THREADS','OPENBLAS_NUM_THREADS','NUMEXPR_NUM_THREADS')])")
        r = subprocess.run([sys.executable, "-c", kode, str(Path(__file__).resolve().parents[1])],
                           capture_output=True, text=True, env={**os.environ, "OMP_NUM_THREADS": "8"})
        self.assertEqual(r.stdout.strip(), "['2', '2', '2', '2']", r.stderr[-500:])


if __name__ == "__main__":
    unittest.main()
