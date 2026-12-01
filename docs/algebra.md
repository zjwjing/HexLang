# 卦象演算代数（`@hex64/core/algebra`）

> 只读、确定性的卦象演算代数层：把六十四卦的卦变关系实现为可组合的算子集，并验证代数不变量。
> **边界声明**：本模块只做确定性符号演算，不做预测、占卜、吉凶判断；`bian`/`change` 采用爻位语义，而非 XOR 语义。

## 1. 快速开始

```js
import { apply, evaluate, verify, mapOrder, palaceCoordinate } from '@hex64/core/algebra';

apply('cuo', '111111').result.name;          // '坤'
apply('bian', '111111', { positions: [1, 6] }).resultBin; // '011110'

evaluate('cuo∘zong', '111000').final.binary; // '111000'（先 zong，再 cuo）
evaluate('cuo∘zong', '111000').trace.length; // 2

mapOrder({ source: 'xiantian', target: 'king_wen', input: { kind: 'xiantian', value: 63 } }).output; // 1
palaceCoordinate('111111'); // { palace: 'qian', position: 0, generation: '本宫', shi: 6, ying: 3 }

verify({ scope: { kind: 'all' } }).summary; // { total: 7, pass: 7, fail: 0 }
```

也可以实例化门面以隔离状态：

```js
import { HexagramAlgebra } from '@hex64/core/algebra';

const algebra = new HexagramAlgebra({ emptyComposition: 'error', strictData: false });
algebra.apply('mutual', '100000').resultBin; // '000000'
```

## 2. 算子规范名与别名

| 规范名 | 别名 | 语义 | 对合 | 需要爻位 |
|---|---|---|---|---|
| `identity` | `id` | 恒等 | ✅ | — |
| `invert` | `cuo` | 错卦：六爻全部取反 | ✅ | — |
| `reverse` | `zong` | 综卦：爻序反转 | ✅ | — |
| `mutual` | `hu` | 互卦：二三四爻为下卦、三四五爻为上卦 | — | — |
| `exchange` | `jiao` | 交卦：上下卦互换 | ✅ | — |
| `change` | `bian` | 变卦：指定爻位（1–6）取反 | ✅ | ✅ |

`catalog()` 返回上述元数据（含 `domain/codomain/arity`），供 DSL 与集成方消费。

## 3. 三态标识规则

| 形态 | 举例 | 说明 |
|---|---|---|
| 二进制字符串 | `'111111'` | 必须是 6 位、仅含 0/1；自下而上，1=阳 |
| 文王序 | `1` … `64` | **裸数字默认按文王序解释** |
| 先天序 | `{ kind: 'xiantian', value: 0 }` … `63` | 必须显式声明 `kind` |
| 显式形态 | `{ kind: 'king_wen', value: 2 }` | 避免数值二义性 |

先天序不是 canonical 字段，由 `parseInt(binary, 2)` 派生（0–63 与 64 卦一一对应）。

## 4. 组合演算的两种输入形态

```js
// 字符串形态：数学记法，右先结合（f∘g 表示先 g 后 f）
evaluate('cuo∘zong', '111000');

// 数组形态：显式顺序，左→右执行
evaluate(['zong', { op: 'bian', positions: [1] }], '111000');
```

- 字符总数上限 512，步数上限 256；
- 不支持括号与优先级语法；
- 不化简、不跳步：`['cuo','cuo']` 产生 2 条 trace；
- `trace.length === steps`，末项即终卦，trace 不含初始卦；
- 空组合默认抛 `EMPTY_COMPOSITION`，可配置 `emptyComposition: 'identity'` 返回初始卦。

## 5. 不变量验证

```js
const report = algebra.verify({ scope: { kind: 'all' }, invariants: ['closure', 'involution', 'group'] });
report.schema; // 'hexlang.hexagram-invariant-report/1.0'
report.summary; // { total: 3, pass: 3, fail: 0 }
```

七类不变量：

| 名称 | 判定 |
|---|---|
| `closure` | 算子结果必落在 64 卦集合内（索引 + binary 双重检查） |
| `involution` | 对合算子满足 `f(f(x)) === x` |
| `commutativity` | `invert(reverse(x)) === reverse(invert(x))` |
| `group` | `{id, invert, reverse, invert∘reverse}` 在置换函数层构成 V4（自综卦不误报） |
| `mutual-convergence` | 互卦迭代有限步内进入固定点或周期 |
| `change-cancellation` | `change(change(x, P), P) === x`（13 个代表爻位集合） |
| `data-consistency` | 计算结果与 canonical `relations.json` 逐项一致 |

报告字段：`schema / scope / datasetSha256 / results[] / summary / counterexamples[]`；
反例固定为 `{ invariant, operator, hexagram, path, expected, actual }`，可追溯到具体卦与运算路径。
同输入重复生成得到逐字节相同结果；`fingerprint()` 返回 `{ datasetSha256, tableVersion, algebraVersion }`。

## 6. 错误码清单

| 错误码 | 触发条件 |
|---|---|
| `INVALID_HEXAGRAM_ID` | 标识格式非法（5/7 位、含 2、缺 kind 等） |
| `ID_OUT_OF_RANGE` | 文王序不在 1–64、先天序不在 0–63 |
| `DATA_MISSING` | 标识合法但 canonical 数据缺项 |
| `UNKNOWN_OPERATOR` | 算子不在白名单 |
| `PREDICTIVE_OPERATOR_REJECTED` | 请求预测/占卜类名称 |
| `POSITIONS_REQUIRED` | `change` 未提供爻位或为空 |
| `POSITION_OUT_OF_RANGE` | 爻位不是 1–6 的整数 |
| `POSITIONS_NOT_ARRAY` | 爻位参数不是数组 |
| `EXPRESSION_TOO_LONG` | 组合表达式超过 512 字符 |
| `EXPRESSION_TOO_MANY_STEPS` | 组合超过 256 步 |
| `EMPTY_COMPOSITION` | 空组合且未配置恒等 |
| `INVALID_EXPRESSION` | 空记号、连续分隔符 |
| `UNKNOWN_ORDER` | 未知卦序类型 |
| `MAPPING_INCONSISTENT` | 严格模式下映射往返不自洽 |
| `EMPTY_SCOPE` | 验证范围为空 |
| `UNKNOWN_INVARIANT` | 未知不变量名称 |
| `CLOSURE_VIOLATION` | 算子结果不在 64 卦集合内 |
| `DATA_INCONSISTENT` | 数据自检不通过（`strictData`） |
| `INVALID_OPERATOR` | 注册算子非法（apply 未返回 6 位二进制） |

`AlgebraError.toResponse()` 只返回 `{ code, message, hint? }`，不含 stack、文件路径或内部调用链。

## 7. 兼容性

- 既有导出 `.`、`./database`、`./data`、`main`、`types` 保持不变；
- 新增 `./algebra` 子路径导出；
- 与 `YiJingCore`（位运算与 canonical 索引）、`relations.json`（数据一致性比对源）只读协作；
- 实现不引入随机、时间、网络或文件写入，调用期零 I/O。