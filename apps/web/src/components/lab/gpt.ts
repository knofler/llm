// A tiny decoder-only transformer (a GPT) with its own small autograd, in
// plain TypeScript. The same file trains in the browser (the lab) and in
// Docker (scripts/train.ts), so the chart on the page and the run on disk use
// identical maths.
//
//   text → characters (tokenizer) → ids
//   ids → token embedding + position embedding
//       → layers × [ layernorm → causal multi-head self-attention → + residual
//                    layernorm → MLP (GELU)                      → + residual ]
//       → final layernorm → unembedding → logits → softmax
//
// Everything is a 2-D tensor of rows × cols (rows = batch × time). Each op
// records a closure that pushes gradients back to its inputs; backward() runs
// them in reverse topological order. Training uses AdamW with gradient
// clipping. No imports, no enums, no parameter properties: Node runs this file
// directly with type stripping.

// ---------------------------------------------------------------- tensors

export type Tensor = {
  rows: number;
  cols: number;
  data: Float32Array;
  grad: Float32Array;
  prev: Tensor[];
  back: (() => void) | null;
};

function tensor(rows: number, cols: number, prev: Tensor[] = [], data?: Float32Array): Tensor {
  return { rows, cols, data: data ?? new Float32Array(rows * cols), grad: new Float32Array(rows * cols), prev, back: null };
}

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

function gauss(r: () => number) {
  return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
}

/** Row lookup: out[i] = table[ids[i]]. */
export function embed(table: Tensor, ids: number[]): Tensor {
  const C = table.cols;
  const out = tensor(ids.length, C, [table]);
  ids.forEach((id, i) => out.data.set(table.data.subarray(id * C, id * C + C), i * C));
  out.back = () => {
    ids.forEach((id, i) => {
      for (let c = 0; c < C; c++) table.grad[id * C + c] += out.grad[i * C + c];
    });
  };
  return out;
}

export function add(a: Tensor, b: Tensor): Tensor {
  const out = tensor(a.rows, a.cols, [a, b]);
  for (let i = 0; i < out.data.length; i++) out.data[i] = a.data[i] + b.data[i];
  out.back = () => {
    for (let i = 0; i < out.grad.length; i++) {
      a.grad[i] += out.grad[i];
      b.grad[i] += out.grad[i];
    }
  };
  return out;
}

/** x [N,K] @ w [K,M] (+ bias [1,M]). */
export function linear(x: Tensor, w: Tensor, bias?: Tensor): Tensor {
  const N = x.rows, K = x.cols, M = w.cols;
  if (w.rows !== K) throw new Error(`linear: ${N}x${K} @ ${w.rows}x${M}`);
  const out = tensor(N, M, bias ? [x, w, bias] : [x, w]);
  const X = x.data, W = w.data, O = out.data;
  for (let n = 0; n < N; n++) {
    const o = n * M;
    if (bias) O.set(bias.data, o);
    for (let k = 0; k < K; k++) {
      const xv = X[n * K + k];
      if (xv === 0) continue;
      const wr = k * M;
      for (let m = 0; m < M; m++) O[o + m] += xv * W[wr + m];
    }
  }
  out.back = () => {
    const G = out.grad, XG = x.grad, WG = w.grad;
    for (let n = 0; n < N; n++) {
      const g = n * M;
      for (let k = 0; k < K; k++) {
        const wr = k * M;
        const xv = X[n * K + k];
        let s = 0;
        for (let m = 0; m < M; m++) {
          s += G[g + m] * W[wr + m];
          WG[wr + m] += xv * G[g + m];
        }
        XG[n * K + k] += s;
      }
      if (bias) for (let m = 0; m < M; m++) bias.grad[m] += G[g + m];
    }
  };
  return out;
}

export function layernorm(x: Tensor, gain: Tensor, bias: Tensor, eps = 1e-5): Tensor {
  const N = x.rows, C = x.cols;
  const out = tensor(N, C, [x, gain, bias]);
  const xhat = new Float32Array(N * C);
  const rstd = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    let mu = 0;
    for (let c = 0; c < C; c++) mu += x.data[n * C + c];
    mu /= C;
    let v = 0;
    for (let c = 0; c < C; c++) v += (x.data[n * C + c] - mu) ** 2;
    rstd[n] = 1 / Math.sqrt(v / C + eps);
    for (let c = 0; c < C; c++) {
      const h = (x.data[n * C + c] - mu) * rstd[n];
      xhat[n * C + c] = h;
      out.data[n * C + c] = gain.data[c] * h + bias.data[c];
    }
  }
  out.back = () => {
    for (let n = 0; n < N; n++) {
      let mean1 = 0, mean2 = 0;
      for (let c = 0; c < C; c++) {
        const i = n * C + c;
        const dh = out.grad[i] * gain.data[c];
        mean1 += dh;
        mean2 += dh * xhat[i];
        gain.grad[c] += out.grad[i] * xhat[i];
        bias.grad[c] += out.grad[i];
      }
      mean1 /= C;
      mean2 /= C;
      for (let c = 0; c < C; c++) {
        const i = n * C + c;
        x.grad[i] += rstd[n] * (out.grad[i] * gain.data[c] - mean1 - xhat[i] * mean2);
      }
    }
  };
  return out;
}

