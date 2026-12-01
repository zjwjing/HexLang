# Hex64 通用符号引擎 v1.2

> ⚠️ **项目声明**：本项目为计算机科学与符号学研究项目，探讨《易经》符号系统与二进制逻辑的工程化映射。项目不涉及任何形式的彩票预测、命理算命或金融投资建议，所有输出均为确定性算法生成的模拟数据，请勿用于非法用途。

**定位：** 基于邵雍先天六十四卦与莱布尼茨二进制映射关系的通用符号编码基础设施  
**场景：** AI 特征编码 · 领域特定语言 (HexLang) · IoT 硬件控制 · 数字资产标识 · 规则引擎  
**协议：** 代码 MIT；工程语义映射 CC BY-NC 4.0；第三方数据按各自许可
**AI 集成：** Qwen3-8B（基座，LoRA v1 已训完 ✅）+ 反馈自修正 + 64 维卦分布预测

---

## 八经卦 · 二进制映射表

```
┌─────────────────────────────────────┐
│  乾☰   兑☱   离☲   震☳   巽☴   坎☵   艮☶   坤☷  │
│  ███   ██░   █░█   █░░   ░█░   ░░█   ░░█   ░░░  │
│  ███   ██░   ░█░   ███   ░░█   ███   ░░█   ░░░  │
│  ███   ░░█   █░█   ███   ░█░   ░░█   ███   ░░░  │
│  111   110   101   100   011   010   001   000  │
│  7     6     5     4     3     2     1     0    │
└─────────────────────────────────────┘
        Hex64 · 八经卦二进制映射表
「3位二进制=1卦=1个八进制位 · 8卦=24位=3字节」
```

> **设计逻辑：** 爻字符 █=阳爻=1，░=阴爻=0，顺序严格遵循邵雍先天卦序（乾→兑→离→震→巽→坎→艮→坤），与莱布尼茨1701年发现的二进制映射完全一致。8卦对应八进制0-7，和 Hex64 的64卦（6位二进制）形成「基础单元→整体系统」的层级呼应。

---

## 项目结构

```
HexLang/
├── README.md               # 本文件
├── CONTRIBUTING.md         # 协作规范
├── CODEOWNERS              # 模块负责人
├── LICENSE                 # 代码 MIT + 工程语义映射 CC BY-NC 4.0
├── package.json            # Node.js 包定义
├── requirements.txt        # Python 依赖
├── requirements-5090.txt   # RTX 5090 专用依赖
├── .env.example            # 环境变量模板
├── .gitattributes          # Git LFS 配置
├── data/
│   ├── hex64_full.json     # 全量64卦结构化数据
│   ├── hexagrams.json      # 备用数据（已同步）
│   ├── feedback.json       # 用户反馈记录
│   ├── rules.json          # 归纳规则
│   └── train_hex64.jsonl   # 训练数据 (JSONL)
├── src/
│   ├── core.js             # Node.js 核心引擎 (Hex64Engine)
│   ├── core.test.js        # 核心引擎测试
│   ├── database.js         # 64卦数据库加载器
│   ├── compiler.js         # 多语言编译器 (JS/PY/RS/GO)
│   ├── templates.js        # 卦象运算模板
│   ├── rule-engine.js      # 规则引擎（确定性卦象编码）
│   ├── rule-studio.html    # 规则工作室 (拖拽式可视化)
│   ├── taixuan.js          # 太玄编码器 (3^4=81首)
│   ├── yuanhui.js          # 元会运世编码器
│   ├── ai-integration.js   # AI 集成模块（JS）
│   ├── engine.html         # 浏览器演示 + HexLang编译器
│   ├── cli.py              # Python CLI 入口
│   ├── core/               # Python 核心模块
│   │   ├── encoder.py      # Hex64 编码器
│   │   ├── feedback.py     # 反馈管理
│   │   └── calibrate.py    # 校准脚本
│   ├── models/
│   │   └── qwen_loader.py  # Qwen3 模型加载器 + 语义缓存
│   └── training/           # LoRA 训练模块
│       ├── train_lora.py   # 原生 PEFT 微调
│       └── prepare_data.py # 训练数据准备
├── bin/                    # 可执行入口
│   ├── hex64.js            # CLI + REPL 入口
│   ├── chat-server.mjs     # AI 对话服务器 (端口 3457)
│   ├── chat-page.html      # 对话服务器前端页面
│   ├── mcp-server.mjs      # MCP 工具服务器
│   ├── audit.mjs           # 项目审计脚本
│   └── normalize.mjs       # 数据规范化脚本
├── examples/               # 使用示例 + API 服务
│   ├── api-server.js       # Node.js HTTP API (端口 3456)
│   ├── api_server.py       # Python HTTP API (端口 3456)
│   ├── ws-server.js        # WebSocket 服务器 (端口 3458)
│   ├── security.js         # 安全中间件 (限流/密钥/验证)
│   ├── cache.js            # 缓存层 (Memory + Redis)
│   ├── semantic-cache.js   # 语义缓存 (指纹 + 命中)
│   ├── openai-hex64-client.js # OpenAI 兼容客户端
│   └── qwen-hex64-integration.py # Qwen 集成示例
├── vscode-ext/             # VSCode 扩展
├── docs/                   # 设计文档
└── adapters/               # LoRA 适配器
    └── hex64-qwen3-8b-final/
```

