import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TaiXuanEncoder } from './taixuan.js';

describe('TaiXuanEncoder', () => {
  const encoder = new TaiXuanEncoder();

  describe('encodeShou()', () => {
    it('returns deterministic results', () => {
      const r1 = encoder.encodeShou('hello');
      const r2 = encoder.encodeShou('hello');
      assert.equal(r1.shouIdx, r2.shouIdx);
      assert.equal(r1.ternaryStr, r2.ternaryStr);
    });

    it('shouIdx is in range 0-80', () => {
      for (let i = 0; i < 100; i++) {
        const r = encoder.encodeShou(`test_${i}`);
        assert.ok(r.shouIdx >= 0 && r.shouIdx <= 80, `shouIdx ${r.shouIdx} out of range`);
      }
    });

    it('ternaryStr is 4 digits, each 0-2', () => {
      const r = encoder.encodeShou('hello');
      assert.equal(r.ternaryStr.length, 4);
      for (const c of r.ternaryStr) {
        assert.ok(['0', '1', '2'].includes(c), `Invalid ternary digit: ${c}`);
      }
    });

    it('states are valid (yang/yin/cou)', () => {
      const r = encoder.encodeShou('hello');
      assert.equal(r.states.length, 4);
      for (const s of r.states) {
        assert.ok(['yang', 'yin', 'cou'].includes(s), `Invalid state: ${s}`);
      }
    });

    it('vector values are 0/0.5/1.0', () => {
      const r = encoder.encodeShou('hello');
      assert.equal(r.vector.length, 4);
      for (const v of r.vector) {
        assert.ok([0, 0.5, 1].includes(v), `Invalid vector value: ${v}`);
      }
    });

    it('different inputs produce different results', () => {
      const r1 = encoder.encodeShou('hello');
      const r2 = encoder.encodeShou('world');
      assert.notEqual(r1.shouIdx, r2.shouIdx);
    });

    it('has correct mode field', () => {
      const r = encoder.encodeShou('hello');
      assert.equal(r.mode, 'taixuan_shou');
    });
  });

  describe('encodeZan()', () => {
    it('returns deterministic results', () => {
      const r1 = encoder.encodeZan('hello');
      const r2 = encoder.encodeZan('hello');
      assert.equal(r1.zanIdx, r2.zanIdx);
      assert.equal(r1.ternaryStr, r2.ternaryStr);
    });

    it('zanIdx is in range 0-728', () => {
      for (let i = 0; i < 100; i++) {
        const r = encoder.encodeZan(`test_${i}`);
        assert.ok(r.zanIdx >= 0 && r.zanIdx <= 728, `zanIdx ${r.zanIdx} out of range`);
      }
    });

    it('ternaryStr is 6 digits, each 0-2', () => {
      const r = encoder.encodeZan('hello');
      assert.equal(r.ternaryStr.length, 6);
      for (const c of r.ternaryStr) {
        assert.ok(['0', '1', '2'].includes(c), `Invalid ternary digit: ${c}`);
      }
    });

    it('states are valid (yang/yin/cou)', () => {
      const r = encoder.encodeZan('hello');
      assert.equal(r.states.length, 6);
      for (const s of r.states) {
        assert.ok(['yang', 'yin', 'cou'].includes(s), `Invalid state: ${s}`);
      }
    });

    it('vector values are 0/0.5/1.0', () => {
      const r = encoder.encodeZan('hello');
      assert.equal(r.vector.length, 6);
      for (const v of r.vector) {
        assert.ok([0, 0.5, 1].includes(v), `Invalid vector value: ${v}`);
      }
    });

    it('has correct mode field', () => {
      const r = encoder.encodeZan('hello');
      assert.equal(r.mode, 'taixuan_zan');
    });
  });
});
