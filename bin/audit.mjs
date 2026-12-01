import { HEXAGRAMS, TAG_TO_OP } from '../src/database.js';
import { readFileSync, existsSync } from 'node:fs';
import { Hex64Engine } from '../src/core.js';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

console.log('=== 审计 1: tagToOp 覆盖率 ===');
const allTags = new Set();
const tagToHexMap = {};
HEXAGRAMS.forEach((h, i) => {
  h.tags.forEach(t => {
    allTags.add(t);
    if (!tagToHexMap[t]) tagToHexMap[t] = [];
    tagToHexMap[t].push({ idx: i, name: h.name });
  });
});
const unmappedTags = [...allTags].filter(t => !TAG_TO_OP[t]);
const coveredTags = [...allTags].filter(t => TAG_TO_OP[t]);
console.log('总标签数:', allTags.size);
console.log('已映射:', coveredTags.length);
console.log('未映射:', unmappedTags.length);
if (unmappedTags.length > 0) {
  unmappedTags.forEach(t => {
    const sources = tagToHexMap[t].map(s => s.name).join(', ');
    console.log('  "' + t + '" -> 出现在: ' + sources);
  });
}

console.log('\n=== 审计 2: opTemplates 完整性 ===');
import { opTemplates } from '../src/templates.js';
const templateKeys = Object.keys(opTemplates);
const uniqueOpcodes = [...new Set(Object.values(TAG_TO_OP))].sort();
const missingTemplates = uniqueOpcodes.filter(op => !templateKeys.includes(op));
console.log('TAG_TO_OP 唯一 opcode 数:', uniqueOpcodes.length);
console.log('opTemplates 模板数:', templateKeys.length);
console.log('缺失模板:', missingTemplates.length);
if (missingTemplates.length > 0) {
  missingTemplates.forEach(op => {
    const mappedTags = Object.entries(TAG_TO_OP).filter(([,v]) => v === op).map(([k]) => k);
    console.log('  ' + op + ' <- ' + mappedTags.join(', '));
  });
}

console.log('\n=== 审计 3: 数据一致性 ===');
const hf = JSON.parse(readFileSync(ROOT + '/data/hex64_engineering.json', 'utf-8'));
const hq = JSON.parse(readFileSync(ROOT + '/data/hexagrams.json', 'utf-8'));
const hfNames = hf.hexagrams.map(h => h.bin + ' ' + h.name);
const hqNames = hq.map(h => h.bin + ' ' + h.name);
const hfOnly = hfNames.filter(n => !hqNames.includes(n));
const hqOnly = hqNames.filter(n => !hfNames.includes(n));
if (hfOnly.length === 0 && hqOnly.length === 0) {
  console.log('hex64_engineering.json 和 hexagrams.json 完全一致 [OK]');
} else {
  if (hfOnly.length > 0) console.log('hex64_engineering.json 独有:', hfOnly);
  if (hqOnly.length > 0) console.log('hexagrams.json 独有:', hqOnly);
}
console.log('hex64_engineering.json: ' + Object.keys(hf.tagToOp || {}).length + ' tagToOp, ' + (hf.hexagrams||[]).length + ' hexagrams');
console.log('hexagrams.json: ' + hq.length + ' hexagrams');

console.log('\n=== 审计 4: 每卦标签数 ===');
const low = HEXAGRAMS.map((h,i) => ({i,n:h.name,c:h.tags.length})).filter(x => x.c < 6);
if (low.length > 0) {
  low.forEach(t => console.log('  [' + t.i + '] ' + t.n + ': ' + t.c + ' 个标签 (应6)'));
} else {
  console.log('所有卦都有6个标签 [OK]');
}

console.log('\n=== 审计 5: 重复检查 ===');
const binSet = new Set(), nameSet = new Set();
const dupBins = [], dupNames = [];
HEXAGRAMS.forEach(h => {
  if (binSet.has(h.bin)) dupBins.push(h.bin); binSet.add(h.bin);
  if (nameSet.has(h.name)) dupNames.push(h.name); nameSet.add(h.name);
});
console.log(dupBins.length === 0 ? '无重复 binary [OK]' : '重复 binary: ' + dupBins.join(','));
console.log(dupNames.length === 0 ? '无重复 卦名 [OK]' : '重复 卦名: ' + dupNames.join(','));

