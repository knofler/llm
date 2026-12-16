"""Tests for DPO: preference pairs, the answer mask, the loss, and the judge.
Run: cd training && uv run python -m unittest -v test_dpo"""

import math
import unittest

import torch

from bpe import tokenizer_from_dict
import json
import re
import tempfile
from pathlib import Path

from dpo import answer_logps, dpo_loss, encode_batch, judge, preference_pairs, sampled_pairs, stuffed
from gpt_train import Gpt, GptConfig
from sft import SHOT, question

LINES = ["The golden crown sits heavy on my head.", "And all the world is but a stage tonight.", "Good morrow, cousin, how fares the king?"]
TOK = tokenizer_from_dict({"kind": "char", "vocab": sorted(set("".join(LINES) + SHOT + question("crown") + "\n"))})


class Pairs(unittest.TestCase):
    def test_rejected_never_holds_the_word(self):
        pref = preference_pairs([("crown", LINES[0])] * 50, LINES, torch.Generator().manual_seed(0), stuff=0.0)
        for word, chosen, rejected in pref:
            self.assertIn(word, chosen.lower())
            self.assertNotIn(word, rejected.lower())

    def test_stuffed_adds_copies_and_keeps_the_line(self):
        s = stuffed(LINES[0], "crown", torch.Generator().manual_seed(3))
        self.assertGreaterEqual(s.lower().count("crown"), 2)
        self.assertEqual(s.replace("crown ", "").replace(" crown", "").replace("crown", ""), LINES[0].replace("crown ", ""))


class OncePairs(unittest.TestCase):
    """Round 2: chosen is always the model's own clean answer, rejected its own repeat."""

    ANSWERS = {
        "crown": [["The crown is mine and the crown is thine.", True], ["Upon his head, the golden crown of France.", True]],
        "sword": [["A sword, a sword, my kingdom for a sword!", True], ["Away with thee and hence to Padua now.", True]],
        "night": [["Good night, sweet prince, and flights of angels.", True], ["We sing at dawn, and all the birds go home.", True]],
    }

    def pairs(self, **kw):
        with tempfile.TemporaryDirectory() as d:
            cache = Path(d) / "c.json"
            words = [("crown", "x"), ("sword", "x"), ("night", "x")]
            cache.write_text(json.dumps({"key": {"model": "m", "words": ["crown", "sword", "night"], "k": 2}, "answers": self.ANSWERS}))
            return sampled_pairs(None, words, None, None, k=2, cache=cache, tag="m", once=True, **kw)

    def test_once_vs_twice_only_where_model_was_clean(self):
        out, kinds = self.pairs()
        self.assertEqual(out, [("crown", "Upon his head, the golden crown of France.", "The crown is mine and the crown is thine.")])
        self.assertEqual(kinds["repeats"], 2)  # "sword" repeats too, but no clean answer to prefer: skipped

    def test_keep_missing_adds_clean_vs_missing(self):
        out, _ = self.pairs(keep_missing=1.0)
        self.assertIn(("night", "Good night, sweet prince, and flights of angels.", "We sing at dawn, and all the birds go home."), out)
        self.assertEqual(len(out), 2)

    def test_stuffed_twice_is_chosen_plus_one_copy(self):
        out, _ = self.pairs(twice="stuffed", gen=torch.Generator().manual_seed(0))
        for word, chosen, rejected in out:
            self.assertEqual(len(re.findall(rf"\b{word}\b", rejected)), 2)
            self.assertEqual(rejected.split(" "), [w for w in rejected.split(" ")])
            self.assertEqual(sorted(rejected.split(" ")), sorted(chosen.split(" ") + [word]))
        self.assertEqual({w for w, _, _ in out}, {"crown", "night"})


class Judge(unittest.TestCase):
    def test_verdicts(self):
        self.assertEqual(judge("crown", "Upon his head, the golden crown of France.", True), "clean")
        self.assertEqual(judge("crown", "My crown, my crown, my golden crown of gold.", True), "repeats")
        self.assertEqual(judge("crown", "Upon his head, the crowned king of France.", True), "missing")  # whole word only
        self.assertEqual(judge("crown", "A crown.", True), "length")
        self.assertEqual(judge("crown", "Upon his head, the golden crown of France", False), "runs-on")


class Loss(unittest.TestCase):
    def test_mask_scores_only_answer_and_newline(self):
        x, y, m = encode_batch([("crown", LINES[0], LINES[1])], TOK, "cpu")
        self.assertEqual(x.shape[0], 2)  # chosen row, then rejected row
        self.assertEqual(TOK.decode(y[0][m[0]].tolist()), LINES[0] + "\n")
        self.assertEqual(TOK.decode(y[1][m[1]].tolist()), LINES[1] + "\n")
        n = len(TOK.encode(SHOT + question("crown") + LINES[0] + "\n")) - 1
        self.assertEqual(TOK.decode(x[0][:n].tolist()), (SHOT + question("crown") + LINES[0] + "\n")[:-1])

    def test_loss_is_log2_when_model_equals_reference(self):
        torch.manual_seed(0)
        model = Gpt(GptConfig(vocab=TOK.vocab_size, ctx=256, dim=32, heads=2, layers=1, dropout=0.0)).eval()
        x, y, m = encode_batch([("crown", LINES[0], LINES[1]), ("crown", LINES[0], LINES[2])], TOK, "cpu")
        lp = answer_logps(model, x, y, m)
        loss, margin, rc, rr = dpo_loss(lp, lp.clone(), beta=0.1)
        self.assertAlmostEqual(loss.item(), math.log(2), places=5)
        self.assertTrue(torch.allclose(margin, torch.zeros(2)))

    def test_margin_is_beta_times_logp_gap(self):
        pol = torch.tensor([-10.0, -20.0])  # chosen, rejected
        ref = torch.tensor([-12.0, -18.0])
        loss, margin, rc, rr = dpo_loss(pol, ref, beta=0.5)
        self.assertAlmostEqual(margin.item(), 0.5 * ((-10 + 12) - (-20 + 18)))  # 2.0
        self.assertAlmostEqual(loss.item(), -math.log(1 / (1 + math.exp(-2.0))), places=5)


if __name__ == "__main__":
    unittest.main()
