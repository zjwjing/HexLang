import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './api-server.js';

describe('Hex64 API Server', () => {
  let server;
  let baseUrl;

  before(async () => {
    server = await startServer(0);
    const addr = server.address();
    baseUrl = `http://localhost:${addr.port}`;
  });

  after(() => {
    server.close();
  });

  describe('GET /health', () => {
    it('returns health status', async () => {
      const res = await fetch(`${baseUrl}/health`);
      const data = await res.json();
      assert.equal(data.status, 'ok');
      assert.equal(data.hexagrams, 64);
    });
  });

  describe('POST /api/hex64/encode', () => {
    it('encodes input successfully', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/encode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: 'hello' })
      });
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.input, 'hello');
      assert.ok(data.hexagram);
      assert.ok(data.hexagram.name);
      assert.ok(data.hexagram.binary);
    });

    it('returns error for empty input', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/encode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: '' })
      });
      const data = await res.json();
      assert.equal(data.success, false);
    });
  });

  describe('POST /api/hex64/operate', () => {
    it('performs cuo operation', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/operate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'cuo', input: 'hello' })
      });
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.operation, 'cuo');
      assert.ok(data.result.binary);
    });

    it('performs hu operation', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/operate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'hu', input: 'hello' })
      });
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.operation, 'hu');
    });

    it('returns error for invalid op', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/operate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'invalid', input: 'hello' })
      });
      const data = await res.json();
      assert.equal(data.success, false);
    });
  });

  describe('POST /api/hex64/compile', () => {
    it('compiles to multiple languages', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/compile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: 'hello' })
      });
      const data = await res.json();
      assert.equal(data.success, true);
      assert.ok(data.compiled.js);
      assert.ok(data.compiled.py);
      assert.ok(data.compiled.rs);
      assert.ok(data.compiled.go);
    });
  });

  describe('GET /api/hex64/hexagrams', () => {
    it('returns all 64 hexagrams', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/hexagrams`);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.count, 64);
      assert.equal(data.hexagrams.length, 64);
    });
  });

  describe('GET /api/hex64/hexagram/:index', () => {
    it('returns hexagram by index', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/hexagram/0`);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.hexagram.index, 0);
      assert.equal(data.hexagram.bin, '000000');
    });

    it('returns error for invalid index', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/hexagram/100`);
      const data = await res.json();
      assert.equal(data.success, false);
    });
  });

  describe('POST /api/hex64/batch', () => {
    it('batch encodes multiple inputs', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inputs: ['hello', 'world', 'test'] })
      });
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.count, 3);
      assert.equal(data.results.length, 3);
    });
  });

  describe('缓存', () => {
    it('重复 POST 命中缓存 (X-Cache: HIT)', async () => {
      const input = `cached_${Date.now()}`;
      const req = () => fetch(`${baseUrl}/api/hex64/encode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input })
      });
      const r1 = await req();
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get('x-cache'), 'MISS');
      assert.equal(r1.headers.get('x-cache-backend'), 'memory');

      const r2 = await req();
      assert.equal(r2.status, 200);
      assert.equal(r2.headers.get('x-cache'), 'HIT');
    });

    it('重复 GET hexagram 命中缓存', async () => {
      const r1 = await fetch(`${baseUrl}/api/hex64/hexagram/5`);
      assert.equal(r1.headers.get('x-cache'), 'MISS');
      const r2 = await fetch(`${baseUrl}/api/hex64/hexagram/5`);
      assert.equal(r2.headers.get('x-cache'), 'HIT');
    });

    it('错误响应不缓存', async () => {
      const r1 = await fetch(`${baseUrl}/api/hex64/hexagram/99`);
      assert.equal(r1.status, 400);
      assert.equal(r1.headers.get('x-cache'), null);
    });
  });

  describe('语义缓存 API', () => {
    const unique = `semantic_${Date.now()}`;

    it('POST /api/semantic/lookup 未命中返回 hit:false + fingerprint', async () => {
      const res = await fetch(`${baseUrl}/api/semantic/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: unique })
      });
      const data = await res.json();
      assert.equal(res.status, 200);
      assert.equal(data.success, true);
      assert.equal(data.hit, false);
      assert.ok(data.fingerprint);
      assert.ok(data.hexCode.bin);
    });

    it('GET /api/semantic/lookup?input= 支持查询参数', async () => {
      const res = await fetch(`${baseUrl}/api/semantic/lookup?input=${encodeURIComponent(unique)}`);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.hit, false);
    });

    it('store 后 lookup 命中 (HIT)', async () => {
      const interp = '缓存解释: 内存泄漏，建议资源回收';
      const store = await fetch(`${baseUrl}/api/semantic/store`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: unique, interpretation: interp })
      });
      const storeData = await store.json();
      assert.equal(storeData.success, true);
      assert.equal(storeData.stored, true);

      const lookup = await fetch(`${baseUrl}/api/semantic/lookup?input=${encodeURIComponent(unique)}`);
      const data = await lookup.json();
      assert.equal(data.hit, true);
      assert.equal(data.interpretation, interp);
      assert.equal(lookup.headers.get('x-cache'), 'HIT');
    });

    it('按 fingerprint 直接 store', async () => {
      const lookup = await fetch(`${baseUrl}/api/semantic/lookup?input=${encodeURIComponent(unique)}`);
      const { fingerprint } = await lookup.json();
      const res = await fetch(`${baseUrl}/api/semantic/store`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint, interpretation: '直接按指纹写入' })
      });
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.fingerprint, fingerprint);
    });

    it('GET /api/semantic/entries 返回已存条目', async () => {
      const res = await fetch(`${baseUrl}/api/semantic/entries`);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.ok(data.count >= 1);
      assert.ok(data.entries.some(e => e.fingerprint.includes('|') && e.interpretation));
      assert.ok(data.stats);
    });

    it('GET /api/semantic/stats 返回统计', async () => {
      const res = await fetch(`${baseUrl}/api/semantic/stats`);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.ok(data.lookups >= 1);
      assert.ok(data.hits >= 1);
      assert.ok(data.backend);
    });

    it('DELETE /api/semantic/entries/:fingerprint 删除条目', async () => {
      const lookup = await fetch(`${baseUrl}/api/semantic/lookup?input=${encodeURIComponent(unique)}`);
      const { fingerprint } = await lookup.json();
      const del = await fetch(`${baseUrl}/api/semantic/entries/${encodeURIComponent(fingerprint)}`, {
        method: 'DELETE'
      });
      const delData = await del.json();
      assert.equal(delData.success, true);
      assert.equal(delData.deleted, true);

      const after = await fetch(`${baseUrl}/api/semantic/lookup?input=${encodeURIComponent(unique)}`);
      const afterData = await after.json();
      assert.equal(afterData.hit, false);
    });

    it('store 缺 interpretation 返回 400', async () => {
      const res = await fetch(`${baseUrl}/api/semantic/store`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: unique })
      });
      const data = await res.json();
      assert.equal(res.status, 400);
      assert.equal(data.success, false);
    });

    it('store 缺 input 和 fingerprint 返回 400', async () => {
      const res = await fetch(`${baseUrl}/api/semantic/store`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interpretation: 'x' })
      });
      const data = await res.json();
      assert.equal(res.status, 400);
      assert.equal(data.success, false);
    });

    it('DELETE 不存在的条目返回 404', async () => {
      const res = await fetch(`${baseUrl}/api/semantic/entries/${encodeURIComponent('999999|1,2,3,4,5,6')}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      assert.equal(res.status, 404);
      assert.equal(data.success, false);
    });
  });
});
