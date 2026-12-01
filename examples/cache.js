/**
 * Hex64 API 缓存层
 *
 * 提供两种后端：
 *   - RedisCache   ：基于官方 redis v5 客户端（环境变量 REDIS_URL 启用）
 *   - MemoryCache  ：进程内 LRU + TTL 缓存，始终可用，作为降级方案
 *
 * 通过 createCache() 自动选择：REDIS_URL 可连接 → Redis，否则 → 内存缓存。
 */

const DEFAULT_TTL = 60_000; // 1 分钟

/**
 * 内存缓存（LRU + TTL）
 */
export class MemoryCache {
  constructor({ maxSize = 10_000, ttl = DEFAULT_TTL } = {}) {
    this.maxSize = maxSize;
    this.defaultTtl = ttl;
    this.map = new Map();
    this._hits = 0;
    this._misses = 0;
    this._sets = 0;
  }

  get backend() {
    return 'memory';
  }

  get size() {
    return this.map.size;
  }

  get stats() {
    return {
      backend: this.backend,
      size: this.map.size,
      maxSize: this.maxSize,
      hits: this._hits,
      misses: this._misses,
      sets: this._sets
    };
  }

  async get(key) {
    const entry = this.map.get(key);
    if (entry === undefined) {
      this._misses++;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      this._misses++;
      return null;
    }
    // LRU touch：删除后重新插入到末尾
    this.map.delete(key);
    this.map.set(key, entry);
    this._hits++;
    return entry.value;
  }

  async set(key, value, ttl = this.defaultTtl) {
    if (this.maxSize <= 0) return;
    if (this.map.has(key)) this.map.delete(key);
    // 超出容量时淘汰最久未使用项
    while (this.map.size >= this.maxSize) {
      this.map.delete(this.map.keys().next().value);
    }
    this.map.set(key, { value, expiresAt: Date.now() + ttl });
    this._sets++;
  }

  async delete(key) {
    return this.map.delete(key);
  }

  async keys() {
    return [...this.map.keys()];
  }

  async clear() {
    this.map.clear();
  }
}

/**
 * Redis 缓存（官方 redis v5 客户端）
 *
 * 所有读写均被 try/catch 包裹：Redis 故障时读返回 null（穿透到源），
 * 写静默丢弃，保证缓存故障不影响服务可用性。
 */
export class RedisCache {
  constructor({ client, keyPrefix = 'hex64:', defaultTtl = DEFAULT_TTL } = {}) {
    this.client = client;
    this.keyPrefix = keyPrefix;
    this.defaultTtl = defaultTtl;
    this._hits = 0;
    this._misses = 0;
    this._sets = 0;
    this._errors = 0;
  }

  get backend() {
    return 'redis';
  }

  get stats() {
    return {
      backend: this.backend,
      hits: this._hits,
      misses: this._misses,
      sets: this._sets,
      errors: this._errors
    };
  }

  async get(key) {
    try {
      const raw = await this.client.get(this.keyPrefix + key);
      if (raw === null) {
        this._misses++;
        return null;
      }
      this._hits++;
      return JSON.parse(raw);
    } catch (err) {
      this._errors++;
      return null;
    }
  }

  async set(key, value, ttl = this.defaultTtl) {
    try {
      const seconds = Math.max(1, Math.ceil(ttl / 1000));
      await this.client.set(this.keyPrefix + key, JSON.stringify(value), { EX: seconds });
      this._sets++;
    } catch (err) {
      this._errors++;
    }
  }

  async delete(key) {
    try {
      await this.client.del(this.keyPrefix + key);
      return true;
    } catch (err) {
      this._errors++;
      return false;
    }
  }

  async keys() {
    const keys = [];
    try {
      if (typeof this.client.scanIterator === 'function') {
        for await (const k of this.client.scanIterator({ MATCH: this.keyPrefix + '*', COUNT: 200 })) {
          keys.push(k);
        }
      } else {
        keys.push(...(await this.client.keys(this.keyPrefix + '*')));
      }
    } catch (err) {
      this._errors++;
    }
    // 与 get/set/delete 一致，返回去掉后端前缀的逻辑键
    return keys.map(k => k.startsWith(this.keyPrefix) ? k.slice(this.keyPrefix.length) : k);
  }

  async clear() {
    try {
      await this.client.flushDb();
    } catch (err) {
      this._errors++;
    }
  }
}

function envTtlMs() {
  const secs = parseInt(process.env.CACHE_TTL || '60', 10);
  return (Number.isFinite(secs) && secs > 0 ? secs : 60) * 1000;
}

/**
 * 创建缓存实例
 *
 * 选项：
 *   redisUrl  - Redis 连接串（默认取 REDIS_URL 环境变量；不设则用内存缓存）
 *   ttl       - 默认过期时间（毫秒，默认取 CACHE_TTL 秒，缺省 60 秒）
 *   maxSize   - 内存缓存最大条目数
 *   client    - 注入已连接的 redis 客户端（测试用，跳过自动连接）
 *
 * @returns {Promise<MemoryCache|RedisCache>}
 */
export async function createCache(options = {}) {
  const redisUrl = options.redisUrl ?? (process.env.REDIS_URL || null);
  const ttl = options.ttl ?? envTtlMs();

  if (redisUrl && !options.client) {
    let client;
    try {
      const { createClient } = await import('redis');
      client = createClient({
        url: redisUrl,
        socket: { connectTimeout: 2000, reconnectStrategy: false }
      });
      await client.connect();
      if (process.env.NODE_ENV !== 'test') {
        console.log(`[cache] Redis 已连接: ${redisUrl}`);
      }
      return new RedisCache({ client, defaultTtl: ttl });
    } catch (err) {
      if (client) await client.disconnect().catch(() => undefined);
      if (process.env.NODE_ENV !== 'test') {
        console.warn(`[cache] Redis 连接失败，降级为内存缓存: ${err.message}`);
      }
    }
  }

  if (options.client) {
    return new RedisCache({ client: options.client, defaultTtl: ttl });
  }

  return new MemoryCache({ maxSize: options.maxSize, ttl });
}
