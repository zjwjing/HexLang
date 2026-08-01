import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryCache, RedisCache } from './cache.js';
import {
  SemanticCache,
  semanticFingerprint,
  fingerprintForInput
} from './semantic-cache.js';

describe('semanticFingerprint', () => {
  it('与 data/semantic_cache.json 键格式一致 (bin|yaoWeights)', () => {
    const fp = semanticFingerprint({ bin: '010001', yaoWeights: [0.2, 0.4, 0.1, 0.1, 0.2, 0.3] });
    assert.equal(fp, '010001|0.2,0.4,0.1,0.1,0.2,0.3');
  });

  it('兼容 yao_weights 字段名', () => {
    const fp = semanticFingerprint({ bin: '111111', yao_weights: [1, 1, 1, 1, 1, 1] });
    assert.equal(fp, '111111|1,1,1,1,1,1');
  });

  it('缺少权重时降级为空数组', () => {
    const fp = semanticFingerprint({ bin: '000000' });
    assert.equal(fp, '000000|');
  });
});

describe('fingerprintForInput', () => {
  it('由输入文本计算指纹与转码元信息', () => {
    const meta = fingerprintForInput('hello');
    assert.equal(typeof meta.fingerprint, 'string');
    assert.ok(meta.fingerprint.startsWith('011001'));
    assert.equal(meta.input, 'hello');
    assert.ok(meta.hexCode.name);
    assert.ok(Array.isArray(meta.featureVec));
    assert.equal(meta.featureVec.length, 6);
  });

  it('同一输入指纹稳定', () => {
    assert.equal(fingerprintForInput('disk io spike').fingerprint,
                 fingerprintForInput('disk io spike').fingerprint);
  });
});

describe('SemanticCache', () => {
  let cache;
  let semantic;

  beforeEach(() => {
    cache = new MemoryCache({ ttl: 60_000 });
    semantic = new SemanticCache({ cache });
  });

  it('未注入 cache 时抛出错误', () => {
    assert.throws(() => new SemanticCache({}), /cache 实例/);
  });

  it('lookup 未命中返回 hit:false', async () => {
    const result = await semantic.lookup('semantic_miss');
    assert.equal(result.hit, false);
    assert.equal(result.interpretation, null);
    assert.ok(result.fingerprint);
  });

  it('store 后 lookup 命中返回解释', async () => {
    const before = await semantic.lookup('alpha incident');
    await semantic.storeByInput('alpha incident', '内存泄漏，建议资源回收');
    const after = await semantic.lookup('alpha incident');
    assert.equal(after.hit, true);
    assert.equal(after.interpretation, '内存泄漏，建议资源回收');
    assert.equal(after.fingerprint, before.fingerprint);
  });

  it('语义指纹共享：编码到同一卦的输入命中同一解释', async () => {
    const fp = semanticFingerprint({ bin: '100110', yaoWeights: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5] });
    await semantic.store(fp, '订阅/监听/代理');
    const hit = await semantic.lookupFingerprint(fp);
    assert.equal(hit.hit, true);
    assert.equal(hit.interpretation, '订阅/监听/代理');
  });

  it('store 校验参数', async () => {
    await assert.rejects(semantic.store('', 'x'), /fingerprint/);
    await assert.rejects(semantic.store('010001|1,2,3,4,5,6', null), /interpretation/);
  });

  it('entries 枚举语义条目并忽略其他缓存键', async () => {
    await cache.set('encode|hello', { cached: true });
    await semantic.storeByInput('cpu overload', '触发告警');
    const entries = await semantic.entries();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].interpretation, '触发告警');
  });

  it('delete 移除条目', async () => {
    const fp = '000000|1,1,1,1,1,1';
    await semantic.store(fp, 'x');
    assert.equal((await semantic.delete(fp)), true);
    assert.equal((await semantic.lookupFingerprint(fp)).hit, false);
    assert.equal((await semantic.delete(fp)), false);
  });

  it('clear 仅清空语义键', async () => {
    await cache.set('encode|hello', { cached: true });
    await semantic.storeByInput('a', '解释');
    const removed = await semantic.clear();
    assert.equal(removed, 1);
    assert.equal((await semantic.entries()).length, 0);
    assert.ok((await cache.get('encode|hello')) !== null);
  });

  it('stats 统计命中率', async () => {
    await semantic.storeByInput('incident a', '解释A');
    await semantic.lookup('incident a');
    await semantic.lookup('incident b');
    const stats = semantic.stats;
    assert.equal(stats.lookups, 2);
    assert.equal(stats.hits, 1);
    assert.equal(stats.misses, 1);
    assert.equal(stats.stores, 1);
    assert.equal(stats.hitRate, 0.5);
  });

  it('Redis 后端下 lookup/entries 正常', async () => {
    const store = new Map();
    const client = {
      store,
      async get(k) { return store.has(k) ? store.get(k) : null; },
      async set(k, v, { EX }) { store.set(k, v); if (EX) setTimeout(() => store.delete(k), EX * 1000).unref(); return 'OK'; },
      async del(k) { return store.delete(k) ? 1 : 0; },
      async keys(match) {
        const prefix = match.replace(/\*/g, '');
        return [...store.keys()].filter(k => k.startsWith(prefix));
      }
    };
    const sem = new SemanticCache({ cache: new RedisCache({ client, keyPrefix: 'hex64:' }) });
    assert.equal(sem.backend, 'redis');
    await sem.storeByInput('redis path', '解释');
    const hit = await sem.lookup('redis path');
    assert.equal(hit.hit, true);
    assert.equal(hit.interpretation, '解释');
    const entries = await sem.entries();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].interpretation, '解释');
  });
});
