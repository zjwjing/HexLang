import { StringDecoder } from 'node:string_decoder';
import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS, TAG_TO_OP } from '../src/database.js';

const engine = new Hex64Engine();
const encoder = new TextEncoder();

function log(...args) {
  process.stderr.write(`[hex64-mcp] ${args.join(' ')}\n`);
}

function respond(id, result) {
  const msg = JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n';
  process.stdout.write(msg);
}

function respondError(id, code, message) {
  const msg = JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n';
  process.stdout.write(msg);
}

const TOOLS = [
  {
    name: 'hex64-encode',
    description: '将文本编码为六十四卦象。支持多种模式：tranceive（默认，返回完整信息）、fangtu（邵雍方图）、yaochen（纳甲爻辰）、yubu（禹步PRNG）、seeded（幂等性编码）',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', maxLength: 8000, description: '要编码的文本' },
        mode: { type: 'string', enum: ['tranceive', 'fangtu', 'yaochen', 'yubu', 'seeded'], description: '编码模式（默认 tranceive）' },
        timestamp: { type: 'number', description: 'yaochen 模式使用的时间戳（秒）' },
        seed: { type: 'string', description: 'yubu 模式使用的种子' },
        key: { type: 'string', description: 'seeded 模式使用的幂等键' },
      },
      required: ['input'],
    },
  },
  {
    name: 'hex64-operate',
    description: '对卦象执行运算操作：cuo（错卦，逐位取反）、zong（综卦，上下颠倒）、bian（变卦，异或）、AND/OR/XOR（逻辑运算）、hu（互卦，取中间四爻）',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu'], description: '操作类型' },
        input: { type: 'string', description: '输入文本' },
        secondInput: { type: 'string', maxLength: 8000, description: '第二个输入（AND/OR/XOR/bian 操作需要）' },
      },
      required: ['op', 'input'],
    },
  },
  {
    name: 'hex64-lookup',
    description: '按索引（0-63）或卦名查询卦象详情',
    inputSchema: {
      type: 'object',
      properties: {
        index: { type: 'number', description: '卦象索引（0-63）' },
        name: { type: 'string', description: '卦象名称（如"乾"、"坤"）' },
      },
    },
  },
  {
    name: 'hex64-batch',
    description: '批量编码多个输入',
    inputSchema: {
      type: 'object',
      properties: {
        inputs: { type: 'array', maxItems: 1000, items: { type: 'string', maxLength: 8000 }, description: '要编码的文本数组' },
      },
      required: ['inputs'],
    },
  },
  {
    name: 'hex64-distance',
    description: '计算两个输入的汉明距离与点积，用于确定性相似度分析（非预测）',
    inputSchema: {
      type: 'object',
      properties: {
        a: { type: 'string', maxLength: 8000, description: '输入 A' },
        b: { type: 'string', maxLength: 8000, description: '输入 B' },
      },
      required: ['a', 'b'],
    },
  },
  {
    name: 'hex64-similarity',
    description: '计算两个输入的余弦相似度与点积，相似度限定在 0 到 1',
    inputSchema: {
      type: 'object',
      properties: {
        a: { type: 'string', maxLength: 8000, description: '输入 A' },
        b: { type: 'string', maxLength: 8000, description: '输入 B' },
      },
      required: ['a', 'b'],
    },
  },
  {
    name: 'hex64-distribution',
    description: '统计一批输入在六十四卦上的分布',
    inputSchema: {
      type: 'object',
      properties: {
        inputs: { type: 'array', maxItems: 1000, items: { type: 'string', maxLength: 8000 }, description: '要统计的文本数组' },
      },
      required: ['inputs'],
    },
  },
  {
    name: 'hex64-batch-distance',
    description: '批量计算基准输入与多个输入的汉明距离',
    inputSchema: {
      type: 'object',
      properties: {
        base: { type: 'string', maxLength: 8000, description: '基准输入' },
        inputs: { type: 'array', maxItems: 1000, items: { type: 'string', maxLength: 8000 }, description: '待比较的文本数组' },
      },
      required: ['base', 'inputs'],
    },
  },
  {
    name: 'hex64-batch-operate',
    description: '批量执行卦象运算（cuo/zong/bian/AND/OR/XOR/hu）',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu'], description: '操作类型' },
        inputs: { type: 'array', maxItems: 1000, items: { type: 'string', maxLength: 8000 }, description: '输入文本数组' },
        secondInput: { type: 'string', description: '第二个输入（AND/OR/XOR/bian 需要）' },
      },
      required: ['op', 'inputs'],
    },
  },
];

