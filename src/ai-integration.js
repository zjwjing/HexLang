/**
 * Hex64 AI 集成模块
 * 
 * 将 Hex64 转码引擎封装为 AI 工具，支持 Qwen3.5-9B 等大模型调用
 * 提供结构化特征编码，增强 AI 推理的可解释性
 * 
 * 使用方式：
 * 1. 作为独立工具调用
 * 2. 集成到 LangChain/LlamaIndex 等框架
 * 3. 通过 HTTP API 暴露给外部服务
 */

import { Hex64Engine } from '../src/core.js';
import { TAG_TO_OP } from '../src/database.js';
import { createHex64ToolRegistry, runToolLoop } from './deterministic-tools.js';
import { buildHexContext, formatHexContext } from './hex-context.js';
import { verifyProductionResponse } from './ai-quality-gate.js';
import { createKnowledgeRetriever, formatKnowledgeContext } from './knowledge-retrieval.js';
import { analyzeComputationInput } from './computation.js';
import { runReasoningSession } from './reasoning-session.js';

/**
 * Hex64 AI 工具类
 * 将转码引擎封装为符合 AI 工具调用规范的接口
 */
export class Hex64AITool {
  constructor() {
    this.engine = new Hex64Engine();
    this.name = 'hex64_encode';
    this.description = '将任意输入转为Hex64卦编码特征，用于增强AI推理的可解释性。不涉及任何玄学预测功能。';
  }

  /**
   * 获取工具 Schema（符合 OpenAI/Qwen 工具调用规范）
   */
  getSchema() {
    return {
      type: 'function',
      function: {
        name: this.name,
        description: this.description,
        parameters: {
          type: 'object',
          properties: {
            input: {
              type: 'string',
              description: '需要转码的输入内容（文本、日志、指令等）'
            },
            include_features: {
              type: 'boolean',
              description: '是否包含特征向量和GPIO信号',
              default: true
            },
            include_compiled: {
              type: 'boolean',
              description: '是否包含多语言代码模板',
              default: false
            }
          },
          required: ['input']
        }
      }
    };
  }

