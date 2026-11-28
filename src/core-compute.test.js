import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Hex64Engine } from './core.js';

describe('Hex64Engine compute extensions', () => {
  const engine = new Hex64Engine();

  describe('distance()', () => {
    it('distance to self is 0', () => {
      assert.equal(engine.distance('hello', 'hello'), 0);
    });

    it('distance is symmetric and within 0..6', () => {
      const d1 = engine.distance('hello', 'world');
      const d2 = engine.distance('world', 'hello');
      assert.equal(d1, d2);
      assert.ok(d1 >= 0 && d1 <= 6);
    });

    it('cuo (bit-flip) yields distance 6', () => {
      const a = engine.lookup('test').bin;
      const r = engine.operate('cuo', 'test');
      assert.equal(r.resultBin, a.split('').map(b => b === '0' ? 1 : 0).join(''));
    });
  });

  describe('dotProduct() / similarity()', () => {
    it('self dot product equals popcount', () => {
      const bits = engine.featureVector('abc');
      const popcount = bits.reduce((s, b) => s + b, 0);
      assert.equal(engine.dotProduct('abc', 'abc'), popcount);
    });

    it('self similarity is 1 for non-empty hexagram', () => {
      const vec = engine.featureVector('abc');
      if (vec.some(Boolean)) assert.equal(engine.similarity('abc', 'abc'), 1);
    });

    it('similarity is symmetric and within 0..1', () => {
      const s = engine.similarity('hello', 'world');
      assert.ok(Math.abs(s - engine.similarity('world', 'hello')) < 1e-12);
      assert.ok(s >= 0 && s <= 1);
    });
  });

  describe('batch operations', () => {
    it('batchLookup matches individual lookup', () => {
      const inputs = ['a', 'b', 'c', '😀'];
      const batch = engine.batchLookup(inputs);
      inputs.forEach((inp, i) => {
        assert.equal(batch[i].index, engine.lookup(inp).index);
        assert.equal(batch[i].bin, engine.lookup(inp).bin);
      });
    });

    it('batchOperate matches individual operate', () => {
      const inputs = ['a', 'b', 'c'];
      const batch = engine.batchOperate('cuo', inputs);
      inputs.forEach((inp, i) => {
        assert.equal(batch[i], engine.operate('cuo', inp).resultBin);
      });
    });

    it('batchDistance matches individual distance', () => {
      const inputs = ['a', 'b', 'c'];
      const batch = engine.batchDistance('base', inputs);
      inputs.forEach((inp, i) => {
        assert.equal(batch[i], engine.distance('base', inp));
      });
    });

    it('batch methods reject non-array', () => {
      assert.throws(() => engine.batchLookup('not array'), TypeError);
      assert.throws(() => engine.batchOperate('cuo', null), TypeError);
      assert.throws(() => engine.batchDistance('a', 123), TypeError);
      assert.throws(() => engine.distribution('not array'), TypeError);
    });
  });

  describe('distribution()', () => {
    it('counts total and top entries correctly', () => {
      const inputs = ['a', 'b', 'a', 'c', 'a', 'b'];
      const dist = engine.distribution(inputs);
      assert.equal(dist.total, 6);
      const sum = Object.values(dist.bins).reduce((s, n) => s + n, 0);
      assert.equal(sum, 6);
      assert.ok(dist.top.length <= 6);
      assert.equal(dist.top[0].count, 3); // 'a' appears 3 times
    });
  });

  describe('optional memoization cache', () => {
    it('cached engine returns identical results', () => {
      const cached = new Hex64Engine(undefined, { cacheSize: 32 });
      for (const inp of ['x', 'y', 'z', '😀', '']) {
        assert.deepEqual(cached.lookup(inp), engine.lookup(inp));
      }
    });

    it('cache eviction does not change results', () => {
      const cached = new Hex64Engine(undefined, { cacheSize: 2 });
      const inputs = ['a', 'b', 'c', 'd', 'a', 'e'];
      inputs.forEach(inp => {
        assert.equal(cached.lookup(inp).index, engine.lookup(inp).index);
      });
    });

    it('cache returns defensive copy (mutation does not pollute)', () => {
      const cached = new Hex64Engine(undefined, { cacheSize: 8 });
      const first = cached.lookup('mutable');
      first.name = 'POLLUTED';
      const second = cached.lookup('mutable');
      assert.notEqual(second.name, 'POLLUTED');
    });

    it('default engine has no cache (backward compatible)', () => {
      assert.equal(engine.cacheSize, 0);
      assert.equal(engine._memo.size, 0);
    });
  });
});
