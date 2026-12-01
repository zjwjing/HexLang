import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const knowledgeDir = path.join(root, 'data', 'knowledge');
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const writeJson = (relativePath, value) => {
  const target = path.join(knowledgeDir, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
};
const sha256 = (relativePath) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, relativePath))).digest('hex');
const idFor = (kingWen) => `hex-${String(kingWen).padStart(3, '0')}`;
const natures = { qian: '天', dui: '泽', li: '火', zhen: '雷', xun: '风', kan: '水', gen: '山', kun: '地' };

const hexRaw = readJson('data/reference/zenodo-hexagrams-cc0.json');
const lineRaw = readJson('data/reference/zenodo-lines-cc0.json');
const reference = readJson('data/yijing_reference.json');

const trigrams = reference.trigrams.map((trigram) => ({
  id: `trigram-${trigram.key}`,
  key: trigram.key,
  name: trigram.name,
  symbol: trigram.symbol,
  binary: trigram.binary,
  nature: trigram.nature,
  element: trigram.element,
  direction: trigram.direction,
  season: trigram.season,
  family: trigram.family,
  image: trigram.image,
  yang_lines: trigram.yang,
  binary_convention: 'bottom-to-top; 1=yang, 0=yin',
  source_ids: ['S001', 'S014'],
}));

const traditionalNames = new Map(reference.hexagrams.map((hexagram) => [hexagram.king_wen, hexagram.name]));
const hexagrams = hexRaw.hexagrams.map((hexagram) => ({
  id: idFor(hexagram.king_wen),
  king_wen: hexagram.king_wen,
  glyph: hexagram.glyph,
  name: hexagram.chinese,
  name_traditional: traditionalNames.get(hexagram.king_wen),
  pinyin: hexagram.pinyin,
  english_name: hexagram.english_name,
  binary: hexagram.binary,
  lower: hexagram.lower_trigram,
  upper: hexagram.upper_trigram,
  lower_binary: hexagram.binary.slice(0, 3),
  upper_binary: hexagram.binary.slice(3),
  lower_element: hexagram.lower_trigram_element,
  upper_element: hexagram.upper_trigram_element,
  palace: hexagram.palace,
  palace_element: hexagram.palace_element,
  palace_generation: hexagram.palace_generation,
  shi_yao: hexagram.shi_yao,
  ying_yao: hexagram.ying_yao,
  full_name: hexagram.lower_trigram === hexagram.upper_trigram
    ? `${hexagram.chinese}为${natures[hexagram.lower_trigram]}`
    : `${natures[hexagram.upper_trigram]}${natures[hexagram.lower_trigram]}${hexagram.chinese}`,
  binary_convention: 'bottom-to-top; 1=yang, 0=yin',
  source_ids: ['S001'],
}));

const najiaLines = lineRaw.lines.map((line) => ({
  id: `${idFor(line.king_wen)}-line-${line.position}`,
  hexagram_id: idFor(line.king_wen),
  position: line.position,
  yin_yang: line.yin_yang,
  stem: line.gan_zhi[0],
  branch: line.gan_zhi[1],
  gan_zhi: line.gan_zhi,
  branch_element: line.branch_element,
  six_relative: line.six_relative,
  is_shi: line.is_shi,
  is_ying: line.is_ying,
  source_ids: ['S001'],
}));

const byBinary = new Map(hexagrams.map((hexagram) => [hexagram.binary, hexagram]));
const byNumber = new Map(hexagrams.map((hexagram) => [hexagram.king_wen, hexagram]));
const resolve = (binary) => {
  const hexagram = byBinary.get(binary);
  if (!hexagram) throw new Error(`Unknown hexagram binary: ${binary}`);
  return { binary, hexagram_id: hexagram.id, king_wen: hexagram.king_wen, name: hexagram.name };
};
const flip = (binary, index) => `${binary.slice(0, index)}${binary[index] === '1' ? '0' : '1'}${binary.slice(index + 1)}`;
const cuo = (binary) => [...binary].map((bit) => bit === '1' ? '0' : '1').join('');
const zong = (binary) => [...binary].reverse().join('');
const hu = (binary) => binary[1] + binary[2] + binary[3] + binary[2] + binary[3] + binary[4];
const jiao = (binary) => binary.slice(3) + binary.slice(0, 3);

