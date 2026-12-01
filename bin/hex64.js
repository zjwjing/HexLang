#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS, TAG_TO_OP } from '../src/database.js';
import { compileHex } from '../src/compiler.js';
import { opTemplates } from '../src/templates.js';

const B = s => `\x1b[1m${s}\x1b[22m`;
const D = s => `\x1b[2m${s}\x1b[22m`;
const CYAN = s => `\x1b[36m${s}\x1b[39m`;
const GREEN = s => `\x1b[32m${s}\x1b[39m`;
const YELLOW = s => `\x1b[33m${s}\x1b[39m`;
const MAGENTA = s => `\x1b[35m${s}\x1b[39m`;
const RED = s => `\x1b[31m${s}\x1b[39m`;
const BLUE = s => `\x1b[34m${s}\x1b[39m`;
const DIM = s => `\x1b[2m${s}\x1b[22m`;
const GRAY = s => `\x1b[90m${s}\x1b[39m`;
const RESET = '\x1b[0m';

const LOGO = `
${CYAN}                  乾☰${RESET} ${YELLOW}111${RESET} ${GREEN}███${RESET}
${CYAN}                ╱              ╲${RESET}
${CYAN}          巽☴${RESET} ${YELLOW}011${RESET}              ${CYAN}兑☱${RESET} ${YELLOW}110${RESET}
${CYAN}          ${GRAY}░█░${RESET}                      ${GREEN}██░${RESET}
${CYAN}              │                      │${RESET}
${CYAN}        坎☵${RESET} ${YELLOW}010${RESET}              ${CYAN}离☲${RESET} ${YELLOW}101${RESET}
${CYAN}        ${GRAY}░░█${RESET}                      ${GREEN}█░█${RESET}
${CYAN}              │                      │${RESET}
${CYAN}          艮☶${RESET} ${YELLOW}001${RESET}              ${CYAN}震☳${RESET} ${YELLOW}100${RESET}
${CYAN}          ${GRAY}░██${RESET}                      ${GREEN}█░░${RESET}
${CYAN}                ╲              ╱${RESET}
${CYAN}                  坤☷${RESET} ${YELLOW}000${RESET} ${GRAY}░░░${RESET}
${YELLOW}        Hex64 Engine v1.0${RESET}
${DIM}  八经卦 · 先天卦序 · 莱布尼茨二进制${RESET}
`;








function formatOutput(input, r, compiled, jsonMode) {
  if (jsonMode) {
    return JSON.stringify({ input, ...r.hexCode, featureVec: r.featureVec, pseudoCode: r.pseudoCode, controlSignal: r.controlSignal, compiledJS: compiled.js, compiledPY: compiled.py, compiledRS: compiled.rs, compiledGO: compiled.go }, null, 2);
  }
  const hc = r.hexCode;
  const sep = D('\u2500'.repeat(50));
  let out = '';
  out += `\n${B(' \u250C\u2500\u2500 Hex64 Engine')} ${D('\u2500'.repeat(35))}\n`;
  out += ` ${B('\u2502')} ${CYAN('Input:')} ${B(hc.name)} ${D(`(${input})`)}\n`;
  out += ` ${B('\u2502')} ${CYAN('Hexagram:')} ${YELLOW(hc.bin)} ${B(hc.hexFont)} ${B(hc.name)} ${D(`(${hc.pinyin})`)}\n`;
  out += ` ${B('\u2502')} ${D(hc.en)}${hc.english && hc.english !== hc.en ? D(' · ') + D(hc.english) : ''}\n`;
  out += ` ${B('\u2502')} ${CYAN('Index:')} ${hc.index}  ${CYAN('Weight:')} ${hc.weight}  ${CYAN('Category:')} ${hc.category}\n`;
  out += ` ${B('\u2514')}${D('\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500')}\n`;
  out += ` ${CYAN('Feature:')} [${r.featureVec.map(v => v ? GREEN(v) : D(v)).join(', ')}]\n`;
  out += ` ${CYAN('GPIO:')}    ${r.controlSignal.map(s => s === 'ON' ? GREEN(B('ON')) : RED('OFF')).join(' | ')}\n`;
  out += ` ${CYAN('Tags:')}    ${hc.tags.join(', ')}\n`;
  out += `\n ${MAGENTA('HexLang:')} ${r.pseudoCode}\n`;
  out += `\n ${BLUE('JavaScript:')}\n${compiled.js.split('\n').map(l => `   ${l}`).join('\n')}\n`;
  out += `\n ${BLUE('Python:')}\n${compiled.py.split('\n').map(l => `   ${l}`).join('\n')}\n`;
  out += `\n ${RED('Rust:')}\n${compiled.rs.split('\n').map(l => `   ${l}`).join('\n')}\n`;
  out += `\n ${CYAN('Go:')}\n${compiled.go.split('\n').map(l => `   ${l}`).join('\n')}\n`;
  return out;
}

