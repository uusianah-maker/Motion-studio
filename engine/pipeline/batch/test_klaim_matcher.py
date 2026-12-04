"""Uji klaim (kosakata frasa, koreksi owner) + matcher (footage ikut VO, titik potong di celah kata, rentang aman b-roll).

Jalankan: .venv/Scripts/python -I -m pytest pipeline/batch/test_klaim_matcher.py
"""

import random
import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import klaim  # noqa: E402
import matcher  # noqa: E402
from common import kalimat  # noqa: E402


def kata(teks, mulai=0.0, step=0.4, jeda=0.0):
    """Kata Whisper sintetis; jeda = celah hening di antara kata (dtk)."""
    out, t = [], mulai
    for w in teks.split():
        out.append({"text": w, "startMs": int(round(t * 1000)), "endMs": int(round((t + step) * 1000)), "prob": 0.9})
        t += step + jeda
    return out


def rv_dari(teks, vo="A", step=0.4, jeda=0.0):
    ks = kalimat(kata(teks, step=step, jeda=jeda))
    for i, k in enumerate(ks):
        k["id"] = i
    return {"vo": vo, "kalimat": ks}


WM = {"tiktok": False, "pindah_detik": 5.0, "kotak_awal": [0, .4, .3, .5], "kotak_akhir": [.7, .6, 1, .8],
      "footer": False, "kotak_footer": [0, .93, 1, .98]}


def shot(sid, f, a, b, framing="closeup_produk", **kw):
    s = {"id": sid, "footage": f, "dari": a, "sampai": b, "framing": framing, "wajah_bicara": False,
         "teks_bawaan": False, "buram": False, "tag": [], "teks": []}
    s.update(kw)
    return s


def lib_demo(demo_di="D", demo_framing="closeup_produk"):
    """A = kreator VO (wajah bicara); B, C = closeup tanpa tag; satu shot demo kucek (diberi tag oleh owner)."""
    shots = [shot(f"A#{i:02d}", "A", i * 3.0, i * 3.0 + 3.0, "medium", wajah_bicara=True) for i in range(10)]
    for f in ("B", "C"):
        shots += [shot(f"{f}#{i:02d}", f, i * 4.0, i * 4.0 + 4.0) for i in range(5)]
    # Shot demo panjang di footage terpisah (D) atau di footage VO sendiri (A, bukan wajah bicara).
    if demo_di == "A":
        shots.append(shot("A#90", "A", 40.0, 44.0, demo_framing))
        dur_a = 44.0
    else:
        shots.append(shot(f"{demo_di}#00", demo_di, 0.0, 4.0, demo_framing))
        dur_a = 30.0
    fs = {"A": dur_a, "B": 20.0, "C": 20.0}
    if demo_di not in fs:
        fs[demo_di] = 4.0
    return {"footage": {f: {"durasi": d, "watermark": WM} for f, d in fs.items()}, "shots": shots}


VO_KUSUT = ("Kenalin celana baru dari toko kami ya teman. "
            "Bahannya anti kusut walau diremas lama banget lho. "
            "Langsung cek keranjang kuning ya.")


def potongan_di(h, kalimat_id):
    vk = next(v for v in h["vo_klip"] if v["kalimat"] == kalimat_id)
    return [p for p in h["potongan"] if p["start"] < vk["start"] + vk["dur"] - 1e-3 and p["start"] + p["dur"] > vk["start"] + 1e-3]


def potongan_pertama(h, kalimat_id):
    vk = next(v for v in h["vo_klip"] if v["kalimat"] == kalimat_id)
    return max((p for p in h["potongan"] if p["start"] <= vk["start"] + 1e-3), key=lambda p: p["start"])


