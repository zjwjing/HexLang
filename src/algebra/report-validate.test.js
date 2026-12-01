import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { REPORT_SCHEMA, validateReport } from './report-validate.js';

function validReport() {
  return {
    schema: REPORT_SCHEMA,
    scope: 'all',
    datasetSha256: 'a'.repeat(64),
    results: [
      {
        name: 'closure',
        passed: true,
        passRate: 100,
        checked: 10,
        failed: 0,
        counterexamples: [],
      },
      {
        name: 'involution',
        passed: false,
        passRate: 80,
        checked: 10,
        failed: 2,
        counterexamples: [
          { invariant: 'involution', operator: 'invert', hexagram: '111111', path: ['invert'], expected: '111111', actual: '000000' },
          { invariant: 'involution', operator: 'invert', hexagram: '000000', path: ['invert'], expected: '000000', actual: '111111' },
        ],
      },
    ],
    summary: { total: 2, pass: 1, fail: 1 },
    counterexamples: [
      { invariant: 'involution', operator: 'invert', hexagram: '111111', path: ['invert'], expected: '111111', actual: '000000' },
      { invariant: 'involution', operator: 'invert', hexagram: '000000', path: ['invert'], expected: '000000', actual: '111111' },
    ],
  };
}

describe('validateReport', () => {
  it('accepts a structurally valid report', () => {
    assert.deepEqual(validateReport(validReport()), []);
  });

  it('rejects wrong schema versions', () => {
    const report = validReport();
    report.schema = 'hexlang.hex-context/1.0';
    assert.ok(validateReport(report).some(error => error.includes('schema')));
  });

  it('rejects out-of-range pass rates', () => {
    for (const passRate of [-1, 100.1, Number.NaN]) {
      const report = validReport();
      report.results[0].passRate = passRate;
      assert.ok(validateReport(report).some(error => error.includes('passRate')), String(passRate));
    }
  });

  it('rejects inconsistent summary counts', () => {
    const report = validReport();
    report.summary = { total: 3, pass: 2, fail: 0 };
    const errors = validateReport(report);
    assert.ok(errors.some(error => error.includes('summary.pass + summary.fail')));
    assert.ok(errors.some(error => error.includes('summary.total')));
  });

  it('rejects failed results without counterexamples', () => {
    const report = validReport();
    report.results[1].counterexamples = [];
    report.counterexamples = [];
    assert.ok(validateReport(report).some(error => error.includes('no counterexamples')));
  });

  it('rejects passed results that carry failures', () => {
    const report = validReport();
    report.results[0].failed = 1;
    report.summary = { total: 2, pass: 2, fail: 0 };
    assert.ok(validateReport(report).some(error => error.includes('passed but has failures')));
  });

  it('rejects non-object input and malformed fields', () => {
    assert.deepEqual(validateReport(null), ['report must be an object']);
    const report = validReport();
    report.datasetSha256 = 'short';
    report.scope = '';
    report.counterexamples = null;
    const errors = validateReport(report);
    assert.ok(errors.some(error => error.includes('datasetSha256')));
    assert.ok(errors.some(error => error.includes('scope')));
    assert.ok(errors.some(error => error.includes('counterexamples')));
  });
});