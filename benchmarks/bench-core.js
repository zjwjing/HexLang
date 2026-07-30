#!/usr/bin/env node

/**
 * Hex64 Core Engine Microbenchmarks
 *
 * 测量核心模块的吞吐量（ops/sec）、延迟百分位（P50/P90/P99）、内存分配
 *
 * Usage:
 *   node benchmarks/bench-core.js              # 全量基准测试
 *   node benchmarks/bench-core.js --quick      # 快速模式（10% 迭代数）
 *   node benchmarks/bench-core.js --json       # JSON 输出
 *   node benchmarks/bench-core.js --table      # 表格模式
 */

import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS } from '../src/database.js';
import { compileHex } from '../src/compiler.js';

// ─── config ────────────────────────────────────────────────────────
const QUICK_ITER = 100_000;
const FULL_ITER = 1_000_000;
const WARMUP = 10_000;

const args = process.argv.slice(2);
const QUICK = args.includes('--quick');
const JSON_OUT = args.includes('--json');
const TABLE = args.includes('--table');
const N = QUICK ? QUICK_ITER : FULL_ITER;

// ─── helpers ───────────────────────────────────────────────────────
const B = s => `\x1b[1m${s}\x1b[22m`;
const D = s => `\x1b[2m${s}\x1b[22m`;
const GREEN = s => `\x1b[32m${s}\x1b[39m`;
const YELLOW = s => `\x1b[33m${s}\x1b[39m`;
const CYAN = s => `\x1b[36m${s}\x1b[39m`;
const MAGENTA = s => `\x1b[35m${s}\x1b[39m`;
const RED = s => `\x1b[31m${s}\x1b[39m`;
const RESET = '\x1b[0m';

const WORDS = [
  'hello', 'world', 'hex64', 'qian', 'kun', 'zhen', 'xun', 'kan',
  'li', 'gen', 'dui', 'taiji', 'yijing', 'bagua', 'encoding',
  'deterministic', 'symbol', 'engine', 'feature', 'vector',
  'signal', 'processing', 'hello world hex64', '太极生两仪',
  '两仪生四象', '四象生八卦', '乾坤震巽坎离艮兑',
];

function now() {
  return process.hrtime.bigint();
}

function elapsedMs(start) {
  return Number(now() - start) / 1e6;
}

function percentile(sorted, p) {
  const idx = Math.floor(sorted.length * p / 100);
  return sorted[Math.min(idx, sorted.length - 1)];
}

function opsLabel(ops) {
  if (ops >= 1_000_000) return `${(ops / 1_000_000).toFixed(2)}M`;
  if (ops >= 1_000) return `${(ops / 1_000).toFixed(1)}K`;
  return ops.toFixed(0);
}

function fmt(n) {
  return n.toLocaleString('en');
}

// ─── benchmarks ────────────────────────────────────────────────────

function benchLookup(engine, n) {
  const lats = [];
  let result;

  // warmup
  for (let i = 0; i < WARMUP; i++) {
    engine.lookup(WORDS[i % WORDS.length]);
  }

  const start = now();
  for (let i = 0; i < n; i++) {
    const t0 = now();
    result = engine.lookup(WORDS[i % WORDS.length]);
    lats.push(Number(now() - t0));
  }
  const total = elapsedMs(start);
  lats.sort((a, b) => a - b);

  return {
    name: 'lookup',
    description: '文本 → 卦象查找（O(1) hash）',
    ops: Math.round(n / total * 1000),
    totalMs: total,
    p50: percentile(lats, 50),
    p90: percentile(lats, 90),
    p99: percentile(lats, 99),
    min: lats[0],
    max: lats[lats.length - 1],
    samples: n,
  };
}

function benchTranceive(engine, n) {
  const lats = [];
  let result;

  for (let i = 0; i < WARMUP; i++) {
    engine.tranceive(WORDS[i % WORDS.length]);
  }

  const start = now();
  for (let i = 0; i < n; i++) {
    const t0 = now();
    result = engine.tranceive(WORDS[i % WORDS.length]);
    lats.push(Number(now() - t0));
  }
  const total = elapsedMs(start);
  lats.sort((a, b) => a - b);

  return {
    name: 'tranceive',
    description: '完整编码流程（hash + 特征 + GPIO + 伪码）',
    ops: Math.round(n / total * 1000),
    totalMs: total,
    p50: percentile(lats, 50),
    p90: percentile(lats, 90),
    p99: percentile(lats, 99),
    min: lats[0],
    max: lats[lats.length - 1],
    samples: n,
  };
}