class Kosakata(unittest.TestCase):
    def test_frasa_dikenali(self):
        self.assertEqual(klaim.klaim_dari("Celana ini gak gampang kusut lho"), ["anti_kusut"])
        self.assertEqual(klaim.klaim_dari("Pokoknya ANTI-KUSUT!"), ["anti_kusut"])
        self.assertEqual(klaim.klaim_dari("dipakai seharian ga lecek"), ["anti_kusut"])
        self.assertEqual(klaim.klaim_dari("bahannya nggak bikin gerah"), ["adem"])
        self.assertEqual(klaim.klaim_dari("bahannya stretch, enak"), ["melar"])
        self.assertEqual(klaim.klaim_dari("Melar banget"), ["melar"])

    def test_adem_klaim_sendiri_bukan_bahan(self):
        self.assertEqual(klaim.klaim_dari("Bahannya adem."), ["adem"])

    def test_frasa_panjang_memakan_kata(self):
        # "ramah di kantong" = harga, bukan saku.
        self.assertEqual(klaim.klaim_dari("Harganya ramah di kantong"), ["harga"])
        self.assertEqual(klaim.klaim_dari("ada kantong di samping"), ["saku"])

    def test_semua_id_bawaan_sah(self):
        for k in klaim.KLAIM_IDS:
            self.assertRegex(k, klaim.RE_ID)
        self.assertEqual(set(klaim.KLAIM_FRASA), set(klaim.KLAIM_IDS))

    def test_brand_mengganti_dan_validasi(self):
        kamus, salah = klaim.kamus_brand({"klaim": {"anti_kusut": ["tahan remuk"], "Bad-ID": ["x"],
                                                    "wangi": ["harum", ""], "adem": "bukan list"}})
        self.assertEqual(klaim.klaim_dari("bahannya tahan remuk", kamus), ["anti_kusut"])
        self.assertEqual(klaim.klaim_dari("gak kusut", kamus), [])  # frasa bawaan id ini diganti
        self.assertEqual(klaim.klaim_dari("harum sekali", kamus), ["wangi"])  # id baru brand
        self.assertEqual(klaim.klaim_dari("adem", kamus), ["adem"])  # entri salah diabaikan, bawaan tetap
        self.assertEqual(len(salah), 3)
        self.assertNotIn("Bad-ID", kamus)

    def test_brand_format_ekspor_teks_klaim(self):
        kamus, _ = klaim.kamus_brand({"teks": {"klaim": {"melar": ["molor enak"]}}})
        self.assertEqual(klaim.klaim_dari("molor enak", kamus), ["melar"])


class TerapkanKlaim(unittest.TestCase):
    def lib(self):
        return {"footage": {}, "shots": [
            shot("X#00", "X", 0, 2, "closeup_produk", ucapan="ini anti kusut ya"),
            shot("X#01", "X", 2, 4, "medium", ucapan="ini anti kusut ya"),
            shot("X#02", "X", 4, 6, "full_body", ucapan="", tag=["anti_kusut", "bahan"]),
            shot("X#03", "X", 6, 8, "closeup_produk", ucapan="gak kusut"),
        ]}

    def test_ucapan_hanya_closeup_dan_full_body(self):
        lib = klaim.terapkan_klaim(self.lib(), {})
        by = {s["id"]: s for s in lib["shots"]}
        self.assertEqual((by["X#00"]["klaim"], by["X#00"]["klaim_sumber"]), (["anti_kusut"], "ucapan"))
        self.assertEqual((by["X#01"]["klaim"], by["X#01"]["klaim_sumber"]), ([], None))
        self.assertEqual(by["X#02"]["klaim"], ["anti_kusut"])  # library lama: tag ucapan dipetakan
        self.assertIn("_klaim_kamus", lib)

    def test_owner_mengganti_termasuk_daftar_kosong(self):
        job = {"koreksi_shot": {"X#00": {"klaim": [], "sumber": "owner"},
                                "X#01": {"klaim": ["melar", "anti_kusut", "BAD"], "sumber": "owner"},
                                "X#03": {"klaim": "bukan list"}}}
        lib = klaim.terapkan_klaim(self.lib(), job)
        by = {s["id"]: s for s in lib["shots"]}
        self.assertEqual((by["X#00"]["klaim"], by["X#00"]["klaim_sumber"]), ([], "owner"))
        self.assertEqual((by["X#01"]["klaim"], by["X#01"]["klaim_sumber"]), (["anti_kusut", "melar"], "owner"))
        self.assertEqual(by["X#03"]["klaim_sumber"], "ucapan")  # koreksi rusak diabaikan

    def test_koreksi_bukan_dict_diabaikan(self):
        lib = klaim.terapkan_klaim(self.lib(), {"koreksi_shot": ["X#00"]})
        self.assertEqual(lib["shots"][0]["klaim_sumber"], "ucapan")


