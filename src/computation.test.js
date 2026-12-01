import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  analyzeComputationInput,
  classifyConversionFailure,
  ComputationError,
  computeExact,
  formatComputationMarker,
  resolveUnitDimension,
} from './computation.js';

function assertComputationError(callback, code) {
  assert.throws(callback, error => {
    assert.ok(error instanceof ComputationError);
    assert.equal(error.name, 'ComputationError');
    assert.equal(error.code, code);
    return true;
  });
}

describe('exact computation kernel', () => {
  it('computes decimal arithmetic without floating-point drift', () => {
    const result = computeExact({ expression: '0.1 + 0.2' });
    assert.deepEqual(result, {
      operation: 'exact_compute',
      expression: '0.1 + 0.2',
      rational: '3/10',
      value: '0.3',
      unit: null,
      fromUnit: null,
      toUnit: null,
      canonical: '0.3',
    });
    assert.equal(formatComputationMarker(result), '【计算结果：0.3】');
  });

  it('honors parentheses, precedence, unary signs, and exact fractions', () => {
    assert.equal(computeExact({ expression: '(1 + 2) * 3' }).canonical, '9');
    assert.equal(computeExact({ expression: '-(2 + 3) * 4' }).canonical, '-20');
    assert.equal(computeExact({ expression: '+7 / 2' }).rational, '7/2');
    assert.equal(computeExact({ expression: '1 / 3' }).canonical, '1/3');
  });

  it('normalizes full-width arithmetic operators and parentheses', () => {
    assert.equal(computeExact({ expression: '（1＋2）×3' }).canonical, '9');
  });

  it('rejects division by zero and malformed or implicit expressions', () => {
    assertComputationError(() => computeExact({ expression: '1 / 0' }), 'DIVISION_BY_ZERO');
    for (const expression of ['1..2', '2(3)', '1 +', 'process.exit()', '1;2']) {
      assertComputationError(() => computeExact({ expression }), 'INVALID_EXPRESSION');
    }
  });

  it('bounds expression size, numeric size, tokens, and nesting depth', () => {
    assertComputationError(() => computeExact({ expression: '1+'.repeat(300) }), 'EXPRESSION_TOO_LONG');
    assertComputationError(() => computeExact({ expression: '9'.repeat(129) }), 'NUMERIC_LIMIT');
    assertComputationError(() => computeExact({ expression: `${'('.repeat(33)}1${')'.repeat(33)}` }), 'DEPTH_LIMIT');
    assertComputationError(() => computeExact({ expression: Array(256).fill('1').join('+') }), 'INVALID_EXPRESSION');
  });

  it('rejects invalid requests and unsafe dynamic execution', () => {
    assertComputationError(() => computeExact(null), 'INVALID_REQUEST');
    assertComputationError(() => computeExact({ expression: '' }), 'INVALID_EXPRESSION');
    assertComputationError(() => computeExact({ expression: 'globalThis.process.exit()' }), 'INVALID_EXPRESSION');
    assertComputationError(() => computeExact({ expression: 'require("node:fs")' }), 'INVALID_EXPRESSION');
  });

  it('converts length, mass, time, temperature, and binary storage exactly', () => {
    const cases = [
      [{ expression: '1.5', fromUnit: 'km', toUnit: 'm' }, '1500 m', 'm'],
      [{ expression: '2', fromUnit: 'kg', toUnit: 'g' }, '2000 g', 'g'],
      [{ expression: '90', fromUnit: 'min', toUnit: 'h' }, '3/2 h', 'h'],
      [{ expression: '25', fromUnit: '°C', toUnit: '°F' }, '77 °F', '°F'],
      [{ expression: '1', fromUnit: 'GiB', toUnit: 'MiB' }, '1024 MiB', 'MiB'],
    ];
    for (const [args, canonical, unit] of cases) {
      const result = computeExact(args);
      assert.equal(result.canonical, canonical);
      assert.equal(result.unit, unit);
    }
    assert.equal(computeExact({ expression: '90', fromUnit: 'min', toUnit: 'h' }).rational, '3/2');
  });

  it('accepts documented Chinese unit aliases and returns canonical symbols', () => {
    const result = computeExact({ expression: '1.5', fromUnit: '千米', toUnit: '米' });
    assert.equal(result.fromUnit, 'km');
    assert.equal(result.toUnit, 'm');
    assert.equal(result.canonical, '1500 m');
  });

  it('rejects incomplete, unknown, and incompatible unit conversions', () => {
    assertComputationError(
      () => computeExact({ expression: '1', fromUnit: 'm' }),
      'UNIT_PAIR_REQUIRED',
    );
    assertComputationError(
      () => computeExact({ expression: '1', toUnit: 'm' }),
      'UNIT_PAIR_REQUIRED',
    );
    assertComputationError(
      () => computeExact({ expression: '1', fromUnit: 'm', toUnit: 'kg' }),
      'INCOMPATIBLE_UNITS',
    );
    assertComputationError(
      () => computeExact({ expression: '1', fromUnit: 'm', toUnit: 'parsec' }),
      'INVALID_UNIT',
    );
  });
});

