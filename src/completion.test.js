import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const COMPLETIONS_DIR = join(process.cwd(), 'completions');

describe('Shell Completion Scripts', () => {
  it('all completion files exist', () => {
    for (const f of ['hex64.bash', 'hex64.zsh', 'hex64.ps1', 'install.sh', 'install.ps1']) {
      assert.ok(existsSync(join(COMPLETIONS_DIR, f)), `${f} should exist`);
    }
  });

  it('bash script registers hex64 completion', () => {
    const content = readFileSync(join(COMPLETIONS_DIR, 'hex64.bash'), 'utf-8');
    assert.ok(content.includes('complete -F _hex64'), 'should have complete -F _hex64');
    assert.ok(content.includes('--op'), 'should include --op flag');
    assert.ok(content.includes('cuo'), 'should include cuo op');
  });

  it('zsh script has #compdef header', () => {
    const content = readFileSync(join(COMPLETIONS_DIR, 'hex64.zsh'), 'utf-8');
    assert.ok(content.startsWith('#compdef hex64'), 'should start with #compdef hex64');
    assert.ok(content.includes('_describe'), 'should use _describe');
  });

  it('powershell script registers completer', () => {
    const content = readFileSync(join(COMPLETIONS_DIR, 'hex64.ps1'), 'utf-8');
    assert.ok(content.includes('Register-ArgumentCompleter'), 'should use Register-ArgumentCompleter');
    assert.ok(content.includes('--lookup'), 'should include --lookup flag');
    assert.ok(content.includes('qian'), 'should include qian pinyin');
  });

  it('install.sh is executable with shebang', () => {
    const content = readFileSync(join(COMPLETIONS_DIR, 'install.sh'), 'utf-8');
    assert.ok(content.startsWith('#!/usr/bin/env bash'), 'should have bash shebang');
    assert.ok(content.includes('--uninstall'), 'should support --uninstall');
  });

  it('install.ps1 writes to $PROFILE', () => {
    const content = readFileSync(join(COMPLETIONS_DIR, 'install.ps1'), 'utf-8');
    assert.ok(content.includes('$PROFILE'), 'should reference $PROFILE');
  });

  it('all completion scripts cover the 12 REPL commands', () => {
    const commands = ['encode', 'lookup', 'operate', 'list', 'grid', 'compile',
                      'compare', 'count', 'search', 'help', 'clear', 'exit'];
    const bash = readFileSync(join(COMPLETIONS_DIR, 'hex64.bash'), 'utf-8');
    const ps = readFileSync(join(COMPLETIONS_DIR, 'hex64.ps1'), 'utf-8');
    for (const cmd of commands) {
      assert.ok(bash.includes(cmd), `bash should include ${cmd}`);
      assert.ok(ps.includes(cmd), `powershell should include ${cmd}`);
    }
  });

  it('completion scripts cover all 7 operations', () => {
    const ops = ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu'];
    const bash = readFileSync(join(COMPLETIONS_DIR, 'hex64.bash'), 'utf-8');
    const zsh = readFileSync(join(COMPLETIONS_DIR, 'hex64.zsh'), 'utf-8');
    const ps = readFileSync(join(COMPLETIONS_DIR, 'hex64.ps1'), 'utf-8');
    for (const op of ops) {
      assert.ok(bash.includes(op), `bash should include op ${op}`);
      assert.ok(zsh.includes(op), `zsh should include op ${op}`);
      assert.ok(ps.includes(op), `powershell should include op ${op}`);
    }
  });
});
