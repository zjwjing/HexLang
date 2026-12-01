import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { YiJingCore } from '../yijing-core.js';
import { AlgebraError } from './errors.js';
import { createCanonicalIndex } from './identity.js';
import { OperatorRegistry } from './registry.js';

const core = new YiJingCore();
const index = createCanonicalIndex(core);

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof AlgebraError);
    return error.code;
  }
  throw new Error('expected AlgebraError');
}

describe('operator registry', () => {
  it('normalizes aliases to canonical names', () => {
    const registry = new OperatorRegistry(core, index);
    const pairs = [
      ['id', 'identity'],
      ['cuo', 'invert'],
      ['zong', 'reverse'],
      ['hu', 'mutual'],
      ['jiao', 'exchange'],
      ['bian', 'change'],
      ['invert', 'invert'],
    ];
    for (const [input, expected] of pairs) assert.equal(registry.normalize(input), expected);
    assert.deepEqual(registry.names(), ['identity', 'invert', 'reverse', 'mutual', 'exchange', 'change']);
  });

  it('exposes operator metadata through catalog', () => {
    const registry = new OperatorRegistry(core, index);
    const catalog = registry.catalog();
    assert.equal(catalog.length, 6);
    const byName = Object.fromEntries(catalog.map(spec => [spec.name, spec]));

    assert.equal(byName.invert.isInvolution, true);
    assert.equal(byName.reverse.isInvolution, true);
    assert.equal(byName.exchange.isInvolution, true);
    assert.equal(byName.mutual.isInvolution, false);
    assert.equal(byName.identity.isInvolution, true);
    assert.equal(byName.change.isInvolution, true);
    assert.equal(byName.change.requiresPositions, true);
    assert.equal(byName.change.arity, 2);
    for (const spec of catalog) {
      assert.equal(spec.requiresPositions, spec.name === 'change');
      assert.equal(spec.domain, 'hex64');
      assert.equal(spec.codomain, 'hex64');
      assert.ok(Object.isFrozen(spec));
    }
    assert.equal(registry.describe('cuo').name, 'invert');
    assert.equal(registry.describe('unknown-op'), null);
  });

  it('rejects unknown and predictive operator names', () => {
    const registry = new OperatorRegistry(core, index);
    assert.equal(codeOf(() => registry.normalize('shell_exec')), 'UNKNOWN_OPERATOR');
    assert.equal(codeOf(() => registry.normalize(null)), 'UNKNOWN_OPERATOR');
    for (const name of ['predict', 'fortune', 'random', 'divination', 'suangua']) {
      assert.equal(codeOf(() => registry.normalize(name)), 'PREDICTIVE_OPERATOR_REJECTED');
    }
  });

  it('registers valid operators and bumps tableVersion', () => {
    const registry = new OperatorRegistry(core, index);
    const before = registry.tableVersion;
    registry.register({
      name: 'rotate',
      aliases: ['rot'],
      arity: 1,
      isInvolution: false,
      requiresPositions: false,
      apply: binary => binary[5] + binary.slice(0, 5),
    });
    assert.equal(registry.tableVersion, before + 1);
    assert.equal(registry.normalize('rot'), 'rotate');
    assert.ok(registry.tables.simple.has('rotate'));
    assert.equal(registry.tables.simple.get('rotate')[63] >= 0, true);
  });

  it('rejects invalid operator definitions without polluting the registry', () => {
    const registry = new OperatorRegistry(core, index);
    const before = registry.tableVersion;
    const namesBefore = registry.names();

    assert.equal(codeOf(() => registry.register({ name: 'bad', apply: () => 'xyz' })), 'INVALID_OPERATOR');
    assert.equal(codeOf(() => registry.register({ name: 'bad', apply: () => '11111' })), 'INVALID_OPERATOR');
    assert.equal(codeOf(() => registry.register({ name: 'bad', apply: null })), 'INVALID_OPERATOR');
    assert.equal(codeOf(() => registry.register({ name: '', apply: () => '111111' })), 'INVALID_OPERATOR');

    assert.equal(registry.tableVersion, before);
    assert.deepEqual(registry.names(), namesBefore);
  });
});