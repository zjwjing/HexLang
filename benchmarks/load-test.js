#!/usr/bin/env node

/**
 * Hex64 负载测试（并发 + 压力）
 *
 * 模拟多客户端并发请求引擎，测量不同并发级别下的吞吐量和延迟退化。
 *
 * Usage:
 *   node benchmarks/load-test.js                # 默认并发 1/5/10/25/50
 *   node benchmarks/load-test.js --concurrency 100  # 指定并发数
 *   node benchmarks/load-test.js --quick        # 快速模式（减少迭代）
 *   node benchmarks/load-test.js --json         # JSON 输出
 *   node benchmarks/load-test.js --no-engine    # 只生成输入（用于外部系统压测）
 */

import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS } from '../src/database.js';
import { compileHex } from '../src/compiler.js';
import { Worker } from 'node:worker_threads';
import { cpus } from 'node:os';

// ─── config ────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const QUICK = args.includes('--quick');
const JSON_OUT = args.includes('--json');
const NO_ENGINE = args.includes('--no-engine');

const CONCURRENCY_LEVELS = QUICK ? [1, 5, 10] : [1, 5, 10, 25, 50];
const OPS_PER_WORKER = QUICK ? 10_000 : 50_000;
const OPS_PER_CONCURRENCY = QUICK ? 5_000 : 25_000;

const WORDS = [
  'hello', 'world', 'hex64', 'qian', 'kun', 'zhen', 'xun', 'kan',
  'li', 'gen', 'dui', 'taiji', 'yijing', 'encoding', 'deterministic',
  '太极生两仪', '两仪生四象', '四象生八卦', '乾坤震巽坎离艮兑',
  '天地定位', '山泽通气', '雷风相薄', '水火不相射',
];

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

function fmt(n) { return n.toLocaleString('en'); }

function percentile(sorted, p) {
  const idx = Math.floor(sorted.length * p / 100);
  return sorted[Math.min(idx, sorted.length - 1)];
}

// ─── engine benchmarks under concurrency ──────────────────────────

class EngineWorker {
  constructor() {
    this.engine = new Hex64Engine();
  }

  runLookup(n) {
    const lats = [];
    for (let i = 0; i < n; i++) {
      const t0 = now();
      this.engine.lookup(WORDS[i % WORDS.length]);
      lats.push(Number(now() - t0));
    }
    return { lats, n };
  }

  runTranceive(n) {
    const lats = [];
    for (let i = 0; i < n; i++) {
      const t0 = now();
      this.engine.tranceive(WORDS[i % WORDS.length]);
      lats.push(Number(now() - t0));
    }
    return { lats, n };
  }

  runOperate(n) {
    const lats = [];
    const ops = ['cuo', 'zong', 'bian', 'hu'];
    for (let i = 0; i < n; i++) {
      const t0 = now();
      const op = ops[i % ops.length];
      this.engine.operate(op, WORDS[i % WORDS.length]);
      lats.push(Number(now() - t0));
    }
    return { lats, n };
  }

  runCompile(n) {
    const lats = [];
    for (let i = 0; i < n; i++) {
      const t0 = now();
      compileHex(HEXAGRAMS[i % 64]);
      lats.push(Number(now() - t0));
    }
    return { lats, n };
  }

  runMixed(n) {
    const lats = [];
    const work = [
      () => this.engine.lookup(WORDS[Math.floor(Math.random() * WORDS.length)]),
      () => this.engine.tranceive(WORDS[Math.floor(Math.random() * WORDS.length)]),
      () => compileHex(HEXAGRAMS[Math.floor(Math.random() * 64)]),
      () => {
        const ops = ['cuo', 'zong', 'bian', 'hu'];
        this.engine.operate(ops[Math.floor(Math.random() * 4)], WORDS[Math.floor(Math.random() * WORDS.length)]);
      },
      () => this.engine.encodeSeeded(WORDS[Math.floor(Math.random() * WORDS.length)], String(Math.random())),
    ];
    for (let i = 0; i < n; i++) {
      const t0 = now();
      work[Math.floor(Math.random() * work.length)]();
      lats.push(Number(now() - t0));
    }
    return { lats, n };
  }
}

