import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hex64Engine } from './core.js';
import { buildHexContext, formatHexContext } from './hex-context.js';
import * as hexContext from './hex-context.js';

const vectors = JSON.parse(readFileSync(new URL('./core/hex_context_vectors.json', import.meta.url), 'utf8'));

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function reseal(context) {
  const fingerprint = Object.fromEntries(Object.entries(context).filter(([key]) => key !== 'features' && key !== 'context_sha256'));
  context.context_sha256 = createHash('sha256').update(canonicalJson(fingerprint)).digest('hex');
}

describe('HexContext', () => {
  it('builds a deterministic structured context from an input', () => {
    const input = 'CPU overload';
    const context = buildHexContext(input);
    const encoded = new Hex64Engine().lookup(input);

    assert.equal(context.schema, 'hexlang.hex-context/1.0');
    assert.equal(context.deterministic, true);
    assert.equal(context.input.sha256, createHash('sha256').update(input).digest('hex'));
    assert.equal(context.encoding.hash, encoded.hash);
    assert.equal(context.encoding.index, encoded.index);
    assert.equal(context.encoding.binary, encoded.bin);
    assert.equal(context.hexagram.binary, encoded.bin);
    assert.ok(context.hexagram.id.startsWith('hex-'));
    assert.ok(context.structure.lower.key);
    assert.ok(context.structure.upper.key);
    assert.equal(context.structure.palace.shi, context.hexagram.shi_yao);
    assert.equal(context.structure.line_stats.total, 6);
    for (const key of ['cuo', 'zong', 'hu', 'jiao']) {
      assert.equal(context.structure.transformations[key].binary.length, 6);
    }
    assert.ok(context.sources.knowledge_version);
    assert.ok(context.sources.source_ids.length > 0);
    assert.match(context.semantics.note, /fingerprint|指纹/);
  });

  it('matches cross-language golden vectors and index features', () => {
    const feature = vectors.index_feature;
    for (const vector of vectors.vectors) {
      const context = buildHexContext(vector.input);
      assert.equal(context.encoding.binary, vector.binary);
      assert.equal(context.context_sha256, vector.context_sha256);
      const embedding = context.features.index_embedding_64d;
      assert.equal(embedding.length, feature.dim);
      assert.ok(Math.abs(embedding[vector.index] - feature.center) < 1e-12);
      assert.ok(Math.abs(embedding[(vector.index + 63) % 64] - feature.distance_1) < 1e-12);
      assert.ok(Math.abs(embedding[(vector.index + 2) % 64] - feature.distance_2) < 1e-12);
      assert.equal(embedding.filter((value) => value !== 0).length, feature.nonzero_count);
    }
  });

  it('formats context as an explicit untrusted-data block', () => {
    const formatted = formatHexContext(buildHexContext('hello'));
    assert.match(formatted, /\[HexContext\]/);
    assert.match(formatted, /hexlang\.hex-context\/1\.0/);
    assert.match(formatted, /确定性/);
  });

  it('rejects empty input', () => {
    assert.throws(() => buildHexContext(''), TypeError);
  });

  it('validates a freshly built context', () => {
    assert.deepEqual(hexContext.validateHexContext(buildHexContext('CPU overload')), []);
  });

  it('rejects fields outside the frozen schema', () => {
    const context = buildHexContext('CPU overload');
    context.unexpected = true;
    assert.ok(hexContext.validateHexContext(context).some(error => error.includes('unexpected')));
  });

  it('rejects forged canonical structures even after their digest is recomputed', () => {
    const mutations = [
      context => { context.structure.transformations.cuo.binary = context.encoding.binary; },
      context => { context.structure.palace.element = '水'; },
      context => { context.structure.line_stats.total = 5; },
      context => { context.sources.source_ids = ['forged-source']; },
    ];
    for (const mutate of mutations) {
      const context = buildHexContext('CPU overload');
      mutate(context);
      reseal(context);
      assert.ok(hexContext.validateHexContext(context).length > 0);
    }
  });

  it('detects authoritative content changed without updating the digest', () => {
    const context = buildHexContext('CPU overload');
    context.hexagram.category = 'tampered';
    assert.ok(hexContext.validateHexContext(context).some(error => error.includes('context_sha256')));
  });

  it('detects a changed derived index feature', () => {
    const context = buildHexContext('CPU overload');
    context.features.index_embedding_64d[0] += 0.5;
    assert.ok(hexContext.validateHexContext(context).some(error => error.includes('index_embedding_64d')));
  });
});
