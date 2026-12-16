// Unit tests for the lab transformer: shapes, causal masking, gradients,
// learning and checkpoints. Runs with Node's built-in test runner:
//   node --test scripts/gpt.test.ts      (inside Docker, never on the host)
import assert from "node:assert/strict";
import { test } from "node:test";
import { CORPUS } from "../src/components/lab/corpus.ts";
import {
  attention,
  backward,
  batchOf,
  charTokenizer,
  createGpt,
  forward,
  generate,
  linear,
  loadCheckpoint,
  lossOf,
  paramCount,
  rng,
  saveCheckpoint,
  splitIds,
  trainer,
  type GptConfig,
  type Tensor,
} from "../src/components/lab/gpt.ts";

const tiny: GptConfig = { vocab: 7, ctx: 6, dim: 8, heads: 2, layers: 2, seed: 3 };
const ids = (B: number, T: number, seed = 1) => {
  const r = rng(seed);
  return Array.from({ length: B }, () => Array.from({ length: T }, () => Math.floor(r() * tiny.vocab)));
};

test("tokenizer round-trips the corpus", () => {
  const tok = charTokenizer(CORPUS);
  assert.equal(tok.decode(tok.encode(CORPUS)), CORPUS);
  assert.ok(tok.vocab.length > 20 && tok.vocab.length < 40, `vocab ${tok.vocab.length}`);
});

test("dataset: 90/10 split and targets shifted by one", () => {
  const all = Array.from({ length: 100 }, (_, i) => i);
  const d = splitIds(all);
  assert.equal(d.train.length, 90);
  assert.equal(d.val.length, 10);
  const { x, y } = batchOf(d.train, 4, 8, rng(1));
  assert.equal(x.length, 4);
  x.forEach((row, b) => {
    assert.equal(row.length, 8);
    row.forEach((v, t) => assert.equal(y[b][t], v + 1));
  });
});

test("shapes: logits are [B*T, vocab], one attention map per layer, parameter count", () => {
  const m = createGpt(tiny);
  const { logits, probs } = forward(m, ids(3, 5));
  assert.deepEqual([logits.rows, logits.cols], [15, tiny.vocab]);
  assert.equal(probs.length, tiny.layers);
  probs.forEach((p) => assert.equal(p.length, 3 * tiny.heads * 5 * 5));
  const { vocab: V, ctx, dim: C, layers: L } = tiny;
  const perLayer = 4 * C + 4 * C * C + C + 2 * 4 * C * C + 4 * C + C; // 2 layernorms, q k v o + bias, MLP
  assert.equal(paramCount(m), V * C + ctx * C + L * perLayer + 2 * C + C * V);
  assert.throws(() => forward(m, ids(1, tiny.ctx + 1)), /context/);
});

test("causal mask: no weight on the future, every row sums to 1", () => {
  const m = createGpt(tiny);
  const B = 2, T = 6, H = tiny.heads;
  const { probs } = forward(m, ids(B, T));
  for (const p of probs)
    for (let bh = 0; bh < B * H; bh++)
      for (let t = 0; t < T; t++) {
        let sum = 0;
        for (let s = 0; s < T; s++) {
          const w = p[(bh * T + t) * T + s];
          if (s > t) assert.equal(w, 0, `future weight at t=${t} s=${s}`);
          sum += w;
        }
        assert.ok(Math.abs(sum - 1) < 1e-5, `row ${t} sums to ${sum}`);
      }
});

test("causal mask: changing a later token never changes earlier logits", () => {
  const m = createGpt(tiny);
  const a = [[1, 2, 3, 4, 5, 6]];
  const b = [[1, 2, 3, 0, 0, 0]];
  const la = forward(m, a).logits.data, lb = forward(m, b).logits.data;
  const V = tiny.vocab;
  for (let i = 0; i < 3 * V; i++) assert.ok(Math.abs(la[i] - lb[i]) < 1e-6, `position ${Math.floor(i / V)} leaked the future`);
  assert.ok([...la.slice(3 * V)].some((v, i) => Math.abs(v - lb[3 * V + i]) > 1e-4), "later positions should differ");
});

