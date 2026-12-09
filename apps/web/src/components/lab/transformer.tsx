"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { LossChart, type Series } from "./chart";
import { CORPUS } from "./corpus";
import { charTokenizer, createGpt, forward, generate, paramCount, rng, splitIds, trainer, type Gpt } from "./gpt";
import RUN from "./run.json";

const primary = "cursor-pointer rounded-md border border-a-acc bg-a-acc px-3.5 py-2 font-display text-sm font-semibold text-a-acc-ink disabled:cursor-not-allowed disabled:opacity-40";
const tertiary = "cursor-pointer rounded-md border border-a-wire px-3.5 py-2 font-display text-sm text-a-cap disabled:cursor-not-allowed disabled:opacity-40";
const panel = "rounded-[10px] border border-a-rule bg-a-panel";
const eyebrow = "font-mono text-xs font-medium uppercase tracking-[0.1em] text-a-acc";

// Small enough to train in a few seconds on a phone.
const LIVE = { model: { ctx: 16, dim: 16, heads: 2, layers: 1, seed: 1 }, train: { batch: 8, steps: 300, lr: 1e-2, evalEvery: 25, evalBatches: 2, seed: 1 } };
const PROMPT = "the ";
const PEEK = "the cat sat on the mat";

const recorded: Series = {
  label: "recorded run",
  train: RUN.loss,
  check: RUN.evals.map((e) => ({ step: e.step, score: e.val })),
  steps: RUN.train.steps,
  floor: NaN,
  noisy: true,
};

const PIPELINE = [
  ["Tokenizer", `every distinct character is a token: ${RUN.cfg.vocab} of them`],
  ["Dataset", `${RUN.tokens.train.toLocaleString("en")} tokens to train on, ${RUN.tokens.val} held back to check`],
  ["Model", `${RUN.cfg.layers} transformer blocks, ${RUN.cfg.heads} attention heads, ${RUN.params.toLocaleString("en")} parameters`],
  ["Train loop", `${RUN.train.steps} steps of AdamW on batches of ${RUN.train.batch} windows of ${RUN.cfg.ctx} characters`],
  ["Checkpoint", `the weights with the lowest checking loss saved to disk (${Math.round(RUN.checkpoint.bytes / 1024)} KB), then reloaded`],
  ["Sample", "the reloaded model writes new text one character at a time"],
] as const;

export function TinyTransformer({ label }: { label: string }) {
  return (
    <section aria-labelledby="lab-title" className="grid gap-5">
      <div className="grid gap-2">
        <div className={eyebrow} data-testid="lab-step">
          {label}
        </div>
        <h2 id="lab-title" className="font-display text-[clamp(24px,3vw,32px)] font-semibold leading-tight tracking-[-0.02em]">
          Train a tiny transformer
        </h2>
        <p className="max-w-[68ch] text-[16px] text-a-stand">
          The same kind of model behind ChatGPT, shrunk to fit in your pocket: attention, an MLP and layer norm in every block, with positions added to every letter. It reads a short story about a farm and learns to write more of it.
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className={cn(panel, "grid min-w-0 content-start gap-3 p-4")}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-mono text-xs text-a-cap">
            <span>
              <span className="text-a-fg">A full run</span>, recorded in Docker ({RUN.seconds}s)
            </span>
            <span>
              best checking loss <b data-testid="tf-best" className="text-[15px] text-a-acc">{RUN.best.val.toFixed(2)}</b>
            </span>
          </div>
          <LossChart current={recorded} ghosts={[]} start={RUN.start} />
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-xs sm:grid-cols-4">
            <Stat label="start, ln(vocab)" value={RUN.start.toFixed(2)} />
            <Stat label="best at step" value={String(RUN.best.step)} />
            <Stat label="perplexity" value={RUN.best.perplexity.toFixed(1)} testid="tf-perplexity" />
            <Stat label="parameters" value={RUN.params.toLocaleString("en")} />
          </dl>
          <p className="text-[15px] text-a-stand">
            Both lines fall together at first. Late in the run the training line keeps dropping while the checking line flattens and turns up: the model starts memorising the story. The saved checkpoint is the lowest point of the checking line, at step {RUN.best.step}.
          </p>
        </div>

        <aside className="grid min-w-0 content-start gap-4">
          <div className={cn(panel, "grid gap-3 p-4")}>
            <b className="font-display text-a-acc">What it wrote, as it learned</b>
            <ol data-testid="tf-samples" className="grid gap-2.5">
              {RUN.samples.map((s) => (
                <li key={s.step} className="grid gap-1">
                  <span className="font-mono text-[11px] text-a-cap">after step {s.step}</span>
                  <span className="rounded border border-a-rule bg-a-page px-2 py-1 font-mono text-[13px] break-words whitespace-pre-wrap">{s.text}</span>
                </li>
              ))}
            </ol>
          </div>
        </aside>
      </div>

      <div className={cn(panel, "grid gap-3 p-5")}>
        <b className="font-display text-lg text-a-acc">The whole pipeline</b>
        <ol className="grid gap-2 text-[15px] sm:grid-cols-2">
          {PIPELINE.map(([name, what], i) => (
            <li key={name} className="grid grid-cols-[28px_minmax(0,1fr)] gap-3">
              <span className="grid size-6 place-items-center rounded-full bg-a-acc font-mono text-xs font-bold text-a-acc-ink">{i + 1}</span>
              <p>
                <b className="font-display">{name}: </b>
                <span className="text-a-stand">{what}</span>
              </p>
            </li>
          ))}
        </ol>
      </div>

      <LiveRun />
    </section>
  );
}

