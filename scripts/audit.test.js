import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('audit exits nonzero when a quality check fails', () => {
  const fixture = path.join(tmpdir(), `hexlang-audit-${process.pid}-${Date.now()}`);
  for (const directory of ['bin', 'src', 'examples', 'electron']) {
    cpSync(path.join(root, directory), path.join(fixture, directory), { recursive: true });
  }
  mkdirSync(path.join(fixture, 'data'));
  for (const file of ['hex64_engineering.json', 'hexagrams.json']) {
    cpSync(path.join(root, 'data', file), path.join(fixture, 'data', file));
  }
  const dataPath = path.join(fixture, 'data', 'hex64_engineering.json');
  const data = JSON.parse(readFileSync(dataPath, 'utf8'));
  data.hexagrams[0].tags = [];
  writeFileSync(dataPath, JSON.stringify(data));

  const result = spawnSync(process.execPath, [path.join(fixture, 'bin', 'audit.mjs')], {
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stdout, /发现 [1-9]\d* 个问题/, result.stderr);
});
