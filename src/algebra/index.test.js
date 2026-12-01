import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  AlgebraError,
  apply,
  applyAll,
  catalog,
  deriveAll,
  evaluate,
  fingerprint,
  HexagramAlgebra,
  mapOrder,
  palaceCoordinate,
  parseExpression,
  REPORT_SCHEMA,
  resolveId,
  validateReport,
  verify,
} from './index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const algebra = new HexagramAlgebra();

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof AlgebraError);
    return error.code;
  }
  throw new Error('expected AlgebraError');
}

describe('HexagramAlgebra facade examples from the design', () => {
  it('resolves ids through all input shapes', () => {
    assert.equal(algebra.resolveId({ kind: 'xiantian', value: 0 }).name, '坤');
    assert.equal(algebra.resolveId('111111').kingWen, 1);
    assert.equal(algebra.resolveId({ kind: 'king_wen', value: 2 }).binary, '000000');
    assert.equal(algebra.normalizeId(63), algebra.resolveId(63).binary);
  });

  it('applies operators and returns frozen StepResult objects', () => {
    assert.equal(algebra.apply('cuo', '111111').result.name, '坤');
    assert.equal(algebra.apply('reverse', { kind: 'king_wen', value: 1 }).resultBin, '111111');
    assert.equal(algebra.apply('bian', '111111', { positions: [1, 6] }).resultBin, '011110');
    assert.equal(algebra.apply('hu', '100000').resultBin, '000000');
    assert.equal(algebra.apply('jiao', '111000').resultBin, '000111');

    const step = algebra.apply('invert', '111111');
    assert.ok(Object.isFrozen(step));
    assert.equal(step.op, 'invert');
    assert.equal(step.input.binary, '111111');
    assert.equal(step.resultBin, '000000');
    assert.equal(step.positions, null);
  });

  it('applies one operator over all 64 hexagrams in xiantian order', () => {
    const all = algebra.applyAll('invert');
    assert.equal(all.length, 64);
    for (let i = 0; i < all.length; i += 1) {
      assert.equal(all[i].input.xiantian, i);
      assert.equal(all[i].resultBin, all[i].result.binary);
    }
  });

  it('exposes catalog metadata', () => {
    const specs = algebra.catalog();
    assert.equal(specs.length, 6);
    assert.deepEqual(specs.map(spec => spec.name), ['identity', 'invert', 'reverse', 'mutual', 'exchange', 'change']);
    assert.equal(specs.find(spec => spec.name === 'change').requiresPositions, true);
  });

  it('derives all operator views and requires positions for change', () => {
    const derived = algebra.deriveAll('111111', { positions: [1] });
    assert.equal(derived.base.binary, '111111');
    assert.equal(derived.invert.binary, '000000');
    assert.equal(derived.reverse.binary, '111111');
    assert.equal(derived.mutual.binary, '111111');
    assert.equal(derived.exchange.binary, '111111');
    assert.equal(derived.change.binary, '011111');
    assert.equal(codeOf(() => algebra.deriveAll('111111')), 'POSITIONS_REQUIRED');
  });

  it('evaluates compositions and exposes traces', () => {
    const result = algebra.evaluate('cuo∘zong', '111000');
    assert.equal(result.final.binary, '111000');
    assert.equal(result.steps, 2);
    assert.equal(result.trace.length, 2);
    assert.deepEqual(result.normalized, ['reverse', 'invert']);
    assert.deepEqual(algebra.parseExpression('cuo∘zong').map(step => step.op), ['zong', 'cuo']);
  });

  it('maps orders and palace coordinates', () => {
    const mapping = algebra.mapOrder({ source: 'xiantian', target: 'king_wen', input: { kind: 'xiantian', value: 63 } });
    assert.equal(mapping.output, 1);
    assert.equal(mapping.consistent, true);
    assert.deepEqual(algebra.palaceCoordinate('111111'), {
      palace: 'qian',
      position: 0,
      generation: '本宫',
      shi: 6,
      ying: 3,
    });
  });

  it('verifies invariants, validates reports and fingerprints the dataset', () => {
    const report = algebra.verify({ scope: { kind: 'all' }, invariants: ['closure', 'involution', 'group'] });
    assert.equal(report.schema, REPORT_SCHEMA);
    assert.deepEqual(report.summary, { total: 3, pass: 3, fail: 0 });
    assert.equal(report.results[2].name, 'group');
    assert.deepEqual(algebra.validateReport(report), []);

    const fp = algebra.fingerprint();
    assert.match(fp.datasetSha256, /^[a-f0-9]{64}$/);
    assert.equal(fp.algebraVersion, '1.0.0');
    assert.equal(fp.tableVersion, 1);
  });

  it('exposes named functions backed by a default instance', () => {
    assert.equal(apply('cuo', '111111').resultBin, '000000');
    assert.equal(applyAll('identity').length, 64);
    assert.equal(resolveId('111111').name, '乾');
    assert.equal(catalog().length, 6);
    assert.equal(deriveAll('111111', { positions: [1] }).change.binary, '011111');
    assert.equal(parseExpression('cuo∘zong').length, 2);
    assert.equal(evaluate('cuo∘zong', '111000').final.binary, '111000');
    assert.equal(mapOrder({ source: 'king_wen', target: 'xiantian', input: 1 }).output, 63);
    assert.equal(palaceCoordinate('111111').position, 0);
    assert.deepEqual(verify({ scope: { kind: 'single', input: '111111' }, invariants: ['closure'] }).summary, { total: 1, pass: 1, fail: 0 });
    assert.equal(fingerprint().algebraVersion, '1.0.0');
    assert.deepEqual(validateReport(verify({ scope: { kind: 'single', input: '111111' }, invariants: ['closure'] })), []);
  });

  it('supports registering custom operators through the facade', () => {
    const custom = new HexagramAlgebra();
    custom.register({
      name: 'rotate',
      apply: binary => binary[5] + binary.slice(0, 5),
    });
    assert.equal(custom.catalog().length, 7);
    assert.equal(custom.fingerprint().tableVersion, 2);
  });

  it('fails closed in strictData mode', () => {
    const core = { data: { hexagrams: [] } };
    assert.equal(codeOf(() => new HexagramAlgebra({ core, strictData: true })), 'DATA_INCONSISTENT');
    const lax = new HexagramAlgebra({ core, strictData: false });
    assert.ok(lax.datasetIssues.length > 0);
  });
});

describe('package exports contract', () => {
  it('keeps legacy exports and adds ./algebra', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.main, 'src/core.js');
    assert.equal(pkg.types, 'src/core.d.ts');
    assert.ok(Object.hasOwn(pkg.exports, '.'));
    assert.ok(Object.hasOwn(pkg.exports, './database'));
    assert.ok(Object.hasOwn(pkg.exports, './data'));
    assert.deepEqual(pkg.exports['./algebra'], {
      import: './src/algebra/index.js',
      types: './src/algebra/algebra.d.ts',
    });
    assert.equal(fs.existsSync(path.join(root, 'src/algebra/index.js')), true);
    assert.equal(fs.existsSync(path.join(root, 'src/algebra/algebra.d.ts')), true);
  });

  it('loads the algebra subpath without circular dependency warnings', async () => {
    const module = await import(pathToFileURL(path.join(root, 'src/algebra/index.js')).href);
    for (const name of [
      'HexagramAlgebra', 'apply', 'applyAll', 'resolveId', 'catalog', 'register',
      'deriveAll', 'parseExpression', 'evaluate', 'mapOrder', 'palaceCoordinate',
      'verify', 'validateReport', 'fingerprint',
    ]) {
      assert.ok(name in module, name);
    }
  });
});