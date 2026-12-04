"""Des 2026: gerak zoom halus + titik zoom (wajah) + sambungan potongan halus di Generate & Batch Remix.

Pakai: .venv/Scripts/python -I -m unittest discover -s pipeline/tests -p test_gerak_framing.py
"""

import math
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
sys.path.insert(0, str(ROOT / "pipeline" / "batch"))
sys.path.insert(0, str(ROOT / "pipeline" / "visual"))
import ops  # noqa: E402
from ops import (CAPTION_Y, JANGKAR_BAWAAN, PUNCH_SAMBUNG, ZT_SKALA, framing_generate, geser_keyframe, gerak_framing,  # noqa: E402
                 jangkar_zoom, pasang_keyframe, punch_in, punch_sambung, susun)

BK = {"warna": {"caption": "#FFFFFF", "outline": "#000000", "aksen": "#FFCC00", "latar_gelap": "#000000"},
      "kapital": "kata_kunci", "superlatif_dilarang": [], "logo": "", "nama": "A"}


def ease(nama, p):
    """Salinan app keyframes.ts easeOf."""
    return {"ease": 0.5 - 0.5 * math.cos(math.pi * p), "in": p ** 3, "out": 1 - (1 - p) ** 3,
            "lembut": 1 - (1 - p) ** 5}.get(nama, p)


def kf_di(kfs, ms):
    """Salinan app keyframeAt (scale, x, y)."""
    if not kfs:
        return 1.0, 0.0, 0.0
    v = lambda k: (k["scale"], k.get("x", 0.0), k.get("y", 0.0))  # noqa: E731
    if ms <= kfs[0]["at_ms"]:
        return v(kfs[0])
    for a, b in zip(kfs, kfs[1:]):
        if ms < b["at_ms"]:
            p = ease(b["ease"], (ms - a["at_ms"]) / (b["at_ms"] - a["at_ms"]))
            return tuple(x + (y - x) * p for x, y in zip(v(a), v(b)))
    return v(kfs[-1])


def kurva_skala(klip_video, efek, total_ms, fps=30):
    """Skala efektif per frame (keyframe klip x efek zoom track effects) + frame yang merupakan potongan."""
    out, potong = [], set()
    prev = None
    for f in range(int(total_ms * fps / 1000)):
        t = f * 1000 / fps
        o = next((c for c in klip_video if c["start_ms"] <= t < c["start_ms"] + c["duration_ms"]), None)
        if o is None:
            continue
        if prev is not None and o is not prev:
            potong.add(len(out))
        prev = o
        s = kf_di(o.get("keyframes"), t - o["start_ms"])[0]
        for e in efek:
            a, b = e["start_ms"], e["start_ms"] + e["duration_ms"]
            if a <= t < b:
                s *= e["effect"]["scale"]
            if abs(t - a) < 1000 / fps or abs(t - b) < 1000 / fps:
                potong.add(len(out))  # efek "cut" = lompatan disengaja di sambungan
        out.append(s)
    return out, potong


