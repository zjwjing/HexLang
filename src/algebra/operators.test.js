import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { YiJingCore } from '../yijing-core.js';
import { AlgebraError } from './errors.js';
import { createCanonicalIndex } from './identity.js';
import { applyOperator, normalizePositions } from './operators.js';
import { OperatorRegistry } from './registry.js';

const core = new YiJingCore();
const index = createCanonicalIndex(core);
const registry = new OperatorRegistry(core, index);

const apply = (op, binary, positions) => applyOperator(registry, op, binary, positions).resultBin;

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof AlgebraError);
    return error.code;
  }
  throw new Error('expected AlgebraError');
}

const ALL = index.ordered.map(ref => ref.binary);

describe('operator semantics', () => {
  it('matches the design examples', () => {
    assert.equal(apply('cuo', '111111'), '000000');
    assert.equal(apply('reverse', '111111'), '111111');
    assert.equal(apply('hu', '100000'), '000000');
    assert.equal(apply('jiao', '111000'), '000111');
    assert.equal(apply('bian', '111111', [1, 6]), '011110');
    assert.equal(apply('change', '111111', [1, 6]), '011110');
    assert.equal(apply('id', '101010'), '101010');
    assert.equal(apply('mutual', '111111'), '111111');
    assert.equal(apply('mutual', '100000'), '000000');
  });

  it('satisfies involution and cancellation laws on all 64 hexagrams', () => {
    for (const binary of ALL) {
      assert.equal(apply('invert', apply('invert', binary)), binary);
      assert.equal(apply('reverse', apply('reverse', binary)), binary);
      assert.equal(apply('exchange', apply('exchange', binary)), binary);
      assert.equal(apply('change', apply('change', binary, [1]), [1]), binary);
      for (const positions of [[1], [3], [1, 6], [1, 2, 3, 4, 5, 6]]) {
        assert.equal(apply('change', apply('change', binary, positions), positions), binary);
      }
    }
  });

  it('delegates to YiJingCore without drifting', () => {
    for (const binary of ALL) {
      assert.equal(apply('cuo', binary), core.cuo(binary));
      assert.equal(apply('zong', binary), core.zong(binary));
      assert.equal(apply('hu', binary), core.hu(binary));
      assert.equal(apply('jiao', binary), core.jiao(binary));
      assert.equal(apply('bian', binary, [2, 5]), core.bian(binary, [2, 5]));
    }
  });

  it('keeps results inside the 64-hexagram set and is deterministic', () => {
    for (const binary of ALL) {
      for (const op of ['identity', 'invert', 'reverse', 'mutual', 'exchange']) {
        const first = apply(op, binary);
        assert.ok(index.byBinary.has(first), `${op}(${binary}) -> ${first}`);
        for (let i = 0; i < 100; i += 1) assert.equal(apply(op, binary), first);
      }
    }
  });

  it('accepts aliases and deduplicates positions deterministically', () => {
    assert.equal(apply('cuo', '111111'), apply('invert', '111111'));
    assert.equal(apply('bian', '111111', [6, 1, 6, 1]), '011110');
    assert.equal(apply('bian', '111111', [6, 1]), '011110');
  });

  it('validates positions in the documented order', () => {
    assert.equal(codeOf(() => apply('change', '111111')), 'POSITIONS_REQUIRED');
    assert.equal(codeOf(() => apply('change', '111111', null)), 'POSITIONS_REQUIRED');
    assert.equal(codeOf(() => apply('change', '111111', [])), 'POSITIONS_REQUIRED');
    assert.equal(codeOf(() => apply('change', '111111', '1')), 'POSITIONS_NOT_ARRAY');
    for (const positions of [[0], [7], [1.5], [-1], [1, 8]]) {
      assert.equal(codeOf(() => apply('change', '111111', positions)), 'POSITION_OUT_OF_RANGE');
    }
    assert.deepEqual(normalizePositions([3, 1, 3]), [1, 3]);
  });

  it('rejects malformed binaries before calling the core', () => {
    for (const binary of ['11111', '1111111', '111112', '', 111111, null]) {
      assert.equal(codeOf(() => apply('cuo', binary)), 'INVALID_HEXAGRAM_ID');
    }
  });

  it('does not mutate inputs or canonical records', () => {
    const binary = '111000';
    const snapshot = JSON.stringify(index.byBinary.get(binary).record);
    apply('change', binary, [1, 6]);
    apply('cuo', binary);
    assert.equal(binary, '111000');
    assert.equal(JSON.stringify(index.byBinary.get(binary).record), snapshot);
  });
});