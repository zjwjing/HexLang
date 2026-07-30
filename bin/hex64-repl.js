#!/usr/bin/env node

/**
 * Hex64 交互式 REPL 模式
 *
 * 启动方式：
 *   node bin/hex64.js --repl
 *   或者直接：node bin/hex64-repl.js
 *
 * 支持命令：
 *   encode <text>   - 编码文本为卦象
 *   lookup <index>  - 按索引查询卦象 (0-63)
 *   operate <op> <text> [second] - 易经运算
 *   list            - 列出所有64卦
 *   grid            - 显示8x8方图
 *   compile <text>  - 多语言编译
 *   compare <a> <b> - 比较两个输入
 *   count           - 显示统计信息
 *   help            - 显示帮助
 *   clear           - 清屏
 *   exit/quit       - 退出REPL
 */

import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS, TAG_TO_OP } from '../src/database.js';
import { compileHex } from '../src/compiler.js';
import { createInterface } from 'node:readline';

const B = s => `\x1b[1m${s}\x1b[22m`;
const D = s => `\x1b[2m${s}\x1b[22m`;
const CYAN = s => `\x1b[36m${s}\x1b[39m`;
const GREEN = s => `\x1b[32m${s}\x1b[39m`;
const YELLOW = s => `\x1b[33m${s}\x1b[39m`;
const MAGENTA = s => `\x1b[35m${s}\x1b[39m`;
const RED = s => `\x1b[31m${s}\x1b[39m`;
const BLUE = s => `\x1b[34m${s}\x1b[39m`;
const GRAY = s => `\x1b[90m${s}\x1b[39m`;
const RESET = '\x1b[0m';

const LOGO = `
${CYAN}   ╔══════════════════════════════════════╗${RESET}
${CYAN}   ║ ${B('Hex64 交互模式')} v1.2               ${D('REPL')}${CYAN} ║${RESET}
${CYAN}   ║ ${D('邵雍先天六十四卦 · 确定性编码')}    ${CYAN}║${RESET}
${CYAN}   ╚══════════════════════════════════════╝${RESET}
`;

const COMMANDS = {
  encode: { usage: 'encode <text>', desc: '编码文本为卦象' },
  lookup: { usage: 'lookup <index>', desc: '按索引查询卦象 (0-63)' },
  operate: { usage: 'operate <cuo|zong|bian|AND|OR|XOR|hu> <text> [second]', desc: '易经运算' },
  list: { usage: 'list', desc: '列出所有64卦' },
  grid: { usage: 'grid', desc: '显示8x8方图' },
  compile: { usage: 'compile <text>', desc: '多语言编译' },
  compare: { usage: 'compare <text1> <text2>', desc: '比较两个输入' },
  count: { usage: 'count', desc: '显示统计信息' },
  search: { usage: 'search <keyword>', desc: '按名称/标签搜索卦象' },
  help: { usage: 'help [command]', desc: '显示帮助' },
  clear: { usage: 'clear', desc: '清屏' },
  exit: { usage: 'exit/quit', desc: '退出REPL' },
};

export class Hex64Repl {
  constructor() {
    this.engine = new Hex64Engine();
    this.rl = null;
    this.history = [];
  }

