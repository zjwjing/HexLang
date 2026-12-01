import trigramData from '../data/knowledge/canonical/trigrams.json' with { type: 'json' };
import hexagramData from '../data/knowledge/canonical/hexagrams.json' with { type: 'json' };
import lineData from '../data/knowledge/canonical/najia-lines.json' with { type: 'json' };
import manifest from '../data/knowledge/manifest.json' with { type: 'json' };

const trigrams = trigramData.trigrams.map((trigram) => ({
  ...trigram,
  yang: trigram.yang_lines,
}));

const trigramByKey = new Map(trigrams.map((trigram) => [trigram.key, trigram]));
const hexagrams = hexagramData.hexagrams.map((hexagram) => ({
  ...hexagram,
  english: hexagram.english_name,
  generation: hexagram.palace_generation,
  shi: hexagram.shi_yao,
  ying: hexagram.ying_yao,
  palace_name: trigramByKey.get(hexagram.palace)?.name ?? hexagram.palace,
}));

const kingWenById = new Map(hexagrams.map((hexagram) => [hexagram.id, hexagram.king_wen]));
const lines = lineData.lines.map((line) => ({
  ...line,
  king_wen: kingWenById.get(line.hexagram_id),
}));

export const yijingReference = {
  meta: {
    name: manifest.name,
    version: manifest.version,
    nature: manifest.scope,
    binary_convention: manifest.binary_convention,
    counts: manifest.counts,
  },
  trigrams,
  hexagrams,
  lines,
  orders: {
    trigrams: trigrams.map((trigram) => trigram.key),
    king_wen: hexagrams.map((hexagram) => hexagram.king_wen),
  },
};
