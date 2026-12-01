import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createHex64ToolRegistry, normalizeToolCall, runToolLoop, validateToolCall } from './deterministic-tools.js';

function toolCall(name, args, id = 'call-1') {
  return {
    id,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  };
}

describe('deterministic tool registry', () => {
  it('exposes only the approved deterministic tools', () => {
    const registry = createHex64ToolRegistry();
    assert.deepEqual(registry.getSchemas().map(tool => tool.function.name), [
      'hex64_encode',
      'hex64_operate',
      'yijing_profile',
      'exact_compute',
    ]);
  });

  it('uses the canonical input-only encoding schema', () => {
    const registry = createHex64ToolRegistry();
    const parameters = registry.getSchemas()[0].function.parameters;
    assert.deepEqual(parameters.required, ['input']);
    assert.equal(parameters.additionalProperties, false);
    assert.deepEqual(Object.keys(parameters.properties), ['input']);
    assert.equal(parameters.properties.input.minLength, 1);
    assert.equal(parameters.properties.input.maxLength, 8000);
    assert.equal(registry.execute('hex64_encode', { input_str: 'CPU overload' }).success, false);
  });

  it('exposes a bounded exact computation schema with paired units', () => {
    const registry = createHex64ToolRegistry();
    const schema = registry.getSchemas().find(tool => tool.function.name === 'exact_compute');
    assert.ok(schema);
    assert.deepEqual(schema.function.parameters.required, ['expression']);
    assert.equal(schema.function.parameters.additionalProperties, false);
    assert.deepEqual(Object.keys(schema.function.parameters.properties), ['expression', 'fromUnit', 'toUnit']);
    assert.equal(schema.function.parameters.properties.expression.maxLength, 512);
    assert.equal(schema.function.parameters.properties.fromUnit.maxLength, 32);
    assert.equal(schema.function.parameters.properties.toUnit.maxLength, 32);
    assert.throws(() => validateToolCall('exact_compute', { expression: '1', fromUnit: 'm' }), /fromUnit.*toUnit|toUnit.*fromUnit|unit/i);
    assert.throws(() => validateToolCall('exact_compute', { expression: '1', toUnit: 'm' }), /fromUnit.*toUnit|toUnit.*fromUnit|unit/i);
    assert.throws(() => validateToolCall('exact_compute', { expression: '1', command: 'whoami' }), /unknown argument/);
  });

  it('executes exact computation and returns structured failures', () => {
    const registry = createHex64ToolRegistry();
    const result = registry.execute('exact_compute', { expression: '0.1 + 0.2' });
    assert.equal(result.success, true);
    assert.equal(result.result.canonical, '0.3');
    assert.equal(result.result.rational, '3/10');

    const converted = registry.execute('exact_compute', { expression: '1.5', fromUnit: 'km', toUnit: 'm' });
    assert.equal(converted.success, true);
    assert.equal(converted.result.canonical, '1500 m');

    const failed = registry.execute('exact_compute', { expression: '1 / 0' });
    assert.equal(failed.success, false);
    assert.equal(failed.code, 'DIVISION_BY_ZERO');
  });

  it('documents bian as the tool-layer XOR contract', () => {
    const registry = createHex64ToolRegistry();
    const operation = registry.getSchemas().find(tool => tool.function.name === 'hex64_operate');
    assert.match(operation.function.description, /bian.*等价 XOR.*secondInput/s);
    assert.throws(() => validateToolCall('hex64_operate', { op: 'bian', input: 'hello' }), /secondInput/);
  });

  it('executes encoding, transformations, and structural profiles', () => {
    const registry = createHex64ToolRegistry();
    const encoded = registry.execute('hex64_encode', { input: 'CPU overload' });
    assert.equal(encoded.success, true);
    assert.match(encoded.result.hexagram.binary, /^[01]{6}$/);

    const transformed = registry.execute('hex64_operate', {
      op: 'cuo', input: 'CPU overload',
    });
    assert.equal(transformed.success, true);
    assert.equal(transformed.result.resultBin, encoded.result.hexagram.binary.split('').map(bit => bit === '1' ? '0' : '1').join(''));

    const profile = registry.execute('yijing_profile', { binary: '111111' });
    assert.equal(profile.success, true);
    assert.equal(profile.result.hexagram.name, '乾');
    assert.equal(profile.result.palace.shi, 6);
    assert.equal(profile.result.palace.ying, 3);
  });

  it('validates approved tool calls without executing them', () => {
    assert.doesNotThrow(() => validateToolCall('yijing_profile', { binary: '111111' }));
    assert.throws(() => validateToolCall('shell_exec', { command: 'whoami' }), /未知工具/);
    assert.throws(() => validateToolCall('yijing_profile', { binary: '111' }), /binary/);
    assert.throws(() => validateToolCall('hex64_operate', { op: 'AND', input: 'a' }), /secondInput/);
  });

  it('rejects unknown tools and invalid arguments', () => {
    const registry = createHex64ToolRegistry();
    assert.equal(registry.execute('shell_exec', { command: 'whoami' }).success, false);
    assert.equal(registry.execute('hex64_operate', { op: 'eval', input: 'x' }).success, false);
    assert.equal(registry.execute('yijing_profile', { binary: '111' }).success, false);
    assert.equal(registry.execute('hex64_encode', { input: '' }).success, false);
  });
});