class TitikZoom(unittest.TestCase):
    def test_bawaan_dan_jepit(self):
        self.assertEqual(jangkar_zoom(None), JANGKAR_BAWAAN)
        self.assertEqual(jangkar_zoom([0.5, 0.3]), (0.5, 0.3))
        ax, ay = jangkar_zoom([0.95, 0.9], 0.75)  # salah deteksi di area caption
        self.assertEqual(ax, 0.8)
        self.assertLessEqual(ay, 0.75 - 0.12 + 1e-9)
        self.assertGreaterEqual(jangkar_zoom([0.5, 0.02])[1], 0.15)  # ruang kepala
        self.assertGreaterEqual(jangkar_zoom([0.5, 0.3], 0.36)[1], 0.48)  # caption atas: titik di bawahnya
        self.assertEqual(jangkar_zoom("rusak"), JANGKAR_BAWAAN)

    def test_titik_diam_dan_tanpa_tepi(self):
        for s in (1.05, 1.12, 1.35):
            for ax, ay in ((0.5, 0.42), (0.2, 0.15), (0.8, 0.63)):
                x, y = geser_keyframe(ax, ay, s)
                self.assertAlmostEqual(0.5 + x + s * (ax - 0.5), ax, delta=2e-3)  # titik subjek tidak bergeser
                self.assertAlmostEqual(0.5 + y + s * (ay - 0.5), ay, delta=2e-3)
                self.assertLessEqual(abs(x), (s - 1) / 2 + 1e-9)  # tepi kiri/kanan gambar tidak terlihat
                self.assertLessEqual(abs(y), (s - 1) / 2 + 1e-9)
        self.assertEqual(geser_keyframe(0.3, 0.3, 1.0), (0.0, 0.0))

    def test_titik_diam_sepanjang_ramp(self):
        klip = [{"start_ms": 0, "duration_ms": 5000}]
        _, jendela = gerak_framing([{"atMs": 0, "scale": 1.0, "mode": "cut"}], [2500], 5000)
        pasang_keyframe(klip, jendela, jangkar=lambda o: (0.6, 0.3))
        for t in range(1900, 3200, 50):
            s, x, y = kf_di(klip[0]["keyframes"], t)
            self.assertAlmostEqual(0.5 + x + s * (0.6 - 0.5), 0.6, delta=3e-3)
            self.assertAlmostEqual(0.5 + y + s * (0.3 - 0.5), 0.3, delta=3e-3)

    def test_ujung_1_tanpa_geser_dan_klip_berkeyframe_dilewati(self):
        klip = [{"start_ms": 0, "duration_ms": 3000}, {"start_ms": 3000, "duration_ms": 3000,
                                                        "keyframes": [{"at_ms": 0, "scale": 1.2, "x": 0.1, "ease": "linear"}]}]
        _, jendela = gerak_framing([], [3000], 6000)
        pasang_keyframe(klip, jendela, jangkar=lambda o: (0.5, 0.3))
        kf = klip[0]["keyframes"]
        self.assertTrue(all("x" not in k and "y" not in k for k in kf if k["scale"] == 1.0))
        self.assertTrue(any(k.get("y", 0) > 0 for k in kf if k["scale"] > 1))  # wajah di atas: gambar turun
        self.assertEqual(klip[1]["keyframes"], [{"at_ms": 0, "scale": 1.2, "x": 0.1, "ease": "linear"}])  # reframe utuh

    def test_jangkar_per_klip_berganti_di_potongan(self):
        klip = [{"start_ms": 0, "duration_ms": 3000, "id": "a"}, {"start_ms": 3000, "duration_ms": 3000, "id": "b"}]
        _, jendela = gerak_framing([], [3000], 6000)
        titik = {"a": (0.3, 0.3), "b": (0.7, 0.5)}
        pasang_keyframe(klip, jendela, jangkar=lambda o: titik[o["id"]])
        for o in klip:
            ax, ay = titik[o["id"]]
            for k in o["keyframes"]:
                self.assertEqual((k.get("x", 0.0), k.get("y", 0.0)), geser_keyframe(ax, ay, k["scale"]))

    def test_efek_cut_pakai_titik(self):
        efek, _ = gerak_framing([{"atMs": 0, "scale": 1.0, "mode": "cut"}, {"atMs": 2000, "scale": 1.08, "mode": "cut"}],
                                [], 5000, jangkar=lambda ms: (0.4, 0.35))
        self.assertEqual([(e[2]["x"], e[2]["y"]) for e in efek], [(0.4, 0.35)])

    def test_dorong_batch_skala_sendiri(self):
        _, jendela = gerak_framing([{"atMs": 1000, "scale": 1.0, "mode": "smooth", "dorong": 1.12},
                                    {"atMs": 4000, "scale": 1.0}], [], 6000)
        self.assertEqual(max(p[1] for w in jendela for p in w), 1.12)
        self.assertEqual((jendela[0][0][1], jendela[0][-1][1]), (1.0, 1.0))  # kembali ke 1.0 pelan, tanpa lompat


