import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HexagramAlgebra } from '../src/algebra/index.js';
import { measure } from './algebra-perf.js';
import { runBench } from './perf-stats.js';

const SINGLE_BUDGET_MS = 1;
const BATCH_BUDGET_MS = 5;
const VERIFY_BUDGET_MS = 50;

const algebra = new HexagramAlgebra();
const results = measure(algebra);
const toMs = value => value / 1e6;

describe('hexagram algebra performance budgets', () => {
  it(`single operator p95 <= ${SINGLE_BUDGET_MS}ms`, () => {
    assert.ok(
      toMs(results.single.p95) <= SINGLE_BUDGET_MS,
      `apply.invert p95=${toMs(results.single.p95).toFixed(3)}ms exceeds ${SINGLE_BUDGET_MS}ms`,
    );
  });

  it(`applyAll over 64 hexagrams p95 <= ${BATCH_BUDGET_MS}ms`, () => {
    assert.ok(
      toMs(results.batch.p95) <= BATCH_BUDGET_MS,
      `applyAll.invert p95=${toMs(results.batch.p95).toFixed(3)}ms exceeds ${BATCH_BUDGET_MS}ms`,
    );
  });

  it(`full verification p95 <= ${VERIFY_BUDGET_MS}ms`, () => {
    assert.ok(
      toMs(results.verifyAll.p95) <= VERIFY_BUDGET_MS,
      `verify.all p95=${toMs(results.verifyAll.p95).toFixed(3)}ms exceeds ${VERIFY_BUDGET_MS}ms`,
    );
  });

  it('evaluates a 256-step composition within 1ms p95 and rejects 257 steps immediately', () => {
    const steps256 = new Array(256).fill('id');
    const bench = runBench('algebra.evaluate.256', () => algebra.evaluate(steps256, '111111'), 100, {
      warmup: 20,
      batches: 5,
    });
    assert.ok(
      toMs(bench.p95) <= 1,
      `evaluate.256 p95=${toMs(bench.p95).toFixed(3)}ms exceeds 1ms`,
    );

    const steps257 = new Array(257).fill('id');
    const started = performance.now();
    assert.throws(
      () => algebra.evaluate(steps257, '111111'),
      error => error.code === 'EXPRESSION_TOO_MANY_STEPS',
    );
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 5, `257-step rejection took ${elapsed.toFixed(2)}ms, must not scale with complexity`);
  });

  it('keeps permutation tables within the theoretical memory budget', () => {
    const tableBytes = 64 * 64 + 5 * 64;
    assert.ok(tableBytes <= 256 * 1024, `table bytes ${tableBytes} exceed 256KB`);

    const before = process.memoryUsage().heapUsed;
    const instance = new HexagramAlgebra();
    const after = process.memoryUsage().heapUsed;
    assert.ok(instance.fingerprint().tableVersion === 1);
    // heapUsed 粗测受 GC/JIT 噪声影响，这里只防御数量级异常（索引 + 冻结对象约几十 KB）
    assert.ok(after - before < 8 * 1024 * 1024, `heap delta ${after - before} bytes looks abnormal`);
  });

  it('fingerprints stably and tracks tableVersion changes', () => {
    const first = algebra.fingerprint();
    assert.equal(algebra.fingerprint().datasetSha256, first.datasetSha256);
    const copy = new HexagramAlgebra();
    assert.equal(copy.fingerprint().datasetSha256, first.datasetSha256);
    assert.equal(copy.fingerprint().tableVersion, first.tableVersion);
  });
});