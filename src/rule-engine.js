/**
 * Hex64 Rule Engine — 规则引擎核心
 *
 * 规则确定性编码：每条规则按「签名」（name|conditions&..|action）哈希到 0-63，
 * 得到唯一卦象，用于规则溯源与可视化（算法与 core.js 的 djb2 hash % 64 一致）。
 *
 * 浏览器兼容：仅依赖 database.js / compiler.js，无 Node 内置模块，
 * 可同时被 Node 测试与 rule-studio.html 直接 import。
 *
 * 条件格式：`<metric> <op> <value>[%|s|ms]`，如 `cpu_usage > 80%`、`error_rate <= 0.1%`。
 * 测试输入格式：`<metric>=<value>[%|s|ms]` 空格分隔，如 `cpu_usage=92 mem_usage=80`。
 */

import { HEXAGRAMS } from './database.js';
import { compileHex } from './compiler.js';

// djb2（与 core.js 完全一致）
function _hash(input) {
  if (typeof input !== 'string') input = String(input);
  let h = 5381;
  for (let i = 0; i < input.length; i++) h = (h << 5) + h + input.charCodeAt(i);
  return h >>> 0;
}

function _lookup(signature) {
  const h = _hash(signature);
  const idx = h % 64;
  const entry = HEXAGRAMS[idx] || {};
  return {
    index: idx,
    hash: h,
    bin: entry.bin ?? '000000',
    name: entry.name ?? '未知',
    pinyin: entry.pinyin ?? '',
    en: entry.en ?? 'Unknown',
    english: entry.en ?? '',
    category: entry.category ?? '',
    tags: entry.tags ?? [],
    weight: entry.weight ?? 0,
    yao_weights: entry.yao_weights ?? [0, 0, 0, 0, 0, 0]
  };
}

const CONDITION_RE = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)(%|s|ms)?$/;
const INPUT_RE = /([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?)(%|s|ms)?/g;

/**
 * 规则签名（确定性字符串）
 * @param {{ name: string, conditions: string[], action: string }} rule
 */
export function ruleSignature(rule) {
  const conds = Array.isArray(rule.conditions) ? rule.conditions.join('&') : String(rule.conditions ?? '');
  return `${rule.name}|${conds}|${rule.action}`;
}

/**
 * 规则 → 确定性卦象编码
 * @param {{ name: string, conditions: string[], action: string }} rule
 */
export function encodeRule(rule) {
  const sig = ruleSignature(rule);
  const hex = _lookup(sig);
  return {
    signature: sig,
    index: hex.index,
    hash: hex.hash,
    bin: hex.bin,
    name: hex.name,
    pinyin: hex.pinyin,
    english: hex.en,
    category: hex.category,
    tags: hex.tags,
    weight: hex.weight,
    yaoWeights: hex.yao_weights
  };
}

/**
 * 解析条件字符串
 * @param {string} cond - 如 `cpu_usage > 80%`
 * @returns {{ metric: string, op: string, threshold: number, unit: string } | null}
 */
export function parseCondition(cond) {
  if (typeof cond !== 'string') return null;
  const m = cond.trim().match(CONDITION_RE);
  if (!m) return null;
  return { metric: m[1], op: m[2], threshold: Number(m[3]), unit: m[4] || '' };
}

/**
 * 单条条件求值
 * @param {string|object} cond
 * @param {Record<string, number>} values - 测试指标值 { metric: number }
 */
export function evaluateCondition(cond, values) {
  const parsed = typeof cond === 'object' && cond !== null && cond.metric ? cond : parseCondition(cond);
  if (!parsed) return false;
  const actual = values ? values[parsed.metric] : undefined;
  if (typeof actual !== 'number') return false;
  const t = parsed.threshold;
  switch (parsed.op) {
    case '>': return actual > t;
    case '<': return actual < t;
    case '>=': return actual >= t;
    case '<=': return actual <= t;
    case '==': return actual === t;
    case '!=': return actual !== t;
    default: return false;
  }
}

/**
 * 单条规则求值（条件之间为 AND）
 */
export function evaluateRule(rule, values) {
  const results = (rule.conditions || []).map(c => ({ condition: c, passed: evaluateCondition(c, values) }));
  return {
    rule,
    matched: results.length > 0 && results.every(r => r.passed),
    passed: results.filter(r => r.passed).length,
    total: results.length,
    results
  };
}

/**
 * 对全部规则求值并附确定性卦象
 * @returns {Array<{ rule, matched, passed, total, results, hexagram }>}
 */
export function matchRules(rules, values) {
  return rules.map(rule => ({ ...evaluateRule(rule, values), hexagram: encodeRule(rule) }));
}

/**
 * 规则 → 多语言代码（基于规则卦象的标签映射）
 */
export function compileRule(rule) {
  const encoded = encodeRule(rule);
  const hex = { name: encoded.name, tags: encoded.tags, bin: encoded.bin };
  return { encoded, compiled: compileHex(hex) };
}

/**
 * 解析测试输入文本
 * @param {string} text - 如 `cpu_usage=92% mem_usage=80 error_rate=0.5`
 * @returns {Record<string, number>}
 */
export function parseTestInput(text) {
  const values = {};
  if (typeof text !== 'string') return values;
  let m;
  INPUT_RE.lastIndex = 0;
  while ((m = INPUT_RE.exec(text)) !== null) {
    values[m[1]] = Number(m[2]);
  }
  return values;
}

/**
 * 归一化规则列表（补齐 id/priority 默认值）
 */
export function normalizeRules(config) {
  const rules = (config.rules || []).map((r, i) => ({
    id: r.id || `R${String(i + 1).padStart(3, '0')}`,
    name: r.name || `规则 ${i + 1}`,
    conditions: Array.isArray(r.conditions) ? r.conditions : [],
    action: r.action || '',
    priority: r.priority || 'medium'
  }));
  return { ...config, rules };
}

/**
 * 生成 rule_config.json 结构
 */
export function buildRuleConfig(rules, meta = {}) {
  return {
    description: meta.description || 'Hex64 规则引擎配置',
    version: meta.version || '1.0.0',
    note: meta.note || '每条规则自动生成确定性卦象编码，用于规则溯源和可视化',
    rules
  };
}

export default {
  ruleSignature,
  encodeRule,
  parseCondition,
  evaluateCondition,
  evaluateRule,
  matchRules,
  compileRule,
  parseTestInput,
  normalizeRules,
  buildRuleConfig
};
