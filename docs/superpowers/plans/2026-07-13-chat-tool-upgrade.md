# Chat Tool Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade single-conversation Hex64 Chat to a multi-topic chat interface with sidebar, search, typing indicator, mobile support, and `/api/stats` endpoint.

**Architecture:** All client-side — topics and messages stored in localStorage. Server unchanged except for one new read-only endpoint (`/api/stats`). Single file `bin/chat-server.mjs` holds everything (server routes + embedded HTML/JS in `PAGE` constant).

**Tech Stack:** Node.js built-in `http` + `https` + `fs`; vanilla CSS/JS in HTML template literal.

**Spec:** `docs/superpowers/specs/2026-07-13-chat-tool-upgrade-design.md`

## Global Constraints

- No npm dependencies (zero-dep project)
- Training data JSONL logging must continue working unchanged
- All must work behind Clash proxy (HTTPS_CONNECT)
- Port 3457 default, configurable via PORT env var

---

### Task 1: Data Model & Sidebar Layout

**Files:**
- Modify: `bin/chat-server.mjs` — replace the PAGE template HTML structure, CSS, and JS data model

**Interfaces:**
- Consumes: existing `ENCODE`, `logTurn`, `getAIResponse` (server, unchanged)
- Produces: localStorage keys `hex64_topics`, `hex64_topic_{id}`, `hex64_active`

- [ ] **Step 1: Replace PAGE template CSS with new sidebar layout**

Replace CSS in `const PAGE = ` (lines 145-200) with the following. The new layout uses a flex container with sidebar + main area:

```css
*{box-sizing:border-box;margin:0;padding:0}
:root{--bg:#0f0f13;--surface:#1a1a23;--bubble:#23233a;--accent:#7c6ff0;--text:#e8e8f0;--text2:#8888a0;--border:#2a2a3a;--radius:12px}
body{font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;background:var(--bg);color:var(--text);height:100vh;display:flex;flex-direction:column;overflow:hidden}
.banner{background:var(--surface);border-bottom:1px solid var(--border);padding:10px 16px;display:flex;align-items:center;gap:8px;flex-shrink:0}
.banner .menu-btn{background:none;border:none;color:var(--text);font-size:18px;cursor:pointer;padding:0 4px;display:none}
.banner h1{font-size:16px;font-weight:600;background:linear-gradient(135deg,var(--accent),#a78bfa);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
.banner .title{font-size:14px;font-weight:500;margin-left:4px}
.banner .badge{font-size:11px;background:#2a2a3a;color:var(--text2);padding:2px 8px;border-radius:4px;border:1px solid var(--border)}
.banner .badge.warn{background:#3a2a1a;color:#f0b070;border-color:#5a3a2a}
.banner .badge.stat{background:#1a2a3a;color:#70b0f0;border-color:#2a4a5a}
.banner .spacer{flex:1}
.banner .btn{background:var(--bubble);color:var(--text);border:1px solid var(--border);padding:4px 10px;border-radius:6px;cursor:pointer;font-size:12px;transition:.15s}
.banner .btn:hover{background:var(--accent);color:#fff;border-color:var(--accent)}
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
.thinking{padding:8px 14px;font-size:13px;color:var(--text2);display:flex;align-items:center;gap:6px}
.thinking .dot{animation:pulse 1.2s infinite;font-size:20px;line-height:1}
@keyframes pulse{0%,100%{opacity:.3}50%{opacity:1}}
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
@media(max-width:600px){.sidebar{position:fixed;top:0;left:-240px;height:100%;z-index:150;transition:left .25s}.sidebar.open{left:0}.overlay.show{display:block}.banner .menu-btn{display:block}.main .msg{max-width:95%}.chat{padding:12px}}
```

- [ ] **Step 2: Replace HTML body with sidebar + main layout**

Replace lines 202-227 with:

```html
<div class="banner">
  <button class="menu-btn" id="menuBtn">☰</button>
  <h1>☰ Hex64</h1>
  <span class="title" id="topicTitle">新对话</span>
  <span class="spacer"></span>
  <span class="badge stat" id="statBadge">0 条</span>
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
```

- [ ] **Step 3: Replace entire `<script>` block with new data model + topic management JS**

Replace lines 228-358 with:

