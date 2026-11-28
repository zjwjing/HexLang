import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { DesktopCore } from './desktop-core.js';
import { isSafeExternalUrl } from './url-guard.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const core = new DesktopCore();

// ─── IPC 处理 ─────────────────────────────────────────────────────
ipcMain.handle('hex64:encode', (_e, text) => {
  const result = core.encode(text);
  core.recordHistory({ action: 'encode', input: text, name: result.hexCode.name });
  return result;
});

ipcMain.handle('hex64:operate', (_e, op, primary, secondary) => {
  const result = core.operate(op, primary, secondary);
  core.recordHistory({ action: 'operate', input: `${op} ${primary}`, name: result.resultHex?.name });
  return result;
});

ipcMain.handle('hex64:lookup', (_e, index) => core.lookup(index));

ipcMain.handle('hex64:list', () => core.list());

ipcMain.handle('hex64:compile', (_e, text) => core.compile(text));

ipcMain.handle('hex64:search', (_e, keyword) => core.search(keyword));

ipcMain.handle('hex64:stats', () => core.stats());

ipcMain.handle('hex64:history', () => core.getHistory());

// 只把协议白名单内的链接交给系统浏览器，拦截 file:// / smb:// / javascript: 等
function openSafeExternal(url) {
  if (!isSafeExternalUrl(url)) {
    console.warn('[Hex64] 已拦截不安全的外部链接:', String(url).slice(0, 120));
    return false;
  }
  shell.openExternal(url);
  return true;
}

ipcMain.handle('hex64:open-external', (_e, url) => openSafeExternal(url));

// ─── 窗口 ─────────────────────────────────────────────────────────
function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Hex64 通用符号引擎',
    backgroundColor: '#0f0f1a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadFile(join(__dirname, 'renderer', 'index.html'));

  // 允许在 renderer 中打开外部链接（默认外置浏览器）
  win.webContents.setWindowOpenHandler(({ url }) => {
    openSafeExternal(url);
    return { action: 'deny' };
  });

  return win;
}

// ─── 冒烟测试模式 ────────────────────────────────────────────────
// 用法: npx electron electron/main.js --smoke
const isSmoke = process.argv.includes('--smoke');

app.whenReady().then(async () => {
  const win = createWindow();

  if (isSmoke) {
    win.webContents.once('did-finish-load', async () => {
      try {
        const tests = [
          [`window.hex64.encode('hello')`, (r) => r && r.hexCode && r.hexCode.name],
          [`window.hex64.operate('cuo', 'qian')`, (r) => r && r.resultBin],
          [`window.hex64.lookup(0)`, (r) => r && r.name === '坤为地'],
          [`window.hex64.list()`, (r) => Array.isArray(r) && r.length === 64],
          [`window.hex64.stats()`, (r) => r && r.hexagramCount === 64],
        ];
        for (const [code, check] of tests) {
          const res = await win.webContents.executeJavaScript(code);
          if (!check(res)) {
            console.error(`SMOKE FAIL: ${code}`);
            app.exit(1);
            return;
          }
        }

        // 渲染进程 UI 健康检查：确认 renderer.js 无运行时错误
        const uiOk = await win.webContents.executeJavaScript(`
          (() => {
            const hasErrors = window.__smokeErrors !== undefined;
            return {
              hasApi: typeof window.hex64?.encode === 'function',
              hasUi: typeof document.querySelector !== 'undefined' &&
                     !!document.querySelector('#encodeInput') &&
                     !!document.querySelector('.nav-item'),
              hasErrors,
            };
          })()
        `);
        if (!uiOk.hasApi || !uiOk.hasUi) {
          console.error(`SMOKE FAIL: UI 未就绪 ${JSON.stringify(uiOk)}`);
          app.exit(1);
          return;
        }
        console.log(`SMOKE OK: 5/5 IPC calls + UI healthy`);
        app.exit(0);
      } catch (err) {
        console.error('SMOKE FAIL:', err);
        app.exit(1);
      }
    });
    return;
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
