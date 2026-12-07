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

### Export: safetensors and GGUF, run with numpy only (`export.py`, `weights.py`, `npgpt.py`)

A `.pt` checkpoint is a Python pickle. Only Python can read it, and loading one can run code. `export.py` writes the best checkpoint into plain-byte formats, with both writers built from scratch in `weights.py`:

| File | What it is | Char model size |
|---|---|---|
| `model.safetensors` | float32, with the config and tokenizer in the header | 43.2 MB |
| `model-f32.gguf` | GGUF v3 (the llama.cpp format), float32 | 43.2 MB |
| `model-f16.gguf` | half precision | 21.7 MB |
| `model-q8_0.gguf` | Q8_0: each block of 32 weights → one f16 scale + 32 int8s | 11.6 MB |

`npgpt.py` is the whole forward pass in plain numpy: embeddings, causal attention, GELU MLP and layer norms, with no torch. `export.py` uses it to prove each file still holds the same model:

- **Exact round trip.** The safetensors and f32 GGUF files give back exactly the checkpoint's numbers.
- **Logits match torch.** numpy's logits match torch's to within 1e-3. The measured difference is 1.8e-5.
- **Loss is unchanged.** Val loss per character, scored from each file over 32 fixed val windows, stays within 1e-4 of torch for f32 and within 0.01 for f16 and q8_0. In practice q8_0 moved it by less than 1e-4 on both models.

It writes `export.json` next to the checkpoint.

```bash
uv run python export.py                                    # runs/torch-gpt/best.pt → files + export.json
uv run python export.py runs/torch-gpt-bpe1024/best.pt
uv run python npgpt.py runs/torch-gpt/model-q8_0.gguf --prompt "JULIET:" --n 200   # KV cache on: ~110 tokens/s on CPU
uv run python -m unittest -v test_weights
```

**KV cache.** By default `npgpt.py` reads the prompt once, keeps every layer's keys and values, and then feeds one new token per step. Without a cache (`--no-cache`), every step re-reads the whole window.

Both paths give the same text for the same seed, and a test checks this. For 240 tokens from `ROMEO:` on the q8_0 char model, the cache gives about 110 tokens/s, against 34 without it, a 3.2× speed-up.

Positions are learned (`wpe`), so once the 256-token window is full, every token's position shifts and the window has to be re-read. From then on, each step is a full pass. That's why a 600-token run gains much less: 33 against 26 tokens/s. Models with rotary positions don't have this limit.

### Rotary positions (RoPE): `--pos rope`

`--pos rope` drops the learned position table (`wpe`). Instead, each query and key is rotated by an angle that grows with its position: pair `i` of a head turns by `position × 10000^(-2i/D)`, using the rotate-half layout. The dot product of a rotated query and key then depends only on how far apart the two tokens are, not on where they sit. So a key stored in the cache never goes stale.

```bash
uv run python gpt_train.py --pos rope        # → runs/torch-gpt-rope/
uv run python export.py runs/torch-gpt-rope/best.pt
uv run python npgpt.py runs/torch-gpt-rope/model-q8_0.gguf --prompt "JULIET:" --n 600
```

`pos` is saved in the checkpoint, the safetensors header and the GGUF metadata (`llmlab-gpt.pos`), so `npgpt.py` picks the right path on its own. Old files without it load as `learned`.

**Sliding cache.** Once the 256-token window is full, `npgpt.py` drops the oldest cached entry and feeds the next token at its true position. Inside the window this is exactly a full pass, and a test checks it. Past the window it isn't quite a fresh re-read: deeper layers' stored keys still carry a little of the tokens that were dropped. Layer 1 alone matches a fresh re-read exactly, and a test checks that too.

Same settings, same data, 3000 steps on an M5 Pro (MPS), char tokenizer:

| | learned `wpe` | rotary |
|---|---|---|
| params | 10,795,776 | 10,697,472 |
| val loss at step 250 / 500 | 2.083 / 1.739 | 1.781 / 1.589 |
| best val loss (step) | 1.4643 (2000) | **1.4602 (1500)** |
| tokens/s, 240 tokens, cache on / off | 108.7 / 34.8 | 100.3 / 27.0 |
| tokens/s, 600 tokens, cache on / off | 30.2 / 18.5 | **93.8** / 20.5 |
| past-window loss/char, fresh re-read | 1.293 | 1.256 |
| past-window loss/char, sliding cache | (not possible) | 1.256 |

The numpy timings are for the f32 safetensors file on the CPU. The past-window rows score 768 val characters read beyond the 256 window.

- Rotary learns much faster early on, and reaches a slightly better best 500 steps sooner. Both models overfit after their best step.
- At 600 tokens the cache stays useful: 93.8 against 30.2 tokens/s, 3.1 times faster.
- The sliding cache costs nothing measurable here: 1.2562 against 1.2563 for a fresh re-read of every window.

The files also open with the official readers: `safetensors.numpy.load_file`, and llama.cpp's `gguf.GGUFReader` with `gguf.quants.dequantize`. Both decode them bit for bit. The GGUF architecture is a custom `llmlab-gpt`, so llama.cpp itself can read the file but can't run it. `npgpt.py` is the engine.

### Fine-tuning to follow a format (SFT): `sft.py`

A pretrained model continues text. Supervised fine-tuning (SFT) teaches it to answer. `sft.py` takes the char model and teaches it a tiny chat format, built from the corpus itself:

```
Q: a line with crown
A: Upon his head, the golden crown of France.
```

The answer must be one line, 15 to 90 characters, that uses the named word, and then it must stop. Pretraining never saw `Q:` or `A:`.

- **Loss mask.** Only the answer characters, plus the newline that ends the answer, are scored. Every other target is set to `-100`, which `cross_entropy` skips. The question is context to read, not text to learn to write. That mask is the difference between SFT and more pretraining.
- **Every word, shuffled.** Each training line is paired with each of its words (49k pairs). With one fixed word per line, the model memorised the lines and ignored the question.
- **Rehearsal (`--mix 0.25`).** A quarter of each batch is plain corpus text, so the tuning doesn't wipe out what pretraining taught.
- **Pick by the skill, not the loss.** The checkpoint is chosen by the follow rate on 100 dev questions. In testing, the lowest-loss step followed the format only 35% of the time, against 52% for a slightly later step.

Results on 200 held-out questions, built from val-split lines, with one worked example in every prompt for both models:

| | follows format | answer loss / char | plain val loss / char |
|---|---|---|---|
| base model | 0% | 1.540 | 1.470 |
| after SFT (1000 steps, lr 1e-3) | **52%** | 1.346 | 1.491 |

The run takes about 4 minutes on an M5 Pro (MPS) and peaks at 0.64 GB of host RAM. Two settings mattered most: at lr 3e-4 the follow rate stalled at 14%, and without rehearsal the plain loss rose to 1.58. The tuned `best.pt` exports and runs with `export.py` and `npgpt.py` like any other checkpoint.

```bash
uv run python sft.py                         # runs/torch-gpt/best.pt → runs/torch-gpt-sft/ (best.pt, summary.json)
uv run python sft.py --lr 3e-4 --mix 0       # the slower, more forgetful settings, for comparison
uv run python -m unittest -v test_sft
```

Keep `data/`, `runs/`, `adapters/`, `fused/` and `*.pt` out of git. They're ignored. Exported files live in `runs/`.

## Notes

- On a laptop, keep runs short. Long CPU or GPU runs heat the machine.
- Nothing here runs in CI.
