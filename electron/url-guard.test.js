import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSafeExternalUrl, ALLOWED_EXTERNAL_PROTOCOLS } from './url-guard.js';

describe('Electron 外部链接白名单', () => {
  it('仅允许 http/https 协议', () => {
    assert.deepEqual([...ALLOWED_EXTERNAL_PROTOCOLS], ['http:', 'https:']);
    assert.equal(isSafeExternalUrl('https://github.com/zjwjing/HexLang'), true);
    assert.equal(isSafeExternalUrl('http://localhost:3456/docs'), true);
  });

  it('拦截可被系统协议处理器滥用的协议', () => {
    for (const url of [
      'file:///C:/Windows/system32/calc.exe',
      'smb://attacker/share',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'ms-msdt:-id',
      'mailto:someone@example.com',
    ]) {
      assert.equal(isSafeExternalUrl(url), false, url);
    }
  });

  it('拦截格式异常与非字符串输入', () => {
    for (const bad of ['', '//evil.example', 'not a url', null, undefined, 42, {}, ['https://a.com']]) {
      assert.equal(isSafeExternalUrl(bad), false, String(bad));
    }
  });

  it('拦截控制字符混淆与超长 URL', () => {
    assert.equal(isSafeExternalUrl('java\nscript:alert(1)'), false);
    assert.equal(isSafeExternalUrl('https://example.com/\u0000@evil'), false);
    assert.equal(isSafeExternalUrl('https://example.com/' + 'a'.repeat(2100)), false);
  });

  it('允许带端口和 IPv6 回环的合法 http(s) URL', () => {
    assert.equal(isSafeExternalUrl('http://127.0.0.1:8080/path?q=1'), true);
    assert.equal(isSafeExternalUrl('https://[::1]:8443/'), true);
  });
});
