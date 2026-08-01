/* Hex64 桌面版渲染器脚本 */
const $ = (sel) => document.querySelector(sel);

// ─── 工具 ─────────────────────────────────────────────────────────
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function errorHtml(msg) {
  return `<div class="empty" style="color:var(--red)">⚠ ${esc(msg)}</div>`;
}

function renderHexagram(hex, opts = {}) {
  const w = opts.withVisual ?? true;
  const bin = hex.bin || '000000';
  const yao = bin.split('').reverse(); // 从下往上

  let visual = '';
  if (w) {
    const lines = yao.map((b, i) =>
      `<div class="yao-line ${b === '1' ? 'yang' : 'yin'}"></div>`
    ).join('');
    visual = `<div class="hex-visual">
      <div class="yao-lines">${lines}</div>
      <div class="yao-number">初→上 · ${esc(bin)}</div>
    </div>`;
  }

  return `
  <div class="hex-card">
    ${visual}
    <div class="hex-meta">
      <div class="hex-name-row">
        <span class="hex-glyph">${hex.hex_font || hex.hexFont || ''}</span>
        <span class="hex-name">${esc(hex.name)}</span>
        <span class="hex-pinyin">${esc(hex.pinyin || '')}</span>
      </div>
      <div class="meta-grid">
        <div class="meta-item"><div class="m-label">Index</div><div class="m-value">${hex.index}</div></div>
        <div class="meta-item"><div class="m-label">Weight</div><div class="m-value">${hex.weight}</div></div>
        <div class="meta-item"><div class="m-label">Binary</div><div class="m-value">${esc(bin)}</div></div>
        <div class="meta-item"><div class="m-label">Category</div><div class="m-value normal">${esc(hex.category || '')}</div></div>
      </div>
      ${hex.en ? `<div class="section-label">English</div><div class="m-value normal">${esc(hex.en)}</div>` : ''}
      <div class="section-label">Tags</div>
      <div class="tags-row">${(hex.tags || []).map(t => `<span class="tag-chip">${esc(t)}</span>`).join('')}</div>
    </div>
  </div>`;
}

function renderFeatureVec(featureVec) {
  const labels = ['初', '二', '三', '四', '五', '上'];
  return `
  <div class="section-label">Feature Vector</div>
  <div class="vec-row">
    ${featureVec.map((v, i) => `
      <div class="vec-bar ${v ? 'on' : ''}" style="height:${v ? (40 + i * 5) : 6}%">
        <span class="v-val">${v}</span>
        <span class="v-lbl">${labels[i]}</span>
      </div>`).join('')}
  </div>`;
}

function renderGpio(controlSignal) {
  return `
  <div class="section-label">GPIO 信号</div>
  <div class="gpio-row">
    ${controlSignal.map((s, i) =>
      `<span class="gpio-chip ${s === 'ON' ? 'gpio-on' : 'gpio-off'}">${['P0','P1','P2','P3','P4','P5'][i]} ${s}</span>`
    ).join('')}
  </div>`;
}

// ─── 编码 ─────────────────────────────────────────────────────────
async function doEncode() {
  const input = $('#encodeInput').value.trim();
  if (!input) { $('#encodeResult').innerHTML = errorHtml('请输入文本'); return; }
  $('#encodeResult').classList.remove('hidden');
  $('#encodeResult').innerHTML = '<div class="empty">编码中…</div>';
  try {
    const r = await window.hex64.encode(input);
    $('#encodeResult').innerHTML =
      renderHexagram(r.hexCode) +
      renderFeatureVec(r.featureVec) +
      renderGpio(r.controlSignal) +
      `<div class="section-label">HexLang</div>
       <div class="pseudo-code">${esc(r.pseudoCode)}</div>`;
  } catch (e) {
    $('#encodeResult').innerHTML = errorHtml(e.message);
  }
}

// ─── 运算 ─────────────────────────────────────────────────────────
const OP_LABELS = { cuo: '错卦', zong: '综卦', bian: '变爻', hu: '互卦', AND: 'AND', OR: 'OR', XOR: 'XOR' };

