"""Jalur bersama Batch Remix (tanpa dependensi): root repo, Python tiap venv, nama aman.

Windows (PC kantor) dan Linux (VPS jalur B) sama-sama didukung:
  MOTION_TOOLS_DIR   folder alat bersama (venv, model, exe); bawaan <DATA>/../tools
  MOTION_BATCH_PY    path Python yang punya Demucs + OpenCV (default: <TOOLS>/demucs-venv)
  MOTION_BATCH_VENV  folder venv itu (dipakai kalau MOTION_BATCH_PY kosong)
Python utama (Whisper, transcribe.py) = <DATA>/.venv.

R20 (owner: "Ya, pisahkan"): KODE bisa jalan dari folder rilis, DATA tetap di folder kerja.
  ROOT = folder kode (repo ini / folder rilis): pipeline/, brandkit/ (konfigurasi ter-commit).
  DATA = env MOTION_ENGINE_DATA (folder kerja: konten/, public/, .venv); tidak ada = ROOT (perilaku lama).
"""

import os
import re
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
DATA = Path(os.environ["MOTION_ENGINE_DATA"]).resolve() if os.environ.get("MOTION_ENGINE_DATA") else ROOT
KONTEN = DATA / "konten"
# Alat bersama (demucs-venv, visual-venv, models, realesrgan): satu env, tanpa path absolut di kode (repo publik).
TOOLS = Path(os.environ["MOTION_TOOLS_DIR"]).resolve() if os.environ.get("MOTION_TOOLS_DIR") else DATA.parent / "tools"


def venv_py(venv: Path) -> Path:
    """Python di dalam venv: Scripts/python.exe (Windows) atau bin/python (Linux/macOS)."""
    for c in (venv / "Scripts" / "python.exe", venv / "bin" / "python"):
        if c.exists():
            return c
    return venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def batch_py() -> Path:
    if os.environ.get("MOTION_BATCH_PY"):
        return Path(os.environ["MOTION_BATCH_PY"])
    return venv_py(Path(os.environ.get("MOTION_BATCH_VENV") or TOOLS / "demucs-venv"))


MAIN_PY = venv_py(DATA / ".venv")
BATCH_PY = batch_py()


def relatif(p: Path) -> str:
    """Path relatif ke folder DATA dengan '/' (portabel Windows/Linux); di luar DATA tetap absolut."""
    p = Path(p).resolve()
    try:
        return p.relative_to(DATA).as_posix()
    except ValueError:
        return p.as_posix()


def nama_aman(stem: str, maks: int = 40) -> str:
    """Nama footage yang diterima Motion Studio (^[A-Za-z0-9_.-]{1,40}$): karakter lain jadi '_'."""
    s = re.sub(r"[^A-Za-z0-9_.-]+", "_", stem).strip("._") or "video"
    return s[:maks].rstrip("._") or "video"


def dengan_akhiran(base: str, n: int, maks: int = 40) -> str:
    """base + '-n' tetap <= maks karakter (base dipotong dulu, akhiran tidak pernah terpotong)."""
    suf = f"-{n}"
    return (base[: maks - len(suf)].rstrip("._") or "video") + suf


def nama_unik(stems: list[str], maks: int = 40) -> dict[str, str]:
    """Nama footage aman DAN unik per file. Nama yang sudah aman tetap (hasil pisah lama tidak berubah);
    nama lain yang bertabrakan sesudah dibersihkan/dipotong diberi akhiran -2, -3, ... (urut abjad, stabil)."""
    hasil = {s: s for s in stems if nama_aman(s, maks) == s}
    dipakai = {x.lower() for x in hasil.values()}  # Windows: nama file tidak peka huruf besar/kecil
    for s in sorted(x for x in stems if x not in hasil):
        base = nama = nama_aman(s, maks)
        n = 1
        while nama.lower() in dipakai:
            n += 1
            nama = dengan_akhiran(base, n, maks)
        hasil[s] = nama
        dipakai.add(nama.lower())
    return hasil


def _pekerja() -> int:
    """Batas thread kerja berat. Bawaan 2 (aturan PC server); server khusus boleh lebih lewat MOTION_PEKERJA."""
    try:
        return max(1, min(os.cpu_count() or 2, int(os.environ.get("MOTION_PEKERJA") or 2)))
    except ValueError:
        return 2


PEKERJA_MAKS = _pekerja()


def buka_video(cv2, path):
    """cv2.VideoCapture dengan pembaca video dibatasi PEKERJA_MAKS thread (cv2.setNumThreads TIDAK membatasi pembuka video).
    OpenCV lama yang tak mengenal parameter ini jatuh ke pembuka biasa."""
    cv2.setNumThreads(PEKERJA_MAKS)
    try:
        return cv2.VideoCapture(str(path), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, PEKERJA_MAKS])
    except (TypeError, cv2.error):
        return cv2.VideoCapture(str(path))


_THREAD_ENV = ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "NUMEXPR_NUM_THREADS", "ORT_NUM_THREADS")
_IDLE = 0x40  # IDLE_PRIORITY_CLASS (Windows)


def env_ringan(env: dict | None = None) -> dict:
    """Salinan lingkungan dengan semua pustaka hitung (torch/Demucs, CTranslate2/Whisper, ONNX, OpenCV) dibatasi
    PEKERJA_MAKS thread. Dipakai untuk proses anak berat di PC server."""
    e = dict(os.environ if env is None else env)
    for k in _THREAD_ENV:
        e[k] = str(PEKERJA_MAKS)
    return e


def kw_proses_ringan() -> dict:
    """Argumen subprocess untuk kerja berat: thread dibatasi + (Windows) prioritas Idle sejak proses lahir."""
    kw = {"env": env_ringan()}
    if os.name == "nt":
        kw["creationflags"] = _IDLE
    return kw


def batasi_beban() -> None:
    """Dipanggil di awal skrip kerja berat (Pisah, Shot Library, cek beku): proses SENDIRI turun ke prioritas Idle,
    thread pustaka hitung dibatasi PEKERJA_MAKS (diwarisi proses anak: ffmpeg, Demucs, Whisper). Tidak menyentuh proses lain."""
    os.environ.update({k: str(PEKERJA_MAKS) for k in _THREAD_ENV})
    if os.name == "nt":
        try:
            import ctypes
            k32 = ctypes.windll.kernel32
            k32.SetPriorityClass(k32.GetCurrentProcess(), _IDLE)
        except Exception:  # noqa: BLE001 - gagal menurunkan prioritas tidak boleh menggagalkan kerja
            pass


def ffmpeg_hemat(args: list[str]) -> list[str]:
    """Argumen ffmpeg (tanpa kata 'ffmpeg') + batas thread: pembaca, penyaring, penyandi. `-threads` sebelum -i dan
    sebelum berkas keluaran (argumen terakhir)."""
    t = str(PEKERJA_MAKS)
    a, hasil = list(args), []
    for i, x in enumerate(a):
        if x == "-i":
            hasil += ["-threads", t]
        hasil.append(x)
    return ["ffmpeg", "-nostdin", "-filter_threads", t, "-filter_complex_threads", t, *hasil[:-1], "-threads", t, hasil[-1]]


def tulis_atomik(path: Path, teks: str) -> None:
    """Tulis lewat nama sementara lalu ganti nama: kalau proses mati di tengah, berkas lama tetap utuh."""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(teks, encoding="utf-8")
    for k in range(6):  # Windows: berkas bisa sedang dibaca proses lain sesaat
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if k == 5:
                raise
            time.sleep(0.3)
