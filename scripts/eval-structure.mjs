import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import YiJingCore from '../src/yijing-core.js';
import { yijingReference } from '../src/yijing-data.js';

const goldenPath = new URL('../data/knowledge/eval/golden-vectors.json', import.meta.url);

function numberFor(core, binary) {
  return core.hexagram(binary)?.king_wen ?? null;
}

export function evaluateGoldenVectors(vectors) {
  const core = new YiJingCore();
  const failures = [];
  for (const vector of vectors) {
    const hexagram = core.hexagram(vector.binary);
    if (!hexagram || hexagram.id !== vector.hexagram_id) {
      failures.push(`${vector.id}: hexagram identity mismatch`);
      continue;
    }
    const expected = {
      cuo: numberFor(core, core.cuo(vector.binary)),
      zong: numberFor(core, core.zong(vector.binary)),
      hu: numberFor(core, core.hu(vector.binary)),
      jiao: numberFor(core, core.jiao(vector.binary)),
    };
    for (const [key, value] of Object.entries(expected)) {
      if (vector[key] !== value) failures.push(`${vector.id}: ${key} expected ${value}, got ${vector[key]}`);
    }
    const changes = Array.from({ length: 6 }, (_, index) => numberFor(core, core.bian(vector.binary, index + 1)));
    if (JSON.stringify(changes) !== JSON.stringify(vector.single_line_changes)) {
      failures.push(`${vector.id}: single-line changes mismatch`);
    }
  }
  return { ok: failures.length === 0, vectors: vectors.length, failures };
}

export function evaluateStructure() {
  const core = new YiJingCore();
  const failures = [];
  let lines = 0;
  for (const expected of yijingReference.hexagrams) {
    const hexagram = core.hexagram(expected.binary);
    if (!hexagram || hexagram.id !== expected.id) {
      failures.push(`${expected.id}: lookup mismatch`);
      continue;
    }
    const split = core.decompose(expected.binary);
    if (!split || split.lower?.key !== expected.lower || split.upper?.key !== expected.upper) {
      failures.push(`${expected.id}: trigram composition mismatch`);
    }
    const palace = core.palaceInfo(expected.binary);
    if (!palace || palace.shi !== expected.shi_yao || palace.ying !== expected.ying_yao) {
      failures.push(`${expected.id}: palace/shi/ying mismatch`);
    }
    const details = core.lineDetails(expected.king_wen);
    if (!details || details.length !== 6) {
      failures.push(`${expected.id}: expected 6 line records`);
    } else {
      lines += details.length;
    }
    const transformations = core.transformations(expected.binary);
    for (const key of ['cuo', 'zong', 'hu', 'jiao']) {
      if (!transformations[key]) failures.push(`${expected.id}: unresolved ${key}`);
    }
  }
  const golden = evaluateGoldenVectors(JSON.parse(readFileSync(goldenPath, 'utf-8')).vectors);
  failures.push(...golden.failures.map((failure) => `golden: ${failure}`));
  return {
    ok: failures.length === 0,
    checks: {
      hexagrams: yijingReference.hexagrams.length,
      lines,
      goldenVectors: golden.vectors,
    },
    failures,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = evaluateStructure();
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
