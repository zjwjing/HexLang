/**
 * 算子注册表：白名单 + 元数据 + 别名归一 + 置换表缓存
 *
 * 置换表在构造期预生成（简单算子 Int8Array(64)，change 按位掩码 Map），
 * 注册新算子后 tableVersion 递增并重建，旧表不可达。
 */
import { fail } from './errors.js';
import { isBinary, maskToPositions, operatorFunctions } from './operators.js';

const PREDICTIVE_NAMES = new Set([
  'predict', 'prediction', 'fortune', 'divination', 'random', 'bushi',
  'suangua', 'zhanshi', 'yuce', 'jixiong',
]);

function publicSpec(spec) {
  return Object.freeze({
    name: spec.name,
    aliases: Object.freeze([...spec.aliases]),
    arity: spec.arity,
    isInvolution: spec.isInvolution,
    requiresPositions: spec.requiresPositions,
    domain: 'hex64',
    codomain: 'hex64',
  });
}

export class OperatorRegistry {
  constructor(core, index) {
    this.core = core;
    this.index = index;
    this.tableVersion = 1;
    this.specs = new Map();
    this.aliasMap = new Map();
    const functions = operatorFunctions(core);

    this.addSpec({ name: 'identity', aliases: ['id'], arity: 1, isInvolution: true, requiresPositions: false, apply: functions.identity });
    this.addSpec({ name: 'invert', aliases: ['cuo'], arity: 1, isInvolution: true, requiresPositions: false, apply: functions.invert });
    this.addSpec({ name: 'reverse', aliases: ['zong'], arity: 1, isInvolution: true, requiresPositions: false, apply: functions.reverse });
    this.addSpec({ name: 'mutual', aliases: ['hu'], arity: 1, isInvolution: false, requiresPositions: false, apply: functions.mutual });
    this.addSpec({ name: 'exchange', aliases: ['jiao'], arity: 1, isInvolution: true, requiresPositions: false, apply: functions.exchange });
    this.addSpec({ name: 'change', aliases: ['bian'], arity: 2, isInvolution: true, requiresPositions: true, apply: functions.change });

    this.rebuildTables();
  }

  addSpec(spec) {
    if (!spec || typeof spec.name !== 'string' || !spec.name) fail('INVALID_OPERATOR');
    if (typeof spec.apply !== 'function') fail('INVALID_OPERATOR');
    if (this.specs.has(spec.name) || this.aliasMap.has(spec.name)) fail('INVALID_OPERATOR');
    const aliases = Array.isArray(spec.aliases) ? [...spec.aliases] : [];
    for (const alias of aliases) {
      if (this.specs.has(alias) || this.aliasMap.has(alias)) fail('INVALID_OPERATOR');
    }
    const normalized = {
      name: spec.name,
      aliases,
      arity: spec.arity === 2 ? 2 : 1,
      isInvolution: spec.isInvolution === true,
      requiresPositions: spec.requiresPositions === true,
      apply: spec.apply,
    };
    this.specs.set(normalized.name, normalized);
    for (const alias of aliases) this.aliasMap.set(alias, normalized.name);
    return normalized;
  }

  register(spec) {
    const added = this.addSpec(spec);
    const sample = added.requiresPositions ? added.apply('111111', [1]) : added.apply('111111');
    if (!isBinary(sample)) {
      this.specs.delete(added.name);
      for (const alias of added.aliases) this.aliasMap.delete(alias);
      fail('INVALID_OPERATOR');
    }
    this.tableVersion += 1;
    this.rebuildTables();
    return publicSpec(added);
  }

  normalize(name) {
    if (typeof name !== 'string') fail('UNKNOWN_OPERATOR');
    const trimmed = name.trim();
    if (!trimmed) fail('UNKNOWN_OPERATOR');
    if (PREDICTIVE_NAMES.has(trimmed.toLowerCase())) fail('PREDICTIVE_OPERATOR_REJECTED');
    if (this.specs.has(trimmed)) return trimmed;
    const canonical = this.aliasMap.get(trimmed);
    if (canonical) return canonical;
    fail('UNKNOWN_OPERATOR');
  }

  resolve(name) {
    return this.specs.get(this.normalize(name));
  }

  describe(name) {
    if (typeof name !== 'string') return null;
    const trimmed = name.trim();
    const canonical = this.specs.has(trimmed) ? trimmed : this.aliasMap.get(trimmed);
    const spec = canonical ? this.specs.get(canonical) : undefined;
    return spec ? publicSpec(spec) : null;
  }

  names() {
    return [...this.specs.keys()];
  }

  catalog() {
    return Object.freeze([...this.specs.values()].map(publicSpec));
  }

  rebuildTables() {
    const simple = new Map();
    const change = new Map();
    for (const spec of this.specs.values()) {
      if (spec.requiresPositions) {
        for (let mask = 0; mask < 64; mask += 1) {
          const positions = maskToPositions(mask);
          const table = new Int8Array(64).fill(-1);
          if (positions.length) {
            for (const ref of this.index.ordered) {
              const output = spec.apply(ref.binary, positions);
              const result = this.index.byBinary.get(output);
              table[ref.xiantian] = result ? result.xiantian : -1;
            }
          }
          change.set(mask, table);
        }
      } else {
        const table = new Int8Array(64).fill(-1);
        for (const ref of this.index.ordered) {
          const output = spec.apply(ref.binary);
          const result = this.index.byBinary.get(output);
          table[ref.xiantian] = result ? result.xiantian : -1;
        }
        simple.set(spec.name, table);
      }
    }
    this.tables = Object.freeze({ simple, change });
  }
}