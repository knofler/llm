"use client";

import { cn } from "@/lib/utils";

export type Series = {
  label: string;
  train: number[];
  check: { step: number; score: number }[];
  steps: number;
  /** Best possible loss, when it is known (NaN for real models: nobody knows it). */
  floor: number;
  /** Batched runs get a thin raw line plus a bold smoothed line. */
  noisy: boolean;
};

export type Pin = { n: number; step: number; loss: number };

const ACC = "#ff7a1f";
const CHECK = "#f2c14e";
const GHOST = "#5a5650";
const RULE = "#292725";

/** Exponential moving average, the same smoothing TensorBoard's slider applies. */
export function smooth(xs: number[], weight = 0.95): number[] {
  const out: number[] = [];
  let last = xs[0] ?? 0;
  let debias = 0;
  for (let i = 0; i < xs.length; i++) {
    last = last * weight + (1 - weight) * xs[i];
    debias = debias * weight + (1 - weight);
    out.push(last / debias);
  }
  return out;
}

export function lowest(check: Series["check"]) {
  return check.length ? check.reduce((a, b) => (b.score < a.score ? b : a)) : null;
}

export function LossChart({
  current,
  ghosts,
  start,
  pins = [],
  className,
}: {
  current: Series | null;
  ghosts: Series[];
  start: number;
  pins?: Pin[];
  className?: string;
}) {
  const all = [...ghosts, ...(current ? [current] : [])];
  const xMax = Math.max(1, ...all.map((s) => s.steps));
  const yMax = Math.max(1, Math.ceil(start * 1.25 * 2) / 2);
  const x = (step: number) => (step / xMax) * 100;
  const y = (loss: number) => 100 - (Math.min(Math.max(loss, 0), yMax) / yMax) * 100;
  const off = all.some((s) => s.train.some((v) => v > yMax));

  const path = (pts: [number, number][]) => pts.map(([s, l]) => `${x(s).toFixed(2)},${y(l).toFixed(2)}`).join(" ");
  const sample = (xs: number[]) => {
    const every = Math.max(1, Math.ceil(xs.length / 400));
    const pts: [number, number][] = [[0, start]];
    for (let i = 0; i < xs.length; i += every) pts.push([i + 1, xs[i]]);
    if (xs.length) pts.push([xs.length, xs[xs.length - 1]]);
    return path(pts);
  };
  const checkPath = (c: Series["check"]) => path(c.map((p) => [p.step, p.score]));
  const ticks = Array.from({ length: Math.floor(yMax / 0.5) + 1 }, (_, i) => i * 0.5).filter((t) => yMax <= 3 || t % 1 === 0);
  const best = current ? lowest(current.check) : null;

  return (
    <figure className={cn("grid gap-2", className)}>
      <div className="grid grid-cols-[34px_minmax(0,1fr)] gap-x-2">
        <div className="relative font-mono text-[10px] text-a-cap" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(t)}%` }}>
              {t.toFixed(1)}
            </span>
          ))}
        </div>
        <div className="relative aspect-[16/9] min-h-[200px] rounded-md border border-a-rule bg-a-page">
          <svg
            role="img"
            aria-label={current ? `Loss chart: ${current.train.length} of ${current.steps} steps, loss now ${(current.train.at(-1) ?? start).toFixed(2)}` : "Loss chart, empty until you train"}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
          >
            {ticks.map((t) => (
              <line key={t} x1="0" x2="100" y1={y(t)} y2={y(t)} stroke={RULE} strokeWidth="1" vectorEffect="non-scaling-stroke" />
            ))}
            <line x1="0" x2="100" y1={y(start)} y2={y(start)} stroke="#bcb8b0" strokeWidth="1.5" strokeDasharray="1 4" vectorEffect="non-scaling-stroke" />
            {ghosts.map((g, i) => (
              <g key={i} opacity={0.5 + (0.3 * i) / Math.max(1, ghosts.length)}>
                <polyline points={sample(g.noisy ? smooth(g.train) : g.train)} fill="none" stroke={GHOST} strokeWidth="2" vectorEffect="non-scaling-stroke" />
                {g.check.length > 1 && <polyline points={checkPath(g.check)} fill="none" stroke={GHOST} strokeWidth="2" strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />}
              </g>
            ))}
            {current && (
              <>
                {Number.isFinite(current.floor) && <line x1="0" x2="100" y1={y(current.floor)} y2={y(current.floor)} stroke="#9a958c" strokeWidth="1.5" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
                {current.noisy ? (
                  <>
                    <polyline points={sample(current.train)} fill="none" stroke={ACC} strokeOpacity="0.35" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                    <polyline points={sample(smooth(current.train))} fill="none" stroke={ACC} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                  </>
                ) : (
                  <polyline points={sample(current.train)} fill="none" stroke={ACC} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                )}
                {current.check.length > 1 && <polyline points={checkPath(current.check)} fill="none" stroke={CHECK} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />}
              </>
            )}
          </svg>
          {best && current && current.check.length > 2 && (
            <span
              data-testid="lab-best"
              aria-hidden="true"
              className="absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-a-fg"
              style={{ left: `${x(best.step)}%`, top: `${y(best.score)}%` }}
            />
          )}
          {pins.map((p) => (
            <span
              key={p.n}
              aria-hidden="true"
              className="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-a-acc-ink bg-a-acc font-mono text-xs font-bold text-a-acc-ink"
              style={{ left: `${x(p.step)}%`, top: `${y(p.loss)}%` }}
            >
              {p.n}
            </span>
          ))}
          {off && <span className="absolute top-1 right-2 font-mono text-[10px] text-a-acc">some points are off the top</span>}
        </div>
        <span />
        <div className="flex justify-between pt-1 font-mono text-[10px] text-a-cap">
          <span>0</span>
          <span>learning steps →</span>
          <span>{xMax}</span>
        </div>
      </div>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 pl-[42px] font-mono text-[11px] text-a-stand">
        <Key swatch="bg-a-acc">training loss</Key>
        {(current?.check.length ?? 0) > 1 && <Key swatch="bg-[#f2c14e]">checking loss (validation)</Key>}
        {(!current || Number.isFinite(current.floor)) && (
          <Key swatch="border-t-2 border-dashed border-a-cap" line>
            floor (best possible)
          </Key>
        )}
        <Key swatch="border-t-2 border-dotted border-a-stand" line>
          start: ln(vocabulary)
        </Key>
        {ghosts.length > 0 && <Key swatch="bg-[#5a5650]">earlier runs</Key>}
      </figcaption>
    </figure>
  );
}

function Key({ swatch, line, children }: { swatch: string; line?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <i className={cn("inline-block w-4", line ? "h-0" : "h-[3px] rounded-full", swatch)} />
      {children}
    </span>
  );
}
