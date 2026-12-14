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

### Preference tuning (DPO): `dpo.py`

SFT shows the model good answers. Direct Preference Optimization (DPO) shows it pairs: for the same question, a **chosen** answer that uses the word and a **rejected** one that doesn't. `dpo.py` starts from the SFT `best.pt` and keeps a frozen copy of it as the **reference**. For each answer, it sums the log-probability of the answer characters plus the closing newline, using the same mask as SFT.

```
reward  r = beta · (log p_model(answer) − log p_ref(answer))      beta = 0.1
loss      = −log σ(r_chosen − r_rejected)                          reward margin = r_chosen − r_rejected
```

At step 0 the model is the reference, so every reward is 0 and the loss is ln 2 = 0.693. No reward model and no RL loop are needed: the pairs and the frozen reference are the whole method. Dropout is 0, so the two models give the same log-probability for the same text.

**Grading.** The SFT "follows" check only asked whether the word appears. DPO found a cheap way to pass it. So `grade()` also reports **clean**: one line, 15–90 characters, it stops, and the word appears *exactly once* as a whole word. Checkpoints are picked by clean rate on 100 dev questions, not by loss.

**What went wrong first.** Every run below has 400–600 steps, batch 32, and the same 200 held-out questions.

| pairs | lr | uses word | says it twice | clean | plain loss | pref acc / margin |
|---|---|---|---|---|---|---|
| SFT model (no DPO) | – | 52% | 14% | 38% | 1.491 | – |
| corpus lines vs random lines | 2e-5 | 91% | **88%** | – | 1.602 | 85% / +1.44 |
| same, half the rejects "stuffed" with extra copies | 2e-5 | 84% (dev) | – | 20% (dev) | 1.649 | 82% / +2.30 |
| answers sampled from the SFT model | 2e-5 | 87–91% (dev) | – | 9–13% (dev) | 1.669 | 67% / +0.75 |
| sampled, "missing" and "repeats" cut to equal counts | 1e-5 | 2–6% (dev) | – | 2–6% (dev) | 1.504 | 61% / +0.20 |
| **sampled, all failures kept (final)** | **1e-5** | **64%** | 27% | 36% | 1.495 | 67% / +0.13 |

- **Reward hacking.** With corpus pairs, the preference metrics looked great: 85% accuracy and a +1.44 margin. But 88% of answers said the word two or more times. The only gap between chosen and rejected was "has the word", so the model learned that more of the word is better and chanted it. "Stuffed" negatives (the chosen line with extra copies added) didn't fix it. The pairs were still off-policy, so the model learned to tell apart sentences it would never write.
- **On-policy pairs.** `--pairs sampled` asks the SFT model each training question 4 times, at temperature 0.8, and judges each answer. Chosen is a clean answer, or the real corpus line when no answer was clean. Rejected is an answer the model really gave that failed. This is the default.
- **Overfitting.** On only ~4k pairs at lr 2e-5, train loss fell to 0.05 while held-out loss climbed back toward ln 2. lr 1e-5 for 400 steps stops before that point.
- **Balancing made it worse.** Most failures are "missing" (59%) rather than "repeats" (10%). Cutting the two kinds to equal counts sounded like a fix, but dev clean collapsed. It's left behind `--balance` as a negative result.

**Final run** (sampled pairs, lr 1e-5, 400 steps, best step 300, about 7 min of sampling plus 3.5 min of tuning on an M5 Pro): train DPO loss 0.693 → 0.559 and held-out 0.693 → 0.642. Held-out preference accuracy is 67%, with reward margin +0.13 (chosen −0.10, rejected −0.23). The plain-text loss barely moved (1.491 → 1.495).

The honest reading: DPO raised how often the model uses the word from 52% to 64%. But much of that gain went into saying it twice (14% → 27%), so clean answers stayed flat (38% → 36%; an earlier run of the same recipe hit 42%, and 200 questions is a noisy sample). A preference signal of "has the word" vs "doesn't" is exactly as precise as the pairs that carry it. To get clean answers, the pairs have to prefer *once* over *twice* without teaching the model to avoid the word.

#### Round 2: "once" vs "twice" (`--pairs once`)

