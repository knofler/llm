"""Tests for the weight files and the numpy forward pass.
Run: cd training && uv run python -m unittest -v test_weights"""

import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import torch

from bpe import BpeTokenizer
from gpt_train import Gpt, GptConfig
from npgpt import NpGpt
from weights import dequantize_q8_0, quantize_q8_0, read_gguf, read_safetensors, write_gguf, write_safetensors

RNG = np.random.default_rng(0)
TENSORS = {"m": RNG.standard_normal((8, 64)).astype(np.float32), "b": RNG.standard_normal(5).astype(np.float32)}


class Files(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())

    def test_safetensors_round_trip_and_metadata(self):
        write_safetensors(self.dir / "a.safetensors", TENSORS, {"cfg": "{}"})
        back, meta = read_safetensors(self.dir / "a.safetensors")
        self.assertEqual(meta, {"cfg": "{}"})
        for k, v in TENSORS.items():
            np.testing.assert_array_equal(back[k], v)

    def test_gguf_f32_exact_and_f16_close(self):
        for q, tol in (("f32", 0), ("f16", 1e-3)):
            write_gguf(self.dir / f"a-{q}.gguf", TENSORS, {"general.name": "t", "x.n": 3, "x.f": 0.5}, quant=q)
            back, meta = read_gguf(self.dir / f"a-{q}.gguf")
            self.assertEqual((meta["general.name"], meta["x.n"], meta["x.f"]), ("t", 3, 0.5))
            self.assertEqual(meta["_tensor_types"]["b"], "F32")  # 1-D stays full precision
            for k, v in TENSORS.items():
                np.testing.assert_allclose(back[k], v, atol=tol)

    def test_q8_0_block_layout_and_error(self):
        x = TENSORS["m"].reshape(-1)
        buf = quantize_q8_0(x)
        self.assertEqual(len(buf), len(x) // 32 * 34)  # f16 scale + 32 int8s per block
        y = dequantize_q8_0(buf, len(x))
        scale = np.abs(x.reshape(-1, 32)).max(1, keepdims=True) / 127
        self.assertTrue(np.all(np.abs((y - x).reshape(-1, 32)) <= scale * 0.51 + 1e-6))
        self.assertTrue(np.array_equal(dequantize_q8_0(quantize_q8_0(np.zeros(32)), 32), np.zeros(32)))

    def test_rejects_non_gguf(self):
        (self.dir / "x.gguf").write_bytes(b"nope" + b"\0" * 32)
        with self.assertRaises(ValueError):
            read_gguf(self.dir / "x.gguf")


class NumpyForward(unittest.TestCase):
    def test_matches_torch_from_both_formats(self):
        torch.manual_seed(0)
        bpe = BpeTokenizer.train("the cat sat on the mat " * 30, vocab_size=300)
        tok = bpe.to_dict()
        cfg = GptConfig(vocab=bpe.vocab_size, ctx=16, dim=64, heads=4, layers=2, dropout=0.0)
        model = Gpt(cfg).eval()
        w = {k: v.numpy() for k, v in model.state_dict().items()}
        d = Path(tempfile.mkdtemp())
        shape = {k: getattr(cfg, k) for k in ("vocab", "ctx", "dim", "heads", "layers")}
        write_safetensors(d / "m.safetensors", w, {"cfg": json.dumps(shape), "tokenizer": json.dumps(tok)})
        write_gguf(d / "m.gguf", w, {**{f"llmlab-gpt.{k}": v for k, v in shape.items()}, "tokenizer.llmlab.json": json.dumps(tok)})
        idx = np.random.default_rng(1).integers(0, cfg.vocab, (2, 16))
        with torch.no_grad():
            ref = model(torch.from_numpy(idx))[0].numpy()
        for f in ("m.safetensors", "m.gguf"):
            m = NpGpt.load(d / f)
            np.testing.assert_allclose(m.forward(idx), ref, atol=1e-4)
            self.assertTrue(m.generate("the", n=5).startswith("the"))


    def test_kv_cache_matches_full_pass(self):
        torch.manual_seed(0)
        bpe = BpeTokenizer.train("the cat sat on the mat " * 30, vocab_size=300)
        cfg = {"vocab": bpe.vocab_size, "ctx": 16, "dim": 32, "heads": 4, "layers": 2}
        model = Gpt(GptConfig(**cfg, dropout=0.0)).eval()
        m = NpGpt({k: v.numpy() for k, v in model.state_dict().items()}, cfg, bpe.to_dict())
        idx = np.random.default_rng(2).integers(0, cfg["vocab"], (1, 16))
        full = m.forward(idx)
        cache: list = []
        parts = [m.forward(idx[:, :5], cache)] + [m.forward(idx[:, t : t + 1], cache) for t in range(5, 16)]
        np.testing.assert_allclose(np.concatenate(parts, axis=1), full, atol=1e-5)
        with self.assertRaises(ValueError):
            m.forward(idx[:, :1], cache)  # window full
        # same text both ways, including past the 16-token window
        self.assertEqual(m.generate("the cat", n=30, kv_cache=True), m.generate("the cat", n=30, kv_cache=False))


class Rotary(unittest.TestCase):
    def setUp(self):
        torch.manual_seed(0)
        self.bpe = BpeTokenizer.train("the cat sat on the mat " * 30, vocab_size=300)
        self.cfg = {"vocab": self.bpe.vocab_size, "ctx": 16, "dim": 32, "heads": 4, "layers": 2, "pos": "rope"}
        self.model = Gpt(GptConfig(**self.cfg, dropout=0.0)).eval()
        self.w = {k: v.numpy() for k, v in self.model.state_dict().items()}
        self.m = NpGpt(self.w, self.cfg, self.bpe.to_dict())
        self.idx = np.random.default_rng(3).integers(0, self.cfg["vocab"], (2, 16))

    def test_no_position_table(self):
        self.assertNotIn("wpe.weight", self.w)
        self.assertNotIn("wpe.weight", Gpt(GptConfig(vocab=10, pos="rope")).state_dict())
        with self.assertRaises(ValueError):
            Gpt(GptConfig(vocab=10, pos="sinusoid"))

    def test_numpy_matches_torch_through_the_files(self):
        with torch.no_grad():
            ref = self.model(torch.from_numpy(self.idx))[0].numpy()
        np.testing.assert_allclose(self.m.forward(self.idx), ref, atol=1e-4)
        d = Path(tempfile.mkdtemp())
        tok = json.dumps(self.bpe.to_dict())
        write_safetensors(d / "m.safetensors", self.w, {"cfg": json.dumps(self.cfg), "tokenizer": tok})
        write_gguf(d / "m.gguf", self.w, {**{f"llmlab-gpt.{k}": v for k, v in self.cfg.items()}, "tokenizer.llmlab.json": tok})
        for f in ("m.safetensors", "m.gguf"):
            loaded = NpGpt.load(d / f)
            self.assertEqual(loaded.cfg["pos"], "rope")
            np.testing.assert_allclose(loaded.forward(self.idx), ref, atol=1e-4)

    def test_only_the_gap_matters(self):
        # every token moved 1000 places along: same logits, because q.k depends on m - n only
        np.testing.assert_allclose(self.m.forward(self.idx, [], pos=1000), self.m.forward(self.idx), atol=1e-4)

    def test_cache_matches_full_pass_and_slides_past_the_window(self):
        idx = self.idx[:1]
        full = self.m.forward(idx)
        cache: list = []
        parts = [self.m.forward(idx[:, :5], cache)] + [self.m.forward(idx[:, t : t + 1], cache) for t in range(5, 16)]
        np.testing.assert_allclose(np.concatenate(parts, axis=1), full, atol=1e-5)
        self.m.slide(cache, 15)  # drop the oldest token; the rest keep their turned keys
        self.assertEqual(cache[0][0].shape[2], 15)
        nxt = self.m.forward(idx[:, :1], cache, pos=16)
        self.assertEqual(nxt.shape, (1, 1, self.cfg["vocab"]))
        # layer 1 alone: a slid cache equals a fresh re-read of the last 15 tokens plus the new one
        one = NpGpt(self.w, {**self.cfg, "layers": 1}, self.bpe.to_dict())
        c1: list = []
        one.forward(idx, c1)
        one.slide(c1, 15)
        fresh = one.forward(np.concatenate([idx[:, 1:], idx[:, :1]], axis=1))[:, -1]
        np.testing.assert_allclose(one.forward(idx[:, :1], c1, pos=16)[:, -1], fresh, atol=1e-4)

    def test_generate(self):
        short = self.m.generate("the cat", n=8, kv_cache=True)
        self.assertEqual(short, self.m.generate("the cat", n=8, kv_cache=False))  # inside the window: identical
        self.assertTrue(self.m.generate("the cat", n=40, kv_cache=True).startswith("the cat"))  # runs past it


if __name__ == "__main__":
    unittest.main()
