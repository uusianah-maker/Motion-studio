"""Y5 Perencana batch (Batch Remix): N varian unik -> batch.json + rencana.json + ops.json per varian.

Kontrak: docs/KONTRAK-ENGINE.md v0.3 (bagian 3 mode "batch", 5.1, 5.2, 5.3a, 5.4).
Mesin TIDAK merender. Motion Studio (U5) menampilkan tabel batch.json, tim mencoret/menyetujui sekali,
lalu runner merender varian berstatus "disetujui".

Pakai (dari D:\\VIBECODING\\remotion):
  .venv\\Scripts\\python pipeline\\batch\\perencana.py <job_dir>
Progres: satu JSON per baris di stdout. Kode keluar: 0 berhasil, 2 ditolak (tidak ada varian), 1 gagal teknis.

job.json (mode batch) yang dibaca:
  batch, jumlah, tujuan, seed, izinkan_musik_tanpa_lisensi, brief.produk, brief.placement, brand_kit,
  opsional: mode_ops (kompat|u3), hak_pakai_jelas (default false), akun_sendiri, shot_tiktok,
  buang_otomatis (default [] = tidak ada kalimat VO dibuang), batas_durasi (default null = tanpa batas),
  vo_batch (VO dari batch lain), kecualikan_shot ([id shot] yang tidak boleh dipakai; disimpan di sisi app),
  merek_ruang_kerja ([nama merek di ruang kerja app]; merek selain merek aktif dianggap merek lain, KONTRAK §34),
  audio_pilihan ("vo" | "musik" | "keduanya"; kosong = narasi saja TANPA musik, keputusan owner 14 Nov / 15 Des).
"""

import json
import os
import random
import re
import subprocess
import sys
import traceback
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from common import KONTEN, PIPELINE, alasan_buang, norm, topik_dari  # noqa: E402
import matcher  # noqa: E402
import klaim as klaim_mod  # noqa: E402  (Des 2026, E2: tag klaim shot dari owner / ucapan)
import musik as musik_mod  # noqa: E402
import vo as vo_mod  # noqa: E402
import brand_lain  # noqa: E402
import riwayat as riwayat_mod  # noqa: E402
from brandkit import muat as muat_brand_kit  # noqa: E402  (milik venus)
from ops import (CAPTION_SIZE, CAPTION_X, CAPTION_Y, CTA_MS, HOOK_SIZE, MIN_CLIP_MS, ZT_SKALA, _bersih,  # noqa: E402
                 _klip_di, gerak_framing, jangkar_zoom, kata_klip, pasang_keyframe)  # (milik venus, konvensi sama)
from efek_otomatis import efek_batch  # noqa: E402  (venus: efek otomatis, sama dengan Generate)
import sfx_rencana  # noqa: E402  (R29: SFX dari timeline jadi, sama dengan Generate)
import vo_library  # noqa: E402  (§22 VO dari Library)
from jaga_ops import buang_teks_kosong, cek_durasi, jaga_durasi, rapikan_kata, validasi_motion_studio  # noqa: E402  (pengaman venus: klip <= panjang file sumber)

from jalur import BATCH_PY  # noqa: E402
import gaya as gaya_mod  # noqa: E402  (R18: preset hasil belajar Hanagaki, kontrak §17)  (Python yang punya OpenCV untuk Shot Library; Windows/Linux)
# Saran durasi per tujuan: hanya informasi di rencana. Batas baru berlaku kalau job menulis batas_durasi
# (keputusan owner: batas diputuskan tim nanti, sekarang tanpa batas).
SARAN_DURASI = {"konversi": (20.0, 30.0), "awareness": (12.0, 25.0), "branding": (20.0, 45.0)}
TAHAN = 1.5  # gambar ditahan sesudah kalimat terakhir
MAKS_KATA_CAPTION = 3
MAKS_OPS = 1000
MAKS_MIRIP = 0.4  # Jaccard SEMUA shot (b-roll + sinkron) antar varian dengan VO sama (owner 14 Nov: 0,6 -> 0,4)
MAKS_SAMA_POSISI = 0.5  # porsi kalimat yang gambarnya identik di posisi sama antar varian VO sama
MAKS_PER_VO = 3  # varian maksimal per VO: audio sama terlalu sering = rawan "konten tidak orisinal"


class Ditolak(Exception):
    """Input tidak layak (bukan gagal teknis): kode keluar 2, alasan di out/rencana.json (kontrak §5.1)."""