const RESOURCES = [
  {
    uri: 'hex64://schema',
    name: 'API Schema',
    description: '完整的操作列表和模式说明',
    mimeType: 'application/json',
  },
  {
    uri: 'hex64://hexagrams',
    name: '六十四卦全表',
    description: '所有 64 卦的完整数据',
    mimeType: 'application/json',
  },
  ...HEXAGRAMS.map((h, i) => ({
    uri: `hex64://hexagram/${i}`,
    name: `${h.name}（${h.en}）`,
    description: `第 ${i} 卦：${h.name}（${h.pinyin}）`,
    mimeType: 'application/json',
  })),
];

function hexagramSummary(h) {
  if (!h) return null;
  return {
    index: h.index,
    bin: h.bin,
    hexFont: h.hex_font || '',
    name: h.name,
    pinyin: h.pinyin,
    en: h.en,
    english: h.english || '',
    category: h.category || '',
    tags: h.tags || [],
    weight: h.weight || 0,
    yaoWeights: h.yao_weights || [0, 0, 0, 0, 0, 0],
  };
}

function validateText(value, name) {
  if (typeof value !== 'string' || value.length > 8000) {
    throw new Error(`${name} must be a string of at most 8000 characters`);
  }
}

function validateInputs(value) {
  if (!Array.isArray(value) || value.length > 1000) {
    throw new Error('inputs must be an array of at most 1000 strings');
  }
  for (const input of value) validateText(input, 'inputs item');
}

