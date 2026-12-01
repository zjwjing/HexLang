import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

describe('license and source consistency', () => {
  it('package metadata points to the mixed license file', () => {
    const pkg = readJson('../package.json');
    const lock = readJson('../package-lock.json');

    assert.equal(pkg.license, 'SEE LICENSE IN LICENSE');
    assert.equal(lock.packages[''].license, pkg.license);
  });

  it('license separates MIT code from CC BY-NC semantic mappings', () => {
    const license = readFileSync(new URL('../LICENSE', import.meta.url), 'utf8');

    assert.match(license, /MIT License/);
    assert.match(license, /CC BY-NC 4\.0/);
    assert.doesNotMatch(license, /No Competing Products/i);
  });

  it('source registry reflects current licenses and registry state', () => {
    const sources = readJson('../data/_sources.json');

    assert.equal(sources._meta.license, 'MIT (code) + CC BY-NC 4.0 (engineering semantic mappings)');
    assert.equal(sources.sources['hexagrams.json'].license, 'MIT');
    assert.equal(sources.hex_tags_registry.status, 'active');
    assert.equal(sources.hex_tags_registry.license, 'CC BY-NC 4.0');
  });

  it('keeps project engineering mappings under the declared noncommercial license', () => {
    const registry = readJson('../data/knowledge/source-registry.json');
    const source = registry.sources.find(item => item.id === 'S013');

    assert.equal(source.license, 'CC BY-NC 4.0');
  });
});