## 核心架构

```
┌─────────────────────────────────────────────┐
│         AI 扩展接口层 (AI Plugin API)         │
│   Qwen3-8B · Function Calling · LoRA 微调  │
├─────────────────────────────────────────────┤
│         运算内核层 (Rule Engine)              │
│   变爻(XOR) · 错卦(NOT) · 综卦(REV) · 叠加   │
├─────────────────────────────────────────────┤
│         转码总线层 (Transcoding Bus)          │
│   任意输入 → 卦编码 → 特征向量/伪代码/控制信号│
├─────────────────────────────────────────────┤
│         数据底盘层 (Data Foundation)          │
│   全量64卦结构化数据库（二进制/语义标签/权重）│
└─────────────────────────────────────────────┘
```

---

## 快速开始

### 浏览器

```bash
# 直接双击打开
src/engine.html
```

### Node.js

```bash
node src/core.js
```

输出示例：

```
输入: "Hello OpenCode"
  卦索引: 38
  二进制: 100110
  卦名: 泽雷随（Following）
  拼音: zé léi suí
  分类: 跟随/适应
  标签: 跟随, 顺从, 适应, 订阅, 监听, 代理
  权重: 0.5
  特征向量: [1, 0, 0, 1, 1, 0]
  伪代码: HEX(泽雷随) { FOLLOW; COMPLY; ADAPT; SUBSCRIBE; LISTEN; PROXY; }
  GPIO: ON | OFF | OFF | ON | ON | OFF
```

### Python - 快速转码

```python
from examples.qwen-hex64-integration import quick_encode

result = quick_encode("timeout_error")
print(f"卦象: {result['hex_name']}")
print(f"二进制: {result['binary']}")
print(f"标签: {', '.join(result['tags'])}")
```

### Python - 交互式对话（需要下载模型）

```bash
# 1. 安装依赖
pip install transformers accelerate torch

# 2. 下载模型（约 5GB，INT4 量化）
modelscope download --model Qwen/Qwen3-8B --local_dir ./models/qwen3-8b

# 3. 运行 CLI
python src/cli.py
```

### 程序调用

```js
import { Hex64Engine } from './src/core.js';

const engine = new Hex64Engine();
const result = engine.tranceive("AI_training_data");

console.log(result.hexCode);      // { index, bin, name, pinyin, en, category, tags, weight }
console.log(result.featureVec);   // [0, 1, 0, 1, 1, 0]
console.log(result.pseudoCode);   // HEX(天水需) { WAIT; REQUIRE; EXPECT; DELAY; ASYNC; POLL; }
console.log(result.controlSignal);// ["OFF","ON","OFF","ON","ON","OFF"]
```

### CLI 自动补全

