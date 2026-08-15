import { test } from 'node:test';
import assert from 'node:assert';
import { Hex64Engine } from './core.js';

const engine = new Hex64Engine();

test('DJB2 hash uses codePointAt for non-BMP characters (emoji)', () => {
  const emojiResult = engine.lookup('😀');
  assert.ok(emojiResult.index >= 0 && emojiResult.index < 64);
  assert.strictEqual(emojiResult.bin.length, 6);
});

test('DJB2 hash is deterministic for mixed inputs (ASCII/CJK/emoji)', () => {
  const inputs = ['hello', '你好', '😀', 'mixed 中文 emoji 😀 test', '𝄞 music'];
  for (const input of inputs) {
    const r1 = engine.lookup(input);
    const r2 = engine.lookup(input);
    assert.strictEqual(r1.index, r2.index);
    assert.strictEqual(r1.bin, r2.bin);
  }
});

test('DJB2 hash distributes non-BMP inputs across hexagrams', () => {
  const emojiInputs = ['😀', '🎉', '🔥', '👍', '❤️', '🌟', '⚡', '🌈', '🎮', '🚀'];
  const indices = new Set(emojiInputs.map(i => engine.lookup(i).index));
  assert.ok(indices.size > 1, 'emoji inputs should map to different hexagrams');
});