function benchOperate(engine, n) {
  const lats = [];
  const ops = ['cuo', 'zong', 'AND', 'XOR', 'hu'];
  let result;

  for (let i = 0; i < WARMUP; i++) {
    const op = ops[i % ops.length];
    if (op === 'AND' || op === 'XOR') {
      engine.operate(op, WORDS[i % WORDS.length], WORDS[(i + 1) % WORDS.length]);
    } else {
      engine.operate(op, WORDS[i % WORDS.length]);
    }
  }

  const start = now();
  for (let i = 0; i < n; i++) {
    const t0 = now();
    const op = ops[i % ops.length];
    if (op === 'AND' || op === 'XOR') {
      result = engine.operate(op, WORDS[i % WORDS.length], WORDS[(i + 1) % WORDS.length]);
    } else {
      result = engine.operate(op, WORDS[i % WORDS.length]);
    }
    lats.push(Number(now() - t0));
  }
  const total = elapsedMs(start);
  lats.sort((a, b) => a - b);

  return {
    name: 'operate',
    description: '易经运算（cuo/zong/AND/XOR/hu 混合）',
    ops: Math.round(n / total * 1000),
    totalMs: total,
    p50: percentile(lats, 50),
    p90: percentile(lats, 90),
    p99: percentile(lats, 99),
    min: lats[0],
    max: lats[lats.length - 1],
    samples: n,
  };
}

function benchCompile(n) {
  const lats = [];
  let result;

  for (let i = 0; i < WARMUP; i++) {
    compileHex(HEXAGRAMS[i % 64]);
  }

  const start = now();
  for (let i = 0; i < n; i++) {
    const t0 = now();
    result = compileHex(HEXAGRAMS[i % 64]);
    lats.push(Number(now() - t0));
  }
  const total = elapsedMs(start);
  lats.sort((a, b) => a - b);

  return {
    name: 'compile',
    description: '多语言编译（JS + Python + Rust + Go）',
    ops: Math.round(n / total * 1000),
    totalMs: total,
    p50: percentile(lats, 50),
    p90: percentile(lats, 90),
    p99: percentile(lats, 99),
    min: lats[0],
    max: lats[lats.length - 1],
    samples: n,
  };
}

function benchHashDistribution(n) {
  const counts = new Array(64).fill(0);
  const start = now();
  for (let i = 0; i < n; i++) {
    const idx = Hex64Engine.prototype.lookup.call({ db: HEXAGRAMS, binIndex: new Map() }, `${i}-${Math.random()}`).index;
    counts[idx]++;
  }
  const total = elapsedMs(start);
  const ideal = n / 64;
  const variance = counts.reduce((sum, c) => sum + (c - ideal) ** 2, 0) / 64;
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  const entropy = counts.reduce((sum, c) => {
    const p = c / n;
    return p > 0 ? sum - p * Math.log2(p) : sum;
  }, 0);

  return {
    name: 'hash-distribution',
    description: '哈希分布均匀性（64槽）',
    ops: Math.round(n / total * 1000),
    totalMs: total,
    samples: n,
    buckets: 64,
    minBucket: min,
    maxBucket: max,
    idealPerBucket: ideal,
    variance,
    entropy,
    maxEntropy: Math.log2(64),
  };
}

function benchEncodeSeeded(engine, n) {
  const lats = [];
  let result;

  for (let i = 0; i < WARMUP; i++) {
    engine.encodeSeeded(WORDS[i % WORDS.length], `seed-${i}`);
  }

  const start = now();
  for (let i = 0; i < n; i++) {
    const t0 = now();
    result = engine.encodeSeeded(WORDS[i % WORDS.length], `seed-${i}`);
    lats.push(Number(now() - t0));
  }
  const total = elapsedMs(start);
  lats.sort((a, b) => a - b);

  return {
    name: 'encode-seeded',
    description: '带种子的确定性编码',
    ops: Math.round(n / total * 1000),
    totalMs: total,
    p50: percentile(lats, 50),
    p90: percentile(lats, 90),
    p99: percentile(lats, 99),
    min: lats[0],
    max: lats[lats.length - 1],
    samples: n,
  };
}

function benchEncodeFangtu(engine, n) {
  const lats = [];
  let result;

  for (let i = 0; i < WARMUP; i++) {
    engine.encodeFangtu(WORDS[i % WORDS.length]);
  }

  const start = now();
  for (let i = 0; i < n; i++) {
    const t0 = now();
    result = engine.encodeFangtu(WORDS[i % WORDS.length]);
    lats.push(Number(now() - t0));
  }
  const total = elapsedMs(start);
  lats.sort((a, b) => a - b);

  return {
    name: 'encode-fangtu',
    description: '方图编码（8×8 卦位映射）',
    ops: Math.round(n / total * 1000),
    totalMs: total,
    p50: percentile(lats, 50),
    p90: percentile(lats, 90),
    p99: percentile(lats, 99),
    min: lats[0],
    max: lats[lats.length - 1],
    samples: n,
  };
}

// ─── reporter ──────────────────────────────────────────────────────

const LANG = 'Node.js ' + process.version;
const CPU = process.arch;
const MEM_TOTAL = (process.memoryUsage().heapTotal / 1024 / 1024).toFixed(1);