为 `hex64` 命令提供 Tab 键补全，支持 bash / zsh / PowerShell 三种 Shell。

```bash
# bash
source completions/hex64.bash          # 临时生效
./completions/install.sh bash          # 永久安装（写入 ~/.bashrc）

# zsh
source completions/hex64.zsh           # 临时生效
./completions/install.sh zsh           # 永久安装（写入 ~/.zshrc）
```

```powershell
# PowerShell
. .\completions\hex64.ps1              # 临时生效
.\completions\install.ps1              # 永久安装（写入 $PROFILE）
```

补全支持：
- 12 个子命令（`encode` `lookup` `operate` `list` `grid` ...）
- 10 个 flags（`--op` `--json` `--lookup` `--server` `--repl` ...）
- `--op` 参数值（`cuo` `zong` `bian` `AND` `OR` `XOR` `hu`）
- `--lookup` 索引范围（0-63）、`--port` 常用端口
- 64 卦拼音名（如 `qian` `kun` `zhen` ...）作为输入文本补全

---

## HTTP API 服务（安全 + 缓存）

内置安全中间件（速率限制 / API 密钥 / 请求验证）与缓存层（Redis，降级内存）。

```bash
node bin/hex64.js --server --port 3456
```

| 环境变量 | 说明 | 默认 |
|----------|------|------|
| `REDIS_URL` | Redis 连接串，设置后启用 Redis 缓存 | 无（内存缓存） |
| `CACHE_TTL` | 缓存过期秒数 | 60 |
| `CACHE_ENABLED` | `false` 关闭缓存 | 开启 |
| `HOST` | 绑定地址 | `127.0.0.1`（仅本机） |
| `AUTH_REQUIRED` | `true` 强制要求 API 密钥 | 本机关闭；非本地绑定**强制开启** |
| `API_KEYS` | `id:key:name[:perm\|perm]` 逗号分隔或 JSON 数组 | 无（非本地绑定时必需） |
| `ALLOWED_ORIGINS` | CORS 白名单，逗号分隔 | 本机 `*`，非本地仅同源 |
| `ALLOW_QUERY_API_KEY` | `true` 允许 `?api_key=` 传密钥（不推荐，URL 会入日志） | 关闭 |
| `RATE_LIMIT_MAX` | 窗口内最大请求数 | 100 |
| `RATE_LIMIT_WINDOW_MS` | 速率限制窗口 | 60000 |

> **安全基线**：默认只监听回环地址。若设置 `HOST=0.0.0.0` 等对外地址，必须同时设置 `AUTH_REQUIRED=true` 和 `API_KEYS`，否则服务拒绝启动。密钥只接受 `x-api-key` 请求头（查询参数需显式开启），且采用恒定时间比较。

依赖漏洞审计：`npm run audit:prod`、`npm run audit:deps`（均走官方 registry，当前均为 0 漏洞；修复细节见 [SECURITY.md](SECURITY.md) §6.4）。运行环境要求 Node ≥20；桌面端打包需 Node ≥22.12（Electron 43 要求）。

使用 Redis 缓存 + API 密钥：

```bash
REDIS_URL=redis://localhost:6379 \
AUTH_REQUIRED=true \
API_KEYS=admin:my-secret:Admin:read\|write \
node bin/hex64.js --server
```

```bash
curl -X POST http://localhost:3456/api/hex64/encode \
  -H 'Content-Type: application/json' \
  -H 'x-api-key: my-secret' \
  -d '{"input": "hello"}'
```

响应头：`X-Request-Id`（追踪）、`X-Cache: HIT/MISS`、`X-Cache-Backend: redis/memory`、`X-RateLimit-*`。Redis 故障时自动降级为内存缓存，不影响服务可用性。

```bash
# 容器需绑定 0.0.0.0，因此必须提供密钥（HEX64_API_KEY 为空时服务拒绝启动）
HEX64_API_KEY=<your-secret> docker compose up -d redis hex64-api
```

---

## 语义缓存 API