const S2P = Math.sqrt(2 / Math.PI);

export function gelu(x: Tensor): Tensor {
  const out = tensor(x.rows, x.cols, [x]);
  for (let i = 0; i < x.data.length; i++) {
    const v = x.data[i];
    out.data[i] = 0.5 * v * (1 + Math.tanh(S2P * (v + 0.044715 * v * v * v)));
  }
  out.back = () => {
    for (let i = 0; i < x.data.length; i++) {
      const v = x.data[i];
      const th = Math.tanh(S2P * (v + 0.044715 * v * v * v));
      const d = 0.5 * (1 + th) + 0.5 * v * (1 - th * th) * S2P * (1 + 3 * 0.044715 * v * v);
      x.grad[i] += out.grad[i] * d;
    }
  };
  return out;
}

/**
 * Causal multi-head self-attention on q, k, v of shape [B*T, C].
 * Position t may only attend to positions s <= t. Returns the mixed values
 * and the attention weights [B][H][T][T] (zeros above the diagonal).
 */
export function attention(q: Tensor, k: Tensor, v: Tensor, B: number, T: number, H: number): { out: Tensor; probs: Float32Array } {
  const C = q.cols, D = C / H;
  if (!Number.isInteger(D)) throw new Error(`attention: ${C} not divisible by ${H} heads`);
  const scale = 1 / Math.sqrt(D);
  const out = tensor(B * T, C, [q, k, v]);
  const P = new Float32Array(B * H * T * T);
  for (let b = 0; b < B; b++)
    for (let h = 0; h < H; h++)
      for (let t = 0; t < T; t++) {
        const p = ((b * H + h) * T + t) * T;
        const qi = (b * T + t) * C + h * D;
        let max = -Infinity;
        for (let s = 0; s <= t; s++) {
          const ki = (b * T + s) * C + h * D;
          let dot = 0;
          for (let d = 0; d < D; d++) dot += q.data[qi + d] * k.data[ki + d];
          P[p + s] = dot * scale;
          if (P[p + s] > max) max = P[p + s];
        }
        let sum = 0;
        for (let s = 0; s <= t; s++) sum += P[p + s] = Math.exp(P[p + s] - max);
        for (let s = 0; s <= t; s++) {
          P[p + s] /= sum;
          const vi = (b * T + s) * C + h * D;
          for (let d = 0; d < D; d++) out.data[qi + d] += P[p + s] * v.data[vi + d];
        }
      }
  out.back = () => {
    const dp = new Float32Array(T);
    for (let b = 0; b < B; b++)
      for (let h = 0; h < H; h++)
        for (let t = 0; t < T; t++) {
          const p = ((b * H + h) * T + t) * T;
          const oi = (b * T + t) * C + h * D;
          let dot = 0;
          for (let s = 0; s <= t; s++) {
            const vi = (b * T + s) * C + h * D;
            let g = 0;
            for (let d = 0; d < D; d++) {
              g += out.grad[oi + d] * v.data[vi + d];
              v.grad[vi + d] += P[p + s] * out.grad[oi + d];
            }
            dp[s] = g;
            dot += g * P[p + s];
          }
          for (let s = 0; s <= t; s++) {
            const ds = P[p + s] * (dp[s] - dot) * scale;
            const ki = (b * T + s) * C + h * D;
            for (let d = 0; d < D; d++) {
              q.grad[oi + d] += ds * k.data[ki + d];
              k.grad[ki + d] += ds * q.data[oi + d];
            }
          }
        }
  };
  return { out, probs: P };
}