test("attention gradient matches finite differences", () => {
  const r = rng(9);
  const mk = (): Tensor => {
    const t = { rows: 6, cols: 4, data: new Float32Array(24), grad: new Float32Array(24), prev: [], back: null };
    t.data.forEach((_, i) => (t.data[i] = r() - 0.5));
    return t;
  };
  const q = mk(), k = mk(), v = mk();
  const w = Array.from({ length: 24 }, () => r() - 0.5);
  const f = () => attention(q, k, v, 2, 3, 2).out.data.reduce((s, x, i) => s + x * w[i], 0);
  const { out } = attention(q, k, v, 2, 3, 2);
  out.grad.set(w);
  out.back!();
  for (const t of [q, k, v])
    for (const i of [0, 5, 13, 22]) {
      const old = t.data[i];
      t.data[i] = old + 1e-3;
      const up = f();
      t.data[i] = old - 1e-3;
      const down = f();
      t.data[i] = old;
      assert.ok(Math.abs((up - down) / 2e-3 - t.grad[i]) < 2e-3, `grad ${i}: ${(up - down) / 2e-3} vs ${t.grad[i]}`);
    }
});

test("whole-model gradient matches finite differences", () => {
  const m = createGpt({ ...tiny, layers: 1 });
  const x = ids(2, 4, 5), y = ids(2, 4, 6);
  backward(lossOf(m, x, y));
  for (const name of ["wte", "h0.ln1.g", "h0.attn.wq", "h0.attn.wo", "h0.mlp.w1", "lnf.b", "head"]) {
    const t = m.params.find((p) => p.name === name)!.t;
    const i = Math.min(3, t.data.length - 1);
    const old = t.data[i];
    t.data[i] = old + 1e-2;
    const up = lossOf(m, x, y).data[0];
    t.data[i] = old - 1e-2;
    const down = lossOf(m, x, y).data[0];
    t.data[i] = old;
    const num = (up - down) / 2e-2;
    assert.ok(Math.abs(num - t.grad[i]) < 1e-3 + 0.05 * Math.abs(num), `${name}: numeric ${num} vs backprop ${t.grad[i]}`);
  }
});

test("linear rejects mismatched shapes", () => {
  const a = { rows: 2, cols: 3, data: new Float32Array(6), grad: new Float32Array(6), prev: [], back: null };
  assert.throws(() => linear(a, a), /linear/);
});

test("training on the corpus lowers both losses from ln(vocab)", () => {
  const tok = charTokenizer(CORPUS);
  const m = createGpt({ vocab: tok.vocab.length, ctx: 16, dim: 16, heads: 2, layers: 1, seed: 1 });
  const run = trainer(m, splitIds(tok.encode(CORPUS)), { batch: 8, steps: 150, lr: 1e-2, evalEvery: 50, evalBatches: 2, seed: 1 });
  run.tick(150);
  const first = run.evals[0], last = run.evals.at(-1)!;
  assert.ok(Math.abs(first.train - Math.log(tok.vocab.length)) < 0.3, `start ${first.train} vs ln V ${Math.log(tok.vocab.length)}`);
  assert.ok(last.train < first.train - 0.8, `train ${first.train} → ${last.train}`);
  assert.ok(last.val < first.val - 0.6, `val ${first.val} → ${last.val}`);
});

test("checkpoint save → load gives identical logits and samples", () => {
  const m = createGpt(tiny);
  const vocab = "abcdefg".split("");
  const back = loadCheckpoint(JSON.parse(JSON.stringify(saveCheckpoint(m, vocab, 0))));
  assert.deepEqual(Array.from(forward(back, [[1, 2, 3]]).logits.data), Array.from(forward(m, [[1, 2, 3]]).logits.data));
  assert.deepEqual(generate(back, [1], 10, 0.8, rng(4)), generate(m, [1], 10, 0.8, rng(4)));
  assert.throws(() => loadCheckpoint({ ...saveCheckpoint(m, vocab, 0), params: {} }), /missing/);
});
