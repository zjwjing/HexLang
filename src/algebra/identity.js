/**
 * 卦象标识解析与 canonical 索引（只读，构造期一次性建索引）
 *
 * 支持三态标识：
 * - 6 位二进制字符串（如 '111111'）
 * - 文王序 1–64（裸数字默认按文王序解释）
 * - 先天序 0–63（必须显式 { kind: 'xiantian', value }）
 *
 * 先天序不是 canonical 字段，由 parseInt(binary, 2) 派生，不修改数据文件。
 */
import crypto from 'node:crypto';
import { fail } from './errors.js';

const BINARY_PATTERN = /^[01]{6}$/;
const DATA_MISSING = 'DATA_MISSING';
const INVALID = 'INVALID_HEXAGRAM_ID';
const RANGE = 'ID_OUT_OF_RANGE';

function assertInteger(value, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(INVALID);
  if (value < min || value > max) fail(RANGE);
  return value;
}

function buildRecord(hexagram) {
  return Object.freeze({
    ...hexagram,
    palaceGeneration: hexagram.palace_generation,
    shi: hexagram.shi_yao,
    ying: hexagram.ying_yao,
  });
}

function buildRef(record, index) {
  return Object.freeze({
    index,
    binary: record.binary,
    kingWen: record.king_wen,
    xiantian: index,
    name: record.name,
    fullName: record.full_name,
    lower: record.lower,
    upper: record.upper,
    palace: record.palace,
    palaceGeneration: record.palace_generation,
    shi: record.shi_yao,
    ying: record.ying_yao,
    record,
  });
}

export function createCanonicalIndex(core) {
  const records = core.data.hexagrams.map(buildRecord);
  const issues = [];
  if (records.length !== 64) issues.push(`hexagrams count is ${records.length}, expected 64`);

  const byBinaryIndex = new Map();
  const byKingWen = new Map();
  const byXiantian = new Map();
  const refs = new Array(64);

  for (const record of records) {
    if (!BINARY_PATTERN.test(record.binary)) {
      issues.push(`invalid binary: ${record.binary}`);
      continue;
    }
    const xiantian = parseInt(record.binary, 2);
    if (byBinaryIndex.has(record.binary)) issues.push(`duplicate binary: ${record.binary}`);
    if (byKingWen.has(record.king_wen)) issues.push(`duplicate king_wen: ${record.king_wen}`);
    if (byXiantian.has(xiantian)) issues.push(`duplicate xiantian: ${xiantian}`);
    byBinaryIndex.set(record.binary, xiantian);
    byKingWen.set(record.king_wen, xiantian);
    byXiantian.set(xiantian, xiantian);
    refs[xiantian] = buildRef(record, xiantian);
  }

  for (let i = 0; i < 64; i += 1) {
    if (!refs[i]) issues.push(`missing xiantian index: ${i}`);
  }

  const ordered = refs.filter(Boolean);
  const datasetSha256 = crypto.createHash('sha256')
    .update(ordered.map(ref => `${ref.binary}:${ref.kingWen}`).join('\n'))
    .digest('hex');

  const index = {
    refs,
    ordered,
    byBinary: new Map(ordered.map(ref => [ref.binary, ref])),
    byBinaryIndex,
    byKingWen,
    byXiantian,
    refByKingWen: new Map(ordered.map(ref => [ref.kingWen, ref])),
    refByXiantian: new Map(ordered.map(ref => [ref.xiantian, ref])),
    datasetSha256,
    issues,
    size: ordered.length,
  };
  return index;
}

export function resolveRef(index, input) {
  if (input === null || input === undefined) fail(INVALID);

  if (typeof input === 'string') {
    if (!BINARY_PATTERN.test(input)) fail(INVALID);
    const ref = index.byBinary.get(input);
    if (!ref) fail(DATA_MISSING);
    return ref;
  }

  if (typeof input === 'number') {
    assertInteger(input, 1, 64);
    const ref = index.refByKingWen.get(input);
    if (!ref) fail(DATA_MISSING);
    return ref;
  }

  if (typeof input === 'object' && !Array.isArray(input)) {
    const { kind, value } = input;
    if (kind === 'binary') {
      if (typeof value !== 'string' || !BINARY_PATTERN.test(value)) fail(INVALID);
      const ref = index.byBinary.get(value);
      if (!ref) fail(DATA_MISSING);
      return ref;
    }
    if (kind === 'king_wen') {
      assertInteger(value, 1, 64);
      const ref = index.refByKingWen.get(value);
      if (!ref) fail(DATA_MISSING);
      return ref;
    }
    if (kind === 'xiantian') {
      assertInteger(value, 0, 63);
      const ref = index.refByXiantian.get(value);
      if (!ref) fail(DATA_MISSING);
      return ref;
    }
    fail(INVALID);
  }

  fail(INVALID);
}

export function normalizeRef(index, input) {
  return resolveRef(index, input).binary;
}