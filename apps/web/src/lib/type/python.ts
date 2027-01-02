"use client";

// The page's side of public/type/worker.js. Stopping a line means ending the
// worker and starting a fresh one; memory is then rebuilt from accepted lines.

// Bump when anything in public/type changes, so no stale copy is used.
const VERSION = "1";

export type Result = {
  status: "accepted" | "wrong" | "error";
  value: string | null;
  printed: string;
  error: string | null;
  plain: string | null;
  note: string | null;
  memory: [string, string][];
};

export type Run = { code: string; check?: string; makes?: string[]; keep?: boolean; replay?: boolean };

type Waiting = { resolve: (r: Result | undefined) => void; reject: (e: Error) => void };

export class Python {
  private worker!: Worker;
  private waiting = new Map<number, Waiting>();
  private next = 1;
  ready!: Promise<unknown>;

  constructor() {
    this.spawn();
  }

  private spawn() {
    this.worker = new Worker(`/type/worker.js?v=${VERSION}`, { type: "module" });
    this.ready = new Promise((resolve, reject) => {
      this.waiting.set(0, { resolve, reject });
    });
    this.ready.catch(() => {});
    this.worker.onmessage = ({ data }) => {
      const w = this.waiting.get(data.id);
      if (!w) return;
      this.waiting.delete(data.id);
      if (data.ok) w.resolve(data.result);
      else w.reject(new Error(data.error));
    };
    this.worker.onerror = () => this.fail("Python could not be started.");
  }

  private fail(why: string) {
    for (const w of this.waiting.values()) w.reject(new Error(why));
    this.waiting.clear();
  }

  private send(message: object) {
    const id = this.next++;
    return new Promise<Result | undefined>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ ...message, id });
    });
  }

  reset(given: string) {
    return this.send({ op: "reset", given });
  }

  run(run: Run) {
    return this.send({ op: "run", ...run }) as Promise<Result>;
  }

  stop() {
    this.worker.terminate();
    this.fail("stopped");
    this.spawn();
  }

  close() {
    this.worker.terminate();
    this.fail("closed");
  }
}
