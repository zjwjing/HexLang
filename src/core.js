import { HEXAGRAMS, TAG_TO_OP } from './database.js';
import { fileURLToPath } from 'node:url';
import { argv } from 'node:process';

function hash(input) {
  if (typeof input !== 'string') input = String(input);
  let h = 5381;
  for (const char of input) {
    h = (h << 5) + h + char.codePointAt(0);
  }
  return h >>> 0;
}

export class Hex64Engine {
  constructor(database = HEXAGRAMS, options = {}) {
    this.db = database;
    // O(1) bin -> entry index, built once
    this.binIndex = new Map(database.map((e, i) => [e.bin, i]));
    // Optional memoization for hot lookup path (bounded, LRU-lite eviction)
    this.cacheSize = options.cacheSize ?? 0;
    this._memo = new Map();
  }

  lookup(input) {
    const key = typeof input === 'string' ? input : String(input);
    if (this.cacheSize > 0 && this._memo.has(key)) {
      return { ...this._memo.get(key) };
    }
    const h = hash(input);
    const idx = h % 64;
    const entry = this.db[idx];
    const result = {
      index: idx,
      hash: h,
      bin: entry?.bin ?? '000000',
      name: entry?.name ?? '未知',
      pinyin: entry?.pinyin ?? '',
      en: entry?.en ?? 'Unknown',
      category: entry?.category ?? '',
      tags: entry?.tags ?? [],
      weight: entry?.weight ?? 0,
    };
    if (this.cacheSize > 0) {
      if (this._memo.size >= this.cacheSize) {
        this._memo.delete(this._memo.keys().next().value); // evict oldest
      }
      this._memo.set(key, result);
      return { ...result }; // never hand out the cached object itself
    }
    return result;
  }

  featureVector(input) {
    const hex = this.lookup(input);
    return hex.bin.split('').map(Number);
  }

  pseudoCode(input) {
    const hex = this.lookup(input);
    const ops = [...new Set(hex.tags.map(t => TAG_TO_OP[t] || t.toUpperCase()))];
    const body = ops.length ? ` { ${ops.join('; ')}; }` : ' { NOP; }';
    return `HEX(${hex.name})${body}`;
  }

  controlSignal(input) {
    return this.featureVector(input).map(b => b ? 'ON' : 'OFF');
  }

  encodeSeeded(idempotencyKey) {
    const h = hash(idempotencyKey);
    const idx = h % 64;
    const hex = this.db[idx];
    return {
      index: idx,
      hash: h,
      bin: hex?.bin ?? '000000',
      hexFont: hex?.hex_font || '',
      name: hex?.name ?? '未知',
      pinyin: hex?.pinyin ?? '',
      en: hex?.en ?? 'Unknown',
      english: hex?.english || '',
      category: hex?.category ?? '',
      tags: hex?.tags ?? [],
      weight: hex?.weight ?? 0,
      yaoWeights: hex?.yao_weights ?? [0, 0, 0, 0, 0, 0],
    };
  }

  encodeFangtu(input) {
    const h = hash(input);
    const high32 = (h >>> 0) % 8;
    const low32 = ((h >>> 0) >> 3) % 8;
    const outerBin = high32.toString(2).padStart(3, '0');
    const innerBin = low32.toString(2).padStart(3, '0');
    const fullBin = outerBin + innerBin;
    const idx = this.binIndex.get(fullBin);
    const hex = idx !== undefined ? this.db[idx] : null;
    return {
      input,
      mode: 'fangtu',
      index: idx ?? -1,
      hash: h,
      bin: fullBin,
      hexFont: hex?.hex_font || '',
      name: hex?.name ?? '未知',
      pinyin: hex?.pinyin ?? '',
      en: hex?.en ?? 'Unknown',
      english: hex?.english || '',
      category: hex?.category ?? '',
      tags: hex?.tags ?? [],
      weight: hex?.weight ?? 0,
      yaoWeights: hex?.yao_weights ?? [0, 0, 0, 0, 0, 0],
      meta: {
        outer3bit: outerBin,
        inner3bit: innerBin,
      },
      note: '8×8 Cartesian积方阵模式，源自邵雍先天方图',
    };
  }

