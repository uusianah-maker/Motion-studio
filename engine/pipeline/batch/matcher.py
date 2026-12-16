"""Y3 Matcher (Batch Remix): kalimat VO -> susunan shot.

Aturan:
- Shot dari footage VO sendiri dipakai di detik yang SAMA dengan ucapannya (bibir sinkron) = "sinkron".
- Shot dari footage lain ("broll") hanya yang tidak menampilkan wajah bicara, tanpa teks bawaan, tidak buram.
  Diutamakan yang topiknya sama dengan kalimat (mis. "anti kusut" -> shot demo kucek).
- Pembuka (potongan pertama) SELALU b-roll kalau ada (owner 14 Nov): detik pertama tidak boleh sama dengan
  video asli. Judul hook tetap tampil sebagai teks di atas b-roll. CTA (potongan terakhir) diutamakan sinkron.
- Porsi gambar sinkron (footage asli VO) dibatasi MAKS_SINKRON dari durasi supaya varian tidak mirip video asli.
- Ganti framing tiap 2-3 dtk; titik potong di dalam kalimat ditarik ke CELAH KATA VO terdekat (±0,6 dtk, celah
  >= 60 ms diutamakan), lalu ke ketukan musik hanya bila ketukan itu juga jatuh di celah kata.
- B-roll diambil di rentang aman shot: sesudah potongan adegan + 0,07 dtk dan sebelum potongan adegan berikutnya
  - 0,25 dtk (deteksi potongan 5 fps bisa terlambat 0,2 dtk -> frame adegan tetangga). Tidak ada lagi klip b-roll
  yang menyeberang ke adegan berikutnya kalau ada pilihan lain.
- Klaim (klaim.py, aktif bila lib['_klaim_kamus'] ada = perencana memanggil klaim.terapkan_klaim): kalimat yang
  menyebut klaim (anti_kusut, melar, ...) WAJIB memakai shot berklaim sama bila ada (skor 10*cocok + 2*owner +
  framing + acak, penalti pakai-ulang lintas varian dibatasi), juga shot dari footage VO sendiri (bukan wajah
  bicara, bukan pembuka). Potongan kalimat bertopik tidak diundi ke sinkron selama ada shot cocok.
  Laporan per kalimat: hasil["kalimat_klaim"]; kalimat bertopik tanpa shot demo -> hasil["peringatan"] level info.
  Tanpa terapkan_klaim, perilaku lama (tag ucapan x topik kalimat, bobot 3).
"""

import random
from collections import Counter

from klaim import BUKAN_DEMO, kamus_terakhir, klaim_dari

MIN_POTONG = 1.2
MAKS_SINKRON = 0.35  # porsi maksimal durasi yang memakai footage asli VO (owner 14 Nov)
JEDA = 0.12  # sama dengan vo.JEDA
FRAMING_BONUS = {"closeup_produk": 1.0, "full_body": 0.6, "medium": 0.0, "wajah_dekat": -0.5}
# Rentang aman b-roll (dtk): batas shot dari sampel 5 fps (shotlib.SAMPLE_FPS) bisa terlambat <= 0,2 dtk.
MARGIN_AWAL = 0.07
MARGIN_AKHIR = 0.25
# Titik potong di celah kata VO.
CELAH_MIN = 0.06
JENDELA_CELAH = 0.6
# Klaim: bobot dan batas penalti pakai ulang lintas varian untuk shot yang cocok.
BOBOT_KLAIM = 10.0
BONUS_OWNER = 2.0
PENALTI_KLAIM = 0.5
PENALTI_KLAIM_MAKS = 4
SIMPAN_KLAIM = 5.0  # shot demo yang dibutuhkan kalimat berikutnya tidak dipakai untuk potongan lain kalau ada pilihan


