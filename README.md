# dsh-context-forgetting（上下文遗忘）

面向 DeepSeek Harness 的**模型驱动的上下文遗忘**插件。模型自己决定何时遗忘、遗忘哪段历史，并留下一份**精炼后的记忆**（distilled memory）；当前回合始终保留。被遗忘的历史在模型可见 surface 上由这份记忆替代。

> **安装说明**：这是**手动安装**插件，需要带 `modelMessageDecoration` 接缝的 DSH checkout 和宿主补丁；不是可直接上架、装上即用的插件市场包。

## 当前能力

- **S#/F# 模型可见锚点**：精炼记忆块左锚点显示为 `⟦S#a8c5⟧`；每回合首条可选消息，以及已经被 `turn/end` 结束的回合的最后一条可锚定消息，显示为 `⟦F#a8c5⟧`。句柄仍是 4 位英文数字。其余消息保留内部句柄以稳定重放，但不向模型显示；当前未结束回合的末条消息不会提前获得 F#。
- **确定性锚点池**：按持久 session id 预生成锚点池，同一会话内不重复发放；锚点不足低水位时自动扩池。被遗忘区间内部的锚点回收进池，后续消息优先复用；精炼记忆块保留左锚点并显示为 `S#`，右边界只在内部参与重放。旧记忆正文里的 `【摘要锚点】` 只在显示时剥离，不回写正文。
- **模型选段**：模型调用 `forget`，传一个起点锚点 `from`、一份精炼记忆 `distilled-memory` 和可选 `topic`，把从 `from` 开始、到当前回合开始前最后一条历史为止的所有历史遗忘，留下自己的精炼记忆；不额外发 summarizer 请求。其包含式终点通常是上一回合末条可锚定消息的 `F#`，或历史末尾精炼记忆块的 `S#`；若末尾节点不可锚定，则没有可点名的终点，但实际截断点不变。终点锚点也在遗忘范围内。当前轮始终保留，遗忘终点由插件计算。
- **只有 `forget`**：留下的精炼记忆须足以让之后的自己接续；写作规则见 `精炼记忆契约`。
- **工具结果可遗忘**：同一 assistant tool-call 消息的全部结果作为一个整体被遗忘；边界按 tool-call 组对齐，工具会返回可操作的提示。
- **当前回合保护**：活动回合及其工具结果保持原样；实际截断点始终是当前回合开始前，模型只需选择 `from`。提醒点名的历史终点可能是上一回合末条消息 `F#`（包含）或最后一个精炼记忆块 `S#`（包含）；如果历史末尾节点无法携带可见锚点，提醒写「遗忘从from锚点开始的历史。」，实际截断点不变。被遗忘区间内部的终点锚点会随区间一起回收；只有它同时就是 `from` 时，才作为新精炼记忆块的左锚点存活。
- **精炼记忆栈**：普通情况下，允许的 `from` 只有现有 `S#` 精炼记忆块锚点，或最后一个精炼记忆之后的第一个可用 `F#` 锚点（没有精炼记忆时选第一个 `F#` 锚点）。从最后一个精炼记忆之后开始会留下新的记忆块；从任一记忆块锚点开始会把该块及其后的记忆合并，tier 递增。精炼记忆块合计超过有效窗口的 **15%** 时，提醒只允许从最早的记忆锚点开始，并把更老旧的记忆收成一份更精炼的记忆；此时本次合并的硬上限是 `N × 3000` 字符（`N` 为本次遗忘前存活的精炼记忆块数），普通模式的 `maxMemoryChars` 上限在该次合并中改由这条规则替代。上限只在超限失败返回中说明，不出现在提醒里。
- **`/compact` 与记忆栈合一**：手动 `/compact` 产生的 `compact-checkpoint` 会按精炼记忆块 replay 为 `S#`；它合并的旧记忆块按同样规则递增 tier，旧锚点回收，之后的 `forget` 可以把它当作可合并记忆继续使用。
- **主动遗忘提醒、不自动执行**：每开始新的一轮，若有效窗口压力达到 10%，注入一条短提醒。普通压力且无历史终点锚点时写「forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即遗忘从from锚点开始的历史。」；有终点锚点时，考虑句与范围合并为「forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即遗忘从from锚点到⟦F#...⟧的历史。」或「……到⟦S#...⟧的历史。」（终点是上一回合末条消息或历史末尾精炼记忆块，均包含）。有效窗口压力超过 80% 时，提醒改为「有效窗口已大于80%，必须先遗忘一次再继续做事。」，并追加范围：有终点锚点时是「遗忘从from锚点到⟦F#...⟧的历史。」或「……到⟦S#...⟧的历史。」；无终点锚点时是「遗忘从from锚点开始的历史。」。普通起点提示是「from只能选择S#锚点或⟦F#...⟧锚点。」（没有精炼记忆时只给可选的起始锚点；只有精炼记忆时只给 `S#`）；达到 15% 合并条件时改为「from只能选择最早的记忆锚点⟦S#...⟧锚点。更老旧的记忆必须收成一份更精炼的记忆，依据重要性决定留下哪些细节、记到多详细。」。静态 system prompt 与工具 schema 只写稳定的类型与写作规则，不随压力读数变化；10%/80%/15% 阈值只由运行时规则表达，提醒正文不显示 15%、块数或字符上限数字。遗忘始终由模型决定。
- **面板与审计**：侧栏显示压力、提醒账本、锚点池、回收/复用、精炼记忆块、请求序号；可选 JSONL 审计。
- **按需查看锚点内容**：锚点空间每一行右侧有一个「查看」按钮，经宿主已认证的 `/api/context-forgetting.node` 按 `session` + `seq` 取回那条消息的正文并在弹层显示（Esc 关闭）。正文不随投影推送，也不进 projection 缓存与审计。

