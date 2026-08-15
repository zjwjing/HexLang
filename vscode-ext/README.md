# HexLang — 逻辑符号层

Hex64 卦象编码的 VS Code 扩展，为代码提供确定性符号层标注。

## 功能

| 功能 | 说明 |
|------|------|
| **悬停显示** | 鼠标悬停在代码行上，显示该行逻辑的 64 卦映射 |
| **解释选中** | 选中代码 → 右键「Hex64: 解释选中逻辑」→ 展示卦象详情面板 |
| **标注文件** | 一键为当前文件每行代码添加卦象注释 |
| **快速查询** | Ctrl+Shift+P → Hex64: 快速查询卦象 → 输入任意文本 |
| **仪表盘** | 实时查看当前项目的卦象分布统计 |

## 用法

安装后即可使用。支持的语言：Python, JavaScript, TypeScript, Rust, Go, Java, C。

```
function calculateTotal(items) {
  // 悬停在这行上查看卦象信息
  return items.reduce((sum, item) => sum + item.price, 0);
}
```

选中 `return items.reduce(...)` → 右键 → 「Hex64: 解释选中逻辑」

## 设置

| 设置项 | 默认 | 说明 |
|--------|------|------|
| `hexlang.enableHover` | true | 启用悬停显示 |
| `hexlang.enableInlineAnnotation` | true | 启用行内注释 |

## 技术原理

Hex64 使用 DJB2 哈希将代码文本映射到 64 卦之一，提供确定性、可重复的符号编码。非玄学，纯工程。

## License

MIT