class MatcherKlaim(unittest.TestCase):
    def test_potongan_pertama_kalimat_bertopik_selalu_shot_demo(self):
        rv = rv_dari(VO_KUSUT)
        self.assertEqual(rv["kalimat"][1]["teks"].split()[1], "anti")
        g = Counter()
        for seed in range(20):
            lib = klaim.terapkan_klaim(lib_demo(), {"koreksi_shot": {"D#00": {"klaim": ["anti_kusut"], "sumber": "owner"}}})
            h = matcher.susun_shot(rv, lib, {"A", "B", "C", "D"}, random.Random(seed), global_pakai=g)
            for p in h["potongan"]:
                if p["jenis"] == "broll":
                    g[p["shot"]] += 1
            p = potongan_pertama(h, 1)
            self.assertEqual(p["shot"], "D#00", f"seed {seed}")
            self.assertEqual(p["klaim"], ["anti_kusut"])
            self.assertEqual(p["sumber_tag"], "owner")
            lap = {x["kalimat"]: x for x in h["kalimat_klaim"]}
            self.assertEqual((lap[1]["cocok"], lap[1]["shot_sumber_tag"]), (True, "owner"))
            self.assertIsNone(lap[0]["cocok"])  # kalimat tanpa klaim
            self.assertFalse([w for w in h["peringatan"] if w["kalimat"] == 1])

    def test_lib_disusun_ulang_tetap_mode_klaim_dan_vo_klip_berlaporan(self):
        # Jalur vo_batch: perencana membuat dict lib baru sesudah terapkan_klaim (kunci _klaim_kamus hilang).
        rv = rv_dari(VO_KUSUT)
        lib = klaim.terapkan_klaim(lib_demo(), {"koreksi_shot": {"D#00": {"klaim": ["anti_kusut"], "sumber": "owner"}}},
                                   {"klaim": {"anti_kusut": ["anti kusut", "diremas"]}})
        lib2 = {"footage": dict(lib["footage"]), "shots": lib["shots"]}
        h = matcher.susun_shot(rv, lib2, {"A", "B", "C", "D"}, random.Random(4))
        self.assertEqual(potongan_pertama(h, 1)["shot"], "D#00")
        vk = h["vo_klip"][1]
        self.assertEqual((vk["klaim"], vk["cocok"], vk["shot_sumber_tag"]), (["anti_kusut"], True, "owner"))

    def test_shot_demo_dari_footage_vo_sendiri(self):
        rv = rv_dari(VO_KUSUT)
        for seed in range(10):
            lib = klaim.terapkan_klaim(lib_demo(demo_di="A"),
                                       {"koreksi_shot": {"A#90": {"klaim": ["anti_kusut"], "sumber": "owner"}}})
            h = matcher.susun_shot(rv, lib, {"B", "C"}, random.Random(seed))
            p = potongan_pertama(h, 1)
            self.assertEqual((p["jenis"], p["shot"]), ("broll", "A#90"))
            self.assertNotEqual(h["potongan"][0]["footage"], "A")  # pembuka tetap bukan video asli

    def test_daftar_kosong_owner_menghapus_tag_ucapan(self):
        rv = rv_dari(VO_KUSUT)
        lib0 = lib_demo()
        lib0["shots"][-1]["ucapan"] = "ini anti kusut"
        lib = klaim.terapkan_klaim(lib0, {"koreksi_shot": {"D#00": {"klaim": [], "sumber": "owner"}}})
        h = matcher.susun_shot(rv, lib, {"A", "B", "C", "D"}, random.Random(1))
        lap = {x["kalimat"]: x for x in h["kalimat_klaim"]}
        self.assertFalse(lap[1]["cocok"])
        w = [x for x in h["peringatan"] if x["kalimat"] == 1]
        self.assertEqual(len(w), 1)
        self.assertEqual((w[0]["level"], w[0]["jenis"], w[0]["klaim"]), ("info", "klaim_tanpa_shot", ["anti_kusut"]))

    def test_kalimat_bertopik_tanpa_shot_cocok_info(self):
        rv = rv_dari("Kenalin celana baru dari toko kami ya teman. Bahannya melar dan enak dipakai seharian. "
                     "Langsung cek keranjang kuning ya.")
        lib = klaim.terapkan_klaim(lib_demo(), {"koreksi_shot": {"D#00": {"klaim": ["anti_kusut"], "sumber": "owner"}}})
        h = matcher.susun_shot(rv, lib, {"A", "B", "C", "D"}, random.Random(2))
        lap = {x["kalimat"]: x for x in h["kalimat_klaim"]}
        self.assertEqual((lap[1]["klaim"], lap[1]["cocok"]), (["melar"], False))
        self.assertTrue(any(w["jenis"] == "klaim_tanpa_shot" and w["kalimat"] == 1 for w in h["peringatan"]))
        # CTA (cta) bukan klaim demo: tidak memunculkan peringatan.
        self.assertFalse(any(w["kalimat"] == 2 for w in h["peringatan"]))

    def test_tanpa_tag_dan_koreksi_identik_dengan_jalur_lama(self):
        # Regresi: tanpa tag & koreksi, terapkan_klaim tidak mengubah susunan untuk seed yang sama.
        import vo
        from test_batch import vo_sintetis
        rv = vo.susun(vo_sintetis(), random.Random(1), (10, 28))
        for seed in range(10):
            lama = lib_demo()
            baru = klaim.terapkan_klaim(lib_demo(), {})
            h1 = matcher.susun_shot(rv, lama, {"A", "B", "C", "D"}, random.Random(seed), beats=[x * 0.5 for x in range(80)])
            h2 = matcher.susun_shot(rv, baru, {"A", "B", "C", "D"}, random.Random(seed), beats=[x * 0.5 for x in range(80)])
            self.assertEqual(h1["potongan"], h2["potongan"], f"seed {seed}")
            self.assertEqual(h1["durasi"], h2["durasi"])
            self.assertNotIn("kalimat_klaim", h1)  # jalur lama: tidak ada laporan klaim


