import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_CODES } from './errors.js';
import { HexagramAlgebra } from './index.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../..');
const sources = fs.readdirSync(dir)
  .filter(name => name.endsWith('.js') && !name.endsWith('.test.js'))
  .map(name => ({ name, text: fs.readFileSync(path.join(dir, name), 'utf8') }));

const FORBIDDEN_CODE = [
  { label: 'Math.random', pattern: /Math\.random/ },
  { label: 'Date.now', pattern: /Date\.now/ },
  { label: 'new Date(', pattern: /new Date\(/ },
  { label: 'fetch(', pattern: /\bfetch\(/ },
  { label: 'fs write', pattern: /fs\.(?:writeFile|appendFile|mkdir|rm|unlink|rename|createWriteStream)/ },
];

const FORBIDDEN_WORDS = ['吉', '凶', '预测', '运势'];

describe('static determinism constraints', () => {
  it('never uses randomness, wall clock, network or file writes', () => {
    for (const { name, text } of sources) {
      for (const { label, pattern } of FORBIDDEN_CODE) {
        assert.equal(pattern.test(text), false, `${name} must not contain ${label}`);
      }
    }
  });

  it('never emits divination or prediction vocabulary', () => {
    const report = new HexagramAlgebra().verify({ scope: { kind: 'all' } });
    const surfaces = [
      JSON.stringify(report),
      JSON.stringify(ERROR_CODES),
      JSON.stringify(Object.values(ERROR_CODES).map(code => new Error(code).message)),
    ];
    for (const surface of surfaces) {
      for (const word of FORBIDDEN_WORDS) {
        assert.equal(surface.includes(word), false, `forbidden word in output: ${word}`);
      }
    }
  });

  it('keeps module sources free of stack-bearing error responses', () => {
    for (const { name, text } of sources) {
      assert.equal(/toResponse\s*\([^)]*\)\s*{[\s\S]*stack/.test(text), false, `${name} must not expose stack`);
    }
  });
});

describe('test suite integration', () => {
  it('is covered by the npm test glob without touching legacy paths', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.match(pkg.scripts.test, /src\/\*\*\/\*\.test\.js/);
    assert.match(pkg.scripts.test, /\bsrc\/\*\.test\.js\b/);
    assert.match(pkg.scripts.test, /\bexamples\/\*\.test\.js\b/);
    assert.match(pkg.scripts.test, /\bscripts\/\*\.test\.js\b/);
    assert.ok(fs.existsSync(path.join(dir, 'index.test.js')));
  });
});