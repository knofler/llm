"""Stage: export. Turn a torch checkpoint into files anything can read, then
prove they still hold the same model, scored by plain numpy with no torch.

    uv run python export.py                                   # runs/torch-gpt/best.pt
    uv run python export.py runs/torch-gpt-bpe1024/best.pt

Writes next to the checkpoint:
  model.safetensors     float32, with cfg + tokenizer in the header metadata
  model-f32.gguf        GGUF v3, float32
  model-f16.gguf        GGUF v3, half precision
  model-q8_0.gguf       GGUF v3, 8-bit blocks (llama.cpp's Q8_0)
  export.json           sizes, logit differences, val loss per char per file

Checks (the run fails if one breaks):
  1. safetensors and f32 GGUF give back the exact same numbers as the checkpoint.
  2. numpy's logits match torch's on a real val window (max diff < 1e-3).
  3. Val loss per character, scored by numpy from each file, against torch.
     f32 must match torch; f16 and q8_0 must stay within 0.01.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import torch

from bpe import tokenizer_from_dict
from gpt_train import Gpt, GptConfig, load_corpus
from npgpt import ARCH, NpGpt
from weights import read_gguf, read_safetensors, write_gguf, write_safetensors

HERE = Path(__file__).resolve().parent


def windows(data: np.ndarray, ctx: int, n: int):
    starts = np.linspace(0, len(data) - ctx - 2, n).astype(int)  # evenly spread, same every time
    x = np.stack([data[s : s + ctx] for s in starts])
    y = np.stack([data[s + 1 : s + 1 + ctx] for s in starts])
    return x, y


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("checkpoint", nargs="?", default=str(HERE / "runs" / "torch-gpt" / "best.pt"))
    ap.add_argument("--windows", type=int, default=32, help="val windows scored per file")
    a = ap.parse_args()

    ckpt_path = Path(a.checkpoint).resolve()
    out = ckpt_path.parent
    saved = torch.load(ckpt_path, map_location="cpu")
    cfg = saved["cfg"]
    # checkpoints from before the BPE stage stored the char list as "vocab"
    tok_dict = saved.get("tokenizer") or {"kind": "char", "vocab": saved["vocab"]}
    model = Gpt(GptConfig(**cfg))
    model.load_state_dict(saved["model"])
    model.eval()
    tensors = {k: v.detach().numpy().astype(np.float32) for k, v in saved["model"].items()}
    params = sum(t.size for t in tensors.values())

    # 1. write the files
    shape = {k: cfg[k] for k in ("vocab", "ctx", "dim", "heads", "layers")}
    shape["pos"] = cfg.get("pos", "learned")  # checkpoints from before rotary positions have none
    write_safetensors(out / "model.safetensors", tensors, {"cfg": json.dumps(shape), "tokenizer": json.dumps(tok_dict), "step": str(saved["step"])})
    gguf_meta = {
        "general.architecture": ARCH,
        "general.name": f"{ARCH}-{tok_dict['kind']}{cfg['vocab']}",
        **{f"{ARCH}.{k}": v for k, v in shape.items()},
        "tokenizer.llmlab.json": json.dumps(tok_dict),
    }
    files = {"safetensors": out / "model.safetensors"}
    for q in ("f32", "f16", "q8_0"):
        files[q] = out / f"model-{q}.gguf"
        write_gguf(files[q], tensors, gguf_meta, quant=q)

    # 2. exact round trip
    st, _ = read_safetensors(files["safetensors"])
    g32, _ = read_gguf(files["f32"])
    for name, t in tensors.items():
        if not (np.array_equal(st[name], t) and np.array_equal(g32[name], t)):
            raise SystemExit(f"{name} did not round-trip exactly")

    # 3. the val split, rebuilt the way gpt_train.py made it
    text = load_corpus(HERE / "data" / "shakespeare.txt")
    val_text = text[int(0.9 * len(text)) :]
    tok = tokenizer_from_dict(tok_dict)
    val = np.array(tok.encode(val_text), dtype=np.int64)
    cpt = len(val_text) / len(val)
    x, y = windows(val, cfg["ctx"], a.windows)

    with torch.no_grad():
        t_logits, t_loss = model(torch.from_numpy(x), torch.from_numpy(y))
    t_loss = t_loss.item()

    report = {"checkpoint": str(ckpt_path.relative_to(HERE)), "step": saved["step"], "params": params, "tokenizer": tok_dict["kind"], "vocab": cfg["vocab"],
              "charsPerToken": round(cpt, 4), "windows": a.windows, "torch": {"valLoss": round(t_loss, 5), "valPerChar": round(t_loss / cpt, 5), "bytes": ckpt_path.stat().st_size}, "files": {}}
    print(f"{report['checkpoint']} · step {saved['step']} · {params:,} params · {tok_dict['kind']} vocab {cfg['vocab']}")
    print(f"{'file':<20}{'MB':>8}{'max |Δlogit|':>14}{'val/char':>10}{'Δ vs torch':>12}{'numpy s':>9}")
    print(f"{'torch best.pt':<20}{ckpt_path.stat().st_size / 1e6:8.1f}{'—':>14}{t_loss / cpt:10.4f}{'—':>12}{'':>9}")
    for kind, path in files.items():
        m = NpGpt.load(path)
        t0 = time.time()
        logits = m.forward(x)
        secs = time.time() - t0
        diff = float(np.abs(logits - t_logits.numpy()).max())
        lp = logits - logits.max(-1, keepdims=True)
        lp = lp - np.log(np.exp(lp).sum(-1, keepdims=True))
        loss = float(-np.take_along_axis(lp, y[..., None], -1).mean())
        d = (loss - t_loss) / cpt
        report["files"][kind] = {"path": path.name, "bytes": path.stat().st_size, "maxLogitDiff": round(diff, 6), "valLoss": round(loss, 5), "valPerChar": round(loss / cpt, 5), "deltaPerChar": round(d, 6), "numpySeconds": round(secs, 2)}
        print(f"{path.name:<20}{path.stat().st_size / 1e6:8.1f}{diff:14.2e}{loss / cpt:10.4f}{d:+12.5f}{secs:9.2f}")
        limit = 1e-3 if kind in ("safetensors", "f32") else None
        if limit and diff > limit:
            raise SystemExit(f"{kind}: numpy logits differ from torch by {diff}")
        if abs(d) > (1e-4 if limit else 0.01):
            raise SystemExit(f"{kind}: val/char moved {d:+.5f} from torch")

    q8 = NpGpt.load(files["q8_0"])
    t0 = time.time()
    sample = q8.generate("ROMEO:\n", n=120, seed=11)
    tps = 120 / (time.time() - t0)
    report["sample"] = {"file": files["q8_0"].name, "engine": "numpy", "text": sample, "tokensPerSecond": round(tps, 1)}
    (out / "export.json").write_text(json.dumps(report, indent=1) + "\n")
    print(f"--- {files['q8_0'].name}, numpy only, {tps:.0f} tokens/s ---\n{sample}\n---")
    print(f"export → {out / 'export.json'}")


if __name__ == "__main__":
    main()