/** Mean cross-entropy of logits [N,V] against target ids. Returns a 1×1 tensor. */
export function crossEntropy(logits: Tensor, targets: number[]): Tensor {
  const N = logits.rows, V = logits.cols;
  const out = tensor(1, 1, [logits]);
  const probs = new Float32Array(N * V);
  let loss = 0;
  for (let n = 0; n < N; n++) {
    let max = -Infinity;
    for (let j = 0; j < V; j++) max = Math.max(max, logits.data[n * V + j]);
    let sum = 0;
    for (let j = 0; j < V; j++) sum += probs[n * V + j] = Math.exp(logits.data[n * V + j] - max);
    for (let j = 0; j < V; j++) probs[n * V + j] /= sum;
    loss -= Math.log(probs[n * V + targets[n]] + 1e-12);
  }
  out.data[0] = loss / N;
  out.back = () => {
    const g = out.grad[0] / N;
    for (let n = 0; n < N; n++)
      for (let j = 0; j < V; j++) logits.grad[n * V + j] += g * (probs[n * V + j] - (j === targets[n] ? 1 : 0));
  };
  return out;
}

export function backward(root: Tensor) {
  const order: Tensor[] = [];
  const seen = new Set<Tensor>();
  const visit = (t: Tensor) => {
    if (seen.has(t)) return;
    seen.add(t);
    t.prev.forEach(visit);
    order.push(t);
  };
  visit(root);
  root.grad.fill(0);
  root.grad[0] = 1;
  for (let i = order.length - 1; i >= 0; i--) order[i].back?.();
}

// ---------------------------------------------------------------- tokenizer

export type Tokenizer = { vocab: string[]; encode: (s: string) => number[]; decode: (ids: number[]) => string };

/** Character tokenizer: one id per distinct character, sorted. Unknown characters map to id 0. */
export function charTokenizer(textOrVocab: string | string[]): Tokenizer {
  const vocab = Array.isArray(textOrVocab) ? textOrVocab : [...new Set(textOrVocab)].sort();
  const index = new Map(vocab.map((c, i) => [c, i]));
  return {
    vocab,
    encode: (s) => [...s].map((c) => index.get(c) ?? 0),
    decode: (ids) => ids.map((i) => vocab[i] ?? "").join(""),
  };
}

// ---------------------------------------------------------------- dataset

export type Dataset = { train: number[]; val: number[] };

/** First 90% of the ids for training, the last 10% held back for evaluation. */
export function splitIds(ids: number[], valFraction = 0.1): Dataset {
  const cut = Math.floor(ids.length * (1 - valFraction));
  return { train: ids.slice(0, cut), val: ids.slice(cut) };
}

/** B random windows of T ids, each target shifted one place to the left. */
export function batchOf(ids: number[], B: number, T: number, r: () => number): { x: number[][]; y: number[][] } {
  const x: number[][] = [], y: number[][] = [];
  for (let b = 0; b < B; b++) {
    const o = Math.floor(r() * (ids.length - T - 1));
    x.push(ids.slice(o, o + T));
    y.push(ids.slice(o + 1, o + T + 1));
  }
  return { x, y };
}

// ---------------------------------------------------------------- model

export type GptConfig = { vocab: number; ctx: number; dim: number; heads: number; layers: number; seed: number };

type Layer = {
  ln1g: Tensor; ln1b: Tensor;
  wq: Tensor; wk: Tensor; wv: Tensor; wo: Tensor; bo: Tensor;
  ln2g: Tensor; ln2b: Tensor;
  w1: Tensor; b1: Tensor; w2: Tensor; b2: Tensor;
};

export type Gpt = {
  cfg: GptConfig;
  wte: Tensor; // token embedding [vocab, dim]
  wpe: Tensor; // position embedding [ctx, dim]
  layers: Layer[];
  lnfg: Tensor; lnfb: Tensor;
  head: Tensor; // unembedding [dim, vocab]
  params: { name: string; t: Tensor }[];
};

