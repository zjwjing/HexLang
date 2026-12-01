#!/usr/bin/env node

/**
 * Hex64 性能回归测试
 *
 * 作为 `node --test` 测试运行，确保关键路径的性能不退化。
 * 吞吐基线仅作环境参考；compile 与冻结参考实现同进程交替对照，慢于参考 20% 才失败。
 *
 * Usage:
 *   node benchmarks/perf-regression.test.js            # 运行回归检测
 *   node benchmarks/perf-regression.test.js --update   # 更新基线
 *   node benchmarks/perf-regression.test.js --json     # JSON 输出
 */

import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS, TAG_TO_OP } from '../src/database.js';
import { compileHex } from '../src/compiler.js';
import { opTemplates } from '../src/templates.js';
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { cpus, loadavg, platform, totalmem } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareImplementations, regressionDegradation, runBench } from './perf-stats.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE_FILE = join(__dirname, '.perf-baseline.json');
const REGRESSION_THRESHOLD = 0.20; // 20% 退化视为回归

const IS_CI = !!(process.env.CI || process.env.CNB || process.env.CNB_EVENT || process.env.GITHUB_ACTIONS);

const args = process.argv.slice(2);
const UPDATE_BASELINE = args.includes('--update');
const JSON_OUT = args.includes('--json');

const N = 50_000;
const WARMUP = 5_000;
const BATCHES = 5;

const WORDS = [
  'hello', 'world', 'hex64', 'qian', 'kun', 'zhen', 'xun', 'kan',
  'li', 'gen', 'dui', 'taiji', 'yijing', 'encoding',
  '太极生两仪', '两仪生四象', '四象生八卦',
];

function fmt(n) { return n.toLocaleString('en'); }

function environment() {
  return {
    node: process.version,
    platform: platform(),
    arch: process.arch,
    logicalCpus: cpus().length,
    memoryGB: Math.round(totalmem() / 1024 ** 3),
    loadAverage: loadavg().map(value => Number(value.toFixed(2))),
    timing: 'wall-clock-median',
    comparison: 'paired-alternating',
    batches: BATCHES,
  };
}

