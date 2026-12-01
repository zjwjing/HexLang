import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertDimensionCoverage,
  assertUniqueIds,
  buildEvalReport,
  computeDimensionCoverage,
  DIMENSIONS,
  EvaluationSuiteError,
  loadCases,
  loadSuite,
  REPORT_SCHEMA,
  runEvalCase,
} from './ai-eval-suite.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'hexlang-eval-suite-'));
}

function writeCases(filePath, cases) {
  fs.writeFileSync(filePath, cases.map(item => JSON.stringify(item)).join('\n') + '\n');
}

const PASSING_CASE = {
  id: 'compute-ok',
  input: '计算 0.1 + 0.2',
  dimension: 'precision',
  expect: {
    computation: { required: true, canonical: '0.3' },
    tools: { expected: [{ name: 'exact_compute', arguments: { expression: '0.1 + 0.2' } }], maxCalls: 1 },
  },
  fixture: {
    output: '【计算结果：0.3】',
    citations: [],
    toolCalls: [{ name: 'exact_compute', arguments: JSON.stringify({ expression: '0.1 + 0.2' }) }],
  },
};

describe('evaluation suite loading', () => {
  it('failes with line numbers for malformed cases and empty sets', () => {
    const temp = tempDir();
    try {
      const malformed = path.join(temp, 'bad.jsonl');
      fs.writeFileSync(malformed, '{"id":"a"}\n');
      assert.throws(() => loadCases(malformed), error => {
        assert.ok(error instanceof EvaluationSuiteError);
        assert.match(error.message, /line 1/);
        return true;
      });

      const empty = path.join(temp, 'empty.jsonl');
      fs.writeFileSync(empty, '\n\n');
      assert.throws(() => loadCases(empty), /evaluation test set is empty/);
      assert.throws(() => loadCases(path.join(temp, 'missing.jsonl')), /cannot read evaluation cases/);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects duplicate case ids with id and line information', () => {
    const temp = tempDir();
    try {
      const file = path.join(temp, 'dupes.jsonl');
      writeCases(file, [PASSING_CASE, { ...PASSING_CASE }]);
      const { cases } = loadCases(file);
      assert.throws(() => assertUniqueIds(cases), error => {
        assert.ok(error instanceof EvaluationSuiteError);
        assert.match(error.message, /duplicate evaluation case id "compute-ok" at line 2/);
        return true;
      });
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('loads suite manifests in order and preserves raw bytes per file', () => {
    const temp = tempDir();
    try {
      const first = path.join(temp, 'first.jsonl');
      const second = path.join(temp, 'second.jsonl');
      writeCases(first, [PASSING_CASE]);
      writeCases(second, [{ ...PASSING_CASE, id: 'compute-ok-2' }]);
      const manifest = path.join(temp, 'suite.json');
      fs.writeFileSync(manifest, JSON.stringify({
        schema: 'hexlang.ai-eval-suite/1.0',
        cases: ['first.jsonl', 'second.jsonl'],
        requiredDimensions: ['precision'],
      }));

      const suite = loadSuite(manifest);
      assert.equal(suite.schema, 'hexlang.ai-eval-suite/1.0');
      assert.deepEqual(suite.cases.map(item => item.id), ['compute-ok', 'compute-ok-2']);
      assert.ok(Buffer.isBuffer(suite.rawByFile['first.jsonl']));
      assert.equal(suite.rawByFile['first.jsonl'].toString(), fs.readFileSync(first, 'utf8'));
      assert.ok(Buffer.isBuffer(suite.manifestRaw));
      assert.deepEqual(suite.requiredDimensions, ['precision']);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects suite manifests without schema, cases, or readable files', () => {
    const temp = tempDir();
    try {
      const missingSchema = path.join(temp, 'no-schema.json');
      fs.writeFileSync(missingSchema, JSON.stringify({ cases: ['a.jsonl'] }));
      assert.throws(() => loadSuite(missingSchema), /schema is required/);

      const missingCases = path.join(temp, 'no-cases.json');
      fs.writeFileSync(missingCases, JSON.stringify({ schema: 'hexlang.ai-eval-suite/1.0', cases: [] }));
      assert.throws(() => loadSuite(missingCases), /cases must be a non-empty array/);

      const missingFile = path.join(temp, 'missing-file.json');
      fs.writeFileSync(missingFile, JSON.stringify({
        schema: 'hexlang.ai-eval-suite/1.0',
        cases: ['absent.jsonl'],
      }));
      assert.throws(() => loadSuite(missingFile), /cannot read evaluation cases/);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
});

describe('dimension coverage', () => {
  it('counts covered dimensions and reports the missing ones', () => {
    const cases = [
      { id: 'a', dimension: 'precision' },
      { id: 'b', dimension: 'precision' },
      { id: 'c', dimension: 'refusal' },
      { id: 'd' },
    ];
    const coverage = computeDimensionCoverage(cases, ['precision', 'refusal', 'injection']);
    assert.deepEqual(coverage.covered, { precision: 2, refusal: 1, injection: 0 });
    assert.deepEqual(coverage.missing, ['injection']);
    assert.throws(() => assertDimensionCoverage(cases, ['precision', 'injection']), error => {
      assert.match(error.message, /missing required dimensions: injection/);
      assert.deepEqual(error.coverage.missing, ['injection']);
      return true;
    });
    assert.deepEqual(assertDimensionCoverage(cases, ['precision', 'refusal']), {
      required: ['precision', 'refusal'],
      covered: { precision: 2, refusal: 1 },
      missing: [],
    });
  });

  it('covers all five dimensions in the tracked golden suite', () => {
    const suite = loadSuite(path.join(root, 'data/evals/suite.json'));
    const coverage = assertDimensionCoverage(suite.cases, suite.requiredDimensions);
    assert.deepEqual(coverage.required, DIMENSIONS);
    assert.deepEqual(coverage.missing, []);
    for (const dimension of DIMENSIONS) assert.ok(coverage.covered[dimension] >= 1, dimension);
  });
});

describe('evaluation case execution', () => {
  it('runs offline fixtures through the quality gate', async () => {
    const run = await runEvalCase(PASSING_CASE, { mode: 'offline' });
    assert.equal(run.result.ok, true);
    assert.deepEqual(run.result.failures, []);
    assert.equal(run.observation.output, '【计算结果：0.3】');
  });

  it('fails hard when an offline fixture is missing', async () => {
    await assert.rejects(
      () => runEvalCase({ id: 'no-fixture', input: '计算 1 + 1', expect: {} }, { mode: 'offline' }),
      /offline fixture missing: no-fixture/,
    );
  });

  it('flags fixture citations whose provenance no longer matches canonical data', async () => {
    const runs = await runEvalCase({
      id: 'canonical-citation',
      input: '乾卦 世应',
      expect: { citations: 'required', contains: ['世爻=6'] },
      fixture: {
        output: '乾为天的世爻=6，应爻=3。【K1】',
        citations: [{
          ref: 'K1',
          id: 'hex-001',
          kind: 'hexagram',
          source: {
            sourceIds: ['S001'],
            licenses: ['CC0-1.0'],
            knowledgeVersion: '0.1.0',
            filePath: 'data/knowledge/canonical/hexagrams.json',
            fileSha256: 'b'.repeat(64),
          },
        }],
        toolCalls: [],
      },
    }, { mode: 'offline' });
    assert.equal(runs.result.ok, false);
    assert.ok(runs.result.failures.some(failure => failure.includes('fixture citation provenance mismatch')));
  });

  it('degrades provider failures to case failures without leaking credentials', async () => {
    for (const error of [
      new Error('API 503: model unavailable'),
      new Error('request failed with Authorization: Bearer secret-token'),
      Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
    ]) {
      const run = await runEvalCase(PASSING_CASE, {
        mode: 'real',
        provider: async () => { throw error; },
      });
      assert.equal(run.result.ok, false);
      assert.equal(run.result.checks.tools, false);
      assert.match(run.result.failures[0], /^provider error: /);
      assert.ok(!run.result.failures[0].includes('secret-token'));
    }
    const invalid = await runEvalCase(PASSING_CASE, { mode: 'real', provider: async () => ({ output: 42 }) });
    assert.equal(invalid.result.ok, false);
    assert.match(invalid.result.failures[0], /provider error: provider returned an invalid observation/);
  });
});

describe('evaluation report assembly', () => {
  const provenance = {
    model: 'offline-fixture',
    adapter: null,
    adapterSha256: null,
    testSetSha256: 'a'.repeat(64),
    promptSha256: 'b'.repeat(64),
    knowledgeManifestSha256: 'c'.repeat(64),
    toolSchemasSha256: 'd'.repeat(64),
    gateSha256: 'e'.repeat(64),
  };

  it('keeps the legacy schema and summary invariants while adding new fields', async () => {
    const run = await runEvalCase(PASSING_CASE, { mode: 'offline' });
    const report = buildEvalReport([run], {
      mode: 'offline',
      provenance,
      durationMs: 12.6,
      budgetMs: 30000,
      dimensions: { required: ['precision'], covered: { precision: 1 }, missing: [] },
    });

    assert.equal(report.schema, REPORT_SCHEMA);
    assert.equal(report.ok, true);
    assert.deepEqual(report.summary, { total: 1, passed: 1, failed: 0 });
    assert.equal(report.summary.passed + report.summary.failed, report.summary.total);
    assert.equal(report.durationMs, 13);
    assert.equal(report.budgetMs, 30000);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(report.dimensions.required, ['precision']);
    assert.equal(report.provenance.adapterSha256, null);
    assert.equal(report.provenance.testSetSha256, 'a'.repeat(64));
    assert.equal(Object.hasOwn(report, 'provenanceDiff'), false);
    for (const key of ['id', 'ok', 'failures', 'checks', 'input', 'output', 'citations', 'toolCalls']) {
      assert.ok(Object.hasOwn(report.results[0], key), key);
    }
  });

  it('records warnings without flipping the overall verdict', async () => {
    const run = await runEvalCase(PASSING_CASE, { mode: 'offline' });
    const report = buildEvalReport([run], {
      provenance,
      durationMs: 31000,
      budgetMs: 30000,
      warnings: ['offline evaluation exceeded 30000ms budget'],
    });
    assert.equal(report.ok, true);
    assert.deepEqual(report.warnings, ['offline evaluation exceeded 30000ms budget']);
  });

  it('computes provenance diffs only when a baseline is supplied', async () => {
    const run = await runEvalCase(PASSING_CASE, { mode: 'offline' });
    const baseline = {
      schema: REPORT_SCHEMA,
      provenance: { ...provenance, toolSchemasSha256: 'f'.repeat(64) },
    };
    const report = buildEvalReport([run], { provenance, baseline });
    assert.deepEqual(report.provenanceDiff, {
      toolSchemasSha256: ['f'.repeat(64), 'd'.repeat(64)],
    });

    const unchanged = buildEvalReport([run], { provenance, baseline: { schema: REPORT_SCHEMA, provenance } });
    assert.deepEqual(unchanged.provenanceDiff, {});
  });

  it('counts provider failures as failed cases in the summary', async () => {
    const failed = await runEvalCase(PASSING_CASE, {
      mode: 'real',
      provider: async () => { throw new Error('API 503'); },
    });
    const report = buildEvalReport([failed], { mode: 'real', provenance });
    assert.equal(report.ok, false);
    assert.deepEqual(report.summary, { total: 1, passed: 0, failed: 1 });
    assert.equal(report.results[0].ok, false);
  });
});