describe('tool protocol normalization', () => {
  it('normalizes OpenAI, MCP, and Qwen native calls to the same contract', () => {
    const expected = { name: 'hex64_encode', args: { input: 'CPU overload 🚀' } };
    assert.deepEqual(normalizeToolCall(toolCall('hex64_encode', expected.args)), expected);
    assert.deepEqual(normalizeToolCall({ name: 'hex64-encode', arguments: expected.args }), expected);
    const openCall = '<' + 'tool_call>';
    const closeCall = '<' + '/tool_call>';
    const openFunction = '<' + 'function=hex64_encode>';
    const closeFunction = '<' + '/function>';
    const openParameter = '<' + 'parameter=input>';
    const closeParameter = '<' + '/parameter>';
    const qwen = `${openCall}\n${openFunction}\n${openParameter}\nCPU overload 🚀\n${closeParameter}${closeFunction}${closeCall}`;
    assert.deepEqual(normalizeToolCall(qwen), expected);
  });

  it('normalizes the MCP exact-compute alias to the canonical tool name', () => {
    const expected = { name: 'exact_compute', args: { expression: '1 + 1' } };
    assert.deepEqual(normalizeToolCall({ name: 'exact-compute', arguments: expected.args }), expected);
  });

  it('normalizes Qwen exact computation with multiple named parameters', () => {
    const openCall = '<' + 'tool_call>';
    const closeCall = '<' + '/tool_call>';
    const openFunction = '<' + 'function=exact_compute>';
    const closeFunction = '<' + '/function>';
    const closeParameter = '<' + '/parameter>';
    const parameter = (name, value) => '<' + `parameter=${name}>\n${value}\n${closeParameter}`;
    const qwen = `${openCall}\n${openFunction}\n${parameter('expression', '1.5')}${parameter('fromUnit', '千米')}${parameter('toUnit', '米')}${closeFunction}${closeCall}`;
    assert.deepEqual(normalizeToolCall(qwen), {
      name: 'exact_compute',
      args: { expression: '1.5', fromUnit: '千米', toUnit: '米' },
    });
  });

  it('rejects ambiguous, incomplete, or extra Qwen parameters', () => {
    const openCall = '<' + 'tool_call>';
    const closeCall = '<' + '/tool_call>';
    const openFunction = '<' + 'function=hex64_encode>';
    const closeFunction = '<' + '/function>';
    const parameter = name => '<' + `parameter=${name}>`;
    const closeParameter = '<' + '/parameter>';
    const call = body => `${openCall}\n${openFunction}\n${body}${closeFunction}${closeCall}`;
    for (const response of [
      'prefix' + call(`${parameter('input')}\nx\n${closeParameter}`),
      call(`${parameter('input')}\nx\n${closeParameter}junk`),
      call(`${parameter('input')}\nx\n${closeParameter}${parameter('input')}\ny\n${closeParameter}`),
      `${call(`${parameter('input')}\nx\n${closeParameter}`)}${call(`${parameter('input')}\ny\n${closeParameter}`)}`,
    ]) assert.throws(() => normalizeToolCall(response), TypeError);
  });
});

