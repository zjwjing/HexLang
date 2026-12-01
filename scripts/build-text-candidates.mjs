import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SOURCE_ID = 'S013';
const SOURCE_PATH = 'data/hex64_full.json';
const CANONICAL_PATH = 'data/knowledge/canonical/hexagrams.json';
const REGISTRY_PATH = 'data/knowledge/source-registry.json';
const KNOWLEDGE_MANIFEST_PATH = 'data/knowledge/manifest.json';
const BASELINE_PATH = 'data/text-candidates/review-baseline.json';
const BASELINE_FILES = [SOURCE_PATH, CANONICAL_PATH, REGISTRY_PATH, KNOWLEDGE_MANIFEST_PATH];
const OUTPUT_DIR = 'data/text-candidates';

const TRADITIONAL_TO_SIMPLIFIED = {
  乾: '乾', 坤: '坤', 屯: '屯', 蒙: '蒙', 需: '需', 訟: '讼', 師: '师', 比: '比',
  小畜: '小畜', 履: '履', 泰: '泰', 否: '否', 同人: '同人', 大有: '大有', 謙: '谦', 豫: '豫',
  隨: '随', 蠱: '蛊', 臨: '临', 觀: '观', 噬嗑: '噬嗑', 賁: '贲', 剝: '剥', 復: '复',
  無妄: '无妄', 大畜: '大畜', 頤: '颐', 大過: '大过', 坎: '坎', 離: '离', 咸: '咸', 恆: '恒',
  遯: '遁', 大壯: '大壮', 晉: '晋', 明夷: '明夷', 家人: '家人', 睽: '睽', 蹇: '蹇', 解: '解',
  損: '损', 益: '益', 夬: '夬', 姤: '姤', 萃: '萃', 升: '升', 困: '困', 井: '井',
  革: '革', 鼎: '鼎', 震: '震', 艮: '艮', 漸: '渐', 歸妹: '归妹', 豐: '丰', 旅: '旅',
  巽: '巽', 兌: '兑', 渙: '涣', 節: '节', 中孚: '中孚', 小過: '小过', 既濟: '既济', 未濟: '未济',
};

const readJson = (root, relativePath) => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const sha256File = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const serialize = value => `${JSON.stringify(value, null, 2)}\n`;

function identifyHexagram(text, hexagrams) {
  const value = String(text || '');
  const matches = hexagrams.filter(hexagram => value.startsWith(hexagram.simplified_name));
  return matches.length === 1 ? matches[0] : null;
}

function identifyModernExplanation(text, hexagrams) {
  const value = String(text || '');
  const matches = hexagrams.filter(hexagram => value.startsWith(`${hexagram.simplified_name}卦`));
  return matches.length === 1 ? matches[0] : null;
}

function candidateText(text, source, attribution) {
  return {
    text,
    source_id: source.id,
    source_path: source.path,
    source_sha256: source.sha256,
    source_license: source.license,
    attribution,
    status: 'candidate',
  };
}