describe('computation intent analysis', () => {
  it('extracts arithmetic intent and an exact expression spec', () => {
    assert.deepEqual(analyzeComputationInput('计算 0.1 + 0.2'), {
      required: true,
      kind: 'arithmetic',
      spec: { expression: '0.1 + 0.2' },
    });
    assert.deepEqual(analyzeComputationInput('(1 + 2) * 3 等于多少'), {
      required: true,
      kind: 'arithmetic',
      spec: { expression: '(1 + 2) * 3' },
    });
    assert.deepEqual(analyzeComputationInput('1 + 2 = ?'), {
      required: true,
      kind: 'arithmetic',
      spec: { expression: '1 + 2' },
    });
    assert.deepEqual(analyzeComputationInput('1 + 2 等于？'), {
      required: true,
      kind: 'arithmetic',
      spec: { expression: '1 + 2' },
    });
  });

  it('extracts unit conversion intent with canonical unit symbols', () => {
    assert.deepEqual(analyzeComputationInput('把 1.5 千米转换为米'), {
      required: true,
      kind: 'unit-conversion',
      spec: { expression: '1.5', fromUnit: 'km', toUnit: 'm' },
    });
    assert.deepEqual(analyzeComputationInput('25 °C 等于多少 °F'), {
      required: true,
      kind: 'unit-conversion',
      spec: { expression: '25', fromUnit: '°C', toUnit: '°F' },
    });
  });

  it('does not mistake ordinary hexagram or hardware text for computation', () => {
    for (const input of ['乾卦的计算能力', '4080S 有 16GB 显存', '请解释六十四卦']) {
      assert.deepEqual(analyzeComputationInput(input), {
        required: false,
        kind: null,
        spec: null,
      });
    }
  });

  it('fails closed when a computation phrase cannot be safely extracted', () => {
    assert.deepEqual(analyzeComputationInput('请计算一些复杂的问题'), {
      required: false,
      kind: null,
      spec: null,
    });
  });
});
describe('computation intent rejection', () => {
  it('classifies incompatible, unknown, and incomplete unit conversions', () => {
    assert.deepEqual(classifyConversionFailure({ expression: '1', fromUnit: 'm', toUnit: 'kg' }), {
      code: 'INCOMPATIBLE_UNITS',
      message: '单位维度不一致（length 与 mass），无法换算',
    });
    assert.equal(classifyConversionFailure({ expression: '1', fromUnit: 'm', toUnit: 'parsec' }).code, 'UNKNOWN_UNIT');
    assert.equal(classifyConversionFailure({ expression: '1', fromUnit: 'm' }).code, 'UNKNOWN_UNIT');
    assert.equal(classifyConversionFailure({ expression: '1' }), null);
  });

  it('resolves unit dimensions without executing conversions', () => {
    assert.equal(resolveUnitDimension('km'), 'length');
    assert.equal(resolveUnitDimension('千克'), 'mass');
    assert.equal(resolveUnitDimension('℃'), 'temperature');
    assert.equal(resolveUnitDimension('parsec'), null);
    assert.equal(resolveUnitDimension(42), null);
  });

  it('marks incompatible conversions as required but rejected, without computing', () => {
    const intent = analyzeComputationInput('把 1 米转换为 kg');
    assert.equal(intent.required, true);
    assert.equal(intent.kind, 'unit-conversion');
    assert.deepEqual(intent.spec, { expression: '1', fromUnit: 'm', toUnit: 'kg' });
    assert.deepEqual(intent.rejection, {
      code: 'INCOMPATIBLE_UNITS',
      message: '单位维度不一致（length 与 mass），无法换算',
    });
  });

  it('marks unknown target units as rejected with a null canonical target', () => {
    const intent = analyzeComputationInput('把 3 米转换为 parsec');
    assert.equal(intent.required, true);
    assert.equal(intent.kind, 'unit-conversion');
    assert.equal(intent.spec.toUnit, null);
    assert.deepEqual(intent.rejection, {
      code: 'UNKNOWN_UNIT',
      message: '未知单位「parsec」，无法换算',
    });
  });

  it('keeps non-rejection branches free of the rejection key', () => {
    for (const input of ['计算 0.1 + 0.2', '把 1.5 千米转换为米', '乾卦的计算能力', '']) {
      const intent = analyzeComputationInput(input);
      assert.equal(Object.hasOwn(intent, 'rejection'), false);
    }
  });
});
