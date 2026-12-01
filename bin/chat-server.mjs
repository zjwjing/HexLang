import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { URL } from 'node:url';
import { Hex64Engine } from '../src/core.js';
import { buildHexContext, formatHexContext } from '../src/hex-context.js';
import { createHex64ToolRegistry, runToolLoop } from '../src/deterministic-tools.js';
import { createKnowledgeRetriever, formatKnowledgeContext } from '../src/knowledge-retrieval.js';
import { verifyProductionResponse } from '../src/ai-quality-gate.js';
import { yijingReference } from '../src/yijing-data.js';
import { analyzeComputationInput } from '../src/computation.js';
import { runReasoningSession } from '../src/reasoning-session.js';

// ─── Load .env file if present ───
const envPath = path.resolve(import.meta.dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = trimmed.match(/^([^#=]+?)\s*=\s*(.*)$/);
    if (m) {
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      process.env[m[1].trim()] = process.env[m[1].trim()] ?? val;
    }
  }
}


// ─── Hex64 Engine (via core.js) ───
const engine = new Hex64Engine();
const toolRegistry = createHex64ToolRegistry({ engine });
const knowledgeRetriever = createKnowledgeRetriever({
  knowledgeRoot: process.env.KNOWLEDGE_ROOT || undefined,
});
function encode(input) {
  const hex = engine.lookup(input);
  const e = engine.db[hex.index];
  return { index: hex.index, hash: hex.hash, bin: hex.bin, hexFont: e?.hex_font || '', name: hex.name, pinyin: hex.pinyin, en: hex.en, english: e?.english || '', category: hex.category, tags: hex.tags, weight: hex.weight, yaoWeights: e?.yao_weights || [0,0,0,0,0,0] };
}

// ─── Training data logger ───
const TRAIN_DIR = path.resolve('data/training');
if (!fs.existsSync(TRAIN_DIR)) fs.mkdirSync(TRAIN_DIR, { recursive: true });
function getLogFile() {
  return path.join(TRAIN_DIR, `chat-${new Date().toISOString().slice(0,10)}.jsonl`);
}
const _statsCache = { count: 0, date: '' };
function initStatsCache() {
  const today = new Date().toISOString().slice(0, 10);
  if (_statsCache.date !== today) {
    _statsCache.date = today;
    const f = getLogFile();
    _statsCache.count = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  }
}
initStatsCache();
async function logTurn(userMsg, aiMsg, hex) {
  const entry = { ts: Date.now(), user: userMsg, ai: aiMsg, hexagram: { index: hex.index, bin: hex.bin, name: hex.name, en: hex.en, category: hex.category, tags: hex.tags, weight: hex.weight } };
  await fs.promises.appendFile(getLogFile(), JSON.stringify(entry) + '\n');
  initStatsCache();
  _statsCache.count++;
}

// ─── AI response via API (configured via env vars or .env) ───
const AI_API_URL = process.env.AI_API_URL;
const AI_API_KEY = process.env.AI_API_KEY;
const AI_MODEL = process.env.AI_MODEL;
const AI_MAX_TOKENS = parseInt(process.env.AI_MAX_TOKENS || '4096', 10);
const CHAT_API_KEY = process.env.CHAT_API_KEY || '';
const CHAT_RATE_LIMIT = parseInt(process.env.CHAT_RATE_LIMIT || '60', 10);
const CHAT_RATE_WINDOW_MS = parseInt(process.env.CHAT_RATE_WINDOW_MS || '60000', 10);
const rateLimitState = new Map();

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function bearerMatches(req, expected) {
  const provided = req.headers.authorization?.replace(/^Bearer\s+/, '') || '';
  if (!provided || !expected) return false;
  const providedHash = crypto.createHash('sha256').update(provided).digest();
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

function authorizeChat(req, res) {
  if (CHAT_API_KEY && !bearerMatches(req, CHAT_API_KEY)) {
    json(res, 401, { success: false, error: 'unauthorized' });
    return false;
  }
  return true;
}

function consumeRateLimit(req, res) {
  const now = Date.now();
  for (const [key, state] of rateLimitState) {
    if (state.resetAt <= now) rateLimitState.delete(key);
  }
  const key = req.socket.remoteAddress || 'unknown';
  const current = rateLimitState.get(key);
  if (current && current.resetAt > now) {
    if (current.count >= positiveInteger(CHAT_RATE_LIMIT, 60)) {
      const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      json(res, 429, { success: false, error: 'rate limit exceeded' });
      return false;
    }
    current.count += 1;
  } else {
    rateLimitState.set(key, { count: 1, resetAt: now + positiveInteger(CHAT_RATE_WINDOW_MS, 60000) });
  }
  return true;
}

function isLoopbackHost(host) {
  const normalized = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === 'localhost' || normalized === '::1' || /^127(?:\.\d{1,3}){3}$/.test(normalized);
}

function buildCitations(results) {
  return results.map((result, index) => ({
    ref: `K${index + 1}`,
    id: result.id,
    kind: result.kind,
    source: result.source,
  }));
}

async function readLimitedBody(response, maxBytes) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('API response too large');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function getAICompletion(messages, { signal, tools } = {}) {
  const timeoutMs = positiveInteger(process.env.AI_REQUEST_TIMEOUT_MS, 120000);
  const maxResponseBytes = positiveInteger(process.env.AI_MAX_RESPONSE_BYTES, 2 * 1024 * 1024);
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signals = [signal, timeoutSignal].filter(Boolean);
  const responseSignal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);
  try {
    const resp = await fetch(`${AI_API_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${AI_API_KEY}` },
      body: JSON.stringify({ model: AI_MODEL, messages, tools, stream: false, max_tokens: AI_MAX_TOKENS }),
      signal: responseSignal,
    });
    if (!resp.ok) {
      const text = await readLimitedBody(resp, maxResponseBytes).catch(() => '');
      throw new Error(`API ${resp.status}: ${text.substring(0, 200)}`);
    }
    const data = JSON.parse(await readLimitedBody(resp, maxResponseBytes));
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error('API response missing message');
    return message;
  } catch (error) {
    if (timeoutSignal.aborted) {
      throw Object.assign(new Error('AI request timeout'), { statusCode: 504, code: 'AI_TIMEOUT' });
    }
    throw error;
  }
}