export function createGpt(cfg: GptConfig): Gpt {
  const r = rng(cfg.seed);
  const { vocab: V, ctx, dim: C, layers: L } = cfg;
  const params: { name: string; t: Tensor }[] = [];
  const p = (name: string, rows: number, cols: number, init: "normal" | "zero" | "one", std = 0.02) => {
    const t = tensor(rows, cols);
    if (init === "one") t.data.fill(1);
    if (init === "normal") for (let i = 0; i < t.data.length; i++) t.data[i] = gauss(r) * std;
    params.push({ name, t });
    return t;
  };
  const residual = 0.02 / Math.sqrt(2 * L);
  const wte = p("wte", V, C, "normal");
  const wpe = p("wpe", ctx, C, "normal");
  const layers = Array.from({ length: L }, (_, l) => ({
    ln1g: p(`h${l}.ln1.g`, 1, C, "one"),
    ln1b: p(`h${l}.ln1.b`, 1, C, "zero"),
    wq: p(`h${l}.attn.wq`, C, C, "normal"),
    wk: p(`h${l}.attn.wk`, C, C, "normal"),
    wv: p(`h${l}.attn.wv`, C, C, "normal"),
    wo: p(`h${l}.attn.wo`, C, C, "normal", residual),
    bo: p(`h${l}.attn.bo`, 1, C, "zero"),
    ln2g: p(`h${l}.ln2.g`, 1, C, "one"),
    ln2b: p(`h${l}.ln2.b`, 1, C, "zero"),
    w1: p(`h${l}.mlp.w1`, C, 4 * C, "normal"),
    b1: p(`h${l}.mlp.b1`, 1, 4 * C, "zero"),
    w2: p(`h${l}.mlp.w2`, 4 * C, C, "normal", residual),
    b2: p(`h${l}.mlp.b2`, 1, C, "zero"),
  }));
  const lnfg = p("lnf.g", 1, C, "one");
  const lnfb = p("lnf.b", 1, C, "zero");
  const head = p("head", C, V, "normal");
  return { cfg, wte, wpe, layers, lnfg, lnfb, head, params };
}

export function paramCount(m: Gpt) {
  return m.params.reduce((s, p) => s + p.t.data.length, 0);
}

/** Forward pass on B sequences of equal length T ≤ ctx. Logits are [B*T, vocab]. */
export function forward(m: Gpt, x: number[][]): { logits: Tensor; probs: Float32Array[] } {
  const B = x.length, T = x[0].length;
  if (T > m.cfg.ctx) throw new Error(`forward: ${T} tokens > context ${m.cfg.ctx}`);
  const ids = x.flat();
  const pos = x.flatMap(() => Array.from({ length: T }, (_, t) => t));
  let h = add(embed(m.wte, ids), embed(m.wpe, pos));
  const probs: Float32Array[] = [];
  for (const L of m.layers) {
    const a = layernorm(h, L.ln1g, L.ln1b);
    const att = attention(linear(a, L.wq), linear(a, L.wk), linear(a, L.wv), B, T, m.cfg.heads);
    probs.push(att.probs);
    h = add(h, linear(att.out, L.wo, L.bo));
    const f = layernorm(h, L.ln2g, L.ln2b);
    h = add(h, linear(gelu(linear(f, L.w1, L.b1)), L.w2, L.b2));
  }
  return { logits: linear(layernorm(h, m.lnfg, m.lnfb), m.head), probs };
}

export function lossOf(m: Gpt, x: number[][], y: number[][]) {
  return crossEntropy(forward(m, x).logits, y.flat());
}

// ---------------------------------------------------------------- training

export type Adam = { lr: number; b1: number; b2: number; eps: number; wd: number; clip: number; t: number; m: Float32Array[]; v: Float32Array[] };

export function adam(m: Gpt, lr = 3e-3, wd = 0.01, clip = 1): Adam {
  return { lr, b1: 0.9, b2: 0.99, eps: 1e-8, wd, clip, t: 0, m: m.params.map((p) => new Float32Array(p.t.data.length)), v: m.params.map((p) => new Float32Array(p.t.data.length)) };
}

/** One optimiser step: clip the global gradient norm, then AdamW. Returns the norm before clipping. */
export function adamStep(model: Gpt, opt: Adam, lr = opt.lr): number {
  let sq = 0;
  for (const { t } of model.params) for (let i = 0; i < t.grad.length; i++) sq += t.grad[i] * t.grad[i];
  const norm = Math.sqrt(sq);
  const k = norm > opt.clip ? opt.clip / norm : 1;
  opt.t++;
  const c1 = 1 - opt.b1 ** opt.t, c2 = 1 - opt.b2 ** opt.t;
  model.params.forEach(({ t, name }, j) => {
    const M = opt.m[j], Vv = opt.v[j];
    const decay = t.rows > 1 && !name.startsWith("wpe") ? opt.wd : 0; // no decay on gains, biases
    for (let i = 0; i < t.data.length; i++) {
      const g = t.grad[i] * k;
      M[i] = opt.b1 * M[i] + (1 - opt.b1) * g;
      Vv[i] = opt.b2 * Vv[i] + (1 - opt.b2) * g * g;
      t.data[i] -= lr * ((M[i] / c1) / (Math.sqrt(Vv[i] / c2) + opt.eps) + decay * t.data[i]);
    }
    t.grad.fill(0);
  });
  return norm;
}

