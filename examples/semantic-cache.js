/**
 * Hex64 语义缓存层
 *
 * 将 Hex64 确定性编码与 LLM 语义解释结合：同一语义指纹（卦序二进制 + 爻权重）
 * 共享同一份解释，命中时无需重复调用 LLM，未命中时可回填 store。
 *
 * 语义指纹格式：`${bin}|${yaoWeights.join(',')}`（与 data/semantic_cache.json 一致），
 * 由 tranceive 结果计算。存储后端复用 examples/cache.js（Redis → 内存降级）。
 *
 * 用法：
 *   import { createCache } from './cache.js';
 *   import { SemanticCache } from './semantic-cache.js';
 *
 *   const cache = await createCache();
 *   const semantic = new SemanticCache({ cache });
 *
 *   const { hit, interpretation, fingerprint } = await semantic.lookup('hello');
 *   if (!hit) await semantic.store(fingerprint, 'LLM 生成的解释');
 */

import { Hex64Engine } from '../src/core.js';

/**
 * 计算语义指纹：`${bin}|${yaoWeights.join(',')}`
 * @param {object} hexCode - tranceive 返回的 hexCode 对象
 * @returns {string}
 */
export function semanticFingerprint(hexCode) {
  const weights = hexCode.yaoWeights || hexCode.yao_weights || [];
  return `${hexCode.bin}|${weights.join(',')}`;
}

/**
 * 由输入文本计算语义指纹及转码元信息
 * @param {string} input
 * @param {Hex64Engine} [engine]
 */
export function fingerprintForInput(input, engine = null) {
  const eng = engine ?? new Hex64Engine();
  const result = eng.tranceive(input);
  const hex = result.hexCode;
  return {
    input,
    fingerprint: semanticFingerprint(hex),
    hexCode: {
      index: hex.index,
      bin: hex.bin,
      name: hex.name,
      pinyin: hex.pinyin,
      english: hex.en,
      category: hex.category,
      tags: hex.tags,
      weight: hex.weight,
      yaoWeights: hex.yaoWeights
    },
    featureVec: result.featureVec
  };
}

/**
 * 语义缓存
 *
 * 基于通用缓存实例，以语义指纹为键存储解释。缓存键前缀 `semantic:`，
 * Redis 后端会自动再叠加 RedisCache 的 keyPrefix（hex64:）。
 */
export class SemanticCache {
  constructor({ cache, prefix = 'semantic:' } = {}) {
    if (!cache) {
      throw new Error('SemanticCache 需要注入 cache 实例（createCache() 返回值）');
    }
    this.cache = cache;
    this.prefix = prefix;
    this._lookups = 0;
    this._hits = 0;
    this._misses = 0;
    this._stores = 0;
    this._deletes = 0;
  }

  get backend() {
    return this.cache.backend;
  }

  get stats() {
    return {
      backend: this.backend,
      lookups: this._lookups,
      hits: this._hits,
      misses: this._misses,
      stores: this._stores,
      deletes: this._deletes,
      hitRate: this._lookups ? Number((this._hits / this._lookups).toFixed(4)) : 0
    };
  }

  _key(fingerprint) {
    return this.prefix + fingerprint;
  }

  /**
   * 按输入文本查询语义缓存
   * @param {string} input
   * @param {Hex64Engine} [engine]
   * @returns {Promise<object>} { hit, fingerprint, hexCode, featureVec, interpretation }
   */
  async lookup(input, engine) {
    this._lookups++;
    const meta = fingerprintForInput(input, engine);
    const entry = await this.cache.get(this._key(meta.fingerprint));
    if (entry !== null) {
      this._hits++;
      return { ...meta, hit: true, interpretation: entry };
    }
    this._misses++;
    return { ...meta, hit: false, interpretation: null };
  }

  /**
   * 按指纹直接查询（不转码）
   */
  async lookupFingerprint(fingerprint) {
    this._lookups++;
    const entry = await this.cache.get(this._key(fingerprint));
    if (entry !== null) {
      this._hits++;
      return { fingerprint, hit: true, interpretation: entry };
    }
    this._misses++;
    return { fingerprint, hit: false, interpretation: null };
  }

  /**
   * 存储解释到指定指纹
   * @param {string} fingerprint
   * @param {*} interpretation
   * @param {{ ttl?: number }} [options]
   */
  async store(fingerprint, interpretation, { ttl } = {}) {
    if (!fingerprint || typeof fingerprint !== 'string') {
      throw new Error('fingerprint 必须是非空字符串');
    }
    if (interpretation === undefined || interpretation === null) {
      throw new Error('interpretation 不能为空');
    }
    this._stores++;
    await this.cache.set(this._key(fingerprint), interpretation, ttl);
    return { fingerprint, stored: true };
  }

  /**
   * 由输入文本转码后存储解释
   */
  async storeByInput(input, interpretation, { engine, ttl } = {}) {
    const meta = fingerprintForInput(input, engine);
    await this.store(meta.fingerprint, interpretation, { ttl });
    return { ...meta, interpretation };
  }

  /**
   * 枚举全部语义缓存条目
   * @returns {Promise<Array<{ fingerprint: string, interpretation: * }>>}
   */
  async entries() {
    const keys = await this.cache.keys();
    const out = [];
    for (const key of keys) {
      if (!key.startsWith(this.prefix)) continue;
      const fingerprint = key.slice(this.prefix.length);
      const value = await this.cache.get(key);
      if (value !== null) out.push({ fingerprint, interpretation: value });
    }
    return out;
  }

  /**
   * 删除指定指纹条目
   * @returns {Promise<boolean>}
   */
  async delete(fingerprint) {
    this._deletes++;
    return this.cache.delete(this._key(fingerprint));
  }

  /**
   * 清空语义缓存
   */
  async clear() {
    const keys = await this.cache.keys();
    let removed = 0;
    for (const key of keys) {
      if (key.startsWith(this.prefix)) {
        if (await this.cache.delete(key)) removed++;
      }
    }
    this._deletes += removed;
    return removed;
  }
}

export default SemanticCache;
