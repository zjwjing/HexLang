import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { MemoryCache, RedisCache, createCache } from './cache.js';

describe('MemoryCache', () => {
  it('set/get roundtrip', async () => {
    const cache = new MemoryCache({ ttl: 1000 });
    await cache.set('a', { hello: 'world' });
    assert.deepEqual(await cache.get('a'), { hello: 'world' });
  });

  it('returns null on miss', async () => {
    const cache = new MemoryCache();
    assert.equal(await cache.get('missing'), null);
  });

  it('expires entries after TTL', async () => {
    const cache = new MemoryCache({ ttl: 10 });
    await cache.set('a', 1);
    assert.equal(await cache.get('a'), 1);
    await new Promise(r => setTimeout(r, 30));
    assert.equal(await cache.get('a'), null);
  });

  it('evicts least-recently-used when over maxSize', async () => {
    const cache = new MemoryCache({ maxSize: 2, ttl: 1000 });
    await cache.set('a', 1);
    await cache.set('b', 2);
    await cache.get('a'); // a 变热
    await cache.set('c', 3); // 淘汰 b
    assert.equal(await cache.get('a'), 1);
    assert.equal(await cache.get('b'), null);
    assert.equal(await cache.get('c'), 3);
  });

  it('delete removes entry', async () => {
    const cache = new MemoryCache();
    await cache.set('a', 1);
    await cache.delete('a');
    assert.equal(await cache.get('a'), null);
  });

  it('tracks hit/miss/set stats', async () => {
    const cache = new MemoryCache();
    await cache.set('a', 1);
    await cache.get('a');
    await cache.get('nope');
    assert.deepEqual(cache.stats, {
      backend: 'memory',
      size: 1,
      maxSize: 10000,
      hits: 1,
      misses: 1,
      sets: 1
    });
  });
});

function fakeRedisClient() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async set(k, v, { EX }) { store.set(k, v); if (EX) setTimeout(() => store.delete(k), EX * 1000).unref(); return 'OK'; },
    async del(k) { return store.delete(k) ? 1 : 0; },
    async flushDb() { store.clear(); return 'OK'; },
    async keys(match) {
      const prefix = match.replace(/\*/g, '');
      return [...store.keys()].filter(k => k.startsWith(prefix));
    }
  };
}

describe('RedisCache', () => {
  it('set/get roundtrip with JSON serialization', async () => {
    const client = fakeRedisClient();
    const cache = new RedisCache({ client, keyPrefix: 'test:' });
    await cache.set('key', { a: [1, 2, 3] });
    assert.equal(client.store.get('test:key'), '{"a":[1,2,3]}');
    assert.deepEqual(await cache.get('key'), { a: [1, 2, 3] });
  });

  it('returns null on miss', async () => {
    const cache = new RedisCache({ client: fakeRedisClient() });
    assert.equal(await cache.get('missing'), null);
  });

  it('tolerates client errors (read returns null, errors counted)', async () => {
    const client = {
      async get() { throw new Error('connection lost'); },
      async set() { throw new Error('connection lost'); }
    };
    const cache = new RedisCache({ client });
    assert.equal(await cache.get('x'), null);
    await cache.set('x', 1);
    assert.ok(cache.stats.errors >= 2);
  });

  it('delete and clear work', async () => {
    const client = fakeRedisClient();
    const cache = new RedisCache({ client });
    await cache.set('a', 1);
    await cache.set('b', 2);
    assert.equal(await cache.delete('a'), true);
    assert.equal(await cache.get('a'), null);
    await cache.clear();
    assert.equal(await cache.get('b'), null);
  });

  it('keys enumerates logical keys (backend prefix stripped)', async () => {
    const client = fakeRedisClient();
    const cache = new RedisCache({ client, keyPrefix: 'hex64:' });
    await cache.set('a', 1);
    await cache.set('b', 2);
    const keys = await cache.keys();
    assert.deepEqual(keys.sort(), ['a', 'b']);
  });

  it('keys tolerates missing client methods (returns [])', async () => {
    const cache = new RedisCache({ client: {} });
    assert.deepEqual(await cache.keys(), []);
    assert.ok(cache.stats.errors >= 1);
  });
});

describe('createCache', () => {
  it('returns MemoryCache when no Redis URL configured', async () => {
    const cache = await createCache({ redisUrl: null });
    assert.ok(cache instanceof MemoryCache);
    assert.equal(cache.backend, 'memory');
  });

  it('returns RedisCache when a client is injected', async () => {
    const cache = await createCache({ client: fakeRedisClient() });
    assert.ok(cache instanceof RedisCache);
    assert.equal(cache.backend, 'redis');
  });

  it('falls back to MemoryCache when Redis connection fails', async () => {
    const cache = await createCache({ redisUrl: 'redis://127.0.0.1:1' });
    assert.ok(cache instanceof MemoryCache);
  });

  it('disconnects a failed Redis client so the process can exit', () => {
    const fakeRedis = `
      export function createClient() {
        const timer = setInterval(() => {}, 1000);
        return {
          async connect() { throw new Error('offline'); },
          async disconnect() {
            clearInterval(timer);
            console.log('redis-disconnected');
          }
        };
      }
    `;
    const loader = `
      const source = ${JSON.stringify(fakeRedis)};
      export async function resolve(specifier, context, nextResolve) {
        if (specifier === 'redis') return { url: 'hexlang-test:redis', shortCircuit: true };
        return nextResolve(specifier, context);
      }
      export async function load(url, context, nextLoad) {
        if (url === 'hexlang-test:redis') return { format: 'module', source, shortCircuit: true };
        return nextLoad(url, context);
      }
    `;
    const result = spawnSync(process.execPath, [
      '--experimental-loader', `data:text/javascript,${encodeURIComponent(loader)}`,
      '--input-type=module', '-e',
      "const { createCache } = await import(process.argv[1]); const cache = await createCache({ redisUrl: 'redis://offline' }); console.log(cache.backend);",
      new URL('./cache.js', import.meta.url).href,
    ], { encoding: 'utf8', timeout: 5000 });

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^memory$/m);
    assert.match(result.stdout, /redis-disconnected/);
  });
});
