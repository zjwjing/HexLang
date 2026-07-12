# Hex64 Agent 工单池（v1 checkpoint-10000）

> 基座：Qwen3-8B-Instruct @ RTX 5060Ti 16G GDDR7
> 编码：邵雍先天序（乾=111111=63 → 坤=000000=0），非玄学/MIT
> 训练：LoRA r=32, bs=1, grad_accum=8, max_steps=10000, Loss 0.0453, Acc 98.65%
> Adapter：`adapters/hex64-qwen3-8b-final/checkpoint-10000/`（166 MB）

## 工单编号规则

- `HXL-XXX` 前缀（HexLang）
- 三位序号，从 030 起避开 TASKS.md 旧编号
- 后缀标栈：`model`(Qwen) / `train`(训练) / `dash`(仪表盘) / `core`(编码层) / `doc`(文档)

## 执行约定

- Agent 领单前先 `git checkout -b hxl-XXX`
- 改完跑对应 verify，更新本文件「验收」栏
- 禁止词库（预测/运势/吉凶/风水/算命）**任何输出不得出现**
- 5060Ti 显存峰值 ≤15G，超了要降 batch_size 或 lora_rank

---

## P0：立即交 Agent 跑（当前最顺三刀）

### 📋 HXL-030 · qwen_loader 接入 v1 adapter + 推理验证 + System Prompt 固化

| 项 | 内容 |
|----|------|
| **目标** | 把 checkpoint-10000 挂进 qwen_loader.py，跑 20 条测试集，量化卦象命中率，固化 System Prompt |
| **输入** | 基座模型：`models/Qwen/Qwen3-8B/`；Adapter：`adapters/hex64-qwen3-8b-final/checkpoint-10000/`；Encoder：`src/core/encoder.py` |
| **输出** | `src/models/qwen_loader.py`（改造版，支持 adapter 加载）；`src/prompts/system_hex64_v1.txt`；`data/test_hex64.jsonl`（20 条测试集）；`docs/eval_v1.md`（命中率汇总） |
| **测试集格式** | `{"input": "CPU使用率95%", "correct_hex": "泽雷随", "scene": "ops", "tags": ["subscribe","alert"]}` — 覆盖 ops / lowcode / iot / security 4 场景各 5 条 |
| **System Prompt 固化要点** | ①调用 Hex64Encoder 得本卦+互卦+爻权重 ②五爻为君权重最高 ③输出格式强制 `[本卦: X] [互卦: Y] [五爻权重: Z] [工程建议]` ④禁止词触发拒答 ⑤违规输入判"天水讼"或"山风蛊" |
| **验证标准** | Adapter 命中率 ≥95%（base 预期 ≤30%）；输出格式 100% 含 `[本卦]` `[互卦]` `[五爻权重]`；禁止词 100% 不出现（测 5 条边界） |
| **注意** | Chat template 用 `qwen3`（不是 thinking）；推理时不用 response-only masking；若 FP8 遇 bitsandbytes 冲突退到 BF16 + INT4 |
| **预估工时** | 1.5-2h |
| **验收** | ✅ test_hex64.jsonl (20条) / system_hex64_v1.txt / eval_adapter.py / eval_v1.md / qwen_loader.py(v2) — 2026.7.12 `95207be` |
| **状态** | 🟢 已完成 |

---

### 📋 HXL-031 · checkpoint-10000 合并 16bit + 导出 GGUF q4_k_m

| 项 | 内容 |
|----|------|
| **目标** | 把 LoRA adapter 合并为独立 16bit 模型 + 转 GGUF q4_k_m，给边缘部署备料 |
| **输入** | 基座：`models/Qwen/Qwen3-8B/`；Adapter：`adapters/hex64-qwen3-8b-final/checkpoint-10000/` |
| **输出** | `models/hex64-qwen3-8b-merged-16bit/`（~16GB）；`models/hex64-qwen3-8b-q4_k_m.gguf`（~5GB） |
| **验证** | 合并后跑 20 条测试集命中率不掉（±1%）；GGUF 用 llama-cli 跑一条"CPU过载"能出卦象溯源 |
| **注意** | 合并用 `PeftModel.merge_and_unload()` + `save_pretrained` 16bit；GGUF 导出确认 chat_template.jinja 同步导出；显存峰值 ~15G |
| **预估工时** | 1h |
| **验收** | _待填_ |