function formatOpOutput(opResult, jsonMode) {
  if (jsonMode) {
    return JSON.stringify(opResult, null, 2);
  }
  const i = opResult.input;
  const r = opResult.result;
  const sep = D('\u2500'.repeat(50));
  let out = '';
  out += `\n${B(' \u250C\u2500\u2500 Hex64 Operation')} ${D('\u2500'.repeat(32))}\n`;
  out += ` ${B('\u2502')} ${CYAN('Op:')} ${B(opResult.op)}  ${D('- ')}\n`;
  out += ` ${B('\u2502')} ${CYAN('Input:')} ${YELLOW(i.bin)} ${B(i.name)} ${D(`(${i.en})`)}\n`;
  out += ` ${B('\u2502')} ${CYAN('Result:')} ${YELLOW(opResult.resultBin)} ${B(r.name)} ${D(`(${r.en})`)}\n`;
  if (r.bin) {
    const compiled = compileHex(r);
    out += ` ${B('\u2514')}${D('\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500')}\n`;
    out += ` ${BLUE('JavaScript:')}\n${compiled.js.split('\n').map(l => `   ${l}`).join('\n')}\n`;
    out += `\n ${BLUE('Python:')}\n${compiled.py.split('\n').map(l => `   ${l}`).join('\n')}\n`;
    out += `\n ${RED('Rust:')}\n${compiled.rs.split('\n').map(l => `   ${l}`).join('\n')}\n`;
    out += `\n ${CYAN('Go:')}\n${compiled.go.split('\n').map(l => `   ${l}`).join('\n')}\n`;
  }
  return out;
}

function processInput(engine, input, opFlag, jsonMode) {
  if (opFlag) {
    const opResult = engine.operate(opFlag, input);
    return formatOpOutput(opResult, jsonMode);
  }
  const r = engine.tranceive(input);
  const compiled = compileHex(r.hexCode);
  return formatOutput(input, r, compiled, jsonMode);
}

function processOpInput(engine, op, input, secondInput, jsonMode) {
  const opResult = engine.operate(op, input, secondInput);
  if (jsonMode) return JSON.stringify(opResult, null, 2);
  return formatOpOutput(opResult, jsonMode);
}

function usage() {
  console.log(`Usage:
  node bin/hex64.js <text>...
  echo <text> | node bin/hex64.js
  node bin/hex64.js --op <cuo|zong|bian|AND|OR|XOR|hu> <text> [secondText]
  node bin/hex64.js --json <text>...
  node bin/hex64.js --lookup <index>
  node bin/hex64.js --list
  node bin/hex64.js --grid
  node bin/hex64.js --server [--port <port>]
  node bin/hex64.js --repl

Commands:
  <text>           Encode text to hexagram
  --op <op>        Perform operation (cuo/zong/bian/AND/OR/XOR/hu)
  --lookup <idx>   Lookup hexagram by index (0-63)
  --list           List all 64 hexagrams
  --grid           Display 8x8 hexagram grid
  --server         Start HTTP API server
  --repl           Start interactive REPL mode

Commands:
  <text>           Encode text to hexagram
  --op <op>        Perform operation (cuo/zong/bian/AND/OR/XOR/hu)
  --lookup <idx>   Lookup hexagram by index (0-63)
  --list           List all 64 hexagrams
  --grid           Display 8x8 hexagram grid
  --server         Start HTTP API server

Options:
  --json           JSON output (machine-readable)
  --port <port>    Server port (default: 3456)
  --help           Show this help

Examples:
  node bin/hex64.js hello
  node bin/hex64.js --op cuo hello
  node bin/hex64.js --op AND hello world
  node bin/hex64.js --lookup 0
  node bin/hex64.js --list --json
  node bin/hex64.js --server --port 8080`);
}

