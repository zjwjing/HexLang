/**
 * HexLang - 外部链接安全白名单（Electron 渲染进程不可信输入）
 *
 * 只允许 http / https，避免 shell.openExternal 被 file://、smb://、
 * javascript: 或 Windows 自定义协议处理器滥用（Electron 官方高危模式）。
 *
 * MIT License · Copyright (c) 2026 zjwjing
 */

export const ALLOWED_EXTERNAL_PROTOCOLS = Object.freeze(['http:', 'https:']);
const MAX_URL_LENGTH = 2048;

/**
 * 判断一个字符串是否允许交给系统浏览器打开。
 * @param {unknown} raw
 * @returns {boolean}
 */
export function isSafeExternalUrl(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL_LENGTH) return false;
  // 控制字符可用于协议混淆（如 "java\nscript:"），一律拒绝
  if (/[\u0000-\u001F\u007F]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    return ALLOWED_EXTERNAL_PROTOCOLS.includes(url.protocol) && url.hostname.length > 0;
  } catch {
    return false;
  }
}
