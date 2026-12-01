import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { YiJingCore } from '../yijing-core.js';
import { ERROR_CODES } from './errors.js';
import { createCanonicalIndex, resolveRef } from './identity.js';
import { HexagramAlgebra } from './index.js';
import { applyOperator } from './operators.js';
import { createOrders } from './orders.js';
import { OperatorRegistry } from './registry.js';

const core = new YiJingCore();
const algebra = new HexagramAlgebra();
const index = createCanonicalIndex(core);
const ALL = index.ordered.map(ref => ref.binary);
const SELF_REVERSE = ['111111', '000000', '110001', '011110', '010010', '101101', '110011', '001100'];

describe('normalization contract (spec 5.1)', () => {
  it('decomposes to lower slice(0,3) and upper slice(3,6) for all hexagrams', () => {
    for (const ref of index.ordered) {
      const lower = core.trigram(ref.binary.slice(0, 3));
      const upper = core.trigram(ref.binary.slice(3, 6));
      assert.equal(ref.lower, lower.key);
      assert.equal(ref.upper, upper.key);
      assert.equal(ref.binary, lower.binary + upper.binary);
      assert.equal(core.compose(lower.key, upper.key).binary, ref.binary);
    }
  });

  it('keeps binary and king_wen unique across 64 hexagrams', () => {
    assert.equal(new Set(ALL).size, 64);
    assert.equal(new Set(index.ordered.map(ref => ref.kingWen)).size, 64);
    for (let n = 1; n <= 64; n += 1) assert.ok(index.refByKingWen.has(n), String(n));
  });

  it('keeps HexRef fields aligned with canonical records', () => {
    for (const ref of index.ordered) {
      const record = ref.record;
      assert.equal(ref.binary, record.binary);
      assert.equal(ref.kingWen, record.king_wen);
      assert.equal(ref.name, record.name);
      assert.equal(ref.fullName, record.full_name);
      assert.equal(ref.lower, record.lower);
      assert.equal(ref.upper, record.upper);
      assert.equal(ref.palace, record.palace);
      assert.equal(ref.palaceGeneration, record.palace_generation);
      assert.equal(ref.shi, record.shi_yao);
      assert.equal(ref.ying, record.ying_yao);
    }
  });
});

describe('operator semantic contract (spec 5.2)', () => {
  it('matches YiJingCore on all 64 hexagrams for every operator', () => {
    const cases = [
      ['invert', binary => core.cuo(binary)],
      ['reverse', binary => core.zong(binary)],
      ['mutual', binary => core.hu(binary)],
      ['exchange', binary => core.jiao(binary)],
    ];
    for (const ref of index.ordered) {
      for (const [operator, expected] of cases) {
        assert.equal(algebra.apply(operator, ref.binary).resultBin, expected(ref.binary), `${operator} ${ref.binary}`);
      }
      for (const position of [1, 2, 3, 4, 5, 6]) {
        assert.equal(
          algebra.apply('change', ref.binary, { positions: [position] }).resultBin,
          core.bian(ref.binary, [position]),
          `change ${position} ${ref.binary}`,
        );
      }
    }
  });

  it('stays closed and deterministic for all operators', () => {
    for (const ref of index.ordered) {
      for (const operator of ['identity', 'invert', 'reverse', 'mutual', 'exchange']) {
        const first = algebra.apply(operator, ref.binary).resultBin;
        assert.ok(index.byBinary.has(first));
        for (let i = 0; i < 1000; i += 1) {
          assert.equal(algebra.apply(operator, ref.binary).resultBin, first);
        }
      }
    }
  });
});

describe('composition and mapping contract (spec 5.3/5.4)', () => {
  it('keeps trace length equal to steps and normalized aligned', () => {
    const result = algebra.evaluate(['invert', 'id', 'reverse', 'invert'], '101010');
    assert.equal(result.steps, 4);
    assert.equal(result.trace.length, 4);
    assert.equal(result.normalized.length, 4);
    assert.equal(result.trace.at(-1).binary, result.final.binary);
  });

  it('keeps all order round-trips consistent for all hexagrams', () => {
    const orders = createOrders({ index });
    for (const ref of index.ordered) {
      for (const source of ['xiantian', 'king_wen', 'palace']) {
        for (const target of ['xiantian', 'king_wen', 'palace']) {
          const mapping = orders.mapOrder({ source, target, input: ref.binary });
          assert.equal(mapping.consistent, true);
          assert.equal(mapping.mismatch, null);
        }
      }
    }
  });
});