def _blur_watermark(meta: dict, dari: float, sampai: float) -> list[dict]:
    """Kotak blur (pecahan frame) untuk watermark TikTok + footer, dalam waktu sumber (ms)."""
    wm = meta["watermark"]
    out = []

    def kotak(box, a, b, jenis):
        # `jenis` (logo|footer|teks) dipakai perencana.blur_valid: kotak logo/akun diutamakan kalau area melebihi batas.
        if b - a > 0.01:
            x0, y0, x1, y1 = box
            out.append({"x": x0, "y": y0, "w": round(x1 - x0, 3), "h": round(y1 - y0, 3),
                        "dari_ms": round(a * 1000), "sampai_ms": round(b * 1000), "radius": 12, "jenis": jenis})

    if wm["tiktok"]:
        p = wm["pindah_detik"]
        kotak(wm["kotak_awal"], dari, min(sampai, p + 0.05), "logo")
        kotak(wm["kotak_akhir"], max(dari, p - 0.05), sampai, "logo")
    if wm["footer"]:
        kotak(wm["kotak_footer"], dari, sampai, "footer")
    # Teks bawaan hasil OCR Shot Library (kotak presisi, sedikit diperlebar).
    for a, b, k in meta.get("_teks", []):
        lo, hi = max(dari, a), min(sampai, b)
        if hi - lo > 0.01:
            x, y, w, h = k
            kotak((max(0, x - 0.02), max(0, y - 0.01), min(1, x + w + 0.02), min(1, y + h + 0.01)), lo, hi, "teks")
    return out


def _snap(t: float, beats: list[float], batas: tuple[float, float]) -> float:
    if not beats:
        return t
    b = min(beats, key=lambda x: abs(x - t))
    return b if abs(b - t) <= 0.35 and batas[0] + MIN_POTONG <= b <= batas[1] - MIN_POTONG else t


def _celah_kata(k: dict) -> list[tuple[float, float]]:
    """Celah antar kata kalimat, detik relatif ke awal kalimat (k['dari'])."""
    kata = k.get("kata") or []
    out = []
    for w0, w1 in zip(kata, kata[1:]):
        a, b = w0["endMs"] / 1000 - k["dari"], w1["startMs"] / 1000 - k["dari"]
        if b < a:  # kata tumpang tindih (Whisper): batasnya di tengah
            a = b = (a + b) / 2
        out.append((a, b))
    return out


def _titik_potong(c: float, celah: list, beats: list, t_out: float, dur_k: float) -> float:
    """Titik potong (relatif kalimat): celah kata terdekat (±JENDELA_CELAH, celah >= CELAH_MIN diutamakan), lalu ke
    ketukan musik hanya bila ketukannya juga di dalam celah kata. Tanpa data kata: ketukan saja (perilaku lama)."""
    dalam = [g for g in celah if abs((g[0] + g[1]) / 2 - c) <= JENDELA_CELAH]
    if not dalam:
        return _snap(t_out + c, beats, (t_out, t_out + dur_k)) - t_out
    lebar = [g for g in dalam if g[1] - g[0] >= CELAH_MIN]
    g = min(lebar or dalam, key=lambda x: abs((x[0] + x[1]) / 2 - c))
    t = (g[0] + g[1]) / 2
    bt = _snap(t_out + t, beats, (t_out, t_out + dur_k)) - t_out
    if bt != t and any(x[0] - 1e-6 <= bt <= x[1] + 1e-6 for x in celah):
        t = bt
    return t


def _batas_nyata(shots: list[dict], durasi: dict) -> dict:
    """{id: (awal_nyata, akhir_nyata)}: apakah batas shot = potongan adegan (perlu margin) atau pecahan shot
    panjang / tepi file (gambar menyambung). Library baru menulis potong_awal/potong_akhir; library lama ditebak:
    pecahan MAX_SHOT selalu sama panjang dengan tetangganya yang menyambung."""
    per_f: dict[str, list] = {}
    for s in shots:
        per_f.setdefault(s["footage"], []).append(s)
    out = {}
    for f, lst in per_f.items():
        lst = sorted(lst, key=lambda x: x["dari"])
        for i, s in enumerate(lst):
            ln = s["sampai"] - s["dari"]
            prev = lst[i - 1] if i > 0 and abs(lst[i - 1]["sampai"] - s["dari"]) < 0.02 else None
            nxt = lst[i + 1] if i + 1 < len(lst) and abs(lst[i + 1]["dari"] - s["sampai"]) < 0.02 else None
            if s.get("potong_awal") in ("adegan", "pecah", "tepi"):
                awal = s["potong_awal"] == "adegan"
            elif s["dari"] <= 0.02:
                awal = False
            else:
                awal = prev is None or abs((prev["sampai"] - prev["dari"]) - ln) > 0.021
            if s.get("potong_akhir") in ("adegan", "pecah", "tepi"):
                akhir = s["potong_akhir"] == "adegan"
            elif nxt is None:
                akhir = s["sampai"] < (durasi.get(f) or 0) - 0.05
            else:
                akhir = abs((nxt["sampai"] - nxt["dari"]) - ln) > 0.021
            out[s["id"]] = (awal, akhir)
    return out


