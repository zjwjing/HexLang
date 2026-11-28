import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { URL } from 'node:url';
import { Hex64Engine } from '../src/core.js';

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
      process.env[m[1].trim()] = process.env[m[1].trim()] || val;
    }
  }
}


// ─── Hex64 Engine (via core.js) ───
const engine = new Hex64Engine();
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
  if (_ragIndex) {
    const text = [userMsg, aiMsg].filter(Boolean).join('\n');
    if (text.trim()) {
      const doc = { text: text.slice(0, 600), tf: freqMap(tokenize(text)) };
      _ragIndex.docs.push(doc);
      _ragIndex.N = _ragIndex.docs.length;
      for (const t of doc.tf.keys()) _ragIndex.df.set(t, (_ragIndex.df.get(t) || 0) + 1);
      _ragIndex.avgdl = _ragIndex.docs.reduce((s, d) => s + d.text.length, 0) / _ragIndex.N;
    }
  }
}

// ─── RAG: retrieve relevant past turns from training data (BM25, no deps) ───
let _ragIndex = null;

function tokenize(s) {
  const tokens = [];
  const str = String(s || '');
  const latin = str.toLowerCase().match(/[a-z0-9]+/g);
  if (latin) tokens.push(...latin);
  const cjk = str.match(/[一-鿿]/g);
  if (cjk) {
    if (cjk.length === 1) tokens.push(cjk[0]);
    for (let i = 0; i < cjk.length - 1; i++) tokens.push(cjk[i] + cjk[i + 1]);
  }
  return tokens;
}

function freqMap(tokens) {
  const m = new Map();
  for (const t of tokens) m.set(t, (m.get(t) || 0) + 1);
  return m;
}

function buildRagIndex() {
  const docs = [];
  if (fs.existsSync(TRAIN_DIR)) {
    for (const f of fs.readdirSync(TRAIN_DIR).filter(f => f.startsWith('chat-') && f.endsWith('.jsonl'))) {
      for (const line of fs.readFileSync(path.join(TRAIN_DIR, f), 'utf8').trim().split('\n').filter(Boolean)) {
        try {
          const e = JSON.parse(line);
          const text = [e.user, e.ai].filter(Boolean).join('\n');
          if (text.trim()) docs.push({ text: text.slice(0, 600), tf: freqMap(tokenize(text)) });
        } catch {}
      }
    }
  }
  const N = docs.length;
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avgdl = N ? docs.reduce((s, d) => s + d.text.length, 0) / N : 0;
  _ragIndex = { docs, df, avgdl, N };
  return _ragIndex;
}

function retrieveContext(query, k = 3) {
  if (!_ragIndex) buildRagIndex();
  const idx = _ragIndex;
  if (!idx.N) return [];
  const qTokens = [...new Set(tokenize(query))];
  if (!qTokens.length) return [];
  const k1 = 1.5, b = 0.75;
  return idx.docs
    .map(d => {
      let score = 0;
      for (const t of qTokens) {
        const f = d.tf.get(t) || 0;
        if (!f) continue;
        const df = idx.df.get(t) || 0;
        const idf = Math.log(1 + (idx.N - df + 0.5) / (df + 0.5));
        score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * (d.text.length / (idx.avgdl || 1))));
      }
      return { score, text: d.text };
    })
    .filter(x => x.score > 0)
    .sort((a, c) => c.score - a.score)
    .slice(0, k)
    .map(x => x.text);
}

// ─── AI response via API (configured via env vars or .env) ───
const AI_API_URL = process.env.AI_API_URL;
const AI_API_KEY = process.env.AI_API_KEY;
const AI_MODEL = process.env.AI_MODEL;
const AI_MAX_TOKENS = parseInt(process.env.AI_MAX_TOKENS || '4096', 10);

async function getAIResponse(messages, { signal } = {}) {
  const resp = await fetch(`${AI_API_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${AI_API_KEY}` },
    body: JSON.stringify({ model: AI_MODEL, messages, stream: false, max_tokens: AI_MAX_TOKENS }),
    signal,
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`API ${resp.status}: ${text.substring(0, 200)}`);
  }
  const data = await resp.json();
  return data.choices?.[0]?.message?.content || '(empty response)';
}

