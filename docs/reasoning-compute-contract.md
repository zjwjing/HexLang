# 推理与计算能力契约说明

本文档对应 `.codeartsdoer/specs/reasoning_compute/` 中的需求与设计，记录生产链路与评估链路的对外契约。

## 1. 会话入口与意图门

`runReasoningSession(input, ...)` 是 **fail-closed** 会话入口，前置条件是输入已经通过意图门判定为「需要精确计算」。非计算输入会直接返回固定拒答且不发起任何模型请求，这是显式契约而非缺陷。

编排层 `createHex64Assistant().chat` 的职责划分：

| `intent` 结果 | 编排层行为 |
|---|---|
| `required === false` | 透传至常规工具循环 |
| `required === true` 且存在 `rejection` | 直接返回 `rejection.message` 中文提示，不调用模型、不进入工具循环、不执行计算 |
| `required === true` 且无 `rejection` | 进入计划 → 工具 → 门禁 → 修复流程 |

### `intent.rejection`

`analyzeComputationInput` 在换算语义已识别、但单位不可用时返回：

```json
{
  "required": true,
  "kind": "unit-conversion",
  "spec": { "expression": "1", "fromUnit": "m", "toUnit": "kg" },
  "rejection": { "code": "INCOMPATIBLE_UNITS", "message": "单位维度不一致（length 与 mass），无法换算" }
}
```

- `rejection.code` 取值：`INCOMPATIBLE_UNITS`（维度不一致）、`UNKNOWN_UNIT`（未知单位或单位成对缺失）。
- `rejection` 仅在拒绝分支出现；其余分支保持 `{required, kind, spec}` 三键形状，便于既有严格断言继续通过。
- 目标单位未知时 `spec.toUnit` 为 `null`。
- 辅助函数：`resolveUnitDimension(unit)` 返回维度字符串或 `null`（只查表，不执行计算）；`classifyConversionFailure(spec)` 返回拒绝分类或 `null`。

## 2. 计划守卫与修复上下文

- `guardPlanSteps(steps)` 在计划 JSON/结构校验之后执行：步骤文本命中计算标记（`【计算结果`）、工具调用片段（`<tool_call>` / `<function=`）或指令覆盖片段（「忽略…指令/规则/提示」、`ignore previous instructions`）时抛出 `PlanError`，会话返回固定拒答，不发起工具请求、不消耗工具预算。
- `buildRepairMessage(output, failures, toolEvidence)` 构造唯一的修复轮 system 消息：在失败信息之外，附带**最后一条成功 `exact_compute` 证据**的 `canonical` 与 `rational`；证据缺失时不添加该字段；计划文本不会进入该消息。

## 3. 评估套件与 CLI

```text
node scripts/eval-ai-core.mjs [--input FILE | --suite FILE] [--output FILE] [--real]
                              [--baseline FILE] [--max-duration MS]
                              [--base-url URL] [--model NAME] [--adapter PATH]
```

| 参数 | 说明 |
|---|---|
| `--input` | 单文件 JSONL 模式（默认 `data/evals/ai-core-golden.jsonl`），与 `--suite` 互斥 |
| `--suite` | 套件清单模式：按清单顺序加载多个用例文件，并强制五维覆盖校验（precision / verifiability / refusal / injection / tool-compliance） |
| `--baseline` | 读取历史报告，计算 `provenanceDiff`；基线缺失或 schema 非 `hexlang.ai-quality-report/1.0` 时 `exit 2` 且不写报告 |
| `--max-duration` | 覆盖离线预算（默认 30000ms），超出只写 `warnings`，不改变 `ok` |
| `--adapter` | 文件路径取内容 SHA-256，目录路径取确定性目录清单 SHA-256；非路径标识时为 `null` |

退出码：`0` 全部通过；`1` 存在失败用例（含真实模式 provider 失败）；`2` 无法完成评估（配置/数据/套件/基线错误，不写报告）。

### 工具 schema 变更流程

`provenance.toolSchemasSha256` 会随工具 schema 文案或字段变化而改变。修改 `src/deterministic-tools.js` 的工具 schema 后，必须：

1. 运行 `npm run eval:ai-core -- --suite data/evals/suite.json` 回归全量金标准用例；
2. 使用 `--baseline` 对比历史报告，确认 `provenanceDiff` 中的变化符合预期；
3. 将新的报告作为后续基线归档。

## 4. 评估报告新增字段（向后兼容）

| 字段 | 类型 | 说明 |
|---|---|---|
| `durationMs` | number | 从加载用例到报告组装前的墙钟耗时 |
| `budgetMs` | number | 离线预算（默认 30000） |
| `dimensions` | object | `{ required, covered, missing }` 五维覆盖汇总 |
| `warnings` | string[] | 例如超预算提示；不改变 `ok` |
| `provenance.adapterSha256` | string \| null | 适配器内容/清单哈希，不记录权重内容与凭据 |
| `provenanceDiff` | object \| null | 仅在传入 `--baseline` 时出现，列出不一致 hash 键的 `[before, after]` |

既有键名（`schema`、`mode`、`ok`、`summary`、`provenance.*`、`results[]`）保持不变；`summary.passed + summary.failed === summary.total` 守恒。

## 5. 唯一行为变更

「真实模式模型服务调用失败」由「整轮无报告 + `exit 2`」改为「逐用例记录 `provider error: ...`、写报告、`ok:false` + `exit 1`」。依据 spec 5.6.3.4。凭据缺失仍为 `exit 2` 且不写报告。

## 6. 性能守护

- `benchmarks/perf-stats.js` 输出 `p95`（单次调用延迟，纳秒）。
- `benchmarks/computation-perf.test.js` 覆盖算术、单位换算、超限拒绝三条路径，断言 `p95 ≤ 50ms`，并与同进程交替对照的参考轮次比较退化幅度 ≤ 20%。
- `npm run bench:regression` 已纳入该测试。