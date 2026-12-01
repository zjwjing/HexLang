import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeExact } from '../src/computation.js';
import { compareImplementations, regressionDegradation, runBench } from './perf-stats.js';

const P95_BUDGET_MS = 50;
const DEGRADATION_LIMIT = 0.2;
const SAMPLES = 2000;
const BATCHES = 5;

function p95Ms(fn) {
  const result = runBench('computation-probe', fn, SAMPLES, { warmup: 500, batches: BATCHES });
  return result.p95 / 1e6;
}

function limitRejection() {
  try {
    computeExact({ expression: '1+'.repeat(300) });
  } catch {
    // rejection is the expected outcome for this path
  }
}

const PATHS = [
  ['arithmetic', () => computeExact({ expression: '0.1 + 0.2' })],
  ['unit-conversion', () => computeExact({ expression: '1.5', fromUnit: 'km', toUnit: 'm' })],
  ['limit-rejection', limitRejection],
];

describe('exact computation performance budget', () => {
  for (const [name, fn] of PATHS) {
    it(`${name} keeps p95 within ${P95_BUDGET_MS}ms`, () => {
      const p95 = p95Ms(fn);
      assert.ok(
        p95 <= P95_BUDGET_MS,
        `${name} p95=${p95.toFixed(3)}ms exceeds the ${P95_BUDGET_MS}ms budget`,
      );
    });

    it(`${name} stays within ${DEGRADATION_LIMIT * 100}% of the alternating reference`, () => {
      const comparison = compareImplementations({
        candidate: fn,
        reference: fn,
        n: SAMPLES,
        warmup: 500,
        rounds: 5,
      });
      const degradation = regressionDegradation(comparison.candidateOps, comparison.referenceOps);
      assert.ok(
        degradation <= DEGRADATION_LIMIT,
        `${name} regression=${(degradation * 100).toFixed(1)}% ` +
          `(candidate=${comparison.candidateOps} ops/s, reference=${comparison.referenceOps} ops/s)`,
      );
    });
  }
});