import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateGoldenVectors, evaluateStructure } from '../scripts/eval-structure.mjs';

describe('AI core structural evaluation', () => {
  it('covers all 64 hexagrams and 384 lines', () => {
    const result = evaluateStructure();
    assert.equal(result.ok, true);
    assert.equal(result.checks.hexagrams, 64);
    assert.equal(result.checks.lines, 384);
    assert.deepEqual(result.failures, []);
  });

  it('fails when a golden vector is mutated', () => {
    const data = JSON.parse(readFileSync(new URL('../data/knowledge/eval/golden-vectors.json', import.meta.url), 'utf-8'));
    data.vectors[0].single_line_changes[0] = 1;
    const result = evaluateGoldenVectors(data.vectors);
    assert.equal(result.ok, false);
    assert.ok(result.failures.length > 0);
  });
});
