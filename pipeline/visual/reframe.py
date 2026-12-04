"""R24b Auto reframe / Smart crop (pola AutoFlip Google), tanpa dependensi.

Masukan: jalur-posisi/1 (R24a/R24c). Keluaran: reframe/1 = KEYFRAME crop yang bisa diedit manual (hybrid),
BUKAN video jadi. Koordinat = pecahan frame sumber; x, y = kiri-atas jendela crop.

{
  "schema": "reframe/1", "rasio": "9:16", "lebar_crop": 0.3164, "tinggi_crop": 1.0,
  "mode": "diam" | "ikut" | "tengah",   # diam = satu posisi cukup; ikut = kamera mengikuti; tengah = tanpa subjek
  "subjek": "wajah-1" | null, "usulan": true,
  "keyframe": [{"t": 0.0, "x": 0.41, "y": 0.0}, {"t": 2.1, "x": 0.5, "y": 0.0, "ease": "ease"}, ...]
}
Interpolasi linear di antara keyframe, kecuali keyframe yang membawa "ease" (kurva DARI keyframe sebelumnya,
nama sama dengan app keyframes.ts KF_EASES). Des 2026: pan dari diam ke diam ditandai "ease" (mulai & berhenti
pelan), kamera = pegas teredam kritis (bukan zona mati + batas kecepatan yang membuat gerak patah).

Langkah (seperti AutoFlip): pilih subjek dominan -> posisi ideal per sampel -> bila semua muat di satu
jendela = diam; bila tidak: zona mati (kamera tidak goyang untuk gerak kecil) + batas kecepatan pan +
penghalusan -> disederhanakan (Ramer-Douglas-Peucker) jadi sedikit keyframe yang enak diedit.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from jalur_posisi import kotak_di, subjek_utama  # noqa: E402

SCHEMA = "reframe/1"
HZ = 10.0            # sampel per detik
RUANG_KEPALA = 0.38  # pusat wajah di 38% tinggi jendela (sedikit ruang di atas kepala)
ZONA_MATI = 0.06     # pecahan frame: gerak subjek lebih kecil dari ini tidak menggerakkan kamera
MAKS_PAN = 0.30      # pecahan frame per detik
HALUS_DTK = 0.6      # jendela rata-rata bergerak
TOLERANSI = 0.004    # RDP: simpangan maks keyframe terhadap kurva halus
MAKS_KEYFRAME = 20   # batas app (keyframes.ts MAX_KEYFRAMES)
RESPONS_DTK = 0.35   # Des 2026: waktu respons kamera (pegas teredam kritis)
MAKS_PERCEPATAN = 0.6  # pecahan frame per detik^2: pan mulai & berhenti pelan, tidak patah
LAJU_DIAM = 0.02     # pecahan frame per detik: kamera dianggap diam
TOLERANSI_EASE = 0.025  # simpangan maks segmen "ease" thd jalur kamera (< setengah ZONA_MATI: subjek tetap di jendela)


def ukuran_crop(lebar: int, tinggi: int, rasio: tuple[int, int]) -> tuple[float, float]:
    a = rasio[0] / rasio[1]
    if lebar / tinggi > a:          # sumber lebih lebar: potong kiri-kanan
        return tinggi * a / lebar, 1.0
    return 1.0, lebar / a / tinggi  # sumber lebih tinggi: potong atas-bawah


def _jepit(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _ikuti(ideal: list[float], dt: float, zona: float, maks_pan: float,
           respons: float = RESPONS_DTK, maks_acc: float = MAKS_PERCEPATAN) -> list[float]:
    """Kamera = pegas teredam kritis menuju target. Zona mati sebagai histeresis (target baru pindah kalau subjek
    keluar zona, lalu ke tepi zona), kecepatan <= maks_pan dan percepatan <= maks_acc: pan mulai dan berhenti
    pelan (dulu kecepatan lompat dari 0 ke maks dalam satu sampel = gerak patah)."""
    w = 2.0 / max(respons, 1e-3)
    c, v, target = ideal[0], 0.0, ideal[0]
    cam = [c]
    for x in ideal[1:]:
        if abs(x - target) > zona:
            target = x - zona if x > target else x + zona
        a = _jepit(w * w * (target - c) - 2 * w * v, -maks_acc, maks_acc)
        v = _jepit(v + a * dt, -maks_pan, maks_pan)
        c += v * dt
        cam.append(c)
    return cam


def _ease(nama: str | None, p: float) -> float:
    """Sama dengan app keyframes.ts easeOf (preview = render = mesin)."""
    if nama == "ease":
        return 0.5 - 0.5 * math.cos(math.pi * p)
    if nama == "in":
        return p ** 3
    if nama == "out":
        return 1 - (1 - p) ** 3
    if nama == "lembut":
        return 1 - (1 - p) ** 5
    return p


def _gabung_ease(ts: list[float], xs: list[float], ys: list[float], idx: list[int],
                 tol: float = TOLERANSI_EASE) -> tuple[list[int], dict[int, str]]:
    """Pan dari diam ke diam (beberapa keyframe RDP) diganti SATU segmen "ease" (cosinus: mulai & berhenti pelan)
    bila kurva itu menempel jalur kamera (simpangan <= tol). Kembali (indeks baru, {posisi keyframe: "ease"})."""
    def laju(i):
        a, b = max(0, i - 1), min(len(ts) - 1, i + 1)
        return max(abs(xs[b] - xs[a]), abs(ys[b] - ys[a])) / (ts[b] - ts[a]) if ts[b] > ts[a] else 0.0

    def pas(i, j):
        if ts[j] <= ts[i] or max(abs(xs[j] - xs[i]), abs(ys[j] - ys[i])) < 1e-3:
            return False
        for m in range(i, j + 1):
            p = _ease("ease", (ts[m] - ts[i]) / (ts[j] - ts[i]))
            if max(abs(xs[i] + (xs[j] - xs[i]) * p - xs[m]), abs(ys[i] + (ys[j] - ys[i]) * p - ys[m])) > tol:
                return False
        return True

    diam = {k for k, i in enumerate(idx) if laju(i) < LAJU_DIAM}
    out, eases, k = [idx[0]], {}, 0
    while k < len(idx) - 1:
        j = next((j for j in range(len(idx) - 1, k, -1) if k in diam and j in diam and pas(idx[k], idx[j])), None)
        if j is None:
            k += 1
            out.append(idx[k])
            continue
        out.append(idx[j])
        eases[len(out) - 1] = "ease"
        k = j
    return out, eases


def _rata(v: list[float], n: int) -> list[float]:
    if n <= 1:
        return list(v)
    h = n // 2
    return [sum(v[max(0, i - h): i + h + 1]) / len(v[max(0, i - h): i + h + 1]) for i in range(len(v))]


def _rdp(t: list[float], xs: list[float], ys: list[float], tol: float) -> list[int]:
    """Indeks titik yang dipertahankan (simpangan maks x/y terhadap garis lurus <= tol)."""
    simpan = {0, len(t) - 1}
    tumpuk = [(0, len(t) - 1)]
    while tumpuk:
        a, b = tumpuk.pop()
        maks, im = 0.0, -1
        for i in range(a + 1, b):
            r = (t[i] - t[a]) / (t[b] - t[a]) if t[b] > t[a] else 0.0
            s = max(abs(xs[i] - (xs[a] + (xs[b] - xs[a]) * r)), abs(ys[i] - (ys[a] + (ys[b] - ys[a]) * r)))
            if s > maks:
                maks, im = s, i
        if maks > tol:
            simpan.add(im)
            tumpuk += [(a, im), (im, b)]
    return sorted(simpan)


def reframe(doc: dict, rasio: tuple[int, int] = (9, 16), hz: float = HZ, zona: float = ZONA_MATI,
            maks_pan: float = MAKS_PAN, halus: float = HALUS_DTK, toleransi: float = TOLERANSI,
            subjek: str | None = None) -> dict:
    cw, ch = ukuran_crop(doc["lebar"], doc["tinggi"], rasio)
    durasi = float(doc.get("durasi") or max((p["t"] for j in doc["jalur"] for p in j["titik"]), default=0.0))
    j = next((x for x in doc["jalur"] if x["id"] == subjek), None) if subjek else subjek_utama(doc)
    dasar = {"schema": SCHEMA, "rasio": f"{rasio[0]}:{rasio[1]}", "lebar_crop": round(cw, 4),
             "tinggi_crop": round(ch, 4), "subjek": j["id"] if j else None, "usulan": True,
             "sumber_jalur": doc.get("sumber"), "video": doc.get("video")}
    tengah = {"t": 0.0, "x": round((1 - cw) / 2, 4), "y": round((1 - ch) / 2, 4)}
    if j is None or cw >= 0.9999 and ch >= 0.9999:
        return {**dasar, "mode": "tengah", "keyframe": [tengah]}

    n = max(2, int(durasi * hz) + 1)
    dt = durasi / (n - 1) if durasi > 0 else 1 / hz
    ts = [i * dt for i in range(n)]
    ix, iy, ada = [], [], 0
    lalu = None
    for t in ts:
        k = kotak_di(j, t)
        if k is not None:
            ada += 1
            cx, cy = k[0] + k[2] / 2, k[1] + k[3] / 2
            fy = RUANG_KEPALA if j["jenis"] == "wajah" else 0.5
            lalu = (_jepit(cx - cw / 2, 0, 1 - cw), _jepit(cy - fy * ch, 0, 1 - ch))
        ix.append(lalu[0] if lalu else None)
        iy.append(lalu[1] if lalu else None)
    if not ada:
        return {**dasar, "mode": "tengah", "keyframe": [tengah]}
    pertama = next(i for i, v in enumerate(ix) if v is not None)  # sebelum subjek muncul: pakai posisi pertamanya
    ix = [ix[pertama]] * pertama + ix[pertama:]
    iy = [iy[pertama]] * pertama + iy[pertama:]

    # Semua posisi ideal muat dalam zona mati -> satu crop diam (median), paling enak ditonton.
    if max(ix) - min(ix) <= 2 * zona and max(iy) - min(iy) <= 2 * zona:
        med = lambda v: sorted(v)[len(v) // 2]  # noqa: E731
        return {**dasar, "mode": "diam", "keyframe": [{"t": 0.0, "x": round(med(ix), 4), "y": round(med(iy), 4)}]}

    w = max(1, int(round(halus / dt)))
    xs = [_jepit(v, 0, 1 - cw) for v in _rata(_ikuti(ix, dt, zona, maks_pan), w)]
    ys = [_jepit(v, 0, 1 - ch) for v in _rata(_ikuti(iy, dt, zona, maks_pan), w)]
    idx = _rdp(ts, xs, ys, toleransi)
    while len(idx) > MAKS_KEYFRAME:  # app maks 20 keyframe per klip: longgarkan toleransi sedikit demi sedikit
        toleransi *= 1.25
        idx = _rdp(ts, xs, ys, toleransi)
    idx, eases = _gabung_ease(ts, xs, ys, idx)
    kf = [{"t": round(ts[i], 3), "x": round(xs[i], 4), "y": round(ys[i], 4), **({"ease": eases[k]} if k in eases else {})}
          for k, i in enumerate(idx)]
    return {**dasar, "mode": "ikut", "keyframe": kf}


def posisi_di(rf: dict, t: float) -> tuple[float, float]:
    """Kiri-atas jendela crop pada waktu t (interpolasi linear atau `ease` keyframe; sebelum/sesudah = ujung)."""
    kf = rf["keyframe"]
    if t <= kf[0]["t"] or len(kf) == 1:
        return kf[0]["x"], kf[0]["y"]
    for a, b in zip(kf, kf[1:]):
        if t <= b["t"]:
            r = _ease(b.get("ease"), (t - a["t"]) / (b["t"] - a["t"])) if b["t"] > a["t"] else 1.0
            return a["x"] + (b["x"] - a["x"]) * r, a["y"] + (b["y"] - a["y"]) * r
    return kf[-1]["x"], kf[-1]["y"]


def ke_keyframe_app(rf: dict, sumber: tuple[int, int], kanvas: tuple[int, int], fit: str = "pas",
                    awal_ms: int = 0, ease: str = "linear") -> list[dict]:
    """reframe/1 -> keyframe klip video Motion Studio (keyframes.ts: x, y = geser dari tengah, pecahan kanvas
    -1..1; scale 0.1..4 di sekitar tengah; at_ms = waktu di dalam klip).

    Render app: gambar sumber di-fit ke kanvas dulu (fit "pas" = contain/warna/blur, "isi" = cover), lalu
    discale `scale` di sekitar tengah kanvas dan digeser x*W, y*H. Supaya jendela crop (x0, y0, cw, ch)
    memenuhi kanvas:
        f      = min(W/sw, H/sh) (pas)  atau  max(W/sw, H/sh) (isi)
        scale  = W / (sw * f * cw)
        x_app  = (0.5 - (x0 + cw/2)) / cw
        y_app  = (0.5 - (y0 + ch/2)) / ch
    x_app tidak bergantung fit. |x_app| dipotong ke 1: jendela bergeser ke arah tengah, gambar tetap penuh.
    `awal_ms` = titik masuk klip di video sumber (keyframe reframe memakai waktu sumber)."""
    sw, sh = sumber
    W, H = kanvas
    cw, ch = rf["lebar_crop"], rf["tinggi_crop"]
    f = (max if fit == "isi" else min)(W / sw, H / sh)
    skala = _jepit(W / (sw * f * cw), 0.1, 4.0)
    out, lalu = [], None
    for k in rf["keyframe"]:
        at = int(round(k["t"] * 1000)) - awal_ms
        if lalu is not None and at <= lalu:
            continue
        lalu = at
        out.append({"at_ms": at, "x": round(_jepit((0.5 - (k["x"] + cw / 2)) / cw, -1, 1), 3),
                    "y": round(_jepit((0.5 - (k["y"] + ch / 2)) / ch, -1, 1), 3),
                    "scale": round(skala, 3), "opacity": 1, "ease": k.get("ease") or ease})
    return out


def main() -> int:
    import argparse
    ap = argparse.ArgumentParser(description="jalur-posisi/1 -> reframe/1 (keyframe crop, usulan)")
    ap.add_argument("jalur")
    ap.add_argument("keluar")
    ap.add_argument("--rasio", default="9:16")
    ap.add_argument("--subjek")
    a = ap.parse_args()
    r = tuple(int(x) for x in a.rasio.split(":"))
    doc = json.loads(Path(a.jalur).read_text(encoding="utf-8"))
    out = reframe(doc, rasio=r, subjek=a.subjek)
    Path(a.keluar).write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"mode": out["mode"], "keyframe": len(out["keyframe"])}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
