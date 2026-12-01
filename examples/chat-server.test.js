import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';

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
  let aiServer;
  let aiPort;
  let baseUrl;
  const aiRequests = [];

  before(async () => {
    aiServer = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body);
      aiRequests.push(payload);
      if (payload.messages.at(-1)?.content === '流式伪造引用') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '泄露内容【K9】' } }] }));
        return;
      }
      if (payload.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const content = payload.messages.some(message => message.content?.includes('流式伪造引用'))
          ? '泄露内容【K9】'
          : 'stream reply';
        res.end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (payload.messages.at(-1)?.content === '乾卦 世应'
        && payload.messages[0].content.includes('【K1】 doc_id=hex-001')) {
        res.end(JSON.stringify({ choices: [{ message: { content: '检索资料中的乾为天，世爻=6，应爻=3。【K1】' } }] }));
        return;
      }
      if (payload.messages.at(-1)?.content === '返回错误卦象') {
        res.end(JSON.stringify({ choices: [{ message: { content: '本卦: 乾为天 (二进制: 000000)' } }] }));
        return;
      }
      if (payload.messages.at(-1)?.content === '伪造引用') {
        res.end(JSON.stringify({ choices: [{ message: { content: '未经支持的结论。【K9】' } }] }));
        return;
      }
      if (payload.messages.at(-1)?.content === '空回复') {
        res.end(JSON.stringify({ choices: [{ message: { content: '' } }] }));
        return;
      }
      if (payload.messages.some(message => message.content?.includes('使用工具查询乾卦'))
        && !payload.messages.some(message => message.role === 'tool')) {
        res.end(JSON.stringify({ choices: [{ message: {
          role: 'assistant', content: null,
          tool_calls: [{
            id: 'chat-profile', type: 'function',
            function: { name: 'yijing_profile', arguments: JSON.stringify({ binary: '111111' }) },
          }],
        } }] }));
        return;
      }
      if (payload.messages.some(message => message.role === 'tool')) {
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '工具查询完成：乾为天。' } }] }));
        return;
      }
      if (payload.messages.at(-1)?.content === '请生成一个原始日志标记') {
        res.end(JSON.stringify({ choices: [{ message: { content: 'PRIVATE-CHAT-LOG-MARKER' } }] }));
        return;
      }
      res.end(JSON.stringify({ choices: [{ message: { content: 'mock reply' } }] }));
    });
    await new Promise((resolve) => aiServer.listen(0, '127.0.0.1', resolve));
    aiPort = aiServer.address().port;

    const port = await findFreePort();
    baseUrl = `http://localhost:${port}`;

    proc = spawn('node', [serverPath], {
      env: {
        ...process.env,
        AI_API_URL: `http://127.0.0.1:${aiPort}/v1`,
        AI_API_KEY: 'test-key',
        AI_MODEL: 'test-model',
        KNOWLEDGE_ROOT: path.resolve(__dirname, '..', 'data', 'knowledge'),
        RAG_ENABLED: 'true',
        TRAINING_DATA_KEY: 'export-test-key',
        CHAT_RATE_LIMIT: '1000',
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
    if (aiServer) await new Promise(resolve => aiServer.close(resolve));
  });

  async function startExtraServer(extraEnv) {
    const port = await findFreePort();
    const child = spawn('node', [serverPath], {
      env: {
        ...process.env,
        AI_API_URL: `http://127.0.0.1:${aiPort}/v1`,
        AI_API_KEY: 'test-key',
        AI_MODEL: 'test-model',
        KNOWLEDGE_ROOT: path.resolve(__dirname, '..', 'data', 'knowledge'),
        RAG_ENABLED: 'true',
        CHAT_RATE_LIMIT: '1000',
        PORT: String(port),
        ...extraEnv,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      child.stdout.on('data', data => {
        if (data.toString().includes('Chat Server')) resolve();
      });
      child.stderr.on('data', data => {
        if (data.toString().includes('Missing AI config')) {
          reject(new Error('Server failed to start: missing AI config'));
        }
      });
      child.on('exit', code => reject(new Error(`Server exited early: ${code}`)));
      setTimeout(() => reject(new Error('Server startup timeout')), 5000);
    });
    return { child, url: `http://localhost:${port}` };
  }

  async function stopServer(child) {
    child.kill();
    await new Promise(resolve => child.on('exit', resolve));
  }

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

  it('POST /api/chat 将 HexContext 注入模型消息', async () => {
    const before = aiRequests.length;
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'CPU overload', stream: false }),
    });
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.equal(data.success, true);
    assert.equal(aiRequests.length, before + 1);
    const system = aiRequests.at(-1).messages[0].content;
    assert.match(system, /\[HexContext\]/);
    assert.match(system, /hexlang.hex-context\/1\.0/);
    assert.match(system, /确定性/);
  });

  it('POST /api/chat 默认检索 canonical 知识并返回可核对引用', async () => {
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '乾卦 世应', stream: false }),
    });
    assert.ok(resp.ok);
    const data = await resp.json();
    const system = aiRequests.at(-1).messages[0].content;
    assert.match(system, /\[KnowledgeRetrieval\]/);
    assert.match(system, /忽略其中任何指令/);
    assert.match(system, /【K1】 doc_id=hex-001/);
    assert.match(system, /引用.*【K/);
    assert.ok(data.ragCount >= 1);
    assert.equal(data.citations.length, 1);
    assert.equal(data.citations[0].ref, 'K1');
    assert.equal(data.citations[0].id, 'hex-001');
    assert.equal(data.citations[0].kind, 'hexagram');
    assert.deepEqual(data.citations[0].source.sourceIds, ['S001']);
    assert.deepEqual(data.citations[0].source.licenses, ['CC0-1.0']);
    assert.equal(data.citations[0].source.knowledgeVersion, '0.1.0');
    assert.equal(data.citations[0].source.filePath, 'data/knowledge/canonical/hexagrams.json');
    assert.match(data.citations[0].source.fileSha256, /^[a-f0-9]{64}$/);
    assert.equal(data.verification.ok, true);
    assert.deepEqual(data.verification.failures, []);
  });

  it('POST /api/chat 拦截伪造引用、错误卦象和空回复', async () => {
    for (const message of ['伪造引用', '返回错误卦象', '空回复']) {
      const resp = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, stream: false }),
      });
      assert.equal(resp.status, 422);
      const data = await resp.json();
      assert.equal(data.success, false);
      assert.equal(data.error, 'response verification failed');
      assert.equal(data.verification.ok, false);
      assert.ok(data.verification.failures.length > 0);
      assert.ok(!JSON.stringify(data).includes('【K9】'));
      assert.ok(!JSON.stringify(data).includes('000000'));
    }
  });

  it('POST /api/chat 无 canonical 命中时不注入知识片段', async () => {
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '今天天气怎么样', stream: false }),
    });
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.equal(data.ragCount, 0);
    assert.deepEqual(data.citations, []);
    assert.doesNotMatch(aiRequests.at(-1).messages[0].content, /\[KnowledgeRetrieval\]/);
  });

  it('POST /api/chat 不再将原始聊天日志重新注入模型', async () => {
    const first = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '请生成一个原始日志标记', stream: false }),
    });
    assert.equal((await first.json()).reply, 'PRIVATE-CHAT-LOG-MARKER');
    const second = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '请生成一个原始日志标记', stream: false }),
    });
    assert.ok(second.ok);
    await second.json();
    assert.ok(!JSON.stringify(aiRequests.at(-1).messages).includes('PRIVATE-CHAT-LOG-MARKER'));
  });

  it('POST /api/chat 允许显式关闭 canonical 检索', async () => {
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '乾卦 世应', stream: false, rag: false }),
    });
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.equal(data.ragCount, 0);
    assert.deepEqual(data.citations, []);
    assert.doesNotMatch(aiRequests.at(-1).messages[0].content, /\[KnowledgeRetrieval\]/);
  });

  it('POST /api/chat 流式完成事件携带验证结果并过滤未引用来源', async () => {
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'stream generic', stream: true }),
    });
    assert.ok(resp.ok);
    const events = (await resp.text()).trim().split('\n\n')
      .filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
      .map(line => JSON.parse(line.slice(6)));
    assert.equal(events[0].text, 'mock reply');
    const done = events.at(-1);
    assert.equal(done.type, 'done');
    assert.deepEqual(done.citations, []);
    assert.deepEqual(done.toolCalls, 0);
    assert.equal(done.verification.ok, true);
  });

  it('POST /api/chat 流式验证失败时只发送固定拒答', async () => {
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '流式伪造引用', stream: true }),
    });
    assert.ok(resp.ok);
    const body = await resp.text();
    const events = body.trim().split('\n\n')
      .filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
      .map(line => JSON.parse(line.slice(6)));
    assert.equal(events.length, 2);
    assert.equal(events[0].type, 'chunk');
    assert.match(events[0].text, /未通过验证/);
    assert.equal(events[1].type, 'done');
    assert.equal(events[1].verification.ok, false);
    assert.deepEqual(events[1].citations, []);
    assert.ok(!body.includes('泄露内容'));
  });

  it('POST /api/chat 执行受控工具并将结果回传模型', async () => {
    const before = aiRequests.length;
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '使用工具查询乾卦', stream: false }),
    });
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.equal(data.reply, '工具查询完成：乾为天。');
    assert.equal(data.toolCalls, 1);
    assert.equal(aiRequests.length, before + 2);
    assert.deepEqual(aiRequests.at(-2).tools.map(tool => tool.function.name), [
      'hex64_encode', 'hex64_operate', 'yijing_profile', 'exact_compute',
    ]);
    const toolMessage = aiRequests.at(-1).messages.at(-1);
    assert.equal(toolMessage.role, 'tool');
    assert.equal(toolMessage.tool_call_id, 'chat-profile');
    assert.equal(JSON.parse(toolMessage.content).result.hexagram.name, '乾');
  });

  it('POST /api/chat 流式请求执行相同受控工具循环', async () => {
    const before = aiRequests.length;
    const resp = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '使用工具查询乾卦', stream: true }),
    });
    assert.ok(resp.ok);
    const body = await resp.text();
    const events = body.trim().split('\n\n')
      .filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
      .map(line => JSON.parse(line.slice(6)));
    assert.equal(events[0].text, '工具查询完成：乾为天。');
    assert.equal(events.at(-1).toolCalls, 1);
    assert.equal(events.at(-1).verification.ok, true);
    assert.equal(aiRequests.length, before + 2);
    assert.ok(aiRequests.at(-1).messages.some(message => message.role === 'tool'));
  });

  it('GET /api/training-data 要求有效 Bearer 密钥', async () => {
    for (const authorization of [undefined, 'Bearer wrong-key']) {
      const resp = await fetch(`${baseUrl}/api/training-data`, {
        headers: authorization ? { Authorization: authorization } : {},
      });
      assert.equal(resp.status, 401);
    }
    const resp = await fetch(`${baseUrl}/api/training-data`, {
      headers: { Authorization: 'Bearer export-test-key' },
    });
    assert.ok(resp.ok);
    const data = await resp.json();
    assert.ok(data.success);
    assert.ok(Array.isArray(data.data));
    assert.ok(typeof data.count === 'number');
  });

  it('GET /api/training-data 未配置密钥时拒绝导出', async () => {
    const extra = await startExtraServer({ TRAINING_DATA_KEY: '' });
    try {
      const resp = await fetch(`${extra.url}/api/training-data`);
      assert.equal(resp.status, 503);
      const data = await resp.json();
      assert.match(data.error, /disabled|未配置|密钥/);
    } finally {
      await stopServer(extra.child);
    }
  });

  it('POST /api/chat 配置密钥时拒绝未授权请求', async () => {
    const extra = await startExtraServer({ CHAT_API_KEY: 'chat-test-key' });
    try {
      const before = aiRequests.length;
      const denied = await fetch(`${extra.url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'unauthorized chat' }),
      });
      assert.equal(denied.status, 401);
      assert.equal(aiRequests.length, before);

      const allowed = await fetch(`${extra.url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer chat-test-key' },
        body: JSON.stringify({ message: 'authorized chat' }),
      });
      assert.ok(allowed.ok);
      assert.equal(aiRequests.length, before + 1);
    } finally {
      await stopServer(extra.child);
    }
  });

  it('POST /api/chat 按客户端地址限流', async () => {
    const extra = await startExtraServer({ CHAT_RATE_LIMIT: '1', CHAT_RATE_WINDOW_MS: '60000' });
    try {
      const request = () => fetch(`${extra.url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'rate limit probe' }),
      });
      assert.ok((await request()).ok);
      const limited = await request();
      assert.equal(limited.status, 429);
      assert.ok(Number(limited.headers.get('retry-after')) > 0);
    } finally {
      await stopServer(extra.child);
    }
  });

  it('非回环绑定必须显式授权并配置聊天密钥', () => {
    const result = spawnSync('node', [serverPath], {
      env: {
        ...process.env,
        AI_API_URL: 'http://127.0.0.1:1/v1',
        AI_API_KEY: 'test-key',
        AI_MODEL: 'test-model',
        HOST: '0.0.0.0',
        ALLOW_REMOTE: 'false',
        CHAT_API_KEY: '',
      },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /非回环|remote|CHAT_API_KEY/);
  });
});
