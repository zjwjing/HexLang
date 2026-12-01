/**
 * 卦象演算代数类型声明
 *
 * 语义：只读的确定性符号演算；不做预测、占卜、吉凶判断。
 */

export type AlgebraErrorCode =
  | 'INVALID_HEXAGRAM_ID'
  | 'ID_OUT_OF_RANGE'
  | 'DATA_MISSING'
  | 'UNKNOWN_OPERATOR'
  | 'PREDICTIVE_OPERATOR_REJECTED'
  | 'POSITIONS_REQUIRED'
  | 'POSITION_OUT_OF_RANGE'
  | 'POSITIONS_NOT_ARRAY'
  | 'EXPRESSION_TOO_LONG'
  | 'EXPRESSION_TOO_MANY_STEPS'
  | 'EMPTY_COMPOSITION'
  | 'INVALID_EXPRESSION'
  | 'UNKNOWN_ORDER'
  | 'MAPPING_INCONSISTENT'
  | 'EMPTY_SCOPE'
  | 'UNKNOWN_INVARIANT'
  | 'CLOSURE_VIOLATION'
  | 'DATA_INCONSISTENT'
  | 'INVALID_OPERATOR';

export interface AlgebraErrorResponse {
  readonly code: AlgebraErrorCode;
  readonly message: string;
  readonly hint?: string;
}

export declare class AlgebraError extends Error {
  readonly name: 'AlgebraError';
  readonly code: AlgebraErrorCode;
  readonly hint?: string;
  constructor(code: AlgebraErrorCode, message?: string, hint?: string);
  toResponse(): AlgebraErrorResponse;
  static readonly codes: Readonly<Record<AlgebraErrorCode, AlgebraErrorCode>>;
}

export type HexagramIdInput =
  | string
  | number
  | { readonly kind: 'binary'; readonly value: string }
  | { readonly kind: 'king_wen'; readonly value: number }
  | { readonly kind: 'xiantian'; readonly value: number };

export interface HexagramRecord {
  readonly id: string;
  readonly king_wen: number;
  readonly binary: string;
  readonly name: string;
  readonly full_name: string;
  readonly lower: string;
  readonly upper: string;
  readonly palace: string;
  readonly palace_generation: string;
  readonly shi_yao: number;
  readonly ying_yao: number;
  readonly source_ids: readonly string[];
}

export interface HexRef {
  readonly index: number;
  readonly binary: string;
  readonly kingWen: number;
  readonly xiantian: number;
  readonly name: string;
  readonly fullName: string;
  readonly lower: string;
  readonly upper: string;
  readonly palace: string;
  readonly palaceGeneration: string;
  readonly shi: number;
  readonly ying: number;
  readonly record: HexagramRecord;
}

export interface OperatorSpec {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly arity: 1 | 2;
  readonly isInvolution: boolean;
  readonly requiresPositions: boolean;
  readonly domain: 'hex64';
  readonly codomain: 'hex64';
}

export interface OperatorDefinition {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly arity?: 1 | 2;
  readonly isInvolution?: boolean;
  readonly requiresPositions?: boolean;
  readonly apply: (binary: string, positions?: readonly number[]) => string;
}

export interface StepResult {
  readonly op: string;
  readonly input: HexRef;
  readonly result: HexRef;
  readonly resultBin: string;
  readonly positions: readonly number[] | null;
}

export interface DerivedView {
  readonly base: HexRef;
  readonly invert: HexRef;
  readonly reverse: HexRef;
  readonly mutual: HexRef;
  readonly exchange: HexRef;
  readonly change: HexRef;
}

export interface OperatorStep {
  readonly op: string;
  readonly positions: readonly number[] | null;
}

export interface CompositionResult {
  readonly final: HexRef;
  readonly trace: readonly HexRef[];
  readonly steps: number;
  readonly normalized: readonly string[];
}

export type OrderName = 'xiantian' | 'king_wen' | 'palace';

export interface PalaceCoordinate {
  readonly palace: string;
  readonly position: number;
  readonly generation: string;
  readonly shi: number;
  readonly ying: number;
}

export type OrderValue = number | PalaceCoordinate;

export interface OrderMappingRequest {
  readonly source: OrderName;
  readonly target: OrderName;
  readonly input: HexagramIdInput;
}

export interface OrderMappingResult {
  readonly source: OrderName;
  readonly target: OrderName;
  readonly input: HexRef;
  readonly output: OrderValue;
  readonly consistent: boolean;
  readonly mismatch: string | null;
}