  encodeYaochen(input, timestamp) {
    if (timestamp === undefined) timestamp = Math.floor(Date.now() / 1000);
    const h = hash(input);
    const hexIdx = h % 64;
    const hex = this.db[hexIdx];
    const yaochen = Math.floor(timestamp) % 384;
    const hexInnerIdx = Math.floor(yaochen / 6);
    const yaoIdx = yaochen % 6;
    const yaoNames = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
    return {
      input,
      mode: 'yaochen',
      index: hexIdx,
      hash: h,
      bin: hex?.bin ?? '000000',
      hexFont: hex?.hex_font || '',
      name: hex?.name ?? '未知',
      pinyin: hex?.pinyin ?? '',
      en: hex?.en ?? 'Unknown',
      english: hex?.english || '',
      category: hex?.category ?? '',
      tags: hex?.tags ?? [],
      weight: hex?.weight ?? 0,
      yaoWeights: hex?.yao_weights ?? [0, 0, 0, 0, 0, 0],
      meta: {
        timestamp: Math.floor(timestamp),
        yaochen,
        hexInnerIdx,
        yaoIdx,
        yaoName: yaoNames[yaoIdx],
      },
      note: 'mod384循环计数器原型，源自京房纳甲',
    };
  }

  encodeYubu(seed) {
    const luoshu = [[4, 9, 2], [3, 5, 7], [8, 1, 6]];
    const seedHash = hash(seed);
    const bytes = [];
    let h = seedHash;
    for (let i = 0; i < 9; i++) {
      bytes.push(h & 0xff);
      h = (h * 1103515245 + 12345) >>> 0;
    }
    const sortedIndices = [...Array(9).keys()].sort((a, b) => bytes[a] - bytes[b]);
    const positions = [];
    const values = [];
    for (const idx of sortedIndices) {
      const row = Math.floor(idx / 3);
      const col = idx % 3;
      positions.push([row, col]);
      values.push(luoshu[row][col]);
    }
    const vector = values.map(v => v / 9.0);
    return {
      seed,
      mode: 'yubu_prng',
      luoshuMatrix: luoshu,
      sortedIndices,
      positions,
      values,
      vector,
      note: '3×3网格Hamiltonian游走确定性PRNG原型，源自道门禹步',
    };
  }

  tranceive(input) {
    const hex = this.lookup(input);
    const vec = hex.bin.split('').map(Number);
    const code = this.pseudoCode(input);
    const gpio = vec.map(b => b ? 'ON' : 'OFF');
    return {
      input,
      hexCode: {
        index: hex.index,
        bin: hex.bin,
        hexFont: hex.hex_font || '',
        name: hex.name,
        pinyin: hex.pinyin,
        en: hex.en,
        english: hex.english || '',
        category: hex.category,
        tags: hex.tags,
        weight: hex.weight,
        yaoWeights: hex.yao_weights || [0, 0, 0, 0, 0, 0],
      },
      featureVec: vec,
      pseudoCode: code,
      controlSignal: gpio,
    };
  }

  operate(op, input, secondInput) {
    const hex = this.lookup(input);
    const bits = hex.bin.split('').map(Number);
    let resultBits;

    // lookup second input once, outside the per-bit map
    const secondHex = secondInput ? this.lookup(secondInput) : null;
    const secondBits = secondHex ? secondHex.bin.split('').map(Number) : null;

    let detail;
    switch (op) {
      case 'cuo':
        resultBits = bits.map(b => b ^ 1);
        detail = '每位取反（错卦）';
        break;
      case 'zong':
        resultBits = [...bits].reverse();
        detail = '爻序反转（综卦）';
        break;
      case 'bian':
        if (secondBits) {
          resultBits = bits.map((b, i) => b ^ secondBits[i]);
          detail = `与「${secondHex.name}」按位异或（变卦）`;
        } else {
          resultBits = bits.map(b => b ^ 1);
          detail = '每位取反（无第二输入，默认全变）';
        }
        break;
      case 'AND':
        if (!secondBits) throw new Error('AND needs secondInput');
        resultBits = bits.map((b, i) => b & secondBits[i]);
        detail = `与「${secondHex.name}」按位与`;
        break;
      case 'OR':
        if (!secondBits) throw new Error('OR needs secondInput');
        resultBits = bits.map((b, i) => b | secondBits[i]);
        detail = `与「${secondHex.name}」按位或`;
        break;
      case 'XOR':
        if (!secondBits) throw new Error('XOR needs secondInput');
        resultBits = bits.map((b, i) => b ^ secondBits[i]);
        detail = `与「${secondHex.name}」按位异或`;
        break;
      case 'hu':
        // 互卦：取二三四五爻，二三四为下卦、三四五为上卦
        resultBits = [bits[1], bits[2], bits[3], bits[2], bits[3], bits[4]];
        detail = '取二三四五爻，二三四为下卦、三四五为上卦（互卦）';
        break;
      default:
        throw new Error(`Unknown op: ${op}`);
    }

    const resultBin = resultBits.join('');
    // O(1) lookup via prebuilt index instead of linear scan
    const resultIdx = this.binIndex.get(resultBin);
    const resultHex = resultIdx !== undefined ? this.db[resultIdx] : null;
    return {
      op,
      input: hex,
      result: resultHex || { bin: resultBin, name: '自定义卦', tags: [], weight: 0 },
      resultBin,
      detail,
    };
  }

