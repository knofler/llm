"""Tests for the SFT data: pairs, the answer mask, and masked batches.
Run: cd training && uv run python -m unittest -v test_sft"""

import unittest

import torch

from bpe import tokenizer_from_dict
from sft import make_pairs, masked_batch, question, stream

TEXT = "KING:\nThe golden crown sits heavy on my head.\nshort line\nAnd all the world is but a stage tonight.\n"
TOK = tokenizer_from_dict({"kind": "char", "vocab": sorted(set(TEXT + 'Q:a line with"\nA'))})


class Pairs(unittest.TestCase):
    def test_lines_filtered_and_word_in_line(self):
        pairs = make_pairs(TEXT, torch.Generator().manual_seed(0))
        self.assertEqual([line for _, line in pairs], ["The golden crown sits heavy on my head.", "And all the world is but a stage tonight."])
        for word, line in pairs:
            self.assertIn(word, line.lower())
            self.assertGreaterEqual(len(word), 5)

    def test_every_word_gives_one_pair_per_distinct_word(self):
        pairs = make_pairs(TEXT, torch.Generator().manual_seed(0), every_word=True)
        self.assertEqual(sorted(w for w, _ in pairs), sorted(["golden", "crown", "heavy", "world", "stage", "tonight"]))


class Mask(unittest.TestCase):
    def test_only_answer_and_its_newline_are_scored(self):
        pairs = [("crown", "The golden crown.")]
        ids, mask = stream(pairs, TOK)
        text = TOK.decode(ids.tolist())
        self.assertEqual(text, question("crown") + "The golden crown.\n\n")
        scored = "".join(c for c, m in zip(text, mask.tolist()) if m)
        self.assertEqual(scored, "The golden crown.\n")

    def test_masked_batch_hides_questions(self):
        ids, mask = stream([("crown", "The golden crown sits heavy.")] * 20, TOK)
        x, y = masked_batch(ids, mask, 4, 32, torch.Generator().manual_seed(0), "cpu")
        self.assertEqual(x.shape, (4, 32))
        self.assertTrue((y == -100).any() and (y != -100).any())
        # every scored target is a character that belongs to an answer
        q_only = set(TOK.encode('Q"')) - set(TOK.encode("The golden crown sits heavy.\n"))
        self.assertFalse(any(t in q_only for t in y[y != -100].tolist()))


if __name__ == "__main__":
    unittest.main()
