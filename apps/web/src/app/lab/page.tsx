"use client";

import { TrainingLab } from "@/components/lab/lab";
import { useTrack } from "@/lib/track";

export default function LabPage() {
  const { track, setTrack } = useTrack();
  if (track === "kids") {
    return (
      <main className="mx-auto grid max-w-[640px] justify-items-center gap-5 pt-16 pb-20 text-center pl-[max(16px,env(safe-area-inset-left,0px))] pr-[max(16px,env(safe-area-inset-right,0px))]">
        <h1 className="font-kid text-[clamp(30px,5vw,44px)] font-bold leading-tight">The lab is for grown-ups</h1>
        <p className="font-kidbody text-xl leading-relaxed">It has big charts and lots of numbers. Ask a grown-up to open it with you!</p>
        <button
          type="button"
          onClick={() => setTrack("adults")}
          className="cursor-pointer rounded-full border-[2.5px] border-k-ink bg-k-mustard px-5 py-2.5 font-kid text-lg font-bold leading-none shadow-[0_4px_0_var(--color-k-ink)] active:translate-y-[3px] active:shadow-[0_1px_0_var(--color-k-ink)]"
        >
          Switch to the grown-up track
        </button>
      </main>
    );
  }
  return <TrainingLab />;
}