def susun_shot(rencana_vo: dict, lib: dict, footage_boleh: set[str], rng: random.Random,
               beats: list[float] | None = None, global_pakai: Counter | None = None,
               boleh_teks: bool = False, kecuali: set[str] | frozenset = frozenset(),
               hindari_pembuka: set[str] | frozenset = frozenset()) -> dict:
    """Return {"potongan": [...], "durasi": detik timeline, "vo_klip": [...], "rasio_sinkron": x}.

    boleh_teks: shot ber-teks bawaan boleh jadi b-roll karena teksnya ikut di-blur (hak pakai jelas).
    Kalau footage VO tidak ada di Shot Library (jalur VO: gambar dari batch lain), semua potongan b-roll.
    kecuali: id shot yang dikecualikan tim (job.kecualikan_shot): tidak dipakai sebagai b-roll maupun sinkron.
    hindari_pembuka: shot yang sudah pernah jadi pembuka (riwayat lintas batch, R6): tidak dipilih sebagai pembuka.
    """
    global_pakai = global_pakai if global_pakai is not None else Counter()
    fid = rencana_vo["vo"]
    shots = lib["shots"]
    kamus = lib.get("_klaim_kamus")
    if kamus is None and shots and "klaim_sumber" in shots[0]:
        # lib disusun ulang sesudah terapkan_klaim (jalur vo_batch): shot tetap berklaim, kosakata dari panggilan itu.
        kamus = kamus_terakhir()
    mode_klaim = kamus is not None
    batas = _batas_nyata(shots, {f: m.get("durasi") for f, m in lib["footage"].items()})
    by_id = {x["id"]: x for x in shots}

    def aman(s):
        """Rentang sumber aman shot (lo, hi) tanpa frame adegan tetangga."""
        aw, ak = batas.get(s["id"], (False, False))
        return s["dari"] + (MARGIN_AWAL if aw else 0.0), s["sampai"] - (MARGIN_AKHIR if ak else 0.0)

    def pakai_aman(s):
        lo, hi = aman(s)
        return hi - lo

    def adegan(s):
        """Rentang adegan utuh (gabungan shot pecahan yang menyambung), sudah dengan margin di potongan nyata."""
        sama = sorted((x for x in shots if x["footage"] == s["footage"]), key=lambda x: x["dari"])
        i = next(j for j, x in enumerate(sama) if x["id"] == s["id"])
        a = b = i
        while a > 0 and not batas.get(sama[a]["id"], (True, True))[0] and abs(sama[a - 1]["sampai"] - sama[a]["dari"]) < 0.02:
            a -= 1
        while b + 1 < len(sama) and not batas.get(sama[b]["id"], (True, True))[1] \
                and abs(sama[b + 1]["dari"] - sama[b]["sampai"]) < 0.02:
            b += 1
        return aman(sama[a])[0], aman(sama[b])[1]

    for f, meta in lib["footage"].items():
        if "_teks" not in meta:
            meta["_teks"] = [(x["dari"], x["sampai"], t["kotak"]) for x in shots if x["footage"] == f
                             for t in x.get("teks", [])]
    # Wajah dekat dari footage lain tidak dipakai: bibirnya terbaca, padahal suaranya VO orang lain.
    broll_pool = [s for s in shots if s["footage"] != fid and s["footage"] in footage_boleh
                  and not s["wajah_bicara"] and s["framing"] != "wajah_dekat"
                  and (boleh_teks or not s["teks_bawaan"]) and not s["buram"] and not s.get("beku") and not s.get("kosong")
                  and s["sampai"] - s["dari"] >= MIN_POTONG and s["id"] not in kecuali]
    own = [s for s in shots if s["footage"] == fid and not s["buram"] and not s.get("beku") and s["id"] not in kecuali]
    # Shot demo dari footage VO sendiri (mis. kreator meremas kain di footage yang sama): boleh jadi b-roll bila
    # berklaim cocok dengan kalimat. Syarat sama dengan b-roll lain (bukan wajah bicara / wajah dekat).
    own_klaim = [s for s in own if mode_klaim and s.get("klaim") and not s["wajah_bicara"]
                 and s["framing"] != "wajah_dekat" and (boleh_teks or not s["teks_bawaan"]) and not s.get("kosong")
                 and s["sampai"] - s["dari"] >= MIN_POTONG]
    dipakai = Counter()
    potongan, vo_klip = [], []
    t_out = 0.0
    ks = rencana_vo["kalimat"]
    total_rencana = sum(k["sampai"] - k["dari"] for k in ks) + JEDA * max(0, len(ks) - 1) + 1.5
    jatah_sinkron = MAKS_SINKRON * total_rencana
    n_sinkron = 0.0
    klaim_k = [set(klaim_dari(k.get("teks", ""), kamus)) if mode_klaim else set() for k in ks]
    for ki, k in enumerate(ks):
        dur_k = k["sampai"] - k["dari"]
        vo_klip.append({"start": t_out, "in": k["dari"], "dur": dur_k, "kalimat": k["id"]})
        kk = klaim_k[ki]
        # Klaim kalimat sesudahnya: shot demonya disimpan (tidak dihabiskan untuk potongan yang tidak cocok).
        nanti = set().union(*klaim_k[ki + 1:]) if mode_klaim else set()
        # Titik potong di dalam kalimat: tiap 2-3 dtk, ditarik ke celah kata VO (lalu ketukan musik di celah itu).
        cuts, c = [0.0], 0.0
        celah = _celah_kata(k)
        while dur_k - c > 3.2:
            c += rng.uniform(2.0, 3.0)
            cuts.append(_titik_potong(c, celah, beats or [], t_out, dur_k))
        cuts.append(dur_k)
        cuts = sorted(set(round(x, 3) for x in cuts))
        # Gambar menutup jeda antar kalimat; sesudah kalimat terakhir (CTA) ditahan 1,5 dtk.
        cuts[-1] = dur_k + (1.5 if ki == len(ks) - 1 else JEDA)
        # Tidak ada potongan di bawah 1 dtk (kedip): titik potong yang terlalu rapat dibuang.
        rapi = [cuts[0]]
        for c in cuts[1:-1]:
            if c - rapi[-1] >= 1.0 and cuts[-1] - c >= 1.0:
                rapi.append(c)
        cuts = rapi + [cuts[-1]]
        for pi, (a, b) in enumerate(zip(cuts, cuts[1:])):
            src_a = k["dari"] + a
            pertama = ki == 0 and pi == 0
            terakhir = ki == len(ks) - 1 and pi == len(cuts) - 2
            sinkron_ok = any(s["dari"] <= src_a < s["sampai"] for s in own) and n_sinkron + (b - a) <= jatah_sinkron
            calon = broll_pool
            if kk:
                # Pembuka tidak boleh dari footage VO sendiri (owner 14 Nov: detik pertama beda dengan video asli).
                calon = broll_pool + ([] if pertama else [s for s in own_klaim if kk & set(s["klaim"])])

            def boleh(s, dur_p=b - a):
                return not dipakai[s["id"]] and pakai_aman(s) >= dur_p and not (pertama and s["id"] in hindari_pembuka)

            ada_cocok = bool(kk) and any(kk & set(s.get("klaim") or []) and boleh(s) for s in calon)
            if pertama:
                ingin_sinkron = False
            elif terakhir:
                ingin_sinkron = True  # CTA diutamakan sinkron
            elif ada_cocok:
                ingin_sinkron = False  # kalimat bertopik + ada shot demo: tidak diundi ke sinkron
            else:
                ingin_sinkron = rng.random() < 0.4
            pilihan = None
            if not (ingin_sinkron and sinkron_ok):
                skor = []
                for s in calon:
                    # Shot harus cukup panjang untuk seluruh jatah (tanpa potongan pengisi), di rentang amannya.
                    if not boleh(s):
                        continue
                    sama_f = sum(1 for p in potongan if p["footage"] == s["footage"])
                    if mode_klaim:
                        m = len(kk & set(s.get("klaim") or []))
                        if m:
                            sk = BOBOT_KLAIM * m + BONUS_OWNER * (s.get("klaim_sumber") == "owner") \
                                + FRAMING_BONUS.get(s["framing"], 0) \
                                - PENALTI_KLAIM * min(global_pakai[s["id"]], PENALTI_KLAIM_MAKS) - 0.8 * sama_f + rng.random()
                        else:
                            sk = FRAMING_BONUS.get(s["framing"], 0) - 1.5 * global_pakai[s["id"]] - 0.8 * sama_f \
                                - SIMPAN_KLAIM * bool(nanti & set(s.get("klaim") or [])) + rng.random()
                    else:
                        m = 0
                        cocok = len(set(s["tag"]) & set(k["topik"]))
                        sk = 3 * cocok + FRAMING_BONUS.get(s["framing"], 0) - 1.5 * global_pakai[s["id"]] \
                            - 0.8 * sama_f + rng.random()
                    skor.append((sk, m, s))
                if skor:
                    # Filter keras: ada shot berklaim cocok -> hanya dari shot itu.
                    cocok_s = [x for x in skor if x[1] > 0]
                    pilihan = max(cocok_s or skor, key=lambda x: x[0])[2]
                elif (not sinkron_ok or pertama) and broll_pool:
                    # Jalur VO tanpa gambar kreator: pakai ulang shot / sambung ke shot pecahan berikutnya (adegan sama).
                    pilihan = max(broll_pool, key=lambda x: ((lambda r: r[1] - r[0])(adegan(x)) >= (b - a)) * 2
                                  - dipakai[x["id"]] + rng.random())
            dur = b - a
            if pilihan is not None:
                dmax = lib["footage"][pilihan["footage"]]["durasi"]
                lo, hi = aman(pilihan)
                if hi - lo < dur:
                    r_lo, r_hi = adegan(pilihan)
                    if r_hi - r_lo >= dur:  # cadangan: geser di dalam adegan yang sama (shot pecahan tetangga)
                        in_s = max(r_lo, min(lo, r_hi - dur))
                    else:  # adegan terlalu pendek: terpaksa menyeberang (perilaku lama)
                        in_s = max(0.0, min(pilihan["dari"], dmax - dur - 0.05))
                else:
                    in_s = lo
                    if hi - lo > dur:  # ambil bagian acak dari shot panjang (di rentang aman)
                        in_s += rng.uniform(0, hi - lo - dur)
                cocok_k = sorted(kk & set(pilihan.get("klaim") or [])) if mode_klaim else []
                if mode_klaim:
                    alasan = "klaim sama: " + ",".join(cocok_k) if cocok_k else "variasi angle"
                else:
                    alasan = ("topik sama: " + ",".join(sorted(set(pilihan["tag"]) & set(k["topik"])))
                              if set(pilihan["tag"]) & set(k["topik"]) else "variasi angle")
                p = {"jenis": "broll", "footage": pilihan["footage"], "shot": pilihan["id"], "alasan": alasan}
                if cocok_k:
                    p["klaim"], p["sumber_tag"] = cocok_k, pilihan.get("klaim_sumber")
                dipakai[pilihan["id"]] += 1
            else:
                in_s = src_a
                shot = next((s for s in own if s["dari"] <= src_a < s["sampai"]), None)
                p = {"jenis": "sinkron", "footage": fid, "shot": shot["id"] if shot else None,
                     "alasan": "kreator VO, bibir sinkron"}
                n_sinkron += dur
            p.update({"start": round(t_out + a, 3), "dur": round(dur, 3), "in": round(in_s, 3)})
            p["blur"] = _blur_watermark(lib["footage"][p["footage"]], in_s, in_s + dur)
            potongan.append(p)
        t_out += dur_k + (JEDA if ki < len(ks) - 1 else 0)
    total = round(t_out + 1.5, 3)
    # Potongan < 1 dtk (biasanya kalimat sangat pendek, mis. "Serius?") diserap potongan tetangga.

    def muat_shot(q, extra, depan):
        if q["jenis"] == "broll":
            lo, hi = aman(by_id[q["shot"]])
            return q["in"] - extra >= lo - 1e-6 if depan else q["in"] + q["dur"] + extra <= hi + 1e-6
        return False

    i = 0
    while i < len(potongan):
        p = potongan[i]
        if p["dur"] < 1.0 and len(potongan) > 1:
            prev = potongan[i - 1] if i > 0 else None
            nxt = potongan[i + 1] if i + 1 < len(potongan) else None
            if prev and (muat_shot(prev, p["dur"], False) or (
                    prev["jenis"] == p["jenis"] == "sinkron" and prev["footage"] == p["footage"]
                    and abs(p["in"] - (prev["in"] + prev["dur"])) < 0.4)):
                prev["dur"] = round(prev["dur"] + p["dur"], 3)
                prev["blur"] = _blur_watermark(lib["footage"][prev["footage"]], prev["in"], prev["in"] + prev["dur"])
                potongan.pop(i)
                continue
            # Terakhir: ganti potongan broll tetangga dengan shot lain yang cukup panjang untuk keduanya.
            for j in (i - 1, i + 1):
                if 0 <= j < len(potongan) and potongan[j]["jenis"] == "broll":
                    q = potongan[j]
                    need = q["dur"] + p["dur"]
                    pakai_ids = {x["shot"] for x in potongan}
                    calon = [x for x in broll_pool if x["id"] not in pakai_ids and pakai_aman(x) >= need]
                    if calon:
                        sh = max(calon, key=lambda x: FRAMING_BONUS.get(x["framing"], 0) + rng.random())
                        q.update({"footage": sh["footage"], "shot": sh["id"], "in": round(aman(sh)[0], 3),
                                  "dur": round(need, 3), "start": min(q["start"], p["start"]), "alasan": "variasi angle"})
                        q.pop("klaim", None)
                        q.pop("sumber_tag", None)
                        q["blur"] = _blur_watermark(lib["footage"][q["footage"]], q["in"], q["in"] + q["dur"])
                        potongan.pop(i)
                        break
            else:
                j = None
            if j is not None and (i >= len(potongan) or potongan[i] is not p):
                continue
            if nxt and muat_shot(nxt, p["dur"], True):
                nxt["in"] = round(nxt["in"] - p["dur"], 3)
                nxt["start"], nxt["dur"] = p["start"], round(nxt["dur"] + p["dur"], 3)
                nxt["blur"] = _blur_watermark(lib["footage"][nxt["footage"]], nxt["in"], nxt["in"] + nxt["dur"])
                potongan.pop(i)
                continue
        i += 1
    # Potongan sinkron yang bersambung (footage sama, waktu sumber menyambung) digabung jadi satu klip.
    gabung = []
    for p in potongan:
        q = gabung[-1] if gabung else None
        if (q and q["jenis"] == p["jenis"] == "sinkron" and q["footage"] == p["footage"]
                and abs(q["in"] + q["dur"] - p["in"]) < 0.05 and abs(q["start"] + q["dur"] - p["start"]) < 0.05):
            q["dur"] = round(q["dur"] + p["dur"], 3)
            q["blur"] = _blur_watermark(lib["footage"][q["footage"]], q["in"], q["in"] + q["dur"])
        else:
            gabung.append(p)
    potongan = gabung
    catatan_bibir = _jaga_ujung_sinkron(potongan, lib, broll_pool, dipakai, rng, aman, pakai_aman, adegan)
    for p in potongan:
        if p["jenis"] == "broll":
            global_pakai[p["shot"]] += 1
    n_sync = sum(p["dur"] for p in potongan if p["jenis"] == "sinkron")
    hasil = {"potongan": potongan, "vo_klip": vo_klip, "durasi": total,
             "rasio_sinkron": round(n_sync / max(total, 1e-6), 2)}
    hasil["peringatan"] = list(catatan_bibir)
    if mode_klaim:
        hasil["kalimat_klaim"], warn = _laporan_klaim(ks, vo_klip, klaim_k, potongan, by_id)
        hasil["peringatan"] += warn
    return hasil