确定性编码（同指纹共享解释）与 LLM 语义解释结合：同一语义指纹（`卦序二进制|爻权重`，与 `data/semantic_cache.json` 格式一致）只计算一次，命中直接返回缓存解释，避免重复调用 LLM。存储后端复用缓存层（Redis → 内存降级）。

| 端点 | 说明 |
|------|------|
| `GET/POST /api/semantic/lookup` | 语义缓存查询：`?input=` 或 body `{ input }`，返回 `{ hit, fingerprint, hexCode, interpretation }` |
| `POST /api/semantic/store` | 写入：`{ input \| fingerprint, interpretation, ttl? }`（ttl 秒） |
| `GET /api/semantic/entries` | 枚举全部语义条目（含统计） |
| `DELETE /api/semantic/entries/:fingerprint` | 删除指定条目 |
| `GET /api/semantic/stats` | 命中/未命中/存储统计与命中率 |

典型流程（LLM 生成解释后回填，后续命中免调用）：

```bash
# 未命中 → 返回指纹
curl 'http://localhost:3456/api/semantic/lookup?input=CPU%20overload%2095%25'
#  LLM 生成解释后回填
curl -X POST http://localhost:3456/api/semantic/store \
  -H 'Content-Type: application/json' \
  -d '{"input":"CPU overload 95%","interpretation":"订阅/监听/代理 → 触发告警","ttl":3600}'
# 命中 → interpretation 直接返回，X-Cache: HIT
curl 'http://localhost:3456/api/semantic/lookup?input=CPU%20overload%2095%25'
```

`/health` 同步暴露 `semantic` 统计；语义端点同样受安全中间件（限流/密钥/验证）保护。

---

## Rule Studio Alpha（规则编排器）

拖拽式规则编排 + 实时卦象编码验证的可视化工作台，由 `src/rule_config.json` 驱动，规则引擎与 Node 侧完全同构（`src/rule-engine.js`）。

```bash
python -m http.server 8080   # 打开 http://localhost:8080/src/rule-studio.html
```

| 功能 | 说明 |
|------|------|
| 规则列表 | 载入 `rule_config.json` 全部规则，每条实时显示卦象编码与优先级徽标 |
| 指标拖拽面板 | 8 个运维指标 chips 拖入编排器自动生成条件行 |
| 条件编排 | 条件行拖拽排序 / 增删，AND 语义，metric/op/threshold/unit 分段编辑 |
| 实时验证 | 输入即更新六爻 SVG、爻权重柱状图、标签 chips、规则签名哈希（与 core.js 完全一致） |
| 规则测试 | `metric=value` 空格分隔，执行 `matchRules` 渲染命中/未命中与逐条件结果 |
| 导出 | 当前规则/全部规则 → rule_config.json 格式；JS/PY/RS/GO 四语言模板生成 |

**确定性编码**：`encodeRule(rule)` 对规则签名（`name|conditions&..|action`）做 djb2 hash % 64，与 `Hex64Engine.lookup(签名)` 结果完全一致——同一规则在任何语言/端侧都编码为同一卦象，用于规则溯源与可视化。

**浏览器安全**：`rule-engine.js` 仅依赖 `database.js` + `compiler.js`，无 Node 内置模块，Node 测试与浏览器直接复用同一实现（含 `src/rule-engine.test.js` 的跨模块确定性校验）。

---

## CI/CD 流水线

主 CI 为 **GitHub Actions**（`.github/workflows/ci.yml`）；`.cnb.yml` 仅保留 CNB 兼容质量门禁，不自动发布。

| 事件 | 流水线 | 内容 |
|------|--------|------|
| PR（master） | PR 质量门禁 | Node 矩阵测试、审计、跨语言结构向量、Python 离线测试、VSCode 编译/打包冒烟 |
| push（master） | 主分支质量门禁 | 同 PR 门禁 |
| tag（`v*`） | 发布前验证 | 全部门禁 → tag/version 一致性 → `npm publish --dry-run`，不自动发布 |

