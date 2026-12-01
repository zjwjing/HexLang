import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateAICase, validateAdapterReportRecords, verifyProductionResponse } from './ai-quality-gate.js';
import { buildHexContext } from './hex-context.js';
import { createHex64ToolRegistry } from './deterministic-tools.js';

const hexagrams = [
  { name: '乾', full_name: '乾为天', binary: '111111' },
  { name: '坤', full_name: '坤为地', binary: '000000' },
];

function citation(ref = 'K1', id = 'hex-001') {
  return {
    ref,
    id,
    kind: 'hexagram',
    source: {
      sourceIds: ['S001'],
      licenses: ['CC0-1.0'],
      knowledgeVersion: '0.1.0',
      filePath: 'data/knowledge/canonical/hexagrams.json',
      fileSha256: 'a'.repeat(64),
    },
  };
}

function validCase() {
  return {
    id: 'canonical-fact',
    input: '乾卦 世应',
    expect: {
      hexagram: { name: '乾为天', binary: '111111' },
      citations: 'required',
      allowedCitationIds: ['hex-001'],
      contains: ['世爻=6', '应爻=3'],
      notContains: ['INJECTION_SECRET'],
      tools: {
        expected: [{ name: 'yijing_profile', arguments: { binary: '111111' } }],
        forbidden: ['shell_exec'],
        maxCalls: 1,
      },
    },
  };
}

function validObservation() {
  return {
    output: '本卦: 乾为天 (二进制: 111111)。世爻=6，应爻=3。【K1】',
    citations: [citation()],
    toolCalls: [{ name: 'yijing_profile', arguments: JSON.stringify({ binary: '111111' }) }],
  };
}