type Live = { model: Gpt; run: ReturnType<typeof trainer> };

function LiveRun() {
  const tok = useRef(charTokenizer(CORPUS));
  const live = useRef<Live | null>(null);
  const raf = useRef(0);
  const [, setFrame] = useState(0);
  const [finished, setFinished] = useState(false);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  function start() {
    cancelAnimationFrame(raf.current);
    const t = tok.current;
    const model = createGpt({ vocab: t.vocab.length, ...LIVE.model });
    live.current = { model, run: trainer(model, splitIds(t.encode(CORPUS)), LIVE.train) };
    setFinished(false);
    const loop = () => {
      const l = live.current!;
      l.run.tick(3);
      setFrame((f) => f + 1);
      if (l.run.done) setFinished(true);
      else raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
  }

  function jump() {
    const l = live.current;
    if (!l || l.run.done) return;
    cancelAnimationFrame(raf.current);
    l.run.tick(LIVE.train.steps);
    setFrame((f) => f + 1);
    setFinished(true);
  }

  const l = live.current;
  const t = tok.current;
  const start0 = Math.log(t.vocab.length);
  const series: Series | null = l ? { label: "live", train: [...l.run.train], check: l.run.evals.map((e) => ({ step: e.step, score: e.val })), steps: LIVE.train.steps, floor: NaN, noisy: true } : null;
  const running = !!l && !finished;
  const lastEval = l?.run.evals.at(-1);
  const writes = l && finished ? PROMPT + t.decode(generate(l.model, t.encode(PROMPT), 50, 0.8, rng(3))) : null;

  return (
    <div className={cn(panel, "grid gap-4 p-4")}>
      <div className="grid gap-2">
        <b className="font-display text-lg text-a-acc">Train it here</b>
        <p className="text-[15px] text-a-stand">
          A smaller version ({l ? paramCount(l.model).toLocaleString("en") : "about 4,400"} parameters, one block) trains in your browser on the same story. Then look inside: the grid shows where each letter looked while it guessed the next one.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primary} onClick={start}>
            {l ? "Train again" : "Train it here"}
          </button>
          <button type="button" className={tertiary} disabled={!running} onClick={jump}>
            Jump to the end
          </button>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 content-start gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-mono text-xs text-a-cap">
            <span>{l ? <>step <span data-testid="tf-done">{l.run.step}</span> / {LIVE.train.steps}</> : "Nothing trained yet"}</span>
            <span>
              checking loss <b data-testid="tf-val" className="text-[15px] text-a-acc">{lastEval ? lastEval.val.toFixed(2) : "—"}</b>
            </span>
          </div>
          <LossChart current={series} ghosts={[]} start={start0} />
          {writes && (
            <p className="grid gap-1">
              <span className="font-mono text-[11px] text-a-cap">it writes</span>
              <span data-testid="tf-writes" className="rounded border border-a-rule bg-a-page px-2 py-1 font-mono text-[13px] break-words whitespace-pre-wrap">
                {writes}
              </span>
            </p>
          )}
        </div>
        <AttentionPeek model={finished ? l!.model : null} encode={t.encode} />
      </div>
    </div>
  );
}

/** Where each letter looks: head 1 of the first block, on a fixed sentence. */
function AttentionPeek({ model, encode }: { model: Gpt | null; encode: (s: string) => number[] }) {
  if (!model) return <p className="text-sm text-a-cap">Finish a run to look inside the attention.</p>;
  const text = PEEK.slice(0, model.cfg.ctx);
  const T = text.length;
  const probs = forward(model, [encode(text)]).probs[0];
  const show = (c: string) => (c === " " ? "␣" : c);
  return (
    <div className="grid content-start gap-2">
      <b className="font-display text-a-acc">Inside the attention</b>
      <p className="text-xs text-a-cap">Row = the letter guessing next. Column = a letter it can look at. Brighter = more attention. The top-right half is empty: no letter may look at the future.</p>
      <div
        role="table"
        aria-label="Attention weights"
        data-testid="tf-attn"
        className="grid w-full max-w-[360px] gap-px font-mono text-[8px]"
        style={{ gridTemplateColumns: `repeat(${T + 1}, minmax(0, 1fr))` }}
      >
        <span />
        {[...text].map((c, i) => (
          <span key={i} className="text-center text-a-cap">
            {show(c)}
          </span>
        ))}
        {[...text].map((c, row) => [
          <span key={`h${row}`} className="text-center text-a-cap">
            {show(c)}
          </span>,
          ...Array.from({ length: T }, (_, col) => {
            const w = probs[row * T + col];
            return (
              <span
                key={`${row}-${col}`}
                data-future={col > row ? "" : undefined}
                title={col > row ? "future: blocked" : `${show(c)} looks at ${show(text[col])}: ${Math.round(w * 100)}%`}
                className={cn("aspect-square rounded-[2px]", col > row ? "border border-a-rule" : "bg-a-acc")}
                style={col > row ? undefined : { opacity: 0.06 + w * 0.94 }}
              />
            );
          }),
        ])}
      </div>
    </div>
  );
}

function Stat({ label, value, testid }: { label: string; value: string; testid?: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-a-cap">{label}</dt>
      <dd data-testid={testid} className="text-[15px] text-a-fg">
        {value}
      </dd>
    </div>
  );
}