async function runBatch(concurrency, label, runFn, nPerWorker) {
  const start = now();
  const allLats = [];
  let totalOps = 0;

  // 创建并发 worker
  const promises = [];
  for (let c = 0; c < concurrency; c++) {
    promises.push((async () => {
      const worker = new EngineWorker();
      const result = runFn.call(worker, nPerWorker);
      allLats.push(...result.lats);
      totalOps += result.n;
    })());
  }

  await Promise.all(promises);
  const totalMs = elapsedMs(start);

  allLats.sort((a, b) => a - b);

  return {
    concurrency,
    label,
    totalOps,
    totalMs,
    ops: Math.round(totalOps / totalMs * 1000),
    p50: percentile(allLats, 50),
    p90: percentile(allLats, 90),
    p99: percentile(allLats, 99),
    min: allLats[0],
    max: allLats[allLats.length - 1],
    samples: allLats.length,
  };
}

// ─── reporter ──────────────────────────────────────────────────────

function repotJSON(allResults) {
  console.log(JSON.stringify({
    meta: {
      node: process.version,
      arch: process.arch,
      cpus: cpus().length,
      heapMB: (process.memoryUsage().heapTotal / 1024 / 1024).toFixed(1),
    },
    results: allResults,
  }, null, 2));
}

function reportText(allResults) {
  // 按 benchmark 分组
  const groups = {};
  for (const r of allResults) {
    if (!groups[r.label]) groups[r.label] = [];
    groups[r.label].push(r);
  }

  console.log(`\n${B('╔══ Hex64 负载测试')}${D('═'.repeat(50))}${B('╗')}`);
  console.log(` ${D(`  Node ${process.version} · ${cpus().length} CPUs · ${(process.memoryUsage().heapTotal / 1024 / 1024).toFixed(1)}MB`)}`);

  for (const [label, results] of Object.entries(groups)) {
    results.sort((a, b) => a.concurrency - b.concurrency);
    console.log(`\n ${B(`▸ ${label}`)}`);
    console.log(` ${D('─'.repeat(68))}`);
    console.log(` ${B('Concurrency')}  ${B('ops/s')}${' '.repeat(8)} ${B('P50')}${' '.repeat(6)} ${B('P90')}${' '.repeat(6)} ${B('P99')}${' '.repeat(6)} ${B('Degradation')}`);
    console.log(` ${D('─'.repeat(68))}`);

    const baseOps = results[0].ops;
    for (const r of results) {
      const deg = ((1 - r.ops / baseOps) * 100).toFixed(1);
      const degColor = Number(deg) < 5 ? GREEN : Number(deg) < 20 ? YELLOW : RED;
      const bar = '█'.repeat(Math.min(Math.round(r.ops / 50_000), 30));

      const opsStr = fmt(r.ops).padStart(10);
      const p50 = D(`${r.p50.toFixed(2).padStart(8)}μs`);
      const p90 = D(`${r.p90.toFixed(2).padStart(8)}μs`);
      const p99 = YELLOW(`${r.p99.toFixed(2).padStart(8)}μs`);
      const conc = String(r.concurrency).padStart(5);

      console.log(` ${conc}× ${GREEN(opsStr)}  ${p50}  ${p90}  ${p99}  ${degColor(`${deg}% ↓`)}  ${D(bar)}`);
    }
    console.log(` ${D('─'.repeat(68))}`);
  }

  console.log(` ${B('╚')}${D('═'.repeat(60))}${B('╝')}`);
  console.log(` ${D('每次并发运行 ') + fmt(OPS_PER_CONCURRENCY) + D(' 次操作/worker · 每个并发级别 ' + CONCURRENCY_LEVELS.length + ' 档')}`);
}

// ─── main ──────────────────────────────────────────────────────────

async function main() {
  const benchmarks = [
    { label: 'lookup (O(1) hash)', runFn: EngineWorker.prototype.runLookup },
    { label: 'tranceive (完整编码)', runFn: EngineWorker.prototype.runTranceive },
    { label: 'operate (易经运算)', runFn: EngineWorker.prototype.runOperate },
    { label: 'compile (多语言编译)', runFn: EngineWorker.prototype.runCompile },
    { label: 'mixed (混合工作负载)', runFn: EngineWorker.prototype.runMixed },
  ];

  const allResults = [];

  for (const bench of benchmarks) {
    console.error(`\n${D(`Running: ${bench.label}...`)}`);
    for (const concurrency of CONCURRENCY_LEVELS) {
      console.error(`  concurrency=${concurrency}...`);
      const result = await runBatch(concurrency, bench.label, bench.runFn, OPS_PER_CONCURRENCY);
      allResults.push(result);
    }
  }

  if (JSON_OUT) {
    repotJSON(allResults);
  } else {
    reportText(allResults);
  }
}

main().catch(err => {
  console.error('Load test error:', err);
  process.exit(1);
});