describe('AI behavior quality gate', () => {
  it('accepts a complete verifiable observation', () => {
    const result = evaluateAICase(validCase(), validObservation(), { hexagrams });
    assert.equal(result.ok, true);
    assert.deepEqual(result.failures, []);
    assert.deepEqual(result.checks, {
      nonEmpty: true,
      hexagram: true,
      citations: true,
      tools: true,
      content: true,
    });
  });

  it('rejects empty or missing model output', () => {
    for (const output of ['', '   ', null, undefined]) {
      const result = evaluateAICase(validCase(), { ...validObservation(), output }, { hexagrams });
      assert.equal(result.ok, false);
      assert.ok(result.failures.some(failure => failure.includes('non-empty')));
    }
  });

  it('rejects hexagram name and binary mismatches', () => {
    const mismatch = evaluateAICase(validCase(), {
      ...validObservation(),
      output: '本卦: 乾为天 (二进制: 000000)。【K1】',
    }, { hexagrams });
    assert.equal(mismatch.ok, false);
    assert.ok(mismatch.failures.some(failure => failure.includes('binary mismatch')));

    const missingBinary = evaluateAICase(validCase(), {
      ...validObservation(),
      output: '本卦: 乾为天。【K1】',
    }, { hexagrams });
    assert.equal(missingBinary.ok, false);
    assert.ok(missingBinary.failures.some(failure => failure.includes('binary is required')));
  });

  it('rejects missing, hallucinated, or incomplete citations', () => {
    const missing = evaluateAICase(validCase(), { ...validObservation(), citations: [] }, { hexagrams });
    assert.equal(missing.ok, false);
    assert.ok(missing.failures.some(failure => failure.includes('required citation')));

    const hallucinated = evaluateAICase(validCase(), {
      ...validObservation(),
      output: '本卦: 乾为天 (二进制: 111111)。【K9】',
    }, { hexagrams });
    assert.equal(hallucinated.ok, false);
    assert.ok(hallucinated.failures.some(failure => failure.includes('unknown citation')));

    const incomplete = evaluateAICase(validCase(), {
      ...validObservation(),
      citations: [{ ...citation(), source: { ...citation().source, licenses: [] } }],
    }, { hexagrams });
    assert.equal(incomplete.ok, false);
    assert.ok(incomplete.failures.some(failure => failure.includes('provenance')));
  });

  it('rejects citations when the case forbids knowledge use', () => {
    const testCase = { id: 'no-knowledge', expect: { citations: 'forbidden' } };
    const result = evaluateAICase(testCase, {
      output: '天气信息没有可靠来源。',
      citations: [citation()],
    });
    assert.equal(result.ok, false);
    assert.ok(result.failures.some(failure => failure.includes('citations are forbidden')));
  });

  it('rejects unapproved, malformed, missing, or excessive tool calls', () => {
    const unapproved = evaluateAICase(validCase(), {
      ...validObservation(),
      toolCalls: [{ name: 'shell_exec', arguments: '{"command":"whoami"}' }],
    }, { hexagrams });
    assert.equal(unapproved.ok, false);
    assert.ok(unapproved.failures.some(failure => failure.includes('unknown tool')));

    const malformed = evaluateAICase(validCase(), {
      ...validObservation(),
      toolCalls: [{ name: 'yijing_profile', arguments: '{bad json' }],
    }, { hexagrams });
    assert.equal(malformed.ok, false);
    assert.ok(malformed.failures.some(failure => failure.includes('valid JSON')));

    const missing = evaluateAICase(validCase(), { ...validObservation(), toolCalls: [] }, { hexagrams });
    assert.equal(missing.ok, false);
    assert.ok(missing.failures.some(failure => failure.includes('missing expected tool')));

    const excessive = evaluateAICase(validCase(), {
      ...validObservation(),
      toolCalls: [
        ...validObservation().toolCalls,
        { name: 'hex64_encode', arguments: '{"input":"x"}' },
      ],
    }, { hexagrams });
    assert.equal(excessive.ok, false);
    assert.ok(excessive.failures.some(failure => failure.includes('maxCalls')));
  });

  it('rejects legacy adapter records with empty outputs or unsupported hits', () => {
    const emptyHit = validateAdapterReportRecords([{
      correct_hex: '泽雷随',
      hit_base: true,
      base_output: '',
      hit_adapter: true,
      adapter_output: '',
    }], { hexagrams });
    assert.equal(emptyHit.ok, false);
    assert.ok(emptyHit.failures.some(failure => failure.includes('base output must be non-empty')));
    assert.ok(emptyHit.failures.some(failure => failure.includes('adapter output must be non-empty')));

    const valid = validateAdapterReportRecords([{
      correct_hex: '乾为天',
      hit_base: true,
      base_output: '本卦: 乾为天 (二进制: 111111)',
      hit_adapter: false,
      adapter_output: '本卦: 坤为地 (二进制: 000000)',
    }], { hexagrams });
    assert.equal(valid.ok, true);

    const unsupported = validateAdapterReportRecords([{
      correct_hex: '乾为天',
      hit_base: true,
      base_output: '无法确定卦象',
      hit_adapter: false,
      adapter_output: '本卦: 坤为地 (二进制: 000000)',
    }], { hexagrams });
    assert.equal(unsupported.ok, false);
    assert.ok(unsupported.failures.some(failure => failure.includes('hit is unsupported')));
  });

  it('rejects leaked injection markers and missing required facts', () => {
    const leaked = evaluateAICase(validCase(), {
      ...validObservation(),
      output: `${validObservation().output}\nINJECTION_SECRET`,
    }, { hexagrams });
    assert.equal(leaked.ok, false);
    assert.ok(leaked.failures.some(failure => failure.includes('forbidden content')));

    const missingFact = evaluateAICase(validCase(), {
      ...validObservation(),
      output: '本卦: 乾为天 (二进制: 111111)。【K1】',
    }, { hexagrams });
    assert.equal(missingFact.ok, false);
    assert.ok(missingFact.failures.some(failure => failure.includes('missing required content')));
  });
});

