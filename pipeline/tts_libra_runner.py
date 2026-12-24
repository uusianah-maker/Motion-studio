"""§37 pembaca Libra untuk VO Gen. Jalan di venv-nya sendiri, dipanggil tts_libra.py:

  libra-onnx-venv/python tts_libra_runner.py <perintah.json>   (CPU, ONNX Runtime; jalur utama server tanpa kartu grafis)
  libra-venv/python      tts_libra_runner.py <perintah.json>   (GPU PyTorch fp16, atau CPU PyTorch fp32 bila tak ada ONNX)

perintah.json = {"perangkat": "gpu"|"cpu", "model_dir", "kode_dir" (opsional, folder kode libra_tts), "thread",
                 "seed", "jeda": detik antar-ujaran, "item": [{"teks", "keluar", "suara", "gaya", "tempo"}]}
Keluaran: satu WAV per item (24 kHz mono) + baris JSON {"kalimat": i, "dari": n, "perangkat", "dtk_bikin", "dtk_suara"}.
Model tidak pernah diunduh di sini (HF_HUB_OFFLINE). Progres tqdm ke stderr; pemanggil menyimpannya ke file."""
import json
import os
import sys
import time
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"


def kabar(**k):
    print(json.dumps(k, ensure_ascii=False), flush=True)


def muat(cfg: dict):
    """-> (LibraTTS, nama perangkat). GPU: PyTorch fp16. CPU: ONNX bila ada, kalau tidak PyTorch fp32."""
    n = max(1, int(cfg.get("thread") or 2))
    from libra_tts import LibraTTS
    md = cfg["model_dir"]
    if cfg.get("perangkat") == "gpu":
        import torch
        torch.set_num_threads(n)
        from libra_tts.torch_backend import TorchBackend
        t = LibraTTS(model=md, backend="cuda", compile=False)
        t.backend = TorchBackend(t.cfg, device="cuda", dtype=torch.float16, compile=False)
        return t, "gpu"
    if (Path(md) / "onnx" / "talker.onnx").exists():
        try:
            return LibraTTS(model=md, backend="onnx", threads=n), "cpu-onnx"
        except ImportError:
            pass  # venv ini tak punya onnxruntime
    os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
    import torch
    torch.set_num_threads(n)
    from libra_tts.torch_backend import TorchBackend
    t = LibraTTS(model=md, backend="cuda", compile=False)
    t.backend = TorchBackend(t.cfg, dtype=torch.float32, compile=False)  # bf16 di CPU sangat lambat
    return t, "cpu-torch"


def main(cfg: dict) -> None:
    if cfg.get("perangkat") != "gpu":
        os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
    if cfg.get("kode_dir"):
        sys.path.insert(0, str(cfg["kode_dir"]))
    t0 = time.time()
    tts, dev = muat(cfg)
    kabar(dimuat_dtk=round(time.time() - t0, 1), perangkat=dev)
    n = len(cfg["item"])
    for i, it in enumerate(cfg["item"]):
        t1 = time.time()
        y = tts.synthesize(it["teks"], voice=it.get("suara") or "nina", lang="id", style=it.get("gaya") or None,
                           pace=it.get("tempo") or None, seed=int(cfg.get("seed", 0)) + i, gap=float(cfg.get("jeda", 0.3)))
        tts.save(it["keluar"], y)
        kabar(kalimat=i + 1, dari=n, perangkat=dev, dtk_bikin=round(time.time() - t1, 2), dtk_suara=round(len(y) / tts.sample_rate, 2))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")))
