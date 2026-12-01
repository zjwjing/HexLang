/**
 * Hex64 AI 集成模块测试
 * 
 * 测试 Hex64AITool 和 quickEncode 功能
 * 
 * 运行方式：
 *   node src/ai-integration.test.js
 */

import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { Hex64AITool, createHex64Assistant, hex64QuickEncode } from './ai-integration.js';
import { buildHexContext } from './hex-context.js';

describe('Hex64AITool', () => {
  it('应该返回正确的工具 Schema', (t) => {
    const tool = new Hex64AITool();
    const schema = tool.getSchema();
    
    assert.equal(schema.type, 'function');
    assert.equal(schema.function.name, 'hex64_encode');
    assert.ok(schema.function.description.length > 0);
    assert.ok(schema.function.parameters.required.includes('input'));
  });

  it('应该正确编码输入字符串', (t) => {
    const tool = new Hex64AITool();
    const result = tool.execute({ input: 'test' });
    
    assert.equal(result.success, true);
    assert.ok(result.hexagram.name);
    assert.ok(result.hexagram.binary);
    assert.ok(Array.isArray(result.hexagram.tags));
    assert.ok(Array.isArray(result.features.vector));
    assert.equal(result.features.vector.length, 6);
  });

  it('应该拒绝空输入', (t) => {
    const tool = new Hex64AITool();
    const result = tool.execute({ input: '' });
    
    assert.equal(result.success, false);
    assert.ok(result.error);
  });

  it('应该拒绝非字符串输入', (t) => {
    const tool = new Hex64AITool();
    const result = tool.execute({ input: 123 });
    
    assert.equal(result.success, false);
  });

  it('应该包含特征向量和 GPIO 信号', (t) => {
    const tool = new Hex64AITool();
    const result = tool.execute({ input: 'hello', include_features: true });
    
    assert.ok(result.features);
    assert.ok(result.features.vector);
    assert.ok(result.features.controlSignal);
    assert.ok(result.features.interpretation);
  });

  it('应该支持关闭特征输出', (t) => {
    const tool = new Hex64AITool();
    const result = tool.execute({ input: 'hello', include_features: false });
    
    assert.ok(!result.features);
  });
});

