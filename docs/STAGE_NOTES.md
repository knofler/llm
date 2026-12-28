# Stage notes

Where each stage stands, updated from the work merged to `test`. Last updated 2026-12-28 (engine status checked by running the stage tests; earlier work is kept below).

The engine rule still holds: everything in `crates/engine` is written by hand by the project owner. Stage status below separates the **lesson** (website, both tracks) from the **engine** (hand-written Rust).

## Status

| Stage | Plain name | Lesson (adults + kids) | Engine (Rust) |
|---|---|---|---|
| 1 | Letter-to-number book | live | `tokenizer` scaffold: `todo!()` stubs plus one ignored target test. Not yet hand-written |
| 2 | "What comes next" tally + dice roll | live (2026-11-26) | `bigram` scaffold: `todo!()` stubs plus one ignored target test (2026-11-30). Tally and sampler still to be hand-written |
| 3 | Wrongness score + nudging | live (v0.4.0, 2026-11-27) | scaffold and ignored target test (2026-12-28). Not yet hand-written |
| 4 | Letter map | live (v0.5.0, 2026-11-27) | scaffold and ignored target test (2026-12-28). Not yet hand-written |
| 5 | Who listens to whom | live (v0.6.0, 2026-11-27) | scaffold and ignored target test (2026-12-28). Not yet hand-written |
| 6 | Stack it, practise, let it write | live (v0.7.0, 2026-11-27) | scaffold and ignored target test (2026-12-28). Not yet hand-written |
| 7 | Pack it into a file | live (v0.8.0, 2026-11-27) | scaffold and ignored target test (2026-12-28). Not yet hand-written |

All seven lessons are published. No engine commits landed in this period (`crates/engine` is untouched since the stage 2 scaffold). The next engine work is stage 1: make the tokenizer test pass, by hand (run `./learn`).

## This period's changes (2026-12-05 to 2026-12-16)

