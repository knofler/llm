"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { STAGES } from "@/content/ladder";
import { useTrack } from "@/lib/track";
import { cn } from "@/lib/utils";

/** Back / next links under every stage, so a learner never has to go home to move on. */
export function StageNav() {
  const { track } = useTrack();
  const kids = track === "kids";
  const n = Number(usePathname().match(/\/learn\/(\d+)/)?.[1] ?? 0);
  if (!n) return null;
  const prev = STAGES.find((s) => s.n === n - 1);
  const next = STAGES.find((s) => s.n === n + 1);
  const name = (s: (typeof STAGES)[number]) => (kids ? s.kids : s.plain);
  const unit = kids ? "Chapter" : "Stage";

  const base = kids
    ? "grid gap-1 rounded-2xl border-[2.5px] border-k-ink px-4 py-3 font-kid shadow-[0_4px_0_var(--color-k-ink)] active:translate-y-[3px] active:shadow-[0_1px_0_var(--color-k-ink)]"
    : "grid gap-1 rounded-[10px] border px-4 py-3 transition-colors hover:bg-a-node";
  const small = kids ? "text-sm font-semibold text-k-soft" : "font-mono text-[11px] uppercase tracking-[0.08em] text-a-cap";
  const big = kids ? "text-lg font-bold leading-tight" : "font-display text-base font-semibold leading-tight";

  return (
    <nav
      aria-label={`${unit} navigation`}
      className={cn(
        "mx-auto grid w-full max-w-[1100px] grid-cols-2 gap-3 pb-14 pl-[max(20px,env(safe-area-inset-left,0px))] pr-[max(20px,env(safe-area-inset-right,0px))]",
      )}
    >
      {prev ? (
        <Link href={`/learn/${prev.n}`} className={cn(base, kids ? "bg-k-page" : "border-a-wire")}>
          <span className={small}>
            ← {unit} {prev.n}
          </span>
          <span className={big}>{name(prev)}</span>
        </Link>
      ) : (
        <Link href="/" className={cn(base, kids ? "bg-k-page" : "border-a-wire")}>
          <span className={small}>← Start</span>
          <span className={big}>{kids ? "All chapters" : "All stages"}</span>
        </Link>
      )}
      {next ? (
        <Link href={`/learn/${next.n}`} className={cn(base, "text-right", kids ? "bg-k-mustard" : "border-a-acc bg-a-panel")}>
          <span className={cn(small, !kids && "text-a-acc")}>
            {unit} {next.n} →
          </span>
          <span className={big}>{name(next)}</span>
        </Link>
      ) : kids ? (
        <Link href="/" className={cn(base, "bg-k-mustard text-right")}>
          <span className={small}>You did it! →</span>
          <span className={big}>All chapters</span>
        </Link>
      ) : (
        <Link href="/lab" className={cn(base, "border-a-acc bg-a-panel text-right")}>
          <span className={cn(small, "text-a-acc")}>Next →</span>
          <span className={big}>Training lab</span>
        </Link>
      )}
    </nav>
  );
}
