# Hex64 桌面应用 (Electron)

基于 Electron 的 Hex64 通用符号引擎桌面客户端，支持编码、易经运算、卦象库浏览、多语言编译、统计与历史记录。

## 快速开始

```bash
npm install                  # 安装依赖（含 Electron）
npm run electron             # 启动桌面应用
```

> 首次运行会下载 Electron 二进制（~100MB）。国内网络建议设置镜像：
> ```bash
> set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
> ```

## 冒烟测试

以无界面 IPC 冒烟模式验证主进程与渲染进程桥接是否正常：

```bash
npm run electron:smoke
# → SMOKE OK: 5/5 IPC calls verified
```

## 核心逻辑测试（无 Electron 依赖，可独立运行）

```bash
node --test electron/desktop-core.test.js
# → 17 tests pass
```

## 目录结构

```
electron/
├── main.js              # Electron 主进程（窗口 + IPC 处理器）
├── preload.cjs          # contextBridge 安全桥接（CommonJS，sandbox 兼容）
├── desktop-core.js      # 应用核心逻辑（与 Electron 解耦，可独立测试）
├── desktop-core.test.js # 核心逻辑测试
└── renderer/
    ├── index.html       # 渲染进程界面
    ├── style.css        # 深色/浅色主题样式
    └── renderer.js      # UI 逻辑（通过 window.hex64 调用）
```

## 架构

```
渲染进程 (renderer.js)
    │  window.hex64.encode()...
    ▼
preload.cjs (contextBridge, contextIsolation: true, sandbox: true)
    │  ipcRenderer.invoke()
    ▼
主进程 (main.js) → ipcMain.handle()
    │
    ▼
desktop-core.js → Hex64Engine (src/core.js)
```

安全模型：
- `contextIsolation: true` — 渲染进程与 Node 隔离
- `sandbox: true` — 渲染进程沙箱化
- `nodeIntegration: false` — 禁用 Node 直连
- `setWindowOpenHandler` — 外部链接用系统浏览器打开；`url-guard.js` 仅放行 http/https，拦截 `file://` / `smb://` 等危险协议

## 打包分发（可选）

如需生成安装包，额外安装打包工具：

```bash
npm install -D electron-builder
npx electron-builder --win nsis   # Windows 安装包
```

建议在 `package.json` 添加：

```json
"build": {
  "appId": "com.hex64.desktop",
  "productName": "Hex64",
  "files": ["electron/**", "src/**", "data/**", "bin/**", "package.json"],
  "win": { "target": "nsis" }
}
```

## 功能

| 标签页 | 功能 |
|--------|------|
| 编码 | 任意文本 → 卦象（爻线图、特征向量、GPIO、HexLang 伪码） |
| 运算 | cuo/zong/bian/hu/AND/OR/XOR，含位差异可视化 |
| 卦象库 | 8×8 先天方图、索引查询、关键词搜索、爻权重 |
| 编译 | HexLang → JS / Python / Rust / Go，一键复制 |
| 统计 | 数据库全局指标 + 分类分布条形图 |
| 历史 | 最近 50 条操作记录 |
