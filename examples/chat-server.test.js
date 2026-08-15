import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import net from 'node:net';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(__dirname, '..', 'bin', 'chat-server.mjs');

function findFreePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

describe('Hex64 Chat Server', () => {
  let proc;
  let baseUrl;

  before(async () => {
    const port = await findFreePort();
    baseUrl = `http://localhost:${port}`;

    proc = spawn('node', [serverPath], {
      env: {
        ...process.env,
        AI_API_URL: 'http://localhost:9999',
        AI_API_KEY: 'test-key',
        AI_MODEL: 'test-model',
        PORT: String(port),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    await new Promise((resolve, reject) => {
      proc.stdout.on('data', (d) => {
        if (d.toString().includes('Chat Server')) resolve();
      });
      proc.stderr.on('data', (d) => {
        if (d.toString().includes('Missing AI config')) {
          reject(new Error('Server failed to start: missing AI config'));
        }
      });
      setTimeout(() => reject(new Error('Server startup timeout')), 5000);
    });
  });

  after(async () => {
    if (proc) {
      proc.kill();
      await new Promise(resolve => proc.on('exit', resolve));
    }
  });

  it('GET / 返回 HTML 页面', async () => {
    const resp = await fetch(baseUrl);
    assert.ok(resp.ok);
    const html = await resp.text();
    assert.ok(html.includes('<!DOCTYPE html>'));
    assert.ok(html.includes('Hex64'));
  });

  it('GET /api/stats 返回统计信息', async () => {
    const resp = await fetch(`${baseUrl}/api/stats`);
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.ok(data.success);
    assert.ok(typeof data.total === 'number');
    assert.ok(typeof data.today === 'number');
  });

  it('GET /unknown 返回 404', async () => {
    const resp = await fetch(`${baseUrl}/unknown`);
    assert.strictEqual(resp.status, 404);
    const data = await resp.json();
    assert.ok(data.error);
  });

  it('OPTIONS 返回 204 (CORS 预检)', async () => {
    const resp = await fetch(baseUrl, { method: 'OPTIONS' });
    assert.strictEqual(resp.status, 204);
  });

  it('GET /api/training-data 返回训练数据', async () => {
    const resp = await fetch(`${baseUrl}/api/training-data`);
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.ok(data.success);
    assert.ok(Array.isArray(data.data));
    assert.ok(typeof data.count === 'number');
  });
});