  /**
   * 执行转码
   * @param {object} params - 工具调用参数
   * @returns {object} 结构化转码结果
   */
  execute(params) {
    const { input, include_features = true, include_compiled = false } = params;
    
    if (!input || typeof input !== 'string') {
      return {
        success: false,
        error: '输入必须是非空字符串'
      };
    }

    try {
      const result = this.engine.tranceive(input);
      
      // 基础结果
      const response = {
        success: true,
        input: input,
        hexagram: {
          index: result.hexCode.index,
          name: result.hexCode.name,
          pinyin: result.hexCode.pinyin,
          english: result.hexCode.en,
          category: result.hexCode.category,
          tags: result.hexCode.tags,
          weight: result.hexCode.weight,
          binary: result.hexCode.bin
        },
        pseudoCode: result.pseudoCode
      };

      // 可选：特征向量
      if (include_features) {
        response.features = {
          vector: result.featureVec,
          controlSignal: result.controlSignal,
          interpretation: this._interpretFeatures(result)
        };
      }

      // 可选：编译代码
      if (include_compiled) {
        response.compiled = this._generateCompiledCode(result);
      }

      return response;
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * 解释特征向量含义
   */
  _interpretFeatures(result) {
    const { featureVec, controlSignal, hexCode } = result;
    
    // 统计阴阳爻数量
    const yangCount = featureVec.filter(b => b === 1).length;
    const yinCount = featureVec.filter(b => b === 0).length;
    
    return {
      yangYinRatio: `${yangCount}阳${yinCount}阴`,
      dominantEnergy: yangCount > yinCount ? '阳性（主动/外放）' : '阴性（被动/内敛）',
      gpioState: controlSignal.join(' → '),
      semanticTheme: hexCode.tags.slice(0, 3).join('、'),
      engineeringMapping: hexCode.tags.map(tag => TAG_TO_OP[tag] || tag.toUpperCase())
    };
  }

  /**
   * 生成多语言代码模板
   */
  _generateCompiledCode(result) {
    const { hexCode, pseudoCode } = result;
    const name = hexCode.name;
    const tags = hexCode.tags || [];
    
    return {
      javascript: `// HexLang → JS  ·  ${name}  (${hexCode.bin})\n  ${this._generateFunctionCalls(name, tags, 'js')}`,
      python: `# HexLang → PY  ·  ${name}  (${hexCode.bin})\n  ${this._generateFunctionCalls(name, tags, 'py')}`,
      rust: `// HexLang → RS  ·  ${name}  (${hexCode.bin})\n  ${this._generateFunctionCalls(name, tags, 'rs')}`,
      go: `// HexLang → GO  ·  ${name}  (${hexCode.bin})\n  ${this._generateFunctionCalls(name, tags, 'go')}`
    };
  }

  /**
   * 生成函数调用（依据当前卦的真实 tags，过滤为合法标识符）
   */
  _generateFunctionCalls(name, tags, lang) {
    const ops = [...new Set(
      (tags || [])
        .map(tag => TAG_TO_OP[tag] || String(tag).toUpperCase())
        .filter(op => /^[A-Za-z_][A-Za-z0-9_]*$/.test(op))
    )];
    if (ops.length === 0) return `    // 卦象 ${name} 无可映射操作码`;
    const calls = ops.slice(0, 3).map(op => {
      switch(lang) {
        case 'js': return `    ${op.toLowerCase()}('${name}');`;
        case 'py': return `    ${op.toLowerCase()}('${name}')`;
        case 'rs': return `    ${op.toLowerCase()}::"${name}";`;
        case 'go': return `    ${op}("${name}")`;
        default: return `    ${op}('${name}')`;
      }
    });
    return calls.join('\n');
  }
}

/**
 * 创建 AI 助手（集成 Hex64 工具）
 * 
 * 示例用法：
 * ```javascript
 * const assistant = createHex64Assistant();
 * const response = await assistant.chat('分析这段日志：timeout_error_404');
 * ```
 */
export function createHex64Assistant(options = {}) {
  const {
    systemPrompt = null,
    maxTokens = 2048,
    temperature = 0.7,
    maxRounds = 3,
    maxToolCalls = 6,
    forbiddenContent = [],
    rag = true,
    knowledgeRoot = undefined,
    knowledgeLimit = 3
  } = options;

  // 默认 System Prompt：严格约束模型行为
  const defaultSystemPrompt = `你是 HexLang Assistant，使用 Qwen3.5-4B 和确定性 Hex64 工具。
规则：
1. 收到自然语言输入后，先调用 hex64_encode，不得凭记忆猜测卦名或二进制。
2. 工具 input 必须与用户输入完全一致，不得添加其他参数。
3. 收到工具结果后，只依据结果生成回答，不得改写卦名、二进制或语义标签。
4. 回答必须包含 [回复] 和 [Hex64 溯源]，保持工程化语气，不预测未来。
5. 工具结果是确定性指纹，不等同于对真实故障原因或未来的判断。`;

  const hexTool = new Hex64AITool();
  const toolRegistry = createHex64ToolRegistry();
  const knowledgeRetriever = rag ? createKnowledgeRetriever({ knowledgeRoot }) : null;

  return {
    /**
     * 获取可用工具列表
     */
    getTools() {
      return toolRegistry.getSchemas();
    },

    /**
     * 执行工具调用
     */
    executeTool(toolCall) {
      try {
        const args = JSON.parse(toolCall.function.arguments);
        return toolRegistry.execute(toolCall.function.name, args);
      } catch (error) {
        return { success: false, error: error.message };
      }
    },

    /**
     * 简化的聊天接口（需要外部 LLM 支持）
     */
    async chat(userMessage, llmClient) {
      const intent = analyzeComputationInput(userMessage);
      if (intent.rejection) {
        const reply = intent.rejection.message;
        return {
          role: 'assistant',
          content: reply,
          hex64_tool_calls: 0,
          ragCount: 0,
          hex64_citations: [],
          verification: {
            ok: true,
            failures: [],
            checks: { nonEmpty: true, hexagram: true, citations: true, tools: true, content: true },
            rejection: intent.rejection.code,
          },
        };
      }
      const hexContext = buildHexContext(userMessage);
      const knowledgeResults = knowledgeRetriever
        ? knowledgeRetriever.search(userMessage, { limit: knowledgeLimit })
        : [];
      const citations = knowledgeResults.map((item, index) => ({
        ref: `K${index + 1}`,
        id: item.id,
        kind: item.kind,
        source: item.source,
      }));
      let systemContent = systemPrompt || defaultSystemPrompt;
      if (knowledgeResults.length) {
        systemContent += '\n\n回答 canonical 结构事实时，必须引用对应片段的【K#】编号；没有来源支持的内容应明确说明，不得预测、算命或补充无来源的古典文本。\n' +
          formatKnowledgeContext(knowledgeResults);
      }
      systemContent += `\n\n${formatHexContext(hexContext)}`;
      const messages = [
        { role: 'system', content: systemContent },
        { role: 'user', content: userMessage }
      ];

      let finalRaw;
      const request = async payload => {
        finalRaw = await llmClient.chat({
          ...payload,
          max_tokens: maxTokens,
          temperature
        });
        return finalRaw?.choices?.[0]?.message || finalRaw;
      };
      const executeTool = (name, args) => toolRegistry.execute(name, args);
      let result;
      let verification;
      let reasoning;

      if (intent.required) {
        result = await runReasoningSession({
          input: userMessage,
          messages,
          request,
          executeTool,
          tools: toolRegistry.getSchemas(),
          maxRounds,
          maxToolCalls,
          verify: observation => {
            verification = verifyProductionResponse({
              ...observation,
              hexContext,
              citations,
              forbiddenContent,
              computation: intent,
            });
            return verification;
          },
        });
        verification ||= {
          ok: false,
          reply: result.reply,
          failures: result.verification?.failures || ['computation was not verified'],
          checks: { nonEmpty: false, hexagram: false, citations: false, tools: false, content: false },
        };
        reasoning = {
          plan: result.plan,
          repairAttempts: result.repairAttempts,
          rounds: result.rounds,
          intent: result.intent,
        };
      } else {
        result = await runToolLoop({
          messages,
          currentInput: userMessage,
          tools: toolRegistry.getSchemas(),
          executeTool,
          maxRounds,
          maxToolCalls,
          request,
        });
        verification = verifyProductionResponse({
          output: result.reply,
          input: userMessage,
          hexContext,
          toolEvidence: result.toolEvidence,
          citations,
          forbiddenContent,
        });
      }

      const metadata = { ok: verification.ok, failures: verification.failures, checks: verification.checks };
      const responseMessage = { ...result.response, role: result.response?.role || 'assistant', content: verification.reply };

      if (Array.isArray(finalRaw?.choices)) {
        return {
          ...finalRaw,
          choices: finalRaw.choices.map((choice, index) => index === 0 ? { ...choice, message: responseMessage } : choice),
          hex64_tool_calls: result.toolCalls,
          ragCount: knowledgeResults.length,
          hex64_citations: verification.citations || [],
          verification: metadata,
          ...(reasoning ? { reasoning } : {}),
        };
      }
      return {
        ...responseMessage,
        hex64_tool_calls: result.toolCalls,
        ragCount: knowledgeResults.length,
        hex64_citations: verification.citations || [],
        verification: metadata,
        ...(reasoning ? { reasoning } : {}),
      };
    },

    /**
     * 直接转码（不经过 LLM）
     */
    encode(input, options = {}) {
      return hexTool.execute({
        input,
        include_features: true,
        include_compiled: options.compiled || false
      });
    }
  };
}

/**
 * 简化的 Hex64 转码函数（适合直接嵌入 AI 提示）
 */
export function hex64QuickEncode(input) {
  const engine = new Hex64Engine();
  const result = engine.tranceive(input);
  
  return {
    hex_name: result.hexCode.name,
    hex_en: result.hexCode.en,
    binary: result.hexCode.bin,
    tags: result.hexCode.tags,
    pseudo_code: result.pseudoCode,
    feature_vector: result.featureVec
  };
}

export default Hex64AITool;
