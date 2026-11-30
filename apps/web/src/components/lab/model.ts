// The training lab's model: a tiny next-letter predictor that trains in the
// browser, with every forward and backward step written out by hand.
//
// Two shapes:
//  - "table": one row of scores per letter (a bigram). Sees 1 letter back.
//  - "net":   each of the last k letters becomes a short list of numbers (an
//             embedding), they are joined, pass through one tanh layer, and a
//             final layer scores every possible next letter (an MLP).
//
// Words are wrapped in "." so the model also learns where words start and end.

export type Kind = "table" | "net";

export type Config = {
  words: string[];
  kind: Kind;
  context: number; // letters looked back (table is always 1)
  dims: number; // numbers per letter (net only)
  hidden: number; // tanh layer size (net only)
  lr: number; // step size
  batch: number; // examples per step, 0 = all
  steps: number;
  holdout: number; // fraction of words kept back for checking, 0 = none
  seed: number;
};

export const END = ".";

export type Data = {
  vocab: string[];
  index: Map<string, number>;
  train: Example[];
  check: Example[];
  trainWords: string[];
  checkWords: string[];
};
type Example = { ctx: number[]; next: number };

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function cleanWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

export function buildData(words: string[], context: number, holdout: number, seed: number): Data {
  const vocab = [END, ...[...new Set(words.join(""))].sort()];
  const index = new Map(vocab.map((c, i) => [c, i]));
  let trainWords = words;
  let checkWords: string[] = [];
  if (holdout > 0 && words.length >= 4) {
    const r = rng(seed ^ 0x9e37);
    const shuffled = [...words].map((w) => [r(), w] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const n = Math.max(1, Math.round(words.length * holdout));
    checkWords = shuffled.slice(0, n);
    trainWords = shuffled.slice(n);
  }
  const toExamples = (ws: string[]) =>
    ws.flatMap((w) => {
      const ids = [...w].map((c) => index.get(c) ?? 0);
      const out: Example[] = [];
      let ctx = Array(context).fill(0);
      for (const id of [...ids, 0]) {
        out.push({ ctx, next: id });
        ctx = [...ctx.slice(1), id];
      }
      return out;
    });
  return { vocab, index, train: toExamples(trainWords), check: toExamples(checkWords), trainWords, checkWords };
}

/** The lowest score any model that sees `context` letters can reach on these examples. */
export function floorOf(examples: Example[]): number {
  if (!examples.length) return 0;
  const byCtx = new Map<string, Map<number, number>>();
  for (const e of examples) {
    const key = e.ctx.join(",");
    const row = byCtx.get(key) ?? new Map<number, number>();
    row.set(e.next, (row.get(e.next) ?? 0) + 1);
    byCtx.set(key, row);
  }
  let sum = 0;
  for (const e of examples) {
    const row = byCtx.get(e.ctx.join(","))!;
    let total = 0;
    for (const v of row.values()) total += v;
    sum -= Math.log(row.get(e.next)! / total);
  }
  return sum / examples.length;
}

export class Model {
  readonly V: number;
  readonly k: number;
  readonly d: number;
  readonly h: number;
  readonly kind: Kind;
  // net: E[V*d], W1[h*(k*d)], b1[h], W2[V*h], b2[V]. table: T[V*V] (row = current letter).
  E: Float64Array;
  W1: Float64Array;
  b1: Float64Array;
  W2: Float64Array;
  b2: Float64Array;
  T: Float64Array;

  constructor(V: number, cfg: Pick<Config, "kind" | "context" | "dims" | "hidden" | "seed">) {
    this.V = V;
    this.kind = cfg.kind;
    this.k = cfg.kind === "table" ? 1 : cfg.context;
    this.d = cfg.dims;
    this.h = cfg.hidden;
    const r = rng(cfg.seed);
    const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    const fill = (n: number, scale: number) => Float64Array.from({ length: n }, () => gauss() * scale);
    if (cfg.kind === "table") {
      this.T = new Float64Array(V * V);
      this.E = this.W1 = this.b1 = this.W2 = this.b2 = new Float64Array(0);
    } else {
      const inp = this.k * this.d;
      this.E = fill(V * this.d, 1);
      this.W1 = fill(this.h * inp, 1 / Math.sqrt(inp));
      this.b1 = new Float64Array(this.h);
      this.W2 = fill(V * this.h, 0.1 / Math.sqrt(this.h));
      this.b2 = new Float64Array(V);
      this.T = new Float64Array(0);
    }
  }

  get size(): number {
    return this.T.length + this.E.length + this.W1.length + this.b1.length + this.W2.length + this.b2.length;
  }

  /** Shares (softmax) for the next letter after `ctx`, at a given temperature. */
  shares(ctx: number[], temperature = 1): Float64Array {
    const logits = this.forward(ctx).logits;
    return softmax(logits, temperature);
  }

  private forward(ctx: number[]) {
    const { V, k, d, h } = this;
    if (this.kind === "table") {
      const row = ctx[ctx.length - 1];
      return { logits: this.T.subarray(row * V, row * V + V), x: null, a: null };
    }
    const inp = k * d;
    const x = new Float64Array(inp);
    for (let i = 0; i < k; i++) for (let j = 0; j < d; j++) x[i * d + j] = this.E[ctx[i] * d + j];
    const a = new Float64Array(h);
    for (let u = 0; u < h; u++) {
      let s = this.b1[u];
      const off = u * inp;
      for (let i = 0; i < inp; i++) s += this.W1[off + i] * x[i];
      a[u] = Math.tanh(s);
    }
    const logits = new Float64Array(V);
    for (let o = 0; o < V; o++) {
      let s = this.b2[o];
      const off = o * h;
      for (let u = 0; u < h; u++) s += this.W2[off + u] * a[u];
      logits[o] = s;
    }
    return { logits, x, a };
  }

  /** Average score (cross-entropy) over examples, without learning. */
  score(examples: Example[]): number {
    if (!examples.length) return NaN;
    let sum = 0;
    for (const e of examples) {
      const p = softmax(this.forward(e.ctx).logits, 1);
      sum -= Math.log(Math.max(p[e.next], 1e-12));
    }
    return sum / examples.length;
  }

  /** One learning step on a batch: score it, work out which way each number should move, move it. */
  step(batch: Example[], lr: number): number {
    const { V, k, d, h } = this;
    const n = batch.length;
    if (this.kind === "table") {
      const g = new Float64Array(V * V);
      let sum = 0;
      for (const e of batch) {
        const row = e.ctx[e.ctx.length - 1];
        const p = softmax(this.T.subarray(row * V, row * V + V), 1);
        sum -= Math.log(Math.max(p[e.next], 1e-12));
        for (let o = 0; o < V; o++) g[row * V + o] += (p[o] - (o === e.next ? 1 : 0)) / n;
      }
      for (let i = 0; i < g.length; i++) this.T[i] -= lr * g[i];
      return sum / n;
    }
    const inp = k * d;
    const gE = new Float64Array(this.E.length);
    const gW1 = new Float64Array(this.W1.length);
    const gb1 = new Float64Array(h);
    const gW2 = new Float64Array(this.W2.length);
    const gb2 = new Float64Array(V);
    let sum = 0;
    for (const e of batch) {
      const { logits, x, a } = this.forward(e.ctx);
      const p = softmax(logits, 1);
      sum -= Math.log(Math.max(p[e.next], 1e-12));
      // dScore/dlogit = share - (1 for the right letter)
      const da = new Float64Array(h);
      for (let o = 0; o < V; o++) {
        const dl = (p[o] - (o === e.next ? 1 : 0)) / n;
        gb2[o] += dl;
        const off = o * h;
        for (let u = 0; u < h; u++) {
          gW2[off + u] += dl * a![u];
          da[u] += dl * this.W2[off + u];
        }
      }
      const dx = new Float64Array(inp);
      for (let u = 0; u < h; u++) {
        const dz = da[u] * (1 - a![u] * a![u]);
        gb1[u] += dz;
        const off = u * inp;
        for (let i = 0; i < inp; i++) {
          gW1[off + i] += dz * x![i];
          dx[i] += dz * this.W1[off + i];
        }
      }
      for (let i = 0; i < k; i++) for (let j = 0; j < d; j++) gE[e.ctx[i] * d + j] += dx[i * d + j];
    }
    const move = (w: Float64Array, g: Float64Array) => {
      for (let i = 0; i < w.length; i++) w[i] -= lr * g[i];
    };
    move(this.E, gE);
    move(this.W1, gW1);
    move(this.b1, gb1);
    move(this.W2, gW2);
    move(this.b2, gb2);
    return sum / n;
  }

  /** Write a new word one letter at a time by drawing from the shares. */
  write(r: () => number, temperature: number, max = 14): number[] {
    let ctx = Array(this.k).fill(0);
    const out: number[] = [];
    for (let i = 0; i < max; i++) {
      const p = this.shares(ctx, temperature);
      let x = r();
      let pick = p.length - 1;
      for (let o = 0; o < p.length; o++) {
        x -= p[o];
        if (x <= 0) {
          pick = o;
          break;
        }
      }
      if (pick === 0) break;
      out.push(pick);
      ctx = [...ctx.slice(1), pick];
    }
    return out;
  }
}

export function softmax(logits: ArrayLike<number>, temperature: number): Float64Array {
  const t = Math.max(temperature, 1e-3);
  let max = -Infinity;
  for (let i = 0; i < logits.length; i++) max = Math.max(max, logits[i] / t);
  const out = new Float64Array(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    out[i] = Math.exp(logits[i] / t - max);
    sum += out[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

export function spell(ids: number[], vocab: string[]): string {
  return ids.map((i) => vocab[i]).join("");
}

/** A training run: owns the model and the batch sampler, and records every score. */
export class Run {
  cfg: Config;
  data: Data;
  model: Model;
  floor: number;
  start: number;
  done = 0;
  train: number[] = [];
  check: { step: number; score: number }[] = [];
  private r: () => number;

  constructor(cfg: Config) {
    this.cfg = cfg;
    const k = cfg.kind === "table" ? 1 : cfg.context;
    this.data = buildData(cfg.words, k, cfg.holdout, cfg.seed);
    this.model = new Model(this.data.vocab.length, cfg);
    this.floor = floorOf(this.data.train);
    this.start = Math.log(this.data.vocab.length);
    this.r = rng(cfg.seed * 7 + 1);
    if (this.data.check.length) this.check.push({ step: 0, score: this.model.score(this.data.check) });
  }

  get finished() {
    return this.done >= this.cfg.steps;
  }

  /** How often the held-back words are scored. */
  get every() {
    return Math.max(1, Math.round(this.cfg.steps / 60));
  }

  tick(n: number) {
    const { train } = this.data;
    for (let i = 0; i < n && !this.finished; i++) {
      let batch = train;
      if (this.cfg.batch > 0 && this.cfg.batch < train.length) {
        batch = Array.from({ length: this.cfg.batch }, () => train[Math.floor(this.r() * train.length)]);
      }
      const s = this.model.step(batch, this.cfg.lr);
      this.train.push(Number.isFinite(s) ? s : 99);
      this.done++;
      if (this.data.check.length && (this.done % this.every === 0 || this.finished)) {
        this.check.push({ step: this.done, score: this.model.score(this.data.check) });
      }
    }
  }

  samples(count: number, temperature: number, seed = 1): string[] {
    const r = rng(seed);
    return Array.from({ length: count }, () => spell(this.model.write(r, temperature), this.data.vocab) || "·");
  }
}
