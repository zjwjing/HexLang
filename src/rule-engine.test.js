import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Hex64Engine } from './core.js';
import {
  ruleSignature,
  encodeRule,
  parseCondition,
  evaluateCondition,
  evaluateRule,
  matchRules,
  compileRule,
  parseTestInput,
  normalizeRules,
  buildRuleConfig
} from './rule-engine.js';

const R1 = { name: 'CPU 双高告警', conditions: ['cpu_usage > 80%', 'mem_usage > 75%'], action: '触发告警' };

describe('ruleSignature', () => {
  it('稳定且包含 name/conditions/action', () => {
    assert.equal(ruleSignature(R1), 'CPU 双高告警|cpu_usage > 80%&mem_usage > 75%|触发告警');
  });

  it('条件顺序影响签名（规则唯一性）', () => {
    const a = { name: 'R', conditions: ['a > 1', 'b < 2'], action: 'act' };
    const b = { name: 'R', conditions: ['b < 2', 'a > 1'], action: 'act' };
    assert.notEqual(ruleSignature(a), ruleSignature(b));
  });
});

describe('encodeRule', () => {
  it('与 Hex64Engine.lookup(签名) 完全一致（确定性跨模块校验）', () => {
    const engine = new Hex64Engine();
    const encoded = encodeRule(R1);
    const expected = engine.lookup(ruleSignature(R1));
    assert.equal(encoded.bin, expected.bin);
    assert.equal(encoded.name, expected.name);
    assert.equal(encoded.index, expected.index);
    assert.equal(encoded.hash, expected.hash);
    assert.equal(encoded.tags.length, 6);
  });

  it('非 BMP 字符按 Unicode 码点哈希，与核心编码一致', () => {
    const rule = { name: '规则🚀', conditions: ['cpu_usage > 80%'], action: '告告🚀' };
    const expected = new Hex64Engine().lookup(ruleSignature(rule));
    assert.equal(encodeRule(rule).hash, expected.hash);
    assert.equal(encodeRule(rule).bin, expected.bin);
  });

  it('相同规则编码稳定', () => {
    assert.equal(encodeRule(R1).bin, encodeRule(R1).bin);
    assert.equal(encodeRule(R1).signature, encodeRule(R1).signature);
  });

  it('每条真实规则唯一卦象', () => {
    const rules = [
      { name: 'A', conditions: ['cpu_usage > 80%'], action: 'x' },
      { name: 'B', conditions: ['mem_usage > 75%'], action: 'y' },
      { name: 'C', conditions: ['disk_io > 90%'], action: 'z' }
    ];
    const bins = new Set(rules.map(encodeRule).map(e => e.bin));
    assert.equal(bins.size, 3);
  });
});

describe('parseCondition', () => {
  it('解析百分比阈值', () => {
    assert.deepEqual(parseCondition('cpu_usage > 80%'), { metric: 'cpu_usage', op: '>', threshold: 80, unit: '%' });
  });

  it('解析小数与 <= / >= / != / ==', () => {
    assert.deepEqual(parseCondition('error_rate <= 0.1%'), { metric: 'error_rate', op: '<=', threshold: 0.1, unit: '%' });
    assert.equal(parseCondition('uptime_days >= 30').op, '>=');
    assert.equal(parseCondition('mode != 1').op, '!=');
    assert.equal(parseCondition('mode == 1').op, '==');
  });

  it('解析单位 ms/s', () => {
    assert.equal(parseCondition('network_latency > 100ms').unit, 'ms');
    assert.equal(parseCondition('uptime_days > 30s').unit, 's');
  });

  it('非法条件返回 null', () => {
    assert.equal(parseCondition('foo bar'), null);
    assert.equal(parseCondition(''), null);
    assert.equal(parseCondition('> 80'), null);
    assert.equal(parseCondition(123), null);
  });
});

