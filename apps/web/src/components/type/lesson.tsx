"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { STAGES } from "@/content/ladder";
import { TYPE_STAGES, type Step } from "@/content/type";
import { useProgress, type Progress } from "@/lib/type/progress";
import { Python, type Result } from "@/lib/type/python";
import { ProgramView } from "./program-view";
import { StepPanel } from "./step-panel";

type Ref = { stage: number; index: number };
type Mode = { name: "learn" } | { name: "blank" | "recall"; queue: Ref[] };

const stepAt = (r: Ref): Step => TYPE_STAGES[r.stage].steps[r.index];
const kept = (s: Step) => s.kind !== "break";

/** The first stage that still has a step to do, or TYPE_STAGES.length. */
export const firstOpen = (p: Progress) => {
  const i = TYPE_STAGES.findIndex((s) => s.steps.some((step) => !p.done[step.id]));
  return i < 0 ? TYPE_STAGES.length : i;
};

export function Lesson({ n }: { n: number }) {
  const { progress, update } = useProgress();
  if (!progress) return <p className="font-mono text-sm text-a-cap">Loading…</p>;
  if (n > firstOpen(progress))
    return (
      <p>
        This stage builds on the lines before it.{" "}
        <Link className="text-a-acc underline underline-offset-4" href={`/type/${firstOpen(progress)}`}>
          Go to stage {firstOpen(progress)}
        </Link>
      </p>
    );
  return <Open n={n} progress={progress} update={update} />;
}

