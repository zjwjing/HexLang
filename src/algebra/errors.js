/**
 * 卦象演算代数错误模型（纯确定性，无 I/O）
 *
 * 与 computation.js 的 ComputationError 同构：只携带 code/message/hint，
 * toResponse() 永不暴露 stack、文件路径或内部调用链。
 */

export const ERROR_CODES = Object.freeze({
  INVALID_HEXAGRAM_ID: 'INVALID_HEXAGRAM_ID',
  ID_OUT_OF_RANGE: 'ID_OUT_OF_RANGE',
  DATA_MISSING: 'DATA_MISSING',
  UNKNOWN_OPERATOR: 'UNKNOWN_OPERATOR',
  PREDICTIVE_OPERATOR_REJECTED: 'PREDICTIVE_OPERATOR_REJECTED',
  POSITIONS_REQUIRED: 'POSITIONS_REQUIRED',
  POSITION_OUT_OF_RANGE: 'POSITION_OUT_OF_RANGE',
  POSITIONS_NOT_ARRAY: 'POSITIONS_NOT_ARRAY',
  EXPRESSION_TOO_LONG: 'EXPRESSION_TOO_LONG',
  EXPRESSION_TOO_MANY_STEPS: 'EXPRESSION_TOO_MANY_STEPS',
  EMPTY_COMPOSITION: 'EMPTY_COMPOSITION',
  INVALID_EXPRESSION: 'INVALID_EXPRESSION',
  UNKNOWN_ORDER: 'UNKNOWN_ORDER',
  MAPPING_INCONSISTENT: 'MAPPING_INCONSISTENT',
  EMPTY_SCOPE: 'EMPTY_SCOPE',
  UNKNOWN_INVARIANT: 'UNKNOWN_INVARIANT',
  CLOSURE_VIOLATION: 'CLOSURE_VIOLATION',
  DATA_INCONSISTENT: 'DATA_INCONSISTENT',
  INVALID_OPERATOR: 'INVALID_OPERATOR',
});

const MESSAGES = Object.freeze({
  INVALID_HEXAGRAM_ID: '卦象标识格式非法（需 6 位二进制、1–64 文王序或 0–63 先天序）',
  ID_OUT_OF_RANGE: '卦象标识越界（文王序 1–64，先天序 0–63）',
  DATA_MISSING: '卦象数据缺项，无法解析',
  UNKNOWN_OPERATOR: '未知算子（不在白名单内）',
  PREDICTIVE_OPERATOR_REJECTED: '本组件只做确定性符号演算，不接受该类算子',
  POSITIONS_REQUIRED: '该算子需要 1–6 的爻位集合',
  POSITION_OUT_OF_RANGE: '爻位必须在 1–6 之间的整数',
  POSITIONS_NOT_ARRAY: '爻位参数必须是数组',
  EXPRESSION_TOO_LONG: '组合表达式超过 512 字符上限',
  EXPRESSION_TOO_MANY_STEPS: '组合表达式超过 256 步上限',
  EMPTY_COMPOSITION: '空组合不被接受（可配置为恒等）',
  INVALID_EXPRESSION: '组合表达式含空记号或非法分隔',
  UNKNOWN_ORDER: '未知卦序类型（支持 xiantian / king_wen / palace）',
  MAPPING_INCONSISTENT: '卦序映射往返不自洽',
  EMPTY_SCOPE: '验证范围不能为空',
  UNKNOWN_INVARIANT: '未知不变量名称',
  CLOSURE_VIOLATION: '算子结果不在 64 卦集合内',
  DATA_INCONSISTENT: '数据自检不通过',
  INVALID_OPERATOR: '算子定义非法（apply 必须返回 6 位二进制）',
});

export class AlgebraError extends Error {
  constructor(code, message = MESSAGES[code], hint) {
    super(message ?? '卦象演算失败');
    this.name = 'AlgebraError';
    this.code = code;
    if (hint !== undefined) this.hint = hint;
  }

  toResponse() {
    const response = { code: this.code, message: this.message };
    if (this.hint !== undefined) response.hint = this.hint;
    return Object.freeze(response);
  }

  static get codes() {
    return ERROR_CODES;
  }
}

export function fail(code, hint) {
  throw new AlgebraError(code, MESSAGES[code], hint);
}

export function errorMessage(code) {
  return MESSAGES[code];
}