---

### 📋 HXL-032 · 仪表盘 config.json 填实值 + 接一次真实数据

| 项 | 内容 |
|----|------|
| **目标** | 把 dashboard/config.json 从 placeholder 填成实值，手动填一条模拟数据让仪表盘跑起来 |
| **输入** | `src/dashboard/config.json`；模拟数据：`{"cpu": 85, "mem": 70, "disk": 65, "net": 120, "err": 2, "uptime": 45}` |
| **输出** | `src/dashboard/config.json`（填实初爻=cpu/阈值80…）；`src/dashboard/index.html`（能跑真数据演示）；截图 GIF 备 README |
| **验证** | 打开 dashboard → 填模拟数据 → 本卦=天水讼、互卦=水山蹇、五爻红；Qwen 建议框出"冲突/停止，建议切入告警流程" |
| **注意** | MVP 优先，先不接活 Prometheus，手动填 JSON 变量；爻权重颜色逻辑：>1.2 红，0.9-1.1 黄，<0.9 绿 |
| **预估工时** | 1.5h |
| **验收** | _待填_ |

---

## P1：架子立了，差数据/对接（Agent 可接，但要补料）

### 📋 HXL-033 · encoder 接"指标→卦"接口

| 项 | 内容 |
|----|------|
| **目标** | 在 encoder.py 新增 `encode_metrics(metrics)` 方法，把 metrics dict 映射为卦象 |
| **输入** | metrics dict `{cpu, mem, disk, net, err, uptime}`；依赖 HXL-032 的 config.json 映射 |
| **输出** | `src/core/encoder.py` 新增方法，返回 hex_result + inter_hex + yao_weights |
| **依赖** | HXL-032 |
| **预估工时** | 1h |

### 📋 HXL-034 · feedback 自动触发重训

| 项 | 内容 |
|----|------|
| **目标** | 当 feedback ≥50 条 / 7 天 / 某 scene 命中率 <0.8 时自动触发重训 |
| **输入** | `data/feedback.json`；HXL-030 的训练管线 |
| **输出** | `src/training/feedback_manager.py` 新增 auto_retrain() 方法；训完自动 `adapters/latest/` 软链 |
| **依赖** | HXL-030 |
| **预估工时** | 1.5h |

### 📋 HXL-035 · HexEmbedding 模块（爻权重→Attention Bias）

| 项 | 内容 |
|----|------|
| **目标** | 64 卦 × 6 爻 = 384 维 Embedding，随 LoRA 一起训，推理时 final_embed = token_embed + α * hex_embed |
| **输入** | encoder.py 的 yao_weights；HXL-030 的 loader |
| **输出** | `src/core/hex_embedding.py` + train_lora.py 修改（加 embedding 层） |
| **依赖** | HXL-030 |
| **预估工时** | 2h |

### 📋 HXL-036 · 0.8B IoT 专用 adapter

| 项 | 内容 |
|----|------|
| **目标** | 下 Qwen3.5-0.8B-GPTQ-Int4，训传感器数据 → 卦 → 本地决策，部署到树莓派 Zero |
| **输入** | 传感器日志数据；HXL-031 的 GGUF 导出管线 |
| **输出** | `adapters/hex64-iot-0.8b/` + `.gguf` 边缘模型 |
| **预估工时** | 3h |

---

## 推荐执行顺序

```
HXL-030 (2h) → 拿到 adapter 能跑 + 命中率数据 + System Prompt
    ↓
HXL-031 (1h) → 合并 16bit + GGUF，IoT 线备好料
    ↓
HXL-032 (1.5h) → 仪表盘真数据演示，README 有截图
    ↓
HXL-033 → HXL-034 → HXL-035 → HXL-036（按依赖顺序）
```

**第一刀建议：先领 HXL-030。** 干完直接得到三样东西：
1. Adapter 能跑了
2. 20 条测试命中率数据（base vs adapter 对比，README "输出示例"有料）
3. 固化的 System Prompt（后续 HXL-033/034/035 都复用）
