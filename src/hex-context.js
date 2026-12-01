import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Hex64Engine } from './core.js';
import { TAG_TO_OP } from './database.js';
import { YiJingCore } from './yijing-core.js';
import manifest from '../data/knowledge/manifest.json' with { type: 'json' };
import contextSchema from '../data/knowledge/schemas/hex-context.schema.json' with { type: 'json' };

export const HEX_CONTEXT_SCHEMA = 'hexlang.hex-context/1.0';

function hexagramRef(hexagram) {
  return {
    id: hexagram.id,
    king_wen: hexagram.king_wen,
    name: hexagram.full_name || hexagram.name,
    binary: hexagram.binary,
  };
}

function trigramRef(trigram) {
  return {
    key: trigram.key,
    name: trigram.name,
    binary: trigram.binary,
    element: trigram.element,
  };
}

function indexEmbedding(index) {
  const vector = new Array(64).fill(0);
  vector[index] = 1;
  for (const distance of [1, 2]) {
    for (const offset of [-distance, distance]) {
      vector[(index + offset + 64) % 64] += distance === 1 ? 0.3 : 0.1;
    }
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return vector.map((value) => value / norm);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function resolveSchemaRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`unsupported schema ref: ${ref}`);
  return ref.slice(2).split('/').reduce((value, key) => value[key], root);
}

function validateAgainstSchema(value, schema, root, path, errors) {
  if (schema.$ref) {
    validateAgainstSchema(value, resolveSchemaRef(root, schema.$ref), root, path, errors);
    return;
  }
  if (Object.hasOwn(schema, 'const') && value !== schema.const) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}`);
  }
  const type = schema.type;
  const validType = type === 'object'
    ? value !== null && typeof value === 'object' && !Array.isArray(value)
    : type === 'array'
      ? Array.isArray(value)
      : type === 'string'
        ? typeof value === 'string'
        : type === 'integer'
          ? Number.isInteger(value)
          : type === 'number'
            ? typeof value === 'number' && Number.isFinite(value)
            : true;
  if (!validType) {
    errors.push(`${path}: expected ${type}`);
    return;
  }
  if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) {
    errors.push(`${path}: does not match ${schema.pattern}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: below minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: above maximum`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path}: too few items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path}: too many items`);
    if (schema.items) value.forEach((item, index) => validateAgainstSchema(item, schema.items, root, `${path}[${index}]`, errors));
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) {
      if (!Object.hasOwn(value, key)) errors.push(`${path}: missing ${key}`);
    }
    for (const [key, item] of Object.entries(value)) {
      if (schema.properties?.[key]) {
        validateAgainstSchema(item, schema.properties[key], root, `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unexpected ${key}`);
      }
    }
  }
}

function contextDigest(context) {
  const fingerprint = Object.fromEntries(
    Object.entries(context).filter(([key]) => key !== 'features' && key !== 'context_sha256'),
  );
  return createHash('sha256').update(canonicalJson(fingerprint)).digest('hex');
}

