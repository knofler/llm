"""Stage: scale up. The lab's tiny transformer, rebuilt in PyTorch and trained
on the Mac GPU (MPS) on a real corpus.

Same pipeline as apps/web/scripts/train.ts, about 400x bigger:
  tokenizer → dataset → model + train loop → best-val checkpoint → reload
  from disk → re-score → samples → summary JSON.

    ./setup.sh                                   # once
    uv run python gpt_train.py                   # default run (~10.8M params)
    uv run python gpt_train.py --steps 200       # quick check
    uv run python gpt_train.py --device cpu      # no GPU
    uv run python gpt_train.py --tokenizer bpe   # byte-level BPE (bpe.py), vocab 1024
    uv run python gpt_train.py --pos rope        # rotary positions instead of learned slots

Corpus: Tiny Shakespeare (public domain, ~1.1M chars), downloaded to
data/shakespeare.txt on first run. Outputs go to runs/torch-gpt/ (gitignored):
best.pt, last.pt, summary.json.
"""

from __future__ import annotations

import argparse
import json
import math
import time
import urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path

import torch
import torch.nn as nn
import torch.nn.functional as F

from bpe import BpeTokenizer, CharTokenizer, tokenizer_from_dict

HERE = Path(__file__).resolve().parent
CORPUS_URL = "https://raw.githubusercontent.com/karpathy/char-rnn/master/data/tinyshakespeare/input.txt"


# ── 1. tokenizer: char or byte-level BPE, see bpe.py ─────────────────────────


# ── 2. dataset ───────────────────────────────────────────────────────────────
def load_corpus(path: Path) -> str:
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(CORPUS_URL, path)
    return path.read_text(encoding="utf-8")


def batch_of(data: torch.Tensor, batch: int, ctx: int, gen: torch.Generator, device: str):
    ix = torch.randint(len(data) - ctx - 1, (batch,), generator=gen)
    x = torch.stack([data[i : i + ctx] for i in ix])
    y = torch.stack([data[i + 1 : i + 1 + ctx] for i in ix])  # targets: shifted by one
    return x.to(device), y.to(device)


# ── 3. model: pre-LN GPT, same shape as the lab's gpt.ts ─────────────────────
@dataclass
class GptConfig:
    vocab: int
    ctx: int = 256
    dim: int = 384
    heads: int = 6
    layers: int = 6
    dropout: float = 0.2
    pos: str = "learned"  # "learned": one trained vector per slot (wpe); "rope": rotate q and k by position


def rope_angles(positions, head_dim: int, base: float = 10000.0):
    """cos and sin for rotary positions, shape (T, head_dim // 2).

    Each pair of numbers in a query or key is turned by an angle of
    position * base^(-2i/head_dim): fast turns for the first pairs, slow for
    the last. The dot product of a query at m with a key at n then depends
    only on m - n, so a key never has to change once it is written."""
    inv = base ** (-torch.arange(0, head_dim, 2, dtype=torch.float32, device=positions.device) / head_dim)
    ang = positions.float()[:, None] * inv[None, :]
    return ang.cos(), ang.sin()


def rope(x, cos, sin):
    """Rotate (B, H, T, D): the first half of each head pairs with the second half."""
    a, b = x.chunk(2, dim=-1)
    return torch.cat([a * cos - b * sin, a * sin + b * cos], dim=-1)