class GenerateSambungan(unittest.TestCase):
    def _klip(self, ins):
        out, t = [], 0
        for a, d in ins:
            out.append({"op": "add_clip", "track_kind": "video", "media": "$sumber", "start_ms": t, "duration_ms": d, "in_ms": a})
            t += d
        return out

    def test_punch_sambung_bergantian(self):
        klip = self._klip([(0, 2000), (2300, 2000), (4600, 2000), (6600, 2000)])  # 3 jump cut, 1 sambungan utuh
        fr = punch_sambung([{"atMs": 0, "scale": 1.0, "mode": "cut"}], klip, [], 8000)
        cut = [(f["atMs"], f["scale"]) for f in fr if f.get("mode") == "cut"]
        self.assertEqual(cut, [(0, 1.0), (2000, PUNCH_SAMBUNG), (4000, 1.0)])  # 6000 = sumber bersambung: tanpa punch
        self.assertEqual(punch_sambung([], self._klip([(0, 2000), (2000, 2000)]), [], 4000), [])

    def test_punch_sambung_hormati_zoom_through_dan_framing(self):
        klip = self._klip([(0, 2000), (2300, 2000), (4600, 2000)])
        fr = punch_sambung([{"atMs": 0, "scale": 1.0, "mode": "cut"}], klip, [2000], 6000)
        self.assertNotIn(2000, [f["atMs"] for f in fr])
        fr2 = punch_sambung([{"atMs": 0, "scale": 1.0, "mode": "cut"}, {"atMs": 3900, "scale": 1.07, "mode": "cut"}],
                            klip, [], 6000)
        self.assertEqual([(f["atMs"], f["scale"]) for f in fr2], [(0, 1.0), (2000, PUNCH_SAMBUNG), (3900, 1.0)])

    def test_punch_in_di_jeda_kata(self):
        klip = [{"start_ms": 0, "duration_ms": 9000}]
        caps = [{"startMs": t, "endMs": t + 380} for t in range(0, 9000, 400)]  # jeda 20 ms di tiap 400 ms
        fr = punch_in([], klip, 3500, caps)
        for f in fr[:-1]:
            self.assertTrue(any(c["endMs"] <= f["atMs"] <= n["startMs"] for c, n in zip(caps, caps[1:])), f)
        self.assertEqual(punch_in([], klip, 3500), punch_in([], klip, 3500, None))

    def test_punch_in_tetap_ada_walau_punch_sambung_aktif(self):
        # Klip 0-3 dtk dan 3-12 dtk dari sumber sama (in_ms 5000 = jump cut di 3000), shot.maks_dtk 3.
        klip = self._klip([(0, 3000), (5000, 9000)])
        awal = [{"atMs": 0, "scale": 1.0, "mode": "cut"}]
        fr = framing_generate(awal, klip, [], 12000, {"maks_dtk": 3})
        cut = [f for f in fr if f.get("mode") == "cut"]
        dalam = [f["atMs"] for f in cut if 3000 < f["atMs"] < 12000]
        self.assertEqual(len(dalam), 3, fr)  # 9 dtk / 3 dtk = 3 punch-in di dalam klip panjang
        self.assertIn(3000, [f["atMs"] for f in cut])  # titik sambung jump cut tetap ada
        skala = [f["scale"] for f in cut if f["atMs"] < 12000]
        for x, y in zip(skala, skala[1:]):
            self.assertNotEqual(x >= ops.ZOOM_MIN, y >= ops.ZOOM_MIN, skala)  # selalu bergantian
        # punch_sambung mati: punch-in 110 % apa adanya
        fr2 = framing_generate(awal, klip, [], 12000, {"maks_dtk": 3, "punch_sambung": False})
        self.assertEqual([f["atMs"] for f in fr2 if 3000 < f["atMs"] < 12000], dalam)
        self.assertEqual(fr2, punch_in(awal, klip, 3000))
        # tanpa maks_dtk: sama dengan punch_sambung saja
        self.assertEqual(framing_generate(awal, klip, [], 12000, {}), punch_sambung(awal, klip, [], 12000))

    def _props(self, **lain):
        caps, t = [], 0
        for i, w in enumerate(("Males nyetrika celana tiap pagi? Ini Loose Pants anti kusut cek keranjang kuning "
                               "sekarang juga ya kak").split()):
            caps.append({"text": w, "startMs": t, "endMs": t + 350, "pageBreakAfter": i % 3 == 2, "emphasis": False})
            t += 600
        props = {"segments": [{"startFrame": 0, "endFrame": 120}, {"startFrame": 130, "endFrame": 260},
                              {"startFrame": 270, "endFrame": 420}],
                 "captions": caps, "style": {"captionCenterY": CAPTION_Y},
                 "hook": {"text": "Males nyetrika", "startMs": 0, "endMs": 1000},
                 "outroTagline": "Cek keranjang", "outroSeconds": 2.5, "sfx": [],
                 "framing": [{"atMs": 0, "scale": 1.0, "mode": "cut"}], "zoomThroughs": [8500]}
        props.update(lain)
        laporan = {"originalSec": 15.0, "originalMs": 15000, "removed": [], "kataKunci": [], "superlatifDisembunyikan": [],
                   "doubts": [], "peringatan": [], "posisiCaption": {"y": CAPTION_Y, "kandidat": []}}
        return props, laporan

    def test_susun_punch_sambung_dan_preset_mati(self):
        props, lap = self._props()
        _, doc, _ = susun(props, lap, BK, placement="tiktok", root=ROOT)
        fx = [o for o in doc["ops"] if o.get("track_kind") == "effects"]
        self.assertTrue(any(o["start_ms"] == 4000 and o["effect"]["scale"] == PUNCH_SAMBUNG for o in fx))
        _, doc2, _ = susun(props, lap, BK, placement="tiktok", root=ROOT, preset={"shot": {"punch_sambung": False}})
        self.assertFalse([o for o in doc2["ops"] if o.get("track_kind") == "effects"])

    def test_susun_titik_zoom_dari_wajah(self):
        props, lap = self._props(wajahSampel=[[t, 0.62, 0.3] for t in range(0, 15000, 1000)])
        _, doc, _ = susun(props, lap, BK, placement="tiktok", root=ROOT)
        video = [o for o in doc["ops"] if o.get("track_kind") == "video"]
        kf = [k for o in video for k in o.get("keyframes", []) if k["scale"] > 1]
        self.assertTrue(kf)
        for k in kf:
            self.assertEqual((k["x"], k["y"]), geser_keyframe(0.62, 0.3, k["scale"]))
        fx = [o["effect"] for o in doc["ops"] if o.get("track_kind") == "effects"]
        self.assertTrue(fx and all((e["x"], e["y"]) == (0.62, 0.3) for e in fx))
        # tanpa data wajah: titik bawaan (0.5, 0.42), bukan tengah layar
        props2, _ = self._props()
        _, doc2, _ = susun(props2, lap, BK, placement="tiktok", root=ROOT)
        kf2 = [k for o in doc2["ops"] if o.get("track_kind") == "video" for k in o.get("keyframes", []) if k["scale"] > 1]
        self.assertTrue(kf2 and all(k.get("x", 0.0) == 0.0 and k["y"] > 0 for k in kf2))

    def test_susun_fade_sambungan_8ms_dan_pecah_batas_footage(self):
        props, lap = self._props(batasFootage=[2000, 6000])
        _, doc, _ = susun(props, lap, BK, placement="tiktok", root=ROOT)
        video = [o for o in doc["ops"] if o.get("track_kind") == "video"]
        # segmen 0-4000 dan 4333-8667 dipecah tepat di batas footage 2000 dan 6000
        self.assertEqual([o["in_ms"] for o in video], [0, 2000, 4333, 6000, 9000])
        self.assertTrue(all(o.get("fade_in_ms") == ops.FADE_SAMBUNG_MS == 8 for o in video[1:]))
        prev = 0
        for o in video:
            self.assertEqual(o["start_ms"], prev)
            prev += o["duration_ms"]

    def test_kurva_generate_halus(self):
        props, lap = self._props(wajahSampel=[[0, 0.5, 0.3]])
        _, doc, _ = susun(props, lap, BK, placement="tiktok", root=ROOT)
        video = [o for o in doc["ops"] if o.get("track_kind") == "video"]
        fx = [o for o in doc["ops"] if o.get("track_kind") == "effects"]
        kurva, potong = kurva_skala(video, fx, sum(o["duration_ms"] for o in video))
        lonjak = [abs(b - a) for i, (a, b) in enumerate(zip(kurva, kurva[1:]), 1) if i not in potong]
        # Tanpa lompatan: langkah terbesar = ujung kurva 'in' tepat sebelum potong / awal 'lembut' sesudahnya
        # (0.35 x 5 x 33/600 ~ 0.096; disengaja, disamarkan potongan). Efek lama: lompat 1.4 -> 1.0 = 0.4.
        self.assertLessEqual(max(lonjak), 0.1)


