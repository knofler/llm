# Stage notes

Where each stage stands, updated from the work merged to `test`. Last updated 2026-12-05 (covers 2026-11-26 to 2026-12-04).

The engine rule still holds: everything in `crates/engine` is written by hand by the project owner. Stage status below separates the **lesson** (website, both tracks) from the **engine** (hand-written Rust).

## Status

| Stage | Plain name | Lesson (adults + kids) | Engine (Rust) |
|---|---|---|---|
| 1 | Letter-to-number book | live | `tokenizer` module in place |
| 2 | "What comes next" tally + dice roll | live (2026-11-26) | `bigram` scaffold: `todo!()` stubs plus one ignored target test (2026-11-30). Tally and sampler still to be hand-written |
| 3 | Wrongness score + nudging | live (v0.4.0, 2026-11-27) | not started |
| 4 | Letter map | live (v0.5.0, 2026-11-27) | not started |
| 5 | Who listens to whom | live (v0.6.0, 2026-11-27) | not started |
| 6 | Stack it, practise, let it write | live (v0.7.0, 2026-11-27) | not started |
| 7 | Pack it into a file | live (v0.8.0, 2026-11-27) | not started |

All seven lessons are published. The next engine work is stage 2: make `cargo test -- --ignored` pass for the bigram tally and sampler, by hand.

## This week's changes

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
- Stage 2 engine: hand-write the tally and sampler.
- Stages 3 to 7 engine modules: no scaffold yet.
- Decide whether the training sandbox gets a lesson of its own or stays a lab appendix.