export function buildTextCandidates({ root }) {
  const baselineFile = path.join(root, BASELINE_PATH);
  const baselineHash = sha256File(baselineFile);
  const baseline = readJson(root, BASELINE_PATH);
  if (baseline.schema !== 'hexlang.text-candidates-review-baseline/1.0' || baseline.status !== 'reviewed') {
    throw new Error('Invalid text candidate review baseline');
  }
  for (const relativePath of BASELINE_FILES) {
    if (sha256File(path.join(root, relativePath)) !== baseline.files?.[relativePath]) {
      throw new Error(`Review baseline mismatch for ${relativePath}`);
    }
  }

  const registry = readJson(root, REGISTRY_PATH);
  const source = registry.sources.find(item => item.id === SOURCE_ID);
  if (!source) throw new Error(`Missing source registry entry: ${SOURCE_ID}`);
  if (source.status !== 'quarantined-for-classical-text') {
    throw new Error(`Source ${SOURCE_ID} must remain quarantined for classical text`);
  }

  const sourceFile = path.join(root, SOURCE_PATH);
  const sourceHash = sha256File(sourceFile);
  const expectedHash = source.sha256?.[SOURCE_PATH];
  if (!expectedHash || sourceHash !== expectedHash) {
    throw new Error(`Source hash mismatch for ${SOURCE_PATH}`);
  }

  const canonicalFile = path.join(root, CANONICAL_PATH);
  const canonicalHash = sha256File(canonicalFile);
  const knowledgeManifest = readJson(root, KNOWLEDGE_MANIFEST_PATH);
  const expectedCanonicalHash = knowledgeManifest.content_hashes?.[CANONICAL_PATH];
  if (!expectedCanonicalHash || canonicalHash !== expectedCanonicalHash) {
    throw new Error(`Canonical hash mismatch for ${CANONICAL_PATH}`);
  }
  const canonical = readJson(root, CANONICAL_PATH).hexagrams;
  if (canonical.length !== 64) throw new Error('Expected 64 canonical hexagrams');

  const hexagrams = canonical.map(hexagram => ({
    ...hexagram,
    simplified_name: TRADITIONAL_TO_SIMPLIFIED[hexagram.name]
      || (Object.values(TRADITIONAL_TO_SIMPLIFIED).includes(hexagram.name) ? hexagram.name : null),
  }));
  for (const hexagram of hexagrams) {
    if (!hexagram.simplified_name) throw new Error(`Missing simplified name mapping: ${hexagram.name}`);
  }

  const sourceRows = readJson(root, SOURCE_PATH).hexagrams;
  const assignments = new Map();
  const conflicts = [];
  const unresolvedSourceRecords = [];
  const unmatchedModernExplanations = [];

  for (const row of sourceRows) {
    const originalHexagram = identifyHexagram(row.original_text, hexagrams);
    const modernHexagram = identifyModernExplanation(row.modern_explanation, hexagrams);
    if (originalHexagram && modernHexagram && originalHexagram.id !== modernHexagram.id) {
      throw new Error(`Conflicting text attribution in source record ${row.bin}`);
    }
    const resolved = originalHexagram || modernHexagram;
    if (!resolved) {
      unresolvedSourceRecords.push({
        source_bin: row.bin,
        source_record_name: row.name,
        reason: 'no-self-identified-chinese-text',
      });
      continue;
    }

    if (assignments.has(resolved.id)) {
      throw new Error(`Duplicate text attribution for ${resolved.id}`);
    }
    const guaCi = originalHexagram
      ? candidateText(row.original_text, { ...source, path: SOURCE_PATH, sha256: sourceHash }, 'self-identified-prefix')
      : null;
    const modernExplanation = modernHexagram
      ? candidateText(row.modern_explanation, { ...source, path: SOURCE_PATH, sha256: sourceHash }, 'self-identified-prefix')
      : null;
    assignments.set(resolved.id, {
      gua_ci: guaCi,
      modern_explanation: modernExplanation,
      source_binding: {
        source_bin: row.bin,
        source_record_name: row.name,
        conflicts_with_binary: row.bin !== resolved.binary,
      },
    });

    if (row.bin !== resolved.binary) {
      conflicts.push({
        source_bin: row.bin,
        source_record_name: row.name,
        resolved_hexagram_id: resolved.id,
        resolved_name: resolved.name,
        resolved_binary: resolved.binary,
      });
    }
    if (originalHexagram && row.modern_explanation && !modernHexagram) {
      unmatchedModernExplanations.push({
        source_bin: row.bin,
        source_record_name: row.name,
        original_hexagram_id: originalHexagram.id,
        modern_prefix: String(row.modern_explanation).split(/[：:]/)[0],
      });
    }
  }

  const records = hexagrams.map(hexagram => ({
    hexagram_id: hexagram.id,
    king_wen: hexagram.king_wen,
    name: hexagram.name,
    binary: hexagram.binary,
    gua_ci: assignments.get(hexagram.id)?.gua_ci || null,
    modern_explanation: assignments.get(hexagram.id)?.modern_explanation || null,
    source_binding: assignments.get(hexagram.id)?.source_binding || null,
  }));

  const missing = records
    .filter(record => !record.gua_ci || !record.modern_explanation)
    .map(record => ({
      hexagram_id: record.hexagram_id,
      name: record.name,
      missing: [
        ...(!record.gua_ci ? ['gua_ci'] : []),
        ...(!record.modern_explanation ? ['modern_explanation'] : []),
      ],
    }));

  const counts = {
    hexagrams: records.length,
    gua_ci: records.filter(record => record.gua_ci).length,
    modern_explanations: records.filter(record => record.modern_explanation).length,
    missing_gua_ci: records.filter(record => !record.gua_ci).length,
    missing_modern_explanations: records.filter(record => !record.modern_explanation).length,
    binding_conflicts: conflicts.length,
  };

  const sourceMetadata = {
    id: source.id,
    path: SOURCE_PATH,
    sha256: sourceHash,
    license: source.license,
    upstream_status: source.status,
  };
  const dataset = {
    schema: 'hexlang.text-candidates/1.0',
    status: 'candidate',
    notice: 'Quarantined-source candidates only; not canonical knowledge and not approved for RAG or prediction.',
    source: sourceMetadata,
    canonical: {
      path: CANONICAL_PATH,
      sha256: canonicalHash,
    },
    review_baseline: {
      path: BASELINE_PATH,
      sha256: baselineHash,
      status: baseline.status,
    },
    counts,
    hexagrams: records,
  };
  const report = {
    schema: 'hexlang.text-candidates-report/1.0',
    status: 'candidate',
    source: sourceMetadata,
    counts,
    conflicts,
    missing,
    unresolved_source_records: unresolvedSourceRecords,
    unmatched_modern_explanations: unmatchedModernExplanations,
  };

  return { dataset, report };
}

export function writeTextCandidates({ root }) {
  const { dataset, report } = buildTextCandidates({ root });
  const outputDirectory = path.join(root, OUTPUT_DIR);
  fs.mkdirSync(outputDirectory, { recursive: true });
  const artifacts = {
    'hexagram-texts.json': serialize(dataset),
    'attribution-report.json': serialize(report),
  };
  for (const [name, content] of Object.entries(artifacts)) {
    fs.writeFileSync(path.join(outputDirectory, name), content);
  }
  const manifest = {
    schema: 'hexlang.text-candidates-manifest/1.0',
    status: 'candidate',
    source: dataset.source,
    canonical: dataset.canonical,
    review_baseline: dataset.review_baseline,
    counts: dataset.counts,
    artifacts: Object.fromEntries(
      Object.entries(artifacts).map(([name, content]) => [
        name,
        crypto.createHash('sha256').update(content).digest('hex'),
      ]),
    ),
  };
  fs.writeFileSync(path.join(outputDirectory, 'manifest.json'), serialize(manifest));
  return manifest;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const manifest = writeTextCandidates({ root });
  console.log(`Text candidates built: ${manifest.counts.gua_ci} gua-ci, ${manifest.counts.modern_explanations} modern explanations, ${manifest.counts.binding_conflicts} binding conflicts.`);
}
