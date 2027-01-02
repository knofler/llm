"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Step } from "@/content/type";
import type { Result } from "@/lib/type/python";
import { cn } from "@/lib/utils";
import { LineBox } from "./line-box";

const unscramble = (s: string) => [...new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)))].reverse().join("");

const card = "grid gap-2 rounded-[10px] border border-a-rule bg-a-panel p-4";
const label = "font-mono text-[11px] uppercase tracking-[0.08em] text-a-cap";

// Idea, predict, type, run, check. From blank and recall show the task only.
export function StepPanel({
  step,
  learning,
  ready,
  running,
  onRun,
  onStop,
  onDone,
}: {
  step: Step;
  learning: boolean;
  ready: boolean;
  running: boolean;
  onRun: (code: string) => Promise<Result | null>;
  onStop: () => void;
  onDone: (code: string, shown: boolean) => void;
}) {
  const [guess, setGuess] = useState<number | null>(null);
  const [code, setCode] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [passed, setPassed] = useState(false);
  const [why, setWhy] = useState("");
  const [toldWhy, setToldWhy] = useState(true);
  const [hints, setHints] = useState(0);
  const [shown, setShown] = useState(false);

  const predicting = learning && guess === null;

  const run = async () => {
    if (!code.trim() || running || !ready || predicting || passed) return;
    const r = await onRun(code.replace(/\s+$/, ""));
    if (!r) return;
    const ok = step.expectError ? r.status === "error" && r.error!.includes(step.expectError) : r.status === "accepted";
    setResult(r);
    setPassed(ok);
    if (!ok) {
      setWhy("");
      setToldWhy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <h2 className="font-display text-2xl font-semibold leading-tight tracking-tight">{step.title}</h2>
      {learning && <p className="max-w-[62ch] text-a-stand">{step.idea}</p>}

      {learning && (
        <fieldset className={card}>
          <legend className="sr-only">Predict</legend>
          <span className={label}>Predict first</span>
          <b className="font-display font-semibold">{step.predict.q}</b>
          <div className="flex flex-wrap gap-2">
            {step.predict.options.map((o, i) => (
              <button
                key={o}
                type="button"
                aria-pressed={guess === i}
                disabled={result !== null}
                onClick={() => setGuess(i)}
                className="min-h-10 cursor-pointer rounded-md border border-a-rule px-3 py-2 text-left text-sm hover:bg-a-node aria-pressed:border-a-acc aria-pressed:bg-a-acc-soft disabled:cursor-default"
              >
                {o}
              </button>
            ))}
          </div>
          {passed && guess !== null && (
            <p className={cn("text-sm", guess === step.predict.right ? "text-a-acc" : "text-a-stand")}>
              {guess === step.predict.right ? "You predicted it." : `Not quite. It was: ${step.predict.options[step.predict.right]}.`}
            </p>
          )}
        </fieldset>
      )}

      <div className="grid gap-2">
        <span className={label}>Type</span>
        <p className="max-w-[62ch] font-display text-lg font-medium" data-testid="task">
          {step.task}
        </p>
        {predicting && <p className="font-mono text-xs text-a-cap">Choose a prediction and the box opens.</p>}
        <LineBox value={code} onChange={setCode} onRun={run} disabled={predicting || passed} />
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={run} disabled={!ready || running || predicting || passed || !code.trim()}>
            {running ? "Running…" : "Run"}
          </Button>
          {running && (
            <Button variant="outline" onClick={onStop}>
              Stop
            </Button>
          )}
          {!passed && hints < 3 && (
            <Button variant="outline" disabled={predicting || !toldWhy} onClick={() => setHints(hints + 1)}>
              {hints ? "Another hint" : "Hint"}
            </Button>
          )}
          {!passed && hints === 3 && !shown && (
            <Button variant="outline" disabled={!toldWhy} onClick={() => setShown(true)}>
              Show me
            </Button>
          )}
          <span className="font-mono text-xs text-a-cap">Enter runs. A block runs after an empty line.</span>
        </div>
      </div>

      {hints > 0 && !passed && (
        <ol className={card} data-testid="hints">
          {step.hints.slice(0, hints).map((h, i) => (
            <li key={i} className="text-a-stand">
              <span className={label}>Hint {i + 1} </span>
              <span className={cn(i === 2 && "font-mono text-sm")}>{h}</span>
            </li>
          ))}
          {hints >= 2 && step.manual && (
            <li>
              <a className="text-sm text-a-acc underline underline-offset-4" href={step.manual.url} target="_blank" rel="noreferrer">
                {step.manual.label}
              </a>
            </li>
          )}
        </ol>
      )}

      {shown && !passed && (
        <div className={card}>
          <span className={label}>Shown. Read it, then type it yourself. It will come back later.</span>
          <pre className="select-none overflow-x-auto font-mono text-sm" data-testid="shown-line">
            {unscramble(step.shown)}
          </pre>
        </div>
      )}

      {result && (
        <div className={cn(card, passed && "border-a-acc")} data-testid="result" data-status={passed ? "passed" : result.status} role="status">
          <span className={label}>{passed ? (step.expectError ? "It broke, as it should" : "Accepted") : result.status === "error" ? "Python stopped. Memory is untouched" : "It ran, but not yet right. Memory is put back"}</span>
          {result.note && <p className="text-sm text-a-stand">{result.note}</p>}
          {result.printed && <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-sm">{result.printed}</pre>}
          {result.value && <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-sm">{result.value}</pre>}
          {result.error && <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-sm text-a-acc">{result.error}</pre>}
          {!passed && result.plain && <p>{result.plain}</p>}
          {!passed && step.expectError && result.status !== "error" && <p>That ran without stopping. Type exactly what the task asks.</p>}
          {passed && step.after && <p className="max-w-[62ch] text-a-stand">{step.after}</p>}
          {!passed && !toldWhy && (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (why.trim()) setToldWhy(true);
              }}
            >
              <input
                aria-label="What do you think is wrong?"
                placeholder="What do you think is wrong?"
                value={why}
                autoComplete="off"
                onChange={(e) => setWhy(e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-a-wire bg-a-alt px-3 py-2 text-base outline-none focus:border-a-acc"
              />
              <Button type="submit" variant="outline" disabled={!why.trim()}>
                That is my guess
              </Button>
            </form>
          )}
          {passed && (
            <div>
              <Button onClick={() => onDone(code.replace(/\s+$/, ""), shown)}>Next</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
