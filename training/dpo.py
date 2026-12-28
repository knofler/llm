"""Stage: preference tuning with DPO, on top of the SFT model.

    uv run python dpo.py                    # runs/torch-gpt-sft/best.pt → runs/torch-gpt-dpo/
    uv run python dpo.py --steps 100        # quick check

SFT taught the format "Q: a line with <word> / A: <one line>", but about half the
answers forget the word. DPO (Direct Preference Optimization) fixes that from
pairs of answers to the same question, one preferred and one not:

    Q: a line with crown
    chosen  : Upon his head, the golden crown of France.      (uses the word)
    rejected: And all the world is but a stage tonight.       (a fine line, no word)

Both answers are real verse lines of the same kind, so the only thing that tells
them apart is the word. No reward model and no sampling during training: DPO
scores each answer by how much more likely the tuned model makes it than a
frozen copy of the SFT model (the reference), and pushes the chosen answer's
score above the rejected one's:

    r(answer) = beta * (log p_model(answer | q) - log p_ref(answer | q))
    loss      = -log sigmoid(r(chosen) - r(rejected))

r(chosen) - r(rejected) is the reward margin. The reference keeps the model
close to SFT: drifting far from it costs reward on both answers at once.

Reports, SFT model vs DPO model, on the same 200 held-out questions sft.py used
(same seed, same one-shot prompt, same sampling):
  - follows format (uses the word, one line of 15–90 chars, stops) and its parts
  - DPO loss, reward margin and reward accuracy on held-out preference pairs
  - plain Shakespeare val loss per char: what the tuning cost in general skill
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import time
from pathlib import Path

import torch
import torch.nn.functional as F

from bpe import tokenizer_from_dict
from gpt_train import Gpt, GptConfig, load_corpus, lr_at, pick_device
from sft import SHOT, WORD, make_pairs, plain_loss, question

HERE = Path(__file__).resolve().parent


def verse_lines(text: str) -> list[str]:
    """The same lines make_pairs draws answers from."""
    out = []
    for line in text.split("\n"):
        line = line.strip()
        if 25 <= len(line) <= 70 and not line.endswith(":") and not line.isupper() and WORD.search(line.lower()):
            out.append(line)
    return out


def stuffed(line: str, word: str, gen: torch.Generator, copies: int | None = None) -> str:
    """The same line with extra copies of the word (1–3, or exactly `copies`) pushed in between its words."""
    parts = line.split(" ")
    for _ in range(copies or 1 + int(torch.randint(3, (1,), generator=gen))):
        parts.insert(int(torch.randint(len(parts) + 1, (1,), generator=gen)), word)
    return " ".join(parts)


def preference_pairs(pairs, lines, gen: torch.Generator, stuff: float = 0.5) -> list[tuple[str, str, str]]:
    """(word, chosen, rejected). chosen is always a real line that uses the word.

    rejected is one of two kinds:
      - a random verse line without the word anywhere (teaches: use the word)
      - with probability `stuff`, chosen with extra copies of the word stuffed in
        (teaches: once, in a real line; saying it again earns nothing)
    Without the second kind, the only lesson is "more of the word is better", and
    the model learns to chant it: "My cause cause cause cause will cause aloud"."""
    out = []
    for word, chosen in pairs:
        if torch.rand(1, generator=gen).item() < stuff:
            out.append((word, chosen, stuffed(chosen, word, gen)))
            continue
        while True:
            rejected = lines[int(torch.randint(len(lines), (1,), generator=gen))]
            if word not in rejected.lower():
                break
        out.append((word, chosen, rejected))
    return out


def judge(word: str, ans: str, stopped: bool) -> str:
    """clean: one line of 15–90 chars that stops and says the word exactly once.
    Otherwise the first thing wrong: runs-on, length, missing, or repeats."""
    if not stopped:
        return "runs-on"
    if not 15 <= len(ans) <= 90:
        return "length"
    hits = len(re.findall(rf"\b{word}\b", ans.lower()))
    return "missing" if hits == 0 else "repeats" if hits > 1 else "clean"


@torch.no_grad()
def sample_answers(model, words, tok, device, k=4, temperature=0.8, max_new=95, batch=96, seed=11):
    """k sampled answers per question, batched. With a char tokenizer every question
    with a word of the same length is the same number of tokens, so questions are
    grouped by length and need no padding. Returns {word: [(answer, stopped), ...]}."""
    model.eval()
    nl = tok.encode("\n")[0]
    gen = torch.Generator().manual_seed(seed)
    groups: dict[int, list[str]] = {}
    for w in words:
        groups.setdefault(len(tok.encode(SHOT + question(w))), []).append(w)
    out: dict[str, list] = {w: [] for w in words}
    for qs in groups.values():
        rows = [w for w in qs for _ in range(k)]
        for i in range(0, len(rows), batch):
            ws = rows[i : i + batch]
            idx = torch.tensor([tok.encode(SHOT + question(w)) for w in ws], device=device)
            start = idx.shape[1]
            done = torch.zeros(len(ws), dtype=torch.bool)
            for _ in range(max_new):
                logits, _ = model(idx[:, -model.cfg.ctx :])
                nxt = torch.multinomial(torch.softmax(logits[:, -1].float().cpu() / temperature, -1), 1, generator=gen)
                done |= nxt[:, 0] == nl
                idx = torch.cat([idx, nxt.to(device)], 1)
                if done.all():
                    break
            for w, row in zip(ws, idx[:, start:].tolist()):
                stopped = nl in row
                out[w].append((tok.decode(row[: row.index(nl)] if stopped else row), stopped))
    model.train()
    return out


def sampled_pairs(model, pairs, tok, device, k=4, cache: Path | None = None, gen=None, tag: str = "", balance=False, once=False, keep_missing=0.0, twice="sampled", triplet=False):
    """On-policy pairs: sample the SFT model k times per question and judge each answer.

    chosen is a clean answer (or the corpus line, when the model never answered
    cleanly). Rejected is an answer the model really gave that failed: either it
    left the word out, or it said it more than once. With balance=True the two
    kinds are cut to equal numbers; in practice that made things worse (dev clean
    fell to 2-6%), so by default every failure is kept.

    once=True is round 2 ("once vs twice"): chosen must be a clean answer the
    model itself sampled (never the corpus line), rejected is its own answer
    that says the word more than once. keep_missing adds clean-vs-missing pairs,
    as a share of the once-vs-twice count, so the model is not pushed to drop
    the word altogether. twice="stuffed" makes the rejected answer the chosen one
    with exactly one more copy of the word: the first copy then cancels out in
    the log-ratio, and the only signal left is "don't say it again".

    triplet=True is round 3: only questions where the model gave all three kinds,
    two pairs each (clean over missing, clean over repeat), listed side by side."""
    first = {}
    for word, line in pairs:  # one question per word: the same word twice would share samples
        first.setdefault(word, line)
    key = {"model": tag, "words": list(first), "k": k}  # resampled if the model or questions change
    if cache and cache.exists() and json.loads(cache.read_text())["key"] == key:
        answers = json.loads(cache.read_text())["answers"]
    else:
        answers = sample_answers(model, list(first), tok, device, k)
        if cache:
            cache.write_text(json.dumps({"key": key, "answers": answers}))
    kinds = {"clean": 0, "missing": 0, "repeats": 0, "length": 0, "runs-on": 0}
    by_fail = {"missing": [], "repeats": []}
    for word, line in first.items():
        by = {}
        for ans, stopped in answers[word]:
            v = judge(word, ans, stopped)
            kinds[v] += 1
            by.setdefault(v, ans)
        if triplet:
            if {"clean", "missing", "repeats"} <= by.keys():
                by_fail["missing"].append((word, by["clean"], by["missing"]))
                by_fail["repeats"].append((word, by["clean"], by["repeats"]))
            continue
        if once:
            if "clean" in by:
                if "missing" in by:
                    by_fail["missing"].append((word, by["clean"], by["missing"]))
                if twice == "stuffed":
                    by_fail["repeats"].append((word, by["clean"], stuffed(by["clean"], word, gen, copies=1)))
                elif "repeats" in by:
                    by_fail["repeats"].append((word, by["clean"], by["repeats"]))
            continue
        for fail in by_fail:
            if fail in by:
                by_fail[fail].append((word, by.get("clean", line), by[fail]))
    if triplet:
        return [pair for two in zip(by_fail["missing"], by_fail["repeats"]) for pair in two], kinds
    if once:
        miss = by_fail["missing"]
        keep = min(len(miss), round(keep_missing * len(by_fail["repeats"])))
        miss = [miss[i] for i in torch.randperm(len(miss), generator=gen)[:keep]] if gen is not None else miss[:keep]
        return by_fail["repeats"] + miss, kinds
    if not balance:
        return by_fail["missing"] + by_fail["repeats"], kinds
    n = min(len(v) for v in by_fail.values())
    out = []
    for v in by_fail.values():
        out += [v[i] for i in torch.randperm(len(v), generator=gen)[:n]] if gen is not None else v[:n]
    return out, kinds


def encode_batch(triples, tok, device):
    """Prompt + answer for chosen and rejected, right-padded. Returns ids, targets
    and a mask of the scored positions (the answer and the newline that ends it).
    Chosen rows come first, then rejected rows."""
    rows = []
    for word, chosen, rejected in triples:
        p = tok.encode(SHOT + question(word))
        rows.append((p, tok.encode(chosen + "\n")))
    for word, chosen, rejected in triples:
        p = tok.encode(SHOT + question(word))
        rows.append((p, tok.encode(rejected + "\n")))
    T = max(len(p) + len(a) for p, a in rows) - 1
    x = torch.zeros(len(rows), T, dtype=torch.long)
    y = torch.zeros(len(rows), T, dtype=torch.long)
    m = torch.zeros(len(rows), T, dtype=torch.bool)
    for i, (p, a) in enumerate(rows):
        s = p + a
        x[i, : len(s) - 1] = torch.tensor(s[:-1])
        y[i, : len(s) - 1] = torch.tensor(s[1:])
        m[i, len(p) - 1 : len(s) - 1] = True  # targets that are answer tokens
    return x.to(device), y.to(device), m.to(device)


def answer_logps(model, x, y, m):
    """Sum of log p(answer token) per row: the log-likelihood of each whole answer."""
    logits, _ = model(x)
    lp = torch.gather(F.log_softmax(logits.float(), -1), 2, y.unsqueeze(-1)).squeeze(-1)
    return (lp * m).sum(-1)


def dpo_loss(pol, ref, beta: float):
    """pol, ref: answer log-likelihoods, chosen half then rejected half."""
    n = len(pol) // 2
    r = beta * (pol - ref)
    margin = r[:n] - r[n:]
    return -F.logsigmoid(margin).mean(), margin, r[:n], r[n:]


@torch.no_grad()
def held_out(model, ref, triples, tok, beta, device, batch=50):
    model.eval()
    loss = margin = acc = rc = rr = 0.0
    chunks = [triples[i : i + batch] for i in range(0, len(triples), batch)]
    for c in chunks:
        x, y, m = encode_batch(c, tok, device)
        l, mg, a, b = dpo_loss(answer_logps(model, x, y, m), answer_logps(ref, x, y, m), beta)
        loss += l.item() * len(c)
        margin += mg.sum().item()
        acc += (mg > 0).sum().item()
        rc += a.sum().item()
        rr += b.sum().item()
    model.train()
    n = len(triples)
    return {"loss": loss / n, "margin": margin / n, "accuracy": acc / n, "chosenReward": rc / n, "rejectedReward": rr / n}


@torch.no_grad()
def grade(model, pairs, tok, device, temperature=0.8, max_new=100, keep=6):
    """sft.follow_rate, the same sampling with the same seed, split into its parts."""
    model.eval()
    nl = tok.encode("\n")[0]
    gen = torch.Generator().manual_seed(7)
    n = {"clean": 0, "follows": 0, "usesWord": 0, "stops": 0, "length": 0, "repeatsWord": 0}
    shown = []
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
        stops = out[-1:] != [-1]
        length = 15 <= len(ans) <= 90
        uses = re.search(rf"\b{word}\b", ans.lower()) is not None
        n["repeatsWord"] += len(re.findall(rf"\b{word}\b", ans.lower())) > 1  # gaming the reward by saying it twice
        n["stops"] += stops
        n["length"] += length
        n["usesWord"] += uses
        n["follows"] += stops and length and uses
        n["clean"] += stops and length and uses and len(re.findall(rf"\b{word}\b", ans.lower())) == 1
        if len(shown) < keep:
            shown.append({"word": word, "answer": ans + ("" if stops else "…"), "ok": judge(word, ans, stops) == "clean"})
    model.train()
    return {k: v / len(pairs) for k, v in n.items()}, shown


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("checkpoint", nargs="?", default=str(HERE / "runs" / "torch-gpt-sft" / "best.pt"))
    ap.add_argument("--out", default=str(HERE / "runs" / "torch-gpt-dpo"))
    ap.add_argument("--steps", type=int, default=400)
    ap.add_argument("--batch", type=int, default=32, help="preference pairs per step")
    ap.add_argument("--lr", type=float, default=1e-5)
    ap.add_argument("--warmup", type=int, default=30)
    ap.add_argument("--beta", type=float, default=0.1)
    ap.add_argument("--pairs", choices=["sampled", "once", "triplet", "corpus"], default="sampled", help="sampled: the model's own answers, clean vs failed; once: round 2, its own clean answer vs its own repeat; triplet: round 3, both of those for the same questions; corpus: real lines only (reward-hacks)")
    ap.add_argument("--nll", type=float, default=0.0, help="weight of an NLL term on the chosen answers (RPO); stops DPO lowering both answers at once")
    ap.add_argument("--twice", choices=["sampled", "stuffed"], default="sampled", help="--pairs once: rejected is the model's own repeat, or its clean answer with one more copy of the word")
    ap.add_argument("--keep-missing", type=float, default=0.0, help="--pairs once: clean-vs-missing pairs to add, as a share of the once-vs-twice pairs")
    ap.add_argument("--questions", type=int, default=8000, help="training questions (deduped to one per word) to sample answers for (--pairs sampled)")
    ap.add_argument("--balance", action="store_true", help="cut missing/repeats pairs to equal numbers (made it worse)")
    ap.add_argument("--k", type=int, default=4, help="answers sampled per question")
    ap.add_argument("--stuff", type=float, default=0.0, help="--pairs corpus: share of rejected answers that are the chosen line with the word stuffed in")
    ap.add_argument("--eval-every", type=int, default=50)
    ap.add_argument("--follow-n", type=int, default=200)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--order-seed", type=int, help="shuffle only the batch order; the questions and samples stay the same")
    ap.add_argument("--device")
    a = ap.parse_args()

    torch.manual_seed(a.seed)
    device = pick_device(a.device)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    saved = torch.load(Path(a.checkpoint).resolve(), map_location="cpu")
    tok_dict = saved.get("tokenizer") or {"kind": "char", "vocab": saved["vocab"]}
    tok = tokenizer_from_dict(tok_dict)
    cfg = GptConfig(**{**saved["cfg"], "dropout": 0.0})  # no dropout: log p must mean the same for model and reference

    text = load_corpus(HERE / "data" / "shakespeare.txt")
    cut = int(0.9 * len(text))
    # Same calls, same order, same seed as sft.py, so the asked questions are identical.
    rng = torch.Generator().manual_seed(a.seed)
    train_pairs, val_pairs = make_pairs(text[:cut], rng, every_word=True), make_pairs(text[cut:], rng)
    stride = max(1, len(val_pairs) // a.follow_n)
    ask = val_pairs[::stride][: a.follow_n]
    dev = val_pairs[stride // 2 :: stride][:100]

    gen = torch.Generator().manual_seed(a.seed + 100)
    model = Gpt(cfg).to(device)
    model.load_state_dict(saved["model"])
    ref = copy.deepcopy(model).eval()
    for p in ref.parameters():
        p.requires_grad_(False)

    held = [val_pairs[i] for i in range(len(val_pairs)) if i % stride not in (0, stride // 2)][:400]  # not asked, not dev
    sampled_kinds = None
    if a.pairs == "corpus":
        train_pref = preference_pairs(train_pairs, verse_lines(text[:cut]), gen, a.stuff)
        val_pref = preference_pairs(held, verse_lines(text[cut:]), gen, a.stuff)
    else:
        t0 = time.time()
        tag, once = f"{a.checkpoint}@{saved['step']}", a.pairs == "once"
        cache = lambda split: HERE / "runs" / f"dpo-samples-{Path(a.checkpoint).parent.name}-k{a.k}-{split}.json"
        train_pref, sampled_kinds = sampled_pairs(model, train_pairs[: a.questions], tok, device, a.k, cache("train"), gen, tag, a.balance, once, a.keep_missing, a.twice, a.pairs == "triplet")
        val_pref, _ = sampled_pairs(model, held, tok, device, a.k, cache("held"), gen, tag, a.balance, once, a.keep_missing, a.twice, a.pairs == "triplet")
        total = sum(sampled_kinds.values())
        print(f"sampled {total:,} base-model answers to {total // a.k:,} questions in {time.time() - t0:.0f}s: " + ", ".join(f"{k} {v / total:.0%}" for k, v in sampled_kinds.items()))

    print(f"device {device} · base {Path(a.checkpoint).relative_to(HERE) if Path(a.checkpoint).is_relative_to(HERE) else a.checkpoint} step {saved['step']} · beta {a.beta} · lr {a.lr}")
    print(f"preference pairs: train {len(train_pref):,} · held-out {len(val_pref):,}")
    for w, c, r in train_pref[:2]:
        print(f'  "{w}"\n    chosen  : {c}\n    rejected: {r}')
    plain_val = torch.tensor(tok.encode(text[cut:]))

    t0 = time.time()
    base = {"plainLoss": plain_loss(model, plain_val, cfg.ctx, device), "pref": held_out(model, ref, val_pref, tok, a.beta, device)}
    base["grade"], base["answers"] = grade(model, ask, tok, device)
    # Pick the checkpoint by clean answers (follows the format AND says the word
    # exactly once), not by follow rate: follow rate alone rewards chanting the word.
    base_dev = grade(model, dev, tok, device)[0]["clean"]
    print(f"base   clean {base['grade']['clean']:.0%} · follows {base['grade']['follows']:.0%} (uses word {base['grade']['usesWord']:.0%}, says it twice {base['grade']['repeatsWord']:.0%}, stops {base['grade']['stops']:.0%}) · plain {base['plainLoss']:.3f}/char · margin 0 (model = reference) · dev clean {base_dev:.0%}  ({time.time() - t0:.0f}s)")

    decay = [p for p in model.parameters() if p.dim() >= 2]
    no_decay = [p for p in model.parameters() if p.dim() < 2]
    opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.0}, {"params": no_decay, "weight_decay": 0.0}], lr=a.lr, betas=(0.9, 0.99))
    best_file = out / "best.pt"
    best = {"step": 0, "devClean": base_dev}
    torch.save({"cfg": {**saved["cfg"]}, "tokenizer": tok_dict, "step": 0, "model": model.state_dict()}, best_file)
    evals, log = [], []
    order_gen = gen if a.order_seed is None else torch.Generator().manual_seed(a.order_seed)
    group = 2 if a.pairs == "triplet" else 1  # a question's two pairs stay in one batch
    order = (torch.randperm(len(train_pref) // group, generator=order_gen)[:, None] * group + torch.arange(group)).flatten()
    t0 = time.time()
    for step in range(1, a.steps + 1):
        for g in opt.param_groups:
            g["lr"] = lr_at(step, a.steps, a.lr, a.warmup)
        i = ((step - 1) * a.batch) % len(train_pref)
        chunk = [train_pref[j] for j in order[i : i + a.batch]]
        x, y, m = encode_batch(chunk, tok, device)
        with torch.no_grad():
            ref_lp = answer_logps(ref, x, y, m)
        pol_lp = answer_logps(model, x, y, m)
        loss, margin, _, _ = dpo_loss(pol_lp, ref_lp, a.beta)
        if a.nll:  # RPO: also keep the chosen answers likely (per char), so DPO can't win by making the word itself unlikely
            n = len(chunk)
            loss = loss + a.nll * (-(pol_lp[:n] / m[:n].sum(-1)).mean())
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        log.append((loss.item(), margin.mean().item(), (margin > 0).float().mean().item()))
        if step % a.eval_every == 0 or step == a.steps:
            recent = log[-a.eval_every :]
            pref = held_out(model, ref, val_pref, tok, a.beta, device)
            pl = plain_loss(model, plain_val, cfg.ctx, device)
            dg = grade(model, dev, tok, device)[0]
            df = dg["clean"]
            is_best = df > best["devClean"]
            if is_best:
                best = {"step": step, "devClean": df}
                torch.save({"cfg": {**saved["cfg"]}, "tokenizer": tok_dict, "step": step, "model": model.state_dict()}, best_file)
            evals.append({"step": step, "trainLoss": round(sum(r[0] for r in recent) / len(recent), 4), "trainMargin": round(sum(r[1] for r in recent) / len(recent), 4),
                          "heldOut": {k: round(v, 4) for k, v in pref.items()}, "plainLoss": round(pl, 4), "devClean": df, "devFollow": dg["follows"]})
            print(f"step {step:4d}  train loss {evals[-1]['trainLoss']:.3f} margin {evals[-1]['trainMargin']:+.2f}  held-out loss {pref['loss']:.3f} margin {pref['margin']:+.2f} acc {pref['accuracy']:.0%}  plain {pl:.3f}  dev clean {df:.0%} follows {dg['follows']:.0%}{'  *best' if is_best else ''}  ({time.time() - t0:.0f}s)", flush=True)
    seconds = time.time() - t0
    # The last step too, not just the dev-picked one: dev is only 100 questions,
    # so this shows where the run was actually heading.
    model.eval()
    last = {"step": a.steps, "plainLoss": plain_loss(model, plain_val, cfg.ctx, device)}
    last["grade"] = grade(model, ask, tok, device)[0]
    g = last["grade"]
    print(f"last   clean {g['clean']:.0%} · follows {g['follows']:.0%} (uses word {g['usesWord']:.0%}, says it twice {g['repeatsWord']:.0%}) · plain {last['plainLoss']:.3f}/char  (step {a.steps})")

    back = torch.load(best_file, map_location="cpu")
    tuned_model = Gpt(GptConfig(**{**back["cfg"], "dropout": 0.0})).to(device)
    tuned_model.load_state_dict(back["model"])
    tuned = {"step": back["step"], "plainLoss": plain_loss(tuned_model, plain_val, cfg.ctx, device), "pref": held_out(tuned_model, ref, val_pref, tok, a.beta, device)}
    tuned["grade"], tuned["answers"] = grade(tuned_model, ask, tok, device)
    print(f"dpo    clean {tuned['grade']['clean']:.0%} · follows {tuned['grade']['follows']:.0%} (uses word {tuned['grade']['usesWord']:.0%}, says it twice {tuned['grade']['repeatsWord']:.0%}, stops {tuned['grade']['stops']:.0%}) · plain {tuned['plainLoss']:.3f}/char · held-out pref acc {tuned['pref']['accuracy']:.0%} margin {tuned['pref']['margin']:+.2f}  (best step {back['step']})")
    for b, t in zip(base["answers"], tuned["answers"]):
        print(f'  "{t["word"]}"\n    base : {"✓" if b["ok"] else "✗"} {b["answer"]}\n    tuned: {"✓" if t["ok"] else "✗"} {t["answer"]}')

    rnd = lambda d: {k: (rnd(v) if isinstance(v, dict) else round(v, 4) if isinstance(v, float) else v) for k, v in d.items()}
    report = {"base": {"checkpoint": str(Path(a.checkpoint).resolve().relative_to(HERE)), "step": saved["step"], **rnd(base)}, "tuned": rnd(tuned), "last": rnd(last), "baseDevClean": base_dev,
              "pairs": {"train": len(train_pref), "heldOut": len(val_pref), "asked": len(ask)},
              "pairsFrom": a.pairs, "orderSeed": a.order_seed, "balance": a.balance, "keepMissing": a.keep_missing, "nll": a.nll, "twice": a.twice, "sampledKinds": sampled_kinds, "k": a.k, "steps": a.steps, "batch": a.batch, "lr": a.lr, "beta": a.beta, "stuff": a.stuff, "seconds": round(seconds, 1), "device": device, "evals": evals}
    (out / "summary.json").write_text(json.dumps(report, indent=1) + "\n")
    print(f"{seconds:.0f}s of tuning · summary → {out / 'summary.json'}")


if __name__ == "__main__":
    main()