const relations = hexagrams.map((hexagram) => ({
  hexagram_id: hexagram.id,
  base_binary: hexagram.binary,
  cuo: resolve(cuo(hexagram.binary)),
  zong: resolve(zong(hexagram.binary)),
  hu: resolve(hu(hexagram.binary)),
  jiao: resolve(jiao(hexagram.binary)),
  single_line_changes: [...hexagram.binary].map((bit, index) => {
    const targetBinary = flip(hexagram.binary, index);
    return {
      position: index + 1,
      from_bit: bit,
      to_bit: bit === '1' ? '0' : '1',
      ...resolve(targetBinary),
    };
  }),
  definitions: {
    cuo: 'all six lines inverted',
    zong: 'six-line order reversed',
    hu: 'lower mutual trigram from lines 2-4; upper mutual trigram from lines 3-5',
    jiao: 'upper and lower trigrams exchanged',
  },
}));

const najiaRules = {
  schema_version: '1.0.0',
  trigram_najia: {
    qian: { inner_stem: '甲', outer_stem: '壬', inner_branches: ['子', '寅', '辰'], outer_branches: ['午', '申', '戌'] },
    dui: { inner_stem: '丁', outer_stem: '丁', inner_branches: ['巳', '卯', '丑'], outer_branches: ['亥', '酉', '未'] },
    li: { inner_stem: '己', outer_stem: '己', inner_branches: ['卯', '丑', '亥'], outer_branches: ['酉', '未', '巳'] },
    zhen: { inner_stem: '庚', outer_stem: '庚', inner_branches: ['子', '寅', '辰'], outer_branches: ['午', '申', '戌'] },
    xun: { inner_stem: '辛', outer_stem: '辛', inner_branches: ['丑', '亥', '酉'], outer_branches: ['未', '巳', '卯'] },
    kan: { inner_stem: '戊', outer_stem: '戊', inner_branches: ['寅', '辰', '午'], outer_branches: ['申', '戌', '子'] },
    gen: { inner_stem: '丙', outer_stem: '丙', inner_branches: ['辰', '午', '申'], outer_branches: ['戌', '子', '寅'] },
    kun: { inner_stem: '乙', outer_stem: '癸', inner_branches: ['未', '巳', '卯'], outer_branches: ['丑', '亥', '酉'] },
  },
  six_gods: {
    order: ['青龙', '朱雀', '勾陈', '螣蛇', '白虎', '玄武'],
    first_line_by_day_stem: {
      '甲': '青龙', '乙': '青龙', '丙': '朱雀', '丁': '朱雀', '戊': '勾陈',
      '己': '螣蛇', '庚': '白虎', '辛': '白虎', '壬': '玄武', '癸': '玄武',
    },
    source_ids: ['S003', 'S006'],
  },
  line_names: {
    '1': { '1': '初九', '0': '初六' },
    '2': { '1': '九二', '0': '六二' },
    '3': { '1': '九三', '0': '六三' },
    '4': { '1': '九四', '0': '六四' },
    '5': { '1': '九五', '0': '六五' },
    '6': { '1': '上九', '0': '上六' },
  },
  source_ids: ['S001', 'S003', 'S006'],
};

const wuxingRules = {
  schema_version: '1.0.0',
  order: ['木', '火', '土', '金', '水'],
  sheng: { '木': '火', '火': '土', '土': '金', '金': '水', '水': '木' },
  ke: { '木': '土', '土': '水', '水': '火', '火': '金', '金': '木' },
  six_relative: {
    same: '兄弟',
    palace_generates_branch: '子孙',
    branch_generates_palace: '父母',
    palace_controls_branch: '妻财',
    branch_controls_palace: '官鬼',
  },
  source_ids: ['S003', 'S006'],
};