MIN_KLIP = 0.1  # Motion Studio menolak klip < 100 ms


def _jaga_ujung_sinkron(potongan, lib, broll_pool, dipakai, rng, aman, pakai_aman, adegan) -> list[dict]:
    """Potongan sinkron (bibir kreator) yang melewati ujung file sumber, biasanya ajakan beli + tahan 1,5 dtk di
    rekaman yang berhenti kurang dari 1,5 dtk sesudah kata terakhir. Dulu perencana menggeser `in` MUNDUR sehingga bibir
    ketinggalan sampai 1,5 dtk dari suara (audit 15 Des A7). Sekarang: klip sinkron DIPENDEKKAN sampai ujung file dan
    sisa waktunya disambung gambar lain (b-roll); `in` sinkron tidak pernah digeser. Return catatan (peringatan info)."""
    catatan = []
    i = 0
    while i < len(potongan):
        p = potongan[i]
        dmax = lib["footage"][p["footage"]]["durasi"]
        if p["jenis"] != "sinkron" or p["in"] + p["dur"] <= dmax + 1e-6:
            i += 1
            continue
        tersisa = round(dmax - 0.03 - p["in"], 3)  # sisakan satu frame supaya tidak melewati file
        sisa = round(p["dur"] - max(tersisa, 0.0), 3)
        terakhir = i == len(potongan) - 1
        if tersisa < MIN_KLIP:
            tersisa, sisa = 0.0, p["dur"]  # hampir seluruh klip sudah di luar file: ganti seluruhnya
        if sisa < MIN_KLIP:
            if terakhir:  # sisa ekor < 100 ms di ujung video: cukup dipendekkan
                p["dur"] = round(p["dur"] - sisa, 3)
                p["blur"] = _blur_watermark(lib["footage"][p["footage"]], p["in"], p["in"] + p["dur"])
            i += 1  # bukan di ujung dan terlalu pendek untuk klip sendiri: biarkan (perencana menggeser + peringatan)
            continue
        ada = [x for x in broll_pool if pakai_aman(x) >= sisa and x["footage"] != p["footage"]]
        if not ada:
            i += 1  # tidak ada gambar lain yang cukup panjang: perilaku lama + peringatan dari perencana
            continue
        baru = [x for x in ada if not dipakai[x["id"]]] or ada
        sh = max(baru, key=lambda x: FRAMING_BONUS.get(x["framing"], 0) + rng.random())
        lo, hi = aman(sh)
        in_f = round(lo + (rng.uniform(0, hi - lo - sisa) if hi - lo > sisa else 0.0), 3)
        mulai_f = round(p["start"] + (p["dur"] - sisa), 3)
        f = {"jenis": "broll", "footage": sh["footage"], "shot": sh["id"],
             "alasan": "menyambung ujung rekaman kreator", "start": mulai_f, "dur": sisa, "in": in_f}
        f["blur"] = _blur_watermark(lib["footage"][sh["footage"]], in_f, in_f + sisa)
        dipakai[sh["id"]] += 1
        if tersisa == 0.0:
            potongan[i] = f
            langkah = 1
        else:
            langkah = 2
            p["dur"] = tersisa
            p["blur"] = _blur_watermark(lib["footage"][p["footage"]], p["in"], p["in"] + p["dur"])
            potongan.insert(i + 1, f)
        _t = (f"Rekaman kreator habis {sisa:.1f}".replace(".", ",") + " detik lebih cepat dari video; sisanya disambung "
              "gambar lain supaya bibir tetap pas dengan suara.")
        catatan.append({"level": "info", "jenis": "bibir_dipendekkan", "detik": round(mulai_f, 2), "teks": _t, "pesan": _t})
        i += langkah
    return catatan