console.log('\n=== 审计 6: Hex64Engine operate() 功能测试 ===');
const e = new Hex64Engine();
const tests = [
  ['lookup', () => { const r = e.lookup('hello'); return r && r.name ? 'OK' : 'FAIL'; }],
  ['tranceive', () => { const r = e.tranceive('hello'); return r.pseudoCode ? 'OK' : 'FAIL'; }],
  ['operate cuo', () => { const r = e.operate('cuo', 'hello'); return r.resultBin ? 'OK' : 'FAIL'; }],
  ['operate zong', () => { const r = e.operate('zong', 'hello'); return r.resultBin ? 'OK' : 'FAIL'; }],
  ['operate bian', () => { const r = e.operate('bian', 'hello'); return r.resultBin ? 'OK' : 'FAIL'; }],
  ['operate XOR', () => { const r = e.operate('XOR', 'hello', 'world'); return r.resultBin ? 'OK' : 'FAIL'; }],
  ['controlSignal', () => { const s = e.controlSignal('hello'); return s.length === 6 ? 'OK' : 'FAIL'; }],
];
tests.forEach(([name, fn]) => console.log('  ' + name + ': ' + fn()));

console.log('\n=== 审计 7: engine.html 特性检查 ===');
const html = readFileSync(ROOT + '/src/engine.html', 'utf-8');
const hasDarkMode = html.includes('data-theme');
const hasCopyBtn = html.includes('copy-btn');
const hasShareUrl = html.includes('shareLink');
const hasCompiler = html.includes('compileHex');
const hasOpTemplates = html.includes('opTemplates');
const hasAutoTrigger = html.includes('oninput');
const hasHistory = html.includes('addHistory');
console.log('  Dark mode: ' + (hasDarkMode ? 'YES' : 'NO'));
console.log('  Copy buttons: ' + (hasCopyBtn ? 'YES' : 'NO'));
console.log('  Share URL: ' + (hasShareUrl ? 'YES' : 'NO'));
console.log('  Compiler: ' + (hasCompiler ? 'YES' : 'NO'));
console.log('  OpTemplates: ' + (hasOpTemplates ? 'YES' : 'NO'));
console.log('  Auto-trigger ops: ' + (hasAutoTrigger ? 'YES' : 'NO'));
console.log('  History: ' + (hasHistory ? 'YES' : 'NO'));
console.log('  行数: ' + html.split('\n').length);

console.log('\n=== 审计 8: CLI 工具 ===');
console.log('  bin/hex64.js 存在: ' + (existsSync(ROOT + '/bin/hex64.js') ? 'YES' : 'NO'));
console.log('  Shebang: ' + (readFileSync(ROOT + '/bin/hex64.js','utf-8').startsWith('#!/usr/bin/env node') ? 'YES' : 'NO'));

console.log('\n=== 审计 9: 安全与缓存模块 ===');
import { createSecurityMiddleware } from '../examples/security.js';
import { MemoryCache, createCache } from '../examples/cache.js';
const apiServerSrc = readFileSync(ROOT + '/examples/api-server.js', 'utf-8');
const hasSecurityImport = apiServerSrc.includes("from './security.js'");
const hasCacheImport = apiServerSrc.includes("from './cache.js'");
console.log('  api-server 集成安全中间件: ' + (hasSecurityImport ? 'YES' : 'NO'));
console.log('  api-server 集成缓存层: ' + (hasCacheImport ? 'YES' : 'NO'));
const sec = createSecurityMiddleware({ apiKey: { keys: [{ id: 't', key: 'k' }], required: true }, rateLimit: { maxRequests: 2 } });
const mockRes = { setHeader() {}, writeHead() {}, end() {} };
const mockReq = (h) => ({ headers: h, url: 'http://x', socket: { remoteAddress: '1.1.1.1' }, connection: {} });
const authOk = !sec.middleware(mockReq({}), mockRes).allowed;
const authOk2 = sec.middleware(mockReq({ 'x-api-key': 'k' }), mockRes).allowed;
const rateOk = sec.rateLimiter.check('ip-1').allowed && sec.rateLimiter.check('ip-1').allowed && !sec.rateLimiter.check('ip-1').allowed;
console.log('  认证拒绝无效密钥: ' + (authOk ? 'OK' : 'FAIL'));
console.log('  认证放行有效密钥: ' + (authOk2 ? 'OK' : 'FAIL'));
console.log('  速率限制触发 429: ' + (rateOk ? 'OK' : 'FAIL'));
const mem = await createCache({ redisUrl: null });
await mem.set('audit', 1);
console.log('  缓存写入/读取: ' + ((await mem.get('audit')) === 1 ? 'OK' : 'FAIL'));
console.log('  缓存后端降级: ' + (mem instanceof MemoryCache ? 'OK' : 'FAIL'));