/** Learning rate with a short linear warm-up, then cosine decay to 10%. */
export function lrAt(step: number, total: number, peak: number, warmup = Math.min(50, Math.floor(total / 10))) {
  if (step < warmup) return (peak * (step + 1)) / warmup;
  const p = (step - warmup) / Math.max(1, total - warmup);
  return peak * (0.1 + 0.45 * (1 + Math.cos(Math.PI * Math.min(1, p))));
}

export type TrainConfig = { batch: number; steps: number; lr: number; evalEvery: number; evalBatches: number; seed: number };

/** A training run you can tick a few steps at a time (browser) or to the end (Node). */
export function trainer(model: Gpt, data: Dataset, tc: TrainConfig, onEval?: (e: { step: number; train: number; val: number }) => void) {
  const r = rng(tc.seed ^ 0x5bd1);
  const opt = adam(model, tc.lr);
  const T = model.cfg.ctx;
  // Fixed evaluation windows, so the validation line only moves when the model does.
  const fixed = (ids: number[]) => {
    const er = rng(tc.seed ^ 0xe7a1);
    return Array.from({ length: tc.evalBatches }, () => batchOf(ids, tc.batch, Math.min(T, ids.length - 2), er));
  };
  const evalTrain = fixed(data.train), evalVal = fixed(data.val);
  const state = {
    step: 0,
    train: [] as number[],
    evals: [] as { step: number; train: number; val: number }[],
    evaluate(): { train: number; val: number } {
      const mean = (bs: typeof evalVal) => bs.reduce((s, b) => s + lossOf(model, b.x, b.y).data[0], 0) / bs.length;
      return { train: mean(evalTrain), val: mean(evalVal) };
    },
    tick(n = 1) {
      for (let i = 0; i < n && state.step < tc.steps; i++) {
        if (state.step % tc.evalEvery === 0) record();
        const { x, y } = batchOf(data.train, tc.batch, T, r);
        const loss = lossOf(model, x, y);
        backward(loss);
        adamStep(model, opt, lrAt(state.step, tc.steps, tc.lr));
        state.train.push(loss.data[0]);
        state.step++;
        if (state.step === tc.steps) record();
      }
      return state;
    },
    get done() {
      return state.step >= tc.steps;
    },
  };
  // Called with the model holding exactly the weights that were just scored.
  const record = () => {
    const e = { step: state.step, ...state.evaluate() };
    state.evals.push(e);
    onEval?.(e);
  };
  return state;
}

// ---------------------------------------------------------------- writing

/** Sample n new ids after the prompt. temperature ≤ 0 means always take the top id. */
export function generate(m: Gpt, prompt: number[], n: number, temperature: number, r: () => number): number[] {
  const ids = prompt.length ? [...prompt] : [0];
  for (let i = 0; i < n; i++) {
    const ctx = ids.slice(-m.cfg.ctx);
    const { logits } = forward(m, [ctx]);
    const V = m.cfg.vocab, row = logits.data.subarray((ctx.length - 1) * V, ctx.length * V);
    let pick = 0;
    if (temperature <= 0) {
      for (let j = 1; j < V; j++) if (row[j] > row[pick]) pick = j;
    } else {
      let max = -Infinity;
      for (let j = 0; j < V; j++) max = Math.max(max, row[j] / temperature);
      const e = Array.from(row, (v) => Math.exp(v / temperature - max));
      let u = r() * e.reduce((a, b) => a + b, 0);
      pick = V - 1;
      for (let j = 0; j < V; j++) if ((u -= e[j]) <= 0) { pick = j; break; }
    }
    ids.push(pick);
  }
  return ids.slice(prompt.length ? prompt.length : 1);
}

// ---------------------------------------------------------------- checkpoints

export type Checkpoint = { format: "llm-lab-gpt/1"; cfg: GptConfig; vocab: string[]; step: number; params: Record<string, number[]> };

export function saveCheckpoint(m: Gpt, vocab: string[], step: number): Checkpoint {
  return { format: "llm-lab-gpt/1", cfg: m.cfg, vocab, step, params: Object.fromEntries(m.params.map(({ name, t }) => [name, Array.from(t.data)])) };
}

export function loadCheckpoint(ck: Checkpoint): Gpt {
  if (ck.format !== "llm-lab-gpt/1") throw new Error(`unknown checkpoint format ${ck.format}`);
  const m = createGpt(ck.cfg);
  for (const { name, t } of m.params) {
    const v = ck.params[name];
    if (!v || v.length !== t.data.length) throw new Error(`checkpoint: ${name} missing or wrong size`);
    t.data.set(v);
  }
  return m;
}
