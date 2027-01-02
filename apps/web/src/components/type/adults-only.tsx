"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useTrack } from "@/lib/track";

// This track is for grown-ups; it has no kids' skin.
export function AdultsOnly({ children }: { children: ReactNode }) {
  const { track, setTrack } = useTrack();
  return (
    <main className="mx-auto grid max-w-[760px] gap-6 pt-10 pb-24 pl-[max(20px,env(safe-area-inset-left,0px))] pr-[max(20px,env(safe-area-inset-right,0px))]">
      {track === "kids" ? (
        <div className="grid justify-items-start gap-3">
          <p>Typing the model yourself is for grown-ups. Pip&apos;s chapters are on the front page.</p>
          <Button onClick={() => setTrack("adults")}>I am a grown-up</Button>
        </div>
      ) : (
        children
      )}
    </main>
  );
}