```javascript
const TOPICS_KEY = 'hex64_topics';
const ACTIVE_KEY = 'hex64_active';

const sidebar = document.getElementById('sidebar');
const topicList = document.getElementById('topicList');
const searchInput = document.getElementById('searchInput');
const chat = document.getElementById('chat');
const input = document.getElementById('input');
const sendBtn = document.getElementById('sendBtn');
const statBadge = document.getElementById('statBadge');
const topicTitle = document.getElementById('topicTitle');

function lsGet(k, def) { try { return JSON.parse(localStorage.getItem(k)) || def; } catch { return def; } }
function lsSet(k, v) { localStorage.setItem(k, JSON.stringify(v)); }

// topics: [{ id, title, createdAt, updatedAt, msgCount }]
let topics = lsGet(TOPICS_KEY, []);
let activeId = lsGet(ACTIVE_KEY, null);
let msgs = [];

function genId() { return Date.now().toString(36) + Math.random().toString(36).slice(2,6); }

function esc(s) { const d=document.createElement('div'); d.textContent=s; return d.innerHTML; }

function hexCard(h) {
  if (!h) return '';
  return '<div class="hexcard"><span class="glyph">'+h.hexFont+'</span><div class="info"><span class="name">'+esc(h.name)+'</span><span class="meta">'+esc(h.en)+' · '+esc(h.category)+'</span><span class="index">#['+h.index+'] '+h.bin+' · weight '+h.weight+'</span></div></div>';
}

function saveTopics() { lsSet(TOPICS_KEY, topics); }

function saveMsgs() { if (activeId) lsSet('hex64_topic_'+activeId, msgs); }

function loadMsgs(id) {
  msgs = id ? lsGet('hex64_topic_'+activeId, []) : [];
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
    const delBtn = '<span class="del" data-id="'+t.id+'" onclick="event.stopPropagation();deleteTopic(\''+t.id+'\')">✕</span>';
    return '<div class="topic-item'+active+'" data-id="'+t.id+'" onclick="selectTopic(\''+t.id+'\')"><span class="dot"></span><span class="name">'+esc(t.title)+'</span><span class="count">'+t.msgCount+'</span>'+delBtn+'</div>';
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
  chat.innerHTML = msgs.map(m => {
    const avatar = m.role === 'user' ? '你' : '☰';
    const bodyText = esc(m.text).replace(/\\n/g,'<br>');
    const card = hexCard(m.hex);
    const ts = m.ts ? '<span style="font-size:10px;color:var(--text2);display:block;margin-top:4px">'+new Date(m.ts).toLocaleTimeString()+'</span>' : '';
    return '<div class="msg '+m.role+'"><div class="avatar">'+avatar+'</div><div class="body">'+bodyText+card+ts+'</div></div>';
  }).join('');
  chat.scrollTop = chat.scrollHeight;
}

function updateBanner() {
  const total = topics.reduce((s,t) => s + t.msgCount, 0);
  statBadge.textContent = total + ' 条';
}

function addMsg(role, text, hex) {
  msgs.push({role, text, hex, ts: Date.now()});
  saveMsgs();
  updateTopicMeta();
  renderChat();
  renderTopicList();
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

function setThinking(show) {
  let el = chat.querySelector('.thinking');
  if (show && !el) {
    chat.innerHTML += '<div class="thinking"><span class="dot">●</span> AI 思考中…</div>';
    chat.scrollTop = chat.scrollHeight;
  } else if (!show && el) el.remove();
}

async function send() {
  const text = input.value.trim();
  if (!text || sendBtn.disabled) return;
  input.value = ''; input.style.height = '44px';
  sendBtn.disabled = true;

  if (!activeId) newTopic();

  addMsg('user', text, null);

  const resp = await fetch('/api/chat', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ message: text, history: msgs.filter(m => m.text != null).map(m => ({role:m.role,content:m.text})) }),
  });
  const data = await resp.json();

  if (data.success) {
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'user') { last.hex = data.hex; saveMsgs(); }
    const t = topics.find(x => x.id === activeId);
    if (t && t.title === '新对话') {
      t.title = text.slice(0, 15) + (text.length > 15 ? '…' : '');
      saveTopics();
      renderTopicList();
      topicTitle.textContent = t.title;
    }
    setThinking(false);
    addMsg('assistant', data.reply, data.replyHex);
  } else {
    setThinking(false);
    addMsg('assistant', '⚠️ 错误: ' + (data.error || '未知错误'), null);
  }
  sendBtn.disabled = false;
  input.focus();
}

function clearConversation() {
  if (msgs.length === 0) return;
  if (!confirm('清空当前对话？不影响服务器上的训练数据。')) return;
  msgs = []; saveMsgs(); updateTopicMeta(); renderChat(); renderTopicList();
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

// Inline rename on double-click
topicList.addEventListener('dblclick', function(e) {
  const item = e.target.closest('.topic-item');
  if (!item) return;
  const nameEl = item.querySelector('.name');
  const id = item.dataset.id;
  const old = nameEl.textContent;
  const nxt = prompt('重命名话题:', old);
  if (nxt && nxt.trim() && nxt.trim() !== old) {
    const t = topics.find(x => x.id === id);
    if (t) { t.title = nxt.trim(); saveTopics(); renderTopicList(); if (activeId === id) topicTitle.textContent = nxt.trim(); }
  }
});

// Search real-time filter
searchInput.addEventListener('input', renderTopicList);

// Mobile hamburger
document.getElementById('menuBtn').addEventListener('click', function() {
  sidebar.classList.toggle('open');
  document.getElementById('overlay').classList.toggle('show');
});
document.getElementById('overlay').addEventListener('click', function() {
  sidebar.classList.remove('open');
  this.classList.remove('show');
});

document.getElementById('newBtn').onclick = newTopic;
document.getElementById('clearBtn') && (document.getElementById('clearBtn').onclick = clearConversation);
document.getElementById('exportBtn').onclick = exportTraining;
input.addEventListener('input', function() { this.style.height='44px'; this.style.height=Math.min(this.scrollHeight,120)+'px'; });

// Init
if (activeId && !topics.find(t => t.id === activeId)) { activeId = null; lsSet(ACTIVE_KEY, null); }
if (!activeId && topics.length > 0) activeId = topics[0].id;
loadMsgs(activeId);
renderTopicList();
renderChat();
updateBanner();
```

