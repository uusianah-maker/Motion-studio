"""Pisah Audio + Stem Splitter untuk satu batch di konten/.

Pakai (dari D:\\VIBECODING\\remotion):
  .venv\\Scripts\\python pipeline\\pisah.py 2026-11-13_video-winning      (CLI, tim di PC)
  .venv\\Scripts\\python pipeline\\pisah.py --job <job_dir>                (dari Motion Studio, `engine pisah`)

Membaca  konten/1-upload/<batch>/*.mp4|*.mov
Menulis  konten/2-dipisah/<batch>/video-bisu/<nama>.mp4   (tanpa suara, tanpa encode ulang)
         konten/2-dipisah/<batch>/audio-asli/<nama>.wav   (audio utuh)
         konten/2-dipisah/<batch>/vokal/<nama>.wav        (suara orang saja, Demucs)
         konten/2-dipisah/<batch>/musik/<nama>.wav        (musik/backsound saja, Demucs)
File yang sudah ada dilewati, jadi aman dijalankan ulang setelah tim menambah video.

Mode job (--job): job.json {"mode": "pisah", "batch", "video_saja"?, "shot_tiktok"?}.
  Sumber = file video di <job_dir>/masuk/ (diunggah app). Mesin menyalinnya ke konten/1-upload/<batch>,
  memisah, lalu membuat / melengkapi Shot Library (shots.json + thumbnail) untuk footage baru.
  Progres: satu JSON per baris di stdout {tahap, persen, pesan}. Hasil: <job_dir>/out/pisah.json.
  Kode keluar: 0 selesai, 2 ditolak, 1 gagal teknis (status + alasan di out/pisah.json, progres "ditolak"/"gagal").
  Duplikat unggahan dikenali dari sidik isi (bukan nama/ukuran). Tanpa GPU, Demucs otomatis memakai CPU.
  Tahan terputus (audit A10): hasil tiap video ditulis lewat nama sementara lalu diganti nama, jadi berkas setengah jadi
  tidak pernah dianggap beres; video rusak dilewati dan dilaporkan di out/pisah.json "video_gagal"; Shot Library disimpan
  per video, dan jalan ulang hanya menganalisa video yang belum punya potongan.
  Beban (A11, PC ini server situs): maks 2 pekerja/thread + prioritas rendah untuk ffmpeg, Demucs, Whisper, OpenCV, OCR.
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "batch"))
from jalur import (BATCH_PY as DEMUCS_PY, KONTEN, ROOT, batasi_beban, dengan_akhiran, ffmpeg_hemat,  # noqa: E402  (Demucs + OpenCV; Windows/Linux)
                   kw_proses_ringan, nama_aman, nama_unik)
# htdemucs_ft = 4 model (rapi, cocok dengan kartu grafis). Server tanpa kartu grafis: MOTION_DEMUCS_MODEL=htdemucs (1 model, ±4x lebih cepat).
MODEL = "htdemucs" if os.environ.get("MOTION_DEMUCS_MODEL") == "htdemucs" else "htdemucs_ft"
EXT = {".mp4", ".mov"}
NAMA_BATCH = re.compile(r"^[A-Za-z0-9_.-]{1,80}$")


def video_valid(path: Path) -> bool:
    res = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=index", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True,
    )
    return res.returncode == 0 and bool(res.stdout.strip())


def has_audio(path: Path) -> bool:
    res = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True,
    )
    return bool(res.stdout.strip())


def sidik(p: Path) -> str:
    """Sidik cepat isi file: ukuran + SHA-256 dari 4 MB awal dan 4 MB akhir (video besar tetap cepat)."""
    n = p.stat().st_size
    h = hashlib.sha256(str(n).encode())
    with p.open("rb") as f:
        h.update(f.read(4 << 20))
        if n > 8 << 20:
            f.seek(-(4 << 20), 2)
            h.update(f.read())
    return h.hexdigest()


_CUDA = None


def ada_cuda() -> bool:
    """GPU untuk Demucs tersedia? Dicek sekali lewat Python Demucs; tanpa GPU otomatis pakai CPU."""
    global _CUDA
    if _CUDA is None:
        r = subprocess.run([str(DEMUCS_PY), "-c", "import torch;print(torch.cuda.is_available())"],
                           capture_output=True, text=True)
        _CUDA = r.stdout.strip() == "True"
    return _CUDA


def _log(msg: str, job: bool) -> None:
    # Mode job: stdout khusus JSON-lines progres, pesan biasa ke stderr.
    print(msg, file=sys.stderr if job else sys.stdout, flush=True)


def _ffmpeg_ke(args: list[str], tujuan: Path, sink) -> None:
    """Jalankan ffmpeg ke berkas sementara di <batch>/_sementara lalu ganti nama: tujuan tidak pernah setengah jadi."""
    tmp = tujuan.parent.parent / "_sementara" / tujuan.name
    tmp.parent.mkdir(exist_ok=True)
    tmp.unlink(missing_ok=True)
    subprocess.run(ffmpeg_hemat([*args, str(tmp)]), check=True, stdout=sink, **kw_proses_ringan())
    os.replace(tmp, tujuan)


def _detail(e: Exception) -> str:
    """Rincian teknis: hanya untuk catatan (stderr), tidak pernah ditampilkan ke pemakai."""
    if isinstance(e, subprocess.CalledProcessError):
        return f"{Path(str(e.cmd[0])).stem} gagal (kode {e.returncode})"
    return f"{type(e).__name__}: {e}"[:200]


def _alasan(e: Exception) -> str:
    """Alasan untuk pemakai: kalimat biasa yang tetap."""
    if isinstance(e, ValueError):
        return "Video ini rusak atau tidak bisa dibaca, jadi dilewati."
    return "Video ini gagal diproses, jadi dilewati."


def pisah_batch(batch: str, video_saja=False, cpu=False, progres=None, job=False) -> list[dict]:
    """Pisahkan semua video di konten/1-upload/<batch>. Return [{file, video, vokal, musik, gagal?}] (path absolut / None).
    Video rusak / gagal diproses dilewati (kunci "gagal" berisi alasannya); video lain tetap selesai."""
    progres = progres or (lambda *a: None)
    src_dir = KONTEN / "1-upload" / batch
    if not src_dir.is_dir():
        raise SystemExit(f"Folder tidak ada: {src_dir}")
    out = KONTEN / "2-dipisah" / batch
    dirs = {k: out / k for k in ("video-bisu", "audio-asli", "vokal", "musik")}
    for d in dirs.values():
        d.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(out / "_sementara", ignore_errors=True)  # sisa kerja yang terputus
    sink = sys.stderr if job else None

    videos = sorted(p for p in src_dir.iterdir() if p.suffix.lower() in EXT)
    # Unggahan lewat CLI bisa berisi spasi / nama panjang; Motion Studio hanya menerima [A-Za-z0-9_.-]{1,40}.
    # nama_unik: dua file berbeda tidak pernah jadi satu nama footage (tidak saling menimpa).
    nama = nama_unik([v.stem for v in videos])
    todo_stem = []
    gagal: dict[str, str] = {}  # nama video -> alasan
    for i, v in enumerate(videos):
        name = nama[v.stem]
        progres("pisah_video", 10 + int(30 * i / max(1, len(videos))), v.name)
        bisu = dirs["video-bisu"] / f"{name}.mp4"
        asli = dirs["audio-asli"] / f"{name}.wav"
        try:
            if not bisu.exists():
                if not video_valid(v):
                    raise ValueError("Video ini rusak atau tidak bisa dibaca, jadi dilewati.")
                _ffmpeg_ke(["-v", "error", "-y", "-i", str(v), "-map", "0:v:0", "-c", "copy", "-an"], bisu, sink)
            if video_saja or not has_audio(v):
                # --video-saja: audio footage tidak dipakai (mis. arahan dari belakang kamera); VO dari batch lain.
                _log(f"  ! {v.name}: {'audio tidak dipakai' if video_saja else 'tidak ada audio'}, hanya video bisu", job)
                continue
            if not asli.exists():
                _ffmpeg_ke(["-v", "error", "-y", "-i", str(v), "-map", "0:a:0", "-c:a", "pcm_s16le", "-ar", "44100"], asli, sink)
        except (subprocess.CalledProcessError, ValueError, OSError) as e:
            gagal[name] = _alasan(e)
            _log(f"  ! {v.name}: dilewati, {gagal[name]} [{_detail(e)}]", job)
            continue
        if not (dirs["vokal"] / f"{name}.wav").exists() or not (dirs["musik"] / f"{name}.wav").exists():
            todo_stem.append(asli)

    _log(f"{len(videos)} video, {len(todo_stem)} perlu dipisah vokal/musik", job)
    if todo_stem:
        if not cpu and not ada_cuda():
            cpu = True
            _log("  ! GPU tidak tersedia: Demucs memakai CPU (lebih lambat)", job)
        # Satu audio per panggilan: hasil tiap video langsung tersimpan, satu audio rusak tidak menggagalkan yang lain.
        for k, a in enumerate(todo_stem):
            progres("stem_splitter", 45 + int(29 * k / len(todo_stem)),
                    f"Memisah suara {k + 1}/{len(todo_stem)}: {a.stem}")
            tmp = tempfile.mkdtemp(dir=out, prefix="_demucs-")
            try:
                subprocess.run([str(DEMUCS_PY), "-m", "demucs", "-n", MODEL, "--two-stems=vocals", "-j", "1",
                                "-d", "cpu" if cpu else "cuda", "-o", tmp, str(a)],
                               check=True, stdout=sink, **kw_proses_ringan())
                stem_dir = Path(tmp) / MODEL / a.stem
                os.replace(stem_dir / "no_vocals.wav", dirs["musik"] / f"{a.stem}.wav")
                os.replace(stem_dir / "vocals.wav", dirs["vokal"] / f"{a.stem}.wav")  # terakhir: vokal ada = keduanya ada
            except (subprocess.CalledProcessError, OSError) as e:
                gagal[a.stem] = "Suara video ini gagal dipisah, coba unggah ulang."
                _log(f"  ! {a.stem}: {gagal[a.stem]} [{_detail(e)}]", job)
            finally:
                # Windows kadang masih memegang folder sesaat (ENOTEMPTY); sisa folder sementara tidak boleh menggagalkan job.
                for _ in range(5):
                    shutil.rmtree(tmp, ignore_errors=True)
                    if not Path(tmp).exists():
                        break
                    time.sleep(0.5)
    shutil.rmtree(out / "_sementara", ignore_errors=True)
    _log(f"Selesai -> {out}", job)

    def ada(p: Path):
        return str(p.resolve()).replace("\\", "/") if p.exists() else None

    hasil = []
    for v in videos:
        n = nama[v.stem]
        h = {"file": v.name, "video": ada(dirs["video-bisu"] / f"{n}.mp4"),
             "vokal": ada(dirs["vokal"] / f"{n}.wav"), "musik": ada(dirs["musik"] / f"{n}.wav")}
        if n in gagal:
            h["gagal"] = gagal[n]
        hasil.append(h)
    return hasil


def jalankan_shotlib(cmd: list[str], data: Path, progres, video_gagal: list, nama_asli: dict | None = None) -> int:
    """Jalankan shotlib.py --jsonl: baris JSON di stdout = kemajuan per video (diteruskan ke app) atau video yang
    dilewati karena rusak (masuk video_gagal); log biasa ke stderr. Kode keluar shotlib dikembalikan."""
    p = subprocess.Popen(cmd, cwd=data, stdout=subprocess.PIPE, stderr=sys.stderr, text=True, encoding="utf-8",
                         errors="replace", **kw_proses_ringan())
    for baris in p.stdout:
        try:
            d = json.loads(baris)
        except ValueError:
            print(baris.rstrip(), file=sys.stderr, flush=True)
            continue
        if d.get("tahap") == "video_gagal":
            f = d.get("file", "?")  # nama video hasil pisah -> nama unggahan asli (satu video, satu nama)
            video_gagal.append({"file": (nama_asli or {}).get(f, f), "alasan": d.get("alasan", "")})
        else:
            progres("shot_library", 75 + int(23 * min(1.0, d.get("persen", 0) / 100)), d.get("pesan", ""))
    return p.wait()


def jalankan_job(job_dir: Path) -> int:
    out_dir = job_dir / "out"
    out_dir.mkdir(parents=True, exist_ok=True)

    def progres(tahap, persen, pesan=""):
        print(json.dumps({"tahap": tahap, "persen": persen, "pesan": pesan}, ensure_ascii=False), flush=True)

    def tolak(alasan: str) -> int:
        (out_dir / "pisah.json").write_text(json.dumps({"schema": "pisah/1", "status": "ditolak", "alasan": alasan},
                                                       ensure_ascii=False, indent=1), encoding="utf-8")
        progres("ditolak", 100, alasan)
        return 2

    job = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    if job.get("mode") != "pisah":
        return tolak("Pekerjaan ini bukan pekerjaan memisah video. Coba unggah ulang videonya.")
    batch = str(job.get("batch", ""))
    if not NAMA_BATCH.match(batch) or ".." in batch:
        return tolak("Nama batch hanya boleh huruf, angka, garis bawah, titik, dan tanda hubung (maksimal 80 huruf).")
    progres("cek_input", 2, batch)
    masuk = job_dir / "masuk"
    files = sorted(p for p in masuk.iterdir() if p.is_file() and p.suffix.lower() in EXT) if masuk.is_dir() else []
    # File rusak / bukan video tidak ikut disalin: dilaporkan per file, bukan menggagalkan job.
    file_ditolak = [{"file": f.name, "alasan": "bukan video yang bisa dibaca (rusak / format tidak dikenal)"}
                    for f in files if not video_valid(f)]
    files = [f for f in files if f.name not in {x["file"] for x in file_ditolak}]
    if file_ditolak and not files and not (KONTEN / "1-upload" / batch).is_dir():
        return tolak("Semua video yang diunggah rusak atau tidak bisa dibaca: " + ", ".join(x["file"] for x in file_ditolak))
    upload = KONTEN / "1-upload" / batch
    if not files and not upload.is_dir():
        return tolak("Tidak ada video yang diunggah dan batch ini belum ada. Unggah videonya dulu.")

    # Salin unggahan ke konten/1-upload/<batch>. Nama sama + isi beda = diberi akhiran -2, -3, ...
    upload.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(upload / "_sementara", ignore_errors=True)  # sisa salinan yang terputus
    baru = []
    asal = {}  # nama salinan di 1-upload -> nama file yang diunggah pemakai
    for i, f in enumerate(files):
        progres("salin", 2 + int(8 * i / max(1, len(files))), f.name)
        aman = nama_aman(f.stem)  # nama yang diterima Motion Studio (id footage/shot)
        tujuan = upload / f"{aman}{f.suffix.lower()}"
        n = 2
        sf = sidik(f)
        while tujuan.exists() and sidik(tujuan) != sf:
            tujuan = upload / f"{dengan_akhiran(aman, n)}{f.suffix.lower()}"
            n += 1
        if not tujuan.exists():
            tmp = upload / "_sementara" / tujuan.name  # salin lewat nama sementara: salinan setengah jadi tidak dianggap beres
            tmp.parent.mkdir(exist_ok=True)
            shutil.copy2(f, tmp)
            os.replace(tmp, tujuan)
        baru.append(tujuan.stem)
        asal[tujuan.name] = f.name

    shutil.rmtree(upload / "_sementara", ignore_errors=True)
    hasil = pisah_batch(batch, bool(job.get("video_saja")), bool(job.get("cpu")), progres, job=True)

    # Shot Library: hanya video yang belum punya potongan (--lanjut). Disimpan per video oleh shotlib, jadi kalau proses
    # terputus (server memotong job di menit ke-30) hasil yang sudah jadi tetap ada dan jalan ulang melanjutkan.
    progres("shot_library", 75, "membaca potongan gambar")
    cmd = [str(DEMUCS_PY), str(ROOT / "pipeline" / "batch" / "shotlib.py"), batch, "--lanjut", "--jsonl"]
    if job.get("shot_tiktok"):
        cmd.append("--tiktok")
    bk_job = job_dir / str(job.get("brand_kit") or "brand_kit.json")
    if bk_job.exists():  # kosakata Whisper dari Brand Kit job (multi-brand), bukan brandkit/aysilla.json repo
        cmd += ["--brandkit", str(bk_job)]
    lib_path = KONTEN / "2-dipisah" / batch / "shots.json"
    # R20: cwd = folder data (MOTION_ENGINE_DATA), skrip tetap dari folder kode.
    data = Path(os.environ["MOTION_ENGINE_DATA"]).resolve() if os.environ.get("MOTION_ENGINE_DATA") else ROOT
    video_gagal = [{"file": asal.get(h["file"], h["file"]), "alasan": h["gagal"]} for h in hasil if h.get("gagal")]
    nama_asli = {Path(h["video"]).name: asal.get(h["file"], h["file"]) for h in hasil if h.get("video")}
    rc = jalankan_shotlib(cmd, data, progres, video_gagal, nama_asli)
    if rc != 0:
        raise subprocess.CalledProcessError(rc, cmd)

    lib = json.loads(lib_path.read_text(encoding="utf-8")) if lib_path.exists() else {"shots": []}
    doc = {"schema": "pisah/1", "status": "selesai", "batch": batch, "dipisah_pada": int(time.time() * 1000),
           "video_saja": bool(job.get("video_saja")), "hasil": hasil, "file_ditolak": file_ditolak,
           "video_gagal": video_gagal,
           "shot_library": str(lib_path.resolve()).replace("\\", "/") if lib_path.exists() else None,
           "jumlah_shot": len(lib["shots"])}
    (out_dir / "pisah.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    progres("selesai", 100, f"{len(hasil) - len(video_gagal)} video, {doc['jumlah_shot']} potongan"
            + (f", {len(video_gagal)} video dilewati" if video_gagal else ""))
    return 0


def main() -> None:
    batasi_beban()  # PC server: prioritas Idle + maks 2 thread
    sys.stdout.reconfigure(encoding="utf-8")  # progres JSON-lines dibaca app sebagai UTF-8 (Windows: cp1252)
    sys.stderr.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("batch", nargs="?", help="nama folder di konten/1-upload/")
    ap.add_argument("--job", help="folder job dari Motion Studio (mode job)")
    ap.add_argument("--cpu", action="store_true", help="paksa Demucs pakai CPU")
    ap.add_argument("--video-saja", action="store_true",
                    help="hanya buat video bisu; audio tidak dipisah (audionya tidak akan dipakai)")
    args = ap.parse_args()
    if args.job:
        try:
            sys.exit(jalankan_job(Path(args.job)))
        except SystemExit:
            raise
        except Exception as e:  # gagal teknis: kode 1, runner boleh mencoba ulang
            traceback.print_exc()
            alasan = "Proses video gagal, coba lagi sebentar lagi atau unggah ulang."  # rincian teknis ada di traceback (stderr)
            try:
                out = Path(args.job) / "out"
                out.mkdir(parents=True, exist_ok=True)
                (out / "pisah.json").write_text(json.dumps({"schema": "pisah/1", "status": "gagal", "alasan": alasan},
                                                           ensure_ascii=False, indent=1), encoding="utf-8")
            finally:
                print(json.dumps({"tahap": "gagal", "persen": 100, "pesan": alasan}, ensure_ascii=False), flush=True)
            sys.exit(1)
    if not args.batch:
        ap.error("butuh nama batch atau --job")
    pisah_batch(args.batch, args.video_saja, args.cpu)


if __name__ == "__main__":
    main()
