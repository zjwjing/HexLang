import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(root, 'bin', 'hex64.js');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

function runCli(args, input) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: root,
    input,
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.ifError(result.error);
  return result;
}

const jsonCases = [
  { name: 'text encoding', args: ['--json', 'hello'] },
  { name: 'stdin encoding', args: ['--json'], input: 'hello\n' },
  { name: 'hexagram lookup', args: ['--json', '--lookup', '0'] },
  { name: 'hexagram list', args: ['--list', '--json'] },
  { name: 'cuo operation', args: ['--json', '--op', 'cuo', 'hello'] },
  { name: 'zong operation', args: ['--json', '--op', 'zong', 'hello'] },
  { name: 'bian operation without a second input', args: ['--json', '--op', 'bian', 'hello'] },
  { name: 'bian operation with a second input', args: ['--json', '--op', 'bian', 'hello', 'world'] },
  { name: 'AND operation', args: ['--json', '--op', 'AND', 'hello', 'world'] },
  { name: 'OR operation', args: ['--json', '--op', 'OR', 'hello', 'world'] },
  { name: 'XOR operation', args: ['--json', '--op', 'XOR', 'hello', 'world'] },
  { name: 'hu operation', args: ['--json', '--op', 'hu', 'hello'] },
];

describe('hex64 CLI', () => {
  for (const testCase of jsonCases) {
    it(`emits parseable JSON without stderr for ${testCase.name}`, () => {
      const result = runCli(testCase.args, testCase.input);

      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(result.stderr, '');
      assert.doesNotThrow(() => JSON.parse(result.stdout));
    });
  }

  it('prints the package version and exits successfully', () => {
    const result = runCli(['--version']);

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stdout.trim(), version);
    assert.equal(result.stderr, '');
  });

  for (const args of [['--not-a-real-flag'], ['hello', '--not-a-real-flag']]) {
    it(`rejects an unknown flag in ${args.join(' ')}`, () => {
      const result = runCli(args);

      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /unknown (?:option|flag)/i);
      assert.match(result.stderr, /--not-a-real-flag/);
    });
  }

  it('rejects malformed hexagram lookup indices', () => {
    for (const value of ['1abc', '1.5', 'NaN', '-1', '64']) {
      const result = runCli(['--json', '--lookup', value]);
      assert.notEqual(result.status, 0, value);
      assert.match(result.stderr, /index/i, value);
    }
  });

  it('rejects malformed server ports before starting a server', () => {
    for (const value of ['abc', '80x', '1.5', '-1', '65536']) {
      const result = runCli(['--server', '--port', value]);
      assert.notEqual(result.status, 0, value);
      assert.match(result.stderr, /port/i, value);
    }
  });

  it('keeps the logo in normal non-JSON output', () => {
    const result = runCli(['--lookup', '0']);

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /Hex64 Engine v1\.0/);
    assert.match(result.stdout, /Hexagram/);
  });
});