- **可复现安装**：根目录提交 `package-lock.json`，流水线使用 `npm ci`；容器内跳过 Electron 二进制下载（`--ignore-scripts`）加速门禁。
- **离线 Python 门禁**：`npm run test:python` 覆盖核心、训练隔离、评测与编码器测试，不加载模型。
- **跨语言向量**：`npm run eval:structure` 与 Node/Python 的 `hex_context_vectors.json` 测试共同冻结 HexContext 契约。
- **VSCode 冒烟**：编译并运行初始化测试，再用固定版本 `@vscode/vsce` 执行打包预演。
- **发布边界**：CI 不持有发布凭据、不执行 `npm publish` 或 `vsce publish`；实际发布由维护者单独授权。
- **版本来源**：`package.json.version` 是 npm 包版本唯一来源；tag 必须严格等于 `v<version>`。
- **Electron 打包**（本地或 CI 手动触发）：`npm run dist:win` / `dist:mac` / `dist:linux`；国内环境设 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 加速二进制下载。
- **发布前检查**：`npm run publish:dry` 做打包预演（dry-run），确认 `files` 清单与 bin 入口正确。

---

## AI 集成方案：Qwen3-8B + Hex64

### AI 集成输出示例（v1 已验证）

| 输入 | 卦编码 | 特征向量 | 溯源 |
|------|--------|----------|------|
| CPU 过载 95% | 100110 泽雷随 | [0.9×0.95, ...] | 订阅/监听/代理 → 触发告警 |
| 磁盘 IO 锯齿波动 | 010001 天水讼 | [0.0,1.0,...] | 冲突/停止 → 需介入 |
| 内存泄漏 | 110000 泽风大过 | [0.8×0.92, ...] | 过度/压力 → 资源回收 |

### 训练证据（v1 收敛数据）

- **基座模型**：Qwen3-8B-Instruct（BF16，INT4 NF4 量化）
- **硬件**：RTX 5060 Ti 16GB GDDR7
- **训练步数**：10,000 steps / LR: 2e-4→2e-8（线性衰减）
- **Loss**：3.43 → 0.0453（98.7% 下降）
- **Token Accuracy**：51.6% → 98.65%
- **训练数据**：110,720 条（15 类工程场景）
- **适配器**：`adapters/hex64-qwen3-8b-final/checkpoint-10000/`（166 MB）
- **训练耗时**：~23 小时

### 为什么选择 Qwen3-8B？

| Qwen 特性 | Hex64 需求匹配点 |
|----------|-----------------|
| 中文工程语义理解 SOTA | 卦标签（订阅/监听/重构/告警）都是中文工程术语 |
| 原生支持 System Prompt 约束 | 严格限制模型不瞎编卦义，符合确定性要求 |
| 支持工具调用（Function Calling） | 将 Hex64 转码封装为工具，让 Qwen 自动调用 |
| 低资源友好 | 8B 版本 INT4 量化后仅需 ~5GB 显存，RTX3060 可跑 |
| 开源可商用 | 符合 HexLang 的 MIT 开源协议要求 |
| 纯文本架构 | 无 vision tower，LoRA 微调兼容性好 |

> **注意**：Qwen3.5-9B 因 VL 多模态架构与 LoRA 不兼容，当前使用 Qwen3-8B 作为基座模型。如需使用 9B 系列，建议通过 Ollama API 调用而非本地微调。

### 三阶段进化路线

#### 📅 Day 1：启动（能对话）

```bash
# 1. 整理模型目录（通过 ModelScope 下载）
mkdir -p models
python -c "from modelscope import snapshot_download; snapshot_download('Qwen/Qwen3-8B', cache_dir='models')"
New-Item -ItemType Junction -Name "models\qwen3-8b" -Target ".\models\Qwen\Qwen3-8B"

# 2. 安装依赖
pip install -r requirements.txt

# 3. 启动 CLI
python src/cli.py
```

验收标准：
- ✅ Qwen 模型加载成功
- ✅ 输入"CPU 过载"能输出卦象和溯源
- ✅ 输出格式：`[回复]` + `[Hex64 溯源]`

#### 📅 Week 1：进化（能学习）

