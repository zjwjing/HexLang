import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { URL } from 'node:url';
import { Hex64Engine } from '../src/core.js';

// ─── Load .env file if present ───
const envPath = path.resolve(import.meta.dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([^#=]+?)\s*=\s*(.*?)\s*$/);
    if (m) process.env[m[1].trim()] = process.env[m[1].trim()] || m[2].trim();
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
async function logTurn(userMsg, aiMsg, hex) {
  const entry = { ts: Date.now(), user: userMsg, ai: aiMsg, hexagram: { index: hex.index, bin: hex.bin, name: hex.name, en: hex.en, category: hex.category, tags: hex.tags, weight: hex.weight } };
  await fs.promises.appendFile(getLogFile(), JSON.stringify(entry) + '\n');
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

const PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Hex64 对话 · 卦象编码收集器</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
:root{--bg:#0f0f13;--surface:#1a1a23;--bubble:#23233a;--accent:#7c6ff0;--text:#e8e8f0;--text2:#8888a0;--border:#2a2a3a;--radius:12px}
body{font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;background:var(--bg);color:var(--text);height:100vh;display:flex;flex-direction:column;overflow:hidden}
.banner{background:var(--surface);border-bottom:1px solid var(--border);padding:10px 16px;display:flex;align-items:center;gap:8px;flex-shrink:0}
.banner .menu-btn{background:none;border:none;color:var(--text);font-size:18px;cursor:pointer;padding:0 4px;display:none}
.banner h1{font-size:16px;font-weight:600;background:linear-gradient(135deg,var(--accent),#a78bfa);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.banner .title{font-size:14px;font-weight:500;margin-left:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
.banner .badge{font-size:11px;background:#2a2a3a;color:var(--text2);padding:2px 8px;border-radius:4px;border:1px solid var(--border)}
.banner .badge.stat{background:#1a2a3a;color:#70b0f0;border-color:#2a4a5a}
.banner .spacer{flex:1}
.banner .btn{background:var(--bubble);color:var(--text);border:1px solid var(--border);padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;transition:.15s}
.banner .btn:hover{background:var(--accent);color:#fff;border-color:var(--accent)}
.banner .btn.active{background:var(--accent);color:#fff;border-color:var(--accent)}
.layout{display:flex;flex:1;overflow:hidden}
.sidebar{width:220px;background:var(--surface);border-right:1px solid var(--border);display:flex;flex-direction:column;flex-shrink:0}
.sidebar .search-wrap{padding:10px 12px;border-bottom:1px solid var(--border)}
.sidebar .search-wrap input{width:100%;background:var(--bubble);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:6px 10px;font-size:13px;outline:none;transition:.15s}
.sidebar .search-wrap input:focus{border-color:var(--accent)}
.sidebar .topic-list{flex:1;overflow-y:auto;padding:4px 0}
.sidebar .topic-item{padding:8px 12px;cursor:pointer;display:flex;align-items:center;gap:6px;transition:.1s;border-left:3px solid transparent}
.sidebar .topic-item:hover{background:var(--bubble)}
.sidebar .topic-item.active{background:var(--bubble);border-left-color:var(--accent)}
.sidebar .topic-item .dot{width:6px;height:6px;border-radius:50%;background:var(--accent);flex-shrink:0;display:none}
.sidebar .topic-item.active .dot{display:block}
.sidebar .topic-item .name{flex:1;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sidebar .topic-item .count{font-size:11px;color:var(--text2);flex-shrink:0}
.sidebar .topic-item .del{font-size:12px;color:var(--text2);cursor:pointer;padding:0 2px;opacity:0;transition:.1s}
.sidebar .topic-item:hover .del{opacity:1}
.sidebar .topic-item .del:hover{color:#f07070}
.sidebar .new-btn{margin:8px 12px;padding:8px;background:var(--accent);color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px;transition:.15s;text-align:center}
.sidebar .new-btn:hover{opacity:.85}
.main{flex:1;display:flex;flex-direction:column;overflow:hidden}
.chat{flex:1;overflow-y:auto;padding:16px 20px;display:flex;flex-direction:column;gap:12px}
.chat .empty{text-align:center;color:var(--text2);margin:auto;font-size:14px;line-height:1.8}
.msg{display:flex;gap:12px;max-width:88%;animation:fadeIn .3s}
.msg.user{flex-direction:row-reverse;align-self:flex-end}
.msg.assistant{flex-direction:row;align-self:flex-start}
.msg .avatar{width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:14px;flex-shrink:0}
.msg.user .avatar{background:var(--accent)}
.msg.assistant .avatar{background:#2a2a3a;border:1px solid var(--border)}
.msg .body{background:var(--bubble);padding:10px 14px;border-radius:var(--radius);font-size:14px;line-height:1.6;word-break:break-word;white-space:pre-wrap}
.msg.user .body{border-top-right-radius:4px;background:var(--accent);color:#fff}
.msg.assistant .body{border-top-left-radius:4px}
.msg .hexcard{margin-top:6px;padding:8px 12px;background:var(--surface);border:1px solid var(--border);border-radius:8px;font-size:12px;display:flex;align-items:center;gap:10px;flex-shrink:0;cursor:pointer;transition:.15s}
.msg .hexcard:hover{border-color:var(--accent)}
.hexcard .glyph{font-size:24px;line-height:1}
.hexcard .info{display:flex;flex-direction:column;gap:1px}
.hexcard .info .name{font-weight:600;font-size:13px}
.hexcard .info .meta{color:var(--text2);font-size:11px}
.hexcard .info .index{color:var(--accent);font-size:10px;font-family:monospace}
.rag-note{margin-top:6px;font-size:11px;color:var(--text2);background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:3px 8px;display:inline-block}
.inputbar{flex-shrink:0;padding:12px 20px 16px;background:var(--surface);border-top:1px solid var(--border);display:flex;gap:10px;align-items:flex-end}
.inputbar textarea{flex:1;background:var(--bubble);color:var(--text);border:1px solid var(--border);border-radius:var(--radius);padding:10px 14px;font-size:14px;font-family:inherit;resize:none;min-height:44px;max-height:120px;outline:none;transition:.15s}
.inputbar textarea:focus{border-color:var(--accent)}
.inputbar button{background:var(--accent);color:#fff;border:none;width:44px;height:44px;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:20px;transition:.15s;flex-shrink:0}
.inputbar button:disabled{opacity:.4;cursor:not-allowed}
.inputbar button:hover:not(:disabled){opacity:.85}
.modal-overlay{position:fixed;inset:0;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center;z-index:200}
.modal-overlay.show{display:flex}
.modal{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);max-width:600px;width:90%;max-height:80vh;overflow:auto;padding:24px}
.modal h2{font-size:16px;margin-bottom:12px}
.modal pre{background:var(--bg);padding:12px;border-radius:8px;font-size:12px;overflow:auto;max-height:40vh;white-space:pre-wrap;word-break:break-all}
.modal .actions{display:flex;gap:8px;margin-top:12px}
.modal .actions button{background:var(--bubble);color:var(--text);border:1px solid var(--border);padding:8px 16px;border-radius:6px;cursor:pointer;font-size:13px;transition:.15s}
.modal .actions button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}
.modal .actions button:hover{opacity:.85}
.modal .close{float:right;background:none;border:none;color:var(--text2);font-size:20px;cursor:pointer;padding:4px}
.overlay{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100;display:none}
@keyframes fadeIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
@keyframes blink{0%,100%{opacity:1}50%{opacity:0}}
@media(max-width:600px){.sidebar{position:fixed;top:0;left:-240px;height:100%;z-index:150;transition:left .25s}.sidebar.open{left:0}.overlay.show{display:block}.banner .menu-btn{display:block}.main .msg{max-width:95%}.chat{padding:12px}}
</style>
</head>
<body>
<div class="banner">
  <button class="menu-btn" id="menuBtn">☰</button>
  <h1>☰ Hex64</h1>
  <span class="title" id="topicTitle">新对话</span>
  <span class="spacer"></span>
  <span class="badge stat" id="statBadge">0 条</span>
  <button class="btn" id="ragBtn" title="检索历史训练数据作为上下文">🧠 RAG</button>
  <button class="btn" id="exportBtn">📥 导出</button>
</div>
<div class="overlay" id="overlay"></div>
<div class="layout">
  <div class="sidebar" id="sidebar">
    <div class="search-wrap"><input id="searchInput" placeholder="搜索话题…"></div>
    <div class="topic-list" id="topicList"></div>
    <button class="new-btn" id="newBtn">＋ 新建对话</button>
  </div>
  <div class="main">
    <div class="chat" id="chat"></div>
    <div class="inputbar">
      <textarea id="input" rows="1" placeholder="输入消息… Enter 发送" onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();send()}"></textarea>
      <button id="sendBtn" onclick="send()">↑</button>
    </div>
  </div>
</div>
<div class="modal-overlay" id="modal">
  <div class="modal">
    <button class="close" onclick="closeModal()">✕</button>
    <h2 id="modalTitle"></h2>
    <pre id="modalBody"></pre>
    <div class="actions">
      <button class="primary" onclick="copyModal()">📋 复制</button>
      <button onclick="downloadModal()">⬇ 下载</button>
      <button onclick="closeModal()">关闭</button>
    </div>
  </div>
</div>
<script>
const TOPICS_KEY = 'hex64_topics';
const ACTIVE_KEY = 'hex64_active';

window.onerror = function(msg, url, line) {
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;bottom:60px;left:10px;right:10px;background:#f44;color:#fff;padding:8px 12px;border-radius:6px;font-size:13px;z-index:999;word-break:break-all';
  d.textContent = 'JS Error: ' + msg + ' (line ' + line + ')';
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 10000);
};

const sidebar = document.getElementById('sidebar');
const topicList = document.getElementById('topicList');
const searchInput = document.getElementById('searchInput');
const chat = document.getElementById('chat');
const input = document.getElementById('input');
const sendBtn = document.getElementById('sendBtn');
const statBadge = document.getElementById('statBadge');
const topicTitle = document.getElementById('topicTitle');

function lsGet(k, def) { try { return JSON.parse(localStorage.getItem(k)) || def; } catch { return def; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch(e) { if (e.name === 'QuotaExceededError') console.warn('localStorage 已满，跳过写入:', k); else throw e; } }

let topics = lsGet(TOPICS_KEY, []);
let activeId = lsGet(ACTIVE_KEY, null);
let msgs = [];
let sending = false;
let ragEnabled = false;

function genId() { return Date.now().toString(36) + Math.random().toString(36).slice(2,6); }

function esc(s) { const d=document.createElement('div'); d.textContent=s; return d.innerHTML; }

function mdToHtml(s) {
  s = esc(s);
  var bt = '\\x60', nl = String.fromCharCode(92,110);
  s = s.replace(new RegExp(bt+bt+bt+'(\\\\w*)'+nl+'([\\\\s\\\\S]*?)'+bt+bt+bt,'g'),'<pre><code>$2</code></pre>');
  s = s.replace(new RegExp(bt+'([^'+bt+']+)'+bt,'g'),'<code>$1</code>');
  s = s.replace(/\\*\\*\\*(.+?)\\*\\*\\*/g,'<strong><em>$1</em></strong>');
  s = s.replace(/\\*\\*(.+?)\\*\\*/g,'<strong>$1</strong>');
  s = s.replace(/\\*(.+?)\\*/g,'<em>$1</em>');
  s = s.replace(/^- (.+)$/gm,'<li>$1</li>');
  s = s.replace(new RegExp('(<li>.*<\\\\/li>'+nl+'?)+','g'),'<ul>$&</ul>');
  s = s.replace(/^\\d+\\. (.+)$/gm,'<li>$1</li>');
  s = s.replace(new RegExp('(<li>.*<\\\\/li>'+nl+'?)+','g'),function(m){return m.indexOf('<ul>')>=0?m:'<ol>'+m+'</ol>'});
  s = s.replace(new RegExp(nl,'g'),'<br>');
  return s;
}

let streamId = null; // id of the streaming assistant msg
let currentAbort = null; // AbortController for in-flight chat request

function addStreamStart() {
  const id = 'msg-'+genId(); streamId = id;
  msgs.push({role:'assistant',text:'',hex:null,ts:Date.now(),_streaming:true,_id:id});
  saveMsgs(); updateTopicMeta(); renderChat(); renderTopicList();
}

function updateStreamText(text) {
  const m = msgs.find(m => m._id === streamId);
  if (m) {
    m.text = text;
    const lastMsg = chat.lastElementChild;
    if (lastMsg && lastMsg.classList.contains('assistant')) {
      const body = lastMsg.querySelector('.body');
      if (body) {
        body.innerHTML = mdToHtml(text) + '<span class="stream-dot" style="display:inline-block;width:6px;height:14px;background:var(--accent);margin-left:2px;animation:blink 0.8s infinite"></span>';
        return;
      }
    }
    renderChat();
  }
}

function finalizeStream(replyHex, ragCount) {
  const m = msgs.find(m => m._id === streamId);
  if (m) { delete m._streaming; delete m._id; m.hex = replyHex; if (ragCount > 0) m.ragCount = ragCount; streamId = null; saveMsgs(); updateTopicMeta(); renderTopicList(); renderChat(); }
}

function hexCard(h) {
  if (!h) return '';
  return '<div class="hexcard"><span class="glyph">'+h.hexFont+'</span><div class="info"><span class="name">'+esc(h.name)+'</span><span class="meta">'+esc(h.en)+' · '+esc(h.category)+'</span><span class="index">#['+h.index+'] '+h.bin+' · weight '+h.weight+'</span></div></div>';
}

function saveTopics() { lsSet(TOPICS_KEY, topics); }

let _saveMsgsTimer;
function saveMsgs() { if (activeId) { clearTimeout(_saveMsgsTimer); _saveMsgsTimer = setTimeout(() => lsSet('hex64_topic_'+activeId, msgs), 300); } }
function flushMsgs() { if (_saveMsgsTimer) { clearTimeout(_saveMsgsTimer); _saveMsgsTimer = null; } if (activeId) lsSet('hex64_topic_'+activeId, msgs); }

function loadMsgs(id) {
  msgs = id ? lsGet('hex64_topic_'+id, []) : [];
}

function updateTopicMeta() {
  const t = topics.find(x => x.id === activeId);
  if (t) {
    t.msgCount = msgs.filter(m => m.role === 'user').length;
    t.updatedAt = Date.now();
    saveTopics();
  }
}

function selectTopic(id) {
  if (sending) return;
  activeId = id;
  lsSet(ACTIVE_KEY, id);
  loadMsgs(id);
  renderTopicList();
  renderChat();
  updateBanner();
}

function renderTopicList() {
  const q = searchInput.value.trim().toLowerCase();
  const filtered = q ? topics.filter(t => t.title.toLowerCase().includes(q)) : topics;
  if (filtered.length === 0) {
    topicList.innerHTML = '<div style="padding:20px 12px;text-align:center;color:var(--text2);font-size:13px">' + (q ? '无匹配话题' : '暂无对话') + '</div>';
    return;
  }
  topicList.innerHTML = filtered.sort((a,b) => b.updatedAt - a.updatedAt).map(t => {
    const active = t.id === activeId ? ' active' : '';
    const delBtn = '<span class="del" data-id="'+t.id+'" onclick="event.stopPropagation();deleteTopic(\\''+t.id+'\\')">✕</span>';
    return '<div class="topic-item'+active+'" data-id="'+t.id+'" onclick="selectTopic(\\''+t.id+'\\')"><span class="dot"></span><span class="name">'+esc(t.title)+'</span><span class="count">'+t.msgCount+'</span>'+delBtn+'</div>';
  }).join('');
}

function renderChat() {
  if (!activeId) {
    chat.innerHTML = '<div class="empty">选择或新建一个对话开始吧</div>';
    topicTitle.textContent = '';
    return;
  }
  const t = topics.find(x => x.id === activeId);
  topicTitle.textContent = t ? t.title : '';
  if (msgs.length === 0) {
    chat.innerHTML = '<div class="empty">开始对话吧<br>每条消息自动编码为六十四卦<br><span style="font-size:12px;color:#666">对话将保存到服务器用于 AI 训练</span></div>';
    return;
  }
  const emptyHint = '<span style="color:var(--text2);font-style:italic">…</span>';
  chat.innerHTML = msgs.map(m => {
    const avatar = m.role === 'user' ? '你' : '☰';
    const bodyText = m._streaming ? mdToHtml(m.text || '') || emptyHint : mdToHtml(m.text);
    const card = hexCard(m.hex);
    const ragNote = m.ragCount > 0 ? '<div class="rag-note">🧠 检索到 '+m.ragCount+' 条相关历史对话</div>' : '';
    const ts = m.ts ? '<span style="font-size:10px;color:var(--text2);display:block;margin-top:4px">'+new Date(m.ts).toLocaleTimeString()+'</span>' : '';
    const streamIndicator = m._streaming && m.text ? '<span class="stream-dot" style="display:inline-block;width:6px;height:14px;background:var(--accent);margin-left:2px;animation:blink 0.8s infinite"></span>' : '';
    return '<div class="msg '+m.role+'"><div class="avatar">'+avatar+'</div><div class="body">'+bodyText+streamIndicator+card+ragNote+ts+'</div></div>';
  }).join('');
  chat.scrollTop = chat.scrollHeight;
}

function updateBanner() {
  const total = topics.reduce((s,t) => s + t.msgCount, 0);
  statBadge.textContent = total + ' 条';
}

function addMsg(role, text, hex) {
  const m = {role, text, hex, ts: Date.now()};
  msgs.push(m);
  saveMsgs();
  updateTopicMeta();
  renderChat();
  renderTopicList();
  return m;
}

function newTopic() {
  const id = genId();
  topics.unshift({ id, title: '新对话', createdAt: Date.now(), updatedAt: Date.now(), msgCount: 0 });
  saveTopics();
  selectTopic(id);
  renderTopicList();
}

function deleteTopic(id) {
  if (!confirm('删除话题「'+(topics.find(t=>t.id===id)?.title||'')+'」？不影响服务器训练数据。')) return;
  topics = topics.filter(t => t.id !== id);
  localStorage.removeItem('hex64_topic_'+id);
  saveTopics();
  if (activeId === id) {
    activeId = topics.length > 0 ? topics[0].id : null;
    lsSet(ACTIVE_KEY, activeId);
    loadMsgs(activeId);
  }
  renderTopicList();
  renderChat();
  updateBanner();
}

function renameTopic(text) {
  const t = topics.find(x => x.id === activeId);
  if (t && t.title === '新对话') {
    t.title = text.slice(0, 15) + (text.length > 15 ? '…' : '');
    saveTopics(); renderTopicList(); topicTitle.textContent = t.title;
  }
}

async function send() {
  const text = input.value.trim();
  if (!text || sendBtn.disabled) return;
  input.value = ''; input.style.height = '44px';
  sendBtn.disabled = true;

  try {
    if (!activeId) newTopic();

    const history = msgs.filter(m => m.text != null).map(m => ({role:m.role,content:m.text}));

    const userMsg = addMsg('user', text, null);
    sending = true;

    currentAbort = new AbortController();
    const resp = await fetch('/api/chat', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ message: text, history, stream: true, rag: ragEnabled }),
      signal: currentAbort.signal,
    });
    if (!resp.ok) {
      const err = await resp.json().catch(()=>({error:resp.statusText}));
      throw new Error(err.error || resp.statusText);
    }
    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = '';

    renameTopic(text);
    addStreamStart();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          try {
            const ev = JSON.parse(line.slice(6));
            if (ev.type === 'chunk') {
              const cur = msgs.find(m => m._id === streamId);
              if (cur) updateStreamText(cur.text + ev.text);
            } else if (ev.type === 'done') {
              if (userMsg) { userMsg.hex = ev.hex; saveMsgs(); renderChat(); }
              finalizeStream(ev.replyHex, ev.ragCount);
            } else if (ev.type === 'error') throw new Error(ev.error);
          } catch (e) { console.error('SSE parse error:', e, 'line:', line); }
        }
      }
    }
  } catch (e) {
    if (e.name === 'AbortError') return;
    if (streamId) {
      const idx = msgs.findIndex(m => m._id === streamId);
      if (idx >= 0) { msgs.splice(idx, 1); streamId = null; saveMsgs(); renderChat(); }
    }
    addMsg('assistant', '⚠️ 错误: ' + e.message, null);
  } finally {
    sending = false;
    currentAbort = null;
    sendBtn.disabled = false;
    input.focus();
  }
}

async function exportTraining() {
  try {
    const resp = await fetch('/api/training-data');
    const data = await resp.json();
    if (data.success) {
      document.getElementById('modalTitle').textContent = '📥 训练数据 (' + data.count + ' 条)';
      document.getElementById('modalBody').textContent = JSON.stringify(data.data, null, 2);
      document.getElementById('modal').classList.add('show');
    } else { alert('导出失败: ' + data.error); }
  } catch (e) { alert('导出失败: ' + e.message); }
}

function closeModal() { document.getElementById('modal').classList.remove('show'); }
function copyModal() { navigator.clipboard.writeText(document.getElementById('modalBody').textContent).then(()=>alert('已复制')); }
function downloadModal() {
  const txt = document.getElementById('modalBody').textContent;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([txt], {type:'application/json'}));
  a.download = 'hex64-training-data.json'; a.click(); URL.revokeObjectURL(a.href);
}

topicList.addEventListener('dblclick', function(e) {
  const item = e.target.closest('.topic-item');
  if (!item) return;
  const id = item.dataset.id;
  const nameEl = item.querySelector('.name');
  const old = nameEl.textContent;
  const nxt = prompt('重命名话题:', old);
  if (nxt && nxt.trim() && nxt.trim() !== old) {
    const t = topics.find(x => x.id === id);
    if (t) { t.title = nxt.trim(); saveTopics(); renderTopicList(); if (activeId === id) topicTitle.textContent = nxt.trim(); }
  }
});

let _searchTimer;
searchInput.addEventListener('input', () => { clearTimeout(_searchTimer); _searchTimer = setTimeout(renderTopicList, 200); });

document.getElementById('menuBtn').addEventListener('click', function() {
  sidebar.classList.toggle('open');
  document.getElementById('overlay').classList.toggle('show');
});
document.getElementById('overlay').addEventListener('click', function() {
  sidebar.classList.remove('open');
  this.classList.remove('show');
});

document.getElementById('newBtn').onclick = newTopic;
document.getElementById('exportBtn').onclick = exportTraining;
const ragBtn = document.getElementById('ragBtn');
ragBtn.onclick = function() {
  ragEnabled = !ragEnabled;
  this.classList.toggle('active', ragEnabled);
  this.title = ragEnabled ? 'RAG 已开启：检索历史训练数据作为上下文' : 'RAG 已关闭';
};
input.addEventListener('input', function() { this.style.height='44px'; this.style.height=Math.min(this.scrollHeight,120)+'px'; });

if (activeId && !topics.find(t => t.id === activeId)) { activeId = null; lsSet(ACTIVE_KEY, null); }
if (!activeId && topics.length > 0) activeId = topics[0].id;
loadMsgs(activeId);
renderTopicList();
renderChat();
updateBanner();

fetch('/api/stats').then(r=>r.json()).then(d=>{
  if(d.success) statBadge.textContent = '训练 ' + d.total + ' 条' + (d.today ? ' (今日 +' + d.today + ')' : '');
}).catch(()=>{});

window.addEventListener('beforeunload', () => { flushMsgs(); if (currentAbort) currentAbort.abort(); });
</script>
</body>
</html>`;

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
      const provided = req.headers['authorization']?.replace('Bearer ', '');
      if (provided !== exportKey) return json(res, 401, { error: 'unauthorized' });
    }
    const data = fs.existsSync(getLogFile()) ? fs.readFileSync(getLogFile(), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
    json(res, 200, { success: true, data, count: data.length });
  } catch (e) {
    json(res, 500, { success: false, error: e.message });
  }
}

async function handleStats(req, res) {
  try {
    const content = fs.existsSync(getLogFile()) ? fs.readFileSync(getLogFile(), 'utf8').trim() : '';
    const lines = content ? content.split('\n').filter(Boolean) : [];
    const todayCount = lines.filter(l => {
      try { return JSON.parse(l).ts > Date.now() - 86400000; } catch { return false; }
    }).length;
    json(res, 200, { success: true, total: lines.length, today: todayCount });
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