## 环境要求

- DeepSeek Harness **0.3.0-rc.5**（tag `dsh-v0.3.0-rc.5`，`42235f1263`），并应用
  [`patches/dsh-model-message-decoration.patch`](patches/dsh-model-message-decoration.patch)。
  原生 DSH 没有这个装饰接缝；没有运行时回退。只安装插件不够，必须重建宿主。
- Node.js **^24.22.3 或 >=26.13.1**（DSH 0.3.0-rc.5 的宿主引擎要求）。
- Web profile；客户端依赖 `package.json` 中列出的 sidebar/session/locale UI 包。
- bundle patch 关闭官方**自动压缩**（`compaction-basic.auto: false`），保留手动
  `/compact`，并关闭原位 surface 改写器（`tool-result-pruner`、`image-offload`）。
  手动 `/compact` 仍由官方后端生成摘要；它写入的 `compact-checkpoint` 在 replay 中
  会作为本插件的 S# 精炼记忆块参与锚点栈，不是脱离插件账本的普通历史。

## 安装

手动打补丁安装：

```bash
# 1. 给 DSH checkout 打 host patch，并重新构建
git -C /path/to/deepseek-harness apply /path/to/dsh-context-forgetting/patches/dsh-model-message-decoration.patch
pnpm -C /path/to/deepseek-harness install
pnpm -C /path/to/deepseek-harness build

# 2. 安装到 profile（checkout 或 tarball）
dsh plugin --profile web add /path/to/dsh-context-forgetting
# 或：dsh plugin --profile web add ./dsh-context-forgetting-0.1.0.tgz

# 3. 重启 Web
dsh web --profile web
```

完整流程（Windows 命令、验证、更新、回滚）见 [`docs/INSTALL.md`](docs/INSTALL.md)。

## 工具

| 工具 | 作用 |
| --- | --- |
| `forget({from, distilled-memory, topic?})` | 把从 `from` 锚点开始、到当前回合开始前最后一条历史的锚点（`F#` 或 `S#`）为止的历史遗忘，留下精炼后的记忆。`from` 只能是现有 `S#` 精炼记忆锚点或最后一个精炼记忆后的首个可用 `F#` 锚点（没有精炼记忆时为第一个 `F#` 锚点），如 `"⟦F#a8c5⟧"`（裸 `"F#a8c5"` 或 `"a8c5"` 也接受）；终点由插件计算，当前轮保留，终点锚点包含在遗忘范围内。 |

活动精炼记忆块在模型请求中以 `⟦S#<from>⟧` 开头（空一格后接记忆正文）；旧记忆正文里的 `【摘要锚点】` 只在显示时剥离，不重复添加也不回写。模型侧不显示右边界锚点。侧栏面板的块行仍显示 `left–right` 句柄对：有可见类型时显示 `S#`/`F#`，内部句柄以 `⟦#xxxx⟧` 显示。面板显示压力、提醒和块账本，不需要额外状态工具。

