import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTextCandidates, writeTextCandidates } from '../scripts/build-text-candidates.mjs';
import { HEXAGRAMS } from './database.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const readJson = relativePath => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hexlang-text-candidates-'));
  for (const relativePath of [
    'data/hex64_full.json',
    'data/knowledge/canonical/hexagrams.json',
    'data/knowledge/manifest.json',
    'data/knowledge/source-registry.json',
    'data/text-candidates/review-baseline.json',
  ]) {
    const target = path.join(directory, relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, relativePath), target);
  }
  return directory;
}

describe('offline hexagram text candidates', () => {
  it('builds all 64 candidate records with exact coverage and missing fields', () => {
    const { dataset, report } = buildTextCandidates({ root });
    assert.equal(dataset.schema, 'hexlang.text-candidates/1.0');
    assert.equal(dataset.status, 'candidate');
    assert.equal(dataset.hexagrams.length, 64);
    assert.deepEqual(dataset.counts, {
      hexagrams: 64,
      gua_ci: 63,
      modern_explanations: 61,
      missing_gua_ci: 1,
      missing_modern_explanations: 3,
      binding_conflicts: 55,
    });

    const qian = dataset.hexagrams.find(item => item.hexagram_id === 'hex-001');
    assert.equal(qian.gua_ci.text, '乾乾。元，亨，利，贞。象曰：天行健，君子以自强不息。');
    assert.match(qian.modern_explanation.text, /^乾卦：/);
    assert.equal(qian.gua_ci.status, 'candidate');
    assert.equal(qian.gua_ci.attribution, 'self-identified-prefix');
    assert.equal(qian.gua_ci.source_id, 'S013');
    assert.equal(qian.source_binding.conflicts_with_binary, false);

    const dayou = dataset.hexagrams.find(item => item.hexagram_id === 'hex-014');
    assert.equal(dayou.gua_ci, null);
    assert.equal(dayou.modern_explanation, null);

    const kan = dataset.hexagrams.find(item => item.hexagram_id === 'hex-029');
    assert.match(kan.gua_ci.text, /^坎坎。/);
    assert.equal(kan.modern_explanation, null);

    const shike = dataset.hexagrams.find(item => item.hexagram_id === 'hex-021');
    assert.match(shike.gua_ci.text, /^噬嗑噬嗑。/);
    assert.equal(shike.modern_explanation, null);

    assert.equal(report.conflicts.length, 55);
    assert.ok(report.conflicts.some(item => item.source_bin === '000001'
      && item.source_record_name === '山地剥'
      && item.resolved_hexagram_id === 'hex-024'));
    assert.deepEqual(report.missing, [
      { hexagram_id: 'hex-014', name: '大有', missing: ['gua_ci', 'modern_explanation'] },
      { hexagram_id: 'hex-021', name: '噬嗑', missing: ['modern_explanation'] },
      { hexagram_id: 'hex-029', name: '坎', missing: ['modern_explanation'] },
    ]);
  });

  it('writes deterministic candidate artifacts without touching canonical knowledge', () => {
    const directory = fixture();
    try {
      const canonicalPath = path.join(directory, 'data/knowledge/canonical/hexagrams.json');
      const canonicalHash = sha256(canonicalPath);
      const first = writeTextCandidates({ root: directory });
      const artifacts = [
        'data/text-candidates/hexagram-texts.json',
        'data/text-candidates/attribution-report.json',
        'data/text-candidates/manifest.json',
      ];
      const firstHashes = artifacts.map(relativePath => sha256(path.join(directory, relativePath)));
      const second = writeTextCandidates({ root: directory });
      const secondHashes = artifacts.map(relativePath => sha256(path.join(directory, relativePath)));

      assert.deepEqual(first, second);
      assert.deepEqual(firstHashes, secondHashes);
      assert.equal(sha256(canonicalPath), canonicalHash);
      assert.equal(JSON.parse(fs.readFileSync(path.join(directory, artifacts[2]), 'utf8')).status, 'candidate');
      assert.deepEqual(fs.readdirSync(path.join(directory, 'data/text-candidates')).sort(), [
        'attribution-report.json',
        'hexagram-texts.json',
        'manifest.json',
        'review-baseline.json',
      ]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects a source hash that no longer matches the registry', () => {
    const directory = fixture();
    try {
      const registryPath = path.join(directory, 'data/knowledge/source-registry.json');
      const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
      registry.sources.find(source => source.id === 'S013').sha256['data/hex64_full.json'] = '0'.repeat(64);
      fs.writeFileSync(registryPath, JSON.stringify(registry));
      const baselinePath = path.join(directory, 'data/text-candidates/review-baseline.json');
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      baseline.files['data/knowledge/source-registry.json'] = sha256(registryPath);
      fs.writeFileSync(baselinePath, JSON.stringify(baseline));
      assert.throws(() => buildTextCandidates({ root: directory }), /source hash mismatch/i);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects coordinated source and metadata tampering against the review baseline', () => {
    for (const target of ['source', 'canonical']) {
      const directory = fixture();
      try {
        if (target === 'source') {
          const sourcePath = path.join(directory, 'data/hex64_full.json');
          const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
          source.hexagrams[0].original_text += ' tampered';
          fs.writeFileSync(sourcePath, JSON.stringify(source));
          const registryPath = path.join(directory, 'data/knowledge/source-registry.json');
          const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
          registry.sources.find(item => item.id === 'S013').sha256['data/hex64_full.json'] = sha256(sourcePath);
          fs.writeFileSync(registryPath, JSON.stringify(registry));
        } else {
          const canonicalPath = path.join(directory, 'data/knowledge/canonical/hexagrams.json');
          const canonical = JSON.parse(fs.readFileSync(canonicalPath, 'utf8'));
          canonical.hexagrams[0].binary = '000000';
          fs.writeFileSync(canonicalPath, JSON.stringify(canonical));
          const manifestPath = path.join(directory, 'data/knowledge/manifest.json');
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
          manifest.content_hashes['data/knowledge/canonical/hexagrams.json'] = sha256(canonicalPath);
          fs.writeFileSync(manifestPath, JSON.stringify(manifest));
        }
        assert.throws(() => buildTextCandidates({ root: directory }), /review baseline mismatch/i);
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    }
  });

  it('rejects canonical hexagrams that no longer match the knowledge manifest', () => {
    const directory = fixture();
    try {
      const canonicalPath = path.join(directory, 'data/knowledge/canonical/hexagrams.json');
      const canonical = JSON.parse(fs.readFileSync(canonicalPath, 'utf8'));
      canonical.hexagrams[0].binary = '000000';
      fs.writeFileSync(canonicalPath, JSON.stringify(canonical));
      const baselinePath = path.join(directory, 'data/text-candidates/review-baseline.json');
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      baseline.files['data/knowledge/canonical/hexagrams.json'] = sha256(canonicalPath);
      fs.writeFileSync(baselinePath, JSON.stringify(baseline));
      assert.throws(() => buildTextCandidates({ root: directory }), /canonical hash mismatch/i);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects duplicate text attribution instead of silently overwriting a hexagram', () => {
    const directory = fixture();
    try {
      const sourcePath = path.join(directory, 'data/hex64_full.json');
      const source = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
      source.hexagrams[1].original_text = source.hexagrams[0].original_text;
      source.hexagrams[1].modern_explanation = source.hexagrams[0].modern_explanation;
      fs.writeFileSync(sourcePath, JSON.stringify(source));
      const registryPath = path.join(directory, 'data/knowledge/source-registry.json');
      const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
      registry.sources.find(item => item.id === 'S013').sha256['data/hex64_full.json'] = sha256(sourcePath);
      fs.writeFileSync(registryPath, JSON.stringify(registry));
      const baselinePath = path.join(directory, 'data/text-candidates/review-baseline.json');
      const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      baseline.files['data/hex64_full.json'] = sha256(sourcePath);
      baseline.files['data/knowledge/source-registry.json'] = sha256(registryPath);
      fs.writeFileSync(baselinePath, JSON.stringify(baseline));
      assert.throws(() => buildTextCandidates({ root: directory }), /duplicate.*attribution/i);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('keeps candidate data out of npm and Electron packages', () => {
    const packageJson = readJson('package.json');
    assert.ok(packageJson.files.includes('!data/text-candidates/**'));
    assert.ok(packageJson.build.files.includes('!data/text-candidates/**'));
  });

  it('ships only engineering fields through runtime data exports', () => {
    const packageJson = readJson('package.json');
    const engineering = readJson('data/hex64_engineering.json');
    const source = readJson('data/hex64_full.json');
    const allowedFields = ['bin', 'name', 'pinyin', 'en', 'category', 'tags', 'weight', 'hex_font', 'yao_weights'];
    const projected = source.hexagrams.map(hexagram => Object.fromEntries(
      allowedFields.map(field => [field, hexagram[field]]),
    ));

    assert.equal(packageJson.exports['./data'], './data/hex64_engineering.json');
    assert.ok(packageJson.files.includes('!data/hex64_full.json'));
    assert.ok(packageJson.build.files.includes('!data/hex64_full.json'));
    assert.deepEqual(engineering.hexagrams, projected);
    assert.deepEqual(HEXAGRAMS, projected);
    for (const hexagram of HEXAGRAMS) {
      for (const field of ['english', 'wilhelm_judgment', 'wilhelm_image', 'wilhelm_symbolic', 'original_text', 'modern_explanation']) {
        assert.equal(Object.hasOwn(hexagram, field), false, `${hexagram.bin} must not ship ${field}`);
      }
    }
  });
});
