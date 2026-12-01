const MAX_EXPRESSION_LENGTH = 512;
const MAX_NUMERIC_DIGITS = 128;
const MAX_TOKENS = 256;
const MAX_DEPTH = 32;
const MAX_RESULT_BITS = 4096;
const KELVIN_OFFSET = { n: 5463n, d: 20n };

export class ComputationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ComputationError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new ComputationError(code, message);
}

function gcd(a, b) {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function rational(n, d = 1n) {
  if (d === 0n) fail('DIVISION_BY_ZERO', 'division by zero');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const divisor = gcd(n, d);
  return { n: n / divisor, d: d / divisor };
}

function add(a, b) {
  return checkResultSize(rational(a.n * b.d + b.n * a.d, a.d * b.d));
}

function subtract(a, b) {
  return checkResultSize(rational(a.n * b.d - b.n * a.d, a.d * b.d));
}

function multiply(a, b) {
  return checkResultSize(rational(a.n * b.n, a.d * b.d));
}

function divide(a, b) {
  if (b.n === 0n) fail('DIVISION_BY_ZERO', 'division by zero');
  return checkResultSize(rational(a.n * b.d, a.d * b.n));
}

function checkResultSize(value) {
  const bits = Math.max(value.n.toString(2).length, value.d.toString(2).length);
  if (bits > MAX_RESULT_BITS) fail('RESULT_TOO_LARGE', 'computation result is too large');
  return value;
}

function formatRational(value) {
  let denominator = value.d;
  let twos = 0;
  let fives = 0;
  while (denominator % 2n === 0n) {
    denominator /= 2n;
    twos += 1;
  }
  while (denominator % 5n === 0n) {
    denominator /= 5n;
    fives += 1;
  }
  if (denominator !== 1n) return `${value.n}/${value.d}`;

  const scale = Math.max(twos, fives);
  const scaled = value.n * ((10n ** BigInt(scale)) / value.d);
  const negative = scaled < 0n;
  const digits = (negative ? -scaled : scaled).toString().padStart(scale + 1, '0');
  const integer = scale === 0 ? digits : digits.slice(0, -scale);
  const fraction = scale === 0 ? '' : digits.slice(-scale).replace(/0+$/u, '');
  return `${negative ? '-' : ''}${integer}${fraction ? `.${fraction}` : ''}`;
}

function normalizeExpression(expression) {
  return expression.replace(/[＋－×÷／（）]/gu, character => ({
    '＋': '+',
    '－': '-',
    '×': '*',
    '÷': '/',
    '／': '/',
    '（': '(',
    '）': ')',
  })[character]);
}

function tokenize(expression) {
  const source = normalizeExpression(expression);
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index];
    if (/\s/u.test(character)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/u.test(character)) {
      const start = index;
      let digits = 0;
      let dots = 0;
      while (index < source.length && /[0-9.]/u.test(source[index])) {
        if (source[index] === '.') dots += 1;
        else digits += 1;
        index += 1;
      }
      const text = source.slice(start, index);
      if (digits === 0 || dots > 1) fail('INVALID_EXPRESSION', 'invalid numeric literal');
      if (digits > MAX_NUMERIC_DIGITS) fail('NUMERIC_LIMIT', 'numeric literal is too long');
      tokens.push({ type: 'number', value: text });
      continue;
    }
    if ('+-*/()'.includes(character)) {
      tokens.push({ type: character, value: character });
      index += 1;
      continue;
    }
    fail('INVALID_EXPRESSION', `invalid character: ${character}`);
  }
  if (tokens.length > MAX_TOKENS) fail('INVALID_EXPRESSION', 'too many expression tokens');
  return tokens;
}

function parseNumericLiteral(text) {
  const [integer = '', fraction = ''] = text.split('.');
  const digits = `${integer}${fraction}` || '0';
  return checkResultSize(rational(BigInt(digits), 10n ** BigInt(fraction.length)));
}