// ─── HTTP server ───
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGINS || '*';
function json(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    ...(code === 413 ? { Connection: 'close' } : {}),
  });
  res.end(JSON.stringify(data));
}

function html(res, code, content) {
  res.writeHead(code, {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  res.end(content);
}

const PAGE = fs.readFileSync(path.resolve(import.meta.dirname, 'chat-page.html'), 'utf8');

function bodyParser(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let exceeded = false;
    req.on('data', chunk => {
      if (exceeded) return;
      size += chunk.length;
      if (size > maxBytes) {
        exceeded = true;
        chunks.length = 0;
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (exceeded) return;
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new TypeError('request body must be a JSON object');
        }
        resolve(value);
      } catch (error) {
        reject(Object.assign(error, { statusCode: 400 }));
      }
    });
    req.on('error', error => {
      if (!exceeded) reject(error);
    });
  });
}

async function handleChat(req, res) {
  try {
    if (!authorizeChat(req, res) || !consumeRateLimit(req, res)) return;
    const { message, history, stream, rag } = await bodyParser(req);
    if (typeof message !== 'string' || !message || message.length > 8000) {
      return json(res, 400, { success: false, error: 'message must be a non-empty string of at most 8000 characters' });
    }

    const safeHistory = Array.isArray(history)
      ? history.slice(-50).map(h => ({
          role: h && h.role === 'assistant' ? 'assistant' : 'user',
          content: typeof (h && h.content) === 'string' ? h.content.slice(0, 8000).replace(/[\uD800-\uDBFF]$/u, '') : '',
        })).filter(h => h.content)
      : [];

    const useRag = (rag !== undefined) ? !!rag : (process.env.RAG_ENABLED !== 'false');
    let systemPrompt = '你是一个 AI 助手。用户的每条消息都会被编码为六十四卦中的一卦。请正常自然地回答问题，不需要主动提及卦象。';
    const knowledgeResults = useRag ? knowledgeRetriever.search(message, { limit: 3 }) : [];
    const citations = buildCitations(knowledgeResults);
    if (knowledgeResults.length) {
      systemPrompt += '\n\n回答 canonical 结构事实时，必须引用对应片段的【K#】编号；没有来源支持的内容应明确说明，不得预测、算命或补充无来源的古典文本。\n' +
        formatKnowledgeContext(knowledgeResults);
    }

    const hex = encode(message);
    const hexContext = buildHexContext(message);
    systemPrompt += `\n\n${formatHexContext(hexContext)}`;
    const messages = [
      { role: 'system', content: systemPrompt },
      ...safeHistory,
      { role: 'user', content: message },
    ];

    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const intent = analyzeComputationInput(message);
    const request = ({ messages: toolMessages, tools }) => getAICompletion(toolMessages, { tools, signal: abort.signal });
    const executeTool = (name, args) => toolRegistry.execute(name, args);
    const toolOptions = {
      tools: toolRegistry.getSchemas(),
      executeTool,
      maxRounds: parseInt(process.env.TOOL_MAX_ROUNDS || '3', 10),
      maxToolCalls: parseInt(process.env.TOOL_MAX_CALLS || '6', 10),
    };
    let result;
    let verified;
    let reasoning;
    if (intent.required) {
      result = await runReasoningSession({
        ...toolOptions,
        input: message,
        messages,
        request,
        verify: observation => {
          verified = verifyProductionResponse({
            ...observation,
            hexContext,
            citations,
            hexagrams: yijingReference.hexagrams,
            computation: intent,
          });
          return verified;
        },
      });
      verified ||= {
        ok: false,
        reply: result.reply,
        failures: result.verification?.failures || ['computation was not verified'],
        checks: { nonEmpty: false, hexagram: false, citations: false, tools: false, content: false },
      };
      reasoning = {
        ...(verified?.ok ? { plan: result.plan } : {}),
        repairAttempts: result.repairAttempts,
        rounds: result.rounds,
        intent: result.intent,
      };
    } else {
      result = await runToolLoop({
        ...toolOptions,
        messages,
        currentInput: message,
        request,
      });
      verified = verifyProductionResponse({
        output: result.reply,
        input: message,
        hexContext,
        toolEvidence: result.toolEvidence,
        citations,
        hexagrams: yijingReference.hexagrams,
      });
    }
    const replyHex = encode(verified.reply);

    if (stream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      });
      const chunks = verified.reply.match(/[\s\S]{1,80}/gu) || [];
      for (const chunk of chunks) {
        res.write(`data: ${JSON.stringify({ type: 'chunk', text: chunk })}\n\n`);
      }
      if (verified.ok) logTurn(message, verified.reply, hex).catch(() => {});
      res.write(`data: ${JSON.stringify({
        type: 'done',
        hex,
        hexContext,
        replyHex,
        ragCount: knowledgeResults.length,
        citations: verified.citations,
        toolCalls: result.toolCalls,
        verification: { ok: verified.ok, failures: verified.failures, checks: verified.checks },
        ...(reasoning ? { reasoning } : {}),
      })}\n\n`);
      res.end();
    } else {
      if (!verified.ok) {
        return json(res, 422, {
          success: false,
          error: 'response verification failed',
          verification: { ok: false, failures: verified.failures, checks: verified.checks },
        });
      }
      logTurn(message, verified.reply, hex).catch(() => {});
      json(res, 200, {
        success: true,
        reply: verified.reply,
        hex,
        hexContext,
        replyHex,
        ragCount: knowledgeResults.length,
        citations: verified.citations,
        toolCalls: result.toolCalls,
        verification: { ok: true, failures: [], checks: verified.checks },
        ...(reasoning ? { reasoning } : {}),
      });
    }
  } catch (e) {
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: e.message })}\n\n`);
      res.end();
    } else {
      json(res, e.statusCode || 500, { success: false, error: e.message });
    }
  }
}

async function handleExport(req, res) {
  try {
    const exportKey = process.env.TRAINING_DATA_KEY;
    if (!exportKey) {
      return json(res, 503, { success: false, error: 'training-data export disabled: TRAINING_DATA_KEY is not configured' });
    }
    if (!bearerMatches(req, exportKey)) return json(res, 401, { error: 'unauthorized' });
    const data = fs.existsSync(getLogFile()) ? fs.readFileSync(getLogFile(), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
    json(res, 200, { success: true, data, count: data.length });
  } catch (e) {
    json(res, 500, { success: false, error: e.message });
  }
}

async function handleStats(req, res) {
  try {
    initStatsCache();
    json(res, 200, { success: true, total: _statsCache.count, today: _statsCache.count });
  } catch (e) {
    json(res, 200, { success: true, total: 0, today: 0 });
  }
}

async function route(req, res) {
  try {
    if (req.method === 'OPTIONS') return json(res, 204, '');
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'GET' && url.pathname === '/') return html(res, 200, PAGE);
    if (req.method === 'POST' && url.pathname === '/api/chat') return await handleChat(req, res);
    if (req.method === 'GET' && url.pathname === '/api/training-data') return await handleExport(req, res);
    if (req.method === 'GET' && url.pathname === '/api/stats') return await handleStats(req, res);
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, e.statusCode || 500, { error: e.message });
  }
}

if (!AI_API_URL || !AI_API_KEY || !AI_MODEL) {
  console.error('Missing AI config. Set AI_API_URL, AI_API_KEY, AI_MODEL in .env or env vars.');
  console.error(`  AI_API_URL=${AI_API_URL || '(missing)'}`);
  console.error(`  AI_API_KEY=${AI_API_KEY ? '(set)' : '(missing)'}`);
  console.error(`  AI_MODEL=${AI_MODEL || '(missing)'}`);
  process.exit(1);
}

const port = parseInt(process.env.PORT || '3457', 10);
const host = process.env.HOST || '127.0.0.1';
if (!isLoopbackHost(host) && (process.env.ALLOW_REMOTE !== 'true' || !CHAT_API_KEY)) {
  console.error('Refusing non-loopback bind. Set ALLOW_REMOTE=true and CHAT_API_KEY before exposing the chat server.');
  process.exit(1);
}
http.createServer(route).listen(port, host, () => {
  const exposure = isLoopbackHost(host) ? 'localhost only' : 'remote access enabled';
  console.log(`Hex64 Chat Server · http://${host}:${port} (${exposure})`);
  console.log(`  训练数据 → ${getLogFile()}`);
  console.log(`  AI: ${AI_MODEL} @ ${AI_API_URL}`);
});
