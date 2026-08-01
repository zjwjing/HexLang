#!/usr/bin/env node

/**
 * Hex64 性能回归测试
 *
 * 作为 `node --test` 测试运行，确保关键路径的性能不退化。
 * 如果某基准测试比基线慢超过阈值（默认 20%），则标记为失败。
 *
 * Usage:
 *   node benchmarks/perf-regression.test.js            # 运行回归检测
 *   node benchmarks/perf-regression.test.js --update   # 更新基线
 *   node benchmarks/perf-regression.test.js --json     # JSON 输出
 */

import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS } from '../src/database.js';
import { compileHex } from '../src/compiler.js';
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE_FILE = join(__dirname, '.perf-baseline.json');
const REGRESSION_THRESHOLD = 0.20; // 20% 退化视为回归

// CI 环境（容器 CPU 与开发机差异大），仅跑基准不判定回归
const IS_CI = !!(process.env.CI || process.env.CNB || process.env.CNB_EVENT || process.env.GITHUB_ACTIONS);
const COMPARE = !IS_CI;

const args = process.argv.slice(2);
const UPDATE_BASELINE = args.includes('--update');
const JSON_OUT = args.includes('--json');

const N = 50_000;
const WARMUP = 5_000;

const WORDS = [
  'hello', 'world', 'hex64', 'qian', 'kun', 'zhen', 'xun', 'kan',
  'li', 'gen', 'dui', 'taiji', 'yijing', 'encoding',
  '太极生两仪', '两仪生四象', '四象生八卦',
];

function now() { return process.hrtime.bigint(); }
function percentile(sorted, p) {
  const idx = Math.floor(sorted.length * p / 100);
  return sorted[Math.min(idx, sorted.length - 1)];
}

function fmt(n) { return n.toLocaleString('en'); }

function runBench(name, fn, n) {
  // warmup
  for (let i = 0; i < WARMUP; i++) {
    fn(i);
  }

  const lats = [];
  const start = now();
  for (let i = 0; i < n; i++) {
    const t0 = now();
    fn(i);
    lats.push(Number(now() - t0));
  }
  const total = elapsedMs(start);
  lats.sort((a, b) => a - b);

  return {
    name,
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

function elapsedMs(start) { return Number(now() - start) / 1e6; }

function loadBaseline() {
  if (existsSync(BASELINE_FILE)) {
    return JSON.parse(readFileSync(BASELINE_FILE, 'utf-8'));
  }
  return null;
}

function saveBaseline(results) {
  const baseline = {};
  for (const r of results) {
    baseline[r.name] = { ops: r.ops, p50: r.p50, p90: r.p90, p99: r.p99 };
  }
  writeFileSync(BASELINE_FILE, JSON.stringify(baseline, null, 2));
  console.error(` ${'Baseline saved to ' + BASELINE_FILE} (${Object.keys(baseline).length} benchmarks)`);
}

// ─── tests ─────────────────────────────────────────────────────────

describe('Performance Regression', () => {
  const engine = new Hex64Engine();
  const baseline = loadBaseline();

  const benchmarks = [];

  it('lookup throughput >= baseline', () => {
    const r = runBench('lookup', (i) => engine.lookup(WORDS[i % WORDS.length]), N);
    benchmarks.push(r);
    if (COMPARE && !UPDATE_BASELINE && baseline && baseline['lookup']) {
      const degradation = 1 - r.ops / baseline['lookup'].ops;
      assert.ok(degradation < REGRESSION_THRESHOLD,
        `lookup degraded ${(degradation * 100).toFixed(1)}% (${fmt(baseline['lookup'].ops)} → ${fmt(r.ops)} ops/s)`);
    }
    console.error(`  lookup: ${fmt(r.ops)} ops/s (P50=${r.p50.toFixed(2)}μs)`);
  });

  it('tranceive throughput >= baseline', () => {
    const r = runBench('tranceive', (i) => engine.tranceive(WORDS[i % WORDS.length]), Math.round(N / 2));
    benchmarks.push(r);
    if (COMPARE && !UPDATE_BASELINE && baseline && baseline['tranceive']) {
      const degradation = 1 - r.ops / baseline['tranceive'].ops;
      assert.ok(degradation < REGRESSION_THRESHOLD,
        `tranceive degraded ${(degradation * 100).toFixed(1)}%`);
    }
    console.error(`  tranceive: ${fmt(r.ops)} ops/s`);
  });

  it('operate throughput >= baseline', () => {
    const ops = ['cuo', 'zong', 'AND', 'XOR', 'hu'];
    const r = runBench('operate', (i) => {
      const op = ops[i % ops.length];
      if (op === 'AND' || op === 'XOR') {
        engine.operate(op, WORDS[i % WORDS.length], WORDS[(i + 1) % WORDS.length]);
      } else {
        engine.operate(op, WORDS[i % WORDS.length]);
      }
    }, Math.round(N / 2));
    benchmarks.push(r);
    if (COMPARE && !UPDATE_BASELINE && baseline && baseline['operate']) {
      const degradation = 1 - r.ops / baseline['operate'].ops;
      assert.ok(degradation < REGRESSION_THRESHOLD,
        `operate degraded ${(degradation * 100).toFixed(1)}%`);
    }
    console.error(`  operate: ${fmt(r.ops)} ops/s`);
  });

  it('compile throughput >= baseline', () => {
    const r = runBench('compile', (i) => compileHex(HEXAGRAMS[i % 64]), Math.round(N / 5));
    benchmarks.push(r);
    if (COMPARE && !UPDATE_BASELINE && baseline && baseline['compile']) {
      const degradation = 1 - r.ops / baseline['compile'].ops;
      assert.ok(degradation < REGRESSION_THRESHOLD,
        `compile degraded ${(degradation * 100).toFixed(1)}%`);
    }
    console.error(`  compile: ${fmt(r.ops)} ops/s`);
  });

  it('encode-seeded throughput >= baseline', () => {
    const r = runBench('encode-seeded', (i) => engine.encodeSeeded(WORDS[i % WORDS.length], `seed-${i}`), Math.round(N / 2));
    benchmarks.push(r);
    if (COMPARE && !UPDATE_BASELINE && baseline && baseline['encode-seeded']) {
      const degradation = 1 - r.ops / baseline['encode-seeded'].ops;
      assert.ok(degradation < REGRESSION_THRESHOLD,
        `encode-seeded degraded ${(degradation * 100).toFixed(1)}%`);
    }
    console.error(`  encode-seeded: ${fmt(r.ops)} ops/s`);
  });

  it('encode-fangtu throughput >= baseline', () => {
    const r = runBench('encode-fangtu', (i) => engine.encodeFangtu(WORDS[i % WORDS.length]), Math.round(N / 2));
    benchmarks.push(r);
    if (COMPARE && !UPDATE_BASELINE && baseline && baseline['encode-fangtu']) {
      const degradation = 1 - r.ops / baseline['encode-fangtu'].ops;
      assert.ok(degradation < REGRESSION_THRESHOLD,
        `encode-fangtu degraded ${(degradation * 100).toFixed(1)}%`);
    }
    console.error(`  encode-fangtu: ${fmt(r.ops)} ops/s`);
  });

  // 更新或验证基线（CI 环境不写基线）
  it('save or verify baseline', () => {
    if (!IS_CI && UPDATE_BASELINE) {
      saveBaseline(benchmarks);
    } else if (!IS_CI && !baseline) {
      saveBaseline(benchmarks);
      console.error(` ${'No prior baseline — saved current results as baseline.'}`);
    }
  });
});
