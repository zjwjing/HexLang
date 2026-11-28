/**
 * Hex64 HTTP API 服务
 *
 * 提供 RESTful API 接口，方便外部系统调用 Hex64 转码功能。
 * 内置安全中间件（速率限制 / API 密钥认证 / 请求验证）与缓存层（Redis，降级内存）。
 *
 * 启动方式：
 *   node examples/api-server.js
 *   node bin/hex64.js --server [--port 3456]
 *
 * API 端点：
 *   POST /api/hex64/encode     - 单次转码
 *   POST /api/hex64/batch      - 批量转码
 *   POST /api/hex64/operate    - 易经运算
 *   POST /api/hex64/compile    - 多语言编译
 *   GET  /api/hex64/hexagram/:index - 查询指定卦象
 *   GET  /api/hex64/hexagrams  - 获取所有64卦
 *   GET  /api/hex64/schema     - 获取工具 Schema
 *   GET  /api/semantic/lookup    - 语义缓存查询（?input= 或 POST body）
 *   POST /api/semantic/store     - 语义缓存写入（按 input 或 fingerprint）
 *   GET  /api/semantic/entries   - 语义缓存条目列表
 *   DELETE /api/semantic/entries/:fingerprint - 删除语义缓存条目
 *   GET  /api/semantic/stats     - 语义缓存统计
 *   GET  /health               - 健康检查
 *
 * 环境变量：
 *   REDIS_URL             - Redis 连接串，设置后启用 Redis 缓存（缺省用内存缓存）
 *   CACHE_TTL             - 缓存过期秒数（缺省 60）
 *   CACHE_ENABLED         - 'false' 关闭缓存
 *   HOST                  - 绑定地址（缺省 127.0.0.1；非本地绑定强制鉴权）
 *   AUTH_REQUIRED         - 'true'/'1' 强制要求 API 密钥（非本地绑定默认强制）
 *   API_KEYS              - 密钥列表：逗号分隔 id:key:name[:perm|perm]，或 JSON 数组
 *   ALLOWED_ORIGINS       - 允许的 CORS 来源，逗号分隔（本地缺省 *，非本地缺省禁止）
 *   ALLOW_QUERY_API_KEY   - 'true' 允许 ?api_key= 传密钥（缺省禁用，避免 URL 泄漏）
 *   RATE_LIMIT_MAX        - 窗口内最大请求数（缺省 100）
 *   RATE_LIMIT_WINDOW_MS  - 速率限制窗口毫秒（缺省 60000）
 *
 * 响应头：
 *   X-Request-Id       - 请求追踪 ID
 *   X-Cache            - HIT / MISS（缓存启用时）
 *   X-Cache-Backend    - redis / memory
 *   X-RateLimit-*      - 速率限制信息
 */

import crypto from 'node:crypto';
import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS, TAG_TO_OP } from '../src/database.js';
import { compileHex } from '../src/compiler.js';
import { HEX64_TOOL } from './openai-hex64-client.js';
import { createSecurityMiddleware } from './security.js';
import { createCache } from './cache.js';
import { SemanticCache } from './semantic-cache.js';

const engine = new Hex64Engine();

// ─── 模块级可变配置（由 startServer 初始化）────────────────────────
let cache = null;
let security = null;
let semantic = null;
let cacheEnabled = true;
// 安全基线：默认仅本机可访问；非本地绑定强制鉴权且 CORS 收敛
let allowedOrigins = ['*'];
let boundHost = '127.0.0.1';

const REQUIRED_FIELDS = {
  '/api/hex64/encode': ['input'],
  '/api/hex64/batch': ['inputs'],
  '/api/hex64/operate': ['op', 'input'],
  '/api/hex64/compile': ['input'],
  '/api/semantic/store': ['interpretation']
};

function envTruthy(v) {
  return v === 'true' || v === '1';
}

