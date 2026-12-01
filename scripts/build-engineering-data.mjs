import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'data', 'hex64_full.json');
const sourceBytes = fs.readFileSync(sourcePath);
const source = JSON.parse(sourceBytes.toString('utf8'));
const fields = ['bin', 'name', 'pinyin', 'en', 'category', 'tags', 'weight', 'hex_font', 'yao_weights'];
const engineering = {
  description: 'Hex64 engineering-only hexagram database; classical and translated text excluded',
  version: source.version,
  binary_convention: 'bottom-to-top; 1=yang, 0=yin',
  source: {
    id: 'S013',
    path: 'data/hex64_full.json',
    sha256: crypto.createHash('sha256').update(sourceBytes).digest('hex'),
    license: 'CC BY-NC 4.0',
  },
  tagToOp: source.tagToOp,
  hexagrams: source.hexagrams.map(hexagram => Object.fromEntries(fields.map(field => [field, hexagram[field]]))),
  base64_encoding: source.base64_encoding,
};
fs.writeFileSync(path.join(root, 'data', 'hex64_engineering.json'), `${JSON.stringify(engineering, null, 2)}\n`);
