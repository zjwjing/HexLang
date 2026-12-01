import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import fs from 'node:fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('npm package exposes the hex64 command', () => {
  assert.deepEqual(packageJson.bin, { hex64: 'bin/hex64.js' });
});

test('both CI providers run the offline Python contract suite', () => {
  const github = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  const cnb = fs.readFileSync(path.join(root, '.cnb.yml'), 'utf8');
  assert.match(github, /npm run test:python/);
  assert.match(cnb, /python -m unittest discover -s src -p "test_\*\.py"/);
  assert.match(cnb, /python -m unittest scripts\.test_eval_tool_sft scripts\.test_python_encoder/);
});

test('electron package excludes runtime training, evaluation, and generated data', () => {
  const files = packageJson.build.files;
  for (const pattern of [
    '!data/training/**',
    '!data/evals/**',
    '!data/text-candidates/**',
    '!data/test_hex64*',
    '!data/semantic_cache.json',
    '!data/feedback.json',
    '!data/test_result_v1.jsonl',
  ]) {
    assert.ok(files.includes(pattern), `missing electron exclusion: ${pattern}`);
  }
});

test('npm package excludes training, evaluation, and generated development artifacts', () => {
  const npmCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const result = spawnSync(process.execPath, [
    npmCli, 'pack', '--dry-run', '--json', '--ignore-scripts',
  ], { cwd: root, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  const [manifest] = JSON.parse(result.stdout);
  const files = manifest.files.map((entry) => entry.path);
  assert.ok(files.includes('LICENSE'));
  assert.ok(files.includes('bin/hex64.js'));
  assert.equal(files.some((file) => /^data\/(train|test)_hex64/.test(file)), false);
  assert.equal(files.some((file) => file.startsWith('data/training/')), false);
  assert.equal(files.some((file) => file.startsWith('data/evals/')), false);
  assert.equal(files.includes('data/semantic_cache.json'), false);
  assert.equal(files.includes('data/feedback.json'), false);
  assert.equal(files.includes('data/test_result_v1.jsonl'), false);
  assert.equal(files.some((file) => file.includes('/__pycache__/')), false);
  assert.equal(files.some((file) => file.endsWith('.pyc') || file.endsWith('.bak')), false);
});