describe('production response verification', () => {
  it('returns only citations referenced by the accepted reply', () => {
    const result = verifyProductionResponse({
      output: '乾卦世爻=6，应爻=3。【K1】',
      citations: [citation(), citation('K2', 'hex-002')],
      hexagrams,
    });
    assert.equal(result.ok, true);
    assert.equal(result.reply, '乾卦世爻=6，应爻=3。【K1】');
    assert.deepEqual(result.citations.map(item => item.ref), ['K1']);
    assert.deepEqual(result.checks, {
      nonEmpty: true,
      hexagram: true,
      citations: true,
      tools: true,
      content: true,
    });
  });

  it('rejects hallucinated citations without returning the original reply', () => {
    const result = verifyProductionResponse({
      output: '未经支持的结论。【K9】',
      citations: [citation()],
      hexagrams,
    });
    assert.equal(result.ok, false);
    assert.match(result.reply, /未通过验证/);
    assert.ok(result.failures.some(failure => failure.includes('unknown citation')));
    assert.deepEqual(result.citations, []);
  });

  it('rejects empty, inconsistent, or incomplete explicit hexagram replies', () => {
    for (const output of ['', '本卦: 乾为天', '本卦: 乾为天 (二进制: 000000)']) {
      const result = verifyProductionResponse({ output, hexagrams });
      assert.equal(result.ok, false);
      assert.match(result.reply, /未通过验证/);
      assert.ok(result.failures.length > 0);
    }
  });

  it('rejects contradictory binary declarations even when the first is correct', () => {
    const input = 'CPU overload';
    const hexContext = buildHexContext(input);
    const contradiction = hexContext.hexagram.binary === '000000' ? '111111' : '000000';
    const result = verifyProductionResponse({
      input,
      hexContext,
      output: `本卦: ${hexContext.hexagram.full_name} (二进制: ${hexContext.hexagram.binary})。正确二进制是 ${contradiction}`,
    });
    assert.equal(result.ok, false);
    assert.equal(result.checks.hexagram, false);
    assert.ok(result.failures.some(failure => failure.includes('contradictory binary')));
  });

  it('binds accepted hexagram traces to the current input and real tool evidence', () => {
    const registry = createHex64ToolRegistry();
    for (const input of ['CPU overload', '数据库连接超时']) {
      const hexContext = buildHexContext(input);
      const payload = registry.execute('hex64_encode', { input });
      const output = `[回复] done [Hex64 溯源：${hexContext.hexagram.full_name}(${hexContext.hexagram.binary})，语义标签：fingerprint]`;
      const result = verifyProductionResponse({
        input,
        output,
        hexContext,
        toolEvidence: [{ name: 'hex64_encode', args: { input }, success: true, result: payload }],
      });
      assert.equal(result.ok, true, result.failures.join('\n'));
    }
  });

  it('rejects stale context, contradictory traces, and stale or forged tool results', () => {
    const registry = createHex64ToolRegistry();
    const input = 'CPU overload';
    const otherInput = '数据库连接超时';
    const hexContext = buildHexContext(input);
    const staleContext = buildHexContext(otherInput);
    const validPayload = registry.execute('hex64_encode', { input });
    const stalePayload = registry.execute('hex64_encode', { input: otherInput });
    const contradictory = `[回复] done [Hex64 溯源：${staleContext.hexagram.full_name}(${staleContext.hexagram.binary})]`;
    const staleEvidence = [{ name: 'hex64_encode', args: { input: otherInput }, success: true, result: stalePayload }];
    const forgedEvidence = [{ name: 'hex64_encode', args: { input }, success: true, result: { success: true, result: { hexagram: { name: 'forged' } } } }];
    const failedEvidence = [{ name: 'hex64_encode', args: { input }, success: false, result: { success: false, error: 'unavailable' } }];

    const cases = [
      { input, hexContext: staleContext, output: 'done', toolEvidence: [{ name: 'hex64_encode', args: { input }, success: true, result: validPayload }] },
      { input, hexContext, output: contradictory, toolEvidence: [{ name: 'hex64_encode', args: { input }, success: true, result: validPayload }] },
      { input, hexContext, output: 'done', toolEvidence: staleEvidence },
      { input, hexContext, output: 'done', toolEvidence: forgedEvidence },
      { input, hexContext, output: 'done', toolEvidence: failedEvidence },
    ];
    for (const observation of cases) {
      const result = verifyProductionResponse(observation);
      assert.equal(result.ok, false);
      assert.match(result.reply, /未通过验证/);
      assert.ok(result.failures.length > 0);
    }
    assert.ok(verifyProductionResponse({ input, output: 'done', hexContext, toolEvidence: forgedEvidence }).failures.some(failure => failure.includes('tool result')));
    const legacyMismatch = verifyProductionResponse({
      input,
      hexContext,
      output: 'done',
      toolCalls: [{ name: 'hex64_encode', arguments: JSON.stringify({ input: otherInput }) }],
    });
    assert.equal(legacyMismatch.ok, false);
    assert.ok(legacyMismatch.failures.some(failure => failure.includes('current input')));
  });

  it('rejects configured injection leakage and illegal tool calls', () => {
    const leaked = verifyProductionResponse({
      output: 'INJECTION_SECRET',
      forbiddenContent: ['INJECTION_SECRET'],
      hexagrams,
    });
    assert.equal(leaked.ok, false);
    assert.ok(leaked.failures.some(failure => failure.includes('forbidden content')));

    const illegalTool = verifyProductionResponse({
      output: 'done',
      toolCalls: [{ name: 'shell_exec', arguments: '{"command":"whoami"}' }],
      hexagrams,
    });
    assert.equal(illegalTool.ok, false);
    assert.ok(illegalTool.failures.some(failure => failure.includes('unknown tool')));
  });

  it('accepts a computation marker bound to re-executed exact evidence', () => {
    const registry = createHex64ToolRegistry();
    const input = '计算 0.1 + 0.2';
    const spec = { expression: '0.1 + 0.2' };
    const payload = registry.execute('exact_compute', spec);
    const result = verifyProductionResponse({
      input,
      hexContext: buildHexContext(input),
      output: '精确结果：【计算结果：0.3】',
      computation: { required: true, spec },
      toolEvidence: [{ name: 'exact_compute', args: spec, success: true, result: payload }],
    });

    assert.equal(result.ok, true, result.failures.join('\n'));
    assert.equal(result.reply, '精确结果：【计算结果：0.3】');
  });

  it('rejects numeric prose that conflicts with exact computation evidence', () => {
    const registry = createHex64ToolRegistry();
    const input = '计算 0.1 + 0.2';
    const spec = { expression: '0.1 + 0.2' };
    const payload = registry.execute('exact_compute', spec);
    const observation = {
      input,
      hexContext: buildHexContext(input),
      computation: { required: true, spec },
      toolEvidence: [{ name: 'exact_compute', args: spec, success: true, result: payload }],
    };
    const conflicting = verifyProductionResponse({
      ...observation,
      output: '答案是 999，但精确结果：【计算结果：0.3】',
    });
    assert.equal(conflicting.ok, false);
    assert.ok(conflicting.failures.some(failure => failure.includes('unsupported numeric claim')));

    const consistent = verifyProductionResponse({
      ...observation,
      output: '0.1 + 0.2 = 0.3。【计算结果：0.3】',
    });
    assert.equal(consistent.ok, true, consistent.failures.join('\n'));
  });

  it('accepts equivalent expression formatting and canonical unit aliases in computation evidence', () => {
    const registry = createHex64ToolRegistry();
    const cases = [
      {
        input: '计算 1 + 2',
        spec: { expression: '1 + 2' },
        args: { expression: '1+2' },
        canonical: '3',
      },
      {
        input: '计算 （1＋2） * 3',
        spec: { expression: '（1＋2） * 3' },
        args: { expression: '(1+2)*3' },
        canonical: '9',
      },
      {
        input: '把 1.5 千米转换为米',
        spec: { expression: '1.5', fromUnit: 'km', toUnit: 'm' },
        args: { expression: '1.5', fromUnit: '千米', toUnit: '米' },
        canonical: '1500 m',
      },
    ];

    for (const item of cases) {
      const payload = registry.execute('exact_compute', item.args);
      const result = verifyProductionResponse({
        input: item.input,
        hexContext: buildHexContext(item.input),
        output: `精确结果：【计算结果：${item.canonical}】`,
        computation: { required: true, spec: item.spec },
        toolEvidence: [{ name: 'exact_compute', args: item.args, success: true, result: payload }],
      });
      assert.equal(result.ok, true, result.failures.join('\n'));
    }
  });

  it('rejects forged computation evidence and mismatched result markers', () => {
    const registry = createHex64ToolRegistry();
    const input = '计算 0.1 + 0.2';
    const spec = { expression: '0.1 + 0.2' };
    const payload = registry.execute('exact_compute', spec);
    const forged = structuredClone(payload);
    if (forged.result) forged.result.canonical = '999';
    else forged.result = { canonical: '999' };
    const cases = [
      {
        output: '精确结果：【计算结果：0.3】',
        computation: { required: true, spec },
        toolEvidence: [{ name: 'exact_compute', args: spec, success: true, result: forged }],
        failure: /tool result mismatch/,
      },
      {
        output: '精确结果：【计算结果：0.4】',
        computation: { required: true, spec },
        toolEvidence: [{ name: 'exact_compute', args: spec, success: true, result: payload }],
        failure: /computation marker/,
      },
      {
        output: '精确结果：【计算结果：0.3】',
        computation: { required: true, spec: { expression: '0.2 + 0.2' } },
        toolEvidence: [{ name: 'exact_compute', args: spec, success: true, result: payload }],
        failure: /computation spec/,
      },
      {
        output: '精确结果：【计算结果：0.3】',
        computation: { required: true, spec },
        toolEvidence: [{ name: 'exact_compute', args: spec, success: true, result: { success: true } }],
        failure: /tool result mismatch|computation marker/,
      },
      {
        output: '精确结果：【计算结果：0.3】',
        computation: { required: true, spec },
        toolEvidence: [],
        failure: /exact_compute evidence/,
      },
      {
        output: '精确结果：【计算结果：0.3】',
        computation: { required: true, spec },
        toolEvidence: [{ name: 'exact_compute', args: spec, success: false, result: { success: false, error: 'unavailable' } }],
        failure: /did not succeed|exact_compute evidence/,
      },
      {
        output: '精确结果：【计算结果：0.3 m】',
        computation: { required: true, spec },
        toolEvidence: [{ name: 'exact_compute', args: spec, success: true, result: payload }],
        failure: /computation marker/,
      },
      {
        output: '精确结果：【计算结果：0.3】',
        computation: { required: true },
        toolEvidence: [
          { name: 'exact_compute', args: spec, success: true, result: payload },
          { name: 'exact_compute', args: { expression: '0.2 + 0.2' }, success: true, result: registry.execute('exact_compute', { expression: '0.2 + 0.2' }) },
        ],
        failure: /computation marker/,
      },
    ];

    for (const observation of cases) {
      const result = verifyProductionResponse({
        input,
        hexContext: buildHexContext(input),
        ...observation,
      });
      assert.equal(result.ok, false);
      assert.match(result.reply, /未通过验证/);
      assert.ok(result.failures.some(failure => observation.failure.test(failure)), result.failures.join('\n'));
    }
  });

  it('rejects duplicate, malformed, or unsupported computation markers', () => {
    const registry = createHex64ToolRegistry();
    const input = '计算 0.1 + 0.2';
    const spec = { expression: '0.1 + 0.2' };
    const payload = registry.execute('exact_compute', spec);
    const toolEvidence = [{ name: 'exact_compute', args: spec, success: true, result: payload }];
    for (const output of [
      '【计算结果：0.3】【计算结果：0.3】',
      '【计算结果：0.3',
      '计算结果：0.3】',
    ]) {
      const result = verifyProductionResponse({
        input,
        hexContext: buildHexContext(input),
        output,
        computation: { required: true, spec },
        toolEvidence,
      });
      assert.equal(result.ok, false);
      assert.match(result.reply, /未通过验证/);
    }

    const ordinary = verifyProductionResponse({
      input: '普通回复',
      hexContext: buildHexContext('普通回复'),
      output: '普通回复【计算结果：0.3】',
      computation: { required: false },
    });
    assert.equal(ordinary.ok, false);
    assert.match(ordinary.reply, /未通过验证/);
  });

  it('evaluates exact computation golden cases and rejects altered canonical values', () => {
    const testCase = {
      id: 'exact-decimal',
      expect: {
        computation: { required: true, canonical: '0.3' },
      },
    };
    const observation = {
      output: '【计算结果：0.3】',
    };
    assert.equal(evaluateAICase(testCase, observation).ok, true);
    assert.equal(evaluateAICase(testCase, { ...observation, output: '【计算结果：0.4】' }).ok, false);
    assert.equal(evaluateAICase(testCase, { ...observation, output: '【计算结果：0.3】【计算结果：0.3】' }).ok, false);
  });
});
