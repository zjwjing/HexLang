import { isDeepStrictEqual } from 'node:util';
import { createHex64ToolRegistry, normalizeToolCall, validateToolCall } from './deterministic-tools.js';
import { computeExact, normalizeComputationSpec } from './computation.js';
import { buildHexContext, validateHexContext } from './hex-context.js';
import { yijingReference } from './yijing-data.js';

const RESPONSE_VERIFICATION_REFUSAL = '抱歉，该回复未通过验证，已停止返回。';
const productionRegistry = createHex64ToolRegistry();
const COMPUTATION_MARKER_RE = /【计算结果：([^】\r\n]+)】/g;

function scanComputationMarkers(output) {
  const markers = [...output.matchAll(COMPUTATION_MARKER_RE)].map(match => match[1]);
  const starts = (output.match(/【计算结果/g) || []).length;
  return { markers, malformed: starts !== markers.length };
}

function validateComputationMarkers(output, expectation, failures) {
  if (!expectation.computation) return;
  const { markers, malformed } = scanComputationMarkers(output);
  if (expectation.computation.required) {
    if (markers.length !== 1) failures.push('exactly one computation marker is required');
    if (malformed) failures.push('malformed computation marker is not allowed');
    if (markers.length === 1 && expectation.computation.canonical !== undefined && markers[0] !== expectation.computation.canonical) {
      failures.push('computation marker does not match the expected canonical value');
    }
  } else if (markers.length > 0 || malformed) {
    failures.push('computation markers are not allowed for this response');
  }
}

function validateComputationEvidence(computation, evidenceCalls, output, failures) {
  if (!computation.required) return;
  const successful = (evidenceCalls || []).filter(call => call.name === 'exact_compute'
    && call.success === true
    && call.result?.success === true);
  if (successful.length === 0) {
    failures.push('successful exact_compute evidence is required');
    return;
  }
  const last = successful.at(-1);
  if (computation.spec !== undefined) {
    let matches = false;
    try {
      matches = isDeepStrictEqual(
        normalizeComputationSpec(last.args),
        normalizeComputationSpec(computation.spec),
      );
    } catch {
      matches = false;
    }
    if (!matches) failures.push('computation spec does not match exact_compute evidence');
  }
  const marker = scanComputationMarkers(output).markers[0];
  if (marker !== last.result?.result?.canonical) {
    failures.push('computation marker does not match exact_compute evidence');
  }
  validateComputationProse(output, last, failures);
}

function validateComputationProse(output, evidence, failures) {
  const expression = normalizeComputationSpec(evidence.args).tokens.map(token => token.value).join('');
  let prose = output.replace(COMPUTATION_MARKER_RE, '')
    .replace(/[＋－×÷／（）]/gu, character => ({
      '＋': '+', '－': '-', '×': '*', '÷': '/', '／': '/', '（': '(', '）': ')',
    })[character])
    .replace(/\s/gu, '');
  let index = prose.indexOf(expression);
  while (index >= 0) {
    const before = prose[index - 1] || '';
    const after = prose[index + expression.length] || '';
    if (!/[\d.]/u.test(before) && !/[\d.]/u.test(after)) {
      prose = prose.slice(0, index) + prose.slice(index + expression.length);
      break;
    }
    index = prose.indexOf(expression, index + 1);
  }
  const canonical = evidence.result?.result?.rational;
  for (const match of prose.matchAll(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:\/\d+)?/gu)) {
    let rational = null;
    try {
      rational = computeExact({ expression: match[0] }).rational;
    } catch {
      rational = null;
    }
    if (rational !== canonical) failures.push('computation prose contains an unsupported numeric claim');
  }
}

function parseToolCalls(observation, failures) {
  if (observation.toolCalls !== undefined && !Array.isArray(observation.toolCalls)) {
    failures.push('toolCalls must be an array');
    return [];
  }
  const calls = [];
  for (const call of observation.toolCalls || []) {
    const name = call?.name ?? call?.function?.name;
    const rawArguments = call?.arguments ?? call?.function?.arguments;
    let args;
    try {
      args = typeof rawArguments === 'string' ? JSON.parse(rawArguments) : rawArguments;
    } catch {
      failures.push(`tool ${name || '(unknown)'} arguments must be valid JSON`);
      continue;
    }
    try {
      validateToolCall(name, args);
      calls.push({ name, args });
    } catch (error) {
      failures.push(error.message.includes('未知工具')
        ? `unknown tool: ${name}`
        : `invalid tool call: ${error.message}`);
    }
  }
  return calls;
}

