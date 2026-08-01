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
});
