"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { LossChart, smooth, type Series } from "./chart";
import { LESSONS, type Lesson, type Variant } from "./lessons";
import { cleanWords, Run, softmax } from "./model";
import { Recap } from "./recap";
import { TinyTransformer } from "./transformer";

const primary = "cursor-pointer rounded-md border border-a-acc bg-a-acc px-3.5 py-2 font-display text-sm font-semibold text-a-acc-ink disabled:cursor-not-allowed disabled:opacity-40";
const secondary = "cursor-pointer rounded-md border border-a-acc px-3.5 py-2 font-display text-sm font-semibold text-a-acc disabled:cursor-not-allowed disabled:opacity-40";
const tertiary = "cursor-pointer rounded-md border border-a-wire px-3.5 py-2 font-display text-sm text-a-cap disabled:cursor-not-allowed disabled:opacity-40";
const panel = "rounded-[10px] border border-a-rule bg-a-panel";
const eyebrow = "font-mono text-xs font-medium uppercase tracking-[0.1em] text-a-acc";

// The seven lessons, then reading a real chart, then a real transformer.
const TOTAL = LESSONS.length + 2;
const EXTRA = ["Read a real chart", "Train a tiny transformer"];

export function TrainingLab() {
  const [at, setAt] = useState(0);
  return (
    <main className="mx-auto grid max-w-[1180px] content-start gap-7 pt-9 pb-16 pl-[max(20px,env(safe-area-inset-left,0px))] pr-[max(20px,env(safe-area-inset-right,0px))]">
      <header className="grid gap-3">
        <div className={eyebrow}>Training lab · after the seven stages</div>
        <h1 className="max-w-[24ch] font-display text-[clamp(30px,4.2vw,46px)] font-semibold leading-[1.05] tracking-[-0.025em] text-balance">
          Watch a model learn, one small change at a time
        </h1>
        <p className="max-w-[68ch] text-[17px] text-a-stand">
          A real model trains right here in your browser. Each step changes one thing, you press a button, and the chart shows what that change did. By the end you can read a real training chart.
        </p>
      </header>

      <ol aria-label="Lab steps" className="flex flex-wrap gap-1.5">
        {Array.from({ length: TOTAL }, (_, i) => (
          <li key={i}>
            <button
              type="button"
              aria-current={i === at ? "step" : undefined}
              onClick={() => setAt(i)}
              className={cn(
                "cursor-pointer rounded-full border px-3 py-1 font-mono text-xs",
                i === at ? "border-a-acc bg-a-acc text-a-acc-ink" : i < at ? "border-a-acc text-a-acc" : "border-a-wire text-a-cap",
              )}
            >
              {i + 1}. {i < LESSONS.length ? LESSONS[i].title : EXTRA[i - LESSONS.length]}
            </button>
          </li>
        ))}
      </ol>

      {at < LESSONS.length ? (
        <Step key={at} n={at} lesson={LESSONS[at]} />
      ) : at === LESSONS.length ? (
        <Recap label={`Step ${at + 1} of ${TOTAL}`} />
      ) : (
        <TinyTransformer label={`Step ${at + 1} of ${TOTAL}`} />
      )}

      <div className="flex flex-wrap gap-2.5">
        <button type="button" className={tertiary} disabled={at === 0} onClick={() => setAt(at - 1)}>
          ← Back
        </button>
        <button type="button" className={secondary} disabled={at === TOTAL - 1} onClick={() => setAt(at + 1)}>
          Next step →
        </button>
      </div>
    </main>
  );
}

function seriesOf(run: Run, label: string): Series {
  return { label, train: [...run.train], check: [...run.check], steps: run.cfg.steps, floor: run.floor, noisy: run.cfg.batch > 0 };
}

