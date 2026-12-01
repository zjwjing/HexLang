/**
 * 6 个确定性算子（全部委托 YiJingCore 位运算，不重写位序逻辑）
 *
 * 语义边界：
 * - change 严格按爻位语义（1=初爻..6=上爻），委托 YiJingCore.bian；
 *   不采用 Hex64Engine.operate('bian') 的 XOR/全变语义。
 * - 所有算子为 (binary, positions?) => binary 纯函数，无时间/随机/外部状态。
 */
import { fail } from './errors.js';

const BINARY_PATTERN = /^[01]{6}$/;

export function assertBinary(binary) {
  if (typeof binary !== 'string' || !BINARY_PATTERN.test(binary)) {
    fail('INVALID_HEXAGRAM_ID');
  }
  return binary;
}

export function isBinary(value) {
  return typeof value === 'string' && BINARY_PATTERN.test(value);
}

export function normalizePositions(positions) {
  if (positions === undefined || positions === null) fail('POSITIONS_REQUIRED');
  if (!Array.isArray(positions)) fail('POSITIONS_NOT_ARRAY');
  if (positions.length === 0) fail('POSITIONS_REQUIRED');
  for (const position of positions) {
    if (!Number.isInteger(position) || position < 1 || position > 6) fail('POSITION_OUT_OF_RANGE');
  }
  return [...new Set(positions)].sort((left, right) => left - right);
}

export function maskOf(positions) {
  return positions.reduce((mask, position) => mask | (1 << (position - 1)), 0);
}

export function maskToPositions(mask) {
  const positions = [];
  for (let index = 0; index < 6; index += 1) {
    if (mask & (1 << index)) positions.push(index + 1);
  }
  return positions;
}

export function operatorFunctions(core) {
  return {
    identity: binary => binary,
    invert: binary => core.cuo(binary),
    reverse: binary => core.zong(binary),
    mutual: binary => core.hu(binary),
    exchange: binary => core.jiao(binary),
    change: (binary, positions) => core.bian(binary, positions),
  };
}

function step(op, resultBin, positions) {
  return Object.freeze({ op, resultBin, positions: positions ? Object.freeze([...positions]) : null });
}

export function applyOperator(registry, operatorName, inputBinary, positions) {
  const spec = registry.resolve(operatorName);
  const binary = assertBinary(inputBinary);
  const normalizedPositions = spec.requiresPositions ? normalizePositions(positions) : null;
  const index = registry.index;
  const hexIndex = index.byBinaryIndex.get(binary);
  if (hexIndex === undefined) fail('DATA_MISSING');

  const table = spec.requiresPositions
    ? registry.tables.change.get(maskOf(normalizedPositions))
    : registry.tables.simple.get(spec.name);

  if (table && table[hexIndex] >= 0) {
    return step(spec.name, index.refs[table[hexIndex]].binary, normalizedPositions);
  }

  const resultBinary = spec.requiresPositions
    ? spec.apply(binary, normalizedPositions)
    : spec.apply(binary);
  const resultRef = index.byBinary.get(resultBinary);
  if (!resultRef) fail('CLOSURE_VIOLATION', resultBinary);
  if (table) table[hexIndex] = resultRef.xiantian;
  return step(spec.name, resultBinary, normalizedPositions);
}