import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { YuanHuiEncoder } from './yuanhui.js';

describe('YuanHuiEncoder', () => {
  const encoder = new YuanHuiEncoder();

  describe('encode()', () => {
    it('returns deterministic results for same timestamp', () => {
      const r1 = encoder.encode(1000000);
      const r2 = encoder.encode(1000000);
      assert.equal(r1.yuan, r2.yuan);
      assert.equal(r1.hui, r2.hui);
      assert.equal(r1.yun, r2.yun);
      assert.equal(r1.shi, r2.shi);
    });

    it('yuan is in range 0-11', () => {
      for (let i = 0; i < 100; i++) {
        const r = encoder.encode(i * 1000000);
        assert.ok(r.yuan >= 0 && r.yuan <= 11, `yuan ${r.yuan} out of range`);
      }
    });

    it('hui is in range 0-29', () => {
      for (let i = 0; i < 100; i++) {
        const r = encoder.encode(i * 100000);
        assert.ok(r.hui >= 0 && r.hui <= 29, `hui ${r.hui} out of range`);
      }
    });

    it('yun is in range 0-11', () => {
      for (let i = 0; i < 100; i++) {
        const r = encoder.encode(i * 10000);
        assert.ok(r.yun >= 0 && r.yun <= 11, `yun ${r.yun} out of range`);
      }
    });

    it('shi is in range 0-29', () => {
      for (let i = 0; i < 100; i++) {
        const r = encoder.encode(i * 1000);
        assert.ok(r.shi >= 0 && r.shi <= 29, `shi ${r.shi} out of range`);
      }
    });

    it('vector has 4 elements, each between 0 and 1', () => {
      const r = encoder.encode(1000000);
      assert.equal(r.vector.length, 4);
      for (const v of r.vector) {
        assert.ok(v >= 0 && v <= 1, `vector value ${v} out of range`);
      }
    });

    it('uses provided timestamp', () => {
      const r = encoder.encode(1234567890);
      assert.equal(r.timestamp, 1234567890);
    });

    it('has correct mode field', () => {
      const r = encoder.encode(1000000);
      assert.equal(r.mode, 'yuanhui');
    });

    it('different timestamps produce different results', () => {
      const a = encoder.encode(0);
      const b = encoder.encode(999999999);
      const allSame = a.yuan === b.yuan && a.hui === b.hui && a.yun === b.yun && a.shi === b.shi;
      assert.ok(!allSame);
    });

    it('defaults to current time when no arg', () => {
      const r = encoder.encode();
      assert.ok(typeof r.timestamp === 'number');
      assert.ok(r.timestamp > 0);
    });
  });
});