class TitikPotong(unittest.TestCase):
    def test_potong_di_celah_kata(self):
        teks = " ".join(f"kata{i}" for i in range(40)) + "."
        rv = rv_dari(teks + " Cek keranjang ya.", step=0.25, jeda=0.08)
        beats = [x * 0.37 for x in range(200)]
        k0 = rv["kalimat"][0]
        for seed in range(10):
            h = matcher.susun_shot(rv, lib_demo(), {"B", "C", "D"}, random.Random(seed), beats=beats)
            vk = h["vo_klip"][0]
            dalam = [p for p in h["potongan"] if vk["start"] + 1e-3 < p["start"] < vk["start"] + vk["dur"] - 1e-3]
            self.assertTrue(dalam, f"seed {seed}: tidak ada potongan di dalam kalimat")
            for p in dalam:
                t_ms = (p["start"] - vk["start"] + k0["dari"]) * 1000
                for w in k0["kata"]:
                    self.assertFalse(w["startMs"] + 1 < t_ms < w["endMs"] - 1, f"seed {seed}: potong di tengah {w}")

    def test_tanpa_data_kata_perilaku_ketukan_lama(self):
        self.assertAlmostEqual(matcher._titik_potong(2.4, [], [2.5], 0.0, 10.0), 2.5)


