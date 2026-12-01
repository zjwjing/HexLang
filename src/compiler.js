import { TAG_TO_OP } from './database.js';
import { opTemplates } from './templates.js';

function escapeString(value, quote) {
  const escaped = value.replace(/\\/g, '\\\\').replace(/\0/g, '\\0')
    .replace(/\r/g, '\\r').replace(/\n/g, '\\n')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return quote === "'" ? escaped.replace(/'/g, "\\'") : escaped.replace(/"/g, '\\"');
}

function singleLine(value) {
  return value.replace(/[\r\n\u2028\u2029]/g, ' ');
}

const SAFE_IDENTIFIER_RE = /^[\p{L}_][\p{L}\p{N}_]*$/u;

function safeIdentifier(value) {
  return SAFE_IDENTIFIER_RE.test(value) ? value : 'hexagram';
}

function stringQuoteAt(template, offset) {
  let quote = '';
  for (let index = 0; index < offset; index += 1) {
    if (template[index] === '\\') {
      index += 1;
      continue;
    }
    if (template[index] === "'" || template[index] === '"') {
      quote = quote === template[index] ? '' : quote || template[index];
    }
  }
  return quote;
}

function compileTemplate(template) {
  const parts = [];
  const regex = /%[sdf]/g;
  let last = 0;
  let match;
  while ((match = regex.exec(template))) {
    parts.push(template.slice(last, match.index));
    if (match[0] !== '%s') {
      parts.push(match[0] === '%d' ? '60' : '1.5');
    } else {
      const linePrefix = template.slice(0, match.index).split('\n').at(-1).trimStart();
      const quote = stringQuoteAt(template, match.index);
      parts.push({ mode: linePrefix.startsWith('//') || linePrefix.startsWith('#') ? 'comment' : quote ? `string:${quote}` : 'identifier' });
    }
    last = match.index + 2;
  }
  parts.push(template.slice(last));
  return { fast: template.replace(/%d/g, '60').replace(/%f/g, '1.5'), parts };
}

function renderTemplate(plan, param) {
  if (SAFE_IDENTIFIER_RE.test(param)) return plan.fast.replace(/%s/g, param);
  return plan.parts.map(part => {
    if (typeof part === 'string') return part;
    if (part.mode === 'comment') return singleLine(param);
    if (part.mode === 'identifier') return safeIdentifier(param);
    return escapeString(param, part.mode.slice(-1));
  }).join('');
}

const TEMPLATE_PLANS = new Map(Object.entries(opTemplates).map(([op, templates]) => [
  op,
  Object.fromEntries(Object.entries(templates).map(([language, template]) => [language, compileTemplate(template)])),
]));

/**
 * Compile hexagram tags into code snippets for all 4 languages.
 * @param {object} hex - hexagram object with { name, tags, bin }
 * @returns {{ name: string, js: string, py: string, rs: string, go: string }}
 */
export function compileHex(hex) {
  if (!hex || typeof hex !== 'object' || !Array.isArray(hex.tags)) throw new TypeError('hex.tags must be an array');
  if (typeof hex.name !== 'string') throw new TypeError('hex.name must be a string');
  const ops = [...new Set(hex.tags.map(tag => {
    if (typeof tag !== 'string') throw new TypeError('hex tags must be strings');
    const op = TAG_TO_OP[tag] || tag.toUpperCase();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(op)) throw new TypeError(`invalid operation: ${tag}`);
    return op;
  }))];
  const param = hex.name || 'system';
  const js = [];
  const py = [];
  const rs = [];
  const go = [];

  // Keep render paths inline to avoid repeated template lookups in this hot loop.
  for (const op of ops) {
    const plans = TEMPLATE_PLANS.get(op);
    const lower = op.toLowerCase();
    js.push('  ' + renderTemplate(plans?.js || compileTemplate(`${lower}('%s');`), param));
    py.push('  ' + renderTemplate(plans?.py || compileTemplate(`${lower}('%s')`), param));
    rs.push('  ' + renderTemplate(plans?.rs || compileTemplate(`${lower}('%s')`), param));
    go.push('  ' + renderTemplate(plans?.go || compileTemplate(`${lower}('%s')`), param));
  }

  const name = singleLine(hex.name);
  const bin = singleLine(String(hex.bin ?? ''));
  return {
    name: hex.name,
    js: `// HexLang → JS  ·  ${name}  (${bin})\n${js.join('\n')}`,
    py: `# HexLang → PY  ·  ${name}  (${bin})\n${py.join('\n')}`,
    rs: `// HexLang → RS  ·  ${name}  (${bin})\n${rs.join('\n')}`,
    go: `// HexLang → GO  ·  ${name}  (${bin})\n${go.join('\n')}`,
  };
}