示例：

```text
# 选现有 S# 精炼记忆锚点，或最后一个精炼记忆后的第一个可用 F# 锚点
forget({from:"⟦F#a8c5⟧", "distilled-memory":"读了三份需求文件，约束是……"})

# 裸句柄也可以
forget({from:"#a8c5", "distilled-memory":"……"})
```

上面的锚点只是示例；使用当前会话中的锚点。锚点是随机句柄，不代表消息先后。

## 时机与提醒

每回合的第一次工具或命令调用时，就是你可以主动遗忘的时机：你必须考虑是否立即遗忘、遗忘多少；回合开始处的遗忘失败可连续修正重试。有效窗口压力达到 10% 时，宿主还会注入一条提醒；低于 10% 不提醒。

起点规则与普通压力无关：没有精炼记忆时只能选第一个 `F#` 锚点；有精炼记忆时可选任一 `S#` 精炼记忆锚点，或最后一个精炼记忆后第一个可用 `F#` 锚点。选择最后一个精炼记忆后的锚点会新增记忆块；选择记忆块锚点会把该块及其后的记忆合并。实际截断点固定为当前回合开始前，当前轮始终保留；可遗忘历史的包含式终点是当前回合前最后一个可见锚点（上一回合末条消息 `F#`，或历史末尾精炼记忆块 `S#`）。终点锚点在遗忘后回收，除非它本身就是这次选择的 `from`，此时它作为新记忆块的左锚点存活。

精炼记忆栈超过有效窗口的 **15%** 时，提醒中的普通起点提示会替换为最早记忆锚点限制，并要求把更老旧的记忆收成更精炼的记忆。该次合并的 `distilled-memory` 硬上限为 **`N × 3000` 字符**（`N` 为本次遗忘前存活的精炼记忆块数，含最早一条），替代普通模式下的 `maxMemoryChars`；超限时工具拒绝本次调用、不改动任何历史，并返回实际字符数、上限和 `N × 3000`。普通模式的 `minMemoryChars`/`maxMemoryChars` 仍照常生效。提醒正文不显示 15%、N、3000 或本次字符上限。

有效窗口压力超过 **80%** 时，提醒改为「有效窗口已大于80%，必须先遗忘一次再继续做事。」，并追加范围：有历史终点锚点时是「遗忘从from锚点到⟦F#...⟧的历史。」或「……到⟦S#...⟧的历史。」；没有终点锚点时是「遗忘从from锚点开始的历史。」。压力不超过 80% 且有终点锚点时，“必须先考虑是否立即遗忘”句直接写明同一范围；压力不超过 80% 且没有终点锚点时，同一句写「遗忘从from锚点开始的历史。」；压力超过 80% 且没有终点锚点时，在强制句后追加同一句。该阈值与 256K 的长上下文性能档位独立；系统提示词不写这条静态阈值，只由运行时提醒表达。

## 配置

| 键 | 默认 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 启用插件。 |
| `contextWindowTokens` | 路由值 | 覆盖总窗口。 |
| `reservedOutputTokens` | 路由值 | 覆盖输出预留。 |
| `defaultContextWindowTokens` | `200000` | 路由没有窗口时的回退值。 |
| `minMemoryChars` | `20` | 精炼记忆最小长度；所有遗忘调用适用。 |
| `maxMemoryChars` | `10000` | 普通遗忘的精炼记忆最大长度；强制合并时改由 `N × 3000` 决定。 |
| `maxMissTokens` | `null` | 可选一次性未命中 guard。 |
| `maxPaybackRequests` | `null` | 可选回本请求数 guard。 |
| `audit` | `false` | 写请求/遗忘审计 JSONL 到 `$DSH_HOME/context-forgetting/audit.jsonl`。 |
| `debug` | `false` | 关键事件日志（遗忘、提醒档位变化、错误），每行带会话名称；不打印逐请求信息。 |

**有效窗口** = 总窗口 − 输出预留。模型看到的压力是有效窗口占比；面板同时显示总窗口和预留，并显示总窗口占用行，便于对照内置上下文进度。当前 `deepseek-flash` 路由为 1,048,576 − 256,000 = 792,576（面板显示 793K）。压力、提醒和请求事实按 session 隔离，切换 session 时面板会更新。