function legacyCompileHex(hex) {
  const ops = [...new Set(hex.tags.map(t => TAG_TO_OP[t] || t.toUpperCase()))];
  const param = hex.name || 'system';
  const comments = { js: '//', py: '#', rs: '//', go: '//' };
  const result = { name: hex.name };
  for (const lang of ['js', 'py', 'rs', 'go']) {
    const lines = ops.map(op => {
      const tpl = opTemplates[op];
      if (!tpl || !tpl[lang]) {
        return lang === 'js' ? `${op.toLowerCase()}('${param}');` : `${op.toLowerCase()}('${param}')`;
      }
      return tpl[lang].replace(/%s/g, param).replace(/%d/g, '60').replace(/%f/g, '1.5');
    });
    result[lang] = `${comments[lang]} HexLang → ${lang.toUpperCase()}  ·  ${hex.name}  (${hex.bin})\n${lines.map(line => '  ' + line).join('\n')}`;
  }
  return result;
}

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
  const env = environment();

  console.error(`  environment: ${JSON.stringify(env)}`);

  it('lookup throughput (informational)', () => {
    const r = runBench('lookup', (i) => engine.lookup(WORDS[i % WORDS.length]), N, { warmup: WARMUP, batches: BATCHES });
    benchmarks.push(r);
    const reference = baseline?.lookup?.ops;
    const degradation = reference ? regressionDegradation(r.ops, reference) : null;
    console.error(`  lookup: ${fmt(r.ops)} ops/s (P50=${r.p50.toFixed(2)}μs, batches=${r.batchCount}${degradation === null ? '' : `, reference Δ=${(degradation * 100).toFixed(1)}%`})`);
  });

  it('tranceive throughput (informational)', () => {
    const r = runBench('tranceive', (i) => engine.tranceive(WORDS[i % WORDS.length]), Math.round(N / 2), { warmup: WARMUP, batches: BATCHES });
    benchmarks.push(r);
    const reference = baseline?.tranceive?.ops;
    const degradation = reference ? regressionDegradation(r.ops, reference) : null;
    console.error(`  tranceive: ${fmt(r.ops)} ops/s (batches=${r.batchCount}${degradation === null ? '' : `, reference Δ=${(degradation * 100).toFixed(1)}%`})`);
  });

  it('operate throughput (informational)', () => {
    const ops = ['cuo', 'zong', 'AND', 'XOR', 'hu'];
    const r = runBench('operate', (i) => {
      const op = ops[i % ops.length];
      if (op === 'AND' || op === 'XOR') {
        engine.operate(op, WORDS[i % WORDS.length], WORDS[(i + 1) % WORDS.length]);
      } else {
        engine.operate(op, WORDS[i % WORDS.length]);
      }
    }, Math.round(N / 2), { warmup: WARMUP, batches: BATCHES });
    benchmarks.push(r);
    const reference = baseline?.operate?.ops;
    const degradation = reference ? regressionDegradation(r.ops, reference) : null;
    console.error(`  operate: ${fmt(r.ops)} ops/s (batches=${r.batchCount}${degradation === null ? '' : `, reference Δ=${(degradation * 100).toFixed(1)}%`})`);
  });

  it('compile preserves output and does not regress against frozen reference', () => {
    for (const hex of HEXAGRAMS) {
      assert.deepEqual(compileHex(hex), legacyCompileHex(hex), hex.name);
    }
    const comparison = compareImplementations({
      candidate: i => compileHex(HEXAGRAMS[i % 64]),
      reference: i => legacyCompileHex(HEXAGRAMS[i % 64]),
      n: 10_000,
      warmup: 1_000,
      rounds: BATCHES,
    });
    const r = runBench('compile', (i) => compileHex(HEXAGRAMS[i % 64]), Math.round(N / 5), { warmup: WARMUP, batches: BATCHES });
    r.comparison = comparison;
    benchmarks.push(r);
    assert.ok(comparison.speedup >= 1 - REGRESSION_THRESHOLD,
      `compile regressed ${((1 - comparison.speedup) * 100).toFixed(1)}% against frozen reference`);
    console.error(`  compile: ${fmt(r.ops)} ops/s, paired speedup=${comparison.speedup.toFixed(3)}x (rounds=${BATCHES})`);
  });

  it('encode-seeded throughput (informational)', () => {
    const r = runBench('encode-seeded', (i) => engine.encodeSeeded(WORDS[i % WORDS.length], `seed-${i}`), Math.round(N / 2), { warmup: WARMUP, batches: BATCHES });
    benchmarks.push(r);
    const reference = baseline?.['encode-seeded']?.ops;
    const degradation = reference ? regressionDegradation(r.ops, reference) : null;
    console.error(`  encode-seeded: ${fmt(r.ops)} ops/s (batches=${r.batchCount}${degradation === null ? '' : `, reference Δ=${(degradation * 100).toFixed(1)}%`})`);
  });

  it('encode-fangtu throughput (informational)', () => {
    const r = runBench('encode-fangtu', (i) => engine.encodeFangtu(WORDS[i % WORDS.length]), Math.round(N / 2), { warmup: WARMUP, batches: BATCHES });
    benchmarks.push(r);
    const reference = baseline?.['encode-fangtu']?.ops;
    const degradation = reference ? regressionDegradation(r.ops, reference) : null;
    console.error(`  encode-fangtu: ${fmt(r.ops)} ops/s (batches=${r.batchCount}${degradation === null ? '' : `, reference Δ=${(degradation * 100).toFixed(1)}%`})`);
  });

  // 更新或验证基线（CI 环境不写基线）
  it('save or verify baseline', () => {
    if (!IS_CI && UPDATE_BASELINE) {
      saveBaseline(benchmarks);
    } else if (!IS_CI && !baseline) {
      saveBaseline(benchmarks);
      console.error(` ${'No prior baseline — saved current results as baseline.'}`);
    }
    if (JSON_OUT) {
      console.log(JSON.stringify({ environment: env, benchmarks }, null, 2));
    }
  });
});
