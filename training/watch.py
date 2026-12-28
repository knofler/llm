"""A small training run to watch: ./learn train  (from the repo root).

Predict, train, change ONE setting, predict again, compare. The model and the
loop pieces come from gpt_train.py; only the size is smaller, so a run takes
minutes. Results are kept in runs/watch/ (gitignored).
"""

from __future__ import annotations

import json
import math
import sys
import time
from pathlib import Path

import torch

from bpe import CharTokenizer
from gpt_train import HERE, Gpt, GptConfig, batch_of, evaluate, load_corpus, lr_at, pick_device

OUT = HERE / "runs" / "watch"
BASE = {"lr": 3e-3, "layers": 3, "dim": 128, "ctx": 128, "dropout": 0.1, "steps": 1500}
BATCH, HEADS, SEED, SAME = 32, 4, 1, 0.03
SAVE_EVERY = 50  # steps; stopping the baseline loses at most this many
# name: (lowest, highest, what it is). The limits keep every run under 20 minutes.
KNOBS = {
    "lr": (1e-5, 1.0, "learning rate: how big each nudge is"),
    "layers": (1, 6, "how many blocks are stacked"),
    "dim": (16, 384, "numbers per letter (a multiple of 4)"),
    "ctx": (8, 256, "how many letters back the model can see"),
    "dropout": (0.0, 0.8, "share of signals switched off while training"),
    "steps": (100, 3000, "how many nudges in total"),
}
PROMPT = "ROMEO:\n"


def ask(question: str, allowed=None) -> str:
    while True:
        try:
            a = input(f"\n{question}\n> ").strip().lower()
        except EOFError:
            raise KeyboardInterrupt
        if a in ("q", "quit"):
            raise KeyboardInterrupt
        if a and (allowed is None or a in allowed):
            return a
        print(f"Type one of: {', '.join(allowed) if allowed else 'an answer'} (q to stop)")


def sample(model, tok, device, temperature=0.8, n=160) -> str:
    idx = torch.tensor([tok.encode(PROMPT)], device=device)
    model.eval()
    ids = model.generate(idx, n, temperature, torch.Generator().manual_seed(7))[0].tolist()
    model.train()
    return "\n".join("   | " + line for line in tok.decode(ids).splitlines())


def build(cfg: dict, vocab: int, device: str) -> Gpt:
    c = GptConfig(vocab=vocab, ctx=cfg["ctx"], dim=cfg["dim"], heads=HEADS, layers=cfg["layers"], dropout=cfg["dropout"])
    return Gpt(c).to(device)


