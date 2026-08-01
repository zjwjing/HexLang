import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { DesktopCore } from './desktop-core.js';

describe('DesktopCore (Electron 应用核心逻辑)', () => {
  const core = new DesktopCore();

  describe('encode()', () => {
    it('returns hexagram info', () => {
      const r = core.encode('hello');
      assert.ok(r.hexCode);
      assert.ok(r.hexCode.name);
      assert.match(r.hexCode.bin, /^[01]{6}$/);
      assert.ok(Array.isArray(r.featureVec));
      assert.strictEqual(r.featureVec.length, 6);
      assert.ok(Array.isArray(r.controlSignal));
      assert.ok(r.compiled.js);
      assert.ok(r.compiled.py);
    });

    it('is deterministic', () => {
      assert.deepStrictEqual(core.encode('hello'), core.encode('hello'));
    });

    it('rejects empty input', () => {
      assert.throws(() => core.encode(''));
      assert.throws(() => core.encode('  '));
    });
  });

  describe('operate()', () => {
    it('computes cuo (错卦)', () => {
      const r = core.operate('cuo', 'qian');
      assert.ok(r.resultBin);
      assert.match(r.resultBin, /^[01]{6}$/);
      assert.ok(r.inputHex);
    });

    it('supports all 7 operations', () => {
      for (const op of ['cuo', 'zong', 'bian', 'hu', 'AND', 'OR', 'XOR']) {
        const r = op === 'AND' || op === 'OR' || op === 'XOR'
          ? core.operate(op, 'qian', 'kun')
          : core.operate(op, 'qian');
        assert.ok(r.resultBin, `op ${op} should return resultBin`);
      }
    });

    it('rejects unknown op', () => {
      assert.throws(() => core.operate('badop', 'qian'));
    });

    it('rejects empty primary', () => {
      assert.throws(() => core.operate('cuo', ''));
    });
  });

  describe('lookup()', () => {
    it('returns hexagram by index', () => {
      const h = core.lookup(0);
      assert.strictEqual(h.name, '坤为地');
      assert.strictEqual(h.index, 0);
    });

    it('validates index range', () => {
      assert.throws(() => core.lookup(-1));
      assert.throws(() => core.lookup(64));
      assert.throws(() => core.lookup('abc'));
    });
  });

  describe('list()', () => {
    it('returns all 64 hexagrams', () => {
      const list = core.list();
      assert.strictEqual(list.length, 64);
      assert.ok(list[0].name);
      assert.ok(list[0].bin);
    });
  });

  describe('compile()', () => {
    it('compiles to 4 languages', () => {
      const r = core.compile('qian');
      assert.ok(r.hexCode);
      for (const lang of ['js', 'py', 'rs', 'go']) {
        assert.ok(r.compiled[lang], `missing ${lang}`);
      }
    });
  });

  describe('search()', () => {
    it('finds by name keyword', () => {
      const results = core.search('水');
      assert.ok(results.length > 0);
      assert.ok(results.every(h => h.name.includes('水')));
    });

    it('finds by english keyword', () => {
      const results = core.search('decay');
      assert.ok(results.length > 0);
    });

    it('rejects empty keyword', () => {
      assert.throws(() => core.search(''));
    });
  });

  describe('stats()', () => {
    it('returns aggregate statistics', () => {
      const s = core.stats();
      assert.strictEqual(s.hexagramCount, 64);
      assert.ok(s.tagCount > 100);
      assert.ok(s.opCount > 0);
      assert.ok(s.avgWeight > 0);
      assert.ok(s.maxWeight >= s.minWeight);
      assert.ok(Object.keys(s.categoryCount).length >= 10);
    });
  });

  describe('history', () => {
    it('records and retrieves history', () => {
      core.recordHistory({ action: 'encode', input: 'a', name: 'x' });
      core.recordHistory({ action: 'test', input: 'x', name: 'y' });
      const h = core.getHistory();
      assert.ok(h.length >= 2);
      assert.strictEqual(h[0].input, 'x');
    });

    it('caps history at 50 entries', () => {
      for (let i = 0; i < 60; i++) {
        core.recordHistory({ action: 'cap', input: `i${i}`, name: '' });
      }
      assert.ok(core.getHistory().length <= 50);
    });
  });
});
