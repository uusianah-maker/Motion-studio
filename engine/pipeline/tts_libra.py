"""§38 pembaca Libra (VO Gen): pilihan baru di samping Andika & Chatterbox. Apache-2.0, 0,3 miliar parameter.

Isi modul ini: daftar gaya/suara/tempo, lokasi alat (dari env, ada bawaan), pilihan perangkat otomatis, dan
pemanggil proses anak `tts_libra_runner.py` di bawah kunci AI global. Penggabungan ke job.tts ada di tts.py.

Lokasi (bawaan kiri, dapat diganti lewat env; semua di bawah MOTION_TOOLS_DIR):
  MOTION_LIBRA_ONNX_VENV   <TOOLS>/libra-onnx-venv            CPU, ONNX Runtime (jalur utama server tanpa kartu grafis)
  MOTION_LIBRA_VENV        <TOOLS>/libra-venv                  GPU, PyTorch fp16 (atau CPU PyTorch bila ONNX belum ada)
  MOTION_LIBRA_MODEL       <TOOLS>/models/tts-uji/libra-tts    bobot + onnx/ (3 file, 1,7 GB)
  MOTION_LIBRA_KODE        <TOOLS>/libra-unduh/src/Libra-TTS-main   kode libra_tts, hanya perlu untuk venv GPU
  MOTION_LIBRA_PERANGKAT   auto (bawaan) | cpu | gpu
  MOTION_LIBRA_GPU_MIN_MB  memori kartu grafis kosong minimum, bawaan 2048
Thread: sama dengan beban per server (MOTION_PEKERJA, bawaan 2), diteruskan ke ONNX/OMP/MKL."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

IDLE = 0x40
RUNNER = Path(__file__).resolve().parent / "tts_libra_runner.py"
GPU_MIN_MB = 2048

# id gaya Libra (jantung kontrak) -> nama di layar (bahasa sehari-hari)
GAYA = {
    "warm": "Hangat", "cheerful": "Ceria", "excited": "Semangat", "sad": "Sedih", "frightened": "Takut",
    "calm": "Tenang", "serious": "Serius", "wry": "Sinis (menyindir)", "tender": "Lembut",
    "whispering": "Berbisik", "dramatic": "Dramatis", "documentary": "Dokumenter",
}
GAYA_BAWAAN_TEMPO = "warm"  # Libra: tempo hanya bisa bersama gaya; tanpa gaya dipakai Hangat
TEMPO = {"pelan": "slow", "cepat": "fast"}
SUARA = {
    "nina": ("Nina", "perempuan, hangat"), "sofia": ("Sofia", "perempuan, lembut"), "aliya": ("Aliya", "perempuan, penuh"),
    "maya": ("Maya", "perempuan, akrab"), "omar": ("Omar", "laki-laki, dalam"), "jon": ("Jon", "laki-laki, jernih"),
    "bob": ("Bob", "laki-laki, pencerita"), "sam": ("Sam", "laki-laki"),
}
SUARA_BAWAAN = "nina"
BAWAAN_NAMA = ("", "bawaan")  # job.tts.suara kosong / "bawaan" = suara Libra dipakai apa adanya


class Ditolak(Exception):
    pass


def _tools() -> Path:
    sys.path.insert(0, str(Path(__file__).resolve().parent / "batch"))
    from jalur import TOOLS
    return TOOLS


def lokasi() -> dict:
    """Lokasi alat Libra dari env / bawaan."""
    sys.path.insert(0, str(Path(__file__).resolve().parent / "batch"))
    from jalur import venv_py
    T = _tools()
    e = os.environ.get
    return {"onnx_py": venv_py(Path(e("MOTION_LIBRA_ONNX_VENV") or T / "libra-onnx-venv")),
            "gpu_py": venv_py(Path(e("MOTION_LIBRA_VENV") or T / "libra-venv")),
            "model": Path(e("MOTION_LIBRA_MODEL") or T / "models" / "tts-uji" / "libra-tts"),
            "kode": Path(e("MOTION_LIBRA_KODE") or T / "libra-unduh" / "src" / "Libra-TTS-main")}


def status() -> dict:
    """{"siap": bool, "cpu": bool, "gpu": bool, "alasan": str} tanpa memuat model."""
    L = lokasi()
    bobot = (L["model"] / "model.safetensors").exists() and (L["model"] / "codec.safetensors").exists()
    onnx = all((L["model"] / "onnx" / f).exists() for f in ("talker.onnx", "predictor.onnx", "decoder.onnx"))
    cpu_onnx = L["onnx_py"].exists() and onnx
    gpu = L["gpu_py"].exists() and L["kode"].exists() and bobot
    alasan = "" if (cpu_onnx or gpu) else "pembaca Libra belum terpasang di server ini"
    return {"siap": cpu_onnx or gpu, "cpu": cpu_onnx or gpu, "gpu": gpu, "cpu_onnx": cpu_onnx, "alasan": alasan}


def gpu_kosong_mb() -> int | None:
    """Memori kartu grafis kosong (MB) lewat nvidia-smi; None bila tak ada kartu / tak terbaca."""
    try:
        r = subprocess.run(["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
                           capture_output=True, text=True, timeout=15)
        if r.returncode != 0:
            return None
        return max(int(x.strip()) for x in r.stdout.split() if x.strip().isdigit())
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def pilih_perangkat(st: dict | None = None, kosong=None) -> str:
    """"gpu" hanya bila venv GPU siap DAN kartu grafis kosong >= GPU_MIN_MB (dipanggil di dalam kunci AI, jadi
    tak ada job AI lain yang memakainya); selain itu "cpu". Env MOTION_LIBRA_PERANGKAT memaksa."""
    st = st or status()
    paksa = (os.environ.get("MOTION_LIBRA_PERANGKAT") or "auto").lower()
    if not st["cpu"] and not st["gpu"]:
        raise Ditolak(st["alasan"])
    if paksa == "cpu":
        if not st["cpu"]:
            raise Ditolak("pembaca Libra untuk komputer biasa (tanpa kartu grafis) belum terpasang di server ini")
        return "cpu"
    if paksa == "gpu":
        if not st["gpu"]:
            raise Ditolak("pembaca Libra untuk kartu grafis belum terpasang di server ini")
        return "gpu"
    if st["gpu"]:
        mb = (kosong or gpu_kosong_mb)()
        if mb is not None and mb >= int(os.environ.get("MOTION_LIBRA_GPU_MIN_MB") or GPU_MIN_MB):
            return "gpu"
    return "cpu" if st["cpu"] else "gpu"


def cek_pilihan(gaya: str | None, tempo: str | None, suara: str | None) -> tuple[str | None, str | None, str]:
    """Validasi gaya / tempo / suara bawaan -> (gaya_libra, pace_libra, suara_libra). Pesan: bahasa sehari-hari."""
    g = (str(gaya).strip().lower() if gaya else None) or None
    if g is not None and g not in GAYA:
        raise Ditolak(f"gaya '{g}' tidak ada di pembaca Libra (pilihan: {', '.join(GAYA.values())})")
    t = (str(tempo).strip().lower() if tempo else None) or None
    if t is not None and t not in TEMPO:
        raise Ditolak("tempo hanya boleh 'pelan' atau 'cepat' (kosongkan untuk tempo biasa)")
    s = (str(suara).strip().lower() if suara else SUARA_BAWAAN) or SUARA_BAWAAN
    if s not in SUARA:
        raise Ditolak(f"suara bawaan '{s}' tidak ada di pembaca Libra (pilihan: {', '.join(SUARA)})")
    if t and not g:
        g = GAYA_BAWAAN_TEMPO
    return g, TEMPO[t] if t else None, s


def env_anak(thread: int) -> dict:
    return {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1", "HF_HUB_OFFLINE": "1",
            **{k: str(thread) for k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "NUMEXPR_NUM_THREADS", "ORT_NUM_THREADS")}}


def _jalan_runner(py: Path, perintah: Path, log_err: Path, thread: int, progres) -> int:
    # stderr ke file, BUKAN PIPE: progres tqdm memenuhi pipa yang tidak dibaca dan prosesnya macet (uji 25 Nov)
    with open(log_err, "w", encoding="utf-8") as fe:
        p = subprocess.Popen([str(py), "-I", str(RUNNER), str(perintah)], stdout=subprocess.PIPE, stderr=fe, text=True,
                             encoding="utf-8", errors="replace", env=env_anak(thread),
                             creationflags=IDLE if os.name == "nt" else 0)
        for baris in p.stdout:  # type: ignore[union-attr]
            try:
                j = json.loads(baris)
            except ValueError:
                continue
            progres(j)
        kode = p.wait()
        p.stdout.close()  # type: ignore[union-attr]
        return kode


SUNYI_DTK = 0.5


def _ada_isi(teks: str) -> bool:
    return any(c.isalnum() for c in str(teks or ""))


def _tulis_sunyi(path: Path, dtk: float = SUNYI_DTK, sr: int = 24000) -> None:
    import wave
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(b"\x00\x00" * int(sr * dtk))


def ucapkan(item: list[dict], seed: int, jeda: float, tmp: Path, thread: int, progres=lambda j: None) -> dict:
    """item = [{"teks","keluar","suara","gaya","tempo"}] -> WAV 24 kHz per item. Mengembalikan {"perangkat", "dtk_bikin"}.
    Dipanggil pemanggil DI DALAM kunci AI. GPU gagal (memori habis dll.) -> diulang di CPU bila ada."""
    # kalimat tanpa huruf/angka -> sunyi, tidak dikirim ke Libra
    for it in [x for x in item if not _ada_isi(x["teks"])]:
        _tulis_sunyi(Path(it["keluar"]))
        progres({"kalimat_sunyi": it["keluar"]})
    item = [x for x in item if _ada_isi(x["teks"])]
    if not item:
        return {"perangkat": None, "dtk_bikin": 0.0}
    st = status()
    dev = pilih_perangkat(st)
    L = lokasi()
    log_err = tmp / "libra_err.log"
    ringkas: dict = {"perangkat": None, "dtk_bikin": 0.0}

    def jalankan(perangkat: str) -> int:
        if perangkat == "gpu":
            py, kode = L["gpu_py"], str(L["kode"])
        else:
            py, kode = (L["onnx_py"], None) if st["cpu_onnx"] else (L["gpu_py"], str(L["kode"]))
        perintah = tmp / f"libra_{perangkat}.json"
        perintah.write_text(json.dumps({"perangkat": perangkat, "model_dir": str(L["model"]), "kode_dir": kode, "thread": thread,
                                        "seed": seed, "jeda": jeda, "item": item}, ensure_ascii=False), encoding="utf-8")

        def kabar(j):
            if "perangkat" in j:
                ringkas["perangkat"] = j["perangkat"]
            ringkas["dtk_bikin"] += float(j.get("dtk_bikin") or 0)
            progres(j)
        return _jalan_runner(py, perintah, log_err, thread, kabar)

    kode = jalankan(dev)
    if kode != 0 and dev == "gpu" and st["cpu"]:
        ringkas["dtk_bikin"] = 0.0
        for it in item:  # hasil separuh dari percobaan GPU dibuang
            Path(it["keluar"]).unlink(missing_ok=True)
        progres({"info": "kartu grafis tidak cukup, diulang di prosesor"})
        kode = jalankan("cpu")
    if kode != 0:
        baris = [x for x in log_err.read_text(encoding="utf-8", errors="replace").splitlines() if x.strip() and "it/s]" not in x]
        raise RuntimeError(f"pembaca Libra gagal: {chr(10).join(baris)[-400:]}")
    ringkas["dtk_bikin"] = round(ringkas["dtk_bikin"], 1)
    return ringkas
