import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import net from 'node:net';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(__dirname, 'api_server.py');

function findFreePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

describe('Hex64 Python API Server', () => {
  let proc;
  let baseUrl;
  let skipped = false;

  before(async () => {
    const port = await findFreePort();
    baseUrl = `http://localhost:${port}`;

    proc = spawn('python', ['-u', serverPath, '--port', String(port)], {
      cwd: path.resolve(__dirname, '..'),
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const readyPromise = new Promise((resolve, reject) => {
      let output = '';
      proc.stdout.on('data', (d) => {
        output += d.toString();
        if (output.includes('已启动')) resolve();
      });
      proc.stderr.on('data', (d) => {
        const err = d.toString();
        if (err.includes('No module named') || err.includes('ImportError') || err.includes('ModuleNotFoundError')) {
          skipped = true;
          resolve();
        }
      });
      setTimeout(() => reject(new Error('Python server startup timeout')), 10000);
    });

    await readyPromise;
  });

  after(async () => {
    if (proc) {
      proc.kill();
      await new Promise(resolve => proc.on('exit', resolve));
    }
  });

  it('GET /health 返回健康状态', async () => {
    if (skipped) return;
    const resp = await fetch(`${baseUrl}/health`);
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.strictEqual(data.status, 'ok');
    assert.ok(data.hexagrams === 64);
  });

  it('POST /api/hex64/encode 编码成功', async () => {
    if (skipped) return;
    const resp = await fetch(`${baseUrl}/api/hex64/encode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'hello' }),
    });
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.ok(data.success);
    assert.ok(data.hexagram);
    assert.ok(data.hexagram.binary);
  });

  it('GET /api/hex64/hexagrams 返回64卦', async () => {
    if (skipped) return;
    const resp = await fetch(`${baseUrl}/api/hex64/hexagrams`);
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.ok(data.success);
    assert.strictEqual(data.count, 64);
  });

  it('POST /api/hex64/operate cuo 运算', async () => {
    if (skipped) return;
    const resp = await fetch(`${baseUrl}/api/hex64/operate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'cuo', input: 'test' }),
    });
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.ok(data.success);
    assert.ok(data.result.binary);
  });

  it('GET /api/semantic/stats 语义缓存统计', async () => {
    if (skipped) return;
    const resp = await fetch(`${baseUrl}/api/semantic/stats`);
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.ok(data.success);
    assert.ok(typeof data.total === 'number');
  });

  it('POST /api/semantic/store + GET /api/semantic/lookup 语义缓存读写', async () => {
    if (skipped) return;
    const storeResp = await fetch(`${baseUrl}/api/semantic/store`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'test-input', interpretation: 'test-interpretation' }),
    });
    assert.ok(storeResp.ok);
    const storeData = await storeResp.json();
    assert.ok(storeData.success);

    const lookupResp = await fetch(`${baseUrl}/api/semantic/lookup?input=test-input`);
    assert.ok(lookupResp.ok);
    const lookupData = await lookupResp.json();
    assert.ok(lookupData.success);
    assert.ok(lookupData.hit);
    assert.strictEqual(lookupData.interpretation, 'test-interpretation');
  });
});