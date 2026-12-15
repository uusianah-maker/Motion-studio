"""Des 2026 (keputusan owner): posisi bawaan caption/subtitle x 0.47, y 0.75 di semua jalur mesin.

Pakai: .venv/Scripts/python -I -m unittest discover -s pipeline/tests -p test_caption_bawaan.py
"""

import random
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
sys.path.insert(0, str(ROOT / "pipeline" / "batch"))
import ops  # noqa: E402
from ops import CAPTION_X, CAPTION_Y, susun  # noqa: E402

BK = {"warna": {"caption": "#FFFFFF", "outline": "#000000", "aksen": "#FFCC00", "latar_gelap": "#000000"},
      "kapital": "kata_kunci", "superlatif_dilarang": [], "logo": "", "nama": "A"}


def props_generate(y=CAPTION_Y):
    caps, t = [], 0
    for i, w in enumerate("Males nyetrika celana? Ini Loose Pants anti kusut, cek keranjang kuning sekarang!".split()):
        caps.append({"text": w, "startMs": t, "endMs": t + 350, "pageBreakAfter": i % 3 == 2, "emphasis": False})
        t += 400
    props = {"segments": [{"startFrame": 0, "endFrame": 120}, {"startFrame": 150, "endFrame": 300}],
             "captions": caps, "style": {"captionCenterY": y}, "hook": {"text": "Males nyetrika", "startMs": 0, "endMs": 1000},
             "outroTagline": "Cek keranjang", "outroSeconds": 2.5, "sfx": [], "framing": [], "zoomThroughs": []}
    laporan = {"originalSec": 10.0, "originalMs": 10000, "removed": [], "kataKunci": [], "superlatifDisembunyikan": [],
               "doubts": [], "peringatan": [], "posisiCaption": {"y": y, "kandidat": []}}
    return props, laporan


class KonstantaBawaan(unittest.TestCase):
    def test_nilai_kontrak(self):
        self.assertEqual((CAPTION_X, CAPTION_Y), (0.47, 0.75))

    def test_generate_subtitle_pakai_konstanta(self):
        props, lap = props_generate()
        _, doc, qc = susun(props, lap, BK, placement="tiktok", root=ROOT)
        subs = [o for o in doc["ops"] if o.get("track_kind") == "subtitle"]
        self.assertTrue(subs)
        self.assertTrue(all(o["style"]["x"] == 0.47 and o["style"]["y"] == 0.75 for o in subs))
        # 0.75 + setengah tinggi caption tetap di atas 15 % bawah (tombol platform)
        self.assertTrue(next(b for b in qc["butir"] if b["butir"] == "caption tidak di 15% bawah")["lulus"])

    def test_hook_tidak_ikut_pindah(self):
        props, lap = props_generate()
        _, doc, _ = susun(props, lap, BK, placement="tiktok", root=ROOT)
        hook = [o for o in doc["ops"] if o.get("track_kind") == "text" and o["start_ms"] == 0][0]
        self.assertEqual(hook["style"]["x"], 0.5)
        self.assertLess(hook["style"]["y"], 0.5)


class PosisiCaptionBawaan(unittest.TestCase):
    def test_default_baru_tanpa_wajah(self):
        from posisi_caption import BATAS_BAWAH, KANDIDAT, SETENGAH_TINGGI, pilih_y
        y, _ = pilih_y([[]] * 10)
        self.assertEqual(y, 0.75)
        self.assertLessEqual(0.75 + SETENGAH_TINGGI, BATAS_BAWAH)
        self.assertIn(0.75, KANDIDAT)
        self.assertIn(0.72, KANDIDAT)  # cadangan terdekat tetap ada

    def test_wajah_di_075_pindah(self):
        from posisi_caption import SETENGAH_TINGGI, pilih_y
        y, _ = pilih_y([[(0.62, 0.86)]] * 10)
        self.assertTrue(y + SETENGAH_TINGGI <= 0.62 or y - SETENGAH_TINGGI >= 0.86)

    def test_preset_tetap_menang(self):
        from posisi_caption import pilih_y
        self.assertEqual(pilih_y([[]] * 10, default=0.6)[0], 0.6)

    def test_sampel_pusat_wajah(self):
        from posisi_caption import sampel_pusat
        lengkap = [[(0.1, 0.4, 0.45, 0.25), (0.5, 0.55, 0.8, 0.52)], [], [(0.12, 0.42, 0.5, 0.27)]]
        self.assertEqual(sampel_pusat(lengkap, 1.0), [[0, 0.45, 0.25], [2000, 0.5, 0.27]])  # wajah terbesar


class BatchDanBeatSpotBawaan(unittest.TestCase):
    def setUp(self):
        import matcher
        import perencana
        import test_batch as tb
        import vo
        self.pr = perencana
        rv = vo.susun(tb.vo_sintetis(), random.Random(1), (10, 28))
        sus = matcher.susun_shot(rv, tb.lib_sintetis(), {"A", "B", "C"}, random.Random(3))
        self.v = {"id": "varian-001", "vo": "A", "rv": rv, "susunan": sus, "musik": None, "durasi": sus["durasi"],
                  "hook": {"teks": "Celana adem", "dari": 0.0, "sampai": 2.0}, "cta": "Cek keranjang kuning",
                  "caption": perencana.frasa_caption(rv["kalimat"], sus["vo_klip"])}
        self.brand = {"warna": {"caption": "#ffffff", "outline": "#000000", "aksen": "#ffffff", "latar_gelap": "#111111"},
                      "preset": {}, "aset": [], "penutup": {}, "kata_kunci": [], "cta": {}}

    def test_batch_caption_bawaan_dan_preset(self):
        ops_ = self.pr.buat_ops(self.v, self.brand, "u3", False)[0]
        sub = [o for o in ops_ if o.get("track_kind") == "subtitle"]
        self.assertTrue(sub and all((o["style"]["x"], o["style"]["y"]) == (0.47, 0.75) for o in sub))
        ops2 = self.pr.buat_ops(self.v, self.brand, "u3", False, {"caption": {"y": 0.36}})[0]
        sub2 = [o for o in ops2 if o.get("track_kind") == "subtitle"]
        self.assertTrue(sub2 and all(o["style"]["y"] == 0.36 for o in sub2))  # preset eksplisit menang

    def test_beatspot_vo_caption_bawaan(self):
        import beatspot
        idx = {"kalimat": [{"teks": "Celana ini adem banget", "mulai": 0.0, "akhir": 3.0, "kata": []}]}
        ops_ = []
        beatspot.pasang_vo(ops_, {"media": "$vo:x", "subtitle": True}, idx, 3000, self.brand, {}, False)
        sub = [o for o in ops_ if o.get("track_kind") == "subtitle"]
        self.assertTrue(sub and all((o["style"]["x"], o["style"]["y"]) == (0.47, 0.75) for o in sub))
        ops2 = []
        beatspot.pasang_vo(ops2, {"media": "$vo:x", "subtitle": True}, idx, 3000, self.brand, {"caption": {"y": 0.6}}, False)
        self.assertTrue(all(o["style"]["y"] == 0.6 for o in ops2 if o.get("track_kind") == "subtitle"))


class EditBawah(unittest.TestCase):
    def test_konstanta_dipakai_edit(self):
        teks = (ROOT / "pipeline" / "edit.py").read_text(encoding="utf-8")
        self.assertNotIn("0.72", teks)  # tidak ada lagi angka 0.72 bawaan di Generate
        self.assertIn("CAPTION_Y", teks)
        self.assertIs(ops.CAPTION_Y, CAPTION_Y)


if __name__ == "__main__":
    unittest.main()