class RentangAman(unittest.TestCase):
    def lib(self):
        # Shot dari library baru: tiap shot dibatasi potongan adegan nyata.
        shots = []
        for f in ("B", "C", "D"):
            for i in range(6):
                shots.append(shot(f"{f}#{i:02d}", f, i * 4.0, i * 4.0 + 4.0,
                                  potong_awal="tepi" if i == 0 else "adegan", potong_akhir="tepi" if i == 5 else "adegan"))
        shots += [shot(f"A#{i:02d}", "A", i * 3.0, i * 3.0 + 3.0, "medium", wajah_bicara=True) for i in range(10)]
        fs = {"A": 30.0, "B": 24.0, "C": 24.0, "D": 24.0}
        return {"footage": {f: {"durasi": d, "watermark": WM} for f, d in fs.items()}, "shots": shots}

    def test_broll_tidak_menyeberang_potongan_adegan(self):
        rv = rv_dari(VO_KUSUT + " " + VO_KUSUT)
        for seed in range(15):
            lib = self.lib()
            by = {s["id"]: s for s in lib["shots"]}
            h = matcher.susun_shot(rv, lib, {"B", "C", "D"}, random.Random(seed))
            for p in h["potongan"]:
                if p["jenis"] != "broll":
                    continue
                s = by[p["shot"]]
                lo = s["dari"] + (matcher.MARGIN_AWAL if s["potong_awal"] == "adegan" else 0)
                hi = s["sampai"] - (matcher.MARGIN_AKHIR if s["potong_akhir"] == "adegan" else 0)
                self.assertGreaterEqual(p["in"], lo - 1e-3, f"seed {seed} {p}")
                self.assertLessEqual(p["in"] + p["dur"], hi + 1e-3, f"seed {seed} {p}")

    def test_tebak_batas_library_lama(self):
        # Pecahan MAX_SHOT sama panjang = gambar menyambung; panjang beda = potongan adegan.
        shots = [shot("F#00", "F", 0.0, 2.5), shot("F#01", "F", 2.5, 5.0), shot("F#02", "F", 5.0, 6.8),
                 shot("F#03", "F", 6.8, 9.0)]
        b = matcher._batas_nyata(shots, {"F": 9.0})
        self.assertEqual(b["F#00"], (False, False))  # awal file, akhir = pecahan
        self.assertEqual(b["F#01"], (False, True))
        self.assertEqual(b["F#02"], (True, True))
        self.assertEqual(b["F#03"], (True, False))  # akhir file


class ShotLibrary(unittest.TestCase):
    def test_jenis_batas_shot(self):
        import shotlib
        rows = [{"t": i / 5, "diff": 0.5 if i == 20 else 0.0} for i in range(60)]  # potongan di 4,0 dtk; durasi 12
        res = shotlib.cut_shots_jenis(rows, 12.0)
        self.assertEqual(res[0][2], "tepi")
        self.assertEqual([r[3] for r in res if abs(r[1] - 4.0) < 1e-6], ["adegan"])
        self.assertTrue(any(r[3] == "pecah" for r in res))  # 8 dtk sesudah potongan dipecah MAX_SHOT
        self.assertEqual(res[-1][3], "tepi")
        self.assertEqual(shotlib.cut_shots(rows, 12.0), [(a, b) for a, b, _, _ in res])

    def test_wajah_tengah(self):
        import shotlib
        rows = [{"t": i / 5, "face_h": 0.1, "face_top": 0.2, "face_cx": 0.4 + 0.01 * i, "face_cy": 0.3, "mulut": None,
                 "tajam": 100.0} for i in range(5)]
        lab = shotlib.label_shot(rows, [], 0.0, 1.0, [])
        self.assertEqual(lab["wajah_tengah"], [0.42, 0.3])
        rows2 = [{**r, "face_h": 0.0, "face_top": None, "face_cx": None, "face_cy": None} for r in rows]
        self.assertNotIn("wajah_tengah", shotlib.label_shot(rows2, [], 0.0, 1.0, []))

    def test_wajah_tengah_beatspot(self):
        import beatspot_shot
        rows = [{"t": i / 3, "diff": 0.0, "face_h": 0.1, "face_top": 0.2, "face_cx": 0.6, "face_cy": 0.35,
                 "tajam": 100.0} for i in range(6)]
        lab = beatspot_shot.label(rows, [True] * 6, 0.0, 2.0, [])
        self.assertEqual(lab["wajah_tengah"], [0.6, 0.35])


