"""Tests for the tokenizers. Run: cd training && uv run python -m unittest -v test_bpe"""

import unittest

from bpe import BpeTokenizer, CharTokenizer, tokenizer_from_dict

TEXT = "the cat sat on the mat. the dog sat on the log.\nROMEO: thee, thou, the!\n" * 20


class Bpe(unittest.TestCase):
    def setUp(self):
        self.tok = BpeTokenizer.train(TEXT, vocab_size=300)

    def test_round_trip_including_unseen_text(self):
        for s in [TEXT, "Zebra quokka 42 ünïcödé ✓ — never seen", "", "   \n\n  x"]:
            self.assertEqual(self.tok.decode(self.tok.encode(s)), s)

    def test_vocab_is_bytes_plus_merges(self):
        self.assertEqual(self.tok.vocab_size, 256 + len(self.tok.merges))
        self.assertLessEqual(self.tok.vocab_size, 300)

    def test_compresses_and_learns_common_words(self):
        ids = self.tok.encode(TEXT)
        self.assertLess(len(ids), len(TEXT.encode()) / 2)
        self.assertEqual(len(self.tok.encode(" the")), 1)

    def test_first_merge_is_most_common_pair(self):
        from collections import Counter

        from bpe import CHUNK

        pairs = Counter(p for c in CHUNK.findall(TEXT) for p in zip(c.encode(), c.encode()[1:]))
        self.assertEqual(pairs[self.tok.merges[0]], max(pairs.values()))
        self.assertEqual(self.tok.bytes[256], bytes(self.tok.merges[0]))

    def test_deterministic_and_serialisable(self):
        again = BpeTokenizer.train(TEXT, vocab_size=300)
        self.assertEqual(again.merges, self.tok.merges)
        back = tokenizer_from_dict(self.tok.to_dict())
        self.assertEqual(back.encode(TEXT), self.tok.encode(TEXT))

    def test_rejects_tiny_vocab(self):
        with self.assertRaises(ValueError):
            BpeTokenizer.train(TEXT, vocab_size=100)


class Char(unittest.TestCase):
    def test_round_trip_and_serialise(self):
        tok = CharTokenizer.train(TEXT)
        self.assertEqual(tok.decode(tok.encode(TEXT)), TEXT)
        self.assertEqual(tokenizer_from_dict(tok.to_dict()).encode("the cat"), tok.encode("the cat"))


if __name__ == "__main__":
    unittest.main()
