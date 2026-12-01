import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Hex64Engine } from './core.js';

const declarations = readFileSync(new URL('./core.d.ts', import.meta.url), 'utf8');
const declaredMethods = new Set(
  [...declarations.matchAll(/^ {2}(\w+)\(/gm)].map((match) => match[1]),
);

describe('Hex64Engine public type declarations', () => {
  it('declares every runtime public method', () => {
    const runtimeMethods = Object.getOwnPropertyNames(Hex64Engine.prototype)
      .filter((name) => name !== 'constructor');

    assert.deepEqual(
      runtimeMethods.filter((name) => !declaredMethods.has(name)),
      [],
    );
  });
});