async function doOperate() {
  const op = $('#opSelect').value;
  const primary = $('#opPrimary').value.trim();
  const secondary = $('#opSecondary').value.trim() || undefined;
  $('#opResult').classList.remove('hidden');
  $('#opResult').innerHTML = '<div class="empty">运算中…</div>';
  try {
    const r = await window.hex64.operate(op, primary, secondary);
    const inputHex = r.inputHex;
    const resultHex = { bin: r.resultBin, name: r.resultHex?.name || '自定义', hex_font: r.resultHex?.hex_font, tags: r.resultHex?.tags, index: r.resultHex?.index, weight: r.resultHex?.weight, category: r.resultHex?.category };

    // 位差异
    let diffHtml = '<div class="section-label">Bit 差异</div><div class="bit-diff">';
    for (let i = 0; i < 6; i++) {
      const a = inputHex.bin[i];
      const b = r.resultBin[i];
      if (a === b) diffHtml += `<span class="same">${a}</span>`;
      else diffHtml += `<span class="changed">${a}→${b}</span>`;
      if (i < 5) diffHtml += ' ';
    }
    diffHtml += '</div>';

    $('#opResult').innerHTML = `
      <div class="op-compare">
        <div class="op-box">
          <div class="o-binary">${inputHex.bin}</div>
          <div class="o-name">${inputHex.name}</div>
          <div class="o-sub">输入卦</div>
        </div>
        <div class="op-arrow">${esc(OP_LABELS[op] || op)} →</div>
        <div class="op-box">
          <div class="o-binary">${r.resultBin}</div>
          <div class="o-name">${resultHex.name}</div>
          <div class="o-sub">结果卦</div>
        </div>
      </div>
      ${diffHtml}
      ${resultHex.tags ? `<div class="section-label">Tags</div><div class="tags-row">${resultHex.tags.map(t => `<span class="tag-chip">${esc(t)}</span>`).join('')}</div>` : ''}`;
  } catch (e) {
    $('#opResult').innerHTML = errorHtml(e.message);
  }
}

// ─── 卦象库 ───────────────────────────────────────────────────────
async function loadGrid() {
  try {
    const list = await window.hex64.list();
    $('#libGrid').innerHTML = list.map(h => `
      <div class="grid-cell" data-index="${h.index}" title="${esc(h.name)} (${esc(h.pinyin)})">
        <div class="g-glyph">${h.hex_font || ''}</div>
        <div class="g-name">${esc(h.name)}</div>
        <div class="g-idx">${h.index}</div>
      </div>`).join('');
    document.querySelectorAll('.grid-cell').forEach(cell => {
      cell.addEventListener('click', () => showLibDetail(parseInt(cell.dataset.index, 10)));
    });
  } catch (e) {
    $('#libGrid').innerHTML = errorHtml(e.message);
  }
}

async function showLibDetail(index) {
  $('#libDetail').classList.remove('hidden');
  $('#libDetail').innerHTML = '<div class="empty">加载中…</div>';
  try {
    const hex = await window.hex64.lookup(index);
    $('#libDetail').innerHTML = renderHexagram(hex) +
      (hex.yao_weights ? renderYaoWeights(hex.yao_weights) : '');
  } catch (e) {
    $('#libDetail').innerHTML = errorHtml(e.message);
  }
}

function renderYaoWeights(weights) {
  const labels = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
  return `
  <div class="section-label">爻权重</div>
  <div class="vec-row">
    ${weights.map((w, i) => `
      <div class="vec-bar on" style="height:${Math.round(w * 100)}%">
        <span class="v-val">${w.toFixed(2)}</span>
        <span class="v-lbl">${labels[i]}</span>
      </div>`).join('')}
  </div>`;
}

async function doLibSearch() {
  const kw = $('#libSearch').value.trim();
  const idx = $('#libIndex').value;
  if (idx !== '') {
    showLibDetail(parseInt(idx, 10));
    return;
  }
  if (!kw) return;
  try {
    const results = await window.hex64.search(kw);
    $('#libDetail').classList.remove('hidden');
    if (results.length === 0) {
      $('#libDetail').innerHTML = errorHtml(`未找到 "${kw}" 相关卦象`);
      return;
    }
    $('#libDetail').innerHTML = `<div class="section-label">找到 ${results.length} 个结果</div><div class="grid8" style="margin-top:10px">` +
      results.map(h => `
        <div class="grid-cell" data-index="${h.index}" title="${esc(h.name)}">
          <div class="g-glyph">${h.hex_font || ''}</div>
          <div class="g-name">${esc(h.name)}</div>
          <div class="g-idx">${h.index}</div>
        </div>`).join('') + '</div>';
    document.querySelectorAll('#libDetail .grid-cell').forEach(cell => {
      cell.addEventListener('click', () => showLibDetail(parseInt(cell.dataset.index, 10)));
    });
  } catch (e) {
    $('#libDetail').innerHTML = errorHtml(e.message);
  }
}

// ─── 编译 ─────────────────────────────────────────────────────────
const LANG_TAG = { js: 'JavaScript', py: 'Python', rs: 'Rust', go: 'Go' };