class BatchGerak(unittest.TestCase):
    def setUp(self):
        import matcher
        import perencana
        import test_batch as tb
        import vo
        self.pr = perencana
        rv = vo.susun(tb.vo_sintetis(), random.Random(1), (10, 28))
        self.lib = tb.lib_sintetis()
        sus = matcher.susun_shot(rv, self.lib, {"A", "B", "C"}, random.Random(3))
        self.v = {"id": "varian-001", "vo": "A", "rv": rv, "susunan": sus, "musik": None, "durasi": sus["durasi"],
                  "hook": {"teks": "Celana adem", "dari": 0.0, "sampai": 2.0}, "cta": "Cek keranjang kuning",
                  "caption": perencana.frasa_caption(rv["kalimat"], sus["vo_klip"])}
        self.brand = {"warna": {"caption": "#ffffff", "outline": "#000000", "aksen": "#ffffff", "latar_gelap": "#111111"},
                      "preset": {}, "aset": [], "penutup": {}, "kata_kunci": [], "cta": {}}

    def test_tanpa_zoom_through_efek_dan_keyframe_halus(self):
        ops_ = self.pr.buat_ops(self.v, self.brand, "u3", False, None, self.lib)[0]
        fx = [o for o in ops_ if o.get("track_kind") == "effects"]
        self.assertFalse([o for o in fx if o["effect"]["type"] == "zoom_through"])
        video = [o for o in ops_ if o.get("track_kind") == "video"]
        kf = [o["keyframes"] for o in video if o.get("keyframes")]
        self.assertTrue(kf)
        for k in kf:
            self.assertEqual((k[0]["scale"], k[-1]["scale"]), (1.0, 1.0))  # selalu kembali ke 1.0
        self.assertTrue(any(x["scale"] >= ZT_SKALA for k in kf for x in k) or any(x["scale"] == 1.12 for k in kf for x in k))
        kurva, potong = kurva_skala(video, fx, max(o["start_ms"] + o["duration_ms"] for o in video))
        lonjak = [abs(b - a) for i, (a, b) in enumerate(zip(kurva, kurva[1:]), 1) if i not in potong]
        self.assertLessEqual(max(lonjak), 0.1)  # efek_video lama: zoom_through 1.4 lompat ke 1.0 (0.4)
        self.assertTrue(any(e.get("keyframe") for e in self.v["efek_keyframe"]))

    def test_titik_zoom_dari_wajah_shot(self):
        lib = {**self.lib, "shots": [dict(s, wajah_tengah=[0.3, 0.25]) for s in self.lib["shots"]]}
        ops_ = self.pr.buat_ops(self.v, self.brand, "u3", False, None, lib)[0]
        video = [o for o in ops_ if o.get("track_kind") == "video"]
        ids = {s["id"] for s in lib["shots"]}
        dicek = 0
        for o, p in zip(video, self.v["susunan"]["potongan"]):
            harap = (0.3, 0.25) if p.get("shot") in ids else JANGKAR_BAWAAN
            for k in o.get("keyframes", []):
                if k["scale"] > 1:
                    self.assertEqual((k.get("x", 0.0), k.get("y", 0.0)), geser_keyframe(*harap, k["scale"]))
                    dicek += p.get("shot") in ids
        self.assertGreater(dicek, 0)

    def test_tanpa_library_titik_bawaan(self):
        ops_ = self.pr.buat_ops(self.v, self.brand, "u3", False)[0]
        kf = [k for o in ops_ if o.get("track_kind") == "video" for k in o.get("keyframes", []) if k["scale"] > 1]
        self.assertTrue(kf and all((k.get("x", 0.0), k["y"]) == geser_keyframe(*JANGKAR_BAWAAN, k["scale"]) for k in kf))

    def test_efek_batch_dorong(self):
        from efek_otomatis import DORONG_BATCH, efek_batch
        fr, _ = efek_batch([5000, 9000], [(2500, 6000), (7000, 12000)], 2000, 16000)
        halus = [f for f in fr if f.get("mode") == "smooth"]
        self.assertTrue(halus and all(f["dorong"] == DORONG_BATCH and f["scale"] == 1.0 for f in halus))
        import gaya
        out = gaya.gabung_punch(fr, [(13000, 14000)])
        self.assertTrue(any(f.get("dorong") == DORONG_BATCH for f in out))  # zoom halus tidak hilang saat ada punch