describe('error code matrix (spec 4.3)', () => {
  it('triggers every one of the 19 error codes without leaking internals', () => {
    const triggered = new Set();
    const record = fn => {
      let caught;
      try {
        fn();
      } catch (error) {
        caught = error;
      }
      assert.ok(caught, 'expected a thrown AlgebraError');
      assert.equal(caught.name, 'AlgebraError');
      const response = caught.toResponse();
      assert.equal(Object.hasOwn(response, 'stack'), false);
      assert.equal(/src[\\/]algebra/.test(JSON.stringify(response)), false);
      triggered.add(response.code);
    };

    const trimmed = createCanonicalIndex({
      data: { hexagrams: core.data.hexagrams.filter(hexagram => hexagram.binary !== '000000') },
    });
    const trimmedRegistry = new OperatorRegistry(core, trimmed);
    const qianSecond = core.data.hexagrams.find(hexagram => hexagram.palace === 'qian' && hexagram.palace_generation === '2世');
    const qianFirst = core.data.hexagrams.find(hexagram => hexagram.palace === 'qian' && hexagram.palace_generation === '1世');
    assert.ok(qianSecond && qianFirst);
    assert.ok(parseInt(qianFirst.binary, 2) > parseInt(qianSecond.binary, 2), 'conflict must be written last');
    const inconsistent = new HexagramAlgebra({
      core: new YiJingCore({
        trigrams: core.data.trigrams,
        hexagrams: core.data.hexagrams.map(hexagram => (
          hexagram.id === qianFirst.id ? { ...hexagram, palace_generation: '2世' } : hexagram
        )),
        lines: core.data.lines,
      }),
    });

    record(() => algebra.resolveId('11111'));
    record(() => algebra.resolveId(65));
    record(() => resolveRef(trimmed, '000000'));
    record(() => algebra.apply('shell_exec', '111111'));
    record(() => algebra.apply('predict', '111111'));
    record(() => algebra.apply('change', '111111'));
    record(() => algebra.apply('change', '111111', { positions: [7] }));
    record(() => algebra.apply('change', '111111', { positions: '1' }));
    record(() => algebra.parseExpression('id'.repeat(300)));
    record(() => algebra.parseExpression(new Array(257).fill('id')));
    record(() => algebra.parseExpression(''));
    record(() => algebra.parseExpression('cuo∘∘zong'));
    record(() => algebra.mapOrder({ source: 'nope', target: 'king_wen', input: 1 }));
    record(() => inconsistent.mapOrder(
      { source: 'king_wen', target: 'palace', input: qianSecond.king_wen },
      { strictMapping: true },
    ));
    record(() => algebra.verify({ scope: { kind: 'set', inputs: [] } }));
    record(() => algebra.verify({ scope: { kind: 'all' }, invariants: ['nope'] }));
    record(() => applyOperator(trimmedRegistry, 'invert', '111111'));
    record(() => new HexagramAlgebra({ core: { data: { hexagrams: [] } }, strictData: true }));
    record(() => algebra.register({ name: 'bad', apply: () => 'xyz' }));

    for (const code of Object.keys(ERROR_CODES)) {
      assert.ok(triggered.has(code), `error code not triggered: ${code}`);
    }
    assert.equal(triggered.size, 19);
  });

  it('validates positions boundaries with dedup semantics', () => {
    assert.equal(algebra.apply('change', '111111', { positions: [1, 1, 1] }).resultBin, '011111');
    assert.equal(algebra.apply('change', '111111', { positions: [1, 1] }).positions.length, 1);
    for (const positions of [[], null, [0], [7], [1.5], '1']) {
      assert.throws(
        () => algebra.apply('change', '111111', { positions }),
        error => error.name === 'AlgebraError',
        JSON.stringify(positions),
      );
    }
  });
});

describe('invariant determinism (spec 4.2)', () => {
  it('passes group invariants on self-reverse hexagrams without false positives', () => {
    for (const binary of SELF_REVERSE) {
      const report = algebra.verify({
        scope: { kind: 'single', input: binary },
        invariants: ['closure', 'involution', 'group'],
      });
      assert.deepEqual(report.summary, { total: 3, pass: 3, fail: 0 }, binary);
    }
  });

  it('regenerates byte-identical full reports with bounded volume', () => {
    const first = JSON.stringify(algebra.verify({ scope: { kind: 'all' } }));
    const second = JSON.stringify(algebra.verify({ scope: { kind: 'all' } }));
    assert.equal(first, second);
    assert.ok(first.length < 40000, 'report volume grows only with failures');
  });
});