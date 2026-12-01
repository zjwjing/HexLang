import assert from 'node:assert/strict';
import test from 'node:test';
import { compareImplementations, median, runBench, regressionDegradation } from './perf-stats.js';

test('median handles odd and even batch counts', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('runBench warms up once and reports median across independent batches', () => {
  let calls = 0;
  const result = runBench('counter', () => { calls += 1; }, 20, {
    warmup: 2,
    batches: 3,
  });

  assert.equal(calls, 2 + 20 * 3);
  assert.equal(result.name, 'counter');
  assert.equal(result.samples, 60);
  assert.equal(result.batchCount, 3);
  assert.equal(result.batchOps.length, 3);
  assert.equal(result.ops, median(result.batchOps));
  assert.ok(Number.isFinite(result.ops) && result.ops > 0);
  assert.ok(Number.isFinite(result.totalMs) && result.totalMs > 0);
  assert.ok(Number.isFinite(result.p95) && result.p95 >= result.p50);
  assert.ok(result.p95 <= result.p99);
});

test('p95 handles small samples and single-sample runs', () => {
  const single = runBench('single', () => {}, 1, { warmup: 0, batches: 1 });
  assert.equal(single.samples, 1);
  assert.equal(single.p95, single.min);
  assert.equal(single.p95, single.max);

  const small = runBench('small', () => { Math.sqrt(Number(Math.random())); }, 2, { warmup: 0, batches: 2 });
  assert.equal(small.samples, 4);
  assert.ok(Number.isFinite(small.p95) && small.p95 >= small.min && small.p95 <= small.max);
});

test('paired comparison alternates order and returns median speedup', () => {
  const calls = [];
  const result = compareImplementations({
    candidate: () => calls.push('candidate'),
    reference: () => calls.push('reference'),
    n: 10,
    warmup: 1,
    rounds: 4,
  });

  assert.equal(calls.filter(call => call === 'candidate').length, 41);
  assert.equal(calls.filter(call => call === 'reference').length, 41);
  assert.ok(calls.slice(2, 12).every(call => call === 'candidate'));
  assert.ok(calls.slice(12, 22).every(call => call === 'reference'));
  assert.ok(calls.slice(22, 32).every(call => call === 'reference'));
  assert.ok(calls.slice(32, 42).every(call => call === 'candidate'));
  assert.equal(result.roundSpeedups.length, 4);
  assert.equal(result.speedup, median(result.roundSpeedups));
  assert.ok(Number.isFinite(result.speedup) && result.speedup > 0);
});

test('regression degradation is relative to baseline throughput', () => {
  assert.ok(Math.abs(regressionDegradation(85, 100) - 0.15) < 1e-12);
  assert.ok(Math.abs(regressionDegradation(80, 100) - 0.2) < 1e-12);
  assert.ok(Math.abs(regressionDegradation(120, 100) + 0.2) < 1e-12);
});
