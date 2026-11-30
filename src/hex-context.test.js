import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hex64Engine } from './core.js';
import { buildHexContext, formatHexContext } from './hex-context.js';

const vectors = JSON.parse(readFileSync(new URL('./core/hex_context_vectors.json', import.meta.url), 'utf8'));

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
});