function handleToolCall(name, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('arguments must be an object');
  switch (name) {
    case 'hex64-encode': {
      const { input, mode, timestamp, seed, key } = args;
      validateText(input, 'input');
      if (!input) throw new Error('input must be a non-empty string');
      let result;
      switch (mode) {
        case 'fangtu': result = engine.encodeFangtu(input); break;
        case 'yaochen': result = engine.encodeYaochen(input, timestamp); break;
        case 'yubu': result = engine.encodeYubu(input); break;
        case 'seeded': result = engine.encodeSeeded(key || input); break;
        default: result = engine.tranceive(input);
      }
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
    case 'hex64-operate': {
      const { op, input, secondInput } = args;
      if (!op || !input) throw new Error('op and input required');
      validateText(input, 'input');
      if (secondInput !== undefined) validateText(secondInput, 'secondInput');
      const r = engine.operate(op, input, secondInput);
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            op: r.op,
            input: hexagramSummary(r.input),
            result: hexagramSummary(r.result),
            resultBin: r.resultBin,
          }, null, 2),
        }],
      };
    }
    case 'hex64-lookup': {
      const { index, name } = args;
      if (index !== undefined && index !== null) {
        const h = HEXAGRAMS[index];
        if (!h) throw new Error(`Index ${index} out of range (0-63)`);
        return { content: [{ type: 'text', text: JSON.stringify(hexagramSummary(h), null, 2) }] };
      }
      if (name) {
        const found = HEXAGRAMS.find(h => h.name === name || h.pinyin === name || h.en?.toLowerCase() === name.toLowerCase());
        if (!found) throw new Error(`Hexagram "${name}" not found`);
        return { content: [{ type: 'text', text: JSON.stringify(hexagramSummary(found), null, 2) }] };
      }
      throw new Error('Provide either index or name');
    }
    case 'hex64-batch': {
      const { inputs } = args;
      validateInputs(inputs);
      const results = inputs.map(input => {
        try {
          const r = engine.tranceive(input);
          return { success: true, input, ...r };
        } catch (e) {
          return { success: false, input, error: e.message };
        }
      });
      return { content: [{ type: 'text', text: JSON.stringify({ count: results.length, results }, null, 2) }] };
    }
    case 'hex64-distance': {
      const { a, b } = args;
      validateText(a, 'a');
      validateText(b, 'b');
      return { content: [{ type: 'text', text: JSON.stringify({
        a, b, distance: engine.distance(a, b), dotProduct: engine.dotProduct(a, b),
      }, null, 2) }] };
    }
    case 'hex64-similarity': {
      const { a, b } = args;
      validateText(a, 'a');
      validateText(b, 'b');
      return { content: [{ type: 'text', text: JSON.stringify({
        a, b, similarity: engine.similarity(a, b), dotProduct: engine.dotProduct(a, b),
      }, null, 2) }] };
    }
    case 'hex64-distribution': {
      const { inputs } = args;
      validateInputs(inputs);
      return { content: [{ type: 'text', text: JSON.stringify(engine.distribution(inputs), null, 2) }] };
    }
    case 'hex64-batch-distance': {
      const { base, inputs } = args;
      validateText(base, 'base');
      validateInputs(inputs);
      return { content: [{ type: 'text', text: JSON.stringify({
        base, count: inputs.length, distances: engine.batchDistance(base, inputs),
      }, null, 2) }] };
    }
    case 'hex64-batch-operate': {
      const { op, inputs, secondInput } = args;
      if (!op || !Array.isArray(inputs)) throw new Error('op and inputs required');
      validateInputs(inputs);
      if (secondInput !== undefined) validateText(secondInput, 'secondInput');
      return { content: [{ type: 'text', text: JSON.stringify({
        op, count: inputs.length, results: engine.batchOperate(op, inputs, secondInput),
      }, null, 2) }] };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function handleResourceRead(uri) {
  if (uri === 'hex64://schema') {
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({
      operations: ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu'],
      modes: ['tranceive (default)', 'fangtu', 'yaochen', 'yubu', 'seeded'],
      tools: TOOLS.map(t => t.name),
    }, null, 2) }] };
  }
  if (uri === 'hex64://hexagrams') {
    const data = HEXAGRAMS.map((h, i) => hexagramSummary({ ...h, index: i }));
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
  }
  const match = uri.match(/^hex64:\/\/hexagram\/(\d+)$/);
  if (match) {
    const idx = parseInt(match[1], 10);
    const h = HEXAGRAMS[idx];
    if (!h) throw new Error(`Hexagram ${idx} not found`);
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(hexagramSummary({ ...h, index: idx }), null, 2) }] };
  }
  throw new Error(`Unknown resource: ${uri}`);
}

let buf = '';
const decoder = new StringDecoder('utf8');
process.stdin.on('data', chunk => {
  buf += decoder.write(chunk);
  const lines = buf.split('\n');
  buf = lines.pop() || '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let id = null;
    try {
      const msg = JSON.parse(trimmed);
      id = msg.id ?? null;
      const { method, params } = msg;

      if (method === 'initialize') {
        respond(id, {
          protocolVersion: '2024-11-25',
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: { name: 'hex64-mcp', version: '1.2.4' },
        });
        continue;
      }

      if (method === 'notifications/initialized' || method?.startsWith('notifications/')) {
        continue;
      }

      if (method === 'tools/list') {
        respond(id, { tools: TOOLS });
        continue;
      }

      if (method === 'tools/call') {
        const result = handleToolCall(params.name, params.arguments || {});
        respond(id, result);
        continue;
      }

      if (method === 'resources/list') {
        respond(id, { resources: RESOURCES });
        continue;
      }

      if (method === 'resources/read') {
        const result = handleResourceRead(params.uri);
        respond(id, result);
        continue;
      }

      respondError(id, -32601, `Method not found: ${method}`);
    } catch (e) {
      log('request error:', e.message);
      respondError(id, -32000, e.message);
    }
  }
});

process.stdin.on('end', () => process.exit(0));
log('MCP server ready — listening on stdin/stdout');