export type InvariantName =
  | 'closure'
  | 'involution'
  | 'commutativity'
  | 'group'
  | 'mutual-convergence'
  | 'change-cancellation'
  | 'data-consistency';

export type Scope =
  | { readonly kind: 'all' }
  | { readonly kind: 'single'; readonly input: HexagramIdInput }
  | { readonly kind: 'set'; readonly inputs: readonly HexagramIdInput[] };

export interface Counterexample {
  readonly invariant: string;
  readonly operator: string | null;
  readonly hexagram: string;
  readonly path: readonly string[];
  readonly expected: string;
  readonly actual: string;
}

export interface InvariantResult {
  readonly name: InvariantName;
  readonly passed: boolean;
  readonly passRate: number;
  readonly checked: number;
  readonly failed: number;
  readonly counterexamples: readonly Counterexample[];
}

export interface ReportSummary {
  readonly total: number;
  readonly pass: number;
  readonly fail: number;
}

export interface InvariantReport {
  readonly schema: 'hexlang.hexagram-invariant-report/1.0';
  readonly scope: 'all' | 'single' | 'set';
  readonly datasetSha256: string;
  readonly results: readonly InvariantResult[];
  readonly summary: ReportSummary;
  readonly counterexamples: readonly Counterexample[];
}

export interface Fingerprint {
  readonly datasetSha256: string;
  readonly tableVersion: number;
  readonly algebraVersion: string;
}

export interface AlgebraOptions {
  readonly strictData?: boolean;
  readonly emptyComposition?: 'error' | 'identity';
  readonly core?: unknown;
}

export declare class HexagramAlgebra {
  readonly algebraVersion: string;
  readonly datasetIssues: readonly string[];
  readonly strictData: boolean;
  constructor(options?: AlgebraOptions);
  resolveId(input: HexagramIdInput): HexRef;
  normalizeId(input: HexagramIdInput): string;
  apply(operator: string, input: HexagramIdInput, options?: { readonly positions?: readonly number[] }): StepResult;
  applyAll(operator: string, options?: { readonly positions?: readonly number[] }): readonly StepResult[];
  catalog(): readonly OperatorSpec[];
  register(spec: OperatorDefinition): OperatorSpec;
  deriveAll(input: HexagramIdInput, options?: { readonly positions?: readonly number[] }): DerivedView;
  parseExpression(expression: string | readonly (string | OperatorStep)[], options?: { readonly separators?: readonly string[]; readonly empty?: 'error' | 'identity' }): readonly OperatorStep[];
  evaluate(expression: string | readonly (string | OperatorStep)[], initial: HexagramIdInput, options?: Record<string, never>): CompositionResult;
  mapOrder(request: OrderMappingRequest, options?: { readonly strictMapping?: boolean }): OrderMappingResult;
  palaceCoordinate(input: HexagramIdInput): PalaceCoordinate;
  verify(request: { readonly scope: Scope; readonly invariants?: readonly InvariantName[] }): InvariantReport;
  validateReport(report: InvariantReport): readonly string[];
  fingerprint(): Fingerprint;
}

export declare const ALGEBRA_VERSION: string;
export declare const REPORT_SCHEMA: 'hexlang.hexagram-invariant-report/1.0';
export declare const INVARIANT_NAMES: readonly InvariantName[];

export declare function apply(operator: string, input: HexagramIdInput, options?: { readonly positions?: readonly number[] }): StepResult;
export declare function applyAll(operator: string, options?: { readonly positions?: readonly number[] }): readonly StepResult[];
export declare function resolveId(input: HexagramIdInput): HexRef;
export declare function catalog(): readonly OperatorSpec[];
export declare function register(spec: OperatorDefinition): OperatorSpec;
export declare function deriveAll(input: HexagramIdInput, options?: { readonly positions?: readonly number[] }): DerivedView;
export declare function parseExpression(expression: string | readonly (string | OperatorStep)[], options?: { readonly separators?: readonly string[]; readonly empty?: 'error' | 'identity' }): readonly OperatorStep[];
export declare function evaluate(expression: string | readonly (string | OperatorStep)[], initial: HexagramIdInput, options?: Record<string, never>): CompositionResult;
export declare function mapOrder(request: OrderMappingRequest, options?: { readonly strictMapping?: boolean }): OrderMappingResult;
export declare function palaceCoordinate(input: HexagramIdInput): PalaceCoordinate;
export declare function verify(request: { readonly scope: Scope; readonly invariants?: readonly InvariantName[] }): InvariantReport;
export declare function validateReport(report: InvariantReport): readonly string[];
export declare function fingerprint(): Fingerprint;