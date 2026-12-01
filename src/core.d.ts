export interface Hexagram {
  index: number;
  bin: string;
  name: string;
  pinyin: string;
  en: string;
  category: string;
  tags: string[];
  weight: number;
  hash: number;
}

export interface ExtendedHexagram extends Hexagram {
  hexFont: string;
  english: string;
  yaoWeights: number[];
}

export interface FangtuResult extends ExtendedHexagram {
  input: string | number;
  mode: 'fangtu';
  meta: {
    outer3bit: string;
    inner3bit: string;
  };
  note: string;
}

export interface YaochenResult extends ExtendedHexagram {
  input: string | number;
  mode: 'yaochen';
  meta: {
    timestamp: number;
    yaochen: number;
    hexInnerIdx: number;
    yaoIdx: number;
    yaoName: string;
  };
  note: string;
}

export interface YubuResult extends ExtendedHexagram {
  seed: string | number;
  mode: 'yubu_prng';
  luoshuMatrix: number[][];
  sortedIndices: number[];
  positions: number[][];
  values: number[];
  vector: number[];
  note: string;
}

export interface DistributionResult {
  total: number;
  bins: Record<number, number>;
  top: Array<{ index: number; name: string; count: number }>;
}

export interface TranceiveResult {
  input: string | number;
  hexCode: Hexagram;
  featureVec: number[];
  pseudoCode: string;
  controlSignal: string[];
}

export interface OperateResult {
  op: string;
  input: Hexagram;
  result: Hexagram;
  resultBin: string;
}

export class Hex64Engine {
  constructor(database?: Hexagram[], options?: { cacheSize?: number });
  lookup(input: string | number): Hexagram;
  featureVector(input: string | number): number[];
  pseudoCode(input: string | number): string;
  controlSignal(input: string | number): string[];
  encodeSeeded(idempotencyKey: string | number): ExtendedHexagram;
  encodeFangtu(input: string | number): FangtuResult;
  encodeYaochen(input: string | number, timestamp?: number): YaochenResult;
  encodeYubu(seed: string | number): YubuResult;
  tranceive(input: string | number): TranceiveResult;
  operate(op: string, input: string | number, secondInput?: string | number): OperateResult;
  distance(a: string | number, b: string | number): number;
  dotProduct(a: string | number, b: string | number): number;
  similarity(a: string | number, b: string | number): number;
  batchLookup(inputs: Array<string | number>): Hexagram[];
  batchOperate(op: string, inputs: Array<string | number>, secondInput?: string | number): string[];
  batchDistance(base: string | number, inputs: Array<string | number>): number[];
  distribution(inputs: Array<string | number>): DistributionResult;
}
