/**
 * 卦序映射：先天序 / 文王序 / 八宫序 三序互转与往返自洽
 *
 * - 先天序：parseInt(binary, 2)，取值 0–63
 * - 文王序：canonical king_wen，取值 1–64
 * - 八宫序：canonical palace + palace_generation，position 0–7
 */
import { fail } from './errors.js';
import { resolveRef } from './identity.js';

export const ORDER_NAMES = Object.freeze(['xiantian', 'king_wen', 'palace']);
export const PALACE_GENERATIONS = Object.freeze(['本宫', '1世', '2世', '3世', '4世', '5世', '游魂', '归魂']);

function assertOrderName(order) {
  if (!ORDER_NAMES.includes(order)) fail('UNKNOWN_ORDER');
  return order;
}

export function palaceCoordinateOf(ref) {
  const position = PALACE_GENERATIONS.indexOf(ref.palaceGeneration);
  if (position < 0) fail('DATA_MISSING', ref.binary);
  return Object.freeze({
    palace: ref.palace,
    position,
    generation: ref.palaceGeneration,
    shi: ref.shi,
    ying: ref.ying,
  });
}

export function orderValueOf(ref, order) {
  assertOrderName(order);
  if (order === 'xiantian') return ref.xiantian;
  if (order === 'king_wen') return ref.kingWen;
  return palaceCoordinateOf(ref);
}

function assertInteger(value, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value)) fail('INVALID_HEXAGRAM_ID');
  if (value < min || value > max) fail('ID_OUT_OF_RANGE');
  return value;
}

export function createOrders({ index }) {
  const palaceLookup = new Map();
  for (const ref of index.ordered) {
    palaceLookup.set(`${ref.palace}:${ref.palaceGeneration}`, ref);
  }

  function refOfOrderValue(order, value) {
    assertOrderName(order);
    if (order === 'xiantian') {
      assertInteger(value, 0, 63);
      const ref = index.refByXiantian.get(value);
      if (!ref) fail('DATA_MISSING');
      return ref;
    }
    if (order === 'king_wen') {
      assertInteger(value, 1, 64);
      const ref = index.refByKingWen.get(value);
      if (!ref) fail('DATA_MISSING');
      return ref;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_HEXAGRAM_ID');
    if (typeof value.palace !== 'string' || value.palace === '') fail('INVALID_HEXAGRAM_ID');
    const generation = typeof value.generation === 'string' ? value.generation : null;
    if (!generation) fail('INVALID_HEXAGRAM_ID');
    const ref = palaceLookup.get(`${value.palace}:${generation}`);
    if (!ref) fail('DATA_MISSING');
    return ref;
  }

  function mapOrder(request, options = {}) {
    if (!request || typeof request !== 'object') fail('UNKNOWN_ORDER');
    const source = assertOrderName(request.source);
    const target = assertOrderName(request.target);
    const ref = resolveRef(index, request.input);

    const sourceValue = orderValueOf(ref, source);
    const output = orderValueOf(ref, target);

    const roundTripRef = refOfOrderValue(target, output);
    const roundTripValue = orderValueOf(roundTripRef, source);
    const consistent = JSON.stringify(roundTripValue) === JSON.stringify(sourceValue);

    if (!consistent && options.strictMapping === true) fail('MAPPING_INCONSISTENT');

    return Object.freeze({
      source,
      target,
      input: ref,
      output,
      consistent,
      mismatch: consistent
        ? null
        : `expected=${JSON.stringify(sourceValue)}, actual=${JSON.stringify(roundTripValue)}`,
    });
  }

  return {
    mapOrder,
    palaceCoordinate(input) {
      return palaceCoordinateOf(resolveRef(index, input));
    },
  };
}