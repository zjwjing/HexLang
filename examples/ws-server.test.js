import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startWebSocketServer } from './ws-server.js';

describe('Hex64 WebSocket Server', () => {
  let server;
  let baseUrl;

  before(async () => {
    server = await startWebSocketServer(0);
    const addr = server.address();
    baseUrl = `http://localhost:${addr.port}`;
  });

  after(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  it('HTTP 降级响应返回正确内容', async () => {
    const resp = await fetch(baseUrl);
    assert.ok(resp.ok);
    const text = await resp.text();
    assert.ok(text.includes('WebSocket Server'));
  });

  it('服务器监听在指定端口', () => {
    const addr = server.address();
    assert.ok(addr.port > 0);
  });
});
