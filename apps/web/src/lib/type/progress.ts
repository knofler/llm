"use client";

import { useCallback, useSyncExternalStore } from "react";

// Kept on this device only.
export type Progress = {
  /** Accepted lines by step id, in the spelling you used. */
  lines: Record<string, string>;
  /** Steps finished, including the ones that are thrown away. */
  done: Record<string, true>;
  /** Steps you asked to be shown: how many clean retypes are still owed. */
  owed: Record<string, number>;
  /** Stages retyped from blank. */
  blank: Record<string, true>;
};

const KEY = "llm-type-v1";
const EMPTY: Progress = { lines: {}, done: {}, owed: {}, blank: {} };

let cache: { raw: string | null; value: Progress } = { raw: null, value: EMPTY };

function read(): Progress {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return cache.value;
  }
  if (raw !== cache.raw) {
    try {
      cache = { raw, value: { ...EMPTY, ...(raw ? JSON.parse(raw) : {}) } };
    } catch {
      cache = { raw, value: EMPTY };
    }
  }
  return cache.value;
}

const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", fn);
  };
}

/** null while the page is still on the server's copy. */
export function useProgress() {
  const progress = useSyncExternalStore<Progress | null>(subscribe, read, () => null);
  const update = useCallback((change: (p: Progress) => Progress) => {
    const value = change(read());
    const raw = JSON.stringify(value);
    try {
      localStorage.setItem(KEY, raw);
      cache = { raw, value };
    } catch {
      cache = { raw: cache.raw, value };
    }
    listeners.forEach((fn) => fn());
  }, []);
  return { progress, update };
}
