/**
 * 不变量报告结构自校验（与 hex-context.js 的 validateHexContext 同风格：
 * 返回错误字符串数组，空数组表示通过）。
 */

export const REPORT_SCHEMA = 'hexlang.hexagram-invariant-report/1.0';
export const INVARIANT_NAMES = Object.freeze([
  'closure',
  'involution',
  'commutativity',
  'group',
  'mutual-convergence',
  'change-cancellation',
  'data-consistency',
]);

const SHA256_PATTERN = /^[a-f0-9]{64}$/;

function isPositiveInteger(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function validateReport(report) {
  const errors = [];
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    return ['report must be an object'];
  }
  if (report.schema !== REPORT_SCHEMA) errors.push(`schema must be ${REPORT_SCHEMA}`);
  if (typeof report.scope !== 'string' || !report.scope) errors.push('scope must be a non-empty string');
  if (typeof report.datasetSha256 !== 'string' || !SHA256_PATTERN.test(report.datasetSha256)) {
    errors.push('datasetSha256 must be a 64-char hex digest');
  }
  if (!Array.isArray(report.results) || report.results.length === 0) {
    errors.push('results must be a non-empty array');
  } else {
    for (const [index, result] of report.results.entries()) {
      if (!result || typeof result !== 'object') {
        errors.push(`results[${index}] must be an object`);
        continue;
      }
      if (typeof result.name !== 'string' || !INVARIANT_NAMES.includes(result.name)) {
        errors.push(`results[${index}].name is not a known invariant`);
      }
      if (typeof result.passed !== 'boolean') errors.push(`results[${index}].passed must be boolean`);
      if (typeof result.passRate !== 'number' || !Number.isFinite(result.passRate) || result.passRate < 0 || result.passRate > 100) {
        errors.push(`results[${index}].passRate must be within [0,100]`);
      }
      if (!isPositiveInteger(result.checked)) errors.push(`results[${index}].checked must be a non-negative integer`);
      if (!isPositiveInteger(result.failed)) errors.push(`results[${index}].failed must be a non-negative integer`);
      if (isPositiveInteger(result.checked) && isPositiveInteger(result.failed) && result.failed > result.checked) {
        errors.push(`results[${index}].failed must not exceed checked`);
      }
      if (!Array.isArray(result.counterexamples)) errors.push(`results[${index}].counterexamples must be an array`);
      else if (result.failed > 0 && result.counterexamples.length === 0) {
        errors.push(`results[${index}] failed but has no counterexamples`);
      }
      if (result.passed === true && result.failed > 0) {
        errors.push(`results[${index}] passed but has failures`);
      }
      if (result.passed === false && result.failed === 0) {
        errors.push(`results[${index}] failed but reports zero failures`);
      }
    }
  }
  if (!Array.isArray(report.counterexamples)) errors.push('counterexamples must be an array');
  const summary = report.summary;
  if (!summary || typeof summary !== 'object') {
    errors.push('summary must be an object');
  } else {
    if (!isPositiveInteger(summary.total) || !isPositiveInteger(summary.pass) || !isPositiveInteger(summary.fail)) {
      errors.push('summary counts must be non-negative integers');
    } else {
      if (summary.pass + summary.fail !== summary.total) errors.push('summary.pass + summary.fail must equal summary.total');
      if (Array.isArray(report.results) && summary.total !== report.results.length) {
        errors.push('summary.total must equal results.length');
      }
      if (Array.isArray(report.results) && summary.pass !== report.results.filter(result => result?.passed === true).length) {
        errors.push('summary.pass must equal the number of passed results');
      }
      if (Array.isArray(report.results) && summary.fail !== report.results.filter(result => result?.passed !== true).length) {
        errors.push('summary.fail must equal the number of failed results');
      }
    }
  }
  return errors;
}