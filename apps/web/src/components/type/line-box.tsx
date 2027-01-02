"use client";

import { useRef } from "react";

const SYMBOLS = ["(", ")", "[", "]", "{", "}", '"', "'", "=", "+", "-", "*", ":", ".", ",", "_", "&", "<", ">", "\\"];

// Phone keyboards like to swap in curly quotes; Python cannot read them.
const straight = (s: string) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

// One line, or a small block typed line by line. No paste, no completion.
export function LineBox({ value, onChange, onRun, disabled }: { value: string; onChange: (v: string) => void; onRun: () => void; disabled: boolean }) {
  const box = useRef<HTMLTextAreaElement>(null);

  const insert = (text: string) => {
    const el = box.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    onChange(value.slice(0, a) + text + value.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + text.length, a + text.length);
    });
  };

  const onEnter = () => {
    const el = box.current!;
    const line = value.slice(0, el.selectionStart).split("\n").pop() ?? "";
    const block = value.includes("\n") || line.trimEnd().endsWith(":");
    // An empty line closes a block.
    if (!block || (line.trim() === "" && el.selectionStart === value.length)) return onRun();
    const indent = line.match(/^ */)![0] + (line.trimEnd().endsWith(":") ? "    " : "");
    insert("\n" + indent);
  };

  const key = "min-h-10 min-w-10 cursor-pointer rounded-md border border-a-rule bg-a-panel px-2 font-mono text-[15px] text-a-fg hover:bg-a-node disabled:opacity-40";

  return (
    <div className="grid gap-2">
      <textarea
        ref={box}
        aria-label="Your line of Python"
        data-testid="line-box"
        value={value}
        disabled={disabled}
        rows={Math.max(1, value.split("\n").length)}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onPaste={(e) => e.preventDefault()}
        onDrop={(e) => e.preventDefault()}
        onChange={(e) => onChange(straight(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onEnter();
          } else if (e.key === "Tab" && !e.shiftKey && value.includes("\n")) {
            e.preventDefault();
            insert("    ");
          }
        }}
        className="w-full resize-none overflow-x-auto whitespace-pre rounded-lg border border-a-wire bg-a-alt px-3 py-3 font-mono text-base leading-relaxed text-a-fg outline-none focus:border-a-acc disabled:opacity-50"
      />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Symbols">
        {SYMBOLS.map((s) => (
          <button key={s} type="button" className={key} disabled={disabled} onClick={() => insert(s)}>
            {s}
          </button>
        ))}
        <button type="button" className={key} disabled={disabled} onClick={() => insert("    ")}>
          indent
        </button>
        <button type="button" className={key} disabled={disabled} onClick={() => insert("\n")}>
          new line
        </button>
      </div>
    </div>
  );
}
