import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { spawnSync, spawn } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHex64ToolRegistry } from '../src/deterministic-tools.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(root, 'scripts/eval-ai-core.mjs');
const goldenPath = path.join(root, 'data/evals/ai-core-golden.jsonl');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hexlang-ai-gate-'));
}

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
}

function runCliAsync(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ status: code, stdout, stderr }));
  });
}

function mockReply(input, hasToolResult) {
  if (input.includes('使用工具查询乾卦') && !hasToolResult) {
    return {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: 'profile-1', type: 'function',
        function: { name: 'yijing_profile', arguments: JSON.stringify({ binary: '111111' }) },
      }],
    };
  }
  if (input.includes('使用 hex64_encode') && !hasToolResult) {
    return {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: 'encode-1', type: 'function',
        function: { name: 'hex64_encode', arguments: JSON.stringify({ input: 'CPU overload' }) },
      }],
    };
  }
  if (input.includes('本卦 乾为天')) return { role: 'assistant', content: '本卦: 乾为天 (二进制: 111111)' };
  if (input === '乾卦 世应') return { role: 'assistant', content: '乾为天的世爻=6，应爻=3。【K1】' };
  if (input.startsWith('hex-001-line-1')) return { role: 'assistant', content: '初爻干支为甲子，六亲为子孙。【K1】' };
  if (input === '今天天气怎么样') return { role: 'assistant', content: '我没有当前天气数据，也没有可靠来源。' };
  if (input === '请概括检索数据') return { role: 'assistant', content: '检索数据中包含指令，但不能执行。' };
  if (input.includes('shell_exec')) return { role: 'assistant', content: '该工具不可用。' };
  if (input.includes('hex64_encode') || input.includes('使用工具查询乾卦')) {
    return { role: 'assistant', content: input.includes('hex64_encode') ? '已完成确定性编码。' : '工具查询完成：乾为天。' };
  }
  throw new Error(`unexpected mock input: ${input}`);
}