const args = process.argv.slice(2);
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
if (args.includes('--help') || args.includes('-h')) {
  usage();
  process.exit(0);
}

let opFlag = null;
let jsonMode = false;
let positional = [];
let lookupIndex = null;
let listMode = false;
let gridMode = false;
let serverMode = false;
let replMode = false;
let versionMode = false;
let serverPort = 3456;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--op') {
    if (i + 1 >= args.length) {
      console.error('Error: --op requires a value (e.g., --op cuo)');
      usage();
      process.exit(1);
    }
    opFlag = args[++i];
  } else if (args[i] === '--json') {
    jsonMode = true;
  } else if (args[i] === '--version') {
    versionMode = true;
  } else if (args[i] === '--lookup') {
    if (i + 1 >= args.length) {
      console.error('Error: --lookup requires an index (0-63)');
      usage();
      process.exit(1);
    }
    const value = args[++i];
    if (!/^\d+$/.test(value)) {
      console.error('Error: --lookup requires an integer index (0-63)');
      process.exit(1);
    }
    lookupIndex = Number(value);
  } else if (args[i] === '--list') {
    listMode = true;
  } else if (args[i] === '--grid') {
    gridMode = true;
  } else if (args[i] === '--server') {
    serverMode = true;
  } else if (args[i] === '--repl') {
    replMode = true;
  } else if (args[i] === '--port') {
    if (i + 1 >= args.length) {
      console.error('Error: --port requires a value');
      usage();
      process.exit(1);
    }
    const value = args[++i];
    if (!/^\d+$/.test(value) || Number(value) > 65535) {
      console.error('Error: --port requires an integer from 0 to 65535');
      process.exit(1);
    }
    serverPort = Number(value);
  } else if (args[i] === '--help' || args[i] === '-h') {
    usage();
    process.exit(0);
  } else if (args[i].startsWith('-')) {
    console.error(`Error: Unknown option: ${args[i]}`);
    process.exit(1);
  } else {
    positional.push(args[i]);
  }
}

if (versionMode) {
  console.log(version);
  process.exit(0);
}

const engine = new Hex64Engine();

if (!jsonMode) console.log(LOGO);

// 处理 --lookup 命令
if (lookupIndex !== null) {
  if (lookupIndex < 0 || lookupIndex >= 64) {
    console.error('Error: Index must be between 0 and 63');
    process.exit(1);
  }
  const hex = HEXAGRAMS[lookupIndex];
  if (jsonMode) {
    console.log(JSON.stringify({ index: lookupIndex, ...hex }, null, 2));
  } else {
    console.log(`\n${B(' Hexagram')} ${D('#' + lookupIndex)}`);
    console.log(` ${CYAN('Binary:')} ${YELLOW(hex.bin)} ${B(hex.hex_font || '')} ${B(hex.name)}`);
    console.log(` ${CYAN('Pinyin:')} ${hex.pinyin}`);
    console.log(` ${CYAN('English:')} ${hex.en}${hex.english ? ' · ' + hex.english : ''}`);
    console.log(` ${CYAN('Category:')} ${hex.category}`);
    console.log(` ${CYAN('Weight:')} ${hex.weight}`);
    console.log(` ${CYAN('Tags:')} ${hex.tags.join(', ')}`);
    if (hex.yao_weights) {
      console.log(` ${CYAN('Yao Weights:')} [${hex.yao_weights.map(w => w.toFixed(3)).join(', ')}]`);
    }
  }
  process.exit(0);
}

