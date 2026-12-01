/**
 * 卦象演算代数门面（只读、确定性）
 *
 * 职责边界：只做确定性符号演算，不做预测、占卜、吉凶判断。
 */
import { YiJingCore } from '../yijing-core.js';
import { AlgebraError, ERROR_CODES } from './errors.js';
import { createCanonicalIndex, resolveRef } from './identity.js';
import { applyOperator } from './operators.js';
import { OperatorRegistry } from './registry.js';
import { evaluateComposition, parseExpression as parseExpressionCore } from './composition.js';
import { createOrders } from './orders.js';
import { createInvariants } from './invariants.js';
import { INVARIANT_NAMES, REPORT_SCHEMA, validateReport as validateReportCore } from './report-validate.js';

export const ALGEBRA_VERSION = '1.0.0';

export class HexagramAlgebra {
  constructor({ core = new YiJingCore(), strictData = false, emptyComposition = 'error' } = {}) {
    this.core = core;
    this.strictData = strictData === true;
    this.emptyComposition = emptyComposition;
    this.algebraVersion = ALGEBRA_VERSION;
    this.index = createCanonicalIndex(core);
    this.datasetIssues = Object.freeze([...this.index.issues]);
    if (this.strictData && this.index.issues.length) {
      throw new AlgebraError('DATA_INCONSISTENT', undefined, this.index.issues.join('; '));
    }
    this.registry = new OperatorRegistry(core, this.index);
    this.orders = createOrders({ index: this.index });
    this.invariants = createInvariants({
      registry: this.registry,
      index: this.index,
      algebraVersion: this.algebraVersion,
    });
  }

  resolveId(input) {
    return resolveRef(this.index, input);
  }

  normalizeId(input) {
    return resolveRef(this.index, input).binary;
  }

  apply(operator, input, options = {}) {
    const inputRef = resolveRef(this.index, input);
    const applied = applyOperator(this.registry, operator, inputRef.binary, options.positions);
    return Object.freeze({
      op: applied.op,
      input: inputRef,
      result: resolveRef(this.index, applied.resultBin),
      resultBin: applied.resultBin,
      positions: applied.positions,
    });
  }

  applyAll(operator, options = {}) {
    return Object.freeze(this.index.ordered.map(ref => this.apply(operator, ref.binary, options)));
  }

  catalog() {
    return this.registry.catalog();
  }

  register(spec) {
    return this.registry.register(spec);
  }

  deriveAll(input, options = {}) {
    const base = resolveRef(this.index, input);
    return Object.freeze({
      base,
      invert: this.apply('invert', base.binary).result,
      reverse: this.apply('reverse', base.binary).result,
      mutual: this.apply('mutual', base.binary).result,
      exchange: this.apply('exchange', base.binary).result,
      change: this.apply('change', base.binary, { positions: options.positions }).result,
    });
  }

  parseExpression(expression, options = {}) {
    return parseExpressionCore(expression, { empty: this.emptyComposition, ...options });
  }

  evaluate(expression, initial, options = {}) {
    return evaluateComposition(expression, initial, {
      registry: this.registry,
      index: this.index,
      emptyComposition: this.emptyComposition,
      ...options,
    });
  }

  mapOrder(request, options = {}) {
    return this.orders.mapOrder(request, options);
  }

  palaceCoordinate(input) {
    return this.orders.palaceCoordinate(input);
  }

  verify(request) {
    return this.invariants.verify(request);
  }

  validateReport(report) {
    return validateReportCore(report);
  }

  fingerprint() {
    return this.invariants.fingerprint();
  }
}

const defaultAlgebra = new HexagramAlgebra();

export const apply = (operator, input, options) => defaultAlgebra.apply(operator, input, options);
export const applyAll = (operator, options) => defaultAlgebra.applyAll(operator, options);
export const resolveId = input => defaultAlgebra.resolveId(input);
export const catalog = () => defaultAlgebra.catalog();
export const register = spec => defaultAlgebra.register(spec);
export const deriveAll = (input, options) => defaultAlgebra.deriveAll(input, options);
export const parseExpression = (expression, options) => defaultAlgebra.parseExpression(expression, options);
export const evaluate = (expression, initial, options) => defaultAlgebra.evaluate(expression, initial, options);
export const mapOrder = (request, options) => defaultAlgebra.mapOrder(request, options);
export const palaceCoordinate = input => defaultAlgebra.palaceCoordinate(input);
export const verify = request => defaultAlgebra.verify(request);
export const validateReport = report => defaultAlgebra.validateReport(report);
export const fingerprint = () => defaultAlgebra.fingerprint();

export { AlgebraError, ERROR_CODES, INVARIANT_NAMES, REPORT_SCHEMA };