async function doCompile() {
  const input = $('#compileInput').value.trim();
  if (!input) { $('#compileResult').innerHTML = errorHtml('请输入文本'); return; }
  $('#compileResult').classList.remove('hidden');
  $('#compileResult').innerHTML = '<div class="empty">编译中…</div>';
  try {
    const r = await window.hex64.compile(input);
    const langs = ['js', 'py', 'rs', 'go'];
    $('#compileResult').innerHTML = `
      <div class="hex-name-row" style="margin-bottom:16px">
        <span class="hex-glyph">${r.hexCode.hex_font || ''}</span>
        <span class="hex-name">${esc(r.hexCode.name)}</span>
        <span class="hex-pinyin">${esc(r.hexCode.bin)}</span>
      </div>
      ${langs.map(lang => `
        <div class="lang-block">
          <div class="lang-header">
            <span class="lang-tag">${LANG_TAG[lang]}</span>
            <button class="copy-btn" data-code="${esc(r.compiled[lang])}">复制</button>
          </div>
          <pre class="code-block">${esc(r.compiled[lang])}</pre>
        </div>`).join('')}`;

    document.querySelectorAll('.copy-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        navigator.clipboard.writeText(btn.dataset.code).then(() => {
          btn.textContent = '已复制 ✓';
          btn.classList.add('copied');
          setTimeout(() => { btn.textContent = '复制'; btn.classList.remove('copied'); }, 1500);
        });
      });
    });
  } catch (e) {
    $('#compileResult').innerHTML = errorHtml(e.message);
  }
}

// ─── 统计 ─────────────────────────────────────────────────────────
async function loadStats() {
  try {
    const s = await window.hex64.stats();
    const cats = Object.entries(s.categoryCount).sort((a, b) => b[1] - a[1]);
    const maxCount = cats[0]?.[1] || 1;
    $('#statsResult').innerHTML = `
      <div class="stat-grid">
        <div class="stat-card"><div class="s-value">${s.hexagramCount}</div><div class="s-label">卦象</div></div>
        <div class="stat-card"><div class="s-value">${s.tagCount}</div><div class="s-label">标签</div></div>
        <div class="stat-card"><div class="s-value">${s.opCount}</div><div class="s-label">运算映射</div></div>
        <div class="stat-card"><div class="s-value">${s.avgWeight}</div><div class="s-label">平均权重</div></div>
        <div class="stat-card"><div class="s-value">${s.maxWeight}</div><div class="s-label">最大权重</div></div>
        <div class="stat-card"><div class="s-value">${s.minWeight}</div><div class="s-label">最小权重</div></div>
      </div>
      <div class="section-label">分类分布</div>
      ${cats.map(([cat, count]) => `
        <div class="cat-bar-row">
          <span class="cat-bar-label">${esc(cat)}</span>
          <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${Math.round(count / maxCount * 100)}%"></div></div>
          <span class="cat-bar-count">×${count}</span>
        </div>`).join('')}`;
  } catch (e) {
    $('#statsResult').innerHTML = errorHtml(e.message);
  }
}

// ─── 历史 ─────────────────────────────────────────────────────────
async function loadHistory() {
  try {
    const h = await window.hex64.history();
    $('#historyResult').innerHTML = h.length === 0
      ? '<div class="empty">暂无记录 — 先做几次编码或运算吧</div>'
      : h.map(item => `
        <div class="history-item">
          <span class="history-action">${esc(item.action)}</span>
          <span class="history-input">${esc(item.input)}</span>
          <span class="history-name">→ ${esc(item.name || '')}</span>
          <span class="history-time">${new Date(item.ts).toLocaleTimeString()}</span>
        </div>`).join('');
  } catch (e) {
    $('#historyResult').innerHTML = errorHtml(e.message);
  }
}

// ─── Tab 切换 ─────────────────────────────────────────────────────
function switchTab(tab) {
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));

  if (tab === 'library') loadGrid();
  if (tab === 'stats') loadStats();
  if (tab === 'history') loadHistory();
}

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// ─── 主题 ─────────────────────────────────────────────────────────
const THEME_KEY = 'hex64-theme';
function loadTheme() {
  const saved = localStorage.getItem(THEME_KEY) || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
  $('#themeToggle').textContent = saved === 'dark' ? '🌙 深色' : '☀️ 浅色';
}
$('#themeToggle').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem(THEME_KEY, next);
  $('#themeToggle').textContent = next === 'dark' ? '🌙 深色' : '☀️ 浅色';
});

// ─── 事件绑定 ─────────────────────────────────────────────────────
$('#encodeBtn').addEventListener('click', doEncode);
$('#encodeInput').addEventListener('keydown', e => { if (e.key === 'Enter') doEncode(); });

$('#opBtn').addEventListener('click', doOperate);
$('#opPrimary').addEventListener('keydown', e => { if (e.key === 'Enter') doOperate(); });
$('#opSecondary').addEventListener('keydown', e => { if (e.key === 'Enter') doOperate(); });

$('#libGo').addEventListener('click', doLibSearch);
$('#libSearch').addEventListener('keydown', e => { if (e.key === 'Enter') doLibSearch(); });
$('#libIndex').addEventListener('keydown', e => { if (e.key === 'Enter') doLibSearch(); });

$('#compileBtn').addEventListener('click', doCompile);
$('#compileInput').addEventListener('keydown', e => { if (e.key === 'Enter') doCompile(); });

// ─── 初始化 ───────────────────────────────────────────────────────
loadTheme();