function parseExpressionTokens(tokens) {
  let position = 0;
  let depth = 0;

  function peek(type) {
    return tokens[position]?.type === type;
  }

  function consume(type) {
    if (!peek(type)) fail('INVALID_EXPRESSION', `expected ${type}`);
    return tokens[position++];
  }

  function parsePrimary() {
    if (peek('number')) return parseNumericLiteral(tokens[position++].value);
    if (peek('(')) {
      position += 1;
      depth += 1;
      if (depth > MAX_DEPTH) fail('DEPTH_LIMIT', 'expression nesting is too deep');
      const value = parseSum();
      consume(')');
      depth -= 1;
      return value;
    }
    fail('INVALID_EXPRESSION', 'expected a number or parenthesized expression');
  }

  function parseUnary() {
    if (peek('+')) {
      position += 1;
      return parseUnary();
    }
    if (peek('-')) {
      position += 1;
      const value = parseUnary();
      return checkResultSize(rational(-value.n, value.d));
    }
    return parsePrimary();
  }

  function parseProduct() {
    let value = parseUnary();
    while (peek('*') || peek('/')) {
      const operator = tokens[position++].type;
      const right = parseUnary();
      value = operator === '*' ? multiply(value, right) : divide(value, right);
    }
    return value;
  }

  function parseSum() {
    let value = parseProduct();
    while (peek('+') || peek('-')) {
      const operator = tokens[position++].type;
      const right = parseProduct();
      value = operator === '+' ? add(value, right) : subtract(value, right);
    }
    return value;
  }

  if (tokens.length === 0) fail('INVALID_EXPRESSION', 'expression is empty');
  const result = parseSum();
  if (position !== tokens.length) fail('INVALID_EXPRESSION', 'unexpected token');
  return result;
}

const UNITS = new Map();

function registerUnit(symbol, dimension, factor, aliases = []) {
  const entry = { symbol, dimension, factor };
  UNITS.set(symbol, entry);
  for (const alias of aliases) UNITS.set(alias, entry);
}

registerUnit('mm', 'length', rational(1n, 1000n), ['毫米']);
registerUnit('cm', 'length', rational(1n, 100n), ['厘米']);
registerUnit('m', 'length', rational(1n), ['米']);
registerUnit('km', 'length', rational(1000n), ['千米', '公里']);
registerUnit('in', 'length', rational(127n, 5000n), ['英寸']);
registerUnit('ft', 'length', rational(381n, 1250n), ['英尺']);
registerUnit('yd', 'length', rational(1143n, 1250n), ['码']);
registerUnit('mi', 'length', rational(201168n, 125n), ['英里']);
registerUnit('mg', 'mass', rational(1n, 1000n), ['毫克']);
registerUnit('g', 'mass', rational(1n), ['克']);
registerUnit('kg', 'mass', rational(1000n), ['千克', '公斤']);
registerUnit('t', 'mass', rational(1000000n), ['吨']);
registerUnit('lb', 'mass', rational(45359237n, 100000n), ['磅']);
registerUnit('oz', 'mass', rational(45359237n, 1600000n), ['盎司']);
registerUnit('ms', 'time', rational(1n, 1000n), ['毫秒']);
registerUnit('s', 'time', rational(1n), ['秒']);
registerUnit('min', 'time', rational(60n), ['分钟']);
registerUnit('h', 'time', rational(3600n), ['小时', '钟头']);
registerUnit('day', 'time', rational(86400n), ['天', '日']);
registerUnit('B', 'data', rational(1n), ['字节']);
registerUnit('KB', 'data', rational(1000n), ['千字节']);
registerUnit('MB', 'data', rational(1000000n), ['兆字节']);
registerUnit('GB', 'data', rational(1000000000n), ['吉字节']);
registerUnit('TB', 'data', rational(1000000000000n), ['太字节']);
registerUnit('KiB', 'data', rational(1024n));
registerUnit('MiB', 'data', rational(1048576n));
registerUnit('GiB', 'data', rational(1073741824n));
registerUnit('TiB', 'data', rational(1099511627776n));
registerUnit('°C', 'temperature', null, ['℃', '摄氏度']);
registerUnit('°F', 'temperature', null, ['℉', '华氏度']);
registerUnit('K', 'temperature', null, ['开尔文']);

function normalizeUnit(unit) {
  if (typeof unit !== 'string') fail('INVALID_REQUEST', 'unit must be a string');
  const entry = UNITS.get(unit.trim());
  if (!entry) fail('INVALID_UNIT', `unknown unit: ${unit}`);
  return entry;
}