const castingRules = {
  schema_version: '1.0.0',
  methods: {
    three_coins: {
      line_sum: { '6': '老阴', '7': '少阳', '8': '少阴', '9': '老阳' },
      probability: { '6': '1/8', '7': '3/8', '8': '3/8', '9': '1/8' },
      moving: { '6': true, '7': false, '8': false, '9': true },
      change: { '6': '0->1', '7': '1->1', '8': '0->0', '9': '1->0' },
    },
  },
  source_ids: ['S003'],
};

const goldenVectors = {
  schema_version: '1.0.0',
  convention: 'line positions are 1=bottom, 6=top; binaries are bottom-to-top',
  vectors: [
    { id: 'GV-001', hexagram_id: 'hex-001', binary: '111111', cuo: 2, zong: 1, hu: 1, jiao: 1, single_line_changes: [44, 13, 10, 9, 14, 43] },
    { id: 'GV-002', hexagram_id: 'hex-002', binary: '000000', cuo: 1, zong: 2, hu: 2, jiao: 2, single_line_changes: [24, 7, 15, 16, 8, 23] },
    { id: 'GV-003', hexagram_id: 'hex-019', binary: '110000', cuo: 33, zong: 20, hu: 24, jiao: 45, single_line_changes: [7, 24, 11, 54, 60, 41] },
    { id: 'GV-004', hexagram_id: 'hex-024', binary: '100000', cuo: 44, zong: 23, hu: 2, jiao: 16, single_line_changes: [2, 19, 36, 51, 3, 27] },
    { id: 'GV-005', hexagram_id: 'hex-003', binary: '100010', cuo: 50, zong: 4, hu: 23, jiao: 40, single_line_changes: [8, 60, 63, 17, 24, 42] },
  ],
};

const branchElements = { '子': '水', '丑': '土', '寅': '木', '卯': '木', '辰': '土', '巳': '火', '午': '火', '未': '土', '申': '金', '酉': '金', '戌': '土', '亥': '水' };
const sheng = wuxingRules.sheng;
const ke = wuxingRules.ke;
const sixRelative = (palaceElement, branchElement) => {
  if (palaceElement === branchElement) return '兄弟';
  if (sheng[palaceElement] === branchElement) return '子孙';
  if (sheng[branchElement] === palaceElement) return '父母';
  if (ke[palaceElement] === branchElement) return '妻财';
  if (ke[branchElement] === palaceElement) return '官鬼';
  throw new Error(`No six-relative relation: ${palaceElement}/${branchElement}`);
};

const errors = [];
const check = (condition, message) => { if (!condition) errors.push(message); };
check(trigrams.length === 8, 'Expected 8 trigrams');
check(hexagrams.length === 64, 'Expected 64 hexagrams');
check(najiaLines.length === 384, 'Expected 384 najia lines');
check(new Set(hexagrams.map((h) => h.king_wen)).size === 64, 'King Wen numbers must be unique');
check(new Set(hexagrams.map((h) => h.binary)).size === 64, 'Hexagram binaries must be unique');
check(new Set(hexagrams.map((h) => h.glyph)).size === 64, 'Hexagram glyphs must be unique');

