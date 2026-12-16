"""Tandai shot yang gambarnya DIAM/BEKU (venus, 14 Nov 2026).

Pemicu: KORSET varian-001 terlihat "nge-freeze" 2x — footage A_18 sendiri diam ±1,9 dtk (2,3–4,2 dtk) dan
Batch Remix memakai potongan itu. Shot Library sudah menandai `buram`, tapi belum `beku`.

- `rentang_beku(video)`: rentang diam (detik) dengan ffmpeg freezedetect (perubahan < 0,3% selama >= 0,4 dtk).
- shot ditandai `"beku": true` kalau >= 30% durasinya (atau >= 0,6 dtk) jatuh di rentang diam.
  Matcher tidak memakai shot beku (sama seperti buram).

Batch lama: .venv\\Scripts\\python pipeline\\batch\\beku.py <batch> [--semua]   (menambah field `beku`, tanpa analisis ulang)
  Tanpa --semua hanya footage yang shot-nya belum punya field `beku` (video baru) yang dicek; --semua mengulang semuanya.
  Beban (PC server): gambar diperkecil, maks 2 thread, prioritas Idle. Pemutar video gagal = footage itu TIDAK ditandai
  (tetap "belum dicek", dilaporkan di lib["beku_gagal"]), bukan dianggap aman.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from jalur import batasi_beban, ffmpeg_hemat, kw_proses_ringan, tulis_atomik  # noqa: E402

AMBANG_NOISE = 0.003
MIN_DIAM_DTK = 0.4
LEBAR_CEK = 360  # gambar diperkecil sebelum dicek: hemat CPU di PC server (4K tidak perlu dibaca penuh)


class BekuGagal(Exception):
    """Pemutar video gagal membaca video: hasil cek beku tidak boleh dianggap 'aman'."""


def rentang_beku(video: Path, ketat: bool = False) -> list[tuple[float, float]]:
    """Rentang diam (detik). ketat=True: pemutar video gagal / tidak ada keterangan durasi -> BekuGagal
    (bukan daftar kosong yang berarti 'tidak ada yang diam'). ketat=False = perilaku lama (Beat Spot), tanpa pengecilan gambar."""
    r = subprocess.run(ffmpeg_hemat(["-v", "info", "-i", str(video), "-an", "-vf",
                                     (f"scale={LEBAR_CEK}:-2," if ketat else "") + f"freezedetect=n={AMBANG_NOISE}:d={MIN_DIAM_DTK}", "-f", "null", "-"]),
                       capture_output=True, text=True, encoding="utf-8", errors="replace", **kw_proses_ringan())
    dur = re.search(r"Duration: (\d+):(\d+):([0-9.]+)", r.stderr)
    if ketat and (r.returncode != 0 or not dur):
        raise BekuGagal(f"ffmpeg gagal membaca {Path(video).name} (kode {r.returncode})")
    mulai = [float(x) for x in re.findall(r"freeze_start: ([0-9.]+)", r.stderr)]
    akhir = [float(x) for x in re.findall(r"freeze_end: ([0-9.]+)", r.stderr)]
    if len(akhir) < len(mulai):  # diam sampai akhir video
        total = int(dur[1]) * 3600 + int(dur[2]) * 60 + float(dur[3]) if dur else mulai[-1] + MIN_DIAM_DTK
        akhir.append(total)
    return list(zip(mulai, akhir))


def shot_beku(dari: float, sampai: float, rentang: list[tuple[float, float]]) -> bool:
    kena = sum(max(0.0, min(sampai, b) - max(dari, a)) for a, b in rentang)
    return kena >= 0.6 or kena >= 0.3 * max(sampai - dari, 1e-6)


def perlu_dicek(lib: dict) -> set[str]:
    """Footage yang punya shot tanpa field `beku` (video baru / pustaka lama)."""
    return {s["footage"] for s in lib.get("shots", []) if "beku" not in s}


def tandai(lib: dict, video_per_footage: dict[str, Path], hanya: set[str] | None = None) -> int:
    """Isi field `beku` di shot. `hanya` = footage yang dicek (None = semua); footage lain tidak disentuh.
    Footage yang gagal dibaca TIDAK diberi field `beku` (tetap belum dicek) dan dicatat di lib["beku_gagal"].
    Kembalikan jumlah shot beku (di footage yang dicek)."""
    cache: dict[str, list | None] = {}
    gagal = []
    n = 0
    for s in lib.get("shots", []):
        fid = s["footage"]
        if hanya is not None and fid not in hanya:
            continue
        if fid not in cache:
            v = video_per_footage.get(fid)
            try:
                cache[fid] = rentang_beku(v, ketat=True) if v and Path(v).is_file() else None
                if cache[fid] is None:
                    raise BekuGagal("file video tidak ada")
            except BekuGagal as e:
                cache[fid] = None
                gagal.append(fid)
                print(f"  ! cek beku {fid} gagal: {e}", file=sys.stderr, flush=True)
        if "beku" in (s.get("koreksi") or {}):  # koreksi tim menang
            s["beku"] = bool(s["koreksi"]["beku"])
        elif cache[fid] is not None:
            s["beku"] = shot_beku(s["dari"], s["sampai"], cache[fid])
        else:
            continue  # tidak terbaca: jangan dianggap aman
        n += s["beku"]
    dicek = set(hanya) if hanya is not None else {s["footage"] for s in lib.get("shots", [])} | set(lib.get("beku_gagal", []))
    sisa = (set(lib.get("beku_gagal", [])) - dicek) | set(gagal)
    if sisa or "beku_gagal" in lib:
        lib["beku_gagal"] = sorted(sisa)
    return n


def pustaka_lama(lib: dict) -> bool:
    """Pustaka yang belum pernah dicek gambar diam: ada shot tapi tidak satu pun punya field `beku`."""
    shots = lib.get("shots", [])
    return bool(shots) and not any("beku" in s for s in shots)


def peringatan_pustaka(lib: dict, batch: str = "") -> dict | None:
    """Peringatan untuk batch.json bila pustaka lama (belum ada tanda beku) atau sebagian shot belum dicek.
    Bentuk sama dengan peringatan perencana: {"level","jenis","pesan"} (+ "teks" sama isinya); None = beres.
    Dipakai perencana (batch.json "peringatan") dan daftar.py (dropdown batch): satu sumber kalimat."""
    shots = lib.get("shots", [])
    belum = sum(1 for s in shots if "beku" not in s)
    if not shots or not belum:
        return None
    nama = f" {batch}" if batch else ""
    if belum == len(shots):
        teks = (f"Bahan{nama} masih versi lama: belum dicek gambar diam, jadi potongan yang diam bisa ikut terpilih. "
                "Gambar diamnya akan diperiksa begitu ada video baru diunggah ke bahan ini.")
    else:
        teks = f"{belum} dari {len(shots)} potongan bahan{nama} belum dicek gambar diam, jadi bisa saja ada yang diam ikut terpilih."
    return {"level": "warn", "jenis": "pustaka_lama", "teks": teks, "pesan": teks}


def main() -> None:
    batasi_beban()
    sys.stdout.reconfigure(encoding="utf-8")
    args = [x for x in sys.argv[1:] if x != "--semua"]
    batch = args[0]
    from jalur import DATA, KONTEN  # R20: folder data MOTION_ENGINE_DATA, bawaan = repo
    batch_dir = KONTEN / "2-dipisah" / batch
    lib_path = batch_dir / "shots.json"
    lib = json.loads(lib_path.read_text(encoding="utf-8"))
    video = {fid: (Path(f["video"]) if Path(f["video"]).is_absolute() else DATA / f["video"])
             for fid, f in lib.get("footage", {}).items() if isinstance(f, dict) and f.get("video")}
    hanya = None if "--semua" in sys.argv else perlu_dicek(lib)
    n = tandai(lib, video, hanya)
    tulis_atomik(lib_path, json.dumps(lib, ensure_ascii=False, indent=1))
    print(f"{batch}: {n} shot ditandai beku ({'semua footage' if hanya is None else str(len(hanya)) + ' footage dicek'}"
          f"{', gagal dibaca: ' + ', '.join(lib['beku_gagal']) if lib.get('beku_gagal') else ''})")


if __name__ == "__main__":
    main()
