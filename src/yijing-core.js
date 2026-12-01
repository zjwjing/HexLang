/**
 * YiJing Structural Computing Core — 易学结构计算内核
 *
 * 纯确定性符号计算：四象/八卦/64卦层次转换、卦变运算、五行生克、八宫世应查询。
 * 本模块不做任何吉凶判断、算命或预测，所有输出均为结构化符号映射。
 *
 * Data source: data/knowledge/canonical (CC0 + MIT, see data/knowledge/manifest.json)
 */
import { yijingReference as reference } from './yijing-data.js';

const SI_XIANG = ['老阴', '少阳', '少阴', '老阳']; // 2-bit: 00,01,10,11
const WUXING = ['木', '火', '土', '金', '水'];
// 相生: 木→火→土→金→水→木 ; 相克: 木→土→水→火→金→木
const SHENG = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' };
const KE = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' };

export class YiJingCore {
  constructor(data = reference) {
    this.data = data;
    this.trigramsByBinary = new Map(data.trigrams.map(t => [t.binary, t]));
    this.trigramsByKey = new Map(data.trigrams.map(t => [t.key, t]));
    this.hexByBinary = new Map(data.hexagrams.map(h => [h.binary, h]));
    this.hexByNumber = new Map(data.hexagrams.map(h => [h.king_wen, h]));
    this.linesByNumber = new Map();
    for (const l of data.lines) {
      if (!this.linesByNumber.has(l.king_wen)) this.linesByNumber.set(l.king_wen, []);
      this.linesByNumber.get(l.king_wen).push(l);
    }
  }

  // ---------- 层次转换 ----------

  /**
   * 两仪：阳/阴。输入 1/0 或 'yang'/'yin'，返回规范符号。
   */
  liangyi(v) {
    if (v === 1 || v === '1' || v === 'yang' || v === '阳') return { bit: 1, name: '阳', symbol: '⚊' };
    if (v === 0 || v === '0' || v === 'yin' || v === '阴') return { bit: 0, name: '阴', symbol: '⚋' };
    throw new TypeError(`无法识别的两仪值: ${v}`);
  }

  /**
   * 四象：两位组合 → 老阴/少阳/少阴/老阳。
   */
  sixiang(lower, upper) {
    const a = this.liangyi(lower).bit;
    const b = this.liangyi(upper).bit;
    const key = `${a}${b}`;
    const map = { '00': 0, '01': 1, '10': 2, '11': 3 };
    return { bits: key, name: SI_XIANG[map[key]] };
  }

  /**
   * 八卦：3 位二进制（bottom→top）→ 卦属性。
   */
  trigram(binary) {
    const bits = String(binary);
    if (!/^[01]{3}$/.test(bits)) throw new TypeError(`八卦需要 3 位二进制: ${binary}`);
    const t = this.trigramsByBinary.get(bits);
    return t ? { ...t } : null;
  }

  /**
   * 六十四卦：6 位二进制 → 结构化卦数据。
   */
  hexagram(binary) {
    const bits = String(binary);
    if (!/^[01]{6}$/.test(bits)) throw new TypeError(`六十四卦需要 6 位二进制: ${binary}`);
    const h = this.hexByBinary.get(bits);
    return h ? { ...h } : null;
  }

  hexagramByNumber(n) {
    const h = this.hexByNumber.get(n);
    return h ? { ...h } : null;
  }

  /**
   * 由上下卦组合成六十四卦: lower(3) + upper(3), bottom→top。
   */
  compose(lowerKey, upperKey) {
    const lo = this.trigramsByKey.get(lowerKey);
    const up = this.trigramsByKey.get(upperKey);
    if (!lo || !up) throw new TypeError(`未知八卦: ${lowerKey}/${upperKey}`);
    const binary = lo.binary + up.binary;
    const h = this.hexagram(binary);
    return {
      binary,
      lower: lo.name,
      upper: up.name,
      hexagram: h,
    };
  }

  /**
   * 分解六十四卦为上下卦。
   */
  decompose(binary) {
    const h = this.hexagram(binary);
    if (!h) return null;
    const bits = String(binary);
    return {
      lower: this.trigram(bits.slice(0, 3)),
      upper: this.trigram(bits.slice(3, 6)),
      hexagram: h,
    };
  }

  // ---------- 卦变运算（纯位运算，确定性） ----------

  /**
   * 错卦：六爻全部取反。
   */
  cuo(binary) {
    return [...String(binary)].map(b => (b === '1' ? '0' : '1')).join('');
  }