  start() {
    console.log(LOGO);
    console.log(` ${D('输入 help 查看命令列表, exit 或 Ctrl+C 退出')}\n`);

    this.rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: `${CYAN('hex64>')} ${RESET}`,
      terminal: true,
    });

    this.rl.on('line', (line) => this.handleLine(line));
    this.rl.on('close', () => this.exit());
    this.rl.prompt();
  }

  handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) {
      this.rl.prompt();
      return;
    }

    this.history.push(trimmed);
    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);

    try {
      switch (cmd) {
        case 'encode': return this.cmdEncode(args);
        case 'lookup': return this.cmdLookup(args);
        case 'operate': return this.cmdOperate(args);
        case 'list': return this.cmdList();
        case 'grid': return this.cmdGrid();
        case 'compile': return this.cmdCompile(args);
        case 'compare': return this.cmdCompare(args);
        case 'count': return this.cmdCount();
        case 'search': return this.cmdSearch(args);
        case 'help': return this.cmdHelp(args);
        case 'clear': return this.cmdClear();
        case 'exit':
        case 'quit': return this.exit();
        default: return this.cmdUnknown(cmd);
      }
    } catch (err) {
      console.error(` ${RED('Error:')} ${err.message}`);
    }

    this.rl.prompt();
  }

  cmdEncode(args) {
    if (args.length === 0) {
      console.log(` ${YELLOW('Usage:')} encode <text>`);
      return;
    }
    const input = args.join(' ');
    const r = this.engine.tranceive(input);
    const compiled = compileHex(r.hexCode);
    console.log(this.formatHexOutput(input, r, compiled));
  }

  cmdLookup(args) {
    if (args.length === 0) {
      console.log(` ${YELLOW('Usage:')} lookup <index>`);
      return;
    }
    const idx = parseInt(args[0], 10);
    if (isNaN(idx) || idx < 0 || idx >= 64) {
      console.log(` ${RED('Error:')} 索引必须是 0-63 之间的整数`);
      return;
    }
    const hex = HEXAGRAMS[idx];
    console.log(`\n${B(' Hexagram')} ${D('#' + idx)}`);
    console.log(` ${CYAN('Binary:')} ${YELLOW(hex.bin)} ${B(hex.hex_font || '')} ${B(hex.name)}`);
    console.log(` ${CYAN('Pinyin:')} ${hex.pinyin}`);
    console.log(` ${CYAN('English:')} ${hex.en}${hex.english ? ' · ' + hex.english : ''}`);
    console.log(` ${CYAN('Category:')} ${hex.category}`);
    console.log(` ${CYAN('Weight:')} ${hex.weight}`);

    // 显示爻权重可视化
    if (hex.yao_weights) {
      console.log(` ${CYAN('Yao Weights:')}`);
      const yaoLabels = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
      hex.yao_weights.forEach((w, i) => {
        const bar = '█'.repeat(Math.round(w * 20));
        console.log(`   ${D(yaoLabels[i])} ${CYAN(bar)} ${YELLOW(w.toFixed(3))}`);
      });
    }

    console.log(` ${CYAN('Tags:')} ${hex.tags.join(', ')}`);
  }

  cmdOperate(args) {
    if (args.length < 2) {
      console.log(` ${YELLOW('Usage:')} operate <op> <text> [second]`);
      console.log(`   ${D('Ops: cuo, zong, bian, AND, OR, XOR, hu')}`);
      return;
    }
    const op = args[0];
    const input = args[1];
    const second = args[2];

    const validOps = ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu'];
    if (!validOps.includes(op)) {
      console.log(` ${RED('Error:')} 不支持的运算: ${op}`);
      console.log(`   ${D('支持:')} ${validOps.join(', ')}`);
      return;
    }

    const opResult = this.engine.operate(op, input, second);
    const inputHex = this.engine.lookup(input);
    const resultHex = HEXAGRAMS.find(h => h.bin === opResult.resultBin);

    const opLabels = { cuo: '错卦', zong: '综卦', bian: '变爻', AND: 'AND', OR: 'OR', XOR: 'XOR', hu: '互卦' };

    console.log(`\n${B(' Operation:')} ${opLabels[op] || op} ${D(`(${op})`)}`);
    console.log(` ${D('─'.repeat(40))}`);
    console.log(` ${CYAN('Input:')}  ${inputHex.bin} ${B(inputHex.hex_font || '')} ${B(inputHex.name)}`);
    console.log(` ${CYAN('Result:')} ${opResult.resultBin} ${B(resultHex ? (resultHex.hex_font || '') : '')} ${B(resultHex ? resultHex.name : '自定义')}`);
    if (resultHex) {
      console.log(` ${CYAN('Tags:')}   ${resultHex.tags.join(', ')}`);
    }

    // 可视化 bit 变化
    const inputBits = inputHex.bin.split('');
    const resultBits = opResult.resultBin.split('');
    let diffLine = '         ';
    let bitsLine = '         ';
    inputBits.forEach((b, i) => {
      const changed = b !== resultBits[i];
      bitsLine += changed ? `${RED(b)}→${GREEN(resultBits[i])} ` : `${GRAY(b)} `;
    });
    console.log(` ${CYAN('Bits:')}   ${bitsLine}`);
  }

  cmdList() {
    console.log(`\n${B(' All 64 Hexagrams')}`);
    console.log(`${D('─'.repeat(65))}`);
    for (let i = 0; i < 64; i++) {
      const h = HEXAGRAMS[i];
      const weightBar = '█'.repeat(Math.round(h.weight * 10));
      console.log(` ${YELLOW(String(i).padStart(2))} ${h.bin} ${h.hex_font || '  '} ${B(h.name.padEnd(6))} ${D(h.pinyin.padEnd(16))} ${GRAY(weightBar)} ${GRAY(h.weight.toFixed(2))}`);
    }
    console.log(`${D('─'.repeat(65))}`);
    console.log(` Total: ${HEXAGRAMS.length} hexagrams`);
  }

  cmdGrid() {
    console.log(`\n${B(' 先天六十四卦方图 (8×8)')}`);
    console.log(`${D(' 邵雍先天卦序 · 上卦(行) × 下卦(列)')}`);
    console.log(`${D('─'.repeat(52))}`);
    for (let row = 0; row < 8; row++) {
      let line = '  ';
      for (let col = 0; col < 8; col++) {
        const idx = row * 8 + col;
        const h = HEXAGRAMS[idx];
        line += `${h.hex_font || ' '} `;
      }
      console.log(line);
    }
    console.log(`${D('─'.repeat(52))}`);
    console.log(`${D(' Row = outer 3 bits (上卦), Col = inner 3 bits (下卦)')}`);
  }

  cmdCompile(args) {
    if (args.length === 0) {
      console.log(` ${YELLOW('Usage:')} compile <text>`);
      return;
    }
    const input = args.join(' ');
    const hex = this.engine.lookup(input);
    const compiled = compileHex(hex);

    console.log(`\n HexLang Compiler ${D(`— ${hex.name} (${hex.bin})`)}`);
    console.log(`${D('─'.repeat(40))}`);
    console.log(` ${BLUE('JavaScript:')}\n${compiled.js.split('\n').map(l => `   ${l}`).join('\n')}\n`);
    console.log(` ${GREEN('Python:')}\n${compiled.py.split('\n').map(l => `   ${l}`).join('\n')}\n`);
    console.log(` ${RED('Rust:')}\n${compiled.rs.split('\n').map(l => `   ${l}`).join('\n')}\n`);
    console.log(` ${CYAN('Go:')}\n${compiled.go.split('\n').map(l => `   ${l}`).join('\n')}`);
  }

  cmdCompare(args) {
    if (args.length < 2) {
      console.log(` ${YELLOW('Usage:')} compare <text1> <text2>`);
      return;
    }
    const a = this.engine.tranceive(args[0]);
    const b = this.engine.tranceive(args[1]);

    console.log(`\n${B(' Comparison')}`);
    console.log(`${D('─'.repeat(50))}`);
    console.log(` ${D('Input A:')} ${args[0]}`);
    console.log(` ${D('Input B:')} ${args.slice(1).join(' ')}`);
    console.log('');
    console.log(` ${D('Field')}    ${B('A'.padEnd(16))} ${B('B'.padEnd(16))} ${B('Match')}`);
    console.log(`${D('─'.repeat(50))}`);

    const fields = [
      ['Binary', a.hexCode.bin, b.hexCode.bin],
      ['Name', a.hexCode.name, b.hexCode.name],
      ['Category', a.hexCode.category, b.hexCode.category],
      ['Weight', a.hexCode.weight.toFixed(3), b.hexCode.weight.toFixed(3)],
    ];

    for (const [label, av, bv] of fields) {
      const match = av === bv ? GREEN('✓') : RED('✗');
      console.log(` ${D(label.padEnd(8))} ${CYAN(av.padEnd(16))} ${CYAN(bv.padEnd(16))} ${match}`);
    }

    // XOR 差异分析
    const xor = a.featureVec.map((v, i) => v ^ b.featureVec[i]);
    const diffCount = xor.filter(x => x).length;
    console.log(`\n ${D('差异位:')} ${diffCount}/6 ${diffCount === 0 ? GREEN('完全相同') : YELLOW(`${diffCount} 位不同`)}`);
  }

  cmdCount() {
    const hexCount = HEXAGRAMS.length;
    const tagCount = new Set(HEXAGRAMS.flatMap(h => h.tags)).size;

    // 按分类统计
    const categoryCount = {};
    HEXAGRAMS.forEach(h => {
      const cat = h.category.split('/')[0];
      categoryCount[cat] = (categoryCount[cat] || 0) + 1;
    });

    // 权重分布
    const weights = HEXAGRAMS.map(h => h.weight);
    const avgWeight = weights.reduce((a, b) => a + b, 0) / weights.length;
    const maxWeight = Math.max(...weights);
    const minWeight = Math.min(...weights);

    console.log(`\n${B(' Hex64 Database Statistics')}`);
    console.log(`${D('─'.repeat(40))}`);
    console.log(` ${CYAN('Hexagrams:')} ${hexCount}`);
    console.log(` ${CYAN('Tags:')}      ${tagCount}`);
    console.log(` ${CYAN('TagToOp:')}   ${Object.keys(TAG_TO_OP).length}`);
    console.log(` ${CYAN('Avg Weight:')} ${avgWeight.toFixed(3)}`);
    console.log(` ${CYAN('Max Weight:')} ${maxWeight.toFixed(3)}`);
    console.log(` ${CYAN('Min Weight:')} ${minWeight.toFixed(3)}`);
    console.log('');
    console.log(` ${D('Category Distribution:')}`);
    for (const [cat, count] of Object.entries(categoryCount).sort((a, b) => b[1] - a[1])) {
      const bar = '█'.repeat(count);
      console.log(`   ${GRAY(bar)} ${CYAN(cat.padEnd(6))} ${D(`×${count}`)}`);
    }
  }

  cmdSearch(args) {
    if (args.length === 0) {
      console.log(` ${YELLOW('Usage:')} search <keyword>`);
      return;
    }
    const keyword = args.join(' ').toLowerCase();
    const results = [];

    HEXAGRAMS.forEach((h, i) => {
      const matchName = h.name.includes(keyword);
      const matchPinyin = h.pinyin.toLowerCase().includes(keyword);
      const matchEn = (h.en || '').toLowerCase().includes(keyword);
      const matchTags = h.tags.some(t => t.includes(keyword));
      const matchCategory = h.category.toLowerCase().includes(keyword);

      if (matchName || matchPinyin || matchEn || matchTags || matchCategory) {
        results.push({ index: i, ...h });
      }
    });

    if (results.length === 0) {
      console.log(` ${YELLOW('No results found for:')} ${keyword}`);
      return;
    }

    console.log(`\n${B(` Search Results: ${results.length} matches for "${keyword}"`)}`);
    console.log(`${D('─'.repeat(65))}`);
    for (const h of results) {
      const matches = [];
      if (h.name.includes(keyword)) matches.push('name');
      if (h.pinyin.toLowerCase().includes(keyword)) matches.push('pinyin');
      if ((h.en || '').toLowerCase().includes(keyword)) matches.push('en');
      if (h.tags.some(t => t.includes(keyword))) matches.push('tags');
      if (h.category.toLowerCase().includes(keyword)) matches.push('category');
      console.log(` ${YELLOW(String(h.index).padStart(2))} ${h.bin} ${h.hex_font || '  '} ${B(h.name.padEnd(6))} ${D(h.pinyin.padEnd(16))} ${GRAY(matches.join(','))}`);
    }
  }

  cmdHelp(args) {
    if (args.length > 0 && COMMANDS[args[0]]) {
      const cmd = COMMANDS[args[0]];
      console.log(`\n${B(` ${args[0]}`)} — ${cmd.desc}`);
      console.log(` ${CYAN('Usage:')} ${cmd.usage}`);
      return;
    }

    console.log(`\n${B(' Hex64 REPL Commands')}`);
    console.log(`${D('─'.repeat(50))}`);
    const pad = Math.max(...Object.keys(COMMANDS).map(k => k.length));
    for (const [name, cmd] of Object.entries(COMMANDS)) {
      console.log(` ${GREEN(name.padEnd(pad))} ${D(cmd.desc)}`);
    }
    console.log(`${D('─'.repeat(50))}`);
    console.log(` ${D('Tab 自动补全 · Ctrl+C 退出')}`);
  }

  cmdClear() {
    console.clear();
    console.log(LOGO);
    console.log(` ${D('输入 help 查看命令列表, exit 或 Ctrl+C 退出')}\n`);
  }

  cmdUnknown(cmd) {
    console.log(` ${RED('Unknown command:')} ${cmd}`);
    console.log(` ${D('输入 help 查看命令列表')}`);
  }

  formatHexOutput(input, r, compiled) {
    const hc = r.hexCode;
    let out = '';
    out += `\n${B(' ┌── Hex64 Engine')} ${D('─'.repeat(35))}\n`;
    out += ` ${B('│')} ${CYAN('Input:')} ${B(hc.name)} ${D(`(${input})`)}\n`;
    out += ` ${B('│')} ${CYAN('Hexagram:')} ${YELLOW(hc.bin)} ${B(hc.hexFont)} ${B(hc.name)} ${D(`(${hc.pinyin})`)}\n`;
    out += ` ${B('│')} ${D(hc.en)}${hc.english && hc.english !== hc.en ? D(' · ') + D(hc.english) : ''}\n`;
    out += ` ${B('│')} ${CYAN('Index:')} ${hc.index}  ${CYAN('Weight:')} ${hc.weight}  ${CYAN('Category:')} ${hc.category}\n`;

    // 爻权重可视化
    if (hc.yao_weights) {
      out += ` ${B('│')} ${CYAN('Yao:')} ${hc.yao_weights.map(w => {
        const bar = '█'.repeat(Math.round(w * 10));
        return `${D(bar)}${YELLOW(w.toFixed(2))}`;
      }).join(' ')}\n`;
    }

    out += ` ${B('└')}${D('─'.repeat(50))}\n`;
    out += ` ${CYAN('Feature:')} [${r.featureVec.map(v => v ? GREEN(v) : D(v)).join(', ')}]\n`;
    out += ` ${CYAN('GPIO:')}    ${r.controlSignal.map(s => s === 'ON' ? GREEN(B('ON')) : RED('OFF')).join(' | ')}\n`;
    out += ` ${CYAN('Tags:')}    ${hc.tags.join(', ')}\n`;
    out += `\n ${MAGENTA('HexLang:')} ${r.pseudoCode}\n`;
    return out;
  }

  exit() {
    console.log(`\n ${CYAN('Goodbye!')} ${D('Hex64 REPL exiting...')}\n`);
    this.rl.close();
    process.exit(0);
  }
}

export async function startRepl() {
  const repl = new Hex64Repl();
  repl.start();
}

// 直接运行时启动REPL
if (import.meta.url === `file://${process.argv[1]}`) {
  startRepl();
}
