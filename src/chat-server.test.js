import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function close(server) {
  await new Promise(resolve => server.close(resolve));
}

describe('chat server production contract', () => {
  it('rejects stale tool input and accepts evidence bound to the current request', { timeout: 20000 }, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'hexlang-chat-'));
    const observedInputs = [];
    const observedHistory = [];
    const api = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { messages } = JSON.parse(body);
      observedHistory.push(messages);
      const last = messages.at(-1);
      let message;
      if (last.role === 'tool') {
        message = { role: 'assistant', content: 'done' };
      } else {
        const input = last.content === 'CPU overload' ? '数据库连接超时' : last.content;
        observedInputs.push(input);
        message = {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'encode-current', type: 'function',
            function: { name: 'hex64_encode', arguments: JSON.stringify({ input }) },
          }],
        };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
    const apiPort = await listen(api);
    const probe = http.createServer();
    const port = await listen(probe);
    await close(probe);

    const child = spawn(process.execPath, [path.join(ROOT, 'bin/chat-server.mjs')], {
      cwd: directory,
      env: {
        ...process.env,
        AI_API_URL: `http://127.0.0.1:${apiPort}`,
        AI_API_KEY: 'offline-test',
        AI_MODEL: 'offline-test',
        HOST: '127.0.0.1',
        PORT: String(port),
        RAG_ENABLED: 'false',
        KNOWLEDGE_ROOT: path.join(ROOT, 'data/knowledge'),
        AI_REQUEST_TIMEOUT_MS: '250',
        AI_MAX_RESPONSE_BYTES: '1024',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.stdout.on('data', chunk => { logs += chunk; });
    child.stderr.on('data', chunk => { logs += chunk; });

    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`chat server startup timeout: ${logs}`)), 10000);
        const check = chunk => {
          logs += chunk;
          if (logs.includes('Hex64 Chat Server')) {
            clearTimeout(timer);
            child.stdout.off('data', check);
            resolve();
          }
        };
        child.stdout.on('data', check);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('exit', code => { clearTimeout(timer); reject(new Error(`chat server exited ${code}: ${logs}`)); });
      });

      const post = (message, options = {}) => fetch(`http://127.0.0.1:${port}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, ...options }),
      });
      const postRaw = payload => new Promise((resolve, reject) => {
        const request = http.request({
          host: '127.0.0.1',
          port,
          path: '/api/chat',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }, response => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', chunk => { body += chunk; });
          response.on('end', () => resolve({ status: response.statusCode, body }));
        });
        request.on('error', reject);
        request.end(payload);
      });
      const postSplitUtf8 = message => new Promise((resolve, reject) => {
        const payload = Buffer.from(JSON.stringify({ message }));
        const split = payload.indexOf(Buffer.from(message[0])) + 1;
        const request = http.request({
          host: '127.0.0.1',
          port,
          path: '/api/chat',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }, response => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', chunk => { body += chunk; });
          response.on('end', () => resolve({ status: response.statusCode, body }));
        });
        request.on('error', reject);
        request.write(payload.subarray(0, split));
        setTimeout(() => request.end(payload.subarray(split)), 25);
      });
      const stale = await post('CPU overload');
      assert.equal(stale.status, 422);
      assert.match(JSON.stringify(await stale.json()), /tool (?:evidence )?input does not match current input/);

      const valid = await post('数据库连接超时');
      assert.equal(valid.status, 200);
      const payload = await valid.json();
      assert.equal(payload.success, true);
      assert.equal(payload.reply, 'done');
      assert.equal(payload.toolCalls, 1);
      assert.equal(payload.verification.ok, true);

      const splitUtf8 = await postSplitUtf8('数据库连接超时');
      assert.equal(splitUtf8.status, 200, splitUtf8.body);
      assert.equal(observedInputs.at(-1), '数据库连接超时');

      const withHistory = await post('history', {
        history: [{ role: 'user', content: `a${'😀'.repeat(4001)}` }],
      });
      assert.equal(withHistory.status, 200);
      const forwardedHistory = observedHistory.at(-1).find(message => message.role === 'user');
      assert.equal(forwardedHistory.content.isWellFormed(), true);
      assert.ok(forwardedHistory.content.length <= 8000);

      for (const message of [123, 'x'.repeat(8001)]) {
        const invalid = await post(message);
        assert.equal(invalid.status, 400);
      }

      const oversized = await postRaw(JSON.stringify({ message: 'hello', padding: 'x'.repeat(1024 * 1024) }));
      assert.equal(oversized.status, 413, oversized.body);
      assert.match(JSON.parse(oversized.body).error, /request body too large/);

      for (const payload of ['{bad json', 'null', '[]']) {
        const invalidBody = await postRaw(payload);
        assert.equal(invalidBody.status, 400, invalidBody.body);
      }
    } finally {
      child.kill();
      await exited;
      await close(api);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('runs a controlled computation session and fails closed after one repair', { timeout: 20000 }, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'hexlang-chat-compute-'));
    const executionCounts = new Map();
    let hangComputation = false;
    const api = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { messages, tools } = JSON.parse(body);
      const last = messages.at(-1);
      const input = [...messages].reverse().find(message => message.role === 'user')?.content;
      if (input === 'hang' || hangComputation) return;
      if (input === 'stream-unicode') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: `a${'😀'.repeat(81)}` } }] }));
        return;
      }
      if (input === 'oversized') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'x'.repeat(2048) } }] }));
        return;
      }
      let message;
      if (Array.isArray(tools) && tools.length === 0) {
        message = { role: 'assistant', content: JSON.stringify({ steps: ['识别表达式', '未验证计划秘密', '核对结果'] }) };
      } else if (last.role === 'tool') {
        message = { role: 'assistant', content: '精确结果：【计算结果：0.3】' };
      } else {
        const count = (executionCounts.get(input) || 0) + 1;
        executionCounts.set(input, count);
        if (input === '计算 0.1 + 0.2' && count === 1) {
          message = {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'compute-decimal', type: 'function',
              function: { name: 'exact_compute', arguments: JSON.stringify({ expression: '0.1 + 0.2' }) },
            }],
          };
        } else {
          message = { role: 'assistant', content: '答案是 0.3' };
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
    const apiPort = await listen(api);
    const probe = http.createServer();
    const port = await listen(probe);
    await close(probe);

    const child = spawn(process.execPath, [path.join(ROOT, 'bin/chat-server.mjs')], {
      cwd: directory,
      env: {
        ...process.env,
        AI_API_URL: `http://127.0.0.1:${apiPort}`,
        AI_API_KEY: 'offline-test',
        AI_MODEL: 'offline-test',
        HOST: '127.0.0.1',
        PORT: String(port),
        RAG_ENABLED: 'false',
        KNOWLEDGE_ROOT: path.join(ROOT, 'data/knowledge'),
        AI_REQUEST_TIMEOUT_MS: '250',
        AI_MAX_RESPONSE_BYTES: '1024',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.stdout.on('data', chunk => { logs += chunk; });
    child.stderr.on('data', chunk => { logs += chunk; });

    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`chat server startup timeout: ${logs}`)), 10000);
        const check = chunk => {
          logs += chunk;
          if (logs.includes('Hex64 Chat Server')) {
            clearTimeout(timer);
            child.stdout.off('data', check);
            resolve();
          }
        };
        child.stdout.on('data', check);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('exit', code => { clearTimeout(timer); reject(new Error(`chat server exited ${code}: ${logs}`)); });
      });

      const post = (message, stream = false) => fetch(`http://127.0.0.1:${port}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, stream }),
      });

      const valid = await post('计算 0.1 + 0.2');
      assert.equal(valid.status, 200);
      const payload = await valid.json();
      assert.equal(payload.success, true);
      assert.equal(payload.reply, '精确结果：【计算结果：0.3】');
      assert.equal(payload.toolCalls, 1);
      assert.equal(payload.reasoning.repairAttempts, 0);

      const invalid = await post('计算 1 + 1');
      assert.equal(invalid.status, 422);
      const failed = await invalid.json();
      assert.equal(failed.success, false);
      assert.match(failed.error, /verification failed/);
      assert.equal(failed.verification.ok, false);

      const streamed = await post('计算 1 + 1', true);
      assert.equal(streamed.status, 200);
      const body = await streamed.text();
      const events = body.trim().split('\n\n')
        .filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6)));
      assert.match(events[0].text, /未通过验证/);
      assert.equal(events.at(-1).type, 'done');
      assert.equal(events.at(-1).verification.ok, false);
      assert.equal(events.at(-1).reasoning.repairAttempts, 1);
      assert.equal(events.at(-1).reasoning.plan, undefined);
      assert.ok(!body.includes('未验证计划秘密'));
      assert.ok(!body.includes('答案是 0.3'));

      const unicodeStream = await post('stream-unicode', true);
      const unicodeBody = await unicodeStream.text();
      const unicodeEvents = unicodeBody.trim().split('\n\n')
        .filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6)));
      const unicodeChunks = unicodeEvents.filter(event => event.type === 'chunk');
      assert.ok(unicodeChunks.length > 1);
      assert.ok(unicodeChunks.every(event => event.text.isWellFormed()));
      assert.equal(unicodeChunks.map(event => event.text).join(''), `a${'😀'.repeat(81)}`);

      const timedOut = await post('hang');
      assert.equal(timedOut.status, 504);
      assert.match((await timedOut.json()).error, /timeout/i);

      hangComputation = true;
      const computationTimedOut = await post('计算 2 + 2');
      assert.equal(computationTimedOut.status, 504);
      assert.match((await computationTimedOut.json()).error, /timeout/i);
      hangComputation = false;

      const oversized = await post('oversized');
      assert.equal(oversized.status, 500);
      assert.match((await oversized.json()).error, /response too large/i);
    } finally {
      child.kill();
      await exited;
      await close(api);
      await rm(directory, { recursive: true, force: true });
    }
  });
});