for (const hexagram of hexagrams) {
  check(hexagram.glyph.codePointAt(0) === 0x4dc0 + hexagram.king_wen - 1, `${hexagram.id}: glyph does not match King Wen order`);
  check(hexagram.binary === `${hexagram.lower_binary}${hexagram.upper_binary}`, `${hexagram.id}: trigram composition mismatch`);
  check(hexagram.ying_yao === ((hexagram.shi_yao + 2) % 6) + 1, `${hexagram.id}: shi/ying relation invalid`);
  const lines = najiaLines.filter((line) => line.hexagram_id === hexagram.id);
  check(lines.length === 6, `${hexagram.id}: expected 6 lines`);
  for (const line of lines) {
    const bit = hexagram.binary[line.position - 1];
    check(line.yin_yang === (bit === '1' ? 'yang' : 'yin'), `${line.id}: yin/yang mismatch`);
    check(line.is_shi === (line.position === hexagram.shi_yao), `${line.id}: shi flag mismatch`);
    check(line.is_ying === (line.position === hexagram.ying_yao), `${line.id}: ying flag mismatch`);
    check(line.branch_element === branchElements[line.branch], `${line.id}: branch element mismatch`);
    check(line.six_relative === sixRelative(hexagram.palace_element, line.branch_element), `${line.id}: six-relative mismatch`);
    const lower = line.position <= 3;
    const trigramKey = lower ? hexagram.lower : hexagram.upper;
    const localIndex = lower ? line.position - 1 : line.position - 4;
    const expectedStem = lower ? najiaRules.trigram_najia[trigramKey].inner_stem : najiaRules.trigram_najia[trigramKey].outer_stem;
    const expectedBranch = (lower ? najiaRules.trigram_najia[trigramKey].inner_branches : najiaRules.trigram_najia[trigramKey].outer_branches)[localIndex];
    check(line.gan_zhi === `${expectedStem}${expectedBranch}`, `${line.id}: najia table mismatch`);
  }
}

for (const vector of goldenVectors.vectors) {
  const relation = relations.find((item) => item.hexagram_id === vector.hexagram_id);
  check(relation?.base_binary === vector.binary, `${vector.id}: base binary mismatch`);
  check(relation?.cuo.king_wen === vector.cuo, `${vector.id}: cuo mismatch`);
  check(relation?.zong.king_wen === vector.zong, `${vector.id}: zong mismatch`);
  check(relation?.hu.king_wen === vector.hu, `${vector.id}: hu mismatch`);
  check(relation?.jiao.king_wen === vector.jiao, `${vector.id}: jiao mismatch`);
  check(JSON.stringify(relation?.single_line_changes.map((item) => item.king_wen)) === JSON.stringify(vector.single_line_changes), `${vector.id}: line changes mismatch`);
}

const validationReport = {
  schema_version: '1.0.0',
  generated_at: '2026-11-28',
  status: errors.length ? 'failed' : 'passed',
  checks: {
    trigrams: trigrams.length,
    hexagrams: hexagrams.length,
    najia_lines: najiaLines.length,
    relations: relations.length,
    golden_vectors: goldenVectors.vectors.length,
    unique_king_wen: new Set(hexagrams.map((h) => h.king_wen)).size,
    unique_binaries: new Set(hexagrams.map((h) => h.binary)).size,
    unique_glyphs: new Set(hexagrams.map((h) => h.glyph)).size,
  },
  invariants: [
    'binary is bottom-to-top; 1=yang, 0=yin',
    'glyph code point follows King Wen order U+4DC0..U+4DFF',
    'ying_yao = ((shi_yao + 2) mod 6) + 1',
    'line yin/yang matches the source hexagram bit',
    'gan-zhi matches the eight-trigram najia table',
    'six-relative is derived from palace element and branch element',
  ],
  errors,
  quarantined: [
    { path: 'data/hex64_full.json', reason: 'classical text fields are cross-hexagram misaligned; structural tags remain separately usable' },
    { path: 'data/train_hex64.jsonl', reason: 'extreme duplication; not an evaluation corpus' },
    { path: 'data/test_result_v1.jsonl', reason: 'empty outputs marked as hits; not valid evaluation evidence' },
    { source_id: 'S006', reason: 'candidate text contains at least one line-label error (地山谦 六三/九三) and requires collation' },
  ],
  source_hashes: {
    'data/reference/zenodo-hexagrams-cc0.json': sha256('data/reference/zenodo-hexagrams-cc0.json'),
    'data/reference/zenodo-lines-cc0.json': sha256('data/reference/zenodo-lines-cc0.json'),
    'data/yijing_reference.json': sha256('data/yijing_reference.json'),
  },
};

