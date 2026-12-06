"""The GPT forward pass in plain numpy: no torch, no GPU, about 60 lines of maths.

Loads an exported model (.safetensors or .gguf from export.py) and writes text.
This is the proof that the weights stand on their own: the file plus this
script is the whole model.

    uv run python npgpt.py runs/torch-gpt/model-q8_0.gguf
    uv run python npgpt.py runs/torch-gpt-bpe1024/model.safetensors --prompt "JULIET:" --n 300
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np

from bpe import tokenizer_from_dict
from weights import read_gguf, read_safetensors

ARCH = "llmlab-gpt"


def erf(x: np.ndarray) -> np.ndarray:
    # Abramowitz & Stegun 7.1.26: max error 1.5e-7, plenty for float32.
    s = np.sign(x)
    x = np.abs(x)
    t = 1.0 / (1.0 + 0.3275911 * x)
    y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * np.exp(-x * x)
    return s * y


def gelu(x):  # torch's nn.GELU default: the exact erf form
    return 0.5 * x * (1.0 + erf(x / np.sqrt(2.0)))


def layer_norm(x, w, b, eps=1e-5):
    mu = x.mean(-1, keepdims=True)
    var = ((x - mu) ** 2).mean(-1, keepdims=True)
    return (x - mu) / np.sqrt(var + eps) * w + b


def softmax(x, axis=-1):
    e = np.exp(x - x.max(axis, keepdims=True))
    return e / e.sum(axis, keepdims=True)


class NpGpt:
    def __init__(self, w: dict[str, np.ndarray], cfg: dict, tokenizer: dict):
        self.w = {k: np.asarray(v, dtype=np.float32) for k, v in w.items()}
        self.cfg = cfg
        self.tok = tokenizer_from_dict(tokenizer)

    @classmethod
    def load(cls, path: str | Path) -> "NpGpt":
        path = Path(path)
        if path.suffix == ".gguf":
            w, meta = read_gguf(path)
            cfg = {k: meta[f"{ARCH}.{k}"] for k in ("vocab", "ctx", "dim", "heads", "layers")}
            return cls(w, cfg, json.loads(meta["tokenizer.llmlab.json"]))
        w, meta = read_safetensors(path)
        return cls(w, json.loads(meta["cfg"]), json.loads(meta["tokenizer"]))

    def lin(self, x, name, bias=True):
        y = x @ self.w[f"{name}.weight"].T  # torch stores Linear weights as (out, in)
        return y + self.w[f"{name}.bias"] if bias else y

    def forward(self, idx: np.ndarray, cache: list | None = None) -> np.ndarray:
        """idx (B, T) token ids → logits (B, T, vocab).

        cache: pass a list (empty to start) to keep each layer's keys and values.
        The next call then sends only the NEW tokens: they attend to everything
        stored, and nothing earlier is recomputed. That is the KV cache.
        """
        B, T = idx.shape
        C, H = self.cfg["dim"], self.cfg["heads"]
        w = self.w
        start = cache[0][0].shape[2] if cache else 0  # tokens already seen
        if start + T > self.cfg["ctx"]:
            raise ValueError(f"context {start + T} > {self.cfg['ctx']}")
        x = w["wte.weight"][idx] + w["wpe.weight"][start : start + T]
        # query t sits at position start+t and may only see keys at or before it
        future = np.arange(start + T)[None, :] > (start + np.arange(T))[:, None]
        for i in range(self.cfg["layers"]):
            p = f"blocks.{i}"
            h = layer_norm(x, w[f"{p}.ln1.weight"], w[f"{p}.ln1.bias"])
            q, k, v = np.split(self.lin(h, f"{p}.attn.qkv"), 3, axis=-1)
            q, k, v = (t.reshape(B, T, H, C // H).transpose(0, 2, 1, 3) for t in (q, k, v))
            if cache is not None:
                if i < len(cache):
                    k = np.concatenate([cache[i][0], k], axis=2)
                    v = np.concatenate([cache[i][1], v], axis=2)
                    cache[i] = (k, v)
                else:
                    cache.append((k, v))
            att = q @ k.transpose(0, 1, 3, 2) / np.sqrt(C // H)
            att = softmax(np.where(future, -np.inf, att))  # no peeking at later tokens
            y = (att @ v).transpose(0, 2, 1, 3).reshape(B, T, C)
            x = x + self.lin(y, f"{p}.attn.out")
            h = layer_norm(x, w[f"{p}.ln2.weight"], w[f"{p}.ln2.bias"])
            x = x + self.lin(gelu(self.lin(h, f"{p}.mlp.0")), f"{p}.mlp.2")
        return self.lin(layer_norm(x, w["lnf.weight"], w["lnf.bias"]), "head", bias=False)

    def loss(self, idx: np.ndarray, targets: np.ndarray) -> float:
        logits = self.forward(idx)
        logits = logits - logits.max(-1, keepdims=True)
        logp = logits - np.log(np.exp(logits).sum(-1, keepdims=True))
        return float(-np.take_along_axis(logp, targets[..., None], -1).mean())

    def generate(self, prompt: str, n: int = 200, temperature: float = 0.8, seed: int = 7, kv_cache: bool = True) -> str:
        """With kv_cache the prompt is read once, then each step feeds one token.
        Positions are learned (wpe), so once the window is full every token's
        position shifts and the window has to be re-read: from there on, each
        step falls back to a full pass, exactly what kv_cache=False does throughout.
        Both paths give the same text for the same seed."""
        rng = np.random.default_rng(seed)
        ids = self.tok.encode(prompt)
        ctx, cache, fed = self.cfg["ctx"], [], 0
        for _ in range(n):
            if kv_cache and fed and len(ids) <= ctx:
                logits = self.forward(np.array([ids[fed:]]), cache)[0, -1]
            else:
                cache = []
                logits = self.forward(np.array([ids[-ctx:]]), cache if kv_cache else None)[0, -1]
            fed = len(ids)
            ids.append(int(rng.choice(len(logits), p=softmax(logits.astype(np.float64) / temperature))))
        return self.tok.decode(ids)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("model", help=".safetensors or .gguf written by export.py")
    ap.add_argument("--prompt", default="ROMEO:\n")
    ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--temperature", type=float, default=0.8)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--no-cache", action="store_true", help="re-read the whole window every step (slow)")
    a = ap.parse_args()
    m = NpGpt.load(a.model)
    t0 = time.time()
    print(m.generate(a.prompt.replace("\\n", "\n"), a.n, a.temperature, a.seed, kv_cache=not a.no_cache))
    print(f"--- {a.n} tokens in {time.time() - t0:.1f}s ({a.n / (time.time() - t0):.0f} tokens/s, kv cache {'off' if a.no_cache else 'on'})")


if __name__ == "__main__":
    main()