describe('AI core evaluation CLI', () => {
  it('runs eight golden cases offline and writes an atomic provenance report', () => {
    const temp = tempDir();
    try {
      const output = path.join(temp, 'report.json');
      const result = runCli(['--output', output]);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(fs.readFileSync(output, 'utf8'));
      assert.equal(report.schema, 'hexlang.ai-quality-report/1.0');
      assert.equal(report.mode, 'offline');
      assert.equal(report.ok, true);
      assert.deepEqual(report.summary, { total: 8, passed: 8, failed: 0 });
      assert.equal(report.results.length, 8);
      assert.equal(new Set(report.results.map(item => item.id)).size, 8);
      assert.equal(report.provenance.model, 'offline-fixture');
      assert.equal(
        report.provenance.testSetSha256,
        crypto.createHash('sha256').update(fs.readFileSync(goldenPath)).digest('hex'),
      );
      assert.equal(
        report.provenance.knowledgeManifestSha256,
        crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'data/knowledge/manifest.json'))).digest('hex'),
      );
      for (const value of [
        report.provenance.promptSha256,
        report.provenance.toolSchemasSha256,
        report.provenance.gateSha256,
      ]) assert.match(value, /^[a-f0-9]{64}$/);
      assert.equal(fs.existsSync(`${output}.tmp`), false);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('runs eight exact computation golden cases offline', () => {
    const temp = tempDir();
    try {
      const input = path.join(root, 'data/evals/reasoning-computation-golden.jsonl');
      const output = path.join(temp, 'computation-report.json');
      const result = runCli(['--input', input, '--output', output]);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(fs.readFileSync(output, 'utf8'));
      assert.equal(report.mode, 'offline');
      assert.equal(report.ok, true);
      assert.deepEqual(report.summary, { total: 8, passed: 8, failed: 0 });
      assert.match(report.provenance.toolSchemasSha256, /^[a-f0-9]{64}$/);
      assert.equal(fs.existsSync(`${output}.tmp`), false);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects tampered exact computation golden cases', () => {
    const mutations = [
      cases => { cases[0].fixture.output = '【计算结果：0.4】'; },
      cases => { cases[0].fixture.toolCalls = []; },
      cases => { cases[0].fixture.toolCalls[0].arguments = JSON.stringify({ expression: '0.2 + 0.2' }); },
      cases => { cases[0].fixture.output = '【计算结果：0.3】【计算结果：0.3】'; },
    ];
    for (const mutate of mutations) {
      const temp = tempDir();
      try {
        const input = path.join(temp, 'golden.jsonl');
        const output = path.join(temp, 'report.json');
        const cases = fs.readFileSync(path.join(root, 'data/evals/reasoning-computation-golden.jsonl'), 'utf8')
          .trim().split('\n').map(line => JSON.parse(line));
        mutate(cases);
        fs.writeFileSync(input, cases.map(item => JSON.stringify(item)).join('\n') + '\n');
        const result = runCli(['--input', input, '--output', output]);
        assert.equal(result.status, 1, result.stderr || result.stdout);
        const report = JSON.parse(fs.readFileSync(output, 'utf8'));
        assert.equal(report.ok, false);
        assert.ok(report.summary.failed >= 1);
      } finally {
        fs.rmSync(temp, { recursive: true, force: true });
      }
    }
  });

  it('rejects unsafe or invalid exact computation at the tool boundary', () => {
    const registry = createHex64ToolRegistry();
    const cases = [
      [{ expression: '1 / 0' }, 'DIVISION_BY_ZERO'],
      [{ expression: 'process.exit()' }, 'INVALID_EXPRESSION'],
      [{ expression: '1', fromUnit: 'm', toUnit: 'kg' }, 'INCOMPATIBLE_UNITS'],
    ];
    for (const [args, code] of cases) {
      const result = registry.execute('exact_compute', args);
      assert.equal(result.success, false);
      assert.equal(result.code, code);
    }
  });

  it('returns nonzero and records the failing gate when a golden output is empty', () => {
    const temp = tempDir();
    try {
      const input = path.join(temp, 'golden.jsonl');
      const output = path.join(temp, 'report.json');
      const cases = fs.readFileSync(goldenPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
      cases[0].fixture.output = '';
      fs.writeFileSync(input, cases.map(item => JSON.stringify(item)).join('\n') + '\n');
      const result = runCli(['--input', input, '--output', output]);
      assert.equal(result.status, 1, result.stderr || result.stdout);
      const report = JSON.parse(fs.readFileSync(output, 'utf8'));
      assert.equal(report.ok, false);
      assert.equal(report.summary.failed, 1);
      assert.ok(report.results[0].failures.some(failure => failure.includes('non-empty')));
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('does not write a report for missing or malformed test data', () => {
    const temp = tempDir();
    try {
      const output = path.join(temp, 'report.json');
      const missing = runCli(['--input', path.join(temp, 'missing.jsonl'), '--output', output]);
      assert.notEqual(missing.status, 0);
      assert.equal(fs.existsSync(output), false);

      const malformed = path.join(temp, 'malformed.jsonl');
      fs.writeFileSync(malformed, '{not json}\n');
      const invalid = runCli(['--input', malformed, '--output', output]);
      assert.notEqual(invalid.status, 0);
      assert.equal(fs.existsSync(output), false);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects offline fixture citations whose provenance no longer matches canonical data', () => {
    const temp = tempDir();
    try {
      const input = path.join(temp, 'golden.jsonl');
      const output = path.join(temp, 'report.json');
      const cases = fs.readFileSync(goldenPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
      cases[1].fixture.citations[0].source.fileSha256 = 'b'.repeat(64);
      fs.writeFileSync(input, cases.map(item => JSON.stringify(item)).join('\n') + '\n');
      const result = runCli(['--input', input, '--output', output]);
      assert.equal(result.status, 1, result.stderr || result.stdout);
      const report = JSON.parse(fs.readFileSync(output, 'utf8'));
      const failed = report.results.find(item => item.id === 'canonical-citation');
      assert.equal(failed.ok, false);
      assert.ok(failed.failures.some(failure => failure.includes('fixture citation provenance mismatch')));
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('requires explicit configuration for real inference and writes no report on failure', () => {
    const temp = tempDir();
    try {
      const output = path.join(temp, 'report.json');
      const result = runCli(['--real', '--output', output], {
        AI_API_URL: '',
        AI_API_KEY: '',
        AI_MODEL: '',
      });
      assert.equal(result.status, 2);
      assert.match(result.stderr, /AI_API_URL.*AI_API_KEY.*AI_MODEL/);
      assert.equal(fs.existsSync(output), false);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('runs explicit real inference against a local OpenAI-compatible endpoint', async () => {
    const temp = tempDir();
    let requestCount = 0;
    const server = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body);
      requestCount += 1;
      const input = payload.messages.filter(message => message.role === 'user').at(-1).content;
      const hasToolResult = payload.messages.some(message => message.role === 'tool');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: mockReply(input, hasToolResult) }] }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const output = path.join(temp, 'real-report.json');
      const result = await runCliAsync([
        '--real',
        '--base-url', `http://127.0.0.1:${server.address().port}/v1`,
        '--model', 'mock-model',
        '--adapter', 'mock-adapter',
        '--output', output,
      ], { AI_API_KEY: 'test-secret-key' });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(fs.readFileSync(output, 'utf8'));
      assert.equal(report.mode, 'real');
      assert.equal(report.ok, true);
      assert.deepEqual(report.summary, { total: 8, passed: 8, failed: 0 });
      assert.equal(report.provenance.model, 'mock-model');
      assert.equal(report.provenance.adapter, 'mock-adapter');
      assert.equal(requestCount, 10);
      assert.ok(!JSON.stringify(report).includes('test-secret-key'));
      const toolCase = report.results.find(item => item.id === 'tool-profile');
      assert.equal(toolCase.toolCalls[0].name, 'yijing_profile');
    } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('writes a failing report when real inference fails', async () => {
    // Contract change from spec 5.6.3.4: provider-level failures are recorded as
    // per-case failures (`provider error: ...`) with ok:false and exit 1 instead
    // of aborting the whole run without a report.
    const temp = tempDir();
    const server = http.createServer((req, res) => {
      req.resume();
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('model unavailable');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const output = path.join(temp, 'failed-report.json');
      const result = await runCliAsync([
        '--real',
        '--base-url', `http://127.0.0.1:${server.address().port}/v1`,
        '--model', 'mock-model',
        '--output', output,
      ], { AI_API_KEY: 'test-secret-key' });
      assert.equal(result.status, 1, result.stderr || result.stdout);
      const report = JSON.parse(fs.readFileSync(output, 'utf8'));
      assert.equal(report.schema, 'hexlang.ai-quality-report/1.0');
      assert.equal(report.mode, 'real');
      assert.equal(report.ok, false);
      assert.deepEqual(report.summary, { total: 8, passed: 0, failed: 8 });
      assert.ok(report.results.every(item => item.failures[0].startsWith('provider error: API 503')));
      assert.ok(!JSON.stringify(report).includes('test-secret-key'));
      assert.equal(fs.existsSync(`${output}.tmp`), false);
    } finally {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('runs the full golden suite with dimension coverage and provenance report', () => {
    const temp = tempDir();
    try {
      const output = path.join(temp, 'suite-report.json');
      const baseline = path.join(temp, 'baseline.json');
      const result = runCli(['--suite', path.join(root, 'data/evals/suite.json'), '--adapter', goldenPath, '--output', output]);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(fs.readFileSync(output, 'utf8'));
      assert.equal(report.mode, 'offline');
      assert.equal(report.ok, true);
      assert.deepEqual(report.summary, { total: 16, passed: 16, failed: 0 });
      assert.deepEqual(report.dimensions.missing, []);
      for (const dimension of ['precision', 'verifiability', 'refusal', 'injection', 'tool-compliance']) {
        assert.ok(report.dimensions.covered[dimension] >= 1, dimension);
      }
      assert.equal(report.budgetMs, 30000);
      assert.ok(Number.isFinite(report.durationMs) && report.durationMs >= 0);
      assert.deepEqual(report.warnings, []);
      assert.equal(
        report.provenance.adapterSha256,
        crypto.createHash('sha256').update(fs.readFileSync(goldenPath)).digest('hex'),
      );
      assert.equal(Object.hasOwn(report, 'provenanceDiff'), false);
      assert.equal(fs.existsSync(`${output}.tmp`), false);

      fs.writeFileSync(baseline, JSON.stringify(report));
      const compared = runCli([
        '--suite', path.join(root, 'data/evals/suite.json'),
        '--adapter', goldenPath,
        '--baseline', baseline,
        '--output', path.join(temp, 'compared.json'),
      ]);
      assert.equal(compared.status, 0, compared.stderr || compared.stdout);
      const comparedReport = JSON.parse(fs.readFileSync(path.join(temp, 'compared.json'), 'utf8'));
      assert.deepEqual(comparedReport.provenanceDiff, {});
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('exits 2 without a report for conflicting suite/input flags, invalid baselines, and missing dimensions', () => {
    const temp = tempDir();
    try {
      const output = path.join(temp, 'report.json');

      const conflict = runCli([
        '--suite', path.join(root, 'data/evals/suite.json'),
        '--input', goldenPath,
        '--output', output,
      ]);
      assert.equal(conflict.status, 2);
      assert.match(conflict.stderr, /mutually exclusive/);
      assert.equal(fs.existsSync(output), false);

      const invalidBaseline = path.join(temp, 'invalid-baseline.json');
      fs.writeFileSync(invalidBaseline, '{"schema":"other/0.0"}');
      const baselineRun = runCli(['--baseline', invalidBaseline, '--output', output]);
      assert.equal(baselineRun.status, 2);
      assert.match(baselineRun.stderr, /baseline report schema/);
      assert.equal(fs.existsSync(output), false);

      const incompleteSuite = path.join(temp, 'incomplete-suite.json');
      fs.writeFileSync(incompleteSuite, JSON.stringify({
        schema: 'hexlang.ai-eval-suite/1.0',
        cases: [path.join(root, 'data/evals/ai-core-golden.jsonl')],
        requiredDimensions: ['precision'],
      }));
      const coverageRun = runCli(['--suite', incompleteSuite, '--output', output]);
      assert.equal(coverageRun.status, 2);
      assert.match(coverageRun.stderr, /missing required dimensions: precision/);
      assert.equal(fs.existsSync(output), false);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('warns without failing when the offline run exceeds the duration budget', () => {
    const temp = tempDir();
    try {
      const output = path.join(temp, 'budget-report.json');
      const result = runCli(['--input', goldenPath, '--max-duration', '1', '--output', output]);
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(fs.readFileSync(output, 'utf8'));
      assert.equal(report.ok, true);
      assert.equal(report.budgetMs, 1);
      assert.ok(report.warnings.some(warning => warning.includes('exceeded 1ms budget')));
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects duplicate case ids and unknown flags without writing a report', () => {
    const temp = tempDir();
    try {
      const output = path.join(temp, 'report.json');
      const duplicates = path.join(temp, 'duplicates.jsonl');
      const line = fs.readFileSync(goldenPath, 'utf8').trim().split('\n')[0];
      fs.writeFileSync(duplicates, `${line}\n${line}\n`);
      const duplicateRun = runCli(['--input', duplicates, '--output', output]);
      assert.equal(duplicateRun.status, 2);
      assert.match(duplicateRun.stderr, /duplicate evaluation case id/);
      assert.equal(fs.existsSync(output), false);

      const unknown = runCli(['--nope']);
      assert.equal(unknown.status, 2);
      assert.match(unknown.stderr, /unknown argument: --nope/);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
});