function lookupUnitEntry(unit) {
  if (typeof unit !== 'string') return undefined;
  const trimmed = unit.trim();
  return trimmed ? UNITS.get(trimmed) : undefined;
}

export function resolveUnitDimension(unit) {
  const entry = lookupUnitEntry(unit);
  return entry ? entry.dimension : null;
}

export function classifyConversionFailure(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return null;
  const hasFrom = spec.fromUnit !== undefined && spec.fromUnit !== null && spec.fromUnit !== '';
  const hasTo = spec.toUnit !== undefined && spec.toUnit !== null && spec.toUnit !== '';
  if (!hasFrom && !hasTo) return null;
  if (!hasFrom || !hasTo) {
    return {
      code: 'UNKNOWN_UNIT',
      message: `单位成对缺失（缺少${hasFrom ? '目标' : '源'}单位），无法换算`,
    };
  }
  const from = lookupUnitEntry(spec.fromUnit);
  const to = lookupUnitEntry(spec.toUnit);
  if (!from || !to) {
    return {
      code: 'UNKNOWN_UNIT',
      message: `未知单位「${String(from ? spec.toUnit : spec.fromUnit).trim()}」，无法换算`,
    };
  }
  if (from.dimension !== to.dimension) {
    return {
      code: 'INCOMPATIBLE_UNITS',
      message: `单位维度不一致（${from.dimension} 与 ${to.dimension}），无法换算`,
    };
  }
  return null;
}

export function normalizeComputationSpec(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    fail('INVALID_REQUEST', 'computation spec must be an object');
  }
  const { expression, fromUnit, toUnit } = spec;
  if (typeof expression !== 'string') fail('INVALID_REQUEST', 'expression must be a string');
  const trimmed = expression.trim();
  if (trimmed.length > MAX_EXPRESSION_LENGTH) fail('EXPRESSION_TOO_LONG', 'expression is too long');
  const tokens = tokenize(trimmed).map(token => token.type === 'number'
    ? { type: token.type, value: formatRational(parseNumericLiteral(token.value)) }
    : token);
  const hasFromUnit = fromUnit !== undefined && fromUnit !== null && fromUnit !== '';
  const hasToUnit = toUnit !== undefined && toUnit !== null && toUnit !== '';
  if (hasFromUnit !== hasToUnit) fail('UNIT_PAIR_REQUIRED', 'fromUnit and toUnit must be provided together');
  return {
    tokens,
    fromUnit: hasFromUnit ? normalizeUnit(fromUnit).symbol : null,
    toUnit: hasToUnit ? normalizeUnit(toUnit).symbol : null,
  };
}

function toKelvin(value, unit) {
  if (unit === 'K') return value;
  if (unit === '°C') return add(value, KELVIN_OFFSET);
  return add(multiply(subtract(value, rational(32n)), rational(5n, 9n)), KELVIN_OFFSET);
}

function fromKelvin(value, unit) {
  if (unit === 'K') return value;
  const celsius = subtract(value, KELVIN_OFFSET);
  if (unit === '°C') return celsius;
  return add(multiply(celsius, rational(9n, 5n)), rational(32n));
}

export function computeExact(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    fail('INVALID_REQUEST', 'request must be an object');
  }
  const { expression, fromUnit, toUnit } = request;
  if (typeof expression !== 'string') fail('INVALID_REQUEST', 'expression must be a string');
  const trimmed = expression.trim();
  if (trimmed.length > MAX_EXPRESSION_LENGTH) fail('EXPRESSION_TOO_LONG', 'expression is too long');

  let value = parseExpressionTokens(tokenize(trimmed));
  let unit = null;
  let canonicalFromUnit = null;
  let canonicalToUnit = null;
  const hasFromUnit = fromUnit !== undefined && fromUnit !== null && fromUnit !== '';
  const hasToUnit = toUnit !== undefined && toUnit !== null && toUnit !== '';
  if (hasFromUnit !== hasToUnit) fail('UNIT_PAIR_REQUIRED', 'fromUnit and toUnit must be provided together');

  if (hasFromUnit) {
    const from = normalizeUnit(fromUnit);
    const to = normalizeUnit(toUnit);
    if (from.dimension !== to.dimension) fail('INCOMPATIBLE_UNITS', 'units have incompatible dimensions');
    value = from.dimension === 'temperature'
      ? fromKelvin(toKelvin(value, from.symbol), to.symbol)
      : divide(multiply(value, from.factor), to.factor);
    unit = to.symbol;
    canonicalFromUnit = from.symbol;
    canonicalToUnit = to.symbol;
  }

  const formatted = formatRational(value);
  const canonicalNumber = unit && value.d !== 1n ? `${value.n}/${value.d}` : formatted;
  return {
    operation: 'exact_compute',
    expression: trimmed,
    rational: `${value.n}/${value.d}`,
    value: formatted,
    unit,
    fromUnit: canonicalFromUnit,
    toUnit: canonicalToUnit,
    canonical: unit ? `${canonicalNumber} ${unit}` : formatted,
  };
}

