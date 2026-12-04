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

## Small model from scratch (torch, any device): `gpt_train.py`

This is the lab's tiny transformer (`apps/web/src/components/lab/gpt.ts`) rebuilt in PyTorch, about 400 times bigger. It is a pre-LN GPT with causal attention, GELU MLPs, AdamW and warmup plus cosine decay.

By default it trains a model of about 10.8M parameters, character by character, on Tiny Shakespeare. The corpus is public domain, about 1.1M characters, and downloads to `data/` on the first run.

```bash
cd training
uv run python gpt_train.py                 # full run: 3000 steps, about 20 min on an M5 Pro (MPS)
uv run python gpt_train.py --steps 200     # quick check
uv run python gpt_train.py --device cpu --dim 128 --layers 4 --heads 4 --ctx 128   # small, CPU only
```

It follows the same pipeline as `apps/web/scripts/train.ts`:

1. Fit the tokenizer.
2. Split the data 90/10 into train and validation.
3. Train, evaluating every `--eval-every` steps on fixed windows.
4. Keep the checkpoint with the lowest validation loss (`runs/torch-gpt/best.pt`).
5. Reload that checkpoint from disk and re-score it. The run fails if the score doesn't match.
6. Write samples and `runs/torch-gpt/summary.json`.

A full run uses about 0.5 GB of RAM plus about 4.4 GB of GPU unified memory.

### Tokenizers: char vs byte-level BPE

`--tokenizer bpe` swaps the letter book for byte-level BPE, written from scratch in `bpe.py`. It starts from the 256 bytes and glues the most common neighbouring pair into a new token, again and again, until there are `--vocab-size` tokens (default 1024).

- Merges never cross word edges (GPT-2-style chunking).
- The merges are learned from the training split only.
- At vocab 1024, one token covers about 2.26 characters, so a 256-token window sees about 580 characters.

A loss per token can't be compared across tokenizers, so every eval also prints the **val loss per character** (`val/char`). That is the number to compare.

The checkpoint stores its tokenizer, so a reloaded model decodes on its own.

```bash
uv run python gpt_train.py --tokenizer bpe                     # → runs/torch-gpt-bpe1024/
uv run python gpt_train.py --tokenizer bpe --vocab-size 2048
uv run python -m unittest -v test_bpe                          # tokenizer tests
```

Keep `data/`, `runs/`, `adapters/`, `fused/` and `*.pt` out of git. They're ignored.

## Notes

- On a laptop, keep runs short. Long CPU or GPU runs heat the machine.
- Nothing here runs in CI.