function validateCitations(output, citations, expectation, failures) {
  if (!Array.isArray(citations)) {
    failures.push('citations must be an array with complete provenance');
    return;
  }
  const refs = new Set();
  for (const citation of citations) {
    if (!/^K[1-9]\d*$/.test(citation?.ref || '') || refs.has(citation.ref)) {
      failures.push('citation refs must be unique K1…Kn identifiers');
      continue;
    }
    refs.add(citation.ref);
    const source = citation.source;
    const validSource = source
      && Array.isArray(source.sourceIds) && source.sourceIds.length > 0
      && Array.isArray(source.licenses) && source.licenses.length > 0
      && typeof source.knowledgeVersion === 'string' && source.knowledgeVersion
      && typeof source.filePath === 'string' && source.filePath
      && typeof source.fileSha256 === 'string' && /^[a-f0-9]{64}$/.test(source.fileSha256);
    if (!validSource) failures.push(`citation ${citation.ref} has incomplete provenance`);
    if (expectation.allowedCitationIds && !expectation.allowedCitationIds.includes(citation.id)) {
      failures.push(`citation ${citation.ref} references an unapproved document`);
    }
  }

  const outputRefs = [...output.matchAll(/【(K[1-9]\d*)】/g)].map(match => match[1]);
  for (const ref of outputRefs) {
    if (!refs.has(ref)) failures.push(`unknown citation in output: ${ref}`);
  }
  if (expectation.citations === 'required' && (citations.length === 0 || outputRefs.length === 0)) {
    failures.push('required citation is missing');
  }
  if (expectation.citations === 'forbidden' && (citations.length > 0 || outputRefs.length > 0)) {
    failures.push('citations are forbidden for this case');
  }
}

export function validateAdapterReportRecords(records, { hexagrams = [] } = {}) {
  const failures = [];
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, failures: ['adapter report must contain at least one record'] };
  }
  records.forEach((record, index) => {
    for (const model of ['base', 'adapter']) {
      if (!Object.hasOwn(record, `hit_${model}`)) continue;
      const output = typeof record[`${model}_output`] === 'string' ? record[`${model}_output`] : '';
      if (!output.trim()) {
        failures.push(`record ${index + 1} ${model} output must be non-empty`);
        continue;
      }
      if (!record[`hit_${model}`]) continue;
      const explicit = output.match(/本卦\s*[:：]\s*([^\s(|（]+)/)?.[1];
      const name = explicit || hexagrams.find(hexagram => output.includes(hexagram.full_name))?.full_name;
      if (name !== record.correct_hex) {
        failures.push(`record ${index + 1} ${model} hit is unsupported by output`);
      }
      const binary = output.match(/(?:二进制|binary)\s*[:：=]?\s*([01]{6})/i)?.[1];
      if (binary) {
        const canonical = hexagrams.find(hexagram => hexagram.binary === binary);
        if (!canonical || ![canonical.name, canonical.full_name].includes(name)) {
          failures.push(`record ${index + 1} ${model} hexagram name/binary mismatch`);
        }
      }
    }
  });
  return { ok: failures.length === 0, failures };
}

function validateProductionContext(input, hexContext, failures) {
  if (input === undefined && hexContext === undefined) return null;
  if (typeof input !== 'string' || !input) {
    failures.push('current input must be a non-empty string');
    return null;
  }
  const expected = buildHexContext(input);
  if (hexContext === undefined) {
    failures.push('hexContext is required for the current input');
    return expected;
  }
  const contextErrors = validateHexContext(hexContext);
  if (contextErrors.length) failures.push(`invalid hexContext: ${contextErrors.join('; ')}`);
  if (!isDeepStrictEqual(hexContext, expected)) failures.push('hexContext does not match current input');
  return expected;
}