  /**
   * 综卦：六爻次序反转。
   */
  zong(binary) {
    return [...String(binary)].reverse().join('');
  }

  /**
   * 互卦：取二三四爻为下卦、三四五爻为上卦（索引 1..4）。
   */
  hu(binary) {
    const b = String(binary);
    return b[1] + b[2] + b[3] + b[2] + b[3] + b[4];
  }

  /**
   * 交卦：上下卦互换（下卦↔上卦）。
   */
  jiao(binary) {
    const b = String(binary);
    return b.slice(3, 6) + b.slice(0, 3);
  }

  /**
   * 变卦：指定爻位（1=bottom..6=top）取反，可多位。
   */
  bian(binary, positions) {
    const arr = [...String(binary)];
    const pos = Array.isArray(positions) ? positions : [positions];
    for (const p of pos) {
      const i = Number(p) - 1;
      if (!Number.isInteger(i) || i < 0 || i > 5) throw new RangeError(`爻位必须在 1-6: ${p}`);
      arr[i] = arr[i] === '1' ? '0' : '1';
    }
    return arr.join('');
  }

  /**
   * 卦变全集：一次返回本卦+所有派生卦（结构化）。
   */
  transformations(binary) {
    const b = String(binary);
    return {
      base: this.hexagram(b),
      cuo: this.hexagram(this.cuo(b)),
      zong: this.hexagram(this.zong(b)),
      hu: this.hexagram(this.hu(b)),
      jiao: this.hexagram(this.jiao(b)),
    };
  }

  // ---------- 五行生克（纯符号关系） ----------

  wuxingRelation(a, b) {
    if (!WUXING.includes(a) || !WUXING.includes(b)) throw new TypeError(`未知五行: ${a}/${b}`);
    if (a === b) return { type: '同', from: a, to: b };
    if (SHENG[a] === b) return { type: '生', from: a, to: b };
    if (KE[a] === b) return { type: '克', from: a, to: b };
    if (SHENG[b] === a) return { type: '被生', from: a, to: b };
    if (KE[b] === a) return { type: '被克', from: a, to: b };
    return { type: '无直接关系', from: a, to: b };
  }

  shengCycle() { return [...WUXING].map(e => ({ from: e, to: SHENG[e] })); }
  keCycle() { return [...WUXING].map(e => ({ from: e, to: KE[e] })); }

  // ---------- 八宫 / 世应 / 六亲（来自 CC0 数据） ----------

  palaceInfo(binary) {
    const h = this.hexagram(binary);
    if (!h) return null;
    return { palace: h.palace, palace_name: h.palace_name, element: h.palace_element, generation: h.generation, shi: h.shi, ying: h.ying };
  }

  /**
   * 六爻详情：干支/五行/六亲/世应标记（来自 CC0 384 爻数据）。
   */
  lineDetails(kingWenNumber) {
    const lines = this.linesByNumber.get(Number(kingWenNumber));
    return lines ? lines.map(l => ({ ...l })) : null;
  }

  /**
   * 统计一卦的六亲/五行分布（结构化聚合）。
   */
  lineStats(kingWenNumber) {
    const lines = this.lineDetails(kingWenNumber);
    if (!lines) return null;
    const relatives = {};
    const elements = {};
    for (const l of lines) {
      relatives[l.six_relative] = (relatives[l.six_relative] || 0) + 1;
      elements[l.branch_element] = (elements[l.branch_element] || 0) + 1;
    }
    return { total: lines.length, relatives, elements };
  }

  // ---------- 路径组合：从任意输入字符串到完整结构（纯符号） ----------

  /**
   * 基于 6bit 卦象输出一份完整的结构化档案（计算，不解读）。
   */
  profile(binary) {
    const h = this.hexagram(binary);
    if (!h) return null;
    const split = this.decompose(binary);
    return {
      hexagram: h,
      lower: split.lower,
      upper: split.upper,
      elements: {
        lower: h.lower_element,
        upper: h.upper_element,
        relation: this.wuxingRelation(h.lower_element, h.upper_element),
      },
      palace: this.palaceInfo(binary),
      lineStats: this.lineStats(h.king_wen),
      transformations: {
        cuo: this.cuo(binary),
        zong: this.zong(binary),
        hu: this.hu(binary),
        jiao: this.jiao(binary),
      },
    };
  }
}

export default YiJingCore;