def tolak(out_dir: Path, alasan: str, rincian: dict | None = None) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    doc = {"schema": "engine-rencana/1", "status": "ditolak", "alasan": alasan}
    if rincian:
        doc["rincian"] = rincian  # KONTRAK §34: narasi_tidak_dipakai, calon_ditolak, saran
    (out_dir / "rencana.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    progres("ditolak", 100, alasan)
    return 2


def progres(tahap: str, persen: int, pesan: str = "") -> None:
    print(json.dumps({"tahap": tahap, "persen": persen, "pesan": pesan}, ensure_ascii=False), flush=True)


def ms(x: float) -> int:
    return int(round(x * 1000))


def frasa_caption(kalimat_list, vo_klip):
    """Caption per frasa (maks 3 kata, pecah di tanda baca) dengan waktu timeline hasil."""
    res = []
    for k, vk in zip(kalimat_list, vo_klip):
        g = vk["start"] - k["dari"]
        frasa, cur = [], []
        for w in k["kata"]:
            cur.append(w)
            if len(cur) >= MAKS_KATA_CAPTION or re.search(r"[.,?!]$", w["text"]):
                frasa.append(cur)
                cur = []
        if cur:
            frasa.append(cur)
        for f in frasa:
            res.append({"teks": " ".join(w["text"] for w in f),
                        "dari": f[0]["startMs"] / 1000 + g, "sampai": f[-1]["endMs"] / 1000 + g,
                        "kata": [{"text": w["text"], "start_ms": ms(w["startMs"] / 1000 + g),
                                  "end_ms": ms(w["endMs"] / 1000 + g)} for w in f]})
    # Rapikan supaya klip subtitle tidak tumpang tindih.
    for x, y in zip(res, res[1:]):
        if x["sampai"] > y["dari"]:
            x["sampai"] = y["dari"]
    return [r for r in res if r["sampai"] - r["dari"] >= 0.12]  # Motion Studio: klip minimal 100 ms


def sorot(teks: str, kata_kunci: list[str]) -> list[str]:
    low = teks.lower()
    out = []
    for kk in kata_kunci:
        if kk.lower() in low:
            out += [w for w in teks.split() if norm(w) in {norm(t) for t in kk.split()}]
    out += [w for w in teks.split() if re.fullmatch(r"[\d.,]+(rb|ribu|k)?", norm(w))]
    return list(dict.fromkeys(out))


MS_CORE = Path(os.environ.get("MOTION_STUDIO_CORE", "D:/VIBECODING/Video motion/packages/core/dist"))


def punya_track_music() -> bool:
    """True kalau build Motion Studio (yang juga dipakai validasi_ops.mjs) sudah menerima track `music` (U3b)."""
    try:
        teks = (MS_CORE / "storage" / "timeline.js").read_text(encoding="utf-8")
    except OSError:
        return False
    return bool(re.search(r"TRACK_ORDER\s*=\s*\[[^\]]*['\"]music['\"]", teks))


MAKS_AREA_BLUR = 8  # Motion Studio MAX_BLUR_REGIONS


PRIORITAS_BLUR = {"logo": 0, "footer": 1, "teks": 2}


def blur_valid(regions: list[dict], terbuang: list | None = None) -> list[dict]:
    """Rapikan area blur ke aturan validateBlur Motion Studio: di dalam bingkai, w/h >= 0.01, maks 8 area.
    Kalau lebih dari 8: kotak LOGO TikTok/akun diutamakan, lalu footer, lalu teks bawaan (terbesar dulu); yang
    tidak muat dicatat di `terbuang` (dulu: terbesar dulu, logo kecil yang paling dulu terbuang tanpa kabar)."""
    out = []
    for r in regions:
        x, y = min(max(r["x"], 0.0), 0.99), min(max(r["y"], 0.0), 0.99)
        w, h = min(r["w"], 1 - x), min(r["h"], 1 - y)
        if w < 0.01 or h < 0.01 or r["sampai_ms"] <= r["dari_ms"]:
            continue
        out.append({"x": round(x, 4), "y": round(y, 4), "w": round(w, 4), "h": round(h, 4),
                    "dari_ms": int(r["dari_ms"]), "sampai_ms": int(r["sampai_ms"]), "radius": int(min(max(r.get("radius", 20), 2), 60)),
                    "_jenis": r.get("jenis", "teks")})
    out.sort(key=lambda r: (PRIORITAS_BLUR.get(r["_jenis"], 2), -r["w"] * r["h"]))
    if terbuang is not None:
        terbuang += [r["_jenis"] for r in out[MAKS_AREA_BLUR:]]
    return [{k: x for k, x in r.items() if k != "_jenis"} for r in out[:MAKS_AREA_BLUR]]


def jangkar_batch(klip_video: list[dict], potongan: list[dict], shots: list[dict], caption_y):
    """Fungsi klip -> titik zoom (ax, ay): pusat wajah shot klip itu (`wajah_tengah` Shot Library), cadangan
    ops.JANGKAR_BAWAAN, dijepit ke area aman dan menjauh dari caption. Klip ke-i = potongan ke-i."""
    per_id = {s.get("id"): s for s in shots if isinstance(s, dict)}
    peta = {id(o): per_id.get(p.get("shot")) for o, p in zip(klip_video, potongan)}

    def f(o):
        s = peta.get(id(o)) if o is not None else None
        return jangkar_zoom((s or {}).get("wajah_tengah"), caption_y)
    return f


def buat_ops(v: dict, brand: dict, mode: str, pakai_blur: bool, gaya: dict | None = None,
             lib: dict | None = None) -> tuple[list[dict], list[str]]:
    """Ops sesuai kontrak 5.2 + v0.3.1, konvensi sama dengan pipeline/ops.py (venus).

    kompat: operasi/field yang sudah diterima Motion Studio: U3a (volume, set_loudness), U3b (track music,
            caption words + pop + highlight), U3c (kotak kaca hook, highlight.box), U3d (Clip.blur, waktu = ms sumber).
            Blur hanya dipasang kalau hak pakai footage jelas (kontrak 5.3).
    u3    : sama; disimpan untuk kompatibilitas job lama.
    """
    u3 = mode == "u3"
    menunggu = []
    g = gaya or {}  # R18 §17: field preset yang tidak ada = perilaku lama
    audio_pilihan = g.get("audio_pilihan")
    potongan, punch = gaya_mod.pecah_shot(v["susunan"]["potongan"], g.get("shot") or {})
    warna = brand["warna"]
    lufs = ((brand.get("preset") or {}).get("audio") or {}).get("lufs", -14)
    ops = [{"op": "set_canvas", "ratio": "9:16"},
           {"op": "set_brand_logo", "on": bool(brand.get("logo") or brand.get("logo_aturan"))},
           {"op": "set_loudness", "lufs": lufs}]  # U3a
    for i, p in enumerate(potongan):
        # volume 0 (U3a): klip video berasal dari video bisu, suara dari stem vokal di track audio.
        op = {"op": "add_clip", "track_kind": "video", "media": f"$sumber:{p['footage']}",
              "start_ms": ms(p["start"]), "duration_ms": ms(p["dur"]), "in_ms": ms(p["in"]), "volume": 0}
        if pakai_blur and p["blur"]:
            terbuang = []
            op["blur"] = blur_valid(p["blur"], terbuang)  # Clip.blur U3d
            if terbuang:
                v.setdefault("_blur_terpotong", []).append({"detik": round(p["start"], 2), "jenis": terbuang})
        if g.get("transisi") == "flash" and i > 0 and p["footage"] != potongan[i - 1]["footage"]:
            op["transition"] = {"type": "flash", "ms": gaya_mod.FLASH_MS}  # §12.1: flash putih saat ganti orang/footage
        ops.append(op)
    for vk in ([] if audio_pilihan == "musik" else v["susunan"]["vo_klip"]):
        ops.append({"op": "add_clip", "track_kind": "audio",
                    "media": v["vo"] if str(v["vo"]).startswith("$vo:") else f"$vokal:{v['vo']}",  # §22
                    "start_ms": ms(vk["start"]), "duration_ms": ms(vk["dur"]), "in_ms": ms(vk["in"]), "volume": 1.0})
    m = v["musik"]
    # Track `music` (U3b, keputusan ucok 13 Nov): lane suara ketiga di samping `audio` (VO) dan `sfx`.
    if m and (u3 or punya_track_music()):
        t, total = 0.0, v["durasi"]
        # Durasi file musik dari metadata bisa dibulatkan ke atas beberapa ms; Motion Studio menolak klip
        # yang 1 ms pun lebih panjang dari sumbernya ("Klip melebihi panjang video sumber"). Sisakan 1 frame.
        maks_musik = max(0.1, (int(m["durasi"] * 1000) - 34) / 1000)
        while t < total - 0.05:  # musik pendek diulang, klip berurutan tanpa tumpang tindih
            d = min(maks_musik, total - t)
            ops.append({"op": "add_clip", "track_kind": "music", "media": m["kunci"],
                        "start_ms": ms(t), "duration_ms": ms(d), "in_ms": 0, "volume": m["volume"]})
            t += d
    elif m:
        menunggu.append("musik latar di track `music` (menunggu U3b Motion Studio)")
    if m and audio_pilihan == "keduanya" and (u3 or punya_track_music()):
        ops.append({"op": "set_ducking", "on": True, "level": 0.3})  # §12.2: musik turun saat VO bicara
    # Des 2026 (owner): posisi bawaan caption x 0.47 / y 0.75 (dulu 0.5 / 0.36); caption.y preset tetap menang.
    gaya_caption = {"x": CAPTION_X, "y": CAPTION_Y, "size": CAPTION_SIZE, "width": 0.8, "color": warna["caption"].lower(),
                    "bg": None, "bold": True, "outline": True, "align": "center", "font": "caption"}
    gaya_caption.update(gaya_mod.gaya_caption(g.get("caption") or {}, warna))
    kapital = brand.get("kapital", "kata_kunci")
    pop_ms = ((brand.get("preset") or {}).get("caption") or {}).get("pop_ms", 120)
    for c in ([] if audio_pilihan == "musik" else v["caption"]):  # §17.2: mode musik tanpa caption ucapan/lirik
        # U3b, bentuk sama dengan Generate Otomatis: words relatif klip (kata_klip) + pop + sorot kata kunci.
        hl = set(sorot(c["teks"], brand.get("kata_kunci", [])))
        a, b = ms(c["dari"]), ms(c["sampai"])
        page = [{"text": w["text"], "startMs": w["start_ms"], "endMs": w["end_ms"], "emphasis": w["text"] in hl}
                for w in c["kata"]]
        words = kata_klip(page, a, b - a, kapital)
        kunci = sorted({_bersih(t) for t in hl} - {""})
        style = dict(gaya_caption, anim="pop", anim_ms=pop_ms)
        if kunci:
            # Aksen sama dengan warna caption (mis. Aysilla krem): kata kunci dibedakan dengan kotak (U3c).
            style["highlight"] = {"words": kunci, "color": warna["aksen"].lower(), "scale": 1.4, "current": False,
                                  "box": warna["aksen"].lower() == warna["caption"].lower()}
        ops.append({"op": "add_clip", "track_kind": "subtitle", "text": " ".join(w["text"] for w in words),
                    "words": words, "start_ms": a, "duration_ms": b - a, "style": style})
    hook = v["hook"]
    # U3c: kotak kaca (efek 17 glass type) = kotak putih tipis + blur di belakang teks, sama dengan ops.py.
    gaya_hook = {"x": 0.5, "y": 0.2, "size": HOOK_SIZE, "width": 0.84, "color": "#ffffff", "bg": "#ffffff",
                 "bg_opacity": 0.16, "bg_blur": 12, "bold": True, "outline": True, "align": "center", "font": "brand"}
    gaya_hook.update(gaya_mod.gaya_hook(g.get("hook") or {}))
    ops.append({"op": "add_clip", "track_kind": "text", "text": hook["teks"].upper(), "start_ms": ms(hook["dari"]),
                "duration_ms": ms(hook["sampai"] - hook["dari"]), "style": gaya_hook})
    total_ms = ms(v["durasi"])
    # Efek + SFX otomatis (venus, 14 Nov; aturan sama dengan Generate): zoom halus di <= 2 kalimat penting,
    # zoom-through di <= 2 titik potong, SFX dari Library brand (durasi pas, bervariasi), jarak >= 2 dtk.
    potong = [ms(p["start"]) for p in potongan[1:] if not p.get("pecahan")]  # zoom-through hanya di potongan asli
    kalimat = [(ms(vk["start"]), ms(vk["start"] + vk["dur"])) for vk in v["susunan"]["vo_klip"]]
    hook_akhir = ms(hook["sampai"])
    framing, zt = efek_batch(potong, kalimat, hook_akhir, total_ms)
    framing = gaya_mod.gabung_punch(framing, punch)  # §17.1 shot.maks_dtk: punch-in 110 % di shot yang dipecah
    # Des 2026 (keluhan "zoom kasar"): sama dengan Generate. Zoom halus + zoom-through = KEYFRAME klip video
    # (naik "in" ke potong, turun "lembut" sesudahnya, tanpa lompat balik); track effects hanya untuk punch-in
    # "cut". Titik zoom tiap klip = pusat wajah shot-nya (wajah_tengah), jauh dari area caption.
    klip_video = [o for o in ops if o.get("track_kind") == "video"]
    jangkar_klip = jangkar_batch(klip_video, potongan, (lib or {}).get("shots") or [], gaya_caption.get("y"))
    efek, jendela = gerak_framing(framing, zt, total_ms, jangkar=lambda t: jangkar_klip(_klip_di(klip_video, t)))
    for a, b, eff in efek:
        if b - a >= MIN_CLIP_MS:
            ops.append({"op": "add_clip", "track_kind": "effects", "start_ms": a, "duration_ms": b - a, "effect": eff})
    pasang_keyframe(klip_video, jendela, jangkar=jangkar_klip)
    v["efek_keyframe"] = [{"jenis": "zoom_through" if max(p[1] for p in w) >= ZT_SKALA else "zoom",
                           "dari": w[0][0] / 1000, "sampai": w[-1][0] / 1000, "keyframe": True} for w in jendela]
    cta_mulai = max(ms(hook["sampai"]), total_ms - CTA_MS)
    # R29 (yuki): SFX dari timeline jadi (hook, potong/zoom/flash, kata kunci, harga, CTA, halaman subtitle);
    # kepadatan preset `sfx.kepadatan` (bawaan sedang). Track text CTA ditambahkan di bawah; waktunya diberikan di sini.
    ops, lap_sfx = sfx_rencana.pasang(ops, brand.get("aset", []), total_ms, hook_ms=ms(hook["dari"]),
                                      cta_ms=cta_mulai if v.get("cta") else None,
                                      kepadatan=sfx_rencana.kepadatan_dari(g), dilarang=brand.get("sfx_dilarang", []),
                                      seed=f"{v['id']}|{v['vo']}")
    v["sfx_rencana"] = lap_sfx
    ops.append({"op": "add_clip", "track_kind": "text", "text": v["cta"], "start_ms": cta_mulai,
                "duration_ms": total_ms - cta_mulai,
                "style": {"x": 0.5, "y": 0.45, "size": 6.0, "width": 0.84, "color": "#ffffff",
                          "bg": warna["latar_gelap"].lower(), "bg_opacity": 0.75, "bold": True, "outline": False,
                          "align": "center", "font": "brand"}})
    # §17.1 penutup.end_card: aset visual.penutup + teks.tagline sesudah video (musik ikut sampai akhir).
    menunggu += gaya_mod.end_card(ops, g, total_ms, warna, m)
    # §17.3 visual.watermark: teks kecil sepanjang video (di sela teks lain; track text tidak boleh tumpang tindih).
    gaya_mod.watermark(ops, g.get("watermark"))
    return ops, menunggu


def qc(v: dict, ops: list[dict], target, media: dict, terlarang: list[str], durasi_sumber: dict, deteksi=None) -> dict:
    hasil = []

    def cek(nama, lulus, ket=""):
        hasil.append({"cek": nama, "lulus": bool(lulus), "ket": ket})

    if target:
        cek("durasi", target[0] <= v["durasi"] <= target[1], f"{v['durasi']:.1f}".replace(".", ",") + f" detik, batas {target[0]:.0f}-{target[1]:.0f} detik")
    else:
        cek("durasi", True, f"{v['durasi']:.1f}".replace(".", ",") + " detik, tanpa batas (diputuskan tim)")
    cek("hook_3_detik", v["hook"]["dari"] == 0 and v["hook"]["sampai"] <= 3.0, v["hook"]["teks"])
    teks_layar = " ".join(o.get("text", "") for o in ops).lower()
    kena = [t for t in terlarang if t and t.lower() in teks_layar]
    cek("kata_terlarang", not kena, ", ".join(kena))
    if deteksi:
        # Jaring kedua: kalimat VO terpakai + teks di layar tidak boleh menyebut brand lain.
        sebut = [f"{x}" for k in v["rv"]["kalimat"] if (x := deteksi.cek(k["teks"]))]
        sebut += [f"layar: {x}" for o in ops if o.get("text") and (x := deteksi.cek(o["text"]))]
        cek("brand_lain", not sebut, ", ".join(dict.fromkeys(sebut)))
    cek("jumlah_ops", len(ops) <= MAKS_OPS, str(len(ops)))
    pendek = [f"{o['track_kind']}@{o['start_ms']}" for o in ops if o["op"] == "add_clip" and o["duration_ms"] < MIN_CLIP_MS]
    # (dicek semua track: video, audio/VO, subtitle, text)
    cek("klip_min_100ms", not pendek, ", ".join(pendek))
    per_track = {}
    for o in ops:
        if o["op"] == "add_clip":
            per_track.setdefault(o["track_kind"], []).append((o["start_ms"], o["start_ms"] + o["duration_ms"]))
    tumpang = [k for k, xs in per_track.items() if any(a2 < b1 for (_, b1), (a2, _) in zip(sorted(xs), sorted(xs)[1:]))]
    cek("track_tidak_tumpang_tindih", not tumpang, ", ".join(tumpang))
    vid = sorted(per_track.get("video", []))
    celah = [round(a2 - b1) for (_, b1), (a2, _) in zip(vid, vid[1:]) if a2 - b1 > 40]
    cek("video_tanpa_celah", not celah and vid and vid[0][0] == 0, f"celah ms: {celah}" if celah else "")
    lewat = [f"{o['media']}@{o['in_ms']}" for o in ops if o.get("track_kind") in ("video", "audio")
             and o.get("media", "").partition(":")[2] in durasi_sumber
             and o["in_ms"] + o["duration_ms"] > durasi_sumber[o["media"].partition(":")[2]] * 1000]
    cek("klip_dalam_sumber", not lewat, ", ".join(lewat))
    ph = {o["media"] for o in ops if "media" in o}
    cek("placeholder_dikenal", ph <= set(media), ", ".join(sorted(ph - set(media))))
    return {"schema": "engine-qc-rencana/1", "lulus": all(h["lulus"] for h in hasil), "cek": hasil}


# R20: media (konten/, public/) ada di folder DATA (MOTION_ENGINE_DATA, bawaan = repo); kode di ROOT.
from jalur import DATA as ROOT  # noqa: E402  (nama lama ROOT dipertahankan: aturan runner = di dalam folder mesin/data)
EKSTENSI_MEDIA = {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".wav", ".mp3", ".m4a", ".aac", ".ogg", ".opus",
                  ".flac", ".png", ".jpg", ".webp"}


def path_media(path: str) -> str:
    """Aturan runner (kontrak §8): path absolut (realpath) di DALAM root repo, ekstensi media saja."""
    real = Path(path)
    real = (real if real.is_absolute() else ROOT / real).resolve()
    if not real.is_relative_to(ROOT):
        raise ValueError(f"media di luar root mesin: {real}")
    if real.suffix.lower() not in EKSTENSI_MEDIA:
        raise ValueError(f"ekstensi bukan media: {real}")
    if not real.is_file():
        raise ValueError(f"media tidak ada: {real}")
    return str(real).replace("\\", "/")


LAPOR_KLAIM = ("klaim", "cocok", "shot_sumber_tag")


def siapkan_lib(lib: dict, job: dict, brand_raw: dict, vo_lib: dict | None = None) -> dict:
    """Shot Library untuk matcher: footage batch VO (jalur vo_batch) digabung DULU, baru klaim tiap shot diisi
    (tag owner job.koreksi_shot menang; cadangan dari ucapan). Kosakata klaim dari Brand Kit MENTAH (kunci `klaim`
    atau `teks.klaim`): brandkit.dari_ekspor tidak meneruskan kunci itu, jadi brand hasil muat_brand_kit tidak
    membawa kosakata brand. Dulu lib disusun ulang sesudah terapkan_klaim sehingga lib['_klaim_kamus'] hilang."""
    if vo_lib is not None:
        lib = {"footage": {**vo_lib["footage"], **lib["footage"]}, "shots": lib["shots"]}
    return klaim_mod.terapkan_klaim(lib, job, brand_raw)


def peringatan_matcher(sus: dict) -> list:
    """Peringatan dari matcher (mis. info klaim_tanpa_shot: kalimat berklaim tanpa shot demo) untuk rencana varian."""
    return [dict(w) for w in sus.get("peringatan") or [] if isinstance(w, dict)]


def tambah_klaim_salah(rencana: dict, lib: dict) -> dict:
    """Masalah kosakata klaim Brand Kit (frasa/id tidak sah) ditulis ke rencana.json supaya terlihat tim."""
    if lib.get("_klaim_salah"):
        rencana["klaim_salah"] = list(lib["_klaim_salah"])
    return rencana
SHOT_RENCANA = ("start", "dur", "jenis", "footage", "shot", "in", "alasan")


def kalimat_varian(kalimat_list, sus) -> list:
    """[{teks, dari, sampai, shot:[id]}], detik di timeline varian. Potongan tanpa id shot ditulis 'footage@in'."""
    res = []
    for k, vk in zip(kalimat_list, sus["vo_klip"]):
        a, b = vk["start"], vk["start"] + vk["dur"]
        ids = [p["shot"] or f"{p['footage']}@{p['in']:.1f}" for p in sus["potongan"]
               if p["start"] < b - 1e-3 and p["start"] + p["dur"] > a + 1e-3]
        res.append({"teks": k["teks"], "dari": round(a, 3), "sampai": round(b, 3), "shot": list(dict.fromkeys(ids)),
                    # Des 2026 (E2): laporan klaim kalimat / kecocokan shot dari matcher ikut diteruskan bila ada.
                    **{x: src[x] for src in (k, vk) for x in LAPOR_KLAIM if x in src}})
    return res


def jaccard(a: set, b: set) -> float:
    return len(a & b) / max(1, len(a | b))


def shot_per_kalimat(rv: dict, sus: dict) -> dict:
    """{id kalimat: tuple shot} — gambar yang menemani tiap kalimat VO."""
    out = {}
    for vk in sus["vo_klip"]:
        a, b = vk["start"], vk["start"] + vk["dur"]
        out[vk["kalimat"]] = tuple(p["shot"] or f"{p['footage']}@{p['in']:.0f}" for p in sus["potongan"]
                                   if p["start"] < b - 1e-3 and p["start"] + p["dur"] > a + 1e-3)
    return out


def sama_posisi(a: dict, b: dict) -> float:
    """Porsi kalimat (yang ada di kedua varian) dengan gambar identik."""
    bersama = set(a) & set(b)
    return sum(a[k] == b[k] for k in bersama) / max(1, len(bersama))


def shot_klaim(sus: dict, kunci=None) -> set:
    """Shot yang dipilih matcher KARENA klaimnya cocok dengan kalimat VO (potongan ber-`klaim`). Shot demo yang
    sengaja ditandai owner memang dipakai ulang tiap kalimat berklaim sama: tidak dihitung saat cek kemiripan antar
    varian (dulu: semua varian VO sama ditolak "posisi shot sama"/"shot terlalu mirip"). `kunci` mengubah potongan
    ke id pembanding (mis. kunci lintas batch riwayat); bawaan id shot lokal."""
    kunci = kunci or (lambda p: p["shot"] or f"{p['footage']}@{p['in']:.0f}")
    return {kunci(p) for p in sus.get("potongan", []) if p.get("klaim") and p.get("shot")}


def _tanpa(per_kalimat: dict, abaikan: set) -> dict:
    """per_kalimat tanpa shot `abaikan`; kalimat yang gambarnya hanya shot itu tidak ikut dibandingkan."""
    out = {}
    for k, t in per_kalimat.items():
        sisa = tuple(s for s in t if s not in abaikan)
        if sisa:
            out[k] = sisa
    return out


def alasan_mirip(a: dict, b: dict, abaikan: set = frozenset()) -> str | None:
    """Alasan varian a terlalu mirip b ({_shots, _pembuka, _per_kalimat}), atau None. Shot `abaikan` (shot demo
    pilihan klaim) tidak dihitung. Varian yang identik penuh tetap ditolak walau semua shotnya shot klaim."""
    if a["_shots"] == b["_shots"] and a["_pembuka"] == b["_pembuka"] and a["_per_kalimat"] == b["_per_kalimat"]:
        return "pembuka sama" if a["_pembuka"] else "shot terlalu mirip"
    if a["_pembuka"] and a["_pembuka"] not in abaikan and a["_pembuka"] == b["_pembuka"]:
        return "pembuka sama"
    if jaccard(a["_shots"] - abaikan, b["_shots"] - abaikan) > MAKS_MIRIP:
        return "shot terlalu mirip"
    if sama_posisi(_tanpa(a["_per_kalimat"], abaikan), _tanpa(b["_per_kalimat"], abaikan)) > MAKS_SAMA_POSISI:
        return "posisi shot sama"
    return None


def path_vo(job: dict, brand_raw: dict, kunci: str) -> Path:
    """§22: file VO dari sumber job (refs app) atau dari aset Brand Kit."""
    for x in job.get("sumber", []) or []:
        if x.get("kunci") == kunci and x.get("path"):
            return Path(x["path"])
    for a in brand_raw.get("aset", []) or []:
        if a.get("kunci") == kunci and a.get("path"):
            return Path(a["path"])
    raise Ditolak("File suara narasi yang dipilih tidak ditemukan. Pilih ulang suara narasinya.")


def kandidat_vo_library(idx: dict, kunci: str, brand: dict) -> dict:
    """§22: VO dari Library sebagai SATU kandidat VO berbentuk vo_mod.kandidat (kalimat utuh, urutan tetap)."""
    kata = vo_library.kata_absolut(idx)
    ks = []
    for i, s in enumerate(idx["kalimat"]):
        kk = [{**w, "prob": 1.0} for w in kata if w["kalimat"] == i]
        ks.append({"id": i, "teks": s["teks"], "dari": float(s["mulai"]), "sampai": float(s["akhir"]), "kata": kk,
                   "topik": topik_dari(s["teks"]), "teknis": None, "brand_lain": None,
                   "saran_buang": alasan_buang(s["teks"], brand.get("superlatif_dilarang", []))})
    return {"id": kunci, "kalimat": ks, "durasi": float(idx["kalimat"][-1]["akhir"]), "skor": 0}


# ---- Peringatan & alasan dalam kalimat biasa (audit 15 Des A1/A2/A5/C1; KONTRAK §34) ----
# Tiap peringatan varian: {level: info|warn|block, jenis, pesan (kalimat biasa siap tampil), ...kolom lama}.
# block = varian ditandai gagal cek (tabel menampilkan peringatan, bukan centang); warn = catatan kuning; info = catatan.
JUDUL_CEK = {"durasi": ("warn", "Panjang video {ket}; di luar batas yang kamu tentukan."),
             "hook_3_detik": ("warn", "Kalimat pembuka lebih dari 3 detik atau tidak mulai dari detik 0."),
             "kata_terlarang": ("block", "Teks di layar memuat kata terlarang: {ket}. Ganti narasinya atau jangan pilih varian ini."),
             "brand_lain": ("block", "Ada teks yang menyebut toko atau merek lain: {ket}. Jangan pilih varian ini."),
             "jumlah_ops": ("block", "Susunan video terlalu rumit ({ket} langkah). Susun ulang batch ini."),
             "klip_min_100ms": ("block", "Ada potongan yang terlalu singkat (kurang dari 0,1 detik). Susun ulang batch ini."),
             "track_tidak_tumpang_tindih": ("block", "Ada isi video yang saling menumpuk di jalur yang sama. Susun ulang batch ini."),
             "video_tanpa_celah": ("block", "Ada bagian video yang kosong tanpa gambar. Susun ulang batch ini."),
             "klip_dalam_sumber": ("block", "Ada potongan yang melewati panjang video bahan. Susun ulang batch ini."),
             "placeholder_dikenal": ("block", "Ada file yang tidak dikenali saat menyusun video. Susun ulang batch ini.")}


def pesan_peringatan(w: dict) -> str:
    """Kalimat biasa untuk peringatan lama yang belum punya `pesan` (pembuat peringatan baru menulis `pesan` sendiri)."""
    j, det = w.get("jenis"), w.get("detik")
    di = f" di detik {det:.1f}".replace(".", ",") if isinstance(det, (int, float)) else ""
    if j == "rusak":
        return "Varian ini rusak dan tidak bisa dibuat videonya. Susun ulang batch ini atau jangan pilih varian ini."
    if j == "durasi_sumber":
        return "Ada potongan yang dipendekkan otomatis supaya tidak melewati panjang video bahan."
    if j == "watermark":
        return ("Ada logo atau tulisan dari video bahan yang belum ditutup blur. "
                "Centang \"Video bahan ini jelas milik merek ini\" kalau semua bahan memang milik sendiri, supaya logo dan tulisannya ditutup blur.")
    if j == "teks_bawaan":
        return f"Potongan{di} berisi tulisan bawaan dari video bahan. Centang \"Video bahan ini jelas milik merek ini\" supaya tulisannya ditutup blur."
    if j == "saran_buang":
        return vo_mod.pesan_saran(w)
    if j == "shot_dikecualikan":
        return (f"Potongan{di} memakai bagian gambar yang sudah dikecualikan tim. "
                "Susun ulang batch ini atau jangan pilih varian ini.")
    if j == "musik_tanpa_lisensi":
        return "Musiknya diambil dari video lain dan belum berlisensi iklan. Hanya untuk uji; jangan dipakai untuk iklan."
    return w.get("teks") or ""


def lengkapi_peringatan(lst: list[dict]) -> list[dict]:
    for w in lst:
        w.setdefault("pesan", pesan_peringatan(w))
    return lst


def status_cek(lst: list[dict], qc_lulus: bool) -> str:
    """"gagal" (tabel menampilkan peringatan) bila ada level block atau cek otomatis gagal; "perhatian" bila ada
    level warn; selain itu "lulus"."""
    if not qc_lulus or any(w.get("level") == "block" for w in lst):
        return "gagal"
    return "perhatian" if any(w.get("level") == "warn" for w in lst) else "lulus"


def peringatan_qc(q: dict) -> list[dict]:
    """Pemeriksaan otomatis yang gagal jadi peringatan berkalimat biasa."""
    out = []
    for c in q["cek"]:
        if c["lulus"]:
            continue
        level, kalimat = JUDUL_CEK.get(c["cek"], ("warn", "Pemeriksaan otomatis gagal: " + c["cek"]))
        out.append({"level": level, "jenis": "cek_gagal", "cek": c["cek"], "teks": c.get("ket", ""),
                    "pesan": kalimat.format(ket=c.get("ket") or "-")})
    return out


def akun_merek(brand_raw: dict) -> set[str]:
    """Akun (handle) merek aktif dari Brand Kit, huruf kecil tanpa @."""
    b = brand_raw.get("brand") if isinstance(brand_raw.get("brand"), dict) else brand_raw
    h = b.get("handle") or brand_raw.get("handle")
    nilai = list(h.values()) if isinstance(h, dict) else [h]
    return {x.lower().lstrip("@") for x in nilai if isinstance(x, str) and x.strip()}


def peringatan_logo(potongan: list[dict], lib_footage: dict, akun_sendiri: set, akun_brand: set, hak_jelas: bool, deteksi=None) -> list[dict]:
    """Peringatan logo akun TikTok lain pada video bahan yang dipakai varian ini. SELALU muncul, juga saat kolom
    "Akun sendiri" kosong (dulu hanya kalau diisi, dan logo yang namanya tak terbaca lolos tanpa kabar).
    Pembanding: akun_sendiri dari job, kalau kosong akun merek dari Brand Kit. Hak pakai jelas -> level info."""
    ref = akun_sendiri or akun_brand
    lain, tak_terbaca = set(), []
    for f in sorted({p["footage"] for p in potongan}):
        wm = (lib_footage.get(f) or {}).get("watermark") or {}
        ak = {a.lower().lstrip("@") for a in wm.get("akun", []) or []}
        if ak:
            # milik sendiri: cocok persis, atau dikenali pendeteksi merek (nama/handle Brand Kit, toleran salah eja)
            lain |= {a for a in ak if a not in ref and not (deteksi and deteksi._milik_sendiri(brand_lain.inti(a)))}
        elif wm.get("tiktok"):
            tak_terbaca.append(f)
    level = "info" if hak_jelas else "warn"
    # Logo akun lain tanpa blur dan pembandingnya ada: varian jadi ⚠ (block) dan tidak ikut "Pilih semua".
    # Pembanding kosong (batch lama tanpa Brand Kit) tetap warn supaya tidak semuanya ⚠.
    level_lain = "info" if hak_jelas else ("block" if ref else "warn")
    out = []
    if lain:
        daftar = ", ".join("@" + a for a in sorted(lain))
        out.append({"level": level_lain, "jenis": "logo_akun_lain", "akun": sorted(lain),
                    "teks": "footage dari akun: " + daftar,
                    "pesan": f"Ada video bahan berlogo akun lain ({daftar}). Pastikan akun itu milik merek ini, "
                             "atau jangan pilih varian ini."})
    if tak_terbaca:
        out.append({"level": level, "jenis": "logo_akun_tak_terbaca", "footage": tak_terbaca,
                    "teks": "logo TikTok ada, nama akun tidak terbaca: " + ", ".join(tak_terbaca),
                    "pesan": "Ada video bahan berlogo TikTok yang nama akunnya tidak terbaca. "
                             "Cek sendiri pemilik videonya sebelum dipilih."})
    return out


def peringatan_blur(terpotong: list[dict]) -> list[dict]:
    """Area logo/tulisan yang tidak tertutup blur karena batas 8 area per potongan."""
    out = []
    for t in terpotong:
        jml = len(t["jenis"])
        penting = any(j in ("logo", "footer") for j in t["jenis"])
        out.append({"level": "warn" if penting else "info", "jenis": "area_blur_tidak_tertutup", "detik": t["detik"],
                    "jumlah": jml,
                    "pesan": f"Di detik {t['detik']:.1f}".replace(".", ",") + f" ada {jml} area logo atau tulisan bawaan yang tidak tertutup blur "
                             "(satu potongan hanya bisa menutup 8 area). Cek dan tutup sendiri di Edit."})
    return out


def peringatan_berulang(sus: dict) -> list[dict]:
    """C1: potongan gambar yang sama dipakai lebih dari sekali di satu varian (video bahan sedikit -> monoton)."""
    c = Counter(p["shot"] for p in sus["potongan"] if p["jenis"] == "broll" and p.get("shot"))
    ulang = {s: n for s, n in c.items() if n > 1}
    if not ulang:
        return []
    daftar = ", ".join(f"{s} dipakai {n} kali" for s, n in sorted(ulang.items()))
    return [{"level": "info", "jenis": "potongan_berulang", "potongan": ulang,
             "pesan": f"Potongan {daftar} di video ini. Video bahan kurang banyak, jadi gambarnya terasa berulang; "
                      "tambah video bahan kalau mau lebih beragam."}]


def pesan_vo_tolak(alasan: str, id_: str = "") -> dict:
    """Alasan narasi (video bahan) tidak dipakai: {pesan, tindakan} dalam kalimat biasa. `alasan` = kode lama mesin."""
    awal = f"Video {id_}: " if id_ else ""
    a = alasan or ""
    if a.startswith("tidak ada vokal"):
        return {"pesan": awal + "tidak punya suara orang bicara yang bisa dibaca, jadi hanya dipakai sebagai gambar, bukan narasi.",
                "tindakan": ""}  # video ini memang hanya untuk gambar, tidak perlu tindakan
    if a.startswith("tidak ada ucapan"):
        return {"pesan": awal + "tidak terdengar orang bicara (kemungkinan hanya musik), jadi tidak dipakai sebagai narasi.",
                "tindakan": "Pakai video yang ada orang bicaranya, atau pilih narasi dari batch lain."}
    if a.startswith("transkrip tidak meyakinkan"):
        return {"pesan": awal + "suaranya kurang jelas terbaca (kemungkinan lagu, hitungan, atau arahan pengambilan gambar), "
                "jadi tidak dipakai sebagai narasi.",
                "tindakan": "Pakai video yang jelas ada orang bicara ke kamera, atau pilih narasi dari batch lain."}
    if a.startswith("tidak menyebut produk"):
        produk = a[a.find("(") + 1:a.rfind(")")] if "(" in a else ""
        return {"pesan": awal + f"narasinya tidak menyebut produk ({produk}), jadi tidak dipakai." if produk
                else awal + "narasinya tidak menyebut produk, jadi tidak dipakai.",
                "tindakan": "Kosongkan kolom produk, atau isi dengan kata yang memang diucapkan di video."}
    if a.startswith("semua kalimat menyebut brand lain"):
        return {"pesan": awal + "semua kalimat narasinya menyebut toko atau merek lain, jadi tidak dipakai.",
                "tindakan": "Pakai video narasi dari merek ini, atau pilih narasi dari batch lain."}
    if a.startswith("tidak ada kalimat utuh"):
        return {"pesan": awal + "narasinya terlalu pendek atau terpotong sehingga tidak ada kalimat yang utuh.",
                "tindakan": "Pakai video yang bicaranya lebih panjang."}
    if a.startswith("watermark akun lain"):
        akun = a.partition(":")[2].strip()
        return {"pesan": awal + f"berlogo akun lain ({akun}), jadi tidak dipakai di batch ini.",
                "tindakan": "Kalau akun itu memang milik merek ini, isi kolom \"Akun TikTok milik merek ini\" dengan akun tersebut."}
    if a.startswith("semua kalimat kena buang otomatis"):
        mentah = a[a.find("(") + 1:a.rfind(")")] if "(" in a else ""
        jenis = "; ".join(vo_mod.nama_aturan(j.strip()) if j.strip() != "lainnya" else "aturan lain"
                          for j in mentah.split(",") if j.strip())
        return {"pesan": awal + f"semua kalimat narasinya kena aturan buang otomatis: {jenis}. Jadi tidak ada yang tersisa.",
                "tindakan": "Matikan centang buang otomatis untuk jenis itu, atau pakai narasi yang lebih panjang."}
    m = re.match(r"durasi jadi ([\d.]+) dtk di luar target (\d+)-(\d+)", a)
    if m:
        return {"pesan": awal + f"kalau disusun, narasinya jadi {m[1]} detik, di luar batas panjang video ({m[2]}-{m[3]} detik).",
                "tindakan": "Pakai narasi yang panjangnya lebih pas, atau tambah video bahan."}
    return {"pesan": awal + "tidak dipakai sebagai narasi karena tidak lolos pemeriksaan suara.",
            "tindakan": "Pakai video lain yang ada orang bicaranya."}


ALASAN_CALON = {
    "pembuka sama": ("Potongan pembukanya sama dengan varian lain.",
                     "Tambah video bahan baru supaya pilihan pembukanya lebih banyak."),
    "shot terlalu mirip": ("Potongan gambarnya terlalu mirip dengan varian lain dari narasi yang sama.",
                           "Tambah video bahan baru supaya gambarnya lebih beragam."),
    "posisi shot sama": ("Gambar di tiap kalimat terlalu sama dengan varian lain dari narasi yang sama.",
                         "Tambah video bahan baru supaya gambarnya lebih beragam."),
    "terlalu sinkron": ("Terlalu banyak memakai rekaman asli kreator, jadi mirip video aslinya.",
                        "Tambah video bahan dari orang atau sudut pengambilan lain."),
    "riwayat (pembuka)": ("Pembukanya sudah pernah dipakai batch sebelumnya.",
                          "Tambah video bahan baru."),
    "riwayat (mirip)": ("Susunannya terlalu mirip dengan varian dari batch sebelumnya.",
                        "Tambah video bahan baru."),
}


def calon_ditolak_pesan(gagal: dict) -> list[dict]:
    """Kenapa calon varian ditolak (dihitung per alasan), kalimat biasa + saran tindakan."""
    out = []
    for al, n in sorted(gagal.items(), key=lambda x: -x[1]):
        pesan, tindakan = ALASAN_CALON.get(al, (f"Calon varian ditolak: {al}.", "Tambah video bahan baru."))
        out.append({"alasan": al, "jumlah": n, "pesan": f"{n} calon ditolak. {pesan}", "tindakan": tindakan})
    return out


def lindungi_kalimat(produk_kata: list[str], kamus) -> "callable":
    """B11: kalimat yang menyebut produk, harga, klaim, atau ajakan beli tidak dibuang demi variasi."""
    pk = {norm(x) for x in produk_kata if x}

    def f(k: dict) -> bool:
        if {"cta", "harga"} & set(k.get("topik") or []):
            return True
        if pk and pk & {norm(x) for x in (k.get("teks") or "").split()}:
            return True
        return bool(klaim_mod.klaim_dari(k.get("teks") or "", kamus))
    return f


def penting_vo_tolak(vo_tolak: list[dict]) -> list[dict]:
    """Narasi yang benar-benar ditolak. Video tanpa suara (hanya jadi gambar) tidak dihitung."""
    return [t for t in vo_tolak if not t["alasan"].startswith("tidak ada vokal")]


def ringkasan_gagal(vo_tolak: list[dict], calon: list[dict], saran: list[str]) -> str:
    """Kalimat untuk pemakai saat tidak ada satu pun varian yang jadi: sebab utama + apa yang bisa dilakukan."""
    bagian = []
    penting = penting_vo_tolak(vo_tolak)
    if penting:
        bagian.append(f"{len(penting)} narasi tidak dipakai. " + " ".join(t["pesan"][0].upper() + t["pesan"][1:] for t in penting[:3]))
    if calon:
        bagian.append(calon[0]["pesan"])
    if saran:
        bagian.append("Yang bisa dilakukan: " + " ".join(dict.fromkeys(saran)))
    return " ".join(bagian)


def jalankan(job_dir: Path) -> int:
    job = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    if job.get("mode") != "batch":
        raise Ditolak("job.json bukan mode batch")
    batch = job["batch"]
    batch_dir = KONTEN / "2-dipisah" / batch
    out_dir = job_dir / "out"
    out_dir.mkdir(parents=True, exist_ok=True)
    tujuan = job.get("tujuan", "konversi")
    target = tuple(job["batas_durasi"]) if job.get("batas_durasi") else None
    saran_durasi = SARAN_DURASI.get(tujuan, (20.0, 30.0))
    buang_otomatis = set(job.get("buang_otomatis", []))
    brief = job.get("brief", {})
    placement = brief.get("placement", "tiktok")
    rng = random.Random(job.get("seed", 1))
    izin_tanpa = bool(job.get("izinkan_musik_tanpa_lisensi", False))
    hak_jelas = bool(job.get("hak_pakai_jelas", False))
    mode_ops = job.get("mode_ops", "kompat")
    kecuali = frozenset(job.get("kecualikan_shot", []))

    progres("cek_input", 2, batch)
    bk_path = job_dir / job.get("brand_kit", "brand_kit.json")
    if not bk_path.exists():
        bk_path = PIPELINE.parent / "brandkit" / "aysilla.json"  # masa peralihan (format lama)
    brand = muat_brand_kit(bk_path)
    brand_raw = json.loads(bk_path.read_text(encoding="utf-8"))
    terlarang = list(dict.fromkeys(brand.get("superlatif_dilarang", [])))
    # R18 §17: preset aktif (job.preset) dari Brand Kit + pilihan audio per job. Tidak ada = perilaku lama.
    brand, gaya = gaya_mod.siapkan(brand, json.loads(bk_path.read_text(encoding="utf-8")), job)
    if gaya.get("salah"):
        raise Ditolak(gaya["salah"])
    if not (batch_dir / "video-bisu").is_dir():
        raise Ditolak(f"Batch {batch} belum dipisah suara dan gambarnya. Unggah video bahannya dulu di menu Batch, lalu susun lagi.")

    lib_path = batch_dir / "shots.json"
    if not lib_path.exists():
        progres("shot_library", 5, "membaca potongan gambar (sekali per batch)")
        cmd = [str(BATCH_PY), str(PIPELINE / "batch" / "shotlib.py"), batch] + (["--tiktok"] if job.get("shot_tiktok") else [])
        subprocess.run(cmd, check=True, stdout=sys.stderr, cwd=ROOT)  # ROOT di sini = DATA
    RUSAK = "Daftar potongan gambar batch ini rusak. Unggah ulang videonya supaya dibaca ulang."
    try:
        lib = json.loads(lib_path.read_text(encoding="utf-8"))
        shot_footage = set(lib["footage"])
        if not isinstance(lib.get("shots"), list):
            raise ValueError("shots bukan daftar")
    except (ValueError, KeyError, TypeError, OSError):
        raise Ditolak(RUSAK)
    # Jalur VO: gambar dari batch ini, voice over dari batch lain (vo_batch). Default: batch yang sama.
    vo_batch = job.get("vo_batch") or batch
    vo_dir = KONTEN / "2-dipisah" / vo_batch
    vo_lib = None
    if vo_batch != batch:
        if not (vo_dir / "shots.json").exists():
            raise Ditolak(f"Batch narasi {vo_batch} belum dipisah atau belum punya daftar potongan. Pisahkan dulu batch itu, lalu susun lagi.")
        try:
            vo_lib = json.loads((vo_dir / "shots.json").read_text(encoding="utf-8"))
            if not (isinstance(vo_lib, dict) and isinstance(vo_lib.get("footage"), dict) and isinstance(vo_lib.get("shots"), list)):
                raise ValueError("struktur salah")
        except (ValueError, OSError):
            raise Ditolak(f"Daftar potongan gambar batch narasi {vo_batch} rusak. Unggah ulang videonya supaya dibaca ulang.")
    lib = siapkan_lib(lib, job, brand_raw, vo_lib)
    vo_lib = vo_lib if vo_lib is not None else lib

    progres("rencana", 20, "memilih narasi")
    produk = brief.get("produk", "")
    produk_kata = [x for x in re.split(r"\s+", produk.lower()) if x] + ["celana"] if produk else []
    akun_semua = sorted({a for m in lib["footage"].values() for a in m.get("watermark", {}).get("akun", [])})
    deteksi = brand_lain.dari_job(brand_raw, brand, job.get("akun_sendiri", []), akun_semua,
                                  merek_ruang_kerja=job.get("merek_ruang_kerja"))
    # §22 VO dari Library: satu VO tetap (teks sudah diketahui, tanpa Whisper); variasi antar varian = susunan shot.
    try:
        cfg_vo = vo_library.konfigurasi(job)
        vo_path = idx_vo = None
        if cfg_vo:
            vo_path = path_vo(job, brand_raw, cfg_vo["media"])
            idx_vo = vo_library.muat_index(job_dir / cfg_vo["index"], vo_library.durasi_media(vo_path))
    except vo_library.Ditolak as e:
        raise Ditolak(str(e)) from None
    if cfg_vo:
        vos, vo_tolak = [kandidat_vo_library(idx_vo, cfg_vo["media"], brand)], []
    else:
        vos, vo_tolak = vo_mod.kandidat(vo_dir, vo_lib, brand, produk_kata, deteksi)
    tolak_ids = {t["id"] for t in vo_tolak}
    # Footage boleh jadi broll: semua, kecuali yang ucapannya tentang produk lain.
    produk_lain = {t["id"] for t in vo_tolak if t["alasan"].startswith("tidak menyebut produk")}
    footage_boleh = shot_footage - produk_lain
    # Hak pakai: kalau job menyebut akun sendiri, footage ber-watermark akun lain tidak dipakai sama sekali.
    akun_sendiri = {a.lower().lstrip("@") for a in job.get("akun_sendiri", [])}
    akun_footage = {f: m["watermark"].get("akun", []) for f, m in lib["footage"].items()}
    akun_brand = akun_merek(brand_raw)
    milik_lain = set()
    if akun_sendiri:
        milik_lain = {f for f, ak in akun_footage.items() if ak and not ({a.lower().lstrip("@") for a in ak} & akun_sendiri)}
        footage_boleh -= milik_lain
        vos = [v for v in vos if v["id"] not in milik_lain]
        vo_tolak += [{"id": f, "alasan": "watermark akun lain: " + ", ".join(akun_footage[f])} for f in sorted(milik_lain)]

    # A8: narasi yang SEMUA kalimatnya kena jenis yang dicentang tim dilewati dengan alasan (dulu: galat teknis).
    if not cfg_vo and buang_otomatis:
        sisa_vo = []
        for x in vos:
            if vo_mod.semua_terbuang(x, buang_otomatis):
                jenis = sorted({vo_mod._jenis(k["saran_buang"]) or "lainnya" for k in x["kalimat"]})
                vo_tolak.append({"id": x["id"], "alasan": f"semua kalimat kena buang otomatis ({', '.join(jenis)})"})
            else:
                sisa_vo.append(x)
        vos = sisa_vo

    # R6 riwayat pakai lintas batch per brand (owner 15 Nov no. 16). Hybrid: job.abaikan_riwayat mematikannya.
    abaikan_riwayat = bool(job.get("abaikan_riwayat", False))
    brand_key = riwayat_mod.kunci_brand(brand_raw, brand)
    # Job tanpa job_id (CLI) memakai nama folder job, supaya jalan ulang mengganti entrinya, bukan menumpuk.
    riw_job_id = job.get("job_id") or f"folder:{job_dir.resolve().name}"
    riw = None if abaikan_riwayat else riwayat_mod.Riwayat(riwayat_mod.muat(brand_key), batch, vo_batch, riw_job_id)
    ditolak_riwayat = Counter()

    # A3 (keputusan owner): "otomatis" = narasi saja TANPA musik. Musik hanya kalau pemakai sengaja memilih
    # audio_pilihan "musik"/"keduanya"; kalau tidak dipakai, file musik tidak dibaca sama sekali.
    pakai_musik = gaya.get("audio_pilihan") in ("musik", "keduanya")
    musik_dilewati = []
    if pakai_musik:
        progres("rencana", 30, "memeriksa musik")
        mlib = musik_mod.library(brand_raw, vo_dir, izin_tanpa, tolak_ids, musik_dilewati)  # file rusak dilewati
    else:
        progres("rencana", 30, "narasi saja, tanpa musik")
        mlib = []

    n = int(job.get("jumlah", 10))
    varian, alasan_kurang = [], ""
    g_pakai, m_pakai, vo_pakai = Counter(), Counter(), Counter()
    if riw:
        g_pakai.update(riw.shot_terpakai())  # shot yang pernah dipakai batch lain dipilih paling akhir
    maks_per_vo = int(job.get("maks_per_vo", n if cfg_vo else MAKS_PER_VO))  # §22: satu VO untuk semua varian
    urutan_vo, vo_habis, gagal_vo, gagal_alasan = defaultdict(set), set(), Counter(), Counter()
    if riw:
        for x in vos:  # susunan kalimat VO yang pernah dipakai (batch mana pun) tidak diulang
            urutan_vo[x["id"]] |= riw.urutan(x["id"])
    hindari_pembuka = frozenset(riw.pembuka()) if riw else frozenset()
    lindungi = lindungi_kalimat(produk_kata, lib.get("_klaim_kamus"))
    percobaan = 0
    while len(varian) < n and vos and percobaan < n * 15:
        percobaan += 1
        sisa = [x for x in vos if vo_pakai[x["id"]] < maks_per_vo and x["id"] not in vo_habis]
        if not sisa:
            break
        vo_c = min(sisa, key=lambda x: (vo_pakai[x["id"]], gagal_vo[x["id"]], -x["skor"], rng.random()))
        if cfg_vo:  # §22: VO utuh, urutan tetap; kalimat terlarang hanya dilaporkan (tim yang menulis naskah)
            saran = [{"dari": k["dari"], "sampai": k["sampai"], "teks": k["teks"], "jenis": k["saran_buang"]}
                     for k in vo_c["kalimat"] if k["saran_buang"]]
            rv = vo_mod._hasil(vo_c, vo_c["kalimat"], [], saran, (target[0] - TAHAN, target[1] - TAHAN) if target else None)
        else:
            rv = vo_mod.susun(vo_c, rng, (target[0] - TAHAN, target[1] - TAHAN) if target else None, buang_otomatis)
            # Audio tidak boleh identik antar varian VO sama: susunan kalimat (urutan/isi) harus beda.
            # Kalimat produk/harga/klaim/ajakan beli tidak dibuang demi variasi (B11).
            if rv is not None:
                rv = vo_mod.ragamkan(rv, vo_c, rng, urutan_vo[vo_c["id"]],
                                     (target[0] - TAHAN, target[1] - TAHAN) if target else None, lindungi)
        if rv is None:
            vo_habis.add(vo_c["id"])  # kalimat VO ini terlalu sedikit untuk disusun beda lagi
            continue
        total_vo = rv["durasi_ucapan"] + TAHAN
        if target and (total_vo < target[0] or total_vo > target[1] + 0.5):
            vos.remove(vo_c)
            vo_tolak.append({"id": vo_c["id"], "alasan": f"durasi jadi {total_vo:.1f} dtk di luar target "
                             f"{target[0]:.0f}-{target[1]:.0f} (kalimat terlalu panjang/pendek)"})
            continue
        m = musik_mod.pilih(mlib, tujuan, rv["durasi_ucapan"] + TAHAN, rng, m_pakai) if pakai_musik else None
        if m is None and pakai_musik:
            raise Ditolak("Kamu memilih memakai musik, tetapi tidak ada musik yang boleh dipakai. Tambahkan musik berlisensi "
                          "iklan di Brand Kit, atau pilih narasi saja (tanpa musik)."
                          + ("".join(" " + x["pesan"] for x in musik_dilewati)))
        # Pembuka yang sudah dipakai varian lain dengan VO sama juga dihindari (dulu: pembuka selalu shot yang sama
        # karena skor topik kalimat pertama mengalahkan acak -> semua calon ditolak "pembuka sama", terutama §22).
        pembuka_job = {x["_pembuka"] for x in varian if x["vo"] == rv["vo"] and x["_pembuka"]}
        sus = matcher.susun_shot(rv, lib, footage_boleh, rng, m["ketukan"] if m else None, Counter(g_pakai),
                                 boleh_teks=hak_jelas, kecuali=kecuali, hindari_pembuka=hindari_pembuka | pembuka_job)
        # Shot tidak boleh melewati ujung file sumber. Potongan sinkron (bibir kreator) sudah dipendekkan + disambung
        # gambar lain oleh matcher (A7); kalau masih lewat (tak ada gambar pengganti), digeser mundur DENGAN peringatan.
        for p in sus["potongan"]:
            dmax = lib["footage"][p["footage"]]["durasi"]
            if p["in"] + p["dur"] > dmax:
                p["in"] = round(max(0.0, dmax - p["dur"] - 0.05), 3)
                p["blur"] = matcher._blur_watermark(lib["footage"][p["footage"]], p["in"], p["in"] + p["dur"])
                if p["jenis"] == "sinkron":
                    sus.setdefault("peringatan", []).append({
                        "level": "warn", "jenis": "bibir_geser", "detik": round(p["start"], 2),
                        "pesan": "Rekaman kreator habis sebelum bagian ini selesai dan tidak ada gambar lain untuk "
                                 "menyambung, jadi bibir bisa terlihat tidak pas dengan suara. Tambah video bahan atau cek di Edit."})
        shots = {p["shot"] or f"{p['footage']}@{p['in']:.0f}" for p in sus["potongan"]}
        pembuka = sus["potongan"][0]["shot"] if sus["potongan"] else None
        per_kalimat = shot_per_kalimat(rv, sus)
        calon_k = {"_shots": shots, "_pembuka": pembuka, "_per_kalimat": per_kalimat}
        abaikan = shot_klaim(sus)  # shot demo pilihan klaim (tag owner) boleh berulang antar varian
        mirip = [(x, al) for x in varian if x["vo"] == rv["vo"]
                 and (al := alasan_mirip(calon_k, x, abaikan | x.get("_klaim", set())))]
        terlalu_asli = sus["rasio_sinkron"] > matcher.MAKS_SINKRON + 0.1
        mirip_riwayat = False
        if riw and not (mirip or terlalu_asli):
            # Riwayat: pembuka tidak boleh sama dengan pembuka batch sebelumnya; varian VO sama diukur dengan aturan §11.
            kx = lambda p: riwayat_mod.kunci_shot(batch, vo_batch, p)  # noqa: E731
            lokal = {p["shot"] or f"{p['footage']}@{p['in']:.0f}": kx(p) for p in sus["potongan"]}
            shots_x = {kx(p) for p in sus["potongan"]}
            pembuka_x = kx(sus["potongan"][0]) if sus["potongan"] else None
            per_x = {i: tuple(lokal.get(s, s) for s in t) for i, t in per_kalimat.items()}
            calon_x = {"_shots": shots_x, "_pembuka": pembuka_x, "_per_kalimat": per_x}
            abaikan_x = shot_klaim(sus, kx)
            if pembuka in hindari_pembuka:
                mirip_riwayat = "pembuka"
            else:
                for x in riw.sebanding(vo_c["id"]):
                    if alasan_mirip(calon_x, x, abaikan_x):
                        mirip_riwayat = "mirip"
                        break
            if mirip_riwayat:
                ditolak_riwayat[mirip_riwayat] += 1
        if mirip or terlalu_asli or mirip_riwayat:
            for _, al in mirip[:1]:  # alasan ditolak (untuk tim): shot sama / pembuka sama / posisi sama
                gagal_alasan[al] += 1
            if terlalu_asli:
                gagal_alasan["terlalu sinkron"] += 1
            if mirip_riwayat:
                gagal_alasan[f"riwayat ({mirip_riwayat})"] += 1
            if m:  # batch tanpa musik: m = None (dulu crash: "NoneType not subscriptable")
                m_pakai[m["kunci"]] -= 1
            gagal_vo[vo_c["id"]] += 1
            if gagal_vo[vo_c["id"]] >= (n * 15 if cfg_vo else 12):  # §22: satu VO, variasi hanya dari shot
                vo_habis.add(vo_c["id"])  # VO ini sudah jenuh: tidak ada susunan gambar yang cukup beda lagi
            continue
        for p in sus["potongan"]:
            if p["jenis"] == "broll":
                g_pakai[p["shot"]] += 1
        vo_pakai[vo_c["id"]] += 1
        urutan_vo[vo_c["id"]].add(tuple(rv["urutan"]))
        k0 = rv["kalimat"][0]
        hook_sampai = min(3.0, k0["sampai"] - k0["dari"] + 0.1)
        cta = rv["cta_terucap"]
        cta_teks = brand.get("cta", {}).get(placement) or ""
        if cta and not (placement != "tiktok" and "keranjang" in cta.lower()) and len(cta.split()) <= 7:
            cta_teks = cta.rstrip(".!")
        idx = len(varian) + 1
        v = {"id": f"varian-{idx:03d}", "vo": rv["vo"], "rv": rv, "susunan": sus, "musik": m,
             "durasi": sus["durasi"], "hook": {"teks": (vo_library.hook_vo(idx_vo) if cfg_vo else None)
                                               or gaya_mod.teks_hook(rv, gaya.get("hook") or {}), "dari": 0.0,
                                               "sampai": round(hook_sampai, 2)},
             "cta": cta_teks, "_shots": shots,
             "_pembuka": pembuka, "_per_kalimat": per_kalimat, "_klaim": abaikan}
        v["caption"] = frasa_caption(rv["kalimat"], sus["vo_klip"])
        varian.append(v)
        progres("rencana", 30 + int(60 * len(varian) / n), f"{v['id']}: narasi {v['vo']}, {len(sus['potongan'])} potongan")
    tindakan = []
    calon_pesan = calon_ditolak_pesan(gagal_alasan)
    if len(varian) < n:
        alasan_kurang = (f"Hanya {len(varian)} dari {n} varian yang bisa dibuat. Dari {len(vos)} narasi yang layak, "
                         f"satu narasi dipakai maksimal {maks_per_vo} kali supaya suaranya tidak berulang, "
                         "dan tiap varian harus beda gambarnya.")
        if len(vos) * maks_per_vo < n:
            tindakan.append(f"Tambah video narasi baru (satu narasi maksimal {maks_per_vo} varian).")
        if calon_pesan:
            tindakan += [c["tindakan"] for c in calon_pesan[:2]]
        elif not tindakan:
            tindakan.append("Tambah video bahan baru supaya gambarnya lebih beragam.")
        if riw and riw.entri:
            alasan_kurang += (f" Bahan dan susunan narasi dari batch sebelumnya tidak diulang ({len(riw.entri)} varian "
                              "lama tercatat"
                              + (f", {sum(ditolak_riwayat.values())} calon ditolak karena mirip" if ditolak_riwayat else "")
                              + ").")
            tindakan.append("Tambah video bahan baru; bahan dari batch lama tidak diulang.")
        tindakan = list(dict.fromkeys(tindakan))
    vo_tolak = [{**t, **pesan_vo_tolak(t["alasan"], t["id"])} for t in vo_tolak]

    media = {}
    tabel = []
    for v in varian:
        rv, sus, m = v["rv"], v["susunan"], v["musik"]
        dibuang_pesan = [vo_mod.pesan_dibuang(d) for d in rv["dibuang"]]  # A4/B11: teks asli + alasan tiap kalimat dibuang
        bukan_iklan = bool(m and not m["lisensi_iklan"])
        ops, menunggu = buat_ops(v, brand, mode_ops, hak_jelas, gaya, lib)
        kunci_brand = {a["kunci"] for a in brand_raw.get("aset", []) if a.get("kunci")}
        aset_lokal = {o["media"] for o in ops if o.get("media") and not o["media"].startswith(("$sumber", "$vo:"))
                      and o["media"] not in kunci_brand  # aset Brand Kit (SFX, musik) dikenal runner lewat Brand Kit
                      and not (m and o["media"] == m["kunci"] and m["sumber"] == "brand_kit")}
        for o in ops:
            ph = o.get("media")
            if not ph:
                continue
            kind, _, fid = ph.partition(":")
            if kind == "$sumber":
                media[ph] = path_media(lib["footage"][fid]["video"])
            elif kind == "$vokal":
                media[ph] = path_media(lib["footage"][fid]["vokal"])
            # §22: "$vo:" = aset VO Brand Kit (Media workspace, di luar root mesin): app/runner sudah mengenalnya
            # lewat Brand Kit/refs, jadi TIDAK ditulis ke aset_lokal; path hanya dipakai untuk cek durasi.
            elif kind == "$sfx" and ph not in kunci_brand:  # SFX bawaan mesin (public/sfx)
                media[ph] = path_media(str(ROOT / "public" / "sfx" / f"{fid}.wav"))
            elif kind == "$musik" and m and ph == m["kunci"] and m["sumber"] != "brand_kit":
                # Musik dari Brand Kit sudah dikenal runner lewat asetnya; hanya musik milik mesin yang ditulis.
                media[ph] = path_media(m["path"])
        # Pengaman (venus, 14 Nov): tiap klip <= panjang ASLI file sumbernya. Satu klip yang kelebihan
        # dulu membuat Motion Studio menolak Simpan keputusan untuk SEMUA varian (KORSET varian-003).
        aset_brand = {a["kunci"]: a.get("path") for a in brand_raw.get("aset", []) if a.get("kunci")}
        if vo_path is not None:
            aset_brand.setdefault(cfg_vo["media"], str(vo_path))
        path_of = lambda k, media=media, aset_brand=aset_brand: media.get(k) or aset_brand.get(k)  # noqa: E731
        catatan_durasi = jaga_durasi(ops, path_of) + buang_teks_kosong(ops) + rapikan_kata(ops)
        masih_lebih = cek_durasi(ops, path_of)
        # Satu catatan ringkas (dulu satu per klip: belasan kalimat sama di daftar peringatan).
        peringatan = ([{"level": "info", "jenis": "durasi_sumber", "teks": "; ".join(catatan_durasi), "jumlah": len(catatan_durasi),
                        "pesan": f"{len(catatan_durasi)} bagian dirapikan otomatis (beberapa potongan dipendekkan supaya tidak "
                                 "melewati panjang video bahan, atau teks kosong dibuang) supaya video bisa dibuat."}]
                      if catatan_durasi else [])
        if masih_lebih:
            peringatan.append({"level": "block", "jenis": "rusak", "teks": "klip melebihi sumber: " + "; ".join(masih_lebih)})
        ada_wm = any(p["blur"] for p in sus["potongan"])
        if ada_wm and not hak_jelas:
            peringatan.append({"level": "warn", "jenis": "watermark", "teks":
                               "watermark/footer sumber belum ditutup: " + ("hak pakai footage belum jelas"
                                                                           if not hak_jelas else "Clip.blur menunggu U3")})
        teks_sinkron = [p for p in sus["potongan"] if p["jenis"] == "sinkron" and p["shot"]
                        and next(s for s in lib["shots"] if s["id"] == p["shot"])["teks_bawaan"]]
        for p in ([] if hak_jelas else teks_sinkron):  # kalau hak pakai jelas, teks bawaan sudah ikut di-blur
            peringatan.append({"level": "warn", "jenis": "teks_bawaan", "detik": p["start"],
                               "teks": f"shot sinkron {p['shot']} berisi teks bawaan"})
        # A5: peringatan logo akun lain SELALU ada (juga saat "Akun sendiri" kosong), plus logo yang namanya tak terbaca.
        peringatan += peringatan_logo(sus["potongan"], lib["footage"], akun_sendiri, akun_brand, hak_jelas, deteksi)
        peringatan += peringatan_blur(v.get("_blur_terpotong", []))
        # Kalimat yang kena aturan tapi TIDAK dibuang (default): dilaporkan supaya tim yang memutuskan. Diambil dari
        # kalimat yang BENAR-BENAR ada di varian ini, dengan detik timeline varian (dulu bisa basi/detik salah, A1).
        for k, vk in zip(rv["kalimat"], sus["vo_klip"]):
            if k.get("saran_buang"):
                sb = {"jenis": k["saran_buang"], "teks": k["teks"]}
                peringatan.append({"level": "block" if k["saran_buang"].startswith("kata terlarang") else "warn",
                                   "jenis": "saran_buang", "detik": round(vk["start"], 2), "kalimat": k["id"],
                                   "teks": k["teks"], "alasan": k["saran_buang"], "pesan": vo_mod.pesan_saran(sb)})
        # Potongan sinkron tanpa shot (cadangan) bisa jatuh di rentang shot yang dikecualikan: laporkan.
        rentang_x = [s for s in lib["shots"] if s["id"] in kecuali]
        for p in sus["potongan"]:
            kena = [s["id"] for s in rentang_x if s["footage"] == p["footage"]
                    and p["in"] < s["sampai"] and p["in"] + p["dur"] > s["dari"]]
            if kena:
                peringatan.append({"level": "block", "jenis": "shot_dikecualikan", "detik": p["start"],
                                   "teks": "memakai bagian shot yang dikecualikan: " + ", ".join(kena)})
        peringatan += gaya_mod.peringatan(v, gaya)
        peringatan += peringatan_matcher(sus)  # klaim_tanpa_shot, bibir_dipendekkan, bibir_geser
        peringatan += peringatan_berulang(sus)  # C1
        if bukan_iklan:
            peringatan.append({"level": "block", "jenis": "musik_tanpa_lisensi",
                               "teks": "musik dari stem video lain (uji saja), bukan untuk iklan"})
        if not m:
            alasan_m = ("narasi saja, tanpa musik" if not pakai_musik
                        else "tidak ada musik berlisensi di Brand Kit")
        else:
            alasan_m = None
        ragu = [{"detik": 0, "teks": v["hook"]["teks"], "alasan": "Judul pembuka dipotong di kata ke-6 supaya muat"}] if rv["judul_dipotong"] else []
        for k, vk in zip(rv["kalimat"], sus["vo_klip"]):
            for w in k["kata"]:
                if w.get("prob", 1) < 0.4:
                    ragu.append({"detik": round(vk["start"] + w["startMs"] / 1000 - k["dari"], 2), "teks": w["text"],
                                 "alasan": "Suara kata ini kurang jelas terbaca"})
        kk = [{"teks": " ".join(c_hl), "detik": round(c["dari"], 2)} for c in v["caption"]
              if (c_hl := sorot(c["teks"], brand.get("kata_kunci", [])))]
        rencana = {
            "schema": "engine-rencana/1",
            "status": "siap" if not target or v["durasi"] <= target[1] + 0.5 else "perlu_keputusan",
            "durasi": {"mentah": rv["durasi_mentah"], "akhir": v["durasi"], "target": list(target) if target else None,
                       "saran": list(saran_durasi)},
            "dibuang": dibuang_pesan,
            "hook": {**v["hook"], "sumber": "aturan"},
            "kata_kunci": kk,
            "efek": sorted([{"jenis": o["effect"]["type"], "dari": o["start_ms"] / 1000,
                             "sampai": (o["start_ms"] + o["duration_ms"]) / 1000}
                            for o in ops if o.get("track_kind") == "effects"] + v.get("efek_keyframe", []),
                           key=lambda e: e["dari"]),
            "audio": {"sfx": sum(1 for o in ops if o.get("track_kind") == "sfx"), "musik": m["kunci"] if m else None, "alasan_tanpa_musik": alasan_m,
                      "musik_bpm": m["bpm"] if m else None, "musik_volume": m["volume"] if m else None,
                      "musik_path": m["path"] if m else None},
            "cta": v["cta"],
            "peringatan": peringatan,
            "ragu": ragu,
            "menunggu_u3": menunggu,
            "batch": {
                "vo": v["vo"],
                # Field tambahan dari matcher (mis. klaim/cocok, E2) diteruskan apa adanya; blur ada di blur_usulan.
                "shot": [{**{k2: p[k2] for k2 in SHOT_RENCANA},
                          **{k2: x for k2, x in p.items() if k2 not in SHOT_RENCANA and k2 not in ("blur", "pecahan")}}
                         for p in sus["potongan"]],
                "rasio_sinkron": sus["rasio_sinkron"],
                "blur_usulan": [{"start": p["start"], "footage": p["footage"], "blur": p["blur"]} for p in sus["potongan"] if p["blur"]],
                "bukan_iklan": bukan_iklan,
            },
        }
        tambah_klaim_salah(rencana, lib)
        vdir = out_dir / v["id"]
        vdir.mkdir(exist_ok=True)
        ops_doc = {"schema": "ms-ops/1", "mode": mode_ops,
                   # v0.3.1 §8: aset milik mesin (stem vokal, musik) diimpor runner seperti placeholder lain.
                   "aset_lokal": [{"kunci": k, "path": media[k]} for k in sorted(aset_lokal)], "ops": ops}
        (vdir / "ops.json").write_text(json.dumps(ops_doc, ensure_ascii=False, indent=1), encoding="utf-8")
        # Gerbang akhir (venus, 14 Nov): validator ASLI Motion Studio. Varian yang ditolak ditandai rusak,
        # supaya satu varian tidak pernah menggagalkan Simpan keputusan untuk yang lain.
        tolak_ms = validasi_motion_studio(vdir / "ops.json", bk_path)
        if tolak_ms:
            masih_lebih = masih_lebih + [tolak_ms]
            peringatan.append({"level": "block", "jenis": "rusak", "teks": "ditolak validator Motion Studio: " + tolak_ms})
        q = qc(v, ops, target, {**media, **{a["kunci"]: "" for a in brand_raw.get("aset", [])}}, terlarang, {f: m["durasi"] for f, m in lib["footage"].items()}, deteksi)
        (vdir / "qc_rencana.json").write_text(json.dumps(q, ensure_ascii=False, indent=1), encoding="utf-8")
        # A1: pemeriksaan yang gagal ikut jadi peringatan berkalimat biasa; varian level "block" tampil sebagai peringatan.
        peringatan += peringatan_qc(q)
        lengkapi_peringatan(peringatan)
        qc_lulus = q["lulus"] and not masih_lebih and not any(w["level"] == "block" for w in peringatan)
        (vdir / "rencana.json").write_text(json.dumps(rencana, ensure_ascii=False, indent=1), encoding="utf-8")
        tabel.append({
            "id": v["id"], "vo": v["vo"], "hook": v["hook"]["teks"],
            "shot": [p["shot"] or f"{p['footage']}@{p['in']:.1f}" for p in sus["potongan"]],
            "footage": sorted({p["footage"] for p in sus["potongan"]}),
            "musik": m["kunci"] if m else None, "durasi": v["durasi"], "cta": v["cta"],
            "status": "usul", "bukan_iklan": bukan_iklan, "qc_lulus": qc_lulus,
            "status_cek": status_cek(peringatan, qc_lulus),
            "peringatan": peringatan, "kalimat_dibuang": dibuang_pesan,
            # Gerbang akhir: varian yang tetap tidak valid ditandai, supaya tidak bisa menggagalkan varian lain.
            **({"rusak": "; ".join(masih_lebih)[:300]} if masih_lebih else {}),
            # Untuk pratinjau di app: kalimat VO di timeline varian + shot yang tampil selama kalimat itu.
            "kalimat": kalimat_varian(rv["kalimat"], sus),
            "folder": f"out/{v['id']}",
        })
    batch_json = {
        "schema": "batch-remix/1", "job_id": job.get("job_id"), "batch": batch, "tujuan": tujuan,
        "jumlah_diminta": n, "jumlah_jadi": len(tabel), "alasan_kurang": alasan_kurang or None,
        "vo_ditolak": vo_tolak, "musik_tersedia": len(mlib), "musik_dilewati": musik_dilewati, "media": media,
        "calon_ditolak": dict(gagal_alasan), "calon_ditolak_pesan": calon_pesan, "saran_tindakan": tindakan,
        "akun_watermark": akun_footage, "footage_milik_lain": sorted(milik_lain), "varian": tabel,
    }
    if cfg_vo:
        batch_json["sumber_suara"] = "vo_library"
        batch_json["vo_library"] = vo_library.laporan(cfg_vo, idx_vo)
    # R6: catat varian batch ini ke riwayat brand (status "direncanakan"; mesin belum tahu keputusan tim).
    # Varian "rusak" tidak dicatat (tidak bisa dirender). Jalan ulang job yang sama mengganti entrinya sendiri.
    if abaikan_riwayat:
        batch_json["riwayat"] = {"aktif": False, "brand": brand_key, "alasan": "riwayat bahan dimatikan oleh pengirim"}
    else:
        rusak = {t["id"] for t in tabel if t.get("rusak")}
        entri = [riwayat_mod.entri_varian(riw_job_id, batch, vo_batch, v, v["susunan"], v["rv"], v["_per_kalimat"])
                 for v in varian if v["id"] not in rusak]
        riwayat_mod.catat(brand_key, riw_job_id, entri)
        batch_json["riwayat"] = {**riw.ringkas(), "brand": brand_key, "dicatat": len(entri),
                                 "ditolak_karena_riwayat": dict(ditolak_riwayat)}
    from beku import peringatan_pustaka  # pustaka lama / sebagian belum dicek gambar diam
    w_pustaka = peringatan_pustaka(lib, batch)
    if w_pustaka:
        batch_json["peringatan"] = [w_pustaka]
    (out_dir / "batch.json").write_text(json.dumps(batch_json, ensure_ascii=False, indent=1), encoding="utf-8")
    if not tabel:
        saran_gagal = list(dict.fromkeys([t["tindakan"] for t in penting_vo_tolak(vo_tolak)[:2]] + tindakan))
        if not saran_gagal:
            saran_gagal = ["Tambah video bahan atau video narasi baru, lalu susun lagi."]
        return tolak(out_dir, "Tidak ada varian yang bisa dibuat. " + ringkasan_gagal(vo_tolak, calon_pesan, saran_gagal),
                     {"narasi_tidak_dipakai": vo_tolak, "calon_ditolak": calon_pesan, "saran": saran_gagal})
    progres("selesai", 100, f"{len(tabel)} varian" + (f". {alasan_kurang}" if alasan_kurang else ""))
    return 0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")  # progres JSON-lines dibaca app sebagai UTF-8 (Windows: cp1252)
    sys.stderr.reconfigure(encoding="utf-8")
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    try:
        sys.exit(jalankan(Path(sys.argv[1])))
    except Ditolak as e:
        sys.exit(tolak(Path(sys.argv[1]) / "out", str(e)))
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        sys.exit(1)


if __name__ == "__main__":
    main()
