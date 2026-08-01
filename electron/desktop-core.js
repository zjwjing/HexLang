import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS, TAG_TO_OP } from '../src/database.js';
import { compileHex } from '../src/compiler.js';

const OPS = ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu'];

/**
 * 桌面应用核心逻辑（与 Electron 解耦，可独立测试）
 */
export class DesktopCore {
  constructor() {
    this.engine = new Hex64Engine();
    this.history = [];
  }

  encode(text) {
    if (!text || !String(text).trim()) throw new Error('输入不能为空');
    const r = this.engine.tranceive(String(text));
    return {
      ...r,
      hexCode: {
        ...r.hexCode,
        tags: r.hexCode.tags,
      },
      compiled: compileHex(r.hexCode),
    };
  }

  operate(op, primary, secondary) {
    if (!OPS.includes(op)) {
      throw new Error(`不支持的运算: ${op}（支持 ${OPS.join(', ')}）`);
    }
    if (!primary) throw new Error('主输入不能为空');
    const result = this.engine.operate(op, primary, secondary);
    const inputHex = this.engine.lookup(primary);
    return { ...result, inputHex };
  }

  lookup(index) {
    const idx = parseInt(index, 10);
    if (isNaN(idx) || idx < 0 || idx > 63) {
      throw new Error('索引必须是 0-63 之间的整数');
    }
    const hex = HEXAGRAMS[idx];
    return {
      index: idx,
      bin: hex.bin,
      hex_font: hex.hex_font,
      name: hex.name,
      pinyin: hex.pinyin,
      en: hex.en,
      english: hex.english,
      category: hex.category,
      weight: hex.weight,
      tags: hex.tags,
      yao_weights: hex.yao_weights,
    };
  }

  list() {
    return HEXAGRAMS.map((h, i) => ({
      index: i,
      bin: h.bin,
      hex_font: h.hex_font,
      name: h.name,
      pinyin: h.pinyin,
      en: h.en,
      category: h.category,
      weight: h.weight,
    }));
  }

  compile(text) {
    if (!text || !String(text).trim()) throw new Error('输入不能为空');
    const r = this.engine.tranceive(String(text));
    return { hexCode: r.hexCode, compiled: compileHex(r.hexCode) };
  }

  search(keyword) {
    if (!keyword) throw new Error('搜索关键词不能为空');
    const kw = String(keyword).toLowerCase();
    return HEXAGRAMS
      .map((h, i) => ({ index: i, ...h }))
      .filter(h =>
        h.name.includes(kw) ||
        h.pinyin.toLowerCase().includes(kw) ||
        (h.en || '').toLowerCase().includes(kw) ||
        h.tags.some(t => t.includes(kw)) ||
        h.category.toLowerCase().includes(kw)
      );
  }

  stats() {
    const tagCount = new Set(HEXAGRAMS.flatMap(h => h.tags)).size;
    const categoryCount = {};
    HEXAGRAMS.forEach(h => {
      const cat = h.category.split('/')[0];
      categoryCount[cat] = (categoryCount[cat] || 0) + 1;
    });
    const weights = HEXAGRAMS.map(h => h.weight);
    return {
      hexagramCount: HEXAGRAMS.length,
      tagCount,
      opCount: Object.keys(TAG_TO_OP).length,
      avgWeight: +(weights.reduce((a, b) => a + b, 0) / weights.length).toFixed(3),
      maxWeight: Math.max(...weights),
      minWeight: Math.min(...weights),
      categoryCount,
    };
  }

  recordHistory(entry) {
    this.history.unshift({ ...entry, ts: Date.now() });
    if (this.history.length > 50) this.history.pop();
  }

  getHistory() {
    return this.history;
  }
}
