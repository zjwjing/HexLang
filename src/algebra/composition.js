/**
 * 组合演算：表达式解析与逐算子求值（不化简、不跳步）
 *
 * 语法边界：
 * - 字符串形态只接受线性序列（∘ 或 >>），不支持括号/优先级；
 *   数学记法 f∘g 表示"先 g 后 f"，故切分后反转为执行顺序。
 * - 数组形态按显式顺序（左→右）执行。
 */
import { fail } from './errors.js';
import { applyOperator } from './operators.js';
import { resolveRef } from './identity.js';

export const MAX_STEPS = 256;
export const MAX_EXPRESSION_LENGTH = 512;
export const DEFAULT_SEPARATORS = Object.freeze(['∘', '>>']);

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function freezeStep(op, positions) {
  return Object.freeze({
    op,
    positions: positions ? Object.freeze([...positions]) : null,
  });
}

export function parseExpression(expression, options = {}) {
  const empty = options.empty ?? 'error';

  if (Array.isArray(expression)) {
    if (expression.length > MAX_STEPS) fail('EXPRESSION_TOO_MANY_STEPS');
    if (expression.length === 0) {
      if (empty === 'identity') return Object.freeze([]);
      fail('EMPTY_COMPOSITION');
    }
    const steps = expression.map(item => {
      if (typeof item === 'string') return freezeStep(item, null);
      if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.op === 'string') {
        return freezeStep(item.op, item.positions ?? null);
      }
      return fail('INVALID_EXPRESSION');
    });
    return Object.freeze(steps);
  }

  if (typeof expression !== 'string') fail('INVALID_EXPRESSION');
  if (expression.length > MAX_EXPRESSION_LENGTH) fail('EXPRESSION_TOO_LONG');
  if (expression.trim() === '') {
    if (empty === 'identity') return Object.freeze([]);
    fail('EMPTY_COMPOSITION');
  }

  const separators = options.separators ?? DEFAULT_SEPARATORS;
  const pattern = new RegExp(separators.map(escapeRegExp).join('|'), 'g');
  const tokens = expression.split(pattern).map(token => token.trim());
  if (tokens.some(token => token === '')) fail('INVALID_EXPRESSION');
  if (tokens.length > MAX_STEPS) fail('EXPRESSION_TOO_MANY_STEPS');

  return Object.freeze(tokens.reverse().map(token => freezeStep(token, null)));
}

export function evaluateComposition(expression, initial, context = {}) {
  const { registry, index } = context;
  const emptyComposition = context.emptyComposition ?? 'error';
  const steps = parseExpression(expression, { empty: emptyComposition });
  const normalized = steps.map(step => registry.normalize(step.op));
  const start = resolveRef(index, initial);

  const trace = [];
  let current = start.binary;
  for (let position = 0; position < steps.length; position += 1) {
    const applied = applyOperator(registry, normalized[position], current, steps[position].positions);
    current = applied.resultBin;
    trace.push(resolveRef(index, current));
  }

  return Object.freeze({
    final: resolveRef(index, current),
    trace: Object.freeze(trace),
    steps: steps.length,
    normalized: Object.freeze([...normalized]),
  });
}