function Step({ n, lesson }: { n: number; lesson: Lesson }) {
  const [text, setText] = useState(lesson.base.words.join(" "));
  const [temperature, setTemperature] = useState(1);
  const [, setFrame] = useState(0);
  const [ghosts, setGhosts] = useState<Series[]>([]);
  const [finished, setFinished] = useState(0);
  const [label, setLabel] = useState("");
  const run = useRef<Run | null>(null);
  const raf = useRef(0);

  const words = lesson.editWords ? cleanWords(text) : lesson.base.words;

  const loop = useCallback(() => {
    const r = run.current;
    if (!r) return;
    r.tick(Math.ceil(r.cfg.steps / 150));
    setFrame((f) => f + 1);
    if (r.finished) {
      setFinished((f) => f + 1);
      return;
    }
    raf.current = requestAnimationFrame(loop);
  }, []);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  function train(v: Variant) {
    cancelAnimationFrame(raf.current);
    const prev = run.current;
    if (prev && prev.done > 0) setGhosts((g) => [...g, seriesOf(prev, label)].slice(-3));
    run.current = new Run({ ...lesson.base, ...v.cfg, words });
    setLabel(v.label);
    raf.current = requestAnimationFrame(loop);
  }

  function finish() {
    const r = run.current;
    if (!r || r.finished) return;
    cancelAnimationFrame(raf.current);
    r.tick(r.cfg.steps);
    setFrame((f) => f + 1);
    setFinished((f) => f + 1);
  }

  const r = run.current;
  const current = r ? seriesOf(r, label) : null;
  const now = r && r.train.length ? (r.cfg.batch > 0 ? smooth(r.train).at(-1)! : r.train.at(-1)!) : null;
  const start = r?.start ?? Math.log(new Set(words.join("")).size + 1);
  const running = !!r && !r.finished;
  const tooFew = words.length === 0;

  return (
    <section aria-labelledby="lab-title" className="grid gap-5">
      <div className="grid gap-2">
        <div className={eyebrow} data-testid="lab-step">
          Step {n + 1} of {TOTAL}
        </div>
        <h2 id="lab-title" className="font-display text-[clamp(24px,3vw,32px)] font-semibold leading-tight tracking-[-0.02em]">
          {lesson.title}
        </h2>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid min-w-0 content-start gap-4">
          <div className={cn(panel, "grid gap-3 p-4")}>
            <p className="text-[16px]">
              <b className="font-display text-a-acc">Do this: </b>
              {lesson.doThis}
            </p>
            {lesson.editWords && (
              <label className="grid gap-1.5">
                <span className="font-mono text-xs text-a-cap">Text to learn from (letters only, words split by spaces)</span>
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={80}
                  spellCheck={false}
                  autoComplete="off"
                  className="rounded-md border border-a-wire bg-a-page px-3 py-2 font-mono text-[15px] text-a-fg focus:border-a-acc focus:outline-none"
                />
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              {lesson.variants.map((v) => (
                <button key={v.id} type="button" disabled={tooFew} onClick={() => train(v)} className={primary}>
                  {v.label}
                </button>
              ))}
              <button type="button" className={tertiary} disabled={!running} onClick={finish}>
                Jump to the end
              </button>
            </div>
          </div>

          <div className={cn(panel, "grid gap-3 p-4")}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-mono text-xs text-a-cap">
              <span>
                {r ? (
                  <>
                    <span className="text-a-fg">{label}</span> · step <span data-testid="lab-done">{r.done}</span> / {r.cfg.steps}
                  </>
                ) : (
                  "Nothing trained yet"
                )}
              </span>
              <span>
                loss now <b data-testid="lab-loss" className="text-[15px] text-a-acc">{now === null ? "—" : now.toFixed(2)}</b>
              </span>
            </div>
            <LossChart current={current} ghosts={ghosts} start={start} />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-xs sm:grid-cols-4">
              <Stat label="start, ln(vocab)" value={start.toFixed(2)} testid="lab-start" />
              <Stat label="floor" value={r ? r.floor.toFixed(2) : "—"} testid="lab-floor" />
              <Stat label="vocabulary" value={r ? String(r.data.vocab.length) : "—"} />
              <Stat label="parameters" value={r ? r.model.size.toLocaleString("en") : "—"} testid="lab-params" />
            </dl>
          </div>

          <div className={cn(panel, "grid gap-2 p-4")}>
            <b className="font-display text-a-acc">What you&apos;ll see</b>
            <p className="text-[16px] text-a-stand">{lesson.see}</p>
          </div>
        </div>

        <aside className="grid min-w-0 content-start gap-4">
          <div className={cn(panel, "grid gap-3 p-4")}>
            {lesson.peek === "table" ? <TablePeek run={r} /> : <WritesPeek run={r} temperature={temperature} />}
            {lesson.temperature && (
              <label className="grid gap-1.5 pt-1">
                <span className="flex justify-between font-mono text-xs text-a-cap">
                  temperature <b data-testid="lab-temp" className="text-a-acc">{temperature.toFixed(1)}</b>
                </span>
                <input type="range" min={0.1} max={2} step={0.1} value={temperature} onChange={(e) => setTemperature(Number(e.target.value))} className="accent-a-acc" aria-label="temperature" />
              </label>
            )}
          </div>
        </aside>
      </div>

      <div data-testid="lab-means" className={cn(panel, "grid gap-3 p-5", finished > 0 ? "border-a-acc" : "border-dashed")}>
        <b className="font-display text-lg text-a-acc">What it means</b>
        {finished > 0 ? (
          <ul className="grid list-disc gap-2.5 pl-5 text-[16px] leading-relaxed">
            {lesson.means.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        ) : (
          <p className="text-a-cap">Finish a run and the explanation opens here.</p>
        )}
      </div>
    </section>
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

const show = (c: string) => (c === "." ? "·" : c);

/** The whole table model: row = this letter, column = next letter, brightness = share. */
function TablePeek({ run }: { run: Run | null }) {
  if (!run || run.model.kind !== "table") {
    return <p className="text-sm text-a-cap">Train to see what the model has learned.</p>;
  }
  const { vocab } = run.data;
  const V = vocab.length;
  const small = V <= 10;
  return (
    <div className="grid gap-2">
      <b className="font-display text-a-acc">Inside the model</b>
      <p className="text-xs text-a-cap">Row = the letter it sees. Column = the letter it guesses next. Brighter = bigger share. “·” = start or end of a word.</p>
      <div
        role="table"
        aria-label="Learned next-letter shares"
        data-testid="lab-grid"
        className={cn("grid gap-px font-mono", small ? "text-xs" : "text-[8px]")}
        style={{ gridTemplateColumns: `repeat(${V + 1}, minmax(0, 1fr))` }}
      >
        <span />
        {vocab.map((c) => (
          <span key={c} className="text-center text-a-cap">
            {show(c)}
          </span>
        ))}
        {vocab.map((c, row) => {
          const p = softmax(run.model.T.subarray(row * V, row * V + V), 1);
          return [
            <span key={`h${c}`} className="text-center text-a-cap">
              {show(c)}
            </span>,
            ...Array.from(p, (share, col) => (
              <span
                key={`${c}${col}`}
                title={`${show(c)} → ${show(vocab[col])}: ${Math.round(share * 100)}%`}
                className={cn("grid aspect-square place-items-center rounded-[2px] bg-a-acc", small && "text-[10px]")}
                style={{ opacity: 0.06 + share * 0.94 }}
              >
                {small && share > 0.15 ? <span className="text-a-acc-ink">{Math.round(share * 100)}</span> : null}
              </span>
            )),
          ];
        })}
      </div>
    </div>
  );
}

function WritesPeek({ run, temperature }: { run: Run | null; temperature: number }) {
  if (!run) return <p className="text-sm text-a-cap">Train to see what the model writes.</p>;
  const known = new Set(run.data.trainWords);
  const out = run.samples(10, temperature);
  return (
    <div className="grid gap-2">
      <b className="font-display text-a-acc">What it writes now</b>
      <p className="text-xs text-a-cap">Ten new words drawn from the model, letter by letter. Underlined = copied exactly from its training words.</p>
      <ul data-testid="lab-writes" className="flex flex-wrap gap-1.5 font-mono text-[15px]">
        {out.map((w, i) => (
          <li key={i} className={cn("rounded border border-a-rule bg-a-page px-2 py-0.5", known.has(w) && "underline decoration-a-acc underline-offset-4")}>
            {w}
          </li>
        ))}
      </ul>
    </div>
  );
}