export function formatComputationMarker(result) {
  return `【计算结果：${result.canonical}】`;
}

const NUMBER_SOURCE = '[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)';
const UNIT_SOURCE = [...UNITS.keys()]
  .sort((a, b) => b.length - a.length)
  .map(unit => unit.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
  .join('|');
const QUANTITY_RE = new RegExp(`^\\s*(${NUMBER_SOURCE})\\s*(${UNIT_SOURCE})\\s*$`, 'u');

function parseQuantity(text) {
  const match = QUANTITY_RE.exec(text);
  if (!match) return null;
  try {
    const result = computeExact({ expression: match[1] });
    return {
      expression: match[1],
      fromUnit: normalizeUnit(match[2]).symbol,
      value: result,
    };
  } catch {
    return null;
  }
}

function conversionCandidate(text) {
  const convertMatch = /^(?:把\s*)?(.+?)\s*(?:转换为|转换成|换算成|换算为|转成|化为)\s*(.+)$/u.exec(text);
  if (convertMatch) return { quantityText: convertMatch[1], targetText: convertMatch[2] };
  const equalsMatch = /^(.+?)\s*(?:等于多少|是多少|等于)\s*(.+)$/u.exec(text);
  if (equalsMatch) return { quantityText: equalsMatch[1], targetText: equalsMatch[2] };
  return null;
}

function conversionSpec(text) {
  const candidate = conversionCandidate(text);
  if (!candidate) return null;
  const quantity = parseQuantity(candidate.quantityText);
  if (!quantity) return null;
  const rejection = classifyConversionFailure({
    expression: quantity.expression,
    fromUnit: quantity.fromUnit,
    toUnit: candidate.targetText,
  });
  const target = lookupUnitEntry(candidate.targetText);
  const spec = {
    expression: quantity.expression,
    fromUnit: quantity.fromUnit,
    toUnit: target ? target.symbol : null,
  };
  return { spec, rejection };
}

function arithmeticSpec(text) {
  let candidate = text.trim().replace(/[。！？!?]+$/u, '');
  let explicit = false;
  const prefixed = /^(?:请|麻烦)?\s*(?:帮我)?\s*(?:计算|算一下|算出|求解)\s*[:：]?\s*/u.exec(candidate);
  if (prefixed) {
    explicit = true;
    candidate = candidate.slice(prefixed[0].length);
  }
  const suffixed = /\s*(?:等于多少|是多少|等于几|等于什么|的结果|等于|[=＝])\s*$/u.exec(candidate);
  if (suffixed) {
    explicit = true;
    candidate = candidate.slice(0, suffixed.index);
  }
  if (!explicit) return null;
  candidate = candidate.trim();
  try {
    computeExact({ expression: candidate });
  } catch {
    return null;
  }
  return { expression: candidate };
}

export function analyzeComputationInput(input) {
  if (typeof input !== 'string') return { required: false, kind: null, spec: null };
  const text = input.trim().replace(/[。！？!?]+$/u, '');
  if (!text) return { required: false, kind: null, spec: null };

  const conversion = conversionSpec(text);
  if (conversion) {
    return conversion.rejection
      ? { required: true, kind: 'unit-conversion', spec: conversion.spec, rejection: conversion.rejection }
      : { required: true, kind: 'unit-conversion', spec: conversion.spec };
  }
  const arithmetic = arithmeticSpec(text);
  if (arithmetic) {
    return { required: true, kind: 'arithmetic', spec: arithmetic };
  }
  return { required: false, kind: null, spec: null };
}