function reportJSON(results) {
  console.log(JSON.stringify({
    meta: { language: LANG, arch: CPU, heapMB: MEM_TOTAL, mode: QUICK ? 'quick' : 'full' },
    benchmarks: results,
  }, null, 2));
}

function reportTable(results) {
  console.log(`\n${B(` Hex64 基准测试  ${D(new Date().toISOString().slice(0, 19).replace('T', ' '))}`)}`);
  console.log(` ${D('─'.repeat(70))}`);
  console.log(` ${B('Benchmark')}${' '.repeat(22)} ${B('ops/s')}${' '.repeat(8)} ${B('P50')}${' '.repeat(5)} ${B('P90')}${' '.repeat(5)} ${B('P99')}${' '.repeat(5)} ${B('samples')}`);
  console.log(` ${D('─'.repeat(70))}`);
  for (const r of results) {
    if (r.p50 !== undefined) {
      const opsStr = GREEN(opsLabel(r.ops).padStart(8));
      const p50 = `${r.p50.toFixed(2).padStart(6)}μs`;
      const p90 = `${r.p90.toFixed(2).padStart(6)}μs`;
      const p99 = `${r.p99.toFixed(2).padStart(6)}μs`;
      const samples = fmt(r.samples).padStart(10);
      console.log(` ${CYAN(r.name.padEnd(28))} ${opsStr} ${D(p50)} ${D(p90)} ${YELLOW(p99)} ${D(samples)}`);
    }
  }
  console.log(` ${D('─'.repeat(70))}`);
  console.log(` ${D(`Node ${LANG} · ${CPU} · ${MEM_TOTAL}MB heap · ${QUICK ? '快速' : '完整'}模式`)}`);
}

function reportVerbose(results) {
  console.log(`\n${B('╔══ Hex64 Core Benchmark')}${D('═'.repeat(45))}${B('╗')}`);
  console.log(` ${D(`  ${new Date().toISOString().slice(0, 19).replace('T', ' ')}  ·  ${LANG}  ·  ${CPU}  ·  ${MEM_TOTAL}MB`)}`);
  console.log(` ${D('─'.repeat(68))}`);
  for (const r of results) {
    const opsStr = opsLabel(r.ops);
    const barCount = Math.min(Math.round(r.ops / 100_000), 40);
    const bar = '█'.repeat(barCount);

    console.log(`\n ${B(r.name)}`);
    console.log(` ${D(r.description)}`);
    console.log(`   ${GREEN('Throughput:')} ${YELLOW(opsStr)} ops/s  ${D(`(×${fmt(r.samples)} in ${r.totalMs.toFixed(0)}ms)`)}`);
    console.log(`   ${GRAY(bar)}`);
    if (r.p50 !== undefined) {
      const p50Color = r.p50 < 5 ? GREEN : r.p50 < 20 ? YELLOW : RED;
      console.log(`   ${CYAN('Latency:')}  P50 ${p50Color(r.p50.toFixed(2) + 'μs')}  P90 ${r.p90.toFixed(2)}μs  P99 ${r.p99.toFixed(2)}μs  ${D(`min ${r.min.toFixed(2)}μs / max ${r.max.toFixed(2)}μs`)}`);
    }
    if (r.entropy !== undefined) {
      const entropyRatio = (r.entropy / r.maxEntropy * 100).toFixed(1);
      const entropyColor = entropyRatio > 95 ? GREEN : entropyRatio > 85 ? YELLOW : RED;
      console.log(`   ${CYAN('Distribution:')} min=${r.minBucket} max=${r.maxBucket} ${D(`ideal=${r.idealPerBucket.toFixed(0)}`)} var=${r.variance.toFixed(0)}`);
      console.log(`   ${CYAN('Entropy:')} ${entropyColor(entropyRatio + '%')} ${D(`(${r.entropy.toFixed(3)} / ${r.maxEntropy.toFixed(3)} bits)`)}`);
    }
  }
  console.log(` ${B('╚')}${D('═'.repeat(60))}${B('╝')}`);
}

// ─── main ──────────────────────────────────────────────────────────

async function main() {
  const engine = new Hex64Engine();

  const results = [
    benchLookup(engine, N),
    benchTranceive(engine, Math.round(N / 2)),
    benchOperate(engine, Math.round(N / 2)),
    benchCompile(Math.round(N / 10)),
    benchHashDistribution(Math.round(N / 2)),
    benchEncodeSeeded(engine, Math.round(N / 2)),
    benchEncodeFangtu(engine, Math.round(N / 2)),
  ];

  if (JSON_OUT) {
    reportJSON(results);
  } else if (TABLE) {
    reportTable(results);
  } else {
    reportVerbose(results);
  }

  // 退出前 GC 提示
  if (QUICK) {
    console.log(`\n ${D('提示: 使用 --quick 模式运行（10万次迭代）。要跑完整基准测试请不加 --quick。')}`);
  }
}

main().catch(err => {
  console.error('Benchmark error:', err);
  process.exit(1);
});