class Attention(nn.Module):
    def __init__(self, c: GptConfig):
        super().__init__()
        self.heads = c.heads
        self.qkv = nn.Linear(c.dim, 3 * c.dim)
        self.out = nn.Linear(c.dim, c.dim)
        self.drop = c.dropout

    def forward(self, x, angles=None):
        B, T, C = x.shape
        q, k, v = self.qkv(x).split(C, dim=2)
        q, k, v = (t.view(B, T, self.heads, C // self.heads).transpose(1, 2) for t in (q, k, v))
        if angles is not None:
            q, k = rope(q, *angles), rope(k, *angles)
        # causal mask: no position may look at the future
        y = F.scaled_dot_product_attention(q, k, v, is_causal=True, dropout_p=self.drop if self.training else 0.0)
        return self.out(y.transpose(1, 2).contiguous().view(B, T, C))


class Block(nn.Module):
    def __init__(self, c: GptConfig):
        super().__init__()
        self.ln1 = nn.LayerNorm(c.dim)
        self.attn = Attention(c)
        self.ln2 = nn.LayerNorm(c.dim)
        self.mlp = nn.Sequential(nn.Linear(c.dim, 4 * c.dim), nn.GELU(), nn.Linear(4 * c.dim, c.dim), nn.Dropout(c.dropout))
        self.drop = nn.Dropout(c.dropout)

    def forward(self, x, angles=None):
        x = x + self.drop(self.attn(self.ln1(x), angles))
        return x + self.mlp(self.ln2(x))


class Gpt(nn.Module):
    def __init__(self, c: GptConfig):
        super().__init__()
        self.cfg = c
        self.wte = nn.Embedding(c.vocab, c.dim)
        if c.pos == "learned":
            self.wpe = nn.Embedding(c.ctx, c.dim)
        elif c.pos != "rope":
            raise ValueError(f"pos must be learned or rope, not {c.pos!r}")
        self.drop = nn.Dropout(c.dropout)
        self.blocks = nn.ModuleList(Block(c) for _ in range(c.layers))
        self.lnf = nn.LayerNorm(c.dim)
        self.head = nn.Linear(c.dim, c.vocab, bias=False)
        self.apply(self._init)

    @staticmethod
    def _init(m):
        if isinstance(m, (nn.Linear, nn.Embedding)):
            nn.init.normal_(m.weight, std=0.02)
        if isinstance(m, nn.Linear) and m.bias is not None:
            nn.init.zeros_(m.bias)

    def forward(self, idx, targets=None):
        B, T = idx.shape
        if T > self.cfg.ctx:
            raise ValueError(f"context {T} > {self.cfg.ctx}")
        pos = torch.arange(T, device=idx.device)
        x = self.wte(idx)
        angles = None
        if self.cfg.pos == "learned":
            x = x + self.wpe(pos)
        else:
            angles = rope_angles(pos, self.cfg.dim // self.cfg.heads)
        x = self.drop(x)
        for b in self.blocks:
            x = b(x, angles)
        logits = self.head(self.lnf(x))
        loss = None if targets is None else F.cross_entropy(logits.view(-1, logits.size(-1)), targets.view(-1))
        return logits, loss

    @torch.no_grad()
    def generate(self, idx, n: int, temperature: float = 0.8, gen: torch.Generator | None = None):
        for _ in range(n):
            logits, _ = self(idx[:, -self.cfg.ctx :])
            probs = F.softmax(logits[:, -1] / temperature, dim=-1)
            nxt = torch.multinomial(probs.cpu(), 1, generator=gen).to(idx.device)
            idx = torch.cat([idx, nxt], dim=1)
        return idx


def lr_at(step: int, steps: int, lr: float, warmup: int) -> float:
    if step < warmup:
        return lr * (step + 1) / warmup
    p = (step - warmup) / max(1, steps - warmup)
    return lr * (0.1 + 0.9 * 0.5 * (1 + math.cos(math.pi * p)))  # cosine down to 10%


@torch.no_grad()
def evaluate(model: Gpt, splits: dict, batches: int, batch: int, device: str, seed: int = 1234) -> dict:
    model.eval()
    out = {}
    for name, data in splits.items():
        gen = torch.Generator().manual_seed(seed)  # same windows every eval: comparable numbers
        losses = [model(*batch_of(data, batch, model.cfg.ctx, gen, device))[1].item() for _ in range(batches)]
        out[name] = sum(losses) / len(losses)
    model.train()
    return out


def pick_device(want: str | None) -> str:
    if want:
        return want
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--tokenizer", choices=["char", "bpe"], default="char")
    ap.add_argument("--vocab-size", type=int, default=1024, help="BPE only: bytes + merges")
    ap.add_argument("--steps", type=int, default=3000)
    ap.add_argument("--batch", type=int, default=64)
    ap.add_argument("--ctx", type=int, default=256)
    ap.add_argument("--dim", type=int, default=384)
    ap.add_argument("--heads", type=int, default=6)
    ap.add_argument("--layers", type=int, default=6)
    ap.add_argument("--dropout", type=float, default=0.2)
    ap.add_argument("--pos", choices=["learned", "rope"], default="learned", help="position scheme: learned slots or rotary")
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--warmup", type=int, default=100)
    ap.add_argument("--eval-every", type=int, default=250)
    ap.add_argument("--eval-batches", type=int, default=20)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--device")
    ap.add_argument("--out")
    a = ap.parse_args()

    torch.manual_seed(a.seed)
    device = pick_device(a.device)
    name = "torch-gpt" if a.tokenizer == "char" else f"torch-gpt-bpe{a.vocab_size}"
    out = Path(a.out or HERE / "runs" / (name if a.pos == "learned" else f"{name}-{a.pos}"))
    out.mkdir(parents=True, exist_ok=True)

    # 1. tokenizer, fitted on the training text only  2. dataset: 90/10 split by characters, then encoded
    text = load_corpus(HERE / "data" / "shakespeare.txt")
    cut = int(0.9 * len(text))
    raw = {"train": text[:cut], "val": text[cut:]}
    t_tok = time.time()
    tok = CharTokenizer.train(text) if a.tokenizer == "char" else BpeTokenizer.train(raw["train"], a.vocab_size)
    splits = {k: torch.tensor(tok.encode(v), dtype=torch.long) for k, v in raw.items()}
    t_tok = time.time() - t_tok
    # A token loss can't be compared across tokenizers; loss per character can.
    chars_per_token = {k: len(raw[k]) / len(splits[k]) for k in splits}
    per_char = lambda loss, k="val": loss / chars_per_token[k]

    # 3. model
    cfg = GptConfig(vocab=tok.vocab_size, ctx=a.ctx, dim=a.dim, heads=a.heads, layers=a.layers, dropout=a.dropout, pos=a.pos)
    model = Gpt(cfg).to(device)
    params = sum(p.numel() for p in model.parameters())
    decay = [p for p in model.parameters() if p.dim() >= 2]
    no_decay = [p for p in model.parameters() if p.dim() < 2]
    opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.1}, {"params": no_decay, "weight_decay": 0.0}], lr=a.lr, betas=(0.9, 0.99))

    print(f"device {device} · torch {torch.__version__}")
    print(f"corpus {len(text):,} chars · {tok.kind} tokenizer, vocab {cfg.vocab} ({t_tok:.0f}s) · {chars_per_token['val']:.2f} chars/token")
    print(f"train {len(splits['train']):,} / val {len(splits['val']):,} tokens · a window of {cfg.ctx} tokens ≈ {cfg.ctx * chars_per_token['val']:.0f} chars")
    print(f"model {params:,} parameters · ctx {cfg.ctx} · dim {cfg.dim} · {cfg.heads} heads · {cfg.layers} layers")
    print(f"start loss should be ln({cfg.vocab}) = {math.log(cfg.vocab):.3f}")

    prompt = "ROMEO:\n"
    sgen = lambda s: torch.Generator().manual_seed(s)

    def sample(m, seed=7, n=200):
        idx = torch.tensor([tok.encode(prompt)], device=device)
        m.eval()
        s = tok.decode(m.generate(idx, n, 0.8, sgen(seed))[0].tolist())
        m.train()
        return s

    ckpt = lambda step: {"cfg": asdict(cfg), "tokenizer": tok.to_dict(), "step": step, "model": model.state_dict()}
    best_file, last_file = out / "best.pt", out / "last.pt"

    gen = torch.Generator().manual_seed(a.seed)
    train_loss, evals, samples = [], [], [{"step": 0, "text": sample(model)}]
    best = {"step": 0, "val": float("inf")}
    marks = {a.steps // 10, a.steps // 2}
    t0 = time.time()
    for step in range(a.steps + 1):
        if step % a.eval_every == 0 or step == a.steps:
            e = evaluate(model, splits, a.eval_batches, a.batch, device)
            is_best = e["val"] < best["val"]
            if is_best:
                best = {"step": step, "val": e["val"]}
                torch.save(ckpt(step), best_file)
            evals.append({"step": step, "train": round(e["train"], 4), "val": round(e["val"], 4), "valPerChar": round(per_char(e["val"]), 4)})
            print(f"step {step:5d}  train {e['train']:.3f}  val {e['val']:.3f}  (val/char {per_char(e['val']):.3f}){'  *best' if is_best else ''}  ({time.time() - t0:.0f}s)", flush=True)
        if step == a.steps:
            break
        if step in marks:
            samples.append({"step": step, "text": sample(model)})
        for g in opt.param_groups:
            g["lr"] = lr_at(step, a.steps, a.lr, a.warmup)
        _, loss = model(*batch_of(splits["train"], a.batch, cfg.ctx, gen, device))
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        train_loss.append(round(loss.item(), 4))
    seconds = time.time() - t0
    samples.append({"step": a.steps, "text": sample(model)})

    # 4. checkpoint
    torch.save(ckpt(a.steps), last_file)

    # 5. reload the best checkpoint from disk, re-score and sample with it
    saved = torch.load(best_file, map_location=device)
    reloaded = Gpt(GptConfig(**saved["cfg"])).to(device)
    reloaded.load_state_dict(saved["model"])
    tok = tokenizer_from_dict(saved["tokenizer"])  # the checkpoint carries its own letter book
    final = evaluate(reloaded, splits, a.eval_batches, a.batch, device)
    if abs(final["val"] - best["val"]) > 1e-3:
        raise SystemExit(f"reloaded checkpoint scores {final['val']}, expected {best['val']}")
    best_sample = sample(reloaded, seed=11, n=400)

    peak = torch.mps.driver_allocated_memory() if device == "mps" else None
    summary = {
        "cfg": asdict(cfg),
        "train": {k: getattr(a, k) for k in ("steps", "batch", "lr", "warmup", "eval_every", "eval_batches", "seed")},
        "params": params,
        "corpus": {"name": "tiny-shakespeare", "chars": len(text)},
        "tokenizer": {"kind": tok.kind, "vocab": cfg.vocab, "charsPerToken": {k: round(v, 4) for k, v in chars_per_token.items()}, "seconds": round(t_tok, 1)},
        "tokens": {"train": len(splits["train"]), "val": len(splits["val"])},
        "start": round(math.log(cfg.vocab), 4),
        "loss": train_loss,
        "evals": evals,
        "last": evals[-1],
        "best": {"step": best["step"], "train": round(final["train"], 4), "val": round(final["val"], 4), "perplexity": round(math.exp(final["val"]), 3), "valPerChar": round(per_char(final["val"]), 4), "charPerplexity": round(math.exp(per_char(final["val"])), 3), "sample": best_sample},
        "samples": samples,
        "checkpoint": {"bytes": best_file.stat().st_size, "reloaded": True},
        "seconds": round(seconds),
        "stepsPerSecond": round(a.steps / seconds, 2),
        "gpuMemoryBytes": peak,
        "runtime": f"torch {torch.__version__} on {device}",
    }
    (out / "summary.json").write_text(json.dumps(summary) + "\n")

    first, last = evals[0], evals[-1]
    print(f"\ndone in {seconds:.0f}s ({a.steps / seconds:.1f} steps/s)")
    print(f"train loss {first['train']:.3f} → {last['train']:.3f}   val loss {first['val']:.3f} → best {final['val']:.3f} at step {best['step']} (last {last['val']:.3f})   val perplexity {math.exp(final['val']):.2f}")
    print(f"per character: val loss {per_char(final['val']):.3f} · perplexity {math.exp(per_char(final['val'])):.2f}  (comparable across tokenizers)")
    print(f"best checkpoint {best_file} ({best_file.stat().st_size / 1e6:.1f} MB) reloaded from disk and re-scored identically")
    print(f"--- best checkpoint writes ---\n{best_sample}\n---")
    for s in samples:
        print(f"step {s['step']:5d}: {s['text'][:120]!r}")
    print(f"summary → {out / 'summary.json'}")


if __name__ == "__main__":
    main()