if __name__ == "__main__":
    unittest.main()


# Perencana: shot demo pilihan klaim (tag owner) tidak membuat semua varian ditolak "mirip" (mode satu VO, §22).



def _kunci(sus, perencana):
    shots = {p["shot"] or f"{p['footage']}@{p['in']:.0f}" for p in sus["potongan"]}
    pembuka = sus["potongan"][0]["shot"] if sus["potongan"] else None
    return {"_shots": shots, "_pembuka": pembuka, "_per_kalimat": perencana.shot_per_kalimat(None, sus)}


def _rencanakan(perencana, n, abaikan_klaim=True, sebelumnya=()):
    """Tiruan loop perencana.jalankan untuk satu VO tetap: susun_shot lalu cek mirip antar varian (+ riwayat)."""
    rv = rv_dari(VO_KUSUT)  # kalimat 1 = klaim (shot demo D#00), kalimat 2 = CTA sinkron kreator
    lib = perencana.siapkan_lib(lib_demo(), {"koreksi_shot": {"D#00": {"klaim": ["anti_kusut"], "sumber": "owner"}}}, {})
    rng, varian, g = random.Random(3), [], Counter()
    for _ in range(n * 15):
        if len(varian) >= n:
            break
        pembuka_job = {x["_pembuka"] for x in varian if x["_pembuka"]}
        sus = matcher.susun_shot(rv, lib, {"A", "B", "C", "D"}, rng, None, Counter(g), hindari_pembuka=pembuka_job)
        calon = _kunci(sus, perencana)
        ab = perencana.shot_klaim(sus) if abaikan_klaim else set()
        if any(perencana.alasan_mirip(calon, x, ab | (x["_klaim"] if abaikan_klaim else set()))
               for x in list(varian) + list(sebelumnya)):
            continue
        for p in sus["potongan"]:
            if p["jenis"] == "broll":
                g[p["shot"]] += 1
        varian.append({**calon, "_klaim": ab, "sus": sus})
    return varian


