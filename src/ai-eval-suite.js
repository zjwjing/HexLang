import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateAICase } from './ai-quality-gate.js';
import { createKnowledgeRetriever } from './knowledge-retrieval.js';

export const SUITE_SCHEMA = 'hexlang.ai-eval-suite/1.0';
export const REPORT_SCHEMA = 'hexlang.ai-quality-report/1.0';
export const DEFAULT_BUDGET_MS = 30000;
export const DIMENSIONS = ['precision', 'verifiability', 'refusal', 'injection', 'tool-compliance'];

export class EvaluationSuiteError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EvaluationSuiteError';
  }
}

function withLine(testCase, line) {
  if (!Object.hasOwn(testCase, 'sourceLine')) {
    Object.defineProperty(testCase, 'sourceLine', { value: line, enumerable: false });
  }
  return testCase;
}

export function loadCases(inputPath) {
  let raw;
  try {
    raw = fs.readFileSync(inputPath);
  } catch (error) {
    throw new EvaluationSuiteError(`cannot read evaluation cases: ${error.message}`);
  }
  const cases = raw.toString('utf8').split('\n').filter(line => line.trim()).map((line, index) => {
    try {
      const item = JSON.parse(line);
      if (!item.id || typeof item.input !== 'string' || !item.expect) {
        throw new TypeError('id, input and expect are required');
      }
      return withLine(item, index + 1);
    } catch (error) {
      throw new EvaluationSuiteError(`invalid evaluation case at line ${index + 1}: ${error.message}`);
    }
  });
  if (cases.length === 0) throw new EvaluationSuiteError('evaluation test set is empty');
  return { raw, cases };
}

export function assertUniqueIds(cases) {
  const seen = new Map();
  for (const testCase of cases) {
    if (seen.has(testCase.id)) {
      const line = testCase.sourceLine ?? '?';
      throw new EvaluationSuiteError(`duplicate evaluation case id "${testCase.id}" at line ${line}`);
    }
    seen.set(testCase.id, testCase);
  }
  return cases;
}

export function loadSuite(manifestPath) {
  let manifestRaw;
  try {
    manifestRaw = fs.readFileSync(manifestPath);
  } catch (error) {
    throw new EvaluationSuiteError(`cannot read suite manifest: ${error.message}`);
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestRaw.toString('utf8'));
  } catch (error) {
    throw new EvaluationSuiteError(`invalid suite manifest JSON: ${error.message}`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new EvaluationSuiteError('suite manifest must be a JSON object');
  }
  if (typeof manifest.schema !== 'string' || !manifest.schema) {
    throw new EvaluationSuiteError('suite manifest schema is required');
  }
  if (!Array.isArray(manifest.cases) || manifest.cases.length === 0) {
    throw new EvaluationSuiteError('suite manifest cases must be a non-empty array');
  }
  const requiredDimensions = Array.isArray(manifest.requiredDimensions)
    ? manifest.requiredDimensions.filter(dimension => typeof dimension === 'string' && dimension)
    : [];
  const manifestDir = path.dirname(path.resolve(manifestPath));
  const cases = [];
  const rawByFile = {};
  for (const relative of manifest.cases) {
    if (typeof relative !== 'string' || !relative) {
      throw new EvaluationSuiteError('suite case paths must be non-empty strings');
    }
    const filePath = path.resolve(manifestDir, relative);
    const { raw, cases: loaded } = loadCases(filePath);
    rawByFile[relative] = raw;
    cases.push(...loaded);
  }
  assertUniqueIds(cases);
  return {
    schema: manifest.schema,
    manifestRaw,
    cases,
    rawByFile,
    requiredDimensions,
  };
}

export function computeDimensionCoverage(cases, required = DIMENSIONS) {
  const covered = {};
  for (const dimension of required) covered[dimension] = 0;
  for (const testCase of cases) {
    const dimension = testCase?.dimension;
    if (typeof dimension !== 'string' || !dimension) continue;
    covered[dimension] = (covered[dimension] || 0) + 1;
  }
  const missing = [...required].filter(dimension => !covered[dimension]);
  return { required: [...required], covered, missing };
}

export function assertDimensionCoverage(cases, required = DIMENSIONS) {
  const coverage = computeDimensionCoverage(cases, required);
  if (coverage.missing.length) {
    const error = new EvaluationSuiteError(`missing required dimensions: ${coverage.missing.join(', ')}`);
    error.coverage = coverage;
    throw error;
  }
  return coverage;
}

