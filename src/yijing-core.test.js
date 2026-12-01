import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { YiJingCore } from './yijing-core.js';
import canonicalHexagrams from '../data/knowledge/canonical/hexagrams.json' with { type: 'json' };
import canonicalLines from '../data/knowledge/canonical/najia-lines.json' with { type: 'json' };

describe('YiJingCore — 结构计算内核', () => {
  const y = new YiJingCore();

  describe('canonical 知识库', () => {
    it('默认内核返回 canonical 卦象与爻记录', () => {
      const hex = y.hexagram('111111');
      assert.equal(hex.id, 'hex-001');
      assert.deepEqual(hex.source_ids, ['S001']);
      assert.equal(hex.shi_yao, 6);
      assert.equal(hex.ying_yao, 3);

      const line = y.lineDetails(1)[0];
      assert.equal(line.id, 'hex-001-line-1');
      assert.equal(line.position, 1);
      assert.equal(line.hexagram_id, 'hex-001');
      assert.deepEqual(line.source_ids, ['S001']);
    });

    it('canonical 数据数量与运行时索引一致', () => {
      assert.equal(canonicalHexagrams.hexagrams.length, 64);
      assert.equal(canonicalLines.lines.length, 384);
      assert.equal(y.hexagramByNumber(64).id, 'hex-064');
      assert.equal(y.lineDetails(64).length, 6);
    });
  });

  describe('层次转换', () => {
    it('两仪映射正确', () => {
      assert.equal(y.liangyi(1).name, '阳');
      assert.equal(y.liangyi('yin').bit, 0);
      assert.throws(() => y.liangyi('x'), TypeError);
    });

    it('四象映射正确', () => {
      assert.equal(y.sixiang(0, 0).name, '老阴');
      assert.equal(y.sixiang(0, 1).name, '少阳');
      assert.equal(y.sixiang(1, 0).name, '少阴');
      assert.equal(y.sixiang(1, 1).name, '老阳');
    });

    it('八卦：3 位二进制映射到卦属性', () => {
      assert.equal(y.trigram('111').name, '乾');
      assert.equal(y.trigram('000').name, '坤');
      assert.equal(y.trigram('111').element, '金');
      assert.throws(() => y.trigram('11'), TypeError);
    });

    it('六十四卦：CC0 数据完整映射', () => {
      assert.equal(y.hexagram('111111').name, '乾');
      assert.equal(y.hexagram('000000').king_wen, 2);
      assert.equal(y.hexagramByNumber(1).binary, '111111');
      assert.throws(() => y.hexagram('xxxxxx'), TypeError);
    });

    it('compose/decompose 互逆', () => {
      const c = y.compose('qian', 'kun');
      assert.equal(c.binary, '111000');
      assert.equal(c.hexagram.name, '泰');
      const d = y.decompose('111000');
      assert.equal(d.lower.name, '乾');
      assert.equal(d.upper.name, '坤');
    });
  });

  describe('卦变运算', () => {
    it('错卦：全爻取反', () => {
      assert.equal(y.cuo('111111'), '000000');
      assert.equal(y.cuo('101010'), '010101');
    });

    it('综卦：次序反转', () => {
      assert.equal(y.zong('100000'), '000001');
      assert.equal(y.zong('111000'), '000111');
    });

    it('互卦：取二三四五爻', () => {
      assert.equal(y.hu('100000'), '000000');
      assert.equal(y.hu('111111'), '111111');
    });

    it('交卦：上下互换', () => {
      assert.equal(y.jiao('111000'), '000111');
      assert.equal(y.jiao(y.jiao('101011')), '101011');
    });

    it('变卦：指定爻位取反，越界报错', () => {
      assert.equal(y.bian('111111', [1, 6]), '011110');
      assert.equal(y.bian('000000', 3), '001000');
      assert.throws(() => y.bian('000000', 7), RangeError);
      assert.throws(() => y.bian('000000', 0), RangeError);
    });

    it('transformations 返回全部派生卦', () => {
      const t = y.transformations('111111');
      assert.equal(t.base.name, '乾');
      assert.equal(t.cuo.name, '坤');
      assert.equal(Object.keys(t).length, 5);
    });
  });

  describe('五行生克', () => {
    it('相生/相克/同/被克关系', () => {
      assert.equal(y.wuxingRelation('木', '火').type, '生');
      assert.equal(y.wuxingRelation('木', '土').type, '克');
      assert.equal(y.wuxingRelation('木', '木').type, '同');
      assert.equal(y.wuxingRelation('木', '水').type, '被生');
      assert.equal(y.wuxingRelation('木', '金').type, '被克');
      assert.equal(y.wuxingRelation('木', '木').type, '同');
    });

    it('生克循环各 5 条', () => {
      assert.equal(y.shengCycle().length, 5);
      assert.equal(y.keCycle().length, 5);
      assert.throws(() => y.wuxingRelation('木', '风'), TypeError);
    });
  });

  describe('八宫/世应/六亲（CC0 数据）', () => {
    it('乾卦世应 = 6/3', () => {
      const p = y.palaceInfo('111111');
      assert.equal(p.shi, 6);
      assert.equal(p.ying, 3);
      assert.equal(p.element, '金');
    });

    it('384 爻数据完整且每卦 6 爻', () => {
      for (let n = 1; n <= 64; n++) {
        const lines = y.lineDetails(n);
        assert.equal(lines.length, 6, `king wen ${n} should have 6 lines`);
        for (const l of lines) {
          assert.ok(['yang', 'yin'].includes(l.yin_yang));
          assert.ok(l.gan_zhi.length === 2);
          assert.ok(l.six_relative);
        }
      }
    });

    it('lineStats 聚合六亲/五行', () => {
      const s = y.lineStats(1);
      assert.equal(s.total, 6);
      assert.ok(Object.keys(s.relatives).length > 0);
      assert.ok(Object.keys(s.elements).length > 0);
    });
  });

  describe('profile 完整档案', () => {
    it('包含所有结构维度且无预测字段', () => {
      const p = y.profile('111111');
      assert.ok(p.hexagram && p.lower && p.upper);
      assert.ok(p.elements.relation);
      assert.ok(p.palace && p.lineStats);
      assert.ok(p.transformations);
      const text = JSON.stringify(p);
      assert.ok(!text.includes('吉') && !text.includes('凶') && !text.includes('预测'));
    });
  });
});
