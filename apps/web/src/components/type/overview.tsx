"use client";

import Link from "next/link";
import { TYPE_STAGES } from "@/content/type";
import { useProgress } from "@/lib/type/progress";
import { firstOpen } from "./lesson";
import { ProgramView } from "./program-view";

export function Overview() {
  const { progress } = useProgress();
  const open = progress ? firstOpen(progress) : 0;
  return (
    <>
      <header className="grid gap-3">
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-a-acc">Type it yourself</span>
        <h1 className="font-display text-[clamp(30px,4.5vw,46px)] font-semibold leading-[1.05] tracking-tight">Write the model yourself, one line at a time</h1>
        <p className="max-w-[62ch] text-a-stand">
          Each step gives you the idea, asks you to predict, and then you type the line. Python runs it here in your browser and the page checks what it did, never how you spelled it. Nothing is filled in for you.
        </p>
        <p className="max-w-[62ch] text-sm text-a-cap">Your lines are saved on this device only. The first visit downloads about 9 MB of Python.</p>
      </header>
      <ol className="grid gap-3">
        {TYPE_STAGES.map((s) => {
          const done = s.steps.filter((x) => progress?.done[x.id]).length;
          const inner = (
            <>
              <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-a-cap">
                Stage {s.n} · {done} of {s.steps.length} steps{progress?.blank[s.n] ? " · typed from blank" : ""}
              </span>
              <b className="font-display text-lg font-semibold">{s.title}</b>
              <span className="text-sm text-a-stand">{s.intro}</span>
            </>
          );
          return (
            <li key={s.n}>
              {s.n <= open ? (
                <Link href={`/type/${s.n}`} className="grid gap-1.5 rounded-[10px] border border-a-acc bg-a-panel p-4 hover:bg-a-node">
                  {inner}
                </Link>
              ) : (
                <div className="grid gap-1.5 rounded-[10px] border border-dashed border-a-wire p-4 opacity-70">{inner}</div>
              )}
            </li>
          );
        })}
      </ol>
      {progress && <ProgramView lines={progress.lines} />}
      <p className="text-sm text-a-cap">
        The text comes from Wikipedia.{" "}
        <Link href="/type/credits" className="underline underline-offset-4">
          Credits and licence
        </Link>
      </p>
    </>
  );
}
