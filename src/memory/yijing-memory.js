/**
 * YiJing Local Memory — 易学能力自我进化记忆库
 *
 * 闭环：记录经验 → 反馈评分 → 权重更新 → 检索增强 → 规则提炼 → 训练样本导出。
 * 所有数据本地持久化（JSON 原子写入），无外部服务依赖。
 *
 * 注意：记忆库存储的是「符号映射经验」，不是算命结论。
 * 反馈仅调整检索权重与规则置信度，不产生任何预测能力。
 */
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_PATH = fileURLToPath(new URL('../../data/yijing_memory.json', import.meta.url));

function emptyStore() {
  return {
    schema: 'hexlang-yijing-memory/1.0',
    generation: 0,
    createdAt: new Date().toISOString(),
    updatedAt: null,
    entries: [],
    rules: [],
  };
}

/** 6 位二进制汉明距离 */
function hamming(a, b) {
  let d = 0;
  for (let i = 0; i < 6; i++) if (a[i] !== b[i]) d++;
  return d;
}

/** 字符串相似度（Jaccard on char set），用于无卦象时的文本匹配 */
function textSimilarity(a, b) {
  const sa = new Set(String(a));
  const sb = new Set(String(b));
  let inter = 0;
  for (const c of sa) if (sb.has(c)) inter++;
  const union = new Set([...sa, ...sb]).size;
  return union === 0 ? 0 : inter / union;
}

export class YiJingMemory {
  constructor(options = {}) {
    this.path = options.path || DEFAULT_PATH;
    this.autoSave = options.autoSave !== false;
    this.store = this._load();
  }

  _load() {
    if (!existsSync(this.path)) return emptyStore();
    try {
      const data = JSON.parse(readFileSync(this.path, 'utf-8'));
      if (data.schema !== 'hexlang-yijing-memory/1.0') return emptyStore();
      return data;
    } catch {
      return emptyStore(); // 损坏时降级为空库，不抛异常
    }
  }

