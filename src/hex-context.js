import { createHash } from 'node:crypto';
import { Hex64Engine } from './core.js';
import { TAG_TO_OP } from './database.js';
import { YiJingCore } from './yijing-core.js';
import manifest from '../data/knowledge/manifest.json' with { type: 'json' };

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

function contextDigest(context) {
  const fingerprint = {
    schema: context.schema,
    input_sha256: context.input.sha256,
    algorithm: context.encoding.algorithm,
    hash: context.encoding.hash,
    index: context.encoding.index,
    binary: context.encoding.binary,
    hexagram_id: context.hexagram.id,
    knowledge_version: context.sources.knowledge_version,
    transformations: Object.fromEntries(
      Object.entries(context.structure.transformations).map(([key, value]) => [key, value.binary]),
    ),
  };
  return createHash('sha256').update(canonicalJson(fingerprint)).digest('hex');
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
