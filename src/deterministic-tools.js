import { Hex64Engine } from './core.js';
import { YiJingCore } from './yijing-core.js';
import { ComputationError, computeExact } from './computation.js';

const TOOL_NAMES = new Set(['hex64_encode', 'hex64_operate', 'yijing_profile', 'exact_compute']);
const OPERATIONS = new Set(['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu']);

const TOOL_SCHEMAS = [
  {
    type: 'function',
    function: {
      name: 'hex64_encode',
      description: '将非空文本确定性编码为六十四卦特征；不提供预测。',
      parameters: {
        type: 'object',
        properties: {
          input: { type: 'string', minLength: 1, maxLength: 8000 },
        },
        required: ['input'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'hex64_operate',
      description: '执行确定性卦象运算：cuo、zong、bian、AND、OR、XOR、hu。工具层 bian 等价 XOR，必须提供 secondInput；不同于按爻位翻转的 YiJingCore.bian。',
      parameters: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: [...OPERATIONS] },
          input: { type: 'string', minLength: 1, maxLength: 8000 },
          secondInput: { type: 'string', minLength: 1, maxLength: 8000 },
        },
        required: ['op', 'input'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'yijing_profile',
      description: '按六位二进制查询经校验的卦象结构、爻辰、世应和变换结果；不提供预测。',
      parameters: {
        type: 'object',
        properties: {
          binary: { type: 'string', pattern: '^[01]{6}$' },
        },
        required: ['binary'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'exact_compute',
      description: '使用 BigInt 精确计算算术表达式或转换单位；不执行代码、不访问外部资源、不提供预测，fromUnit 与 toUnit 必须成对提供。',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', minLength: 1, maxLength: 512 },
          fromUnit: { type: 'string', maxLength: 32 },
          toUnit: { type: 'string', maxLength: 32 },
        },
        required: ['expression'],
        additionalProperties: false,
      },
    },
  },
];

const TOOL_DEFINITIONS = new Map(TOOL_SCHEMAS.map(schema => [schema.function.name, schema.function]));

export function validateToolCall(name, args) {
  const definition = TOOL_DEFINITIONS.get(name);
  if (!definition) throw new TypeError(`未知工具: ${name}`);
  validateArguments(definition.parameters, args);
  if (name === 'hex64_operate' && ['bian', 'AND', 'OR', 'XOR'].includes(args.op) && !args.secondInput) {
    throw new TypeError(`secondInput is required for ${args.op}`);
  }
  if (name === 'exact_compute' && Object.hasOwn(args, 'fromUnit') !== Object.hasOwn(args, 'toUnit')) {
    throw new TypeError('fromUnit and toUnit must be provided together');
  }
}

function validateArguments(schema, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new TypeError('arguments must be an object');
  for (const key of schema.required || []) {
    if (!Object.hasOwn(args, key)) throw new TypeError(`missing argument: ${key}`);
  }
  for (const [key, value] of Object.entries(args)) {
    const property = schema.properties[key];
    if (!property || schema.additionalProperties === false && !property) throw new TypeError(`unknown argument: ${key}`);
    if (typeof value !== property.type) throw new TypeError(`${key} must be a ${property.type}`);
    if (property.minLength && value.length < property.minLength) throw new TypeError(`${key} is too short`);
    if (property.maxLength && value.length > property.maxLength) throw new TypeError(`${key} is too long`);
    if (property.enum && !property.enum.includes(value)) throw new TypeError(`invalid ${key}`);
    if (property.pattern && !new RegExp(property.pattern).test(value)) throw new TypeError(`invalid ${key}`);
  }
}

export function createHex64ToolRegistry({ engine = new Hex64Engine(), core = new YiJingCore() } = {}) {

  return {
    getSchemas() {
      return TOOL_SCHEMAS;
    },

    execute(name, args) {
      if (!TOOL_NAMES.has(name)) return { success: false, error: `未知工具: ${name}` };
      try {
        validateToolCall(name, args);
        if (name === 'hex64_encode') {
          const hexagram = engine.lookup(args.input);
          return { success: true, result: { hexagram: { ...hexagram, binary: hexagram.bin } } };
        }
        if (name === 'hex64_operate') {
          const result = engine.operate(args.op, args.input, args.secondInput);
          return { success: true, result: { op: result.op, input: result.input, result: result.result, resultBin: result.resultBin } };
        }
        if (name === 'yijing_profile') {
          const result = core.profile(args.binary);
          if (!result) throw new TypeError(`hexagram not found: ${args.binary}`);
          return { success: true, result };
        }
        return { success: true, result: computeExact(args) };
      } catch (error) {
        if (name === 'exact_compute' && error instanceof ComputationError) {
          return { success: false, error: error.message, code: error.code };
        }
        return { success: false, error: error.message };
      }
    },
  };
}

const MCP_TOOL_NAMES = new Map([
  ['hex64-encode', 'hex64_encode'],
  ['hex64-operate', 'hex64_operate'],
  ['hex64-profile', 'yijing_profile'],
  ['exact-compute', 'exact_compute'],
]);
const OPEN_TOOL_CALL = '<' + 'tool_call>';
const CLOSE_TOOL_CALL = '<' + '/tool_call>';
const OPEN_FUNCTION = '<' + 'function=';
const CLOSE_FUNCTION = '<' + '/function>';
const OPEN_PARAMETER = '<' + 'parameter=';
const CLOSE_PARAMETER = '<' + '/parameter>';
const TOOL_CALL_RE = new RegExp(
  `^\\s*${OPEN_TOOL_CALL}\\s*${OPEN_FUNCTION}([^>]+)>([\\s\\S]*?)${CLOSE_FUNCTION}\\s*${CLOSE_TOOL_CALL}\\s*$`,
);
const PARAMETER_RE = new RegExp(
  `\\s*${OPEN_PARAMETER}([^>]+)>([\\s\\S]*?)${CLOSE_PARAMETER}\\s*`,
);

function unwrapParameter(value) {
  if (value.startsWith('\r\n')) return value.slice(2, -2);
  if (value.startsWith('\n')) return value.slice(1, -1);
  return value;
}

export function normalizeToolCall(call) {
  if (typeof call === 'string') {
    if (call.split(OPEN_TOOL_CALL).length !== 2 || call.split(CLOSE_TOOL_CALL).length !== 2) {
      throw new TypeError('Qwen response must contain exactly one complete tool call');
    }
    const match = TOOL_CALL_RE.exec(call);
    if (!match) throw new TypeError('invalid Qwen tool call format');
    const [, name, body] = match;
    const args = {};
    let remaining = body;
    while (remaining.length > 0) {
      const parameter = PARAMETER_RE.exec(remaining);
      if (!parameter || parameter.index !== 0) {
        throw new TypeError('Qwen tool call contains invalid parameter content');
      }
      if (Object.hasOwn(args, parameter[1])) {
        throw new TypeError(`duplicate Qwen parameter: ${parameter[1]}`);
      }
      args[parameter[1]] = unwrapParameter(parameter[2]);
      remaining = remaining.slice(parameter[0].length);
    }
    if (Object.keys(args).length === 0) throw new TypeError('Qwen tool call must contain at least one parameter');
    validateToolCall(name, args);
    return { name, args };
  }

  if (!call || typeof call !== 'object') throw new TypeError('invalid tool call');
  if (typeof call.name === 'string') {
    const name = MCP_TOOL_NAMES.get(call.name) || call.name;
    let args = call.arguments;
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch {
        throw new TypeError('tool arguments must be valid JSON');
      }
    }
    validateToolCall(name, args);
    return { name, args };
  }

  if (call.type !== 'function' || typeof call.function?.name !== 'string') {
    throw new TypeError('invalid tool call');
  }
  let args;
  try {
    args = typeof call.function.arguments === 'string'
      ? JSON.parse(call.function.arguments)
      : call.function.arguments;
  } catch {
    throw new TypeError('tool arguments must be valid JSON');
  }
  validateToolCall(call.function.name, args);
  return { name: call.function.name, args };
}

