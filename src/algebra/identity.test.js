import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { YiJingCore } from '../yijing-core.js';
import { AlgebraError, ERROR_CODES } from './errors.js';
import { createCanonicalIndex, normalizeRef, resolveRef } from './identity.js';

const core = new YiJingCore();
const index = createCanonicalIndex(core);

function codeOf(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof AlgebraError, `expected AlgebraError, got ${error?.name}`);
    return error.code;
  }
  throw new Error('expected a thrown AlgebraError');
}

describe('canonical index', () => {
  it('builds 64 unique binary/king_wen/xiantian entries', () => {
    assert.equal(index.size, 64);
    assert.deepEqual(index.issues, []);
    assert.equal(new Set(index.ordered.map(ref => ref.binary)).size, 64);
    assert.equal(new Set(index.ordered.map(ref => ref.kingWen)).size, 64);
    for (let i = 0; i < 64; i += 1) {
      assert.equal(index.ordered[i].xiantian, parseInt(index.ordered[i].binary, 2));
    }
    assert.match(index.datasetSha256, /^[a-f0-9]{64}$/);
  });
});

describe('resolveId three-state input', () => {
  it('resolves binary, king_wen and xiantian consistently', () => {
    const qian = resolveRef(index, '111111');
    assert.equal(qian.kingWen, 1);
    assert.equal(qian.xiantian, 63);
    assert.equal(qian.name, '乾');

    const kun = resolveRef(index, { kind: 'xiantian', value: 0 });
    assert.equal(kun.name, '坤');
    assert.equal(kun.kingWen, 2);
    assert.equal(kun.binary, '000000');

    const viaNumber = resolveRef(index, 2);
    assert.equal(viaNumber.binary, '000000');
    assert.equal(viaNumber.name, '坤');

    const viaExplicit = resolveRef(index, { kind: 'king_wen', value: 1 });
    assert.equal(viaExplicit.binary, '111111');
  });

  it('treats bare numbers as king_wen order by default', () => {
    for (let n = 1; n <= 64; n += 1) {
      assert.equal(resolveRef(index, n).kingWen, n);
    }
    assert.equal(normalizeRef(index, 63), index.refByKingWen.get(63).binary);
  });

  it('round-trips all three orders for all 64 hexagrams', () => {
    for (const ref of index.ordered) {
      assert.equal(resolveRef(index, ref.binary).kingWen, ref.kingWen);
      assert.equal(resolveRef(index, { kind: 'king_wen', value: ref.kingWen }).binary, ref.binary);
      assert.equal(resolveRef(index, { kind: 'xiantian', value: ref.xiantian }).binary, ref.binary);
    }
  });

  it('returns frozen HexRef objects aligned with canonical records', () => {
    const ref = resolveRef(index, '111111');
    assert.ok(Object.isFrozen(ref));
    assert.ok(Object.isFrozen(ref.record));
    assert.equal(ref.binary, ref.record.binary);
    assert.equal(ref.kingWen, ref.record.king_wen);
    assert.equal(ref.name, ref.record.name);
    assert.equal(ref.lower, ref.record.lower);
    assert.equal(ref.upper, ref.record.upper);
    assert.equal(ref.palace, ref.record.palace);
    assert.equal(ref.fullName, ref.record.full_name);
    assert.equal(ref.palaceGeneration, ref.record.palace_generation);
    assert.equal(ref.shi, ref.record.shi_yao);
    assert.equal(ref.ying, ref.record.ying_yao);

    assert.throws(() => {
      'use strict';
      ref.binary = '000000';
    }, TypeError);
    assert.equal(index.byBinary.get('111111').binary, '111111');
  });

  it('maps malformed input to INVALID_HEXAGRAM_ID', () => {
    const invalid = [
      () => resolveRef(index, '11111'),
      () => resolveRef(index, '1111111'),
      () => resolveRef(index, '111112'),
      () => resolveRef(index, null),
      () => resolveRef(index, undefined),
      () => resolveRef(index, ''),
      () => resolveRef(index, 1.5),
      () => resolveRef(index, { value: 1 }),
      () => resolveRef(index, { kind: 'binary', value: 1 }),
      () => resolveRef(index, { kind: 'unknown', value: 1 }),
      () => resolveRef(index, []),
      () => resolveRef(index, true),
    ];
    for (const fn of invalid) assert.equal(codeOf(fn), ERROR_CODES.INVALID_HEXAGRAM_ID);
  });

  it('maps out-of-range ids to ID_OUT_OF_RANGE', () => {
    const outOfRange = [
      () => resolveRef(index, 0),
      () => resolveRef(index, 65),
      () => resolveRef(index, -1),
      () => resolveRef(index, { kind: 'king_wen', value: 0 }),
      () => resolveRef(index, { kind: 'king_wen', value: 65 }),
      () => resolveRef(index, { kind: 'xiantian', value: -1 }),
      () => resolveRef(index, { kind: 'xiantian', value: 64 }),
    ];
    for (const fn of outOfRange) assert.equal(codeOf(fn), ERROR_CODES.ID_OUT_OF_RANGE);
  });

  it('maps missing canonical entries to DATA_MISSING', () => {
    const trimmed = createCanonicalIndex({
      data: { hexagrams: core.data.hexagrams.filter(hexagram => hexagram.binary !== '111111') },
    });
    assert.equal(codeOf(() => resolveRef(trimmed, '111111')), ERROR_CODES.DATA_MISSING);
    assert.equal(codeOf(() => resolveRef(trimmed, 1)), ERROR_CODES.DATA_MISSING);
    assert.ok(trimmed.issues.length > 0);
    assert.equal(trimmed.issues.some(issue => issue.includes('missing xiantian index: 63')), true);
  });
});

describe('AlgebraError response contract', () => {
  it('freezes the 19 error codes and never leaks stack or paths', () => {
    assert.equal(Object.keys(ERROR_CODES).length, 19);
    assert.ok(Object.isFrozen(ERROR_CODES));

    const error = new AlgebraError(ERROR_CODES.POSITION_OUT_OF_RANGE);
    const response = error.toResponse();
    assert.deepEqual(Object.keys(response), ['code', 'message']);
    assert.equal(response.code, 'POSITION_OUT_OF_RANGE');
    assert.equal(Object.hasOwn(response, 'stack'), false);
    assert.equal(JSON.stringify(response).includes('algebra'), false);

    const hinted = new AlgebraError(ERROR_CODES.CLOSURE_VIOLATION, undefined, '010101');
    assert.equal(hinted.toResponse().hint, '010101');
    assert.equal(Object.hasOwn(hinted.toResponse(), 'stack'), false);
  });
});