  save() {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.store, null, 2), 'utf-8');
    renameSync(tmp, this.path); // 原子替换
    return this.path;
  }

  // ---------- 经验记录 ----------

  /**
   * 记录一条符号映射经验。
   * @param {object} e - { input, binary, interpretation, context?, tags? }
   */
  remember(e) {
    if (!e || typeof e.input !== 'string' || !e.input) throw new TypeError('input 必须是非空字符串');
    if (!/^[01]{6}$/.test(String(e.binary || ''))) throw new TypeError('binary 必须是 6 位二进制');
    const entry = {
      id: `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      input: e.input,
      binary: String(e.binary),
      interpretation: e.interpretation || '',
      context: e.context || '',
      tags: Array.isArray(e.tags) ? e.tags : [],
      weight: 1.0,
      feedback: [],
      retrievals: 0,
    };
    this.store.entries.push(entry);
    this.store.updatedAt = new Date().toISOString();
    if (this.autoSave) this.save();
    return entry.id;
  }

  /**
   * 对某条经验反馈。score: 1(好评) / -1(差评) / 0(中立)。
   * 权重更新：好评 +0.15，差评 -0.25，下限 0.1，上限 3.0。
   */
  feedback(id, score, note = '') {
    const entry = this.store.entries.find(e => e.id === id);
    if (!entry) return null;
    const s = Number(score);
    if (![-1, 0, 1].includes(s)) throw new RangeError('score 必须是 -1/0/1');
    entry.feedback.push({ score: s, note, timestamp: new Date().toISOString() });
    const delta = s === 1 ? 0.15 : s === -1 ? -0.25 : 0;
    entry.weight = Math.min(3.0, Math.max(0.1, entry.weight + delta));
    this.store.updatedAt = new Date().toISOString();
    if (this.autoSave) this.save();
    return { id, weight: entry.weight, feedbackCount: entry.feedback.length };
  }

  // ---------- 检索增强 ----------

  /**
   * 检索相关经验：卦象相同优先（汉明距离），其次文本相似；按权重排序。
   */
  recall(query, { binary, limit = 5, minWeight = 0.1 } = {}) {
    const scored = [];
    for (const e of this.store.entries) {
      if (e.weight < minWeight) continue;
      let score = e.weight;
      if (binary && /^[01]{6}$/.test(String(binary))) {
        score += (6 - hamming(String(binary), e.binary)) * 0.5;
      }
      score += textSimilarity(query, e.input) * 0.3;
      for (const tag of e.tags) {
        if (query.includes(tag)) score += 0.2;
      }
      scored.push({ entry: e, score });
    }
    scored.sort((a, b) => b.score - a.score);
    const picked = scored.slice(0, limit);
    for (const p of picked) p.entry.retrievals++;
    if (this.autoSave && picked.length) this.save();
    return picked.map(p => ({ ...p.entry, relevance: Number(p.score.toFixed(3)) }));
  }

  // ---------- 自我进化 ----------

  /**
   * 提炼高置信规则：同卦象且平均反馈为正的经验 → 规则库。
   * 规则只包含符号映射，不含预测结论。
   */
  evolve({ minFeedback = 2, minAvgScore = 0.3 } = {}) {
    const groups = new Map();
    for (const e of this.store.entries) {
      if (!e.feedback.length) continue;
      if (!groups.has(e.binary)) groups.set(e.binary, []);
      groups.get(e.binary).push(e);
    }
    let added = 0;
    for (const [binary, entries] of groups) {
      const total = entries.reduce((s, e) => s + e.feedback.reduce((a, f) => a + f.score, 0), 0);
      const count = entries.reduce((s, e) => s + e.feedback.length, 0);
      if (count < minFeedback) continue;
      const avg = total / count;
      if (avg < minAvgScore) continue;
      const existing = this.store.rules.find(r => r.binary === binary);
      const rule = {
        binary,
        confidence: Number(avg.toFixed(3)),
        sampleCount: count,
        weight: Number((entries.reduce((s, e) => s + e.weight, 0) / entries.length).toFixed(3)),
        commonTags: this._topTags(entries, 3),
        updatedAt: new Date().toISOString(),
      };
      if (existing) Object.assign(existing, rule);
      else { this.store.rules.push(rule); added++; }
    }
    this.store.generation++;
    this.store.updatedAt = new Date().toISOString();
    if (this.autoSave) this.save();
    return { generation: this.store.generation, rules: this.store.rules.length, added };
  }

  _topTags(entries, n) {
    const counts = new Map();
    for (const e of entries) for (const t of e.tags) counts.set(t, (counts.get(t) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => t);
  }

  /**
   * 导出训练样本（供 LoRA 管线的 prepare_data.py 使用）。
   * 仅导出高权重经验 + 已提炼规则，格式为 {prompt, completion}。
   */
  exportTrainingSamples({ minWeight = 1.2 } = {}) {
    const samples = [];
    for (const e of this.store.entries) {
      if (e.weight < minWeight || !e.interpretation) continue;
      samples.push({
        prompt: `[卦象 ${e.binary}] ${e.input}`,
        completion: e.interpretation,
        source: 'memory',
        weight: e.weight,
      });
    }
    for (const r of this.store.rules) {
      samples.push({
        prompt: `[规则 卦象 ${r.binary}]`,
        completion: `置信度 ${r.confidence} · 样本 ${r.sampleCount} · 常见标签 ${r.commonTags.join('/')}`,
        source: 'rule',
        weight: r.weight,
      });
    }
    return samples;
  }

  stats() {
    const entries = this.store.entries;
    const avgWeight = entries.length ? entries.reduce((s, e) => s + e.weight, 0) / entries.length : 0;
    const totalFeedback = entries.reduce((s, e) => s + e.feedback.length, 0);
    const positive = entries.reduce((s, e) => s + e.feedback.filter(f => f.score > 0).length, 0);
    return {
      generation: this.store.generation,
      entries: entries.length,
      rules: this.store.rules.length,
      totalFeedback,
      positiveRate: totalFeedback ? Number((positive / totalFeedback).toFixed(3)) : 0,
      avgWeight: Number(avgWeight.toFixed(3)),
      updatedAt: this.store.updatedAt,
    };
  }
}

export default YiJingMemory;