- [ ] **Step 4: Verify syntax and start server**

Run: `node -c bin/chat-server.mjs`

Run: `Start-Process -WindowStyle Hidden -FilePath "node" -ArgumentList "bin/chat-server.mjs"`

Expected: Server starts, page loads at `http://localhost:3457` with sidebar layout.

- [ ] **Step 5: Manual test — topic CRUD**

Test each:
1. Open `http://localhost:3457` — sidebar shows, main area says "选择或新建一个对话开始吧"
2. Click "＋ 新建对话" — new topic appears in sidebar, chat area says "开始对话吧"
3. Click another topic (or create multiple) — switches correctly
4. Double-click topic title — rename prompt works
5. Hover topic → ✕ button appears → click → confirm → deletes
6. Refresh page — all topics and messages restored

---

### Task 2: Stats Endpoint & Polish

**Files:**
- Modify: `bin/chat-server.mjs` — add `/api/stats` route

- [ ] **Step 1: Add `/api/stats` route handler**

Add after `handleExport` function (line 400):

```javascript
async function handleStats(req, res) {
  try {
    const content = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim() : '';
    const lines = content ? content.split('\n').filter(Boolean) : [];
    const today = new Date().toISOString().slice(0,10);
    const todayCount = lines.filter(l => l.includes('"ts":') && JSON.parse(l).ts > Date.now() - 86400000).length;
    json(res, 200, { success: true, total: lines.length, today: todayCount });
  } catch (e) {
    json(res, 200, { success: true, total: 0, today: 0 });
  }
}
```

- [ ] **Step 2: Add route**

Add line in `route` function:
```javascript
if (req.method === 'GET' && url.pathname === '/api/stats') return handleStats(req, res);
```

- [ ] **Step 3: Update statBadge in JS to use server data**

In the script block, call `/api/stats` on load and update badge. Add after `updateBanner();`:

```javascript
// Fetch server-side training stats
fetch('/api/stats').then(r=>r.json()).then(d=>{
  if(d.success) statBadge.textContent = '训练 ' + d.total + ' 条' + (d.today ? ' (今日 +' + d.today + ')' : '');
}).catch(()=>{});
```

- [ ] **Step 4: Verify and restart**

Run: `node -c bin/chat-server.mjs`

Kill old server, restart. Verify `/api/stats` returns JSON with total/today counts.

---

### Task 3: Integration & Deploy

- [ ] **Step 1: Kill old node processes, restart clean**

```powershell
Get-Process -Name node | Where-Object { $_.Id -ne $pid } | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Process -WindowStyle Hidden -FilePath "node" -ArgumentList "I:\HexLang\bin\chat-server.mjs"
```

- [ ] **Step 2: Full manual test**

1. Create 3 topics, send messages in each — messages stay separated
2. Refresh page — all 3 topics present with correct messages
3. Search filters topic list by title
4. Resize to <600px — sidebar hides, hamburger works
5. Typing indicator shows during AI response (need proxy running)
6. Export button shows training data modal

- [ ] **Step 3: Commit**

```powershell
git add -A
git commit -m "feat: multi-topic chat with sidebar, search, typing indicator, mobile support, /api/stats"
```