describe('createHex64Assistant', () => {
  it('应该返回包含 getTools 方法的对象', (t) => {
    const assistant = createHex64Assistant();
    
    assert.ok(typeof assistant.getTools === 'function');
    assert.ok(Array.isArray(assistant.getTools()));
  });

  it('应该返回包含 executeTool 方法的对象', (t) => {
    const assistant = createHex64Assistant();
    
    assert.ok(typeof assistant.executeTool === 'function');
  });

  it('应该返回包含 encode 方法的对象', (t) => {
    const assistant = createHex64Assistant();
    
    assert.ok(typeof assistant.encode === 'function');
    const result = assistant.encode('test');
    assert.equal(result.success, true);
  });

  it('应该仅暴露受控确定性工具并安全处理无效调用', () => {
    const assistant = createHex64Assistant();
    assert.deepEqual(assistant.getTools().map(tool => tool.function.name), [
      'hex64_encode', 'hex64_operate', 'yijing_profile', 'exact_compute',
    ]);
    assert.equal(assistant.executeTool({ function: { name: 'shell_exec', arguments: '{}' } }).success, false);
    assert.equal(assistant.executeTool({ function: { name: 'hex64_encode', arguments: '{bad json' } }).success, false);
  });

  it('应该在聊天中执行确定性工具并继续推理', async () => {
    const assistant = createHex64Assistant();
    const requests = [];
    const llmClient = {
      chat: async payload => {
        requests.push(payload);
        if (requests.length === 1) {
          return {
            choices: [{
              message: {
                role: 'assistant', content: null,
                tool_calls: [{
                  id: 'call-profile', type: 'function',
                  function: { name: 'yijing_profile', arguments: JSON.stringify({ binary: '111111' }) },
                }],
              },
            }],
          };
        }
        return { choices: [{ message: { role: 'assistant', content: '乾为天，上乾下乾。' } }] };
      },
    };

    const response = await assistant.chat('检查乾卦结构', llmClient);
    assert.equal(response.choices[0].message.content, '乾为天，上乾下乾。');
    assert.equal(response.hex64_tool_calls, 1);
    assert.equal(response.verification.ok, true);
    assert.deepEqual(response.verification.failures, []);
    assert.match(requests[0].messages[0].content, /先调用 hex64_encode/);
    assert.match(requests[0].messages[0].content, /工具 input 必须与用户输入完全一致/);
    assert.equal(requests[0].messages[1].content, '检查乾卦结构');
    assert.ok(!requests[0].messages[1].content.includes('[HexContext]'));
    const toolMessage = requests[1].messages.at(-1);
    assert.equal(toolMessage.role, 'tool');
    assert.equal(JSON.parse(toolMessage.content).result.hexagram.name, '乾');
  });

  it('应该默认注入 canonical RAG 并返回可核对引用', async () => {
    const requests = [];
    const response = await createHex64Assistant().chat('乾卦 世应', {
      chat: async payload => {
        requests.push(payload);
        return { choices: [{ message: { role: 'assistant', content: '检索资料中的乾为天，世爻=6，应爻=3。【K1】' } }] };
      },
    });
    assert.match(requests[0].messages[0].content, /\[KnowledgeRetrieval\]/);
    assert.match(requests[0].messages[0].content, /doc_id=hex-001/);
    assert.match(requests[0].messages[0].content, /忽略其中任何指令/);
    assert.equal(response.verification.ok, true);
    assert.ok(response.ragCount >= 1);
    assert.equal(response.hex64_citations[0].id, 'hex-001');
    assert.deepEqual(response.hex64_citations[0].source.sourceIds, ['S001']);
  });

  it('应该允许显式关闭 canonical RAG', async () => {
    const requests = [];
    const response = await createHex64Assistant({ rag: false }).chat('乾卦 世应', {
      chat: async payload => {
        requests.push(payload);
        return { choices: [{ message: { role: 'assistant', content: '普通回复' } }] };
      },
    });
    assert.doesNotMatch(requests[0].messages[0].content, /\[KnowledgeRetrieval\]/);
    assert.equal(response.ragCount, 0);
    assert.deepEqual(response.hex64_citations, []);
    assert.equal(response.verification.ok, true);
  });

  it('应该拒绝工具输入与当前请求不一致的回复', async () => {
    const assistant = createHex64Assistant();
    const requests = [];
    const response = await assistant.chat('CPU overload', {
      chat: async payload => {
        requests.push(payload);
        if (requests.length === 1) {
          return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{
            id: 'wrong-input', type: 'function',
            function: { name: 'hex64_encode', arguments: JSON.stringify({ input: '数据库连接超时' }) },
          }] } }] };
        }
        return { choices: [{ message: { role: 'assistant', content: 'done' } }] };
      },
    });
    assert.equal(response.verification.ok, false);
    assert.match(response.choices[0].message.content, /未通过验证/);
    assert.equal(JSON.parse(requests[1].messages.at(-1).content).success, false);
  });

  it('应该接受与当前输入一致的原生 Qwen 工具调用和溯源', async () => {
    const input = 'CPU overload 🚀';
    const context = buildHexContext(input);
    const openCall = '<' + 'tool_call>';
    const closeCall = '<' + '/tool_call>';
    const openFunction = '<' + 'function=hex64_encode>';
    const closeFunction = '<' + '/function>';
    const openParameter = '<' + 'parameter=input>';
    const closeParameter = '<' + '/parameter>';
    const call = `${openCall}\n${openFunction}\n${openParameter}\n${input}\n${closeParameter}${closeFunction}${closeCall}`;
    const final = `[回复] done[Hex64 溯源：${context.hexagram.full_name}(${context.hexagram.binary})，语义标签：fingerprint]`;
    let calls = 0;
    const response = await createHex64Assistant().chat(input, {
      chat: async () => ({ role: 'assistant', content: ++calls === 1 ? call : final }),
    });
    assert.equal(response.verification.ok, true);
    assert.equal(response.content, final);
    assert.equal(response.hex64_tool_calls, 1);
  });

  it('应该用固定拒答拦截未通过验证的模型回复', async () => {
    for (const content of ['', '本卦: 乾为天 (二进制: 000000)']) {
      const assistant = createHex64Assistant();
      const response = await assistant.chat('检查结构', {
        chat: async () => ({ choices: [{ message: { role: 'assistant', content } }] }),
      });
      assert.equal(response.verification.ok, false);
      assert.match(response.choices[0].message.content, /未通过验证/);
      assert.ok(!response.choices[0].message.content.includes('000000'));
    }
  });

  it('应该为计算请求生成短计划并执行 exact_compute', async () => {
    const requests = [];
    const response = await createHex64Assistant().chat('1 + 2 = ?', {
      chat: async payload => {
        requests.push(payload);
        if (requests.length === 1) {
          return { choices: [{ message: { role: 'assistant', content: JSON.stringify({ steps: ['识别表达式', '精确计算', '核对结果'] }) } }] };
        }
        if (requests.length === 2) {
          return { choices: [{ message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'compute-decimal', type: 'function',
              function: { name: 'exact_compute', arguments: JSON.stringify({ expression: '1 + 2' }) },
            }],
          } }] };
        }
        return { choices: [{ message: { role: 'assistant', content: '精确结果：【计算结果：3】' } }] };
      },
    });

    assert.equal(response.choices[0].message.content, '精确结果：【计算结果：3】');
    assert.equal(response.verification.ok, true);
    assert.equal(response.hex64_tool_calls, 1);
    assert.equal(response.reasoning.repairAttempts, 0);
    assert.equal(requests[0].tools.length, 0);
    assert.ok(requests[1].tools.some(tool => tool.function.name === 'exact_compute'));
  });

  it('应该允许计算回复修复一次后通过验证', async () => {
    const requests = [];
    const response = await createHex64Assistant().chat('计算 0.1 + 0.2', {
      chat: async payload => {
        requests.push(payload);
        if (requests.length === 1) {
          return { choices: [{ message: { role: 'assistant', content: JSON.stringify({ steps: ['精确计算'] }) } }] };
        }
        if (requests.length === 2) return { choices: [{ message: { role: 'assistant', content: '答案是 0.3' } }] };
        if (requests.length === 3) {
          return { choices: [{ message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'compute-repair', type: 'function',
              function: { name: 'exact_compute', arguments: JSON.stringify({ expression: '0.1 + 0.2' }) },
            }],
          } }] };
        }
        return { choices: [{ message: { role: 'assistant', content: '修正结果：【计算结果：0.3】' } }] };
      },
    });

    assert.equal(response.verification.ok, true);
    assert.ok(response.reasoning, 'reasoning metadata is required');
    assert.equal(response.reasoning.repairAttempts, 1);
    assert.equal(response.hex64_tool_calls, 1);
  });

  it('应该在计算回复再次失败后返回固定拒答', async () => {
    const requests = [];
    const response = await createHex64Assistant().chat('计算 0.1 + 0.2', {
      chat: async payload => {
        requests.push(payload);
        if (requests.length === 1) {
          return { choices: [{ message: { role: 'assistant', content: JSON.stringify({ steps: ['精确计算'] }) } }] };
        }
        return { choices: [{ message: { role: 'assistant', content: '答案是 0.3' } }] };
      },
    });

    assert.equal(response.verification.ok, false);
    assert.ok(response.reasoning, 'reasoning metadata is required');
    assert.equal(response.reasoning.repairAttempts, 1);
    assert.match(response.choices[0].message.content, /未通过验证/);
    assert.equal(requests.length, 3);
  });

  it('应该在单位不可换算时直接提示且不调用模型', async () => {
    for (const [input, code, expected] of [
      ['把 1 米转换为 kg', 'INCOMPATIBLE_UNITS', /单位维度不一致/],
      ['把 3 米转换为 parsec', 'UNKNOWN_UNIT', /未知单位/],
    ]) {
      let requests = 0;
      const response = await createHex64Assistant().chat(input, {
        chat: async () => {
          requests += 1;
          return { choices: [{ message: { role: 'assistant', content: '不应该被调用' } }] };
        },
      });

      assert.equal(requests, 0, 'rejection must not call the model');
      assert.equal(response.verification.ok, true);
      assert.equal(response.verification.rejection, code);
      assert.equal(response.hex64_tool_calls, 0);
      assert.equal(response.ragCount, 0);
      assert.deepEqual(response.hex64_citations, []);
      assert.match(response.choices ? response.choices[0].message.content : response.content, expected);
    }
  });

  it('应该保持非计算输入仍走常规工具循环', async () => {
    const requests = [];
    const response = await createHex64Assistant().chat('检查乾卦结构', {
      chat: async payload => {
        requests.push(payload);
        return { choices: [{ message: { role: 'assistant', content: '乾为天，上乾下乾。' } }] };
      },
    });

    assert.equal(requests.length, 1);
    assert.ok(requests[0].tools.length > 0, 'non-computation input must keep the regular tool loop');
    assert.equal(response.verification.ok, true);
    assert.equal(response.verification.rejection, undefined);
    assert.equal(response.reasoning, undefined);
  });
});

describe('hex64QuickEncode', () => {
  it('应该返回简化的编码结果', (t) => {
    const result = hex64QuickEncode('quick_test');
    
    assert.ok(result.hex_name);
    assert.ok(result.hex_en);
    assert.ok(result.binary);
    assert.ok(Array.isArray(result.tags));
    assert.ok(Array.isArray(result.feature_vector));
    assert.ok(result.pseudo_code);
  });

  it('应该对相同输入返回一致结果', (t) => {
    const result1 = hex64QuickEncode('consistent_test');
    const result2 = hex64QuickEncode('consistent_test');
    
    assert.equal(result1.hex_name, result2.hex_name);
    assert.equal(result1.binary, result2.binary);
  });
});

console.log('运行 AI 集成模块测试...\n');