  // =====================================================================
  // 计算能力扩展 (v1.3) — 以下均为新增方法，不改既有行为
  // =====================================================================

  /**
   * 汉明距离：两个输入对应卦象的二进制差异位数 (0-6)。
   * 用于相似度比较、异常检测、聚类前置计算。
   */
  distance(a, b) {
    const bitsA = this.featureVector(a);
    const bitsB = this.featureVector(b);
    let d = 0;
    for (let i = 0; i < 6; i++) if (bitsA[i] !== bitsB[i]) d++;
    return d;
  }

  /**
   * 点积：两个 6 维二值特征向量的内积 (0-6)。
   */
  dotProduct(a, b) {
    const va = this.featureVector(a);
    const vb = this.featureVector(b);
    let dot = 0;
    for (let i = 0; i < 6; i++) dot += va[i] * vb[i];
    return dot;
  }

  /**
   * 余弦相似度：6 维特征向量夹角余弦 (-1..1，二值向量恒在 0..1)。
   * 两向量均为全 0 时返回 0（避免除零）。
   */
  similarity(a, b) {
    const va = this.featureVector(a);
    const vb = this.featureVector(b);
    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < 6; i++) {
      dot += va[i] * vb[i];
      normA += va[i] * va[i];
      normB += vb[i] * vb[i];
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    if (denom === 0) return 0;
    // clamp to [0,1] to absorb floating-point drift (e.g. 1.0000000000000002)
    const score = dot / denom;
    return score > 1 ? 1 : score < 0 ? 0 : score;
  }

  /**
   * 批量查询：一次遍历多个输入，返回 lookup 结果数组。
   * 开启 cacheSize 时对重复输入可显著提速。
   */
  batchLookup(inputs) {
    if (!Array.isArray(inputs)) throw new TypeError('inputs must be an array');
    return inputs.map(input => this.lookup(input));
  }

  /**
   * 批量运算：对多个输入执行同一 op，返回 resultBin 数组。
   */
  batchOperate(op, inputs, secondInput) {
    if (!Array.isArray(inputs)) throw new TypeError('inputs must be an array');
    return inputs.map(input => this.operate(op, input, secondInput).resultBin);
  }

  /**
   * 批量距离：计算基准输入与一组输入的汉明距离。
   */
  batchDistance(base, inputs) {
    if (!Array.isArray(inputs)) throw new TypeError('inputs must be an array');
    return inputs.map(input => this.distance(base, input));
  }

  /**
   * 卦象分布直方图：统计一组输入落在 64 卦的频次。
   * 返回 { total, bins: { [index]: count }, top: [{index,name,count}] }。
   */
  distribution(inputs) {
    if (!Array.isArray(inputs)) throw new TypeError('inputs must be an array');
    const counts = new Map();
    for (const input of inputs) {
      const idx = this.lookup(input).index;
      counts.set(idx, (counts.get(idx) || 0) + 1);
    }
    const bins = {};
    for (const [idx, count] of counts) bins[idx] = count;
    const top = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([idx, count]) => ({ index: idx, name: this.db[idx]?.name ?? '未知', count }));
    return { total: inputs.length, bins, top };
  }
}

// CLI 自执行检测（跨平台兼容）
const isCLI = (() => {
  try {
    const current = fileURLToPath(import.meta.url);
    const script = argv[1];
    if (!script) return false;
    // 规范化路径分隔符后比较
    return current.replace(/\\/g, '/') === script.replace(/\\/g, '/');
  } catch {
    return false;
  }
})();

if (isCLI) {
  const engine = new Hex64Engine();
  const tests = ['Hello OpenCode', 'test', 'AI', '', 'hex64'];
  for (const t of tests) {
    const r = engine.tranceive(t);
    console.log(`\n输入: "${r.input}"`);
    console.log(`  卦索引: ${r.hexCode.index}`);
    console.log(`  二进制: ${r.hexCode.bin}`);
    console.log(`  卦名: ${r.hexCode.name}（${r.hexCode.en}）`);
    console.log(`  拼音: ${r.hexCode.pinyin}`);
    console.log(`  分类: ${r.hexCode.category}`);
    console.log(`  标签: ${r.hexCode.tags.join(', ')}`);
    console.log(`  权重: ${r.hexCode.weight}`);
    console.log(`  特征向量: [${r.featureVec.join(', ')}]`);
    console.log(`  伪代码: ${r.pseudoCode}`);
    console.log(`  GPIO: ${r.controlSignal.join(' | ')}`);
  }
}