class AutocutMikro(unittest.TestCase):
    def test_celah_mikro_tanpa_kata_dibuang_digabung(self):
        from autocut import FPS, _sambung_mikro
        f = lambda ms: round(ms * FPS / 1000)  # noqa: E731
        self.assertTrue(_sambung_mikro(f(1000), f(1100), []))
        self.assertFalse(_sambung_mikro(f(1000), f(1200), []))  # >= 150 ms: tetap dipotong
        kata = [{"text": "eee", "startMs": 1010, "endMs": 1090, "cut": "pengisi"}]
        self.assertFalse(_sambung_mikro(f(1000), f(1100), kata))  # ada kata dibuang: tetap dipotong


class GabungFade(unittest.TestCase):
    def test_afade_tiap_bagian(self):
        import gabung
        cmd = gabung.perintah([Path("a.mp4"), Path("b.mp4")], [{"durasi": 2.0, "suara": True}, {"durasi": 3.0, "suara": False}],
                              Path("o.mp4"))
        graf = cmd[cmd.index("-filter_complex") + 1]
        self.assertIn("afade=t=in:st=0:d=0.01", graf)
        self.assertIn("afade=t=out:st=1.990:d=0.01", graf)


class EndCardHalus(unittest.TestCase):
    def test_filter_tanpa_zoompan(self):
        import outfit
        f = outfit.zoom_halus(76)
        self.assertIn("perspective=", f)
        self.assertIn("eval=frame", f)
        self.assertNotIn("zoompan", f)

    @unittest.skipIf(shutil.which("ffmpeg") is None, "ffmpeg tidak ada")
    def test_zoom_sub_piksel_tanpa_getar(self):
        import numpy as np
        import outfit
        with tempfile.TemporaryDirectory() as d:
            png, mp4 = Path(d) / "k.png", Path(d) / "k.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1080x1920:d=1", "-frames:v", "1",
                            str(png)], check=True)
            outfit.klip_diam(png, 45, mp4, zoom=True)
            raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(mp4), "-vf", "crop=1080:2:0:1000,format=gray",
                                  "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
        a = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 2, 1080)[:, 0, :].astype(float)
        pos = []
        for r in a:
            g = np.abs(np.diff(r))[250:420]
            pos.append((g * np.arange(250, 420)).sum() / max(g.sum(), 1e-9))
        langkah = np.diff(pos)
        self.assertLess(np.abs(langkah).max(), 0.6)  # zoompan lama: lompatan ~1 px + mundur (getar)