Round 2 starts from the round-1 model (`runs/torch-gpt-dpo/best.pt`) and samples it 8 times on 3,250 questions (about 15 min, cached in `runs/`). In those samples, 38% of answers were clean, 37% missed the word, and 25% said it twice. `--pairs once` only builds a pair where the model *did* give a clean answer, so chosen is always the model's own clean line. Rejected is one of these:

- its own "says it twice" answer (the default, `--twice sampled`), or
- its clean answer with **one extra copy** of the word pushed in (`--twice stuffed`). Then the first copy appears in both answers and cancels in the log-ratio, so the only thing left to learn is "don't say it again".

`--keep-missing 0.5` also keeps clean-vs-missing pairs, up to half as many as the repeat pairs. `--nll 1.0` adds the chosen answer's per-char NLL to the loss (the RPO trick), so DPO can't win just by making the word itself unlikely.

| run | flags | pairs (train / held) | dev clean (base 46%) | clean | says it twice | uses word | plain loss |
|---|---|---|---|---|---|---|---|
| round 1 (start) | – | – | – | 36% | 27% | 64% | 1.495 |
| a | `--pairs once` | 2,437 / 213 | 0–3% | – | – | – | 1.542 |
| b | + `--keep-missing 0.5` | 3,655 / 319 | 7–13% | – | – | – | – |
| c | a + `--nll 1.0` | 2,437 / 213 | 17–33% | – | – | – | – |
| **d** | **b + `--nll 1.0`** | **3,655 / 319** | **49% (step 100)** | **34%** | **12%** | **47%** | **1.501** |
| e | d + `--twice stuffed` | 4,599 / 415 | 28–38% | 36%* | 32%* | 68%* | 1.584* |
| f | b + `--twice stuffed` | 4,599 / 415 | 33–40% | 40%* | 22%* | 62%* | 1.607* |

\* last step (400), not dev-picked. Runs a, b, c, e and f never beat the base on dev, so their dev-picked "best" is step 0 itself. The last-step line is printed so you can see where a run was heading.

- **Why once-vs-twice alone collapsed (runs a, b).** The word appears in both answers, but twice in the rejected one. The cheapest way to widen the margin is to make the word less likely *everywhere*, and that also kills the chosen answer. Held-out accuracy looked great (81%, margin +0.81) while dev clean fell to 0–3%. It's reward hacking in the other direction: round 1 chanted the word, run a dropped it.
- **RPO helps; stuffed rejects sharpen the signal but don't lift clean.** The NLL term stopped the collapse (c, d). Stuffed rejects learned the contrast cleanly (84–87% held-out accuracy, margin +1.3 to +1.9), but clean rate stayed within noise of round 1, and the plain-text loss rose to about 1.6.
- **Result:** run d (copied to `runs/torch-gpt-dpo2/`) cut "says it twice" from 27% to 12%, but it also used the word less (64% → 47%), so clean stayed flat (36% → 34%). Repeats went down; clean did not go up. On 200 questions one standard error is about ±3.4 points, so no round-2 run clearly beats round 1 on clean answers. The likely ceiling is the model: a 10.8M char-level model writes a clean line with a given word about 4 times in 10, and preference tuning reshuffles *which* failure it makes more than it raises that rate.

```bash
uv run python dpo.py runs/torch-gpt-dpo/best.pt --pairs once --k 8 --keep-missing 0.5 --nll 1.0 --out runs/torch-gpt-dpo2   # run d
uv run python dpo.py runs/torch-gpt-dpo/best.pt --pairs once --k 8 --twice stuffed --keep-missing 0.5 --out runs/dpo2-f        # run f
```

```bash
uv run python dpo.py                       # runs/torch-gpt-sft/best.pt → runs/torch-gpt-dpo/ (best.pt, summary.json)
uv run python dpo.py --pairs corpus        # the reward-hacking version, for comparison
uv run python -m unittest -v test_dpo
```

Keep `data/`, `runs/`, `adapters/`, `fused/` and `*.pt` out of git. They're ignored. Exported files live in `runs/`.

## Notes

- On a laptop, keep runs short. Long CPU or GPU runs heat the machine.
- Nothing here runs in CI.