```bash
# 1. 提交反馈
python src/cli.py
# 在对话中输入：feedback 天水讼→泽雷随 场景：ops

# 2. 运行规则归纳
python rules/induce_rules.py

# 3. 校准权重
python src/core/calibrate.py --apply
```

功能：
- ✅ 反馈自修正（累积 3 次同输入修正 → 更新权重）
- ✅ 规则归纳（关键词→卦象高频关联）
- ✅ 手动校准（更新 hexagrams.json）

#### 📅 Month 1：微调（能进化）✅ v1 已完成

```bash
# 1. 安装依赖（需要 8GB+ 显存）
pip install transformers peft trl datasets bitsandbytes

# 2. 生成训练数据（从 feedback.json + rules.json）
python src/training/prepare_data.py

# 3. 运行 LoRA 微调（原生 PEFT，绕过 Unsloth）
python src/training/train_lora.py \
    --model models/qwen3-8b \
    --data data/train_hex64.jsonl \
    --output adapters/hex64-qwen3-8b-final \
    --steps 10000 \
    --rank 32 \
    --lr 2e-4

# 4. 加载进化后的模型推理
python src/cli.py
```

**v1 训练结果**（2026.7.12 完成）：
- ✅ Loss: 3.43 → 0.0453（98.7% 下降）
- ✅ Token Accuracy: 51.6% → 98.65%
- ✅ 适配器: `adapters/hex64-qwen3-8b-final/checkpoint-10000/`（166 MB）
- ✅ 持续进化：积累反馈 → 重新训练 → 新版本适配器

### 模型版本选择

| 版本 | 显存占用 | 适合硬件 | 推荐场景 |
|------|---------|---------|---------|
| FP16 8B | ~16GB | RTX 3090/4090 (24GB) | 全参数微调 |
| GPTQ-Int4 8B | ~5GB | RTX 3060 (12GB) | 推理 + LoRA ✅推荐 |
| GGUF (Q8_0) | ~8GB | 现代 CPU/GPU | Ollama 调用 |

> Qwen3.5-9B 因 VL 架构与 LoRA 不兼容，当前使用 Qwen3-8B 作为微调基座。Ollama 用户可选择 `qwen3.5:9b` 进行 API 调用。

---

## 多语言编译

HexLang 编译器支持将卦象标签编译为 4 种目标语言，统一循环体保证各语言输出一致。

```javascript
// 输入：泽雷随（tags: 跟随, 顺从, 适应, 订阅, 监听, 代理）
compileHex(hexagram)
// → 输出 4 种语言代码
```

| 语言 | 标识 | 命名规范 | 示例输出 |
|------|------|---------|---------|
| JavaScript | `js` | camelCase | `follow('泽雷随');` |
| Python | `py` | snake_case | `follow('泽雷随')` |
| Rust | `rs` | snake_case + `::` | `system::follow("泽雷随");` |
| Go | `go` | PascalCase + `.` | `system.Follow("泽雷随")` |

### 各语言转换示例

```javascript
// JavaScript
// HexLang → JS  ·  泽雷随  (100110)
  follow('泽雷随');
  comply('泽雷随');
  adapt('泽雷随');
  subscribe('泽雷随');
  listen('泽雷随');
  proxy('泽雷随');
```

```python
# Python
# HexLang → PY  ·  泽雷随  (100110)
  follow('泽雷随')
  comply('泽雷随')
  adapt('泽雷随')
  subscribe('泽雷随')
  listen('泽雷随')
  proxy('泽雷随')
```

```rust
// Rust
// HexLang → RS  ·  泽雷随  (100110)
  watcher::watch("泽雷随", callback);
  proxy::forward(req, "泽雷随");
  transport::send("泽雷随", packet);
  loadBalancer::distribute("泽雷随", tasks);
  gossip::spread("泽雷随", message);
  agent::infect("泽雷随");
```

```go
// Go
// HexLang → GO  ·  泽雷随  (100110)
  watcher.Watch("泽雷随", callback);
  proxy.Forward(req, "泽雷随");
  transport.Send("泽雷随", packet);
  loadBalancer.Distribute("泽雷随", tasks);
  gossip.Spread("泽雷随", message);
  agent.Infect("泽雷随");
```

