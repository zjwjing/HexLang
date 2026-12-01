import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const sha256 = (relativePath) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, relativePath))).digest('hex');

const manifest = readJson('data/knowledge/manifest.json');
const registry = readJson('data/knowledge/source-registry.json');
const plan = readJson('data/knowledge/collection-plan.json');
const trigrams = readJson('data/knowledge/canonical/trigrams.json');
const hexagrams = readJson('data/knowledge/canonical/hexagrams.json');
const lines = readJson('data/knowledge/canonical/najia-lines.json');
const relations = readJson('data/knowledge/canonical/relations.json');
const golden = readJson('data/knowledge/eval/golden-vectors.json');
const report = readJson('data/knowledge/validation-report.json');
const decisions = readJson('data/knowledge/memory/decisions.json');
const corrections = readJson('data/knowledge/memory/corrections.json');

const sourceIds = new Set(registry.sources.map((source) => source.id));
const hexagramIds = new Set(hexagrams.hexagrams.map((hexagram) => hexagram.id));

test('knowledge manifest content hashes match all tracked files', () => {
  for (const [relativePath, expected] of Object.entries(manifest.content_hashes)) {
    assert.equal(sha256(relativePath), expected, relativePath);
  }
});

test('knowledge manifest tracks every artifact except itself', () => {
  const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(target) : [target];
  });
  const artifacts = walk(path.join(root, 'data/knowledge'))
    .filter(file => path.basename(file) !== 'manifest.json')
    .map(file => path.relative(root, file).replaceAll('\\', '/'))
    .sort();
  assert.deepEqual(artifacts, Object.keys(manifest.content_hashes).sort());
});

test('canonical counts and uniqueness invariants hold', () => {
  assert.equal(trigrams.trigrams.length, 8);
  assert.equal(hexagrams.hexagrams.length, 64);
  assert.equal(lines.lines.length, 384);
  assert.equal(relations.relations.length, 64);
  assert.equal(new Set(hexagrams.hexagrams.map((hexagram) => hexagram.king_wen)).size, 64);
  assert.equal(new Set(hexagrams.hexagrams.map((hexagram) => hexagram.binary)).size, 64);
  assert.equal(new Set(hexagrams.hexagrams.map((hexagram) => hexagram.glyph)).size, 64);
  assert.equal(new Set(lines.lines.map((line) => `${line.hexagram_id}:${line.position}`)).size, 384);
});

test('canonical records reference accepted sources only', () => {
  for (const record of [...trigrams.trigrams, ...hexagrams.hexagrams, ...lines.lines]) {
    for (const sourceId of record.source_ids) {
      assert.ok(sourceIds.has(sourceId), `${record.id}: unknown source ${sourceId}`);
      assert.ok(['S001', 'S014'].includes(sourceId), `${record.id}: non-canonical source ${sourceId}`);
    }
  }
});

test('all source and memory references resolve', () => {
  for (const source of registry.sources) {
    assert.match(source.id, /^S[0-9]{3}$/);
    assert.ok(source.license);
    assert.ok(source.coverage.length > 0);
  }
  for (const record of [...decisions.records, ...corrections.records]) {
    for (const sourceId of record.source_ids) assert.ok(sourceIds.has(sourceId), `${record.id}: ${sourceId}`);
  }
});

test('local source hashes remain stable', () => {
  for (const source of registry.sources) {
    for (const [relativePath, expected] of Object.entries(source.sha256 || {})) {
      assert.equal(sha256(relativePath), expected, relativePath);
    }
  }
});

test('golden relation vectors match canonical relations', () => {
  const byId = new Map(relations.relations.map((relation) => [relation.hexagram_id, relation]));
  for (const vector of golden.vectors) {
    const relation = byId.get(vector.hexagram_id);
    assert.ok(relation, vector.id);
    assert.equal(relation.base_binary, vector.binary);
    assert.equal(relation.cuo.king_wen, vector.cuo);
    assert.equal(relation.zong.king_wen, vector.zong);
    assert.equal(relation.hu.king_wen, vector.hu);
    assert.equal(relation.jiao.king_wen, vector.jiao);
    assert.deepEqual(relation.single_line_changes.map((change) => change.king_wen), vector.single_line_changes);
  }
});

test('every relation target resolves and every hexagram has six line changes', () => {
  for (const relation of relations.relations) {
    assert.ok(hexagramIds.has(relation.hexagram_id));
    for (const key of ['cuo', 'zong', 'hu', 'jiao']) assert.ok(hexagramIds.has(relation[key].hexagram_id));
    assert.equal(relation.single_line_changes.length, 6);
    for (const change of relation.single_line_changes) assert.ok(hexagramIds.has(change.hexagram_id));
  }
});

test('canonical structure does not mix in classical or translated text', () => {
  const forbidden = ['judgment', 'image', 'original_text', 'wilhelm_judgment', 'wilhelm_image', 'translation'];
  for (const hexagram of hexagrams.hexagrams) {
    for (const key of forbidden) assert.equal(Object.hasOwn(hexagram, key), false, `${hexagram.id}: ${key}`);
  }
});

test('collection plan artifacts exist and required P0 gaps are explicit', () => {
  for (const item of plan.items) {
    for (const artifact of item.artifacts || []) assert.ok(fs.existsSync(path.join(root, artifact)), `${item.id}: ${artifact}`);
    if (item.priority === 'P0' && item.status !== 'complete') assert.ok(['partial', 'missing', 'seeded'].includes(item.status));
  }
});

test('validation report is green and quarantines known-bad inputs', () => {
  assert.equal(report.status, 'passed');
  assert.deepEqual(report.errors, []);
  assert.ok(report.quarantined.some((item) => item.path === 'data/hex64_full.json'));
  assert.ok(report.quarantined.some((item) => item.source_id === 'S006'));
});

test('knowledge JSON schemas are valid JSON documents', () => {
  for (const file of fs.readdirSync(path.join(root, 'data/knowledge/schemas'))) {
    const schema = readJson(`data/knowledge/schemas/${file}`);
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.ok(schema.title);
    assert.ok(schema.type);
  }
});
