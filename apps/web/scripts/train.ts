// End-to-end training run for the lab transformer, in Docker:
//   docker compose --profile train run --rm train
//
// tokenizer → dataset → train loop → checkpoint → reload → eval + samples.
// Writes the checkpoint to training/runs/lab-gpt/checkpoint.json (not
// committed) and a summary the lab page draws as its loss curve to
// src/components/lab/run.json (committed). Env overrides: STEPS, DIM, LAYERS,
// HEADS, CTX, BATCH, LR, SEED, OUT.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CORPUS } from "../src/components/lab/corpus.ts";
import { charTokenizer, createGpt, generate, loadCheckpoint, paramCount, rng, saveCheckpoint, splitIds, trainer, type Checkpoint } from "../src/components/lab/gpt.ts";

const env = (k: string, d: number) => (process.env[k] ? Number(process.env[k]) : d);
const here = dirname(new URL(import.meta.url).pathname);
const outDir = resolve(process.env.OUT ?? join(here, "../../../training/runs/lab-gpt"));
const summaryFile = join(here, "../src/components/lab/run.json");

// 1. tokenizer
const tok = charTokenizer(CORPUS);
// 2. dataset
const data = splitIds(tok.encode(CORPUS));
// 3. model + train loop
const cfg = { vocab: tok.vocab.length, ctx: env("CTX", 32), dim: env("DIM", 32), heads: env("HEADS", 4), layers: env("LAYERS", 2), seed: env("SEED", 1) };
const tc = { batch: env("BATCH", 16), steps: env("STEPS", 800), lr: env("LR", 3e-3), evalEvery: 50, evalBatches: 4, seed: cfg.seed };
const model = createGpt(cfg);
const PROMPT = "the ";
const sample = (m = model, seed = 7) => PROMPT + tok.decode(generate(m, tok.encode(PROMPT), 60, 0.8, rng(seed)));

console.log(`corpus ${CORPUS.length} chars · vocab ${cfg.vocab} · train ${data.train.length} / val ${data.val.length} tokens`);
console.log(`model ${paramCount(model)} parameters · ctx ${cfg.ctx} · dim ${cfg.dim} · ${cfg.heads} heads · ${cfg.layers} layers`);
console.log(`start loss should be ln(${cfg.vocab}) = ${Math.log(cfg.vocab).toFixed(3)}`);

// Keep the checkpoint with the lowest validation loss (early stopping), as real runs do.
let best = { step: 0, val: Infinity, ck: saveCheckpoint(model, tok.vocab, 0) };
const run = trainer(model, data, tc, (e) => {
  if (e.val < best.val) best = { step: e.step, val: e.val, ck: saveCheckpoint(model, tok.vocab, e.step) };
});
const samples: { step: number; text: string }[] = [{ step: 0, text: sample() }];
const t0 = Date.now();
const marks = new Set([Math.round(tc.steps / 10), Math.round(tc.steps / 2)]);
let seen = 0, bestSoFar = Infinity;
while (!run.done) {
  run.tick(1);
  if (marks.has(run.step)) samples.push({ step: run.step, text: sample() });
  for (; seen < run.evals.length; seen++) {
    const e = run.evals[seen];
    const isBest = e.val < bestSoFar;
    if (isBest) bestSoFar = e.val;
    console.log(`step ${String(e.step).padStart(5)}  train ${e.train.toFixed(3)}  val ${e.val.toFixed(3)}${isBest ? "  *best" : ""}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
}
const seconds = (Date.now() - t0) / 1000;
samples.push({ step: tc.steps, text: sample() });

// 4. checkpoint
mkdirSync(outDir, { recursive: true });
const ckFile = join(outDir, "checkpoint.json"); // best validation loss
writeFileSync(ckFile, JSON.stringify(best.ck));
writeFileSync(join(outDir, "last.json"), JSON.stringify(saveCheckpoint(model, tok.vocab, run.step)));

// 5. reload from disk, evaluate and sample with the reloaded model
const reloaded = loadCheckpoint(JSON.parse(readFileSync(ckFile, "utf8")) as Checkpoint);
const evalRun = trainer(reloaded, data, { ...tc, steps: 0 });
const final = evalRun.evaluate();
if (Math.abs(final.val - best.val) > 1e-4) throw new Error(`reloaded checkpoint scores ${final.val}, expected ${best.val}`);
const bestSample = sample(reloaded, 11);

const round = (x: number) => Math.round(x * 1000) / 1000;
const summary = {
  cfg,
  train: tc,
  params: paramCount(model),
  corpusChars: CORPUS.length,
  tokens: { train: data.train.length, val: data.val.length },
  start: round(Math.log(cfg.vocab)),
  loss: run.train.map(round),
  evals: run.evals.map((e) => ({ step: e.step, train: round(e.train), val: round(e.val) })),
  last: { train: round(run.evals.at(-1)!.train), val: round(run.evals.at(-1)!.val) },
  best: { step: best.step, train: round(final.train), val: round(final.val), perplexity: round(Math.exp(final.val)), sample: bestSample },
  samples,
  checkpoint: { bytes: statSync(ckFile).size, reloaded: true },
  seconds: Math.round(seconds),
  runtime: `node ${process.version} (Docker)`,
};
writeFileSync(summaryFile, JSON.stringify(summary) + "\n");

const first = run.evals[0], last = run.evals.at(-1)!;
console.log(`\ndone in ${seconds.toFixed(0)}s`);
console.log(`train loss ${first.train.toFixed(3)} → ${last.train.toFixed(3)}   val loss ${first.val.toFixed(3)} → best ${final.val.toFixed(3)} at step ${best.step} (last ${last.val.toFixed(3)})   val perplexity ${Math.exp(final.val).toFixed(2)}`);
console.log(`best checkpoint ${ckFile} (${(statSync(ckFile).size / 1024).toFixed(0)} KB) reloaded from disk and re-scored identically`);
console.log(`  best checkpoint writes: ${JSON.stringify(bestSample)}`);
for (const s of samples) console.log(`  step ${String(s.step).padStart(5)}: ${JSON.stringify(s.text)}`);
console.log(`summary → ${summaryFile}`);