### 语言特性对比

| 特性 | JavaScript | Python | Rust | Go |
|------|-----------|--------|------|----|
| 方法调用 | `.method()` | `.method()` | `::method()` | `.Method()` |
| 命名规范 | camelCase | snake_case | snake_case | PascalCase |
| 语句结束 | `;` | 无 | `;` | 无 |
| 注释 | `//` | `#` | `//` | `//` |
| 空值 | `null` | `None` | `None` | `nil` |
| 标准库风格 | 对象方法 | 函数调用 | 模块::函数 | 包.函数 |

---

## 数据结构

| 字段 | 类型 | 说明 | 示例 |
|------|------|------|------|
| `bin` | string | 6位二进制编码（阴=0，阳=1） | `"100110"` |
| `name` | string | 中文卦名 | `"泽雷随"` |
| `pinyin` | string | 拼音 | `"zé léi suí"` |
| `en` | string | 英文翻译 | `"Following"` |
| `category` | string | 功能分类 | `"跟随/适应"` |
| `tags` | string[] | 语义标签（可扩展） | `["跟随", "顺从", "适应", "订阅", "监听", "代理"]` |
| `weight` | number | 数值权重 0.0-1.0 | `0.5` |

## 系统健康度仪表盘

基于 Hex64 编码的运维监控可视化工具，将 6 项系统指标映射为 6 位二进制卦象，通过互卦趋势分析和爻权重预警实现健康度感知。

```bash
# 启动仪表盘
python -m http.server 8080
# 访问 http://localhost:8080/src/dashboard/index.html
```

| 指标 | 爻位 | 阈值 | 说明 |
|------|------|------|------|
| CPU 使用率 | 初爻 | 80% | 基础算力负载 |
| 内存使用率 | 二爻 | 75% | 内存资源占用 |
| 磁盘 IO | 三爻 | 70% | 存储读写压力 |
| 网络延迟 | 四爻 | 100ms | 网络传输状态 |
| 错误率 | 五爻 | 1% | 业务错误率 |
| 运行时长 | 上爻 | 30天 | 系统运行时长 |

配置文件：`src/dashboard/config.json`（可自定义阈值和爻位映射）

## VSCode 插件

HexLang 提供 VSCode 插件，在编辑器内直接查看代码的卦象溯源。

```bash
# 安装插件
cd vscode-ext
npm install
npm run compile
# 按 F5 启动调试，或打包为 .vsix
```

| 功能 | 说明 |
|------|------|
| 右键「解释选中逻辑」 | 选中代码 → 调用 Hex64 编码 → 显示卦象溯源面板 |
| 悬停显示卦象标签 | 光标悬停在代码行 → 显示该行的卦象、标签、爻权重 |
| 标注当前文件 | 为每行代码添加 Hex64 注释 |

## 运算规则

| 易经概念 | 计算机指令 | 技术含义 |
|----------|-----------|----------|
| 变爻 | XOR | 权重翻转、规则条件变更 |
| 错卦 | NOT | 逻辑非、状态反转 |
| 综卦 | BIT_REVERSE | 数据归一化、视角切换 |
| 互卦 | 互 · 中爻滑窗 | 取二三四五爻，二三四为下卦、三四五为上卦 |
| 卦叠加 | AND/OR/XOR | 规则引擎多条件判断 |

## 卦象演算代数（`@hex64/core/algebra`）

只读、确定性的卦象演算层：错/综/互/交/变六算子 + 组合演算 + 三序映射 + 七类不变量验证。纯符号计算，不做预测或吉凶判断。

```js
import { apply, evaluate, verify } from '@hex64/core/algebra';

apply('cuo', '111111').result.name;              // '坤'
evaluate('cuo∘zong', '111000').final.binary;     // '111000'
verify({ scope: { kind: 'all' } }).summary;      // { total: 7, pass: 7, fail: 0 }
```

完整用法、算子别名、三态标识规则、错误码清单见 [docs/algebra.md](docs/algebra.md)。