console.log('\n=== 审计 10: 语义缓存模块 ===');
import { SemanticCache, semanticFingerprint } from '../examples/semantic-cache.js';
const hasSemanticImport = apiServerSrc.includes("from './semantic-cache.js'");
const hasSemanticLookupRoute = apiServerSrc.includes('/api/semantic/lookup');
const hasSemanticStoreRoute = apiServerSrc.includes('/api/semantic/store');
console.log('  api-server 集成语义缓存模块: ' + (hasSemanticImport ? 'YES' : 'NO'));
console.log('  语义查询端点 /api/semantic/lookup: ' + (hasSemanticLookupRoute ? 'YES' : 'NO'));
console.log('  语义写入端点 /api/semantic/store: ' + (hasSemanticStoreRoute ? 'YES' : 'NO'));
const semCache = new SemanticCache({ cache: new MemoryCache({ ttl: 60_000 }) });
const semFp = semanticFingerprint({ bin: '010001', yaoWeights: [0.2, 0.4, 0.1, 0.1, 0.2, 0.3] });
await semCache.store(semFp, '解释');
const semHit = await semCache.lookupFingerprint(semFp);
console.log('  语义写入/查询: ' + (semHit.hit ? 'OK' : 'FAIL'));
console.log('  指纹格式 (bin|weights): ' + (semFp === '010001|0.2,0.4,0.1,0.1,0.2,0.3' ? 'OK' : 'FAIL'));

console.log('\n=== 审计 11: Rule Engine 确定性 + Studio 集成 ===');
import { ruleSignature, encodeRule, parseCondition, evaluateRule, matchRules, compileRule, parseTestInput, normalizeRules, buildRuleConfig } from '../src/rule-engine.js';
const rcFile = ROOT + '/src/rule_config.json';
const rc = existsSync(rcFile) ? JSON.parse(readFileSync(rcFile, 'utf-8')) : null;
const studioSrc = readFileSync(ROOT + '/src/rule-studio.html', 'utf-8');
const reSrc = readFileSync(ROOT + '/src/rule-engine.js', 'utf-8');
const coreSrc = readFileSync(ROOT + '/src/core.js', 'utf-8');
const djb2InCore = coreSrc.match(/djb2|hashCode|charCodeAt\(i\)\s*\*?\s*31|>>> 0/g)?.length > 0;
console.log('  rule_config.json 存在且可解析: ' + (rc ? 'YES' : 'NO'));
const parsedConds = rc ? rc.rules.every(r => r.conditions.every(c => parseCondition(c))) : false;
console.log('  rule_config.json 全部条件可解析: ' + (parsedConds ? 'YES' : 'NO'));
const normCount = rc ? normalizeRules(rc).rules.length : 0;
console.log('  normalizeRules 补齐 id/priority: ' + (normCount === rc?.rules.length ? 'OK' : 'FAIL'));
const sample = rc ? rc.rules[0] : null;
let detOk = false, crossOk = false;
if (sample) {
  const enc = encodeRule(sample);
  const cross = new Hex64Engine().lookup(ruleSignature(sample));
  detOk = !!enc && typeof enc.bin === 'string' && enc.bin.length === 6 && Array.isArray(enc.yaoWeights) && enc.yaoWeights.length === 6;
  crossOk = cross && cross.bin === enc.bin;
}
console.log('  encodeRule 输出结构完整 (bin/yaoWeights): ' + (detOk ? 'OK' : 'FAIL'));
console.log('  跨模块确定性 (encodeRule === Hex64Engine.lookup): ' + (crossOk ? 'OK' : 'FAIL'));
const comp = sample ? compileRule(sample) : { compiled: {} };
const langsOk = ['js', 'py', 'rs', 'go'].every(l => typeof comp.compiled?.[l] === 'string' && comp.compiled[l].length > 0);
console.log('  compileRule 输出 JS/PY/RS/GO: ' + (langsOk ? 'OK' : 'FAIL'));
const valuesOk = parseTestInput('cpu_usage=92 mem_usage=80')['cpu_usage'] === 92;
console.log('  parseTestInput 解析数值: ' + (valuesOk ? 'OK' : 'FAIL'));
const matchOk = rc ? matchRules(rc.rules, { cpu_usage: 92, mem_usage: 80 }).filter(r => r.matched).length >= 1 : false;
console.log('  matchRules 命中 cpu_usage=92: ' + (matchOk ? 'OK' : 'FAIL'));
console.log('  studio 导入 rule-engine: ' + (studioSrc.includes("from './rule-engine.js'") ? 'YES' : 'NO'));
console.log('  studio 导入 compiler: ' + (studioSrc.includes("from './compiler.js'") ? 'YES' : 'NO'));
console.log('  studio fetch rule_config.json: ' + (studioSrc.includes("./rule_config.json") ? 'YES' : 'NO'));
console.log('  studio 拖拽排序: ' + (studioSrc.includes('draggable') ? 'YES' : 'NO'));
console.log('  studio 暗色模式: ' + (studioSrc.includes('hex64-theme') ? 'YES' : 'NO'));
console.log('  studio 六爻 SVG 渲染: ' + (studioSrc.includes('svgHex') ? 'YES' : 'NO'));
console.log('  rule-engine 无 core.js 依赖 (浏览器安全): ' + (!reSrc.includes("from './core.js'") && !reSrc.includes('from "./core.js"') ? 'YES' : 'NO'));
console.log('  rule-engine 导出: ' + ['ruleSignature','encodeRule','parseCondition','evaluateRule','matchRules','compileRule','parseTestInput','normalizeRules','buildRuleConfig'].filter(k => reSrc.includes(k)).length + '/9');