def _laporan_klaim(ks, vo_klip, klaim_k, potongan, by_id):
    """Per kalimat: {kalimat, klaim, cocok, shot, shot_sumber_tag}; cocok None = kalimat tanpa klaim.
    Peringatan info untuk kalimat berklaim demo (bukan cta/harga) yang tidak dapat shot cocok."""
    lap, warn = [], []
    for k, vk, kk in zip(ks, vo_klip, klaim_k):
        a, b = vk["start"], vk["start"] + vk["dur"]
        cocok_p = None
        for p in potongan:
            if p["start"] < b - 1e-3 and p["start"] + p["dur"] > a + 1e-3 and p.get("shot") in by_id \
                    and kk & set(by_id[p["shot"]].get("klaim") or []):
                cocok_p = p
                break
        sh = by_id[cocok_p["shot"]] if cocok_p else None
        lap.append({"kalimat": k["id"], "klaim": sorted(kk), "cocok": (cocok_p is not None) if kk else None,
                    "shot": sh["id"] if sh else None, "shot_sumber_tag": sh.get("klaim_sumber") if sh else None})
        # Juga di vo_klip (perencana.kalimat_varian meneruskan klaim/cocok per kalimat ke laporan varian).
        vk.update({x: lap[-1][x] for x in ("klaim", "cocok", "shot_sumber_tag")})
        demo = sorted(kk - BUKAN_DEMO)
        if demo and cocok_p is None:
            teks = (k.get("teks") or "").strip()
            teks = teks if len(teks) <= 60 else teks[:57] + "..."
            pesan = (f"Kalimat \"{teks}\" belum punya potongan gambar yang memperagakannya ({', '.join(demo)}). "
                     "Tandai potongan yang cocok di menu Potongan, atau ganti gambarnya di Edit.")
            warn.append({"level": "info", "jenis": "klaim_tanpa_shot", "detik": round(a, 2), "kalimat": k["id"],
                         "klaim": demo, "teks": pesan, "pesan": pesan})
    return lap, warn