writeJson('canonical/trigrams.json', { schema_version: '1.0.0', count: trigrams.length, trigrams });
writeJson('canonical/hexagrams.json', { schema_version: '1.0.0', count: hexagrams.length, hexagrams });
writeJson('canonical/najia-lines.json', { schema_version: '1.0.0', count: najiaLines.length, lines: najiaLines });
writeJson('canonical/relations.json', { schema_version: '1.0.0', count: relations.length, relations });
writeJson('rules/najia.json', najiaRules);
writeJson('rules/wuxing.json', wuxingRules);
writeJson('rules/casting.json', castingRules);
writeJson('eval/golden-vectors.json', goldenVectors);
writeJson('validation-report.json', validationReport);

const walkFiles = (directory) => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const target = path.join(directory, entry.name);
  return entry.isDirectory() ? walkFiles(target) : [target];
});
const contentHashes = Object.fromEntries(
  walkFiles(knowledgeDir)
    .filter((file) => path.basename(file) !== 'manifest.json')
    .sort()
    .map((file) => [path.relative(root, file).replaceAll('\\', '/'), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')])
);
writeJson('manifest.json', {
  schema_version: '1.0.0',
  name: 'HexLang YiJing Knowledge Base',
  version: '0.1.0',
  generated_at: '2026-11-28',
  status: errors.length ? 'failed' : 'active',
  scope: 'deterministic symbolic computation, provenance, evaluation, and reviewed memory; no prediction',
  binary_convention: 'bottom-to-top; 1=yang, 0=yin',
  entry_points: {
    source_registry: 'data/knowledge/source-registry.json',
    collection_plan: 'data/knowledge/collection-plan.json',
    validation_report: 'data/knowledge/validation-report.json',
    canonical_hexagrams: 'data/knowledge/canonical/hexagrams.json',
    canonical_najia_lines: 'data/knowledge/canonical/najia-lines.json',
    canonical_relations: 'data/knowledge/canonical/relations.json',
    golden_vectors: 'data/knowledge/eval/golden-vectors.json'
  },
  layers: [
    { name: 'canonical-structure', path: 'data/knowledge/canonical', status: 'active', authority: 'S001' },
    { name: 'school-rules', path: 'data/knowledge/rules', status: 'active-with-validation', authority: 'S001+S003+S006' },
    { name: 'evaluation', path: 'data/knowledge/eval', status: 'active', authority: 'derived from S001' },
    { name: 'memory', path: 'data/knowledge/memory', status: 'machine-proposed', authority: 'reviewed evidence required for promotion' },
    { name: 'classical-text', path: null, status: 'missing-or-candidate', authority: 'multi-source collation required' }
  ],
  counts: {
    trigrams: trigrams.length,
    hexagrams: hexagrams.length,
    najia_lines: najiaLines.length,
    relation_records: relations.length,
    golden_vectors: goldenVectors.vectors.length,
    sources: JSON.parse(fs.readFileSync(path.join(knowledgeDir, 'source-registry.json'), 'utf8')).sources.length,
    collection_items: JSON.parse(fs.readFileSync(path.join(knowledgeDir, 'collection-plan.json'), 'utf8')).items.length
  },
  build: {
    command: 'node scripts/build-knowledge.mjs',
    deterministic: true,
    network_required: false
  },
  licenses: {
    canonical_structure: 'CC0-1.0',
    project_metadata: 'MIT',
    bundled_third_party_code_or_data: 'none; references remain external unless separately cleared'
  },
  content_hashes: contentHashes
});

if (errors.length) {
  console.error(`Knowledge build failed with ${errors.length} error(s).`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(`Knowledge base built: ${trigrams.length} trigrams, ${hexagrams.length} hexagrams, ${najiaLines.length} lines, ${relations.length} relation records.`);
