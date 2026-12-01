import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { startWebSocketServer } from './ws-server.js';

function rawUpgrade(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    let buf = '';
    socket.on('connect', () => socket.write([
      'GET / HTTP/1.1',
      `Host: localhost:${port}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      'Sec-WebSocket-Version: 13',
      ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`),
      '', ''
    ].join('\r\n')));
    socket.on('data', chunk => {
      buf += chunk.toString();
      if (buf.includes('\r\n\r\n')) {
        socket.destroy();
        resolve(buf);
      }
    });
    socket.on('error', reject);
  });
}

// 单个 server 实例覆盖全部用例：
// 同一文件内多次 listen(0) 在多文件并行运行时会导致 before 钩子挂起。
describe('Hex64 WebSocket Server', () => {
  let server;
  let port;
  let baseUrl;

  before(async () => {
    server = await startWebSocketServer(0, { allowedOrigins: ['https://trusted.example'], quiet: true });
    const addr = server.address();
    port = addr.port;
    baseUrl = `http://localhost:${port}`;
  });

  after(async () => {
    // fetch() 保留 keep-alive 连接、升级连接阻塞 close()；先强制断开再关闭。
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }, { timeout: 5000 });

  it('HTTP 降级响应返回正确内容', async () => {
    const resp = await fetch(baseUrl);
    assert.ok(resp.ok);
    const text = await resp.text();
    assert.ok(text.includes('WebSocket Server'));
  });

  it('服务器监听在指定端口', () => {
    assert.ok(port > 0);
  });

  it('默认仅绑定回环地址', () => {
    assert.equal(server.address().address, '127.0.0.1');
  });

  it('放行白名单内的 Origin', async () => {
    const res = await rawUpgrade(port, { Origin: 'https://trusted.example' });
    assert.match(res, /^HTTP\/1\.1 101/);
  });

  it('拒绝白名单外的 Origin', async () => {
    const res = await rawUpgrade(port, { Origin: 'https://evil.example' });
    assert.match(res, /^HTTP\/1\.1 403 Forbidden/);
    assert.match(res, /origin not allowed/);
  });

  it('非浏览器客户端（无 Origin）仍可连接', async () => {
    const res = await rawUpgrade(port);
    assert.match(res, /^HTTP\/1\.1 101/);
  });

  it('缺少 Sec-WebSocket-Key 时返回 400', async () => {
    const res = await new Promise((resolve, reject) => {
      const socket = connect(port, '127.0.0.1');
      let buf = '';
      socket.on('connect', () => socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'));
      socket.on('data', chunk => {
        buf += chunk.toString();
        if (buf.includes('\r\n\r\n')) { socket.destroy(); resolve(buf); }
      });
      socket.on('error', reject);
    });
    assert.match(res, /^HTTP\/1\.1 400 Bad Request/);
  });
});
