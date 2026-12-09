"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LossChart, lowest, smooth, type Pin, type Series } from "./chart";
import { cfgOf } from "./lessons";
import { Run } from "./model";

// One honest run, drawn as a "real" training chart: small batches, held-back words.
const CFG = cfgOf({ kind: "net", context: 3, hidden: 64, steps: 2000, batch: 8, lr: 0.5, holdout: 0.25 });

const READ = [
  ["Start", "Every model starts near ln(vocabulary size), because it guesses evenly. Starting far above that usually means a bug."],
  ["Steep drop", "The easy patterns go first: common letters, where words end. Most of the fall happens early."],
  ["Hairy line", "Each point is one small batch, so it jitters. Read the bold smoothed line for the trend."],
  ["Best checkpoint", "The lowest checking (validation) loss. This is the model you keep."],
  ["The gap", "Training keeps improving while checking gets worse: overfitting. Stop earlier, or add data."],
] as const;

const PIECES = [
  [1, "tokenizer", "turns text into the symbols the model predicts, which sets the vocabulary and the starting loss"],
  [2, "bigram", "the table you trained in steps 1–4"],
  [3, "loss, gradient descent", "the score on the chart, and the rule that moves every number to lower it"],
  [4, "embedding, MLP", "the network from step 5"],
  [5, "attention, transformer", "how real models look back much further than 3 letters"],
  [6, "GPT, temperature", "the whole model trained at scale, and the writing knob from step 7"],
  [7, "weights, inference", "saving the trained numbers and using them to write"],
] as const;

export function Recap({ label }: { label: string }) {
  const [series, setSeries] = useState<Series | null>(null);
  const [start, setStart] = useState(0);

  useEffect(() => {
    const run = new Run(CFG);
    setStart(run.start);
    let raf = 0;
    const step = () => {
      run.tick(100);
      if (run.finished) {
        setSeries({ label: "real chart", train: run.train, check: run.check, steps: run.cfg.steps, floor: run.floor, noisy: true });
      } else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  let pins: Pin[] = [];
  if (series) {
    const s = smooth(series.train);
    const best = lowest(series.check)!;
    const last = series.check.at(-1)!;
    const noisyAt = Math.round(series.steps * 0.45);
    pins = [
      { n: 1, step: 0, loss: start },
      { n: 2, step: Math.round(series.steps * 0.06), loss: s[Math.round(series.steps * 0.06)] },
      { n: 3, step: noisyAt, loss: Math.max(...series.train.slice(noisyAt - 20, noisyAt + 20)) },
      { n: 4, step: best.step, loss: best.score - 0.35 },
      { n: 5, step: Math.round(series.steps * 0.9), loss: (last.score + s.at(-1)!) / 2 },
    ];
  }

  return (
    <section aria-labelledby="lab-title" className="grid gap-5">
      <div className="grid gap-2">
        <div className="font-mono text-xs font-medium uppercase tracking-[0.1em] text-a-acc" data-testid="lab-step">
          {label}
        </div>
        <h2 id="lab-title" className="font-display text-[clamp(24px,3vw,32px)] font-semibold leading-tight tracking-[-0.02em]">
          Read a real training chart
        </h2>
        <p className="max-w-[68ch] text-[16px] text-a-stand">
          This is what a training dashboard such as TensorBoard shows for a real model: the same lines you just made, all at once. Each number marks something you now know how to read.
        </p>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 rounded-[10px] border border-a-rule bg-a-panel p-4">
          {series ? <LossChart current={series} ghosts={[]} start={start} pins={pins} /> : <p className="font-mono text-sm text-a-cap">Training the example model…</p>}
        </div>
        <ol className="grid content-start gap-3" data-testid="lab-read">
          {READ.map(([title, body], i) => (
            <li key={title} className="grid grid-cols-[28px_minmax(0,1fr)] gap-3">
              <span className="grid size-6 place-items-center rounded-full bg-a-acc font-mono text-xs font-bold text-a-acc-ink">{i + 1}</span>
              <p className="text-[15px]">
                <b className="font-display">{title}. </b>
                <span className="text-a-stand">{body}</span>
              </p>
            </li>
          ))}
        </ol>
      </div>
      <div className="grid gap-3 rounded-[10px] border border-a-acc bg-a-panel p-5">
        <b className="font-display text-lg text-a-acc">Where each piece lives in the course</b>
        <ul className="grid gap-2 text-[15px]">
          {PIECES.map(([n, names, what]) => (
            <li key={n}>
              <Link href={`/learn/${n}`} className="font-mono text-a-acc underline-offset-4 hover:underline">
                Stage {n}
              </Link>{" "}
              <b>{names}</b>: <span className="text-a-stand">{what}</span>
            </li>
          ))}
        </ul>
        <p className="text-[15px] text-a-stand">
          A big language model is this lab with more of everything: more text, a tokenizer instead of letters, attention instead of 3 letters back, and billions of parameters. The chart reads exactly the same.
        </p>
      </div>
    </section>
  );
}