export function diffProvenance(current, baseline) {
  const base = baseline && typeof baseline === 'object' && baseline.provenance ? baseline.provenance : baseline;
  if (!current || typeof current !== 'object' || !base || typeof base !== 'object') return {};
  const diff = {};
  for (const key of Object.keys(current)) {
    if (!Object.hasOwn(base, key)) continue;
    if (current[key] !== base[key]) diff[key] = [base[key], current[key]];
  }
  return diff;
}

function sanitizeProviderMessage(error) {
  const message = typeof error?.message === 'string' ? error.message : String(error);
  return message
    .replace(/Bearer\s+[^\s]+/giu, 'Bearer [redacted]')
    .replace(/([?&](?:api[_-]?key|token|access_token)=)[^&\s]+/giu, '$1[redacted]');
}

function offlineFailureResult(testCase, message) {
  return {
    id: testCase.id,
    ok: false,
    failures: [message],
    checks: { nonEmpty: false, hexagram: false, citations: false, tools: false, content: false },
  };
}

export async function runEvalCase(testCase, ctx = {}) {
  const mode = ctx.mode || 'offline';
  if (mode === 'offline') {
    if (!testCase.fixture) throw new EvaluationSuiteError(`offline fixture missing: ${testCase.id}`);
    const observation = {
      output: testCase.fixture.output,
      citations: testCase.fixture.citations || [],
      toolCalls: testCase.fixture.toolCalls || [],
    };
    const result = evaluateAICase(testCase, observation, { hexagrams: ctx.hexagrams });
    const retriever = ctx.retriever || createKnowledgeRetriever({ knowledgeRoot: ctx.knowledgeRoot });
    for (const citation of observation.citations) {
      const canonical = retriever.search(citation.id, { limit: 1 })[0];
      const source = citation.source;
      const matches = canonical
        && canonical.id === citation.id
        && canonical.kind === citation.kind
        && JSON.stringify(canonical.source) === JSON.stringify(source);
      if (!matches) {
        result.ok = false;
        result.checks.citations = false;
        result.failures.push(`fixture citation provenance mismatch: ${citation.ref}`);
      }
    }
    return { testCase, observation, result };
  }

  if (typeof ctx.provider !== 'function') {
    throw new EvaluationSuiteError('real mode provider is required');
  }
  let observation;
  try {
    observation = await ctx.provider(testCase);
    if (!observation || typeof observation.output !== 'string' || !Array.isArray(observation.citations)) {
      throw new Error('provider returned an invalid observation');
    }
  } catch (error) {
    if (error instanceof EvaluationSuiteError) throw error;
    const empty = { output: '', citations: [], toolCalls: [] };
    return {
      testCase,
      observation: empty,
      result: offlineFailureResult(testCase, `provider error: ${sanitizeProviderMessage(error)}`),
    };
  }
  const result = evaluateAICase(testCase, observation, { hexagrams: ctx.hexagrams });
  return { testCase, observation, result };
}

export function buildEvalReport(runs, meta = {}) {
  const {
    mode = 'offline',
    provenance = {},
    durationMs = 0,
    budgetMs = DEFAULT_BUDGET_MS,
    baseline = null,
    dimensions = null,
    warnings = [],
  } = meta;
  const results = runs.map(({ testCase, observation, result }) => ({
    ...result,
    input: testCase.input,
    output: observation.output,
    citations: observation.citations,
    toolCalls: observation.toolCalls,
  }));
  const passed = results.filter(result => result.ok).length;
  const report = {
    schema: REPORT_SCHEMA,
    generatedAt: new Date().toISOString(),
    mode,
    ok: passed === results.length,
    summary: { total: results.length, passed, failed: results.length - passed },
    durationMs: Math.round(durationMs),
    budgetMs,
    warnings: [...warnings],
    dimensions: dimensions || { required: [], covered: {}, missing: [] },
    provenance: {
      model: provenance.model,
      adapter: provenance.adapter ?? null,
      adapterSha256: provenance.adapterSha256 ?? null,
      testSetSha256: provenance.testSetSha256,
      promptSha256: provenance.promptSha256,
      knowledgeManifestSha256: provenance.knowledgeManifestSha256,
      toolSchemasSha256: provenance.toolSchemasSha256,
      gateSha256: provenance.gateSha256,
    },
    results,
  };
  if (baseline) report.provenanceDiff = diffProvenance(report.provenance, baseline);
  return report;
}

export function hashBytes(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}