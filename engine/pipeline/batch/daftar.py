"""Daftar batch Batch Remix (read-only) untuk dropdown di Motion Studio (`engine daftar_batch`).

Pakai (dari D:\\VIBECODING\\remotion):
  .venv\\Scripts\\python pipeline\\batch\\daftar.py
Stdout: satu JSON {"schema": "daftar-batch/1", "batch": [...]}, diurutkan yang terakhir diubah dulu (video unggahan
baru ikut dihitung, jadi batch yang baru diunggah tidak tenggelam di bawah). Tidak menulis apa pun.

Per batch:
  batch          nama folder (sama untuk konten/1-upload, 2-dipisah)
  upload         jumlah video di konten/1-upload/<batch>
  footage        jumlah video bisu hasil pisah
  vo             jumlah stem vokal (calon voice over)
  musik          jumlah stem musik
  dipisah        true kalau sudah ada hasil pisah; false = baru diunggah
  dipisah_pada   waktu file hasil pisah terbaru (epoch ms) atau null
  shot_library   true kalau shots.json ada; jumlah_shot, thumb (shot yang punya thumbnail)
  diubah_pada    waktu terakhir folder/berkas batch ini berubah, termasuk unggahan (epoch ms); dasar urutan daftar
  pustaka_rusak  true kalau shots.json ada tapi tidak bisa dibaca (rusak/terpotong): siap_batch jadi false
  beku_dicek     jumlah potongan yang sudah dicek gambar diam; null kalau belum ada Shot Library
  peringatan     kalimat biasa untuk pemakai: pustaka rusak, pustaka lama (belum dicek gambar diam), video belum dianalisa
  siap_batch     true kalau bisa dipakai sebagai batch gambar (ada video bisu + Shot Library yang terbaca)
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from jalur import KONTEN  # noqa: E402  (R20: folder data MOTION_ENGINE_DATA, bawaan = repo)
EXT_VIDEO = {".mp4", ".mov"}


def _hitung(d: Path, ext: set[str]) -> int:
    return sum(1 for p in d.iterdir() if p.is_file() and p.suffix.lower() in ext) if d.is_dir() else 0


def _waktu_terbaru(*folder: Path) -> float:
    """mtime terbaru dari folder-folder itu dan berkas langsung di dalamnya (tanpa menelusuri anak folder)."""
    t = 0.0
    for d in folder:
        if d.is_dir():
            t = max(t, d.stat().st_mtime, *(p.stat().st_mtime for p in d.iterdir() if p.is_file()), 0.0)
    return t


def info(nama: str) -> dict:
    up = KONTEN / "1-upload" / nama
    dp = KONTEN / "2-dipisah" / nama
    footage = _hitung(dp / "video-bisu", {".mp4"})
    mt = [p.stat().st_mtime for sub in ("video-bisu", "vokal", "musik") if (dp / sub).is_dir()
          for p in (dp / sub).iterdir() if p.is_file()]
    lib_path = dp / "shots.json"
    shots, rusak, footage_lib = [], False, set()
    if lib_path.exists():
        try:
            lib = json.loads(lib_path.read_text(encoding="utf-8"))
            shots = lib["shots"]
            footage_lib = set(lib["footage"])
            if not isinstance(shots, list) or not all(isinstance(s, dict) for s in shots):
                raise ValueError("shots bukan daftar")
        except (ValueError, OSError, KeyError, TypeError):  # JSONDecodeError turunan ValueError
            shots, rusak, footage_lib = [], True, set()
    peringatan = []
    if rusak:
        peringatan.append("Daftar potongan gambar batch ini rusak (kemungkinan proses terputus). Unggah ulang videonya.")
    else:
        from beku import peringatan_pustaka  # satu sumber kalimat dengan perencana
        w = peringatan_pustaka({"shots": shots}, nama)
        if w:
            peringatan.append(w["teks"])
    belum = sorted(p.stem for p in (dp / "video-bisu").glob("*.mp4") if p.stem not in footage_lib) if (dp / "video-bisu").is_dir() and lib_path.exists() and not rusak else []
    if belum:
        peringatan.append(f"{len(belum)} video belum dianalisa potongannya (unggah ulang videonya untuk melanjutkan).")
    diubah = max([_waktu_terbaru(up, dp), *mt, 0.0])
    return {
        "batch": nama,
        "upload": _hitung(up, EXT_VIDEO),
        "footage": footage,
        "vo": _hitung(dp / "vokal", {".wav"}),
        "musik": _hitung(dp / "musik", {".wav"}),
        "dipisah": footage > 0,
        "dipisah_pada": int(max(mt) * 1000) if mt else None,
        "diubah_pada": int(diubah * 1000) if diubah else None,
        "shot_library": lib_path.exists(),
        "pustaka_rusak": rusak,
        "jumlah_shot": len(shots),
        "thumb": sum(1 for s in shots if s.get("thumb")),
        "beku_dicek": sum(1 for s in shots if "beku" in s) if lib_path.exists() and not rusak else None,
        "peringatan": peringatan,
        "siap_batch": footage > 0 and lib_path.exists() and not rusak,
    }


def daftar() -> list[dict]:
    nama = set()
    for sub in ("1-upload", "2-dipisah"):
        d = KONTEN / sub
        if d.is_dir():
            nama |= {p.name for p in d.iterdir() if p.is_dir() and not p.name.startswith((".", "_"))}
    res = [info(n) for n in nama]
    return sorted(res, key=lambda r: (r["diubah_pada"] or 0, r["batch"]), reverse=True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    print(json.dumps({"schema": "daftar-batch/1", "batch": daftar()}, ensure_ascii=False))
