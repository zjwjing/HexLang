import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './api-server.js';
import { ApiKeyAuth } from './security.js';

const KEY = 'hardening-secret-key';
const KEYS = [{ id: 'admin', key: KEY, name: 'Admin', permissions: ['read', 'write'] }];
const servers = [];

async function boot(options = {}) {
  const server = await startServer(0, { cacheEnabled: false, ...options });
  servers.push(server);
  return `http://localhost:${server.address().port}`;
}

after(async () => {
  await Promise.all(servers.filter(s => s.listening).map(s => new Promise(resolve => s.close(resolve))));
});

describe('API 安全加固（审计 S2/S3）', () => {
  it('密钥校验使用恒定时间比较且仍能正确匹配', () => {
    const auth = new ApiKeyAuth({ keys: KEYS });
    assert.equal(auth.validate(KEY)?.id, 'admin');
    for (const bad of ['wrong-key', KEY + 'x', KEY.slice(0, -1), '', null, undefined]) {
      assert.equal(auth.validate(bad), null, String(bad));
    }
  });

  it('默认仅绑定回环地址', async () => {
    const server = await startServer(0, { cacheEnabled: false });
    servers.push(server);
    assert.equal(server.address().address, '127.0.0.1');
  });

  it('查询参数传密钥默认禁用', async () => {
    const base = await boot({ authRequired: true, apiKeys: KEYS });
    const res = await fetch(`${base}/api/hex64/encode?api_key=${KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'hello' })
    });
    assert.equal(res.status, 401);
  });

  it('显式开启后查询参数传密钥仍可用（兼容）', async () => {
    const base = await boot({ authRequired: true, apiKeys: KEYS, allowQueryKey: true });
    const res = await fetch(`${base}/api/hex64/encode?api_key=${KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'hello' })
    });
    assert.equal(res.status, 200);
  });

  it('非本地绑定且未开启鉴权时拒绝启动', async () => {
    await assert.rejects(
      () => startServer(0, { host: '0.0.0.0', authRequired: false, cacheEnabled: false }),
      /必须启用 API 密钥鉴权/
    );
  });

  it('非本地绑定开启鉴权但无密钥时拒绝启动', async () => {
    await assert.rejects(
      () => startServer(0, { host: '0.0.0.0', authRequired: true, apiKeys: [], cacheEnabled: false }),
      /未提供 API_KEYS/
    );
  });

  it('非本地绑定：强制鉴权 + CORS 白名单生效', async () => {
    const base = await boot({
      host: '0.0.0.0',
      authRequired: true,
      apiKeys: KEYS,
      allowedOrigins: ['https://trusted.example']
    });
    const allowed = await fetch(`${base}/health`, { headers: { Origin: 'https://trusted.example' } });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://trusted.example');

    const denied = await fetch(`${base}/health`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);

    const preflight = await fetch(`${base}/api/hex64/encode`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(preflight.status, 403);

    const encoded = await fetch(`${base}/api/hex64/encode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': KEY },
      body: JSON.stringify({ input: 'hello' })
    });
    assert.equal(encoded.status, 200);
  });
});