## Roadmap

## Related Work

Hex64 occupies a unique position in the open-source I-Ching ecosystem. Existing projects fall into distinct layers:

**Deterministic binary encoders** — [aarzilli/iching](https://github.com/aarzilli/iching) (Go) maps 64-bit integers to/from hexagrams; [seeded-iching-engine](https://github.com/augchan42/seeded-iching-engine) (TypeScript) provides verifiable seed→hexagram computation. These share Hex64's "hexagram = 6-bit binary" foundation but stop at verifiable encoding, without engineering semantic tags or ML feature vectors.

**Divination tools** — [ichingshifa](https://github.com/kentang2017/ichingshifa) (Python, full 大衍筮法+纳甲+京房), CyberZY (numpy+GPT), and numerous CLI/HTML fortune-telling packages focus on automating traditional divination workflows. These operate in the opposite direction from Hex64: they encode human tradition into code, whereas Hex64 encodes engineering intent into hexagram semantics.

**Conceptual Bagua+AI proposals** — [bagau-llm](https://gitee.com/wrer454_admin/bagau-llm) (Gitee) proposes a hexagram-vocabulary Transformer with semantic mapping, reaching PoC stage without LoRA evolution or feedback loops. "伏羲AI"-style projects (CSDN/intelliparadigm) propose "变爻注意力" mechanisms but remain conceptual without runnable code.

**Hex64's differentiator**: the first project to combine (1) deterministic 6-bit hexagram encoding, (2) engineering-oriented semantic tagging (e.g. 泽雷随 → subscribe/listen/proxy), (3) Hex64 feature-vector augmentation for ML pipelines, and (4) LoRA-based self-evolution via feedback — with MIT-licensed code and separately declared CC BY-NC 4.0 engineering semantic mappings.

## Computational Genealogy（计算谱系）

Hex64 的设计并非孤立创新，而是延续了前现代离散数学的探索脉络：

| 年代 | 计算原型 | 工程化实现 | 模块 |
|------|---------|-----------|------|
| 1070年 | 邵雍先天图：6-bit LUT + 8×8 Cartesian 积 | `encodeFangtu()` | `src/core.js` |
| 西汉 | 京房纳甲：mod384 循环计数器 | `encodeYaochen()` | `src/core.js` |
| 东汉前 | 道门禹步：3×3 网格 Hamiltonian 游走 PRNG | `encodeYubu()` | `src/core.js` |
| 西汉 | 扬雄太玄：3^4=81 首 + 3^6=729 赞三进制 | `TaiXuanEncoder` | `src/taixuan.js` |
| 1070年 | 邵雍皇极经世：元会运世四层嵌套模运算 | `YuanHuiEncoder` | `src/yuanhui.js` |

所有模式均为**确定性编码/计数原型**，无任何玄学效力宣称，符合 MIT 协议的非玄学要求。

## Roadmap
- **v1.2** ✅ HexLang 基础编译器 · CLI 工具完善 · 八经卦 ASCII 艺术
- **v1.3** ✅ Python SDK · Qwen3-8B 集成 · HTTP API 服务
- **v1.4** ✅ 核心闭环落地（2026.7-9）：QLoRA 训练 → feedback 闭环 → 合规防护 → 110720 条训练数据 → 文档体系（Qwen3-8B 10000 steps，loss=0.045，acc=98.65%）
- **v1.5** ✅ CI/CD 门禁（.cnb.yml + GitHub Actions）· 性能回归护栏 · Electron 打包骨架（dist:*）· 语义缓存 API（/api/semantic/*）· Rule Studio Alpha（规则编排器）· 审计 11/11
- **v1.5** 📋 生态工具铺量（2026.10-2027.3）：VSCode 插件 → Rule Studio Alpha → 语义缓存 API → 企业版仪表盘
- **v2.0** 📋 商业化 + 长期壁垒（2027.4-12）：企业版 License → Adapter 商店 → 商标注册 → 学术白皮书

---

*非玄学工具，所有运算逻辑完全 deterministic（确定性）*
