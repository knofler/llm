"""Stage: supervised fine-tuning (SFT). Teach the pretrained char model to follow
a tiny chat format instead of just continuing text.

    uv run python sft.py                    # runs/torch-gpt/best.pt → runs/torch-gpt-sft/
    uv run python sft.py --steps 200        # quick check

The task, built from the corpus itself (no new data):

    Q: a line with crown
    A: Upon his head, the golden crown of France.

The question names a word; the answer must be one verse line that uses it, then
stop. The model has to copy the word out of the question and build a line around
it. Pretraining never saw "Q:" or "A:".

Loss mask: only the answer characters (and the newline that ends the answer) are
scored. The question is context, not something to learn to write. That one idea
is the whole difference between SFT and more pretraining.

Lines from the training split make the training pairs; lines from the val split
make held-out pairs, so the scores are on lines the model never trained on.

Reports, base model vs tuned (both get one worked example in the prompt, so the
base model has a fair chance to copy the pattern from context):
  - answer loss per char on held-out pairs (masked, fixed windows)
  - follows-format rate: answer uses the word, is one line of 15–90 chars, stops
  - plain Shakespeare val loss per char: how much general skill the tuning cost
"""

from __future__ import annotations

import argparse
import json
import math
import re
import time
from pathlib import Path

import torch

from bpe import tokenizer_from_dict
from gpt_train import Gpt, GptConfig, batch_of, load_corpus, lr_at, pick_device

HERE = Path(__file__).resolve().parent
WORD = re.compile(r"[a-z]{5,}")
SHOT = 'Q: a line with night\nA: Good night, good night! parting is such sweet sorrow\n\n'


def make_pairs(text: str, rng: torch.Generator, every_word: bool = False) -> list[tuple[str, str]]:
    """Every verse line of 25–70 chars that holds a word of 5+ letters → (word, line).

    every_word: one pair per word instead of one random word per line. The same
    line then answers several different questions, so the model can't just
    memorise lines; it has to read the question. Pairs are shuffled so copies of
    a line never sit next to each other in a window."""
    pairs = []
    for line in text.split("\n"):
        line = line.strip()
        if not 25 <= len(line) <= 70 or line.endswith(":") or line.isupper():
            continue
        words = WORD.findall(line.lower())
        if every_word:
            pairs += [(w, line) for w in dict.fromkeys(words)]
        elif words:
            pairs.append((words[int(torch.randint(len(words), (1,), generator=rng))], line))
    if every_word:
        pairs = [pairs[i] for i in torch.randperm(len(pairs), generator=rng)]
    return pairs


def question(word: str) -> str:
    return f'Q: a line with {word}\nA: '


def stream(pairs, tok) -> tuple[torch.Tensor, torch.Tensor]:
    """All pairs end to end, plus a mask: 1 where a character is part of an answer."""
    ids, mask = [], []
    for word, line in pairs:
        q, a = tok.encode(question(word)), tok.encode(line + "\n")
        sep = tok.encode("\n")
        ids += q + a + sep
        mask += [0] * len(q) + [1] * len(a) + [0] * len(sep)
    return torch.tensor(ids), torch.tensor(mask, dtype=torch.bool)


def masked_batch(ids, mask, batch, ctx, gen, device):
    ix = torch.randint(len(ids) - ctx - 1, (batch,), generator=gen)
    x = torch.stack([ids[i : i + ctx] for i in ix])
    y = torch.stack([ids[i + 1 : i + 1 + ctx] for i in ix])
    m = torch.stack([mask[i + 1 : i + 1 + ctx] for i in ix])
    y = torch.where(m, y, torch.full_like(y, -100))  # -100 = cross_entropy's "don't score"
    return x.to(device), y.to(device)


@torch.no_grad()
def answer_loss(model, ids, mask, ctx, device, batches=20, batch=32):
    model.eval()
    gen = torch.Generator().manual_seed(1234)
    out = sum(model(*masked_batch(ids, mask, batch, ctx, gen, device))[1].item() for _ in range(batches)) / batches
    model.train()
    return out


@torch.no_grad()
def plain_loss(model, data, ctx, device, batches=20, batch=32):
    model.eval()
    gen = torch.Generator().manual_seed(1234)
    out = sum(model(*batch_of(data, batch, ctx, gen, device))[1].item() for _ in range(batches)) / batches
    model.train()
    return out


