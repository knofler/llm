# training/ — optional local training sandbox

Not part of the from-scratch course, and not needed by the web app or the Rust crates. It's a place to fine-tune
or train small models on your own machine. The venv (`training/.venv`) is git-ignored and never committed.

## Setup

```bash
./training/setup.sh                       # uv sync: torch (+ mlx-lm on Apple silicon), Python 3.12
cd training && uv run python smoke.py     # 20-step tiny transformer on the best torch device
uv run python smoke.py --mlx              # same thing on MLX (Apple silicon only)
```

The smoke run prints `backend=… device=… steps/s=…`. On an M5 Pro it measured about 77 steps/s on torch with MPS and about 104 on MLX.

## Device picker (torch)

`smoke.py` picks **cuda → mps → cpu**, the first one available. Use the same pattern in your own scripts:

```python
import torch
dev = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
model.to(dev); batch = batch.to(dev)
```

Use `--device cpu|mps|cuda` to force a device. On a Mac, ops MPS doesn't support yet can fall back to the CPU if you set
`PYTORCH_ENABLE_MPS_FALLBACK=1`.

## LoRA fine-tune (MLX, Apple silicon — the fastest path on a Mac)

```bash
cd training
# data/ holds train.jsonl + valid.jsonl, one {"text": "..."} per line (or chat/completions format)
uv run mlx_lm.lora --model mlx-community/Qwen2.5-0.5B-Instruct-4bit --train \
  --data data --iters 200 --batch-size 4 --adapter-path adapters
uv run mlx_lm.generate --model mlx-community/Qwen2.5-0.5B-Instruct-4bit \
  --adapter-path adapters --prompt "Hello"
uv run mlx_lm.fuse --model mlx-community/Qwen2.5-0.5B-Instruct-4bit \
  --adapter-path adapters --save-path fused   # bake the adapter into the weights
```

Models download from Hugging Face into `~/.cache/huggingface` (outside the repo). Start with a 0.5B–1.5B 4-bit model, which fits easily in unified memory.

## Small model from scratch (torch, any device)

Use the `Tiny` model in `smoke.py` as a starting point: raise `STEPS`, feed real token batches instead of random ones,
and save with `torch.save(model.state_dict(), "ckpt.pt")`. Keep `data/`, `adapters/`, `fused/` and `*.pt` out of git
(they're ignored below).

## Notes

- On a laptop, keep runs short. Long CPU or GPU runs heat the machine.
- Nothing here runs in CI.