function Open({ n, progress, update }: { n: number; progress: Progress; update: (f: (p: Progress) => Progress) => void }) {
  const stage = TYPE_STAGES[n];
  const python = useRef<Python | null>(null);
  const [memory, setMemory] = useState<[string, string][]>([]);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [broken, setBroken] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<Mode>({ name: "learn" });

  const open = stage.steps.findIndex((s) => !progress.done[s.id]);
  const here: Ref | null = mode.name === "learn" ? (open < 0 ? null : { stage: n, index: open }) : (mode.queue[0] ?? null);
  const at = here ? `${here.stage}.${here.index}` : "end";

  // Lines from earlier stages that were shown, and are due to be typed again.
  const owed: Ref[] = TYPE_STAGES.slice(0, n).flatMap((s) => s.steps.flatMap((step, index) => (progress.owed[step.id] && kept(step) ? [{ stage: s.n, index }] : [])));

  // Memory is always rebuilt from the accepted lines that come before this step.
  const lines = useRef(progress.lines);
  useEffect(() => {
    lines.current = progress.lines;
  }, [progress.lines]);

  useEffect(
    () => () => {
      python.current?.close();
      python.current = null;
    },
    [],
  );

  useEffect(() => {
    let stale = false;
    const py = (python.current ??= new Python());
    const upTo = here ?? { stage: n, index: TYPE_STAGES[n].steps.length };
    (async () => {
      setReady(false);
      setBroken("");
      try {
        await py.ready;
        if (stale) return;
        await py.reset(TYPE_STAGES.slice(0, upTo.stage + 1).map((s) => s.given).join("\n"));
        let mem: [string, string][] = [];
        for (const s of TYPE_STAGES.slice(0, upTo.stage + 1)) {
          for (const [i, step] of s.steps.entries()) {
            const code = lines.current[step.id];
            if (!kept(step) || !code || (s.n === upTo.stage && i >= upTo.index)) continue;
            if (stale) return;
            const r = await py.run({ code, replay: true });
            if (r.status !== "accepted") throw new Error(`A saved line no longer runs: ${code}\n${r.error}`);
            mem = r.memory;
          }
        }
        if (stale) return;
        setMemory(mem);
        setReady(true);
      } catch (e) {
        const why = (e as Error).message;
        if (!stale && why !== "stopped" && why !== "closed") setBroken(why);
      }
    })();
    return () => {
      stale = true;
    };
    // `at` stands for `here`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, n, attempt]);

  const onRun = useCallback(
    async (code: string): Promise<Result | null> => {
      const step = stepAt(here!);
      setRunning(true);
      try {
        const r = await python.current!.run({ code, check: step.check, makes: step.makes, keep: kept(step) });
        setMemory(r.memory);
        return r;
      } catch (e) {
        if ((e as Error).message !== "stopped") setBroken((e as Error).message);
        return null;
      } finally {
        setRunning(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [at],
  );

  const onStop = () => {
    python.current?.stop();
    setRunning(false);
    setAttempt((a) => a + 1);
  };

  const onDone = (code: string, shown: boolean) => {
    const step = stepAt(here!);
    update((p) => {
      const left = { ...p.owed };
      if (shown) left[step.id] = 2;
      else if (mode.name !== "learn" && left[step.id]) {
        left[step.id] -= 1;
        if (!left[step.id]) delete left[step.id];
      }
      const blank = mode.name === "blank" && mode.queue.length === 1 ? { ...p.blank, [n]: true as const } : p.blank;
      return {
        lines: kept(step) ? { ...p.lines, [step.id]: code } : p.lines,
        done: { ...p.done, [step.id]: true },
        owed: left,
        blank,
      };
    });
    if (mode.name !== "learn") setMode(mode.queue.length > 1 ? { name: mode.name, queue: mode.queue.slice(1) } : { name: "learn" });
    window.scrollTo({ top: 0 });
  };

  const fromBlank = () => setMode({ name: "blank", queue: stage.steps.flatMap((s, index) => (kept(s) ? [{ stage: n, index }] : [])) });

  return (
    <div className="grid gap-6">
      <header className="grid gap-2">
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-a-acc">Stage {n} · type it yourself</span>
        <h1 className="font-display text-[clamp(28px,4vw,40px)] font-semibold leading-tight tracking-tight">{stage.title}</h1>
        <p className="max-w-[62ch] text-a-stand">{stage.intro}</p>
        <ol className="flex flex-wrap gap-1.5" aria-label="Steps">
          {stage.steps.map((s, i) => (
            <li key={s.id} className={`h-1.5 w-8 rounded-full ${progress.done[s.id] ? "bg-a-acc" : i === open ? "bg-a-cap" : "bg-a-rule"}`}>
              <span className="sr-only">
                {s.title}: {progress.done[s.id] ? "done" : "to do"}
              </span>
            </li>
          ))}
        </ol>
      </header>

      {stage.given && (
        <div className="grid gap-2 rounded-[10px] border border-dashed border-a-wire p-4">
          <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-a-cap">Already in memory, given by the course</span>
          <pre className="overflow-x-auto font-mono text-[13px] text-a-stand">{stage.given}</pre>
          {stage.givenNote && <p className="max-w-[62ch] text-sm text-a-stand">{stage.givenNote}</p>}
        </div>
      )}

      <div className="rounded-[10px] border border-a-rule bg-a-alt p-3" data-testid="memory">
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-a-cap">Memory</span>
        <ul className="mt-2 flex flex-wrap gap-2">
          {memory.map(([name, shape]) => (
            <li key={name} className="rounded-md border border-a-rule bg-a-node px-2 py-1 font-mono text-xs">
              <b>{name}</b> <span className="text-a-cap">{shape}</span>
            </li>
          ))}
          {!memory.length && <li className="font-mono text-xs text-a-cap">empty</li>}
        </ul>
      </div>

      {broken ? (
        <div role="alert" className="grid justify-items-start gap-2 rounded-[10px] border border-a-acc p-4">
          <pre className="whitespace-pre-wrap font-mono text-sm">{broken}</pre>
          <p className="text-a-stand">Check your connection, then try again. Your lines are still saved.</p>
          <Button onClick={() => (python.current?.stop(), setAttempt((a) => a + 1))}>Try again</Button>
        </div>
      ) : (
        !ready && <p className="font-mono text-sm text-a-cap">Starting Python in your browser. The first time takes a few seconds.</p>
      )}

      {mode.name !== "learn" && here && (
        <p className="font-mono text-sm text-a-acc">
          {mode.name === "blank" ? "From blank" : "Recall"}: {mode.queue.length} to type, task sentences only.{" "}
          <button type="button" className="cursor-pointer underline underline-offset-4" onClick={() => setMode({ name: "learn" })}>
            Leave
          </button>
        </p>
      )}

      {mode.name === "learn" && owed.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-a-acc p-4">
          <span>
            {owed.length} shown {owed.length === 1 ? "line is" : "lines are"} due to be typed again.
          </span>
          <Button variant="outline" onClick={() => setMode({ name: "recall", queue: owed })}>
            Type them now
          </Button>
        </div>
      )}

      {here ? (
        <StepPanel key={`${mode.name}-${at}`} step={stepAt(here)} learning={mode.name === "learn"} ready={ready} running={running} onRun={onRun} onStop={onStop} onDone={onDone} />
      ) : (
        <Finished n={n} blank={Boolean(progress.blank[n])} onBlank={fromBlank} />
      )}

      <ProgramView lines={progress.lines} />
    </div>
  );
}

function Finished({ n, blank, onBlank }: { n: number; blank: boolean; onBlank: () => void }) {
  const stage = TYPE_STAGES[n];
  // Plain words first; the real names come at the end of the stage that earns them.
  const names = n === 2 ? STAGES[0].terms : [];
  return (
    <div className="grid gap-4 rounded-[10px] border border-a-acc bg-a-panel p-5" data-testid="stage-done">
      <b className="font-display text-xl font-semibold">Stage {n} done</b>
      <p className="max-w-[62ch] text-a-stand">{stage.done}</p>
      {names.length > 0 && (
        <p>
          You have earned the real names: <b className="text-a-acc">{names.join(", ")}</b>.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={onBlank}>
          {blank ? "From blank again" : "Wipe it and type it from blank"}
        </Button>
        {n + 1 < TYPE_STAGES.length ? (
          <Button asChild>
            <Link href={`/type/${n + 1}`}>Stage {n + 1} →</Link>
          </Button>
        ) : (
          <span className="text-a-stand">Stages after this one are not built yet.</span>
        )}
      </div>
    </div>
  );
}
