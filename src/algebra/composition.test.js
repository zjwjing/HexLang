import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { YiJingCore } from '../yijing-core.js';
import { evaluateComposition, MAX_EXPRESSION_LENGTH, MAX_STEPS, parseExpression } from './composition.js';
import { AlgebraError } from './errors.js';
import { createCanonicalIndex } from './identity.js';
import { OperatorRegistry } from './registry.js';

const core = new YiJingCore();
const index = createCanonicalIndex(core);
const registry = new OperatorRegistry(core, index);
const evaluate = (expression, initial, options = {}) => evaluateComposition(expression, initial, {
  registry,
  index,
  ...options,
});

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof AlgebraError);
    return error.code;
  }
  throw new Error('expected AlgebraError');
}

describe('parseExpression', () => {
  it('parses math notation right-first and arrays left-first', () => {
    assert.deepEqual(parseExpression('cuo∘zong').map(step => step.op), ['zong', 'cuo']);
    assert.deepEqual(parseExpression('cuo>>zong').map(step => step.op), ['zong', 'cuo']);
    assert.deepEqual(parseExpression(['cuo', 'zong']).map(step => step.op), ['cuo', 'zong']);
    assert.deepEqual(
      parseExpression([{ op: 'bian', positions: [1, 6] }])[0].positions,
      [1, 6],
    );
    assert.ok(Object.isFrozen(parseExpression('cuo∘zong')));
  });

  it('enforces the 512 character and 256 step limits', () => {
    const maxChars = `id${'∘id'.repeat(170)}`;
    assert.equal(maxChars.length, 512);
    assert.equal(parseExpression(maxChars).length, 171);
    assert.equal(codeOf(() => parseExpression(`${maxChars}∘`)), 'EXPRESSION_TOO_LONG');

    assert.equal(parseExpression(new Array(MAX_STEPS).fill('id')).length, MAX_STEPS);
    assert.equal(codeOf(() => parseExpression(new Array(MAX_STEPS + 1).fill('id'))), 'EXPRESSION_TOO_MANY_STEPS');
  });

  it('rejects empty tokens, consecutive separators and invalid items', () => {
    assert.equal(codeOf(() => parseExpression('cuo∘∘zong')), 'INVALID_EXPRESSION');
    assert.equal(codeOf(() => parseExpression('cuo>>')), 'INVALID_EXPRESSION');
    assert.equal(codeOf(() => parseExpression([null])), 'INVALID_EXPRESSION');
    assert.equal(codeOf(() => parseExpression([{ positions: [1] }])), 'INVALID_EXPRESSION');
    assert.equal(codeOf(() => parseExpression(42)), 'INVALID_EXPRESSION');
  });

  it('handles empty compositions per configuration', () => {
    assert.equal(codeOf(() => parseExpression('')), 'EMPTY_COMPOSITION');
    assert.equal(codeOf(() => parseExpression([])), 'EMPTY_COMPOSITION');
    assert.deepEqual(parseExpression('', { empty: 'identity' }), []);
    assert.deepEqual(parseExpression([], { empty: 'identity' }), []);
    assert.ok(Object.isFrozen(parseExpression([], { empty: 'identity' })));
    assert.equal(MAX_EXPRESSION_LENGTH, 512);
  });
});

describe('evaluateComposition', () => {
  it('evaluates cuo∘zong right-first with a full trace', () => {
    const result = evaluate('cuo∘zong', '111000');
    assert.equal(result.steps, 2);
    assert.equal(result.trace.length, 2);
    assert.deepEqual(result.normalized, ['reverse', 'invert']);
    assert.equal(result.trace[0].binary, '000111');
    assert.equal(result.trace[1].binary, '111000');
    assert.equal(result.final.binary, '111000');
    assert.equal(result.trace.at(-1).binary, result.final.binary);
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.trace));
  });

  it('keeps associativity across expression groupings', () => {
    const left = evaluate(['invert', 'reverse', 'exchange'], '101010').final.binary;
    const right = evaluate('exchange∘reverse∘invert', '101010').final.binary;
    const middle = evaluate('exchange∘(reverse∘invert)'.replace(/[()]/g, ''), '101010').final.binary;
    assert.equal(left, right);
    assert.equal(left, middle);
  });

  it('does not simplify repeated operators', () => {
    const result = evaluate(['invert', 'invert'], '111000');
    assert.equal(result.steps, 2);
    assert.equal(result.trace.length, 2);
    assert.equal(result.final.binary, '111000');
    assert.equal(result.trace[0].binary, '000111');
    assert.equal(result.trace[1].binary, '111000');
  });

  it('treats identity insertion as a real step without changing the result', () => {
    const withIdentity = evaluate(['invert', 'id', 'reverse'], '111000');
    const withoutIdentity = evaluate(['invert', 'reverse'], '111000');
    assert.equal(withIdentity.final.binary, withoutIdentity.final.binary);
    assert.equal(withIdentity.trace.length, 3);
  });

  it('supports changing positions inside arrays', () => {
    const result = evaluate([{ op: 'bian', positions: [1, 6] }], '111111');
    assert.equal(result.final.binary, '011110');
    assert.deepEqual(result.normalized, ['change']);
  });

  it('rejects the whole expression when any operator is illegal', () => {
    assert.equal(codeOf(() => evaluate(['invert', 'nope'], '111111')), 'UNKNOWN_OPERATOR');
    assert.equal(codeOf(() => evaluate(['invert', 'predict'], '111111')), 'PREDICTIVE_OPERATOR_REJECTED');
    assert.equal(codeOf(() => evaluate(['bian'], '111111')), 'POSITIONS_REQUIRED');
    assert.equal(codeOf(() => evaluate([{ op: 'bian', positions: [7] }], '111111')), 'POSITION_OUT_OF_RANGE');
    assert.equal(codeOf(() => evaluate('invert', 'xyz')), 'INVALID_HEXAGRAM_ID');
  });

  it('returns the initial hexagram for identity-empty compositions', () => {
    const result = evaluate('', '111000', { emptyComposition: 'identity' });
    assert.equal(result.final.binary, '111000');
    assert.equal(result.steps, 0);
    assert.deepEqual(result.trace, []);
    assert.deepEqual(result.normalized, []);
    assert.equal(codeOf(() => evaluate('', '111000')), 'EMPTY_COMPOSITION');
  });

  it('is deterministic across repeated evaluations', () => {
    const first = JSON.stringify(evaluate('cuo∘zong∘cuo', '101010'));
    for (let i = 0; i < 20; i += 1) {
      assert.equal(JSON.stringify(evaluate('cuo∘zong∘cuo', '101010')), first);
    }
  });
});