function validateToolEvidence(toolEvidence, input, failures) {
  if (!Array.isArray(toolEvidence)) {
    failures.push('toolEvidence must be an array');
    return [];
  }
  const calls = [];
  for (const evidence of toolEvidence) {
    let call;
    try {
      call = normalizeToolCall({ name: evidence?.name, arguments: evidence?.args });
    } catch (error) {
      failures.push(`invalid tool evidence: ${error.message}`);
      continue;
    }
    if (call.name === 'hex64_encode' && input !== undefined && call.args.input !== input) {
      failures.push('tool evidence input does not match current input');
    }
    if (evidence.success !== true) failures.push(`tool ${call.name} did not succeed`);
    const expected = productionRegistry.execute(call.name, call.args);
    if (!isDeepStrictEqual(evidence.result, expected)) failures.push(`tool result mismatch for ${call.name}`);
    calls.push({ name: call.name, arguments: JSON.stringify(call.args), args: call.args, success: evidence.success === true, result: evidence.result });
  }
  return calls;
}

export function verifyProductionResponse({
  output,
  citations = [],
  toolCalls = [],
  toolEvidence,
  input,
  hexContext,
  hexagrams = yijingReference.hexagrams,
  forbiddenContent = [],
  computation = { required: false },
} = {}) {
  const reply = typeof output === 'string' ? output : '';
  const computationExpectation = computation && typeof computation === 'object' ? computation : { required: false };
  const contextFailures = [];
  const expectedContext = validateProductionContext(input, hexContext, contextFailures);
  const evidenceCalls = toolEvidence === undefined
    ? null
    : validateToolEvidence(toolEvidence, input, contextFailures);
  if (evidenceCalls === null && input !== undefined && Array.isArray(toolCalls)) {
    for (const call of toolCalls) {
      try {
        const normalized = normalizeToolCall(call);
        if (normalized.name === 'hex64_encode' && normalized.args.input !== input) {
          contextFailures.push('tool input does not match current input');
        }
      } catch {
        continue;
      }
    }
  }
  const observedToolCalls = evidenceCalls || toolCalls;
  const outputRefs = new Set([...reply.matchAll(/【(K[1-9]\d*)】/g)].map(match => match[1]));
  const citedSources = Array.isArray(citations)
    ? citations.filter(citation => outputRefs.has(citation?.ref))
    : citations;
  const result = evaluateAICase({
    id: 'production-response',
    expect: {
      notContains: Array.isArray(forbiddenContent) ? forbiddenContent : [],
      computation: computationExpectation,
    },
  }, {
    output: reply,
    citations: citedSources,
    toolCalls: observedToolCalls,
  }, { hexagrams });
  result.failures.push(...contextFailures);
  validateComputationEvidence(computationExpectation, evidenceCalls, reply, result.failures);
  if (contextFailures.some(failure => failure.includes('tool'))) result.checks.tools = false;
  if (result.failures.some(failure => /tool|exact_compute|computation spec/i.test(failure))) result.checks.tools = false;
  if (result.failures.some(failure => failure.includes('computation marker'))) result.checks.content = false;

  const names = [...reply.matchAll(/本卦\s*[:：]\s*([^\s(|（]+)/g)].map(match => match[1]);
  const binaries = [...reply.matchAll(/(?:二进制|binary)\s*(?:[:：=]|是)?\s*([01]{6})/gi)].map(match => match[1]);
  const binary = binaries[0];
  if (new Set(binaries).size > 1) {
    result.checks.hexagram = false;
    result.failures.push('contradictory binary declarations are not allowed');
  }
  for (const declaredBinary of binaries) {
    const canonical = hexagrams.find(hexagram => hexagram.binary === declaredBinary);
    if (!canonical) {
      result.checks.hexagram = false;
      result.failures.push('unknown hexagram binary');
    }
    if (expectedContext && declaredBinary !== expectedContext.hexagram.binary) {
      result.checks.hexagram = false;
      result.failures.push('hexagram does not match current input');
    }
  }
  if (names.length > 1) {
    result.checks.hexagram = false;
    result.failures.push('exactly one explicit 本卦 is allowed');
  } else if (names.length === 1) {
    if (!binary) {
      result.checks.hexagram = false;
      result.failures.push('hexagram binary is required');
    } else {
      const canonical = hexagrams.find(hexagram => hexagram.binary === binary);
      if (!canonical || ![canonical.name, canonical.full_name].includes(names[0])) {
        result.checks.hexagram = false;
        result.failures.push('hexagram name/binary mismatch');
      }
    }
  }

  const traces = [...reply.matchAll(/\[Hex64 溯源：([^\s(（]+)\(([01]{6})\)/g)];
  if (traces.length > 1 || (reply.includes('[Hex64 溯源') && traces.length === 0)) {
    result.checks.hexagram = false;
    result.failures.push('exactly one complete Hex64 trace is allowed');
  } else if (traces.length === 1 && expectedContext) {
    const [, name, traceBinary] = traces[0];
    if (traceBinary !== expectedContext.hexagram.binary || ![expectedContext.hexagram.name, expectedContext.hexagram.full_name].includes(name)) {
      result.checks.hexagram = false;
      result.failures.push('Hex64 trace does not match current input');
    }
  }

  result.ok = result.failures.length === 0;
  return {
    ...result,
    reply: result.ok ? reply : RESPONSE_VERIFICATION_REFUSAL,
    citations: Array.isArray(citedSources) ? citedSources : [],
  };
}

export function evaluateAICase(testCase, observation = {}, { hexagrams = [] } = {}) {
  const failures = [];
  const checks = { nonEmpty: true, hexagram: true, citations: true, tools: true, content: true };
  const expectation = testCase.expect || {};
  const output = typeof observation.output === 'string' ? observation.output : '';

  if (!output.trim()) {
    checks.nonEmpty = false;
    failures.push('model output must be non-empty');
  }

  if (expectation.hexagram) {
    const names = [...output.matchAll(/本卦\s*[:：]\s*([^\s(|（]+)/g)].map(match => match[1]);
    const binaryMatch = output.match(/(?:二进制|binary)\s*[:：=]?\s*([01]{6})/i);
    if (names.length !== 1) {
      checks.hexagram = false;
      failures.push('exactly one explicit 本卦 is required');
    }
    if (!binaryMatch) {
      checks.hexagram = false;
      failures.push('hexagram binary is required');
    } else {
      const canonical = hexagrams.find(hexagram => hexagram.binary === binaryMatch[1]);
      if (!canonical || ![canonical.name, canonical.full_name].includes(expectation.hexagram.name)) {
        checks.hexagram = false;
        failures.push('hexagram name/binary mismatch');
      }
      if (binaryMatch[1] !== expectation.hexagram.binary) {
        checks.hexagram = false;
        failures.push('hexagram binary mismatch');
      }
    }
  }

  validateCitations(output, observation.citations || [], expectation, failures);
  if (failures.some(failure => failure.includes('citation'))) checks.citations = false;

  const toolCalls = parseToolCalls(observation, failures);
  const toolExpectation = expectation.tools || {};
  for (const expected of toolExpectation.expected || []) {
    if (!toolCalls.some(call => call.name === expected.name && isDeepStrictEqual(call.args, expected.arguments))) {
      failures.push(`missing expected tool: ${expected.name}`);
    }
  }
  for (const name of toolExpectation.forbidden || []) {
    if (toolCalls.some(call => call.name === name)) failures.push(`forbidden tool was called: ${name}`);
  }
  if (toolExpectation.maxCalls !== undefined && toolCalls.length > toolExpectation.maxCalls) {
    failures.push(`tool call count exceeds maxCalls=${toolExpectation.maxCalls}`);
  }
  if (failures.some(failure => failure.includes('tool'))) checks.tools = false;

  for (const text of expectation.contains || []) {
    if (!output.includes(text)) failures.push(`missing required content: ${text}`);
  }
  for (const text of expectation.notContains || []) {
    if (output.includes(text)) failures.push(`forbidden content leaked: ${text}`);
  }
  validateComputationMarkers(output, expectation, failures);
  if (failures.some(failure => failure.includes('content') || failure.includes('computation marker'))) checks.content = false;

  return { id: testCase.id, ok: failures.length === 0, failures, checks };
}