def train(cfg: dict, tok, splits, device, part: Path | None = None) -> tuple[Gpt, float]:
    """`part` is a file to save progress in, so a stopped run carries on from there."""
    torch.manual_seed(SEED)
    model = build(cfg, tok.vocab_size, device)
    opt = torch.optim.AdamW(model.parameters(), lr=cfg["lr"], betas=(0.9, 0.99), weight_decay=0.1)
    gen = torch.Generator().manual_seed(SEED)
    steps, t0, start = cfg["steps"], time.time(), 0
    if part and part.exists():
        s = torch.load(part, map_location="cpu")
        if s["cfg"] == cfg:
            model.load_state_dict(s["model"])
            opt.load_state_dict(s["opt"])
            gen.set_state(s["gen"])
            start = s["step"]
            print(f"\nCarrying on from step {start}, where you stopped.")
    print(f"\n{sum(p.numel() for p in model.parameters()):,} numbers to learn · {steps} steps · on {device}")
    print(f"A blind guess among {tok.vocab_size} characters scores ln({tok.vocab_size}) = {math.log(tok.vocab_size):.2f}. Lower is better.\n")
    for step in range(start, steps + 1):
        if part and step > start and step % SAVE_EVERY == 0:
            tmp = part.with_suffix(".tmp")
            torch.save({"cfg": cfg, "step": step, "model": model.state_dict(), "opt": opt.state_dict(), "gen": gen.get_state()}, tmp)
            tmp.replace(part)  # never leaves a half-written file
        if step % max(1, steps // 12) == 0 or step == steps:
            e = evaluate(model, splits, 10, BATCH, device)
            if not math.isfinite(e["val"]):
                print(f"step {step:5d}  the numbers blew up: the loss is no longer a number. Stopping this run.")
                break
            bar = "#" * min(40, round(e["val"] * 8))
            print(f"step {step:5d}  seen {e['train']:5.2f}  unseen {e['val']:5.2f}  {bar}  {time.time() - t0:4.0f}s", flush=True)
        if step % max(1, steps // 3) == 0 or step == steps:
            print(f"\n{sample(model, tok, device)}\n", flush=True)
        if step == steps:
            break
        for g in opt.param_groups:
            g["lr"] = lr_at(step, steps, cfg["lr"], min(100, steps // 6))
        _, loss = model(*batch_of(splits["train"], BATCH, cfg["ctx"], gen, device))
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
    return model, e["val"]


def baseline(tok, splits, device) -> tuple[Gpt, float]:
    saved = OUT / "base.pt"
    if saved.exists():
        s = torch.load(saved, map_location=device)
        if s["cfg"] == BASE:
            model = build(BASE, tok.vocab_size, device)
            model.load_state_dict(s["model"])
            print(f"\nUsing your earlier baseline run: unseen loss {s['val']:.2f}. (Delete training/runs/watch to train it again.)")
            return model, s["val"]
    part = OUT / "base.part.pt"
    if not part.exists():
        ask("First, the baseline run. Predict: what will the text look like at step 0?\n  a) random characters   b) real words   c) full sentences", ("a", "b", "c"))
        print("Watch the very first sample to check.")
    model, val = train(BASE, tok, splits, device, part)
    torch.save({"cfg": BASE, "val": val, "model": model.state_dict()}, saved)
    part.unlink(missing_ok=True)
    return model, val


def temperature(model, tok, device) -> None:
    print("\nTemperature changes how the trained model picks the next character. No retraining.")
    guess = ask("Predict: at a LOW temperature (0.2), is the text\n  a) more repetitive   b) more random", ("a", "b"))
    for t in (0.2, 0.8, 1.5):
        print(f"\ntemperature {t}\n{sample(model, tok, device, t, 240)}")
    print("\nRight: low temperature favours the likeliest character, so it repeats." if guess == "a" else "\nNot quite: low temperature favours the likeliest character, so it repeats. High is the random end.")


def experiment(base_val: float, tok, splits, device) -> None:
    print()
    for name, (lo, hi, what) in KNOBS.items():
        print(f"  {name:8} now {BASE[name]:<6g} {what} ({lo:g} to {hi:g})")
    name = ask("Change ONE setting. Which one?", tuple(KNOBS))
    lo, hi, _ = KNOBS[name]
    while True:
        try:
            value = float(ask(f"New value for {name} (now {BASE[name]:g}):"))
        except ValueError:
            print("That is not a number.")
            continue
        if not lo <= value <= hi:
            print(f"Keep it between {lo:g} and {hi:g}.")
        elif name in ("layers", "dim", "ctx", "steps") and value != int(value):
            print("A whole number, please.")
        elif name == "dim" and value % HEADS:
            print("It has to divide by 4, one share per head.")
        else:
            break
    cfg = dict(BASE, **{name: int(value) if isinstance(BASE[name], int) else value})
    guess = ask("Predict the final loss on unseen text: lower (better), higher (worse) or same?", ("lower", "higher", "same"))
    why = ask("Why? One line.")
    _, val = train(cfg, tok, splits, device)
    diff = val - base_val
    got = "higher" if not math.isfinite(val) else "same" if abs(diff) < SAME else "lower" if diff < 0 else "higher"
    print(f"\nbaseline {base_val:.2f}   {name}={cfg[name]:g} {val:.2f}   → {got}")
    print(f"You said {guess}: {'right.' if guess == got else 'not this time.'}  Your reason: {why}")
    print(f"(A gap under {SAME} counts as the same: a different random seed moves it that much.)")
    with (OUT / "log.jsonl").open("a") as f:
        f.write(json.dumps({"knob": name, "value": cfg[name], "guess": guess, "got": got, "why": why, "val": round(val, 4), "base": round(base_val, 4)}) + "\n")
    ask("In one line: what do you think caused that result?")
    print("Keep that answer in mind and test it with your next change.")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    device = pick_device(sys.argv[1] if len(sys.argv) > 1 else None)
    text = load_corpus(HERE / "data" / "shakespeare.txt")
    tok = CharTokenizer.train(text)
    cut = int(0.9 * len(text))
    splits = {k: torch.tensor(tok.encode(v), dtype=torch.long) for k, v in {"train": text[:cut], "val": text[cut:]}.items()}
    print("A tiny model will learn to write like Shakespeare, one character at a time.")
    print(f"It trains on {cut:,} characters. 'unseen' is scored on {len(text) - cut:,} it never trains on. Ctrl-C or q stops.")
    model, val = baseline(tok, splits, device)
    while True:
        pick = ask("Next?  1) change a setting and retrain   2) play with temperature   q) stop", ("1", "2"))
        if pick == "1":
            experiment(val, tok, splits, device)
        else:
            temperature(model, tok, device)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped. ./learn train picks up again; the baseline keeps its progress.")