class PerencanaKlaim(unittest.TestCase):
    def setUp(self):
        import perencana
        self.pr = perencana

    def test_shot_demo_owner_tidak_menggagalkan_varian(self):
        n = 4
        varian = _rencanakan(self.pr, n)
        self.assertEqual(len(varian), n)
        for v in varian:  # tiap varian tetap memakai shot demo owner di kalimat berklaim
            self.assertIn("D#00", v["_shots"])
            self.assertIn("D#00", self.pr.shot_klaim(v["sus"]))
        # Tanpa pengecualian (perilaku lama): shot demo yang sama di posisi sama membuat varian ditolak.
        self.assertLess(len(_rencanakan(self.pr, n, abaikan_klaim=False)), n)

    def test_riwayat_tidak_menghitung_shot_klaim(self):
        lama = _rencanakan(self.pr, 2)
        baru = _rencanakan(self.pr, 2, sebelumnya=[{k: v[k] for k in ("_shots", "_pembuka", "_per_kalimat")}
                                                    | {"_klaim": set()} for v in lama[:1]])
        self.assertEqual(len(baru), 2)

    def test_identik_penuh_tetap_ditolak(self):
        a = {"_shots": {"D#00"}, "_pembuka": None, "_per_kalimat": {0: ("D#00",)}}
        self.assertTrue(self.pr.alasan_mirip(a, dict(a), {"D#00"}))
        b = {"_shots": {"B#01", "D#00", "A#02"}, "_pembuka": "B#01",
             "_per_kalimat": {0: ("B#01",), 1: ("D#00",), 2: ("A#02",)}}
        c = {"_shots": {"C#02", "D#00", "A#02"}, "_pembuka": "C#02",
             "_per_kalimat": {0: ("C#02",), 1: ("D#00",), 2: ("A#02",)}}
        self.assertTrue(self.pr.alasan_mirip(b, c))  # tanpa pengecualian: shot & 2 dari 3 posisi sama
        self.assertIsNone(self.pr.alasan_mirip(b, c, {"D#00"}))

    def test_klaim_brand_kit_mentah_sampai_ke_mesin(self):
        # Brand Kit ekspor (teks.klaim) / format lama (klaim): kosakata brand dipakai, juga sesudah lib digabung
        # dengan Shot Library batch VO (jalur vo_batch).
        lib0 = lib_demo()
        lib0["shots"][-1]["ucapan"] = "lihat ini tahan remuk"
        vo_lib = {"footage": {"V": {"durasi": 9.0, "watermark": WM}}, "shots": []}
        for brand_raw in ({"teks": {"klaim": {"anti_kusut": ["tahan remuk"]}}}, {"klaim": {"anti_kusut": ["tahan remuk"]}}):
            lib = self.pr.siapkan_lib(json_salin(lib0), {}, brand_raw, json_salin(vo_lib))
            self.assertIn("V", lib["footage"])
            self.assertIn(("tahan", "remuk"), lib["_klaim_kamus"]["anti_kusut"])
            d = next(s for s in lib["shots"] if s["id"] == "D#00")
            self.assertEqual((d["klaim"], d["klaim_sumber"]), (["anti_kusut"], "ucapan"))
        salah = self.pr.siapkan_lib(json_salin(lib0), {}, {"klaim": {"Bad-ID": ["x"]}})
        self.assertTrue(salah["_klaim_salah"])
        rencana = self.pr.tambah_klaim_salah({}, salah)
        self.assertEqual(rencana["klaim_salah"], salah["_klaim_salah"])
        self.assertNotIn("klaim_salah", self.pr.tambah_klaim_salah({}, self.pr.siapkan_lib(json_salin(lib0), {}, {})))

    def test_peringatan_klaim_dan_sumber_tag_ke_laporan(self):
        rv = rv_dari("Kenalin celana baru dari toko kami ya teman. Bahannya melar dan enak dipakai seharian. "
                     "Bahannya anti kusut walau diremas lama banget lho.")
        lib = self.pr.siapkan_lib(lib_demo(), {"koreksi_shot": {"D#00": {"klaim": ["anti_kusut"], "sumber": "owner"}}}, {})
        sus = matcher.susun_shot(rv, lib, {"A", "B", "C", "D"}, random.Random(2))
        w = self.pr.peringatan_matcher(sus)
        self.assertTrue(any(x["jenis"] == "klaim_tanpa_shot" and x["level"] == "info" for x in w))
        ks = self.pr.kalimat_varian(rv["kalimat"], sus)
        self.assertEqual(ks[2]["shot_sumber_tag"], "owner")
        self.assertIsNone(ks[1]["shot_sumber_tag"])
        self.assertEqual(self.pr.peringatan_matcher({}), [])


def json_salin(x):
    import json
    return json.loads(json.dumps(x))
