import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import relationsData from '../../data/knowledge/canonical/relations.json' with { type: 'json' };
import { YiJingCore } from '../yijing-core.js';
import { createInvariants } from './invariants.js';
import { AlgebraError } from './errors.js';
import { createCanonicalIndex, resolveRef } from './identity.js';
import { OperatorRegistry } from './registry.js';

const core = new YiJingCore();
const index = createCanonicalIndex(core);

function build() {
  const registry = new OperatorRegistry(core, index);
  const invariants = createInvariants({ registry, index });
  return { registry, invariants };
}

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof AlgebraError);
    return error.code;
  }
  throw new Error('expected AlgebraError');
}

describe('invariant verification on the canonical dataset', () => {
  it('passes all seven invariants on all 64 hexagrams', () => {
    const { invariants } = build();
    const report = invariants.verify({ scope: { kind: 'all' } });
    assert.equal(report.schema, 'hexlang.hexagram-invariant-report/1.0');
    assert.equal(report.scope, 'all');
    assert.deepEqual(report.summary, { total: 7, pass: 7, fail: 0 });
    assert.deepEqual(report.results.map(result => result.name), [
      'closure',
      'involution',
      'commutativity',
      'group',
      'mutual-convergence',
      'change-cancellation',
      'data-consistency',
    ]);
    for (const result of report.results) {
      assert.equal(result.passed, true, result.name);
      assert.equal(result.passRate, 100, result.name);
      assert.equal(result.failed, 0, result.name);
      assert.ok(result.checked > 0, result.name);
    }
    assert.deepEqual(report.counterexamples, []);
    assert.ok(Object.isFrozen(report));
    assert.ok(Object.isFrozen(report.results));
  });

  it('is byte-for-byte reproducible', () => {
    const { invariants } = build();
    const first = JSON.stringify(invariants.verify({ scope: { kind: 'all' } }));
    for (let i = 0; i < 3; i += 1) {
      assert.equal(JSON.stringify(invariants.verify({ scope: { kind: 'all' } })), first);
    }
  });

  it('supports single and set scopes with invariant subsets', () => {
    const { invariants } = build();
    const single = invariants.verify({ scope: { kind: 'single', input: '111111' }, invariants: ['closure', 'involution'] });
    assert.equal(single.scope, 'single');
    assert.deepEqual(single.summary, { total: 2, pass: 2, fail: 0 });

    const set = invariants.verify({ scope: { kind: 'set', inputs: ['111111', 2, { kind: 'xiantian', value: 5 }] } });
    assert.equal(set.scope, 'set');
    assert.deepEqual(set.summary, { total: 7, pass: 7, fail: 0 });
  });

  it('rejects empty scope and unknown invariants', () => {
    const { invariants } = build();
    assert.equal(codeOf(() => invariants.verify({ scope: { kind: 'all' }, invariants: [] })), 'EMPTY_SCOPE');
    assert.equal(codeOf(() => invariants.verify({ scope: { kind: 'set', inputs: [] } })), 'EMPTY_SCOPE');
    assert.equal(codeOf(() => invariants.verify({})), 'EMPTY_SCOPE');
    assert.equal(codeOf(() => invariants.verify({ scope: { kind: 'all' }, invariants: ['closure', 'nope'] })), 'UNKNOWN_INVARIANT');
  });

  it('hits both fixed points and cycles in mutual convergence', () => {
    const { registry } = build();
    const kinds = new Set();
    for (const ref of index.ordered) {
      let current = ref.binary;
      const seen = new Set([current]);
      for (let step = 1; step <= 64; step += 1) {
        current = registry.resolve('mutual') && applyMutual(registry, current);
        if (seen.has(current)) {
          kinds.add(current === [...seen].at(-1) ? 'fixed' : 'cycle');
          break;
        }
        seen.add(current);
      }
    }
    assert.equal(kinds.has('fixed'), true, 'expected at least one fixed point');
    assert.equal(kinds.has('cycle'), true, 'expected at least one cycle');
  });
});

function applyMutual(registry, binary) {
  return registry.resolve('mutual').apply(binary);
}

describe('failure injection', () => {
  it('detects a non-involutive operator declared as involution', () => {
    const { registry } = build();
    registry.register({
      name: 'rotate1',
      aliases: [],
      arity: 1,
      isInvolution: true,
      requiresPositions: false,
      apply: binary => binary[5] + binary.slice(0, 5),
    });
    const invariants = createInvariants({ registry, index });
    const report = invariants.verify({ scope: { kind: 'all' }, invariants: ['involution'] });
    assert.deepEqual(report.summary, { total: 1, pass: 0, fail: 1 });
    const [result] = report.results;
    assert.equal(result.name, 'involution');
    assert.equal(result.passed, false);
    assert.ok(result.counterexamples.length > 0);
    assert.equal(result.counterexamples[0].invariant, 'involution');
    assert.equal(result.counterexamples[0].operator, 'rotate1');
    assert.equal(typeof result.counterexamples[0].expected, 'string');
    assert.equal(typeof result.counterexamples[0].actual, 'string');
  });

  it('detects a poisoned permutation table as a closure violation', () => {
    const { registry } = build();
    registry.tables.simple.get('invert')[63] = 99;
    const invariants = createInvariants({ registry, index });
    const report = invariants.verify({ scope: { kind: 'all' }, invariants: ['closure'] });
    assert.equal(report.summary.pass, 0);
    assert.ok(report.counterexamples.length > 0);
    assert.equal(report.counterexamples[0].invariant, 'closure');
  });

  it('detects relation data conflicts', () => {
    const relations = relationsData.relations.map((relation, i) => (
      i === 0 ? { ...relation, cuo: { ...relation.cuo, binary: relation.base_binary } } : relation
    ));
    const { registry } = build();
    const invariants = createInvariants({ registry, index, relations });
    const report = invariants.verify({ scope: { kind: 'all' }, invariants: ['data-consistency'] });
    assert.equal(report.summary.pass, 0);
    const failure = report.counterexamples.find(item => item.invariant === 'data-consistency');
    assert.ok(failure);
    assert.equal(failure.operator, 'cuo');
    assert.ok(failure.path.includes('cuo'));
  });

  it('reports missing relation records instead of skipping them', () => {
    const { registry } = build();
    const invariants = createInvariants({ registry, index, relations: relationsData.relations.slice(0, 63) });
    const report = invariants.verify({ scope: { kind: 'all' }, invariants: ['data-consistency'] });
    assert.equal(report.summary.pass, 0);
    assert.ok(report.counterexamples.some(item => item.expected === 'relation-record'));
  });
});

describe('fingerprint', () => {
  it('is stable for the same dataset and tracks tableVersion', () => {
    const { registry, invariants } = build();
    const first = invariants.fingerprint();
    assert.match(first.datasetSha256, /^[a-f0-9]{64}$/);
    assert.equal(first.tableVersion, registry.tableVersion);
    assert.equal(first.algebraVersion, '1.0.0');
    assert.deepEqual(invariants.fingerprint(), first);

    registry.register({ name: 'extra', apply: binary => binary });
    assert.equal(invariants.fingerprint().tableVersion, first.tableVersion + 1);
    assert.equal(invariants.fingerprint().datasetSha256, first.datasetSha256);
  });

  it('reports the same dataset digest used by the report', () => {
    const { invariants } = build();
    const report = invariants.verify({ scope: { kind: 'single', input: 1 }, invariants: ['closure'] });
    assert.equal(report.datasetSha256, invariants.fingerprint().datasetSha256);
    assert.equal(resolveRef(index, 1).binary, '111111');
  });
});