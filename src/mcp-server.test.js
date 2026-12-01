import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(root, 'bin', 'mcp-server.mjs');

function callServer(requests, expectedIds, timeoutMs = 10000, splitUtf8 = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverPath], {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buf = '';
    const responses = new Map();
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`MCP timeout, received ${responses.size}/${expectedIds.length} responses`));
    }, timeoutMs);

    child.stdout.on('data', chunk => {
      buf += chunk.toString();
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        responses.set(msg.id, msg);
        if (expectedIds.every(id => responses.has(id))) {
          clearTimeout(timer);
          child.kill();
          resolve(responses);
        }
      }
    });
    child.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });

    const writeRequests = () => {
      for (const request of requests) {
        const line = Buffer.from(JSON.stringify(request) + '\n', 'utf8');
        if (splitUtf8 && line.includes(Buffer.from('计'))) {
          const split = line.indexOf(Buffer.from('计')) + 1;
          child.stdin.write(line.subarray(0, split));
          setTimeout(() => child.stdin.write(line.subarray(split)), 50);
        } else {
          child.stdin.write(line);
        }
      }
    };
    if (splitUtf8) child.stderr.on('data', chunk => {
      if (chunk.toString().includes('MCP server ready')) writeRequests();
    });
    else writeRequests();
  });
}

describe('MCP server (Codex harness integration)', () => {
  it('advertises the compute tools', async () => {
    const responses = await callServer([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    ], [1, 2]);

    assert.equal(responses.get(1).result.serverInfo.name, 'hex64-mcp');
    const names = responses.get(2).result.tools.map(tool => tool.name);
    for (const name of [
      'hex64-distance', 'hex64-similarity', 'hex64-distribution',
      'hex64-batch-distance', 'hex64-batch-operate',
    ]) {
      assert.ok(names.includes(name), `missing tool ${name}`);
    }
  });

  it('returns bounded distance and similarity values', async () => {
    const responses = await callServer([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'hex64-distance', arguments: { a: 'CPU 过载', b: '内存泄漏' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'hex64-similarity', arguments: { a: 'CPU 过载', b: '内存泄漏' } } },
    ], [1, 2]);

    const distance = JSON.parse(responses.get(1).result.content[0].text);
    const similarity = JSON.parse(responses.get(2).result.content[0].text);
    assert.ok(Number.isInteger(distance.distance));
    assert.ok(distance.distance >= 0 && distance.distance <= 6);
    assert.ok(similarity.similarity >= 0 && similarity.similarity <= 1);
  });

  it('handles distribution and batch operations', async () => {
    const responses = await callServer([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'hex64-distribution', arguments: { inputs: ['alpha', 'beta', 'alpha'] } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'hex64-batch-distance', arguments: { base: 'alpha', inputs: ['beta', 'gamma'] } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'hex64-batch-operate', arguments: { op: 'cuo', inputs: ['alpha', 'beta'] } } },
    ], [1, 2, 3]);

    const distribution = JSON.parse(responses.get(1).result.content[0].text);
    const batchDistance = JSON.parse(responses.get(2).result.content[0].text);
    const batchOperate = JSON.parse(responses.get(3).result.content[0].text);
    assert.equal(distribution.total, 3);
    assert.equal(batchDistance.distances.length, 2);
    assert.equal(batchOperate.results.length, 2);
  });

  it('decodes UTF-8 split across stdin chunks without corrupting input', async () => {
    const input = '计算 0.1 + 0.2';
    const responses = await callServer([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'hex64-encode', arguments: { input } } },
    ], [1], 10000, true);

    const result = JSON.parse(responses.get(1).result.content[0].text);
    assert.equal(result.input, input);
  });

  it('bounds batch sizes and individual input lengths', async () => {
    const responses = await callServer([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'hex64-batch', arguments: { inputs: Array(1001).fill('x') } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'hex64-encode', arguments: { input: 'x'.repeat(8001) } } },
    ], [1, 2]);

    assert.equal(responses.get(1).error?.code, -32000);
    assert.equal(responses.get(2).error?.code, -32000);
  });

  it('returns a JSON-RPC error instead of hanging on bad tool calls', async () => {
    const responses = await callServer([
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'no-such-tool', arguments: {} } },
    ], [7]);

    assert.ok(responses.get(7).error, 'expected a JSON-RPC error response');
    assert.equal(responses.get(7).error.code, -32000);
  });
});