describe('evaluateCondition', () => {
  it('> 阈值判定', () => {
    assert.equal(evaluateCondition('cpu_usage > 80%', { cpu_usage: 92 }), true);
    assert.equal(evaluateCondition('cpu_usage > 80%', { cpu_usage: 50 }), false);
  });

  it('边界：>= 与 ==', () => {
    assert.equal(evaluateCondition('uptime_days >= 30', { uptime_days: 30 }), true);
    assert.equal(evaluateCondition('mode == 1', { mode: 1 }), true);
    assert.equal(evaluateCondition('mode == 1', { mode: 2 }), false);
  });

  it('缺少指标值返回 false（不做静默匹配）', () => {
    assert.equal(evaluateCondition('cpu_usage > 80%', { mem_usage: 10 }), false);
    assert.equal(evaluateCondition('cpu_usage > 80%', {}), false);
  });
});

describe('evaluateRule', () => {
  it('全部条件满足才匹配（AND 语义）', () => {
    assert.equal(evaluateRule(R1, { cpu_usage: 92, mem_usage: 80 }).matched, true);
    assert.equal(evaluateRule(R1, { cpu_usage: 92, mem_usage: 50 }).matched, false);
  });

  it('统计通过条件数', () => {
    const res = evaluateRule(R1, { cpu_usage: 92, mem_usage: 50 });
    assert.equal(res.passed, 1);
    assert.equal(res.total, 2);
    assert.deepEqual(res.results.map(r => r.passed), [true, false]);
  });

  it('空条件规则不匹配', () => {
    assert.equal(evaluateRule({ name: 'X', conditions: [], action: '' }, {}).matched, false);
  });
});

describe('matchRules', () => {
  it('从多条规则中筛出命中并附确定性卦象', () => {
    const rules = [
      { id: 'R1', name: 'A', conditions: ['cpu_usage > 80%'], action: 'a' },
      { id: 'R2', name: 'B', conditions: ['disk_io > 90%'], action: 'b' }
    ];
    const res = matchRules(rules, { cpu_usage: 95, disk_io: 10 });
    const matched = res.filter(r => r.matched);
    assert.equal(matched.length, 1);
    assert.equal(matched[0].rule.id, 'R1');
    assert.match(matched[0].hexagram.bin, /^[01]{6}$/);
    assert.ok(matched[0].hexagram.name);
  });
});

describe('parseTestInput', () => {
  it('解析 metric=value 列表（忽略 % 单位）', () => {
    assert.deepEqual(
      parseTestInput('cpu_usage=92% mem_usage=80% error_rate=0.5'),
      { cpu_usage: 92, mem_usage: 80, error_rate: 0.5 }
    );
  });

  it('空输入返回空对象', () => {
    assert.deepEqual(parseTestInput(''), {});
    assert.deepEqual(parseTestInput(undefined), {});
  });
});

describe('normalizeRules', () => {
  it('补齐 id 与 priority 默认值', () => {
    const cfg = normalizeRules({ rules: [{ name: 'X', conditions: ['a > 1'], action: 'act' }] });
    assert.equal(cfg.rules[0].id, 'R001');
    assert.equal(cfg.rules[0].priority, 'medium');
  });
});

describe('buildRuleConfig', () => {
  it('生成 config 结构并保留规则', () => {
    const cfg = buildRuleConfig([{ id: 'R001', name: 'A', conditions: ['x > 1'], action: 'act', priority: 'high' }], { description: '测试' });
    assert.equal(cfg.description, '测试');
    assert.equal(cfg.rules.length, 1);
    assert.equal(cfg.rules[0].id, 'R001');
  });
});

describe('compileRule', () => {
  it('生成确定性卦象的多语言代码', () => {
    const { encoded, compiled } = compileRule({ name: '服务降级', conditions: ['cpu_usage > 95%'], action: '降级' });
    assert.equal(encoded.bin.length, 6);
    assert.ok(compiled.js.includes('HexLang'));
    assert.ok(compiled.py && compiled.rs && compiled.go);
  });
});
