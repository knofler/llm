"use client";

import { Button } from "@/components/ui/button";
import { program } from "@/lib/type/program";

export function ProgramView({ lines }: { lines: Record<string, string> }) {
  const typed = Object.keys(lines).length;

  const download = () => {
    const url = URL.createObjectURL(new Blob([program(lines)], { type: "text/x-python" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "mymodel.py";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <details className="rounded-[10px] border border-a-rule bg-a-panel p-4">
      <summary className="cursor-pointer font-display font-semibold">My program</summary>
      {typed ? (
        <div className="mt-3 grid gap-3">
          <pre className="max-h-[420px] overflow-auto rounded-md bg-a-alt p-3 font-mono text-[13px] leading-relaxed">{program(lines)}</pre>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={download}>Download mymodel.py</Button>
            <span className="text-sm text-a-cap">It runs in ordinary Python 3 with numpy.</span>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-a-stand">Nothing yet. Every line that is accepted lands here.</p>
      )}
    </details>
  );
}
