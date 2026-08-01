import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './api-server.js';

const ADMIN_KEY = 'secret-admin-key';
const KEYS = [
  { id: 'admin', key: ADMIN_KEY, name: 'Admin', permissions: ['read', 'write'] }
];

function postJSON(base, path, body, headers = {}) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
}

describe('Hex64 API 安全中间件', () => {
  describe('速率限制', () => {
    let server;
    let baseUrl;

    before(async () => {
      server = await startServer(0, { rateLimitMax: 3, rateLimitWindowMs: 60000, cacheEnabled: false });
      baseUrl = `http://localhost:${server.address().port}`;
    });

    after(() => server.close());

    it('允许窗口内请求并返回剩余额度', async () => {
      const res = await fetch(`${baseUrl}/health`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-ratelimit-limit'), '3');
      assert.ok(parseInt(res.headers.get('x-ratelimit-remaining')) >= 0);
    });

    it('超过上限返回 429', async () => {
      // 前两次已用掉（before 的 server 独立，这里再发 3 次到上限）
      for (let i = 0; i < 2; i++) {
        await fetch(`${baseUrl}/health`);
      }
      const res = await fetch(`${baseUrl}/health`);
      assert.equal(res.status, 429);
      const data = await res.json();
      assert.equal(data.success, false);
    });
  });

  describe('API 密钥认证', () => {
    let server;
    let baseUrl;

    before(async () => {
      server = await startServer(0, { authRequired: true, apiKeys: KEYS, cacheEnabled: false });
      baseUrl = `http://localhost:${server.address().port}`;
    });

    after(() => server.close());

    it('缺少密钥返回 401', async () => {
      const res = await postJSON(baseUrl, '/api/hex64/encode', { input: 'hello' });
      assert.equal(res.status, 401);
      const data = await res.json();
      assert.equal(data.success, false);
      assert.match(data.error, /密钥/);
    });

    it('错误密钥返回 403', async () => {
      const res = await postJSON(baseUrl, '/api/hex64/encode', { input: 'hello' }, { 'x-api-key': 'wrong-key' });
      assert.equal(res.status, 403);
      const data = await res.json();
      assert.equal(data.success, false);
      assert.match(data.error, /密钥/);
    });

    it('正确密钥通过', async () => {
      const res = await postJSON(baseUrl, '/api/hex64/encode', { input: 'hello' }, { 'x-api-key': ADMIN_KEY });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
    });
  });

  describe('请求验证', () => {
    let server;
    let baseUrl;

    before(async () => {
      server = await startServer(0, { cacheEnabled: false });
      baseUrl = `http://localhost:${server.address().port}`;
    });

    after(() => server.close());

    it('缺少必需字段返回 400', async () => {
      const res = await postJSON(baseUrl, '/api/hex64/encode', {});
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.equal(data.success, false);
      assert.match(data.error, /input/);
    });

    it('无效 JSON 请求体返回 400', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/encode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json{{{'
      });
      assert.equal(res.status, 400);
    });

    it('批量端点缺少 inputs 返回 400', async () => {
      const res = await postJSON(baseUrl, '/api/hex64/batch', {});
      assert.equal(res.status, 400);
      const data = await res.json();
      assert.match(data.error, /inputs/);
    });
  });

  describe('请求追踪与 CORS', () => {
    let server;
    let baseUrl;

    before(async () => {
      server = await startServer(0, { cacheEnabled: false });
      baseUrl = `http://localhost:${server.address().port}`;
    });

    after(() => server.close());

    it('响应带 X-Request-Id', async () => {
      const res = await fetch(`${baseUrl}/health`);
      assert.ok(res.headers.get('x-request-id'));
    });

    it('OPTIONS 预检通过', async () => {
      const res = await fetch(`${baseUrl}/api/hex64/encode`, { method: 'OPTIONS' });
      assert.equal(res.status, 204);
      assert.equal(res.headers.get('access-control-allow-origin'), '*');
    });
  });
});
