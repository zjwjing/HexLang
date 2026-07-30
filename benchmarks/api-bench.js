#!/usr/bin/env node

/**
 * Hex64 API 端点性能测试
 *
 * 启动 API 服务器，对每个端点进行延迟和吞吐量测试。
 *
 * Usage:
 *   node benchmarks/api-bench.js               # 完整模式（5万次请求/端点）
 *   node benchmarks/api-bench.js --quick       # 快速模式（5千次请求/端点）
 *   node benchmarks/api-bench.js --json        # JSON 输出
 *   node benchmarks/api-bench.js --server http://localhost:3456  # 自定义地址
 */

import { request } from 'node:http';

// ─── config ────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const QUICK = args.includes('--quick');
const JSON_OUT = args.includes('--json');
const SERVER_URL = args.find(a => a.startsWith('--server='))?.split('=')[1] || 'http://localhost:3456';
const N = QUICK ? 5_000 : 50_000;

// ─── helpers ───────────────────────────────────────────────────────
const B = s => `\x1b[1m${s}\x1b[22m`;
const D = s => `\x1b[2m${s}\x1b[22m`;
const GREEN = s => `\x1b[32m${s}\x1b[39m`;
const YELLOW = s => `\x1b[33m${s}\x1b[39m`;
const CYAN = s => `\x1b[36m${s}\x1b[39m`;
const RED = s => `\x1b[31m${s}\x1b[39m`;
const RESET = '\x1b[0m';

function now() { return process.hrtime.bigint(); }
function elapsedMs(start) { return Number(now() - start) / 1e6; }
function percentile(sorted, p) {
  const idx = Math.floor(sorted.length * p / 100);
  return sorted[Math.min(idx, sorted.length - 1)];
}

function httpRequest(url, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const opts = {
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method,
      headers: { 'Content-Type': 'application/json' },
      timeout: 10_000,
    };
    const req = request(opts, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, body: data, headers: res.headers }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

const WORDS = ['hello', 'world', 'hex64', 'qian', 'kun', 'zhen', 'chan', 'encoding'];

const ENDPOINTS = [
  { name: 'GET /api/encode/:text', method: 'GET', path: (i) => `/api/encode/${WORDS[i % WORDS.length]}` },
  { name: 'GET /api/lookup/:index', method: 'GET', path: () => `/api/lookup/${Math.floor(Math.random() * 64)}` },
  { name: 'GET /api/list', method: 'GET', path: () => '/api/list' },
  { name: 'POST /api/encode', method: 'POST', path: () => '/api/encode', body: (i) => ({ text: WORDS[i % WORDS.length] }) },
  { name: 'POST /api/operate', method: 'POST', path: () => '/api/operate', body: (i) => ({
    operation: ['cuo', 'zong', 'bian', 'AND', 'XOR', 'hu'][i % 6],
    primary: WORDS[i % WORDS.length],
    secondary: i % 2 === 0 ? WORDS[(i + 1) % WORDS.length] : undefined,
  })},
  { name: 'GET /api/compile/:text', method: 'GET', path: (i) => `/api/compile/${WORDS[i % WORDS.length]}` },
];

// ─── benchmark a single endpoint ───────────────────────────────────

async function benchEndpoint(endpoint, n) {
  const lats = [];
  let errors = 0;
  let totalBytes = 0;

  // warmup（5 次）
  for (let i = 0; i < 5; i++) {
    try {
      const url = `${SERVER_URL}${endpoint.path(i)}`;
      const body = endpoint.body ? endpoint.body(i) : undefined;
      await httpRequest(url, endpoint.method, body);
    } catch { /* ignore warmup errors */ }
  }

  const start = now();
  for (let i = 0; i < n; i++) {
    const t0 = now();
    try {
      const url = `${SERVER_URL}${endpoint.path(i)}`;
      const body = endpoint.body ? endpoint.body(i) : undefined;
      const res = await httpRequest(url, endpoint.method, body);
      lats.push(Number(now() - t0));
      totalBytes += res.body.length;
      if (res.status >= 400) errors++;
    } catch {
      lats.push(Number(now() - t0));
      errors++;
    }
  }
  const total = elapsedMs(start);
  lats.sort((a, b) => a - b);

  return {
    name: endpoint.name,
    ops: Math.round(n / total * 1000),
    totalMs: total,
    p50: percentile(lats, 50),
    p90: percentile(lats, 90),
    p99: percentile(lats, 99),
    min: lats[0],
    max: lats[lats.length - 1],
    samples: n,
    errors,
    avgBytes: totalBytes / n,
  };
}

// ─── reporter ──────────────────────────────────────────────────────

function reportJSON(results) {
  console.log(JSON.stringify({ server: SERVER_URL, benchmarks: results }, null, 2));
}

function reportText(results) {
  console.log(`\n${B('╔══ Hex64 API 基准测试')}${D('═'.repeat(44))}${B('╗')}`);
  console.log(` ${D(`  Server: ${SERVER_URL}  ·  Mode: ${QUICK ? 'quick' : 'full'}`)}`);
  console.log(` ${D('─'.repeat(68))}`);
  console.log(` ${B('Endpoint'.padEnd(32))} ${B('ops/s')} ${B('P50')}${' '.repeat(5)} ${B('P90')}${' '.repeat(5)} ${B('P99')}${' '.repeat(5)} ${B('Errors')}`);
  console.log(` ${D('─'.repeat(68))}`);
  for (const r of results) {
    const opsStr = GREEN(fmt(r.ops).padStart(8));
    const p50 = D(`${r.p50.toFixed(1).padStart(6)}ms`);
    const p90 = D(`${r.p90.toFixed(1).padStart(6)}ms`);
    const p99 = YELLOW(`${r.p99.toFixed(1).padStart(6)}ms`);
    const errStr = r.errors > 0 ? RED(String(r.errors).padStart(5)) : GREEN('0').padStart(5);
    const name = CYAN(r.name.padEnd(32));
    console.log(` ${name} ${opsStr} ${p50} ${p90} ${p99} ${errStr}`);
  }
  console.log(` ${D('─'.repeat(68))}`);
  console.log(` ${D('共 6 个端点 · 每次 ' + fmt(results[0]?.samples || 0) + ' 次请求')}`);
  console.log(` ${B('╚')}${D('═'.repeat(60))}${B('╝')}`);
}

function fmt(n) { return n.toLocaleString('en'); }

// ─── main ──────────────────────────────────────────────────────────

async function main() {
  // 先测试服务器是否可达
  try {
    await httpRequest(`${SERVER_URL}/api/list`);
  } catch (err) {
    console.error(`\n ${RED('Error:')} 无法连接到 API 服务器 ${SERVER_URL}`);
    console.error(` ${D('请先启动服务器:')} node bin/hex64.js --server`);
    console.error(`   ${err.message}`);
    process.exit(1);
  }

  console.error(`Connected to ${SERVER_URL}, running ${N} requests/endpoint...`);

  const results = [];
  for (const ep of ENDPOINTS) {
    console.error(`  Testing ${ep.name}...`);
    const r = await benchEndpoint(ep, N);
    results.push(r);
  }

  if (JSON_OUT) {
    reportJSON(results);
  } else {
    reportText(results);
  }
}

main().catch(err => {
  console.error('API bench error:', err);
  process.exit(1);
});