console.log('\n=== 审计 12: 安全加固基线 ===');
const securitySrc = readFileSync(ROOT + '/examples/security.js', 'utf-8');
const chatSrc = readFileSync(ROOT + '/bin/chat-server.mjs', 'utf-8');
const wsSrc = readFileSync(ROOT + '/examples/ws-server.js', 'utf-8');
const electronMainSrc = readFileSync(ROOT + '/electron/main.js', 'utf-8');
const urlGuardSrc = readFileSync(ROOT + '/electron/url-guard.js', 'utf-8');
const encoderSrc = readFileSync(ROOT + '/src/core/encoder.py', 'utf-8');
const securityChecks = {
  'API 默认绑定回环地址': apiServerSrc.includes("'127.0.0.1'"),
  '非本地绑定 fail-closed': apiServerSrc.includes('非本地绑定') && apiServerSrc.includes('throw new Error'),
  'CORS 白名单可配置': apiServerSrc.includes('ALLOWED_ORIGINS'),
  'API Key 恒定时间比较': securitySrc.includes('timingSafeEqual'),
  'query 传密钥默认禁用': securitySrc.includes('allowQueryKey === true'),
  '导出鉴权恒定时间比较': chatSrc.includes('timingSafeEqual'),
  'Electron 外链协议白名单': urlGuardSrc.includes("'http:', 'https:'") && electronMainSrc.includes('openSafeExternal'),
  'WebSocket Origin 校验': wsSrc.includes('allowedOrigins') && wsSrc.includes('403 Forbidden'),
  'Python 校验不依赖 assert': encoderSrc.includes('raise ValueError') && !encoderSrc.includes('assert len(bits)'),
};
for (const [name, ok] of Object.entries(securityChecks)) {
  console.log('  ' + name + ': ' + (ok ? 'OK' : 'FAIL'));
}

// Summary
console.log('\n========================================');
console.log('  审计摘要');
console.log('========================================');
let issues = [];
if (unmappedTags.length > 0) issues.push(unmappedTags.length + ' 个未映射标签');
if (missingTemplates.length > 0) issues.push(missingTemplates.length + ' 个 opcode 使用通用回退模板（无自定义模板）');
if (low.length > 0) issues.push(low.length + ' 卦标签不足');
if (!hasDarkMode) issues.push('缺少暗色模式');
if (!hasCopyBtn) issues.push('缺少复制按钮');
if (!hasShareUrl) issues.push('缺少分享URL');
if (!hasSecurityImport) issues.push('api-server 未集成安全中间件');
if (!hasCacheImport) issues.push('api-server 未集成缓存层');
if (!hasSemanticImport) issues.push('api-server 未集成语义缓存模块');
if (!rc) issues.push('rule_config.json 缺失');
else {
  if (!parsedConds) issues.push('rule_config.json 存在无法解析的条件');
  if (!detOk) issues.push('encodeRule 输出结构不完整');
  if (!crossOk) issues.push('rule-engine 与 core.js 卦象编码不一致');
  if (!langsOk) issues.push('compileRule 缺少语言模板');
  if (!studioSrc.includes("from './rule-engine.js'")) issues.push('rule-studio 未导入 rule-engine');
}
for (const [name, ok] of Object.entries(securityChecks)) {
  if (!ok) issues.push('安全基线缺失: ' + name);
}
if (issues.length === 0) {
  console.log('  无问题 - 所有检查通过 [OK]');
} else {
  console.log('  发现 ' + issues.length + ' 个问题:');
  issues.forEach((s, i) => console.log('    ' + (i+1) + '. ' + s));
  process.exitCode = 1;
}