function envInt(v, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost', '::ffff:127.0.0.1']);

function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(String(host).toLowerCase());
}

function envOrigins(v) {
  if (!v) return undefined;
  const list = v.split(',').map(s => s.trim()).filter(Boolean);
  return list.length ? list : undefined;
}

/**
 * 解析 API_KEYS 环境变量
 * 支持格式：'id:key:name:perm|perm,id2:key2:name2' 或 JSON 数组
 */
function parseApiKeys(env) {
  if (!env) return undefined;
  try {
    const parsed = JSON.parse(env);
    if (Array.isArray(parsed)) return parsed;
  } catch { /* 不是 JSON，按 : 分隔解析 */ }
  return env.split(',').map(part => {
    const [id, key, name, perms] = part.split(':');
    if (!id || !key) return null;
    return {
      id,
      key,
      name: name || id,
      permissions: perms ? perms.split('|') : ['read']
    };
  }).filter(Boolean);
}

// ─── 基础工具 ────────────────────────────────────────────────────

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    const maxBytes = 1024 * 1024;
    req.on('data', chunk => {
      body += chunk;
      if (Buffer.byteLength(body) > maxBytes) {
        tooLarge = true;
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        return;
      }
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(Object.assign(new Error('请求体必须是有效的 JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJSON(res, statusCode, data) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data, null, 2));
}

function sendError(res, status, message) {
  sendJSON(res, status, { success: false, error: message });
}

function isOriginAllowed(origin) {
  if (!origin) return true; // 非浏览器客户端没有 Origin 头
  return allowedOrigins.includes('*') || allowedOrigins.includes(origin);
}

function setCorsHeaders(req, res) {
  const origin = req?.headers?.origin;
  if (allowedOrigins.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function cacheKey(...parts) {
  return parts.join('|');
}

async function readCache(key) {
  if (!cacheEnabled || !cache) return undefined;
  const value = await cache.get(key);
  return value === null ? undefined : value;
}

async function writeCache(key, value) {
  if (!cacheEnabled || !cache) return;
  try {
    await cache.set(key, value);
  } catch { /* 缓存写入失败不影响响应 */ }
}

function respond(res, status, body, meta = {}) {
  res.setHeader('X-Request-Id', meta.requestId || '');
  if (cache) res.setHeader('X-Cache-Backend', cache.backend);
  if (meta.cacheStatus) res.setHeader('X-Cache', meta.cacheStatus);
  if (meta.noStore) res.setHeader('Cache-Control', 'no-store');
  sendJSON(res, status, body);
}

// ─── 处理器（返回 { status, body, meta }）─────────────────────────

async function handleEncode(req, res, data) {
  const { input, include_features = true, include_compiled = false } = data;

  if (!input || typeof input !== 'string') {
    return { status: 400, body: { success: false, error: '输入必须是非空字符串' }, meta: { noStore: true } };
  }

  const key = cacheKey('encode', input, include_features, include_compiled);
  const hit = await readCache(key);
  if (hit !== undefined) return { status: 200, body: hit, meta: { cacheStatus: 'HIT' } };

  const result = engine.tranceive(input);

  const response = {
    success: true,
    input,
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

  if (include_features) {
    response.features = {
      vector: result.featureVec,
      controlSignal: result.controlSignal
    };
  }

  await writeCache(key, response);
  return { status: 200, body: response, meta: { cacheStatus: 'MISS' } };
}

async function handleBatch(req, res, data) {
  const { inputs } = data;

  if (!Array.isArray(inputs) || inputs.length === 0) {
    return { status: 400, body: { success: false, error: 'inputs 必须是非空数组' }, meta: { noStore: true } };
  }
  if (inputs.length > 1000) {
    return { status: 400, body: { success: false, error: 'inputs 数组长度超过 1000 限制' }, meta: { noStore: true } };
  }

  const results = inputs.map(input => {
    try {
      const result = engine.tranceive(input);
      return {
        input,
        success: true,
        hex_name: result.hexCode.name,
        binary: result.hexCode.bin,
        tags: result.hexCode.tags
      };
    } catch (error) {
      return {
        input,
        success: false,
        error: error.message
      };
    }
  });

  return { status: 200, body: { success: true, count: results.length, results } };
}

function handleSchema(req, res) {
  return { status: 200, body: { success: true, tool: HEX64_TOOL } };
}

function handleHealth(req, res) {
  return {
    status: 200,
    body: {
      status: 'ok',
      version: '1.2.4',
      hexagrams: HEXAGRAMS.length,
      tagToOp: Object.keys(TAG_TO_OP).length,
      security: {
        rateLimit: security ? security.rateLimiter.maxRequests : null,
        authRequired: security ? security.apiKeyAuth.required : null
      },
      cache: cache ? cache.stats : null,
      semantic: semantic ? semantic.stats : null
    },
    meta: { noStore: true }
  };
}

async function handleOperate(req, res, data) {
  const { op, input, second } = data;

  if (!op || typeof op !== 'string') {
    return { status: 400, body: { success: false, error: 'op 必须是运算类型 (cuo/zong/bian/AND/OR/XOR/hu)' }, meta: { noStore: true } };
  }

  if (!input || typeof input !== 'string') {
    return { status: 400, body: { success: false, error: 'input 必须是非空字符串' }, meta: { noStore: true } };
  }

  const validOps = ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu'];
  if (!validOps.includes(op)) {
    return { status: 400, body: { success: false, error: `不支持的运算: ${op}，支持的运算: ${validOps.join(', ')}` }, meta: { noStore: true } };
  }

  const key = cacheKey('operate', op, input, second ?? '');
  const hit = await readCache(key);
  if (hit !== undefined) return { status: 200, body: hit, meta: { cacheStatus: 'HIT' } };

  const result = engine.operate(op, input, second);
  const inputHex = engine.lookup(input);
  const resultHex = HEXAGRAMS.find(h => h.bin === result.resultBin);

  const response = {
    success: true,
    operation: op,
    input: {
      name: inputHex.name,
      binary: inputHex.bin
    },
    result: {
      name: resultHex ? resultHex.name : '自定义',
      binary: result.resultBin
    },
    detail: result.detail
  };

  await writeCache(key, response);
  return { status: 200, body: response, meta: { cacheStatus: 'MISS' } };
}

async function handleCompile(req, res, data) {
  const { input, languages = ['js', 'py', 'rs', 'go'] } = data;

  if (!input || typeof input !== 'string') {
    return { status: 400, body: { success: false, error: 'input 必须是非空字符串' }, meta: { noStore: true } };
  }

  const langKey = Array.isArray(languages) ? languages.sort().join(',') : String(languages);
  const key = cacheKey('compile', input, langKey);
  const hit = await readCache(key);
  if (hit !== undefined) return { status: 200, body: hit, meta: { cacheStatus: 'HIT' } };

  const hex = engine.lookup(input);
  const compiled = compileHex(hex);

  const result = {};
  if (languages.includes('js')) result.js = compiled.js;
  if (languages.includes('py')) result.py = compiled.py;
  if (languages.includes('rs')) result.rs = compiled.rs;
  if (languages.includes('go')) result.go = compiled.go;

  const response = {
    success: true,
    input,
    hexagram: {
      name: hex.name,
      binary: hex.bin
    },
    compiled: result
  };

  await writeCache(key, response);
  return { status: 200, body: response, meta: { cacheStatus: 'MISS' } };
}

async function handleGetHexagramCached(req, res, index) {
  const idx = parseInt(index, 10);
  if (isNaN(idx) || idx < 0 || idx >= 64) {
    return { status: 400, body: { success: false, error: '索引必须是 0-63 之间的整数' }, meta: { noStore: true } };
  }
  const key = cacheKey('hexagram', idx);
  const hit = await readCache(key);
  if (hit !== undefined) return { status: 200, body: hit, meta: { cacheStatus: 'HIT' } };

  const hex = HEXAGRAMS[idx];
  const response = {
    success: true,
    hexagram: {
      index: idx,
      bin: hex.bin,
      name: hex.name,
      pinyin: hex.pinyin,
      en: hex.en,
      category: hex.category,
      tags: hex.tags,
      weight: hex.weight,
      hex_font: hex.hex_font,
      yao_weights: hex.yao_weights
    }
  };
  await writeCache(key, response);
  return { status: 200, body: response, meta: { cacheStatus: 'MISS' } };
}

async function handleGetHexagrams(req, res) {
  const key = cacheKey('hexagrams');
  const hit = await readCache(key);
  if (hit !== undefined) return { status: 200, body: hit, meta: { cacheStatus: 'HIT' } };

  const hexagrams = HEXAGRAMS.map((h, i) => ({
    index: i,
    bin: h.bin,
    name: h.name,
    pinyin: h.pinyin,
    en: h.en,
    category: h.category,
    weight: h.weight,
    hex_font: h.hex_font
  }));

  const response = { success: true, count: hexagrams.length, hexagrams };
  await writeCache(key, response);
  return { status: 200, body: response, meta: { cacheStatus: 'MISS' } };
}

// ─── 语义缓存 ─────────────────────────────────────────────────────

async function handleSemanticLookup(req, res, data, searchParams) {
  const input = data?.input ?? searchParams.get('input');
  if (!input || typeof input !== 'string') {
    return { status: 400, body: { success: false, error: 'input 必须是非空字符串' }, meta: { noStore: true } };
  }

  const result = await semantic.lookup(input);
  const body = {
    success: true,
    hit: result.hit,
    input: result.input,
    fingerprint: result.fingerprint,
    hexCode: result.hexCode,
    featureVec: result.featureVec,
    interpretation: result.interpretation,
    cacheBackend: semantic.backend
  };
  return { status: 200, body, meta: { cacheStatus: result.hit ? 'HIT' : 'MISS' } };
}

async function handleSemanticStore(req, res, data) {
  const { input, fingerprint, interpretation } = data;

  let ttl;
  if (data.ttl !== undefined) {
    const t = parseInt(data.ttl, 10);
    if (Number.isFinite(t) && t > 0) ttl = t * 1000;
  }

  let result;
  try {
    if (fingerprint) {
      result = await semantic.store(String(fingerprint), interpretation, { ttl });
    } else if (input) {
      result = await semantic.storeByInput(String(input), interpretation, { ttl });
    } else {
      return { status: 400, body: { success: false, error: '必须提供 input 或 fingerprint' }, meta: { noStore: true } };
    }
  } catch (err) {
    return { status: 400, body: { success: false, error: err.message }, meta: { noStore: true } };
  }

  const body = {
    success: true,
    fingerprint: result.fingerprint,
    stored: true,
    backend: semantic.backend
  };
  return { status: 200, body };
}

async function handleSemanticEntries(req, res) {
  const entries = await semantic.entries();
  return {
    status: 200,
    body: { success: true, count: entries.length, entries, stats: semantic.stats },
    meta: { noStore: true }
  };
}

async function handleSemanticStats(req, res) {
  return { status: 200, body: { success: true, ...semantic.stats }, meta: { noStore: true } };
}

async function handleSemanticDelete(req, res, fingerprint) {
  const ok = await semantic.delete(fingerprint);
  if (!ok) {
    return { status: 404, body: { success: false, error: '条目不存在' }, meta: { noStore: true } };
  }
  return { status: 200, body: { success: true, fingerprint, deleted: true }, meta: { noStore: true } };
}

// ─── 路由 ────────────────────────────────────────────────────────

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;
  const requestId = crypto.randomUUID();

  // CORS 预检：不在白名单内的来源直接拒绝
  if (req.method === 'OPTIONS') {
    setCorsHeaders(req, res);
    if (!isOriginAllowed(req.headers.origin)) {
      return sendError(res, 403, '不允许的来源');
    }
    res.writeHead(204);
    res.end();
    return;
  }
  setCorsHeaders(req, res);

  // 解析请求体（仅 POST）
  let body = null;
  if (req.method === 'POST') {
    try {
      body = await parseBody(req);
    } catch (err) {
      return sendError(res, err.status || 400, err.message);
    }
  }

  // 安全中间件：速率限制 → API 密钥认证 → 请求验证
  if (security) {
    const result = security.middleware(req, res, body);
    if (!result.allowed && result.status === 429) {
      return sendError(res, 429, result.message);
    }
    if (!result.allowed) {
      return sendError(res, result.status || 401, result.message);
    }
  }

  let result;
  if (req.method === 'POST' && path === '/api/hex64/encode') {
    result = await handleEncode(req, res, body);
  } else if (req.method === 'POST' && path === '/api/hex64/batch') {
    result = await handleBatch(req, res, body);
  } else if (req.method === 'POST' && path === '/api/hex64/operate') {
    result = await handleOperate(req, res, body);
  } else if (req.method === 'POST' && path === '/api/hex64/compile') {
    result = await handleCompile(req, res, body);
  } else if (req.method === 'GET' && path === '/api/hex64/hexagrams') {
    result = await handleGetHexagrams(req, res);
  } else if (req.method === 'GET' && path.startsWith('/api/hex64/hexagram/')) {
    const index = path.split('/').pop();
    result = await handleGetHexagramCached(req, res, index);
  } else if (req.method === 'GET' && path === '/api/hex64/schema') {
    result = handleSchema(req, res);
  } else if (req.method === 'GET' && path === '/api/semantic/stats') {
    result = await handleSemanticStats(req, res);
  } else if (req.method === 'GET' && path === '/api/semantic/entries') {
    result = await handleSemanticEntries(req, res);
  } else if ((req.method === 'GET' || req.method === 'POST') && path === '/api/semantic/lookup') {
    result = await handleSemanticLookup(req, res, body, url.searchParams);
  } else if (req.method === 'POST' && path === '/api/semantic/store') {
    result = await handleSemanticStore(req, res, body);
  } else if (req.method === 'DELETE' && path.startsWith('/api/semantic/entries/')) {
    const fingerprint = decodeURIComponent(path.split('/').pop());
    result = await handleSemanticDelete(req, res, fingerprint);
  } else if (req.method === 'GET' && path === '/health') {
    result = handleHealth(req, res);
  } else {
    return sendError(res, 404, '接口不存在');
  }

  respond(res, result.status, result.body, { ...result.meta, requestId });
}

// ─── 启动 ────────────────────────────────────────────────────────

/**
 * 启动 API 服务器
 * @param {number} port - 端口号
 * @param {object} options - 覆盖环境变量配置（测试用）
 * @returns {Promise<import('http').Server>}
 */
export async function startServer(port = 3456, options = {}) {
  const http = await import('node:http');

  // 安全基线：默认只监听回环地址；对外绑定必须显式开启鉴权并配置密钥
  const host = options.host ?? process.env.HOST ?? '127.0.0.1';
  const loopback = isLoopbackHost(host);
  boundHost = host;

  const apiKeys = options.apiKeys ?? parseApiKeys(process.env.API_KEYS);
  const authRequired = options.authRequired !== undefined
    ? options.authRequired
    : (process.env.AUTH_REQUIRED !== undefined
      ? envTruthy(process.env.AUTH_REQUIRED)
      : !loopback);

  if (!loopback && !authRequired) {
    throw new Error(`非本地绑定 (${host}) 必须启用 API 密钥鉴权：设置 AUTH_REQUIRED=true 与 API_KEYS，或仅绑定 127.0.0.1`);
  }
  if (!loopback && authRequired && (!apiKeys || apiKeys.length === 0) && options.allowNoKeys !== true) {
    throw new Error('非本地绑定已启用鉴权但未提供 API_KEYS，服务会拒绝所有请求');
  }

  allowedOrigins = options.allowedOrigins ?? envOrigins(process.env.ALLOWED_ORIGINS)
    ?? (loopback ? ['*'] : []);
  const allowQueryKey = options.allowQueryKey ?? envTruthy(process.env.ALLOW_QUERY_API_KEY);

  cacheEnabled = options.cacheEnabled !== undefined
    ? options.cacheEnabled
    : process.env.CACHE_ENABLED !== 'false';

  cache = options.cache ?? await createCache({
    redisUrl: options.redisUrl ?? process.env.REDIS_URL,
    ttl: (options.cacheTtl ?? envInt(process.env.CACHE_TTL, 60)) * 1000
  });

  semantic = options.semantic ?? new SemanticCache({ cache });

  security = createSecurityMiddleware({
    rateLimit: {
      windowMs: options.rateLimitWindowMs ?? envInt(process.env.RATE_LIMIT_WINDOW_MS, 60000),
      maxRequests: options.rateLimitMax ?? envInt(process.env.RATE_LIMIT_MAX, 100)
    },
    apiKey: {
      keys: apiKeys,
      required: authRequired,
      allowQueryKey
    },
    validator: {
      requiredFields: REQUIRED_FIELDS,
      maxBodySize: 1024 * 1024,
      allowedOrigins
    }
  });

  const server = http.createServer(route);

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      const actualPort = addr.port;
      console.log(`Hex64 API 服务已启动`);
      console.log(`绑定地址: ${boundHost} · 本地地址: http://localhost:${actualPort}`);
      if (!loopback) console.warn(`⚠ 非本地绑定：已强制启用鉴权；CORS 白名单: ${allowedOrigins.length ? allowedOrigins.join(',') : '(仅同源/非浏览器)'}`);
      if (allowQueryKey) console.warn('⚠ 已允许 ?api_key= 传密钥，URL 可能进入日志/Referer，建议改用 x-api-key 头');
      console.log(`安全: 速率限制 ${security.rateLimiter.maxRequests}/${security.rateLimiter.windowMs}ms · API密钥 ${security.apiKeyAuth.required ? '必需' : '可选'}`);
      console.log(`缓存: ${cacheEnabled ? cache.backend : '已关闭'}${cache ? ` (TTL ${Math.round(cache.defaultTtl / 1000)}s)` : ''}`);
      console.log(`API 端点:`);
      console.log(`  POST /api/hex64/encode       - 单次转码`);
      console.log(`  POST /api/hex64/batch        - 批量转码`);
      console.log(`  POST /api/hex64/operate      - 易经运算`);
      console.log(`  POST /api/hex64/compile      - 多语言编译`);
      console.log(`  GET  /api/hex64/hexagram/:id - 查询指定卦象`);
      console.log(`  GET  /api/hex64/hexagrams    - 获取所有64卦`);
      console.log(`  GET  /api/hex64/schema       - 获取工具 Schema`);
      console.log(`  GET  /api/semantic/lookup    - 语义缓存查询 (?input=)`);
      console.log(`  POST /api/semantic/store     - 语义缓存写入`);
      console.log(`  GET  /api/semantic/entries   - 语义缓存条目`);
      console.log(`  DELETE /api/semantic/entries/:fp - 删除条目`);
      console.log(`  GET  /api/semantic/stats     - 语义缓存统计`);
      console.log(`  GET  /health                 - 健康检查`);
      resolve(server);
    });
  });
}

// 直接运行时启动服务器
if (import.meta.url === `file://${process.argv[1]}`) {
  startServer();
}

export { HEX64_TOOL };
export default { startServer, HEX64_TOOL };