提醒只在每轮开始时检查：有效窗口压力达到 10% 才注入，低于 10% 不提醒；同一回合最多一条；超过 80% 时提醒正文改为要求先遗忘一次。性能档位仍按已用 token 分档：≤256K（当前有效窗口约 32%）普通，>256K 且 ≤500K（约 32%–63%）长上下文，>500K（约 63% 以上）低效区；档位只用于内部日志，不写入提醒正文。

## 工作原理

宿主补丁增加 `modelMessageDecoration` 服务；插件注册装饰提供者，按 replay 状态给消息加前缀。agent-loop、token-meter 和请求 payload 使用同一份装饰。锚点来自 replay 的 surface 和确定性锚点池，不来自消息文本。

本地 token 估算统一使用区分语言的文本启发式（ASCII 约 4 字符/token，其他文字约 1 字符/token）：消息、块、系统消息、精炼记忆、锚点与成本估算共用同一口径，不引入 tokenizer 或外部依赖。压力读数仍优先采用已有的可选 `tokenMeter` / provider usage 实测值，二者都不可用时才回退到本地估算。

遗忘写入 `compaction/start`、`compaction/summary`、替换用的 user 消息和 `compaction/end`；replay 重建记忆块、tier、锚点引用计数和回收池。遗忘只移除模型可见原文，不额外调用 summarizer。

### 兼容性

模型和界面口径统一为“上下文遗忘 / 精炼记忆”，但为了不改写旧日志、保护前缀缓存并保持旧会话可重放：已有持久化标识仍保留原值，包括 `source.kind = "context-decay"`、`source.form = "summary"`、`compaction/summary` 事件、旧标记 `【摘要锚点】` 与默认锚点种子；`S#`/`F#` 锚点格式不变。旧的“摘要”正文不回写，只在显示时按需剥离遗留标记。新遗忘不再写入该标记。新生成的提醒与精炼记忆消息额外写入 `source.plugin = "context-forgetting"`，供 `dsh-context` 等界面按当前名称显示；既有旧记录没有该字段，仍按 `source.kind = "context-decay"` 识别和重放。

状态模型、不变量和失败模式见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。模型可见中文提示词、工具描述、提醒和错误文案见 [`docs/PROMPTS.md`](docs/PROMPTS.md)。

## 限制与非目标

- **不可恢复**：没有 decompress、搜索或 spill 归档；这是刻意取舍。
- **需要宿主补丁**：装饰接缝不在上游；没有补丁无法安全展示锚点或 replay 锚点。
- **不自动遗忘**：遗忘始终由模型执行；提醒不会调用工具。官方自动策略已关闭，但手动 `/compact` 仍然可用。
- **`/compact` 是手动兜底**：它走官方后端并写官方 `compact-checkpoint`，只在会话已经大到无法正常请求时使用；replay 会把该 checkpoint 作为 S# 记忆块接入现有的锚点栈和 `forget` 合并规则，而不是留下不可寻址的普通消息。
- **手动安装，不是市场包**：市场索引无法表达宿主补丁要求，`engines.dsh` 也无法区分打过补丁的宿主和原生宿主。
- **自动压缩只保留一个**：官方 `compaction-basic` 只以 `auto: false` 挂载供手动 `/compact` 使用，不要再启用自动策略，并保持 `tool-result-pruner`、`image-offload` 关闭。
- **带 agent preset 的 profile 需要改 preset**：bundle patch 和 profile overlay 的 id 只覆盖 host 层行；preset 内部的 `compaction-basic` / `tool-result-pruner` 不会被关闭。请在该 preset 中移除自动压缩组，只保留 `compaction-basic.auto: false` 和 `command-compact`，否则 preset 会与本插件同时改写 surface。
- **replay 依赖当前事件格式**：遗忘重放依赖当前 `surfaceOp` 和 compaction 事件形状。

## 开发

```bash
npm install          # 不在 DSH checkout 内构建时需要
npm run build        # src/ -> lib/（JS + 声明），client/ -> lib/client.js
npm run check        # 只做类型检查
npm test             # node:test，针对 lib/
```

本地开发可复用 DSH checkout 的 TypeScript：设置 `DSH_HARNESS_ROOT`，或把 checkout 放在同级目录。

## 许可

MITNC-1.0（MIT + NO CLAUDE License，SPDX：`LicenseRef-MITNC-1.0`），见 [LICENSE](LICENSE)。该许可证在 MIT 的基础上排除 Anthropic / Claude 相关方使用。