describe('controlled tool loop', () => {
  it('executes a model tool call and resumes with a deterministic result', async () => {
    const registry = createHex64ToolRegistry();
    const requests = [];
    const result = await runToolLoop({
      messages: [{ role: 'user', content: '检查乾卦结构' }],
      tools: registry.getSchemas(),
      executeTool: (name, args) => registry.execute(name, args),
      request: async payload => {
        requests.push(payload);
        if (requests.length === 1) {
          return { role: 'assistant', content: null, tool_calls: [toolCall('yijing_profile', { binary: '111111' })] };
        }
        return { role: 'assistant', content: '乾为天，上乾下乾。' };
      },
    });

    assert.equal(result.reply, '乾为天，上乾下乾。');
    assert.equal(result.rounds, 2);
    assert.equal(result.toolCalls, 1);
    assert.equal(requests[0].tools.length, 4);
    const toolMessage = requests[1].messages.at(-1);
    assert.equal(toolMessage.role, 'tool');
    assert.equal(toolMessage.tool_call_id, 'call-1');
    assert.equal(JSON.parse(toolMessage.content).result.hexagram.name, '乾');
  });

  it('records normalized tool evidence and refuses a stale encoding input', async () => {
    const registry = createHex64ToolRegistry();
    const requests = [];
    let executions = 0;
    const result = await runToolLoop({
      messages: [{ role: 'user', content: 'current input' }],
      currentInput: 'current input',
      tools: registry.getSchemas(),
      executeTool: (name, args) => {
        executions += 1;
        return registry.execute(name, args);
      },
      request: async ({ messages }) => {
        requests.push(messages);
        if (requests.length === 1) return { content: null, tool_calls: [toolCall('hex64_encode', { input: 'stale input' })] };
        return { content: 'done' };
      },
    });

    assert.equal(executions, 0);
    assert.equal(result.toolEvidence[0].success, false);
    assert.match(result.toolEvidence[0].result.error, /current input/);
    assert.equal(JSON.parse(requests[1].at(-1).content).success, false);
  });

  it('normalizes Qwen native XML before controlled execution', async () => {
    const registry = createHex64ToolRegistry();
    const openCall = '<' + 'tool_call>';
    const closeCall = '<' + '/tool_call>';
    const openFunction = '<' + 'function=hex64_encode>';
    const closeFunction = '<' + '/function>';
    const openParameter = '<' + 'parameter=input>';
    const closeParameter = '<' + '/parameter>';
    const call = `${openCall}\n${openFunction}\n${openParameter}\nCPU overload 🚀\n${closeParameter}${closeFunction}${closeCall}`;
    let calls = 0;
    const result = await runToolLoop({
      messages: [{ role: 'user', content: 'CPU overload 🚀' }],
      currentInput: 'CPU overload 🚀',
      tools: registry.getSchemas(),
      executeTool: (name, args) => registry.execute(name, args),
      request: async () => (++calls === 1 ? { content: call } : { content: '[回复] done' }),
    });
    assert.equal(result.reply, '[回复] done');
    assert.equal(result.toolCalls, 1);
    assert.equal(result.toolEvidence[0].name, 'hex64_encode');
    assert.equal(result.toolEvidence[0].success, true);
  });

  it('returns tool errors to the model without executing arbitrary code', async () => {
    const registry = createHex64ToolRegistry();
    let toolPayload;
    const result = await runToolLoop({
      messages: [{ role: 'user', content: 'x' }],
      tools: registry.getSchemas(),
      executeTool: (name, args) => registry.execute(name, args),
      request: async ({ messages }) => {
        if (!messages.some(message => message.role === 'tool')) {
          return { role: 'assistant', content: null, tool_calls: [toolCall('shell_exec', { command: 'whoami' })] };
        }
        toolPayload = JSON.parse(messages.at(-1).content);
        return { role: 'assistant', content: '该工具不可用。' };
      },
    });
    assert.equal(result.reply, '该工具不可用。');
    assert.equal(toolPayload.success, false);
    assert.match(toolPayload.error, /未知工具/);
  });

  it('bounds total tool calls', async () => {
    const registry = createHex64ToolRegistry();
    await assert.rejects(runToolLoop({
      messages: [{ role: 'user', content: 'x' }],
      tools: registry.getSchemas(),
      executeTool: (name, args) => registry.execute(name, args),
      maxToolCalls: 1,
      request: async () => ({
        role: 'assistant', content: null,
        tool_calls: [toolCall('hex64_encode', { input: 'a' }, 'a'), toolCall('hex64_encode', { input: 'b' }, 'b')],
      }),
    }), /tool call limit exceeded/);
  });

  it('bounds model rounds and rejects unresolved tool calls', async () => {
    const registry = createHex64ToolRegistry();
    await assert.rejects(runToolLoop({
      messages: [{ role: 'user', content: 'x' }],
      tools: registry.getSchemas(),
      executeTool: (name, args) => registry.execute(name, args),
      maxRounds: 1,
      request: async () => ({ role: 'assistant', content: null, tool_calls: [toolCall('hex64_encode', { input: 'a' })] }),
    }), /tool round limit exceeded/);
  });

  it('returns a direct answer when no tool is requested', async () => {
    const result = await runToolLoop({
      messages: [{ role: 'user', content: '你好' }],
      tools: [],
      request: async () => ({ role: 'assistant', content: '你好' }),
    });
    assert.equal(result.reply, '你好');
    assert.equal(result.rounds, 1);
    assert.equal(result.toolCalls, 0);
  });
});