@torch.no_grad()
def follow_rate(model, pairs, tok, device, temperature=0.8, max_new=100):
    """Ask each held-out question; check the answer uses the word, is one line, and stops."""
    model.eval()
    nl = tok.encode("\n")[0]
    gen = torch.Generator().manual_seed(7)
    ok, shown = 0, []
    for word, _ in pairs:
        idx = torch.tensor([tok.encode(SHOT + question(word))], device=device)
        out = []
        for _ in range(max_new):
            logits, _ = model(idx[:, -model.cfg.ctx :])
            nxt = torch.multinomial(torch.softmax(logits[0, -1].float().cpu() / temperature, -1), 1, generator=gen)
            if nxt.item() == nl:
                break
            out.append(nxt.item())
            idx = torch.cat([idx, nxt.view(1, 1).to(device)], 1)
        else:
            out.append(-1)  # never stopped
        ans = tok.decode([t for t in out if t >= 0])
        good = out[-1:] != [-1] and 15 <= len(ans) <= 90 and re.search(rf"\b{word}\b", ans.lower()) is not None
        ok += good
        if len(shown) < 6:
            shown.append({"word": word, "answer": ans + ("…" if out[-1:] == [-1] else ""), "ok": good})
    model.train()
    return ok / len(pairs), shown


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("checkpoint", nargs="?", default=str(HERE / "runs" / "torch-gpt" / "best.pt"))
    ap.add_argument("--out", default=str(HERE / "runs" / "torch-gpt-sft"))
    ap.add_argument("--steps", type=int, default=1000)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--warmup", type=int, default=50)
    ap.add_argument("--dropout", type=float, default=0.1)
    ap.add_argument("--mix", type=float, default=0.25, help="share of each batch that is plain corpus text (all chars scored), against forgetting")
    ap.add_argument("--one-word", action="store_true", help="one random word per training line (memorises; for comparison)")
    ap.add_argument("--eval-every", type=int, default=250)
    ap.add_argument("--follow-n", type=int, default=200, help="held-out questions asked for the follow rate")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--device")
    a = ap.parse_args()

    torch.manual_seed(a.seed)
    device = pick_device(a.device)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    saved = torch.load(Path(a.checkpoint).resolve(), map_location="cpu")
    tok_dict = saved.get("tokenizer") or {"kind": "char", "vocab": saved["vocab"]}
    tok = tokenizer_from_dict(tok_dict)
    cfg = GptConfig(**{**saved["cfg"], "dropout": a.dropout})

    def fresh():
        m = Gpt(cfg).to(device)
        m.load_state_dict(saved["model"])
        return m

    text = load_corpus(HERE / "data" / "shakespeare.txt")
    cut = int(0.9 * len(text))
    rng = torch.Generator().manual_seed(a.seed)
    train_pairs, val_pairs = make_pairs(text[:cut], rng, every_word=not a.one_word), make_pairs(text[cut:], rng)
    tr_ids, tr_mask = stream(train_pairs, tok)
    va_ids, va_mask = stream(val_pairs, tok)
    plain_train, plain_val = torch.tensor(tok.encode(text[:cut])), torch.tensor(tok.encode(text[cut:]))
    n_plain = round(a.batch * a.mix)
    stride = max(1, len(val_pairs) // a.follow_n)
    ask = val_pairs[::stride][: a.follow_n]  # reported at the end
    dev = val_pairs[stride // 2 :: stride][:100]  # different held-out questions, used only to pick the checkpoint
    cpt = len(text[cut:]) / len(plain_val)  # 1.0 for char; kept so a BPE base reads right too

    print(f"device {device} · base {Path(a.checkpoint).name} step {saved['step']} · {tok_dict['kind']} vocab {cfg.vocab}")
    print(f"pairs: train {len(train_pairs):,} · held-out {len(val_pairs):,} · answer chars scored {int(tr_mask.sum()):,} of {len(tr_ids):,}")

    model = fresh()
    t0 = time.time()
    base = {"answerLoss": answer_loss(model, va_ids, va_mask, cfg.ctx, device), "plainLoss": plain_loss(model, plain_val, cfg.ctx, device)}
    base["followRate"], base["answers"] = follow_rate(model, ask, tok, device)
    print(f"base   answer {base['answerLoss'] / cpt:.3f}/char · plain {base['plainLoss'] / cpt:.3f}/char · follows format {base['followRate']:.0%}  ({time.time() - t0:.0f}s)")

    decay = [p for p in model.parameters() if p.dim() >= 2]
    no_decay = [p for p in model.parameters() if p.dim() < 2]
    opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.1}, {"params": no_decay, "weight_decay": 0.0}], lr=a.lr, betas=(0.9, 0.99))
    gen = torch.Generator().manual_seed(a.seed)
    best_file = out / "best.pt"
    # Pick the checkpoint by the skill we want (follow rate on dev questions), not
    # by answer loss: in testing, the lowest-loss step followed the format 35% of
    # the time and a slightly later one 52%. Loss is a proxy; measure the thing.
    best, evals, train_loss = {"step": 0, "devFollow": follow_rate(model, dev, tok, device)[0]}, [], []
    torch.save({"cfg": {**saved["cfg"]}, "tokenizer": tok_dict, "step": 0, "model": model.state_dict()}, best_file)
    t0 = time.time()
    for step in range(1, a.steps + 1):
        for g in opt.param_groups:
            g["lr"] = lr_at(step, a.steps, a.lr, a.warmup)
        x, y = masked_batch(tr_ids, tr_mask, a.batch - n_plain, cfg.ctx, gen, device)
        if n_plain:  # rehearse plain text so pretraining skill isn't overwritten
            px, py = batch_of(plain_train, n_plain, cfg.ctx, gen, device)
            x, y = torch.cat([x, px]), torch.cat([y, py])
        _, loss = model(x, y)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        train_loss.append(round(loss.item(), 4))
        if step % a.eval_every == 0 or step == a.steps:
            al, pl = answer_loss(model, va_ids, va_mask, cfg.ctx, device), plain_loss(model, plain_val, cfg.ctx, device)
            df = follow_rate(model, dev, tok, device)[0]
            is_best = df > best["devFollow"]
            if is_best:
                best = {"step": step, "devFollow": df, "answerLoss": al}
                torch.save({"cfg": {**saved["cfg"]}, "tokenizer": tok_dict, "step": step, "model": model.state_dict()}, best_file)
            evals.append({"step": step, "train": round(sum(train_loss[-a.eval_every:]) / len(train_loss[-a.eval_every:]), 4), "answerLoss": round(al, 4), "plainLoss": round(pl, 4), "devFollow": df})
            print(f"step {step:4d}  train {evals[-1]['train']:.3f}  held-out answer {al:.3f}  plain {pl:.3f}  dev follows {df:.0%}{'  *best' if is_best else ''}  ({time.time() - t0:.0f}s)", flush=True)
    seconds = time.time() - t0

    # reload the best checkpoint from disk and score it fresh
    back = torch.load(best_file, map_location="cpu")
    tuned_model = Gpt(GptConfig(**back["cfg"])).to(device)
    tuned_model.load_state_dict(back["model"])
    tuned = {"step": back["step"], "answerLoss": answer_loss(tuned_model, va_ids, va_mask, cfg.ctx, device), "plainLoss": plain_loss(tuned_model, plain_val, cfg.ctx, device)}
    if "answerLoss" in best and abs(tuned["answerLoss"] - best["answerLoss"]) > 0.02:  # eval mode both times; small slack for MPS
        raise SystemExit(f"reloaded best scores {tuned['answerLoss']:.4f}, expected {best['answerLoss']:.4f}")
    tuned["followRate"], tuned["answers"] = follow_rate(tuned_model, ask, tok, device)
    print(f"tuned  answer {tuned['answerLoss'] / cpt:.3f}/char · plain {tuned['plainLoss'] / cpt:.3f}/char · follows format {tuned['followRate']:.0%}  (best step {back['step']})")
    for b, t in zip(base["answers"], tuned["answers"]):
        print(f'  "{t["word"]}"\n    base : {"✓" if b["ok"] else "✗"} {b["answer"]}\n    tuned: {"✓" if t["ok"] else "✗"} {t["answer"]}')

    report = {"base": {"checkpoint": str(Path(a.checkpoint).resolve().relative_to(HERE)), "step": saved["step"], **{k: (round(v, 4) if isinstance(v, float) else v) for k, v in base.items()}},
              "tuned": {k: (round(v, 4) if isinstance(v, float) else v) for k, v in tuned.items()},
              "pairs": {"train": len(train_pairs), "heldOut": len(val_pairs), "asked": len(ask)},
              "steps": a.steps, "batch": a.batch, "mix": a.mix, "everyWord": not a.one_word, "lr": a.lr, "seconds": round(seconds, 1), "device": device, "evals": evals, "shot": SHOT}
    (out / "summary.json").write_text(json.dumps(report, indent=1) + "\n")
    print(f"{seconds:.0f}s of tuning · summary → {out / 'summary.json'}")


if __name__ == "__main__":
    main()