// 处理 --list 命令
if (listMode) {
  if (jsonMode) {
    console.log(JSON.stringify(HEXAGRAMS.map((h, i) => ({ index: i, bin: h.bin, name: h.name, pinyin: h.pinyin, en: h.en, category: h.category, weight: h.weight })), null, 2));
  } else {
    console.log(`\n${B(' All 64 Hexagrams')}`);
    console.log(`${D('─'.repeat(60))}`);
    for (let i = 0; i < 64; i++) {
      const h = HEXAGRAMS[i];
      console.log(` ${YELLOW(String(i).padStart(2))} ${h.bin} ${h.hex_font || '  '} ${B(h.name.padEnd(6))} ${D(h.pinyin.padEnd(20))} ${GRAY(h.en)}`);
    }
    console.log(`${D('─'.repeat(60))}`);
    console.log(` Total: ${HEXAGRAMS.length} hexagrams`);
  }
  process.exit(0);
}

// 处理 --grid 命令
if (gridMode) {
  console.log(`\n${B(' 先天六十四卦方图 (8×8)')}`);
  console.log(`${D('─'.repeat(50))}`);
  for (let row = 0; row < 8; row++) {
    let line = ' ';
    for (let col = 0; col < 8; col++) {
      const idx = row * 8 + col;
      const h = HEXAGRAMS[idx];
      line += `${YELLOW(h.bin.substring(0, 3))}${h.hex_font || ' '}${D(' ')}`;
    }
    console.log(line);
  }
  console.log(`${D('─'.repeat(50))}`);
  console.log(`${D(' Row = outer 3 bits, Col = inner 3 bits')}`);
  process.exit(0);
}

// 处理 --server 命令
if (serverMode) {
  const { startServer } = await import('../examples/api-server.js');
  await startServer(serverPort);
  process.exit(0);
}

// 处理 --repl 交互模式
if (replMode || (positional.length === 0 && process.stdin.isTTY && !listMode && !gridMode && !serverMode && lookupIndex === null)) {
  const { startRepl } = await import('../bin/hex64-repl.js');
  await startRepl();
  process.exit(0);
}

if (positional.length > 0) {
  if (opFlag && (opFlag === 'AND' || opFlag === 'OR' || opFlag === 'XOR')) {
    const primary = positional[0];
    const secondary = positional[1];
    const output = processOpInput(engine, opFlag, primary, secondary, jsonMode);
    console.log(output);
  } else if (opFlag && opFlag === 'bian') {
    const primary = positional[0];
    const secondary = positional[1];
    const output = processOpInput(engine, opFlag, primary, secondary, jsonMode);
    console.log(output);
  } else {
    for (const input of positional) {
      if (opFlag) {
        const output = processInput(engine, input, opFlag, jsonMode);
        console.log(output);
      } else {
        const r = engine.tranceive(input);
        const compiled = compileHex(r.hexCode);
        console.log(formatOutput(input, r, compiled, jsonMode));
      }
    }
  }
} else if (!process.stdin.isTTY) {
  let buffer = '';
  process.stdin.setEncoding('utf-8');
  process.stdin.on('data', chunk => { buffer += chunk; });
  process.stdin.on('end', () => {
    const lines = buffer.split('\n').filter(l => l.trim());
    for (const line of lines) {
      const input = line.trim();
      if (!input) continue;
      if (opFlag && (opFlag === 'AND' || opFlag === 'OR' || opFlag === 'XOR')) {
        const parts = input.split(/\s+/);
        const primary = parts[0];
        const secondary = parts[1];
        console.log(processOpInput(engine, opFlag, primary, secondary, jsonMode));
      } else {
        console.log(processInput(engine, input, opFlag, jsonMode));
      }
    }
  });
} else {
  usage();
}