class ReframeHalus(unittest.TestCase):
    def test_kamera_mulai_dan_berhenti_pelan(self):
        import reframe as rf
        ideal = [0.2] * 20 + [0.6] * 60  # subjek pindah mendadak
        dt = 0.1
        cam = rf._ikuti(ideal, dt, rf.ZONA_MATI, rf.MAKS_PAN)
        v = [(b - a) / dt for a, b in zip(cam, cam[1:])]
        self.assertLessEqual(max(abs(b - a) for a, b in zip(v, v[1:])), rf.MAKS_PERCEPATAN * dt + 1e-9)
        self.assertLessEqual(max(abs(x) for x in v), rf.MAKS_PAN + 1e-9)
        self.assertAlmostEqual(cam[-1], 0.6 - rf.ZONA_MATI, delta=0.02)

    def test_pan_diam_ke_diam_pakai_ease(self):
        import jalur_posisi as jp
        import reframe as rf
        tit = [jp.titik(t / 10, 0.1 if t < 30 else 0.6, 0.2, 0.1, 0.15) for t in range(100)]
        d = {"schema": jp.SCHEMA, "video": "x.mp4", "lebar": 1920, "tinggi": 1080, "fps": 30.0, "durasi": 9.9,
             "sumber": "manual", "usulan": True, "jalur": [{"id": "wajah-1", "jenis": "wajah", "label": "face", "titik": tit}]}
        out = rf.reframe(d)
        self.assertEqual(out["mode"], "ikut")
        self.assertTrue(any(k.get("ease") == "ease" for k in out["keyframe"]))
        app = rf.ke_keyframe_app(out, (1920, 1080), (1080, 1920), "isi")
        self.assertTrue(all(k["ease"] in ("linear", "ease") for k in app))


if __name__ == "__main__":
    unittest.main()
