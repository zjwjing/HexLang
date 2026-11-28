import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { YiJingMemory } from './yijing-memory.js';
import { unlinkSync, existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function tempPath(name) {
  return fileURLToPath(new URL(`../../data/_test_${name}_${Date.now()}.json`, import.meta.url));
}

describe('YiJingMemory — 自我进化记忆库', () => {
  let path;
  let mem;

  it('初始化空库', () => {
    path = tempPath('init');
    mem = new YiJingMemory({ path });
    assert.equal(mem.stats().entries, 0);
    assert.equal(mem.stats().generation, 0);
  });

  it('记录经验并校验输入', () => {
    const id = mem.remember({ input: 'CPU overload', binary: '111111', interpretation: '乾·金', tags: ['告警'] });
    assert.ok(id.startsWith('mem-'));
    assert.equal(mem.stats().entries, 1);
    assert.throws(() => mem.remember({ input: '', binary: '111111' }), TypeError);
    assert.throws(() => mem.remember({ input: 'x', binary: '123' }), TypeError);
  });

  it('反馈更新权重（好评+0.15 / 差评-0.25 / 下限0.1）', () => {
    const id = mem.store.entries[0].id;
    const r1 = mem.feedback(id, 1);
    assert.ok(Math.abs(r1.weight - 1.15) < 1e-9);
    const r2 = mem.feedback(id, -1);
    assert.ok(Math.abs(r2.weight - 0.9) < 1e-9);
    for (let i = 0; i < 10; i++) mem.feedback(id, -1);
    assert.equal(mem.store.entries[0].weight, 0.1);
    assert.throws(() => mem.feedback(id, 5), RangeError);
    assert.equal(mem.feedback('no-such-id', 1), null);
  });

  it('检索：卦象匹配优先 + 文本相似', () => {
    mem.remember({ input: '服务初始化', binary: '000000', interpretation: '坤·土', tags: ['初始化'] });
    const r = mem.recall('CPU overload', { binary: '111111', limit: 2 });
    assert.equal(r[0].input, 'CPU overload');
    assert.ok(r[0].relevance > r[1].relevance);
  });

  it('自我进化：提炼高置信规则并递增代数', () => {
    // 用一条干净的高分经验验证规则提炼（前面的下限测试灌入了大量差评，不应产生规则）
    const id = mem.remember({ input: '缓存命中优化', binary: '101010', interpretation: '结构映射', tags: ['缓存', '性能'] });
    mem.feedback(id, 1);
    mem.feedback(id, 1);
    const before = mem.stats().generation;
    const evo = mem.evolve();
    assert.equal(evo.generation, before + 1);
    assert.ok(evo.rules >= 1);
    assert.ok(mem.store.rules[0].confidence > 0);
  });

  it('导出训练样本（经验 + 规则）', () => {
    const samples = mem.exportTrainingSamples({ minWeight: 0.1 });
    assert.ok(samples.length >= 2);
    assert.ok(samples.some(s => s.source === 'memory'));
    assert.ok(samples.some(s => s.source === 'rule'));
    for (const s of samples) {
      assert.ok(typeof s.prompt === 'string' && typeof s.completion === 'string');
    }
  });

  it('跨进程持久化：新实例读取相同数据', () => {
    const m2 = new YiJingMemory({ path });
    assert.equal(m2.stats().entries, mem.stats().entries);
    assert.equal(m2.stats().generation, mem.stats().generation);
    assert.equal(m2.store.rules.length, mem.store.rules.length);
  });

  it('损坏文件降级为空库而非抛异常', () => {
    const bad = tempPath('bad');
    writeFileSync(bad, '{broken json', 'utf-8');
    const m3 = new YiJingMemory({ path: bad });
    assert.equal(m3.stats().entries, 0);
    unlinkSync(bad);
  });

  it('清理临时文件', () => {
    if (existsSync(path)) unlinkSync(path);
    assert.ok(true);
  });
});