### Local training sandbox (`training/`, outside the course)
Still optional and git-ignored venv, nothing runs in CI. The sandbox now goes past pretraining: it fine-tunes the char model, then nudges it with preferences. Details are in `training/README.md`.
- **KV cache in the numpy GPT (#50):** the prompt is read once and each step feeds one token. Sampling 240 tokens from the q8_0 char model runs 110 against 34 tokens/s with the same text out. Learned positions mean a full window must be re-read, so past the 256-token window it falls back to full passes. Test: incremental logits match a full pass to 1e-5.
- **SFT stage (#51):** `sft.py` teaches the char model a "Q: a line with <word> / A: one line using it" format, with loss masked to the answer characters and 25% of each batch rehearsing plain text. On 200 held-out questions the model follows the format 0% to 52%. Answer loss 1.540 to 1.346 per character, plain val 1.470 to 1.491. The checkpoint is picked by follow rate on dev questions, not by loss (the lowest-loss step followed 35%, a later one 52%). About 4 min on MPS.
- **Rotary positions and a sliding cache (#52):** `--pos rope` rotates q and k instead of learning position vectors. Best val 1.4602 against 1.4643 for learned positions, so a small gain at this size. Because rope has no learned position table, the cache can slide past the window by dropping the oldest entry. 600-token generation runs 93.8 against 30.2 tokens/s, and the sliding cache scores 1.2562 against 1.2563 for a fresh re-read.
- **DPO on the SFT model (#53):** preference pairs sampled from the model itself, a frozen SFT reference, beta 0.1. Held-out DPO loss 0.693 to 0.642, preference accuracy 67%. Uses the target word 52% to 64%, but also says it twice 14% to 27%, and the clean-answer rate stayed flat (38% to 36%). Building pairs from corpus lines instead produced reward hacking: 88% repeats. Both results are written up in the README.
- **DPO round 2 (#54):** pairs of a clean answer against the model's own repeat (or the clean line plus one stuffed copy of the word), with an optional chosen-answer NLL term (RPO). Repeats fall 27% to 12% and clean stays flat (36% to 34%, within noise). Once-vs-twice pairs on their own collapse word use. The README has a table of runs a to f. 31 tests pass across the sandbox.

How this connects to the course: this is still the sandbox, not a stage. It is the material for a possible lesson on how a model gets from "predicts letters" to "follows a request", but no lesson exists and no new word is added to the word ladder.

### Site
- Top bar fix for phones (#55): on a 390px-wide screen the nav labels wrapped ("Give it a brain" over three lines) and the bar scrolled sideways. Controls are now single-line and the nav wraps to its own row. An e2e check at 390x844 and 844x390 asserts every control is one line, inside the viewport, with no sideways scroll. No copy, URL or colour changes.

## Earlier changes (2026-11-26 to 2026-12-04)

### Training lab (`/lab`, adults)
- An 8-step in-browser training lab: a tiny next-letter model trains live with hand-written backprop, and each step changes one thing (2026-11-30).
- A ninth step, "Train a tiny transformer": hand-written reverse-mode autograd and a decoder-only transformer (pre-LN causal attention, GELU MLP, AdamW with warmup and cosine decay). Ten `node:test` tests cover shapes, the causal mask, finite-difference gradient checks and checkpoint round-trips, and run in the CI Web job.
- A Docker `train` profile (2g / 2 CPU, not part of the default stack) runs the same pipeline end to end. Recorded run: train loss 3.312 → 0.804, best val 1.434, perplexity 4.20, 28,032 parameters, 71 s.
- Stage pages gained back / next navigation. On phones the top-bar Lab link is hidden so the Adults/Kids switch fits at 390px; phones reach the lab from stage 7's Next link and the home card.

### Local training sandbox (`training/`, outside the course)
Optional, git-ignored venv, nothing runs in CI. Details are in `training/README.md`.
- **Torch GPT on MPS:** the lab transformer rebuilt in PyTorch at about 400 times the size (10.8M parameters, Tiny Shakespeare). 3000 steps in about 17 min on an M5 Pro. Train 4.369 → 0.906, best val 1.464 at step 2000. The best-val checkpoint is reloaded and re-scored, and the run fails on a mismatch.
- **Byte-level BPE from scratch:** merges learned on the train split only, GPT-2-style word-edge chunking. Vocab 1024 gives 2.26 characters per token. Loss per token is not comparable across tokenizers, so evals report val loss per character. BPE best was 1.512 at step 750 against 1.464 for characters. It overfits about 2.7 times sooner (411k train tokens against 1.0M).
- **Export, writers and readers from scratch:** safetensors and GGUF v3 (f32, f16, Q8_0), plus a numpy-only forward pass. Sizes for the char model: 43.2 MB, 43.2 MB, 21.7 MB, 11.6 MB. Max logit difference against torch is 1.8e-5; Q8_0 moved val per character by less than 1e-4. The official safetensors and llama.cpp readers decode the files bit for bit. The architecture is a custom `llmlab-gpt`, so llama.cpp can read but not run it.

How this connects to the course: stage 6 ("let it write") and stage 7 ("pack it into a file") are the lessons this sandbox backs with a bigger, real run. The sandbox is not a stage and adds no new word to the word ladder.

### Site, SEO and infrastructure
- Brain panel is a bottom sheet, never a popover. The iOS status bar is reserved in the PWA, with a per-track theme colour. The top bar is pinned on iPhone.
- SEO: public sitemap and robots, 1200x630 OG images, JSON-LD, IndexNow. The link-back footer and JSON-LD creator are normalised, and the entity graph links to the Blue Grey Boxes organisation and the founder.
- Bring-your-own-key brain and plain-English word tutor, and optional Auth.js v5 Auth0 sign-in (env-gated).
- Deploy: deny-by-default Vercel gate, and prod builds are skipped for merges that only touch AI, docs, state, logs, `.claude`, `.github` or markdown.
- A separate `build` service means `next build` can no longer overwrite the dev server's output.

## Open items
- Stages 3 to 7: stubs and one ignored target test each are in place (2026-12-28); run `./learn`.
- Stage 1 engine: hand-write the tokenizer.
- Stage 2 engine: hand-write the tally and sampler.
- Decide whether the training sandbox gets a lesson of its own or stays a lab appendix. It now covers pretraining, export, KV cache, rope, SFT and DPO, so the case for a lesson is stronger.
- DPO: the clean-answer rate has not moved in two rounds (38% to 34-36%). Next idea is to fix the pair construction, not the loss.