export async function runToolLoop({
  messages,
  currentInput,
  request,
  executeTool = () => ({ success: false, error: 'tool execution unavailable' }),
  tools = [],
  maxRounds = 3,
  maxToolCalls = 6,
}) {
  if (!Number.isInteger(maxRounds) || maxRounds < 1) throw new TypeError('maxRounds must be a positive integer');
  if (!Number.isInteger(maxToolCalls) || maxToolCalls < 0) throw new TypeError('maxToolCalls must be a non-negative integer');
  if (typeof request !== 'function') throw new TypeError('request is required');
  if (typeof executeTool !== 'function') throw new TypeError('executeTool must be a function');
  if (!Array.isArray(messages)) throw new TypeError('messages must be an array');

  const working = [...messages];
  const toolEvidence = [];
  let rounds = 0;
  let toolCalls = 0;

  while (true) {
    if (rounds >= maxRounds) throw new Error('tool round limit exceeded');
    const response = await request({ messages: working, tools });
    rounds += 1;
    if (!response || typeof response !== 'object') throw new TypeError('model response must be an object');
    const calls = Array.isArray(response.tool_calls)
      ? response.tool_calls
      : typeof response.content === 'string' && response.content.includes(OPEN_TOOL_CALL)
        ? [response.content]
        : [];
    if (calls.length === 0) {
      return { reply: typeof response.content === 'string' ? response.content : '', response, messages: working, rounds, toolCalls, toolEvidence };
    }
    if (toolCalls + calls.length > maxToolCalls) throw new Error('tool call limit exceeded');

    const normalizedCalls = calls.map((call, index) => ({
      id: typeof call?.id === 'string' && call.id ? call.id : `tool-${toolCalls + index + 1}`,
      call,
    }));
    working.push({ role: 'assistant', content: null, tool_calls: normalizedCalls.map(({ id, call }) => {
      let normalized;
      try {
        normalized = normalizeToolCall(call);
      } catch {
        return { id, type: 'function', function: { name: '(unknown)', arguments: '{}' } };
      }
      return { id, type: 'function', function: { name: normalized.name, arguments: JSON.stringify(normalized.args) } };
    }) });

    for (const { id, call } of normalizedCalls) {
      toolCalls += 1;
      let payload;
      let name = '(unknown)';
      let args = {};
      try {
        const normalized = normalizeToolCall(call);
        name = normalized.name;
        args = normalized.args;
        if (name === 'hex64_encode' && currentInput !== undefined && args.input !== currentInput) {
          throw new TypeError('tool input does not match current input');
        }
        payload = await executeTool(name, args);
      } catch (error) {
        payload = { success: false, error: error.message };
      }
      toolEvidence.push({ name, args, success: payload?.success === true, result: payload });
      working.push({
        role: 'tool',
        tool_call_id: id,
        content: JSON.stringify(payload),
      });
    }
  }
}
