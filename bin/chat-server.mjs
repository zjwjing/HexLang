import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { URL } from 'node:url';

// ─── Load .env file if present ───
const envPath = path.resolve(import.meta.dirname, '..', '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([^#=]+?)\s*=\s*(.*?)\s*$/);
    if (m) process.env[m[1].trim()] = process.env[m[1].trim()] || m[2].trim();
  }
}

// ─── Hex64 Engine (inlined, compact) ───
const HEX = [
  {b:"000000",n:"坤为地",p:"kūn wéi dì",e:"The Receptive",en:"Responding",c:"稳定/承载",t:["承载","包容","柔顺","被动","存储","稳定"],w:.25,g:"䷁",yw:[.1,.11,.09,.09,.11,.1]},
  {b:"000001",n:"山地剥",p:"shān dì bō",e:"Splitting Apart",en:"Decaying",c:"变化/衰退",t:["剥落","衰退","更替","淘汰","清理","重置"],w:.4,g:"䷖",yw:[.08,.12,.11,.1,.12,.08]},
  {b:"000010",n:"水地比",p:"shuǐ dì bǐ",e:"Union",en:"Alliance",c:"关系/协作",t:["亲和","团结","归属","协作","关系"],w:.5,g:"䷇",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"000011",n:"风地观",p:"fēng dì guān",e:"Contemplation",en:"Observing",c:"观察/分析",t:["观察","审视","前瞻","分析"],w:.45,g:"䷓",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"000100",n:"雷地豫",p:"léi dì yù",e:"Enthusiasm",en:"Readiness",c:"准备/预备",t:["愉悦","预备","响应","激发"],w:.55,g:"䷏",yw:[.1,.12,.08,.08,.1,.12]},
  {b:"000101",n:"天地否",p:"tiān dì pǐ",e:"Standstill",en:"Blocked",c:"阻塞/停滞",t:["阻塞","停滞","不通","封闭","等待"],w:.15,g:"䷋",yw:[.07,.1,.13,.13,.1,.07]},
  {b:"000110",n:"火地晋",p:"huǒ dì jìn",e:"Progress",en:"Advancing",c:"成长/上升",t:["晋升","前进","光明","上升"],w:.6,g:"䷢",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"000111",n:"泽地萃",p:"zé dì cuì",e:"Gathering Together",en:"Gathering",c:"积累/储备",t:["汇聚","聚集","群体","丰盛"],w:.55,g:"䷬",yw:[.1,.11,.09,.09,.11,.1]},
  {b:"001000",n:"地山谦",p:"dì shān qiān",e:"Modesty",en:"Humble",c:"韬晦/隐忍",t:["谦虚","低调","隐忍","韬晦"],w:.35,g:"䷎",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"001001",n:"艮为山",p:"gèn wéi shān",e:"Keeping Still",en:"Stillness",c:"停止/等待",t:["静止","停止","稳固","等待"],w:.2,g:"䷳",yw:[.07,.09,.14,.14,.09,.07]},
  {b:"001010",n:"水山蹇",p:"shuǐ shān jiǎn",e:"Obstruction",en:"Hardship",c:"风险/困难",t:["困难","险阻","跋涉","阻碍"],w:.25,g:"䷦",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"001011",n:"风山渐",p:"fēng shān jiàn",e:"Development",en:"Gradual",c:"成长/渐进",t:["渐进","积累","发展","渐进"],w:.5,g:"䷴",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"001100",n:"雷山小过",p:"léi shān xiǎo guò",e:"Small Excess",en:"Small Exceeding",c:"过度/极端",t:["小过","过度","谨慎","微调"],w:.35,g:"䷽",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"001101",n:"天山遁",p:"tiān shān dùn",e:"Retreat",en:"Withdrawing",c:"撤退/退出",t:["退避","隐退","退出","撤退","撤退"],w:.2,g:"䷠",yw:[.07,.09,.14,.14,.09,.07]},
  {b:"001110",n:"火山旅",p:"huǒ shān lǚ",e:"The Wanderer",en:"Traveling",c:"移动/临时",t:["旅行","流动","临时","不安"],w:.3,g:"䷷",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"001111",n:"泽山咸",p:"zé shān xián",e:"Influence",en:"Mutual",c:"关系/互动",t:["感应","互动","吸引","影响"],w:.55,g:"䷞",yw:[.09,.12,.09,.09,.12,.09]},
  {b:"010000",n:"地火明夷",p:"dì huǒ míng yí",e:"Darkening of the Light",en:"Concealing",c:"韬晦/隐忍",t:["韬晦","隐忍","暗藏","待机"],w:.3,g:"䷣",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"010001",n:"山火贲",p:"shān huǒ bì",e:"Grace",en:"Adorning",c:"装饰/美化",t:["装饰","美化","文饰","外在"],w:.35,g:"䷕",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"010010",n:"水火既济",p:"shuǐ huǒ jì jì",e:"After Completion",en:"Completed",c:"完成/成功",t:["完成","成功","圆满","达成"],w:.7,g:"䷾",yw:[.11,.12,.07,.07,.12,.11]},
  {b:"010011",n:"风火家人",p:"fēng huǒ jiā rén",e:"The Family",en:"Household",c:"内部/归属",t:["家庭","内部","归属","亲密"],w:.5,g:"䷤",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"010100",n:"雷火丰",p:"léi huǒ fēng",e:"Abundance",en:"Fullness",c:"丰盛/丰富",t:["丰盛","充盈","盛况","繁荣"],w:.65,g:"䷶",yw:[.1,.12,.08,.08,.12,.1]},
  {b:"010101",n:"天火同人",p:"tiān huǒ tóng rén",e:"Fellowship",en:"Community",c:"团结/协作",t:["同心","协作","团结","共识"],w:.6,g:"䷌",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"010110",n:"离为火",p:"lí wéi huǒ",e:"The Clinging",en:"Radiance",c:"光明/文明",t:["光明","文明","依附","照耀"],w:.55,g:"䷝",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"010111",n:"泽火革",p:"zé huǒ gé",e:"Revolution",en:"Reforming",c:"变革/创新",t:["变革","革新","改变","除旧"],w:.5,g:"䷰",yw:[.08,.11,.11,.11,.11,.08]},
  {b:"011000",n:"地泽临",p:"dì zé lín",e:"Approach",en:"Approaching",c:"面临/监督",t:["面临","亲临","督导","治理"],w:.45,g:"䷒",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"011001",n:"山泽损",p:"shān zé sǔn",e:"Decrease",en:"Reducing",c:"减损/减少",t:["减损","减少","节制","牺牲"],w:.25,g:"䷨",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"011010",n:"水泽节",p:"shuǐ zé jié",e:"Limitation",en:"Moderating",c:"节制/控制",t:["节制","控制","调节","适度"],w:.4,g:"䷻",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"011011",n:"风泽中孚",p:"fēng zé zhōng fú",e:"Inner Truth",en:"Sincerity",c:"诚信/信任",t:["诚信","信任","真实","内心"],w:.5,g:"䷼",yw:[.1,.11,.09,.09,.11,.1]},
  {b:"011100",n:"雷泽归妹",p:"léi zé guī mèi",e:"The Marrying Maiden",en:"Returning",c:"回归/归宿",t:["回归","归宿","归属","结合"],w:.45,g:"䷵",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"011101",n:"天泽履",p:"tiān zé lǚ",e:"Treading",en:"Proceeding",c:"执行/实践",t:["履行","实践","执行","谨慎"],w:.5,g:"䷉",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"011110",n:"火泽睽",p:"huǒ zé kuí",e:"Divergence",en:"Opposition",c:"分歧/背离",t:["背离","分歧","对立","差异"],w:.3,g:"䷥",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"011111",n:"兑为泽",p:"duì wéi zé",e:"The Joyous",en:"Joy",c:"喜悦/交流",t:["喜悦","交流","沟通","开放"],w:.55,g:"䷹",yw:[.1,.12,.08,.08,.12,.1]},
  {b:"100000",n:"地雷复",p:"dì léi fù",e:"Return",en:"Turning Back",c:"恢复/回归",t:["复归","循环","回归","更新"],w:.45,g:"䷗",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"100001",n:"山雷颐",p:"shān léi yí",e:"Nourishment",en:"Sustaining",c:"滋养/维护",t:["滋养","修养","维护","保健"],w:.45,g:"䷚",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"100010",n:"水雷屯",p:"shuǐ léi zhūn",e:"Initial Difficulty",en:"Beginning",c:"创建/初始",t:["初创","艰难","萌芽","破土"],w:.35,g:"䷂",yw:[.08,.11,.11,.11,.11,.08]},
  {b:"100011",n:"风雷益",p:"fēng léi yì",e:"Increase",en:"Gaining",c:"增益/增长",t:["增益","增长","壮大","促进"],w:.6,g:"䷩",yw:[.1,.12,.08,.08,.12,.1]},
  {b:"100100",n:"震为雷",p:"zhèn wéi léi",e:"The Arousing",en:"Shock",c:"激发/启动",t:["震动","激发","启动","惊醒"],w:.5,g:"䷲",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"100101",n:"天雷无妄",p:"tiān léi wú wàng",e:"Innocence",en:"Unexpected",c:"本真/意外",t:["本真","意外","自然","无妄"],w:.4,g:"䷘",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"100110",n:"火雷噬嗑",p:"huǒ léi shì kè",e:"Biting Through",en:"Biting",c:"治理/裁决",t:["裁决","断案","治理","决断"],w:.45,g:"䷔",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"100111",n:"泽雷随",p:"zé léi suí",e:"Following",en:"Following",c:"跟随/适应",t:["跟随","顺应","适应","随从"],w:.5,g:"䷐",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"101000",n:"地水师",p:"dì shuǐ shī",e:"The Army",en:"Leading",c:"执行/领导",t:["军队","领导","统筹","指挥"],w:.5,g:"䷆",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"101001",n:"山水蒙",p:"shān shuǐ méng",e:"Youthful Folly",en:"Learning",c:"学习/启蒙",t:["启蒙","蒙昧","求知","教育"],w:.35,g:"䷃",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"101010",n:"坎为水",p:"kǎn wéi shuǐ",e:"The Abysmal",en:"Danger",c:"风险/危险",t:["险陷","深渊","危险","试探"],w:.2,g:"䷜",yw:[.07,.09,.14,.14,.09,.07]},
  {b:"101011",n:"风水涣",p:"fēng shuǐ huàn",e:"Dispersion",en:"Scattering",c:"分散/扩散",t:["涣散","散开","扩散","流动"],w:.35,g:"䷺",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"101100",n:"雷水解",p:"léi shuǐ xiè",e:"Deliverance",en:"Resolving",c:"解除/恢复",t:["解除","舒缓","危机","解脱"],w:.45,g:"䷧",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"101101",n:"天水讼",p:"tiān shuǐ sòng",e:"Conflict",en:"Contention",c:"冲突/争议",t:["冲突","诉讼","争议","争辩"],w:.3,g:"䷅",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"101110",n:"火水未济",p:"huǒ shuǐ wèi jì",e:"Before Completion",en:"Unfinished",c:"未完成/进行",t:["未济","未完成","继续","过渡"],w:.35,g:"䷿",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"101111",n:"泽水困",p:"zé shuǐ kùn",e:"Oppression",en:"Exhausted",c:"风险/困境",t:["困顿","困境","窘迫","忍耐"],w:.2,g:"䷮",yw:[.07,.09,.14,.14,.09,.07]},
  {b:"110000",n:"地风升",p:"dì fēng shēng",e:"Pushing Upward",en:"Ascending",c:"成长/上升",t:["上升","晋升","成长","升腾"],w:.55,g:"䷭",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"110001",n:"山风蛊",p:"shān fēng gǔ",e:"Work on Decay",en:"Reforming",c:"整治/革新",t:["整治","革新","整顿","治理"],w:.4,g:"䷑",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"110010",n:"水风井",p:"shuǐ fēng jǐng",e:"The Well",en:"Nourishing",c:"资源/供给",t:["资源","供给","源泉","滋养"],w:.55,g:"䷯",yw:[.1,.11,.09,.09,.11,.1]},
  {b:"110011",n:"巽为风",p:"xùn wéi fēng",e:"The Gentle",en:"Penetrating",c:"渗透/扩散",t:["渗透","谦逊","渐进","无孔不入"],w:.45,g:"䷸",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"110100",n:"雷风恒",p:"léi fēng héng",e:"Duration",en:"Constancy",c:"稳定/持久",t:["恒久","持久","坚持","稳定"],w:.45,g:"䷟",yw:[.09,.1,.11,.11,.1,.09]},
  {b:"110101",n:"天风姤",p:"tiān fēng gòu",e:"Coming to Meet",en:"Encounter",c:"相遇/连接",t:["相遇","邂逅","连接","接触"],w:.4,g:"䷫",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"110110",n:"火风鼎",p:"huǒ fēng dǐng",e:"The Cauldron",en:"Establishing",c:"创建/创新",t:["鼎立","创新","设立","革新"],w:.55,g:"䷱",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"110111",n:"泽风大过",p:"zé fēng dà guò",e:"Great Excess",en:"Exceeding",c:"过度/极端",t:["大过","过度","颠覆","非常"],w:.25,g:"䷛",yw:[.07,.09,.14,.14,.09,.07]},
  {b:"111000",n:"地天泰",p:"dì tiān tài",e:"Peace",en:"Flowing",c:"通泰/顺畅",t:["通泰","顺畅","和谐","安泰"],w:.7,g:"䷊",yw:[.11,.13,.06,.06,.13,.11]},
  {b:"111001",n:"山天大畜",p:"shān tiān dà chù",e:"Great Accumulation",en:"Accumulating",c:"积累/渐进",t:["积蓄","储备","积累","厚积"],w:.55,g:"䷙",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"111010",n:"水天需",p:"shuǐ tiān xū",e:"Waiting",en:"Needing",c:"等待/需求",t:["等待","需求","时机","预期"],w:.3,g:"䷄",yw:[.08,.1,.12,.12,.1,.08]},
  {b:"111011",n:"风天小畜",p:"fēng tiān xiǎo chù",e:"Small Accumulation",en:"Storing",c:"积累/储备",t:["小蓄","储备","积蓄","节制"],w:.5,g:"䷈",yw:[.09,.11,.1,.1,.11,.09]},
  {b:"111100",n:"雷天大壮",p:"léi tiān dà zhuàng",e:"Great Power",en:"Great Strength",c:"力量/强大",t:["强壮","强大","力量","盛壮"],w:.65,g:"䷡",yw:[.1,.12,.08,.08,.12,.1]},
  {b:"111101",n:"乾为天",p:"qián wéi tiān",e:"The Creative",en:"Creating",c:"创建/初始",t:["创造","刚健","主动","强大","初始"],w:.85,g:"䷀",yw:[.15,.16,.14,.14,.16,.15]},
  {b:"111110",n:"火天大有",p:"huǒ tiān dà yǒu",e:"Great Possession",en:"Abundance",c:"丰富/富足",t:["大有","丰饶","富足","成就"],w:.7,g:"䷍",yw:[.11,.12,.07,.07,.12,.11]},
  {b:"111111",n:"泽天夬",p:"zé tiān guài",e:"Breakthrough",en:"Deciding",c:"决断/决策",t:["决断","果断","决策","最终"],w:.6,g:"䷪",yw:[.1,.11,.09,.09,.11,.1]},
];