async function* streamAI(messages, { signal } = {}) {
  const resp = await fetch(`${AI_API_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${AI_API_KEY}` },
    body: JSON.stringify({ model: AI_MODEL, messages, stream: true, max_tokens: AI_MAX_TOKENS }),
    signal,
  });
  if (!resp.ok) throw new Error(`API ${resp.status}`);
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (line.startsWith('data: ') && line !== 'data: [DONE]') {
        try {
          const c = JSON.parse(line.slice(6)).choices?.[0]?.delta?.content;
          if (c) yield c;
        } catch {}
      }
    }
  }
}

// ─── HTTP server ───
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGINS || '*';
function json(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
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
    let data = '';
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        return;
      }
      data += c;
    });
    req.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

async function handleChat(req, res) {
  try {
    const { message, history, stream, rag } = await bodyParser(req);
    if (!message) return json(res, 400, { success: false, error: 'message required' });

    const safeHistory = Array.isArray(history)
      ? history.slice(-50).map(h => ({
          role: h && h.role === 'assistant' ? 'assistant' : 'user',
          content: typeof (h && h.content) === 'string' ? h.content.slice(0, 8000) : '',
        })).filter(h => h.content)
      : [];

    const useRag = (rag !== undefined) ? !!rag : (process.env.RAG_ENABLED === 'true');
    let systemPrompt = '你是一个 AI 助手。用户的每条消息都会被编码为六十四卦中的一卦。请正常自然地回答问题，不需要主动提及卦象。';
    const ctx = useRag ? retrieveContext(message, 3) : [];
    if (ctx.length) {
      systemPrompt += '\n\n以下是与用户当前问题可能相关的历史对话片段（来自之前的训练数据，仅供参考，可能与当前问题无关，请自行判断相关性）：\n' +
        ctx.map((c, i) => `【片段${i + 1}】\n${c}`).join('\n\n');
    }

    const hex = encode(message);
    const messages = [
      { role: 'system', content: systemPrompt },
      ...safeHistory,
      { role: 'user', content: message },
    ];

    if (stream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      });
      const ac = new AbortController();
      req.on('close', () => ac.abort());
      let full = '';
      try {
        for await (const chunk of streamAI(messages, { signal: ac.signal })) {
          full += chunk;
          res.write(`data: ${JSON.stringify({ type: 'chunk', text: chunk })}\n\n`);
        }
      } catch (e) {
        if (ac.signal.aborted) return res.end();
        throw e;
      }
      const replyHex = encode(full);
      logTurn(message, full, hex).catch(() => {});
      res.write(`data: ${JSON.stringify({ type: 'done', hex, replyHex, ragCount: ctx.length })}\n\n`);
      res.end();
    } else {
      const reply = await getAIResponse(messages);
      const replyHex = encode(reply);
      logTurn(message, reply, hex).catch(() => {});
      json(res, 200, { success: true, reply, hex, replyHex, ragCount: ctx.length });
    }
  } catch (e) {
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ type: 'error', error: e.message })}\n\n`);
      res.end();
    } else {
      json(res, 500, { success: false, error: e.message });
    }
  }
}

async function handleExport(req, res) {
  try {
    const exportKey = process.env.TRAINING_DATA_KEY;
    if (exportKey) {
      const provided = req.headers['authorization']?.replace(/^Bearer\s+/, '') ?? '';
      const providedHash = crypto.createHash('sha256').update(provided).digest();
      const expectedHash = crypto.createHash('sha256').update(exportKey).digest();
      if (!crypto.timingSafeEqual(providedHash, expectedHash)) return json(res, 401, { error: 'unauthorized' });
    }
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
http.createServer(route).listen(port, host, () => {
  console.log(`Hex64 Chat Server · http://${host}:${port} (localhost only)`);
  console.log(`  训练数据 → ${getLogFile()}`);
  console.log(`  AI: ${AI_MODEL} @ ${AI_API_URL}`);
});