export function validateHexContext(context, { engine = new Hex64Engine(), core = new YiJingCore() } = {}) {
  const errors = [];
  validateAgainstSchema(context, contextSchema, contextSchema, '$', errors);
  if (errors.length) return errors;
  if (context.encoding.hash % 64 !== context.encoding.index) errors.push('encoding.index does not match hash');
  if (context.hexagram.binary !== context.encoding.binary) errors.push('hexagram.binary does not match encoding.binary');
  if (context.context_sha256 !== contextDigest(context)) errors.push('context_sha256 mismatch');
  const expectedFeature = indexEmbedding(context.encoding.index);
  if (context.features.index_embedding_64d.some((value, index) => Math.abs(value - expectedFeature[index]) > 1e-12)) {
    errors.push('features.index_embedding_64d does not match encoding.index');
  }

  const profile = core.profile(context.encoding.binary);
  if (!profile) {
    errors.push('encoding.binary does not resolve to a canonical hexagram');
    return errors;
  }
  const { hexagram, lower, upper, palace, lineStats } = profile;
  const encoded = engine.db[context.encoding.index];
  if (!encoded || encoded.bin !== context.encoding.binary) {
    errors.push('encoding.index does not resolve to the declared binary');
    return errors;
  }
  const expectedHexagram = {
    id: hexagram.id,
    king_wen: hexagram.king_wen,
    name: hexagram.name,
    full_name: hexagram.full_name,
    glyph: hexagram.glyph,
    binary: hexagram.binary,
    category: encoded.category,
    tags: encoded.tags,
    shi_yao: hexagram.shi_yao,
    ying_yao: hexagram.ying_yao,
  };
  const expectedStructure = {
    lower: trigramRef(lower),
    upper: trigramRef(upper),
    palace: {
      key: palace.palace,
      name: palace.palace_name,
      element: palace.element,
      generation: palace.generation,
      shi: palace.shi,
      ying: palace.ying,
    },
    line_stats: lineStats,
    transformations: Object.fromEntries(
      Object.entries(profile.transformations).map(([key, binary]) => [key, hexagramRef(core.hexagram(binary))]),
    ),
  };
  const expectedSources = {
    knowledge_version: manifest.version,
    source_ids: [...new Set([
      ...(hexagram.source_ids || []),
      ...(lower.source_ids || []),
      ...(upper.source_ids || []),
    ])],
  };
  if (!isDeepStrictEqual(context.hexagram, expectedHexagram)) errors.push('hexagram does not match canonical data');
  if (!isDeepStrictEqual(context.structure, expectedStructure)) errors.push('structure does not match canonical data');
  if (!isDeepStrictEqual(context.sources, expectedSources)) errors.push('sources do not match canonical data');
  if (context.encoding.convention !== manifest.binary_convention) errors.push('encoding.convention does not match canonical data');
  const expectedOperations = [...new Set(encoded.tags.map(tag => TAG_TO_OP[tag] || String(tag).toUpperCase()))];
  if (!isDeepStrictEqual(context.semantics.engineering_tags, encoded.tags)) errors.push('semantics.engineering_tags does not match canonical data');
  if (!isDeepStrictEqual(context.semantics.operations, expectedOperations)) errors.push('semantics.operations does not match canonical data');
  return errors;
}

export function buildHexContext(input, { engine = new Hex64Engine(), core = new YiJingCore() } = {}) {
  if (typeof input !== 'string' || !input) throw new TypeError('input 必须是非空字符串');
  const encoded = engine.lookup(input);
  const profile = core.profile(encoded.bin);
  if (!profile) throw new Error(`无法解析卦象: ${encoded.bin}`);
  const { hexagram, lower, upper, palace, lineStats } = profile;
  const transformations = Object.fromEntries(
    Object.entries(profile.transformations).map(([key, binary]) => [key, hexagramRef(core.hexagram(binary))]),
  );
  const sourceIds = [...new Set([
    ...(hexagram.source_ids || []),
    ...(lower.source_ids || []),
    ...(upper.source_ids || []),
  ])];
  const operations = [...new Set(encoded.tags.map((tag) => TAG_TO_OP[tag] || String(tag).toUpperCase()))];

  const context = {
    schema: HEX_CONTEXT_SCHEMA,
    deterministic: true,
    input: {
      sha256: createHash('sha256').update(input).digest('hex'),
      bytes: Buffer.byteLength(input, 'utf-8'),
    },
    encoding: {
      algorithm: 'djb2-u32-mod64',
      hash: encoded.hash,
      index: encoded.index,
      binary: encoded.bin,
      convention: manifest.binary_convention,
    },
    hexagram: {
      id: hexagram.id,
      king_wen: hexagram.king_wen,
      name: hexagram.name,
      full_name: hexagram.full_name,
      glyph: hexagram.glyph,
      binary: hexagram.binary,
      category: encoded.category,
      tags: encoded.tags,
      shi_yao: hexagram.shi_yao,
      ying_yao: hexagram.ying_yao,
    },
    structure: {
      lower: trigramRef(lower),
      upper: trigramRef(upper),
      palace: {
        key: palace.palace,
        name: palace.palace_name,
        element: palace.element,
        generation: palace.generation,
        shi: palace.shi,
        ying: palace.ying,
      },
      line_stats: lineStats,
      transformations,
    },
    semantics: {
      engineering_tags: encoded.tags,
      operations,
      note: '确定性输入指纹与结构计算，不构成用户意图、语义结论或预测。',
    },
    sources: {
      knowledge_version: manifest.version,
      source_ids: sourceIds,
    },
    features: {
      index_embedding_64d: indexEmbedding(encoded.index),
    },
  };
  context.context_sha256 = contextDigest(context);
  return context;
}

export function formatHexContext(context) {
  return `[HexContext]\n以下内容为确定性编码与结构计算，仅作为可核对上下文，不是预测或权威语义结论。\n${JSON.stringify(context, null, 2)}\n[/HexContext]`;
}