function djb2(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h << 5) + h + s.charCodeAt(i); return h >>> 0; }
function encode(input) {
  const h = djb2(input); const idx = h % 64; const e = HEX[idx];
  return { index: idx, hash: h, bin: e.b, hexFont: e.g, name: e.n, pinyin: e.p, en: e.e, english: e.en, category: e.c, tags: e.t, weight: e.w, yaoWeights: e.yw };
}

// ─── Training data logger ───
const TRAIN_DIR = path.resolve('data/training');
if (!fs.existsSync(TRAIN_DIR)) fs.mkdirSync(TRAIN_DIR, { recursive: true });
const logFile = path.join(TRAIN_DIR, `chat-${new Date().toISOString().slice(0,10)}.jsonl`);
function logTurn(userMsg, aiMsg, hex) {
  const entry = { ts: Date.now(), user: userMsg, ai: aiMsg, hexagram: { index: hex.index, bin: hex.bin, name: hex.name, en: hex.en, category: hex.category, tags: hex.tags, weight: hex.weight } };
  fs.appendFileSync(logFile, JSON.stringify(entry) + '\n');
  _ragIndex = null; // invalidate cache so next retrieval picks up the new turn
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

async function getAIResponse(messages, { signal } = {}) {
  const resp = await fetch(`${AI_API_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${AI_API_KEY}` },
    body: JSON.stringify({ model: AI_MODEL, messages, stream: false, max_tokens: 4096 }),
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
    body: JSON.stringify({ model: AI_MODEL, messages, stream: true, max_tokens: 4096 }),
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
function json(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

function html(res, code, content) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' });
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
function lsSet(k, v) { localStorage.setItem(k, JSON.stringify(v)); }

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

function addStreamStart() {
  const id = 'msg-'+genId(); streamId = id;
  msgs.push({role:'assistant',text:'',hex:null,ts:Date.now(),_streaming:true,_id:id});
  saveMsgs(); updateTopicMeta(); renderChat(); renderTopicList();
}

function updateStreamText(text) {
  const m = msgs.find(m => m._id === streamId);
  if (m) { m.text = text; renderChat(); }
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

function saveMsgs() { if (activeId) lsSet('hex64_topic_'+activeId, msgs); }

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

    const resp = await fetch('/api/chat', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ message: text, history, stream: true, rag: ragEnabled }),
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
    if (streamId) {
      const idx = msgs.findIndex(m => m._id === streamId);
      if (idx >= 0) { msgs.splice(idx, 1); streamId = null; saveMsgs(); renderChat(); }
    }
    addMsg('assistant', '⚠️ 错误: ' + e.message, null);
  } finally {
    sending = false;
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

searchInput.addEventListener('input', renderTopicList);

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
        'Access-Control-Allow-Origin': '*',
      });
      let full = '';
      for await (const chunk of streamAI(messages)) {
        full += chunk;
        res.write(`data: ${JSON.stringify({ type: 'chunk', text: chunk })}\n\n`);
      }
      const replyHex = encode(full);
      logTurn(message, full, hex);
      res.write(`data: ${JSON.stringify({ type: 'done', hex, replyHex, ragCount: ctx.length })}\n\n`);
      res.end();
    } else {
      const reply = await getAIResponse(messages);
      const replyHex = encode(reply);
      logTurn(message, reply, hex);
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
    const data = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
    json(res, 200, { success: true, data, count: data.length });
  } catch (e) {
    json(res, 500, { success: false, error: e.message });
  }
}

async function handleStats(req, res) {
  try {
    const content = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim() : '';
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
const host = '127.0.0.1';
http.createServer(route).listen(port, host, () => {
  console.log(`Hex64 Chat Server · http://${host}:${port} (localhost only)`);
  console.log(`  训练数据 → ${logFile}`);
  console.log(`  AI: ${AI_MODEL} @ ${AI_API_URL}`);
});
