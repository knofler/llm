"""Byte-level BPE (byte-pair encoding), written from scratch.

The char model's letter book has one entry per character. BPE starts from the
256 possible bytes and repeatedly glues the most common neighbouring pair into
a new token ("t"+"h" → "th", then "th"+"e" → "the", …) until the book has
`vocab_size` entries. Common words become one token, rare ones stay in pieces,
and any text at all can still be written because the 256 bytes are always there.

Like GPT-2, text is first cut into chunks (words with their leading space,
numbers, punctuation runs, whitespace) and merges never cross a chunk edge.

    tok = BpeTokenizer.train(text, vocab_size=1024)
    ids = tok.encode("ROMEO:\\nGood morrow")
    tok.decode(ids)  # round-trips exactly
"""

from __future__ import annotations

import re
from collections import Counter

CHUNK = re.compile(r"'(?:[sdmt]|ll|ve|re)| ?[A-Za-z]+| ?[0-9]+| ?[^\sA-Za-z0-9]+|\s+(?!\S)|\s+")


def _merge(seq: tuple[int, ...], pair: tuple[int, int], new: int) -> tuple[int, ...]:
    out, i = [], 0
    while i < len(seq):
        if i + 1 < len(seq) and seq[i] == pair[0] and seq[i + 1] == pair[1]:
            out.append(new)
            i += 2
        else:
            out.append(seq[i])
            i += 1
    return tuple(out)


class BpeTokenizer:
    kind = "bpe"

    def __init__(self, merges: list[tuple[int, int]]):
        self.merges = merges
        self.rank = {p: i for i, p in enumerate(merges)}
        self.bytes = [bytes([b]) for b in range(256)]
        for a, b in merges:
            self.bytes.append(self.bytes[a] + self.bytes[b])
        self.cache: dict[str, list[int]] = {}

    @property
    def vocab_size(self) -> int:
        return len(self.bytes)

    @classmethod
    def train(cls, text: str, vocab_size: int, verbose: bool = False) -> "BpeTokenizer":
        if vocab_size < 256:
            raise ValueError("vocab_size must be at least 256 (the bytes)")
        words = Counter(tuple(c.encode("utf-8")) for c in CHUNK.findall(text))
        merges: list[tuple[int, int]] = []
        for new in range(256, vocab_size):
            pairs: Counter = Counter()
            for w, n in words.items():
                for p in zip(w, w[1:]):
                    pairs[p] += n
            if not pairs:
                break
            best = max(pairs, key=lambda p: (pairs[p], -p[0], -p[1]))  # ties broken deterministically
            merges.append(best)
            words = Counter({(_merge(w, best, new) if len(w) > 1 else w): n for w, n in words.items()})
            if verbose and (new - 255) % 128 == 0:
                tok = cls(merges)
                print(f"  merge {new - 255:4d}: {tok.bytes[new]!r} (seen {pairs[best]:,}x)")
        return cls(merges)

    def _encode_chunk(self, chunk: str) -> list[int]:
        hit = self.cache.get(chunk)
        if hit is not None:
            return hit
        seq = tuple(chunk.encode("utf-8"))
        while len(seq) > 1:
            pair = min(zip(seq, seq[1:]), key=lambda p: self.rank.get(p, 1 << 30))
            if pair not in self.rank:
                break
            seq = _merge(seq, pair, 256 + self.rank[pair])
        self.cache[chunk] = out = list(seq)
        return out

    def encode(self, text: str) -> list[int]:
        return [i for c in CHUNK.findall(text) for i in self._encode_chunk(c)]

    def decode(self, ids) -> str:
        return b"".join(self.bytes[i] for i in ids).decode("utf-8", errors="replace")

    def piece(self, i: int) -> str:
        return self.bytes[i].decode("utf-8", errors="replace")

    def to_dict(self) -> dict:
        return {"kind": self.kind, "merges": [list(p) for p in self.merges]}

    @classmethod
    def from_dict(cls, d: dict) -> "BpeTokenizer":
        return cls([tuple(p) for p in d["merges"]])


class CharTokenizer:
    """One token per distinct character: the lab's letter-to-number book."""

    kind = "char"

    def __init__(self, vocab: list[str]):
        self.vocab = vocab
        self.stoi = {c: i for i, c in enumerate(vocab)}

    @property
    def vocab_size(self) -> int:
        return len(self.vocab)

    @classmethod
    def train(cls, text: str) -> "CharTokenizer":
        return cls(sorted(set(text)))

    def encode(self, s: str) -> list[int]:
        return [self.stoi[c] for c in s]

    def decode(self, ids) -> str:
        return "".join(self.vocab[i] for i in ids)

    def piece(self, i: int) -> str:
        return self.vocab[i]

    def to_dict(self) -> dict:
        return {"kind": self.kind, "vocab": self.vocab}

    @classmethod
    def from_dict(cls, d: dict) -> "CharTokenizer":
        return cls(d["vocab"])


def tokenizer_from_dict(d: dict):
    return {"char": CharTokenizer, "bpe": BpeTokenizer}[d["kind"]].from_dict(d)
