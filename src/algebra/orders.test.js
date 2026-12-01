import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { YiJingCore } from '../yijing-core.js';
import { AlgebraError } from './errors.js';
import { createCanonicalIndex } from './identity.js';
import { createOrders, PALACE_GENERATIONS } from './orders.js';

const core = new YiJingCore();
const index = createCanonicalIndex(core);
const orders = createOrders({ index });

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof AlgebraError);
    return error.code;
  }
  throw new Error('expected AlgebraError');
}

describe('palace coordinate', () => {
  it('derives qian as the root of its palace', () => {
    assert.deepEqual(orders.palaceCoordinate('111111'), {
      palace: 'qian',
      position: 0,
      generation: '本宫',
      shi: 6,
      ying: 3,
    });
  });

  it('covers eight palaces with eight generations each', () => {
    const palaces = new Map();
    for (const ref of index.ordered) {
      const coordinate = orders.palaceCoordinate(ref.binary);
      assert.ok(PALACE_GENERATIONS.includes(coordinate.generation));
      assert.ok(coordinate.position >= 0 && coordinate.position <= 7);
      if (!palaces.has(coordinate.palace)) palaces.set(coordinate.palace, new Set());
      palaces.get(coordinate.palace).add(coordinate.generation);
    }
    assert.equal(palaces.size, 8);
    for (const generations of palaces.values()) {
      assert.equal(generations.size, 8);
    }
  });
});

describe('mapOrder three-way mapping', () => {
  it('maps xiantian 63 to king_wen 1', () => {
    const result = orders.mapOrder({
      source: 'xiantian',
      target: 'king_wen',
      input: { kind: 'xiantian', value: 63 },
    });
    assert.equal(result.output, 1);
    assert.equal(result.consistent, true);
    assert.equal(result.mismatch, null);
    assert.equal(result.input.name, '乾');
  });

  it('maps to palace coordinates and back', () => {
    const result = orders.mapOrder({ source: 'king_wen', target: 'palace', input: 1 });
    assert.deepEqual(result.output, { palace: 'qian', position: 0, generation: '本宫', shi: 6, ying: 3 });
    assert.equal(result.consistent, true);

    const back = orders.mapOrder({
      source: 'palace',
      target: 'king_wen',
      input: '111111',
    });
    assert.equal(back.output, 1);
    assert.equal(back.consistent, true);
  });

  it('round-trips every order pair for all 64 hexagrams', () => {
    for (const ref of index.ordered) {
      for (const source of ['xiantian', 'king_wen', 'palace']) {
        for (const target of ['xiantian', 'king_wen', 'palace']) {
          const result = orders.mapOrder({ source, target, input: ref.binary });
          assert.equal(result.consistent, true, `${source}->${target} for ${ref.binary}`);
          assert.equal(result.mismatch, null);
        }
      }
    }
  });

  it('rejects unknown orders and invalid identifiers', () => {
    assert.equal(codeOf(() => orders.mapOrder({ source: 'nope', target: 'king_wen', input: 1 })), 'UNKNOWN_ORDER');
    assert.equal(codeOf(() => orders.mapOrder({ source: 'king_wen', target: 'nope', input: 1 })), 'UNKNOWN_ORDER');
    assert.equal(codeOf(() => orders.mapOrder({ source: 'king_wen', target: 'xiantian', input: 65 })), 'ID_OUT_OF_RANGE');
    assert.equal(codeOf(() => orders.mapOrder({ source: 'king_wen', target: 'xiantian', input: 'bad' })), 'INVALID_HEXAGRAM_ID');
    assert.equal(codeOf(() => orders.mapOrder(null)), 'UNKNOWN_ORDER');
  });

  it('reports DATA_MISSING when the input hexagram is absent from canonical data', () => {
    const trimmed = createCanonicalIndex({
      data: { hexagrams: core.data.hexagrams.filter(hexagram => hexagram.palace_generation !== '归魂' || hexagram.palace !== 'qian') },
    });
    const trimmedOrders = createOrders({ index: trimmed });
    const ghost = core.data.hexagrams.find(hexagram => hexagram.palace === 'qian' && hexagram.palace_generation === '归魂');
    assert.ok(ghost);
    assert.equal(codeOf(() => trimmedOrders.mapOrder({
      source: 'king_wen',
      target: 'palace',
      input: ghost.binary,
    })), 'DATA_MISSING');
    assert.equal(codeOf(() => orders.mapOrder({
      source: 'palace',
      target: 'king_wen',
      input: { palace: 'qian' },
    })), 'INVALID_HEXAGRAM_ID');
  });
});