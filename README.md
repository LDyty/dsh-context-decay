# dsh-context-decay（上下文自觉压缩）

面向 DeepSeek Harness 的**模型驱动的自觉压缩**插件。技术包名保留 `dsh-context-decay`，用于兼容宿主补丁、profile 和既有路径；产品名与所有面向模型/用户的文案统一为「上下文自觉压缩」。

模型自己选择压缩时机和范围，并亲自写摘要；当前回合始终保留。压缩后原文被摘要替代，摘要就是唯一记录。

> **安装说明**：这是**手动安装**插件，需要带 `modelMessageDecoration` 接缝的 DSH checkout 和宿主补丁；不是可直接上架、装上即用的插件市场包。

![侧栏面板：有效窗口压力、每轮开始提醒、锚点池和按上下文顺序排列的锚点空间](docs/assets/panel.png)

## 当前能力

- **S#/F# 模型可见锚点**：摘要块左锚点显示为 `⟦S#a8c5⟧`，每回合首条可选消息显示为 `⟦F#a8c5⟧`；句柄仍是 4 位英文数字。其余消息保留内部句柄以稳定重放，但不向模型显示。
- **确定性锚点池**：按持久 session id 预生成锚点池，同一会话内不重复发放；锚点不足低水位时自动扩池。被压缩区间内部的锚点回收进池，后续消息优先复用；摘要块保留左锚点并显示为 `S#`，右边界只在内部参与重放。旧摘要正文里的 `【摘要锚点】` 只在显示时剥离，不回写正文。
- **模型选段**：模型调用 `compress`，只传一个起点锚点 `from`，把从 `from` 开始、到最新回合首个消息锚点（`F#`）之前的所有历史压缩为可接手的摘要；`from` 受摘要堆栈规则限制；不额外发 summarizer 请求。当前轮始终保留，压缩终点由插件计算。
- **只有 `compress`**：摘要须足以让没看过原文的读者接手；写作规则见 `摘要契约`。
- **工具结果可压**：同一 assistant tool-call 消息的全部结果作为一个整体压缩；边界按 tool-call 组对齐，工具会返回可操作的提示。
- **当前回合保护**：活动回合及其工具结果保持原样；压缩终点固定为最新回合首个消息锚点之前，模型只需选择 `from`。
- **摘要堆栈**：允许的 `from` 只有现有 `S#` 摘要锚点，或最后一个摘要后的第一个可压缩 `F#` 锚点（没有摘要时选第一个 `F#` 锚点）。从最后一个摘要之后开始会压出新的摘要块；从任一摘要块锚点开始会把该块及其后的摘要合并，tier 递增。
- **自觉压缩提醒、不自动压**：每开始新的一轮，若有效窗口压力达到 10%，注入一条短提醒：无当前回合锚点时为「compress工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即压缩历史。」；有锚点时，考虑句与范围合并为「compress工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即压缩从from锚点到⟦F#...⟧之前的历史（⟦F#...⟧锚点的内容不属于历史）。」。有效窗口压力超过 85% 时，提醒改为「有效窗口已大于85%，必须先压缩一次再继续做事。」，有当前回合锚点时随后注明同一范围。提醒末尾追加允许起点提示：「from只能选择S#锚点或⟦F#...⟧锚点。」；没有摘要时只给出可选的起始锚点。静态 system prompt 与工具 schema 只写稳定的类型与写作规则，不随压力读数变化；10%/85% 阈值只由运行时提醒表达。压缩始终由模型决定。
- **面板与审计**：侧栏显示压力、提醒账本、锚点池、回收/复用、块、请求序号；可选 JSONL 审计。
- **按需查看锚点内容**：锚点空间每一行右侧有一个「查看」按钮，经宿主已认证的 `/api/context-decay.node` 按 `session` + `seq` 取回那条消息的正文并在弹层显示（Esc 关闭）。正文不随投影推送，也不进 projection 缓存与审计。

## 环境要求

- DeepSeek Harness **0.3.0-rc.5**（tag `dsh-v0.3.0-rc.5`，`42235f1263`），并应用
  [`patches/dsh-model-message-decoration.patch`](patches/dsh-model-message-decoration.patch)。
  原生 DSH 没有这个装饰接缝；没有运行时回退。只安装插件不够，必须重建宿主。
- Node.js **^24.22.3 或 >=26.13.1**（DSH 0.3.0-rc.5 的宿主引擎要求）。
- Web profile；客户端依赖 `package.json` 中列出的 sidebar/session/locale UI 包。
- bundle patch 关闭官方**自动**压缩（`compaction-basic.auto: false`），保留手动
  `/compact`，并关闭原位 surface 改写器（`tool-result-pruner`、`image-offload`）。
  `/compact` 是应急的宿主兜底，它写的 checkpoint 不是 context-decay 的 tier 块。

## 安装

手动打补丁安装：

```bash
# 1. 给 DSH checkout 打 host patch，并重新构建
git -C /path/to/deepseek-harness apply /path/to/dsh-context-decay/patches/dsh-model-message-decoration.patch
pnpm -C /path/to/deepseek-harness install
pnpm -C /path/to/deepseek-harness build

# 2. 安装到 profile（checkout 或 tarball）
dsh plugin --profile web add /path/to/dsh-context-decay
# 或：dsh plugin --profile web add ./dsh-context-decay-0.1.0.tgz

# 3. 重启 Web
dsh web --profile web
```

完整流程（Windows 命令、验证、更新、回滚）见 [`docs/INSTALL.md`](docs/INSTALL.md)。

## 工具

| 工具                                             | 作用                                                                                                        |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `compress({from:"⟦F#a8c5⟧", summary:"..."})` | 把从 `from` 锚点开始、到最新回合首个消息锚点（`F#`）之前的所有历史替换成可接手的摘要；`from` 只能是现有 `S#` 摘要锚点或最后一个摘要后的首个可压缩 `F#` 锚点（没有摘要时为第一个 `F#` 锚点）；如 `"⟦F#a8c5⟧"`（裸 `"F#a8c5"` 或 `"a8c5"` 也接受）；终点由插件计算，当前轮保留。 |

活动摘要块在模型请求中以 `⟦S#<from>⟧` 开头（空一格后接摘要正文）；旧摘要正文里的 `【摘要锚点】` 只在显示时剥离，不重复添加也不回写。模型侧不显示右边界锚点。侧栏面板的块行仍显示 `left–right` 句柄对：有可见类型时显示 `S#`/`F#`，内部句柄以 `⟦#xxxx⟧` 显示。面板显示压力、提醒和块账本，不需要额外状态工具。

示例：

```text
# 选现有 S# 摘要锚点，或最后一个摘要后的第一个可压缩 F# 锚点
compress({from:"⟦F#a8c5⟧", summary:"读了三份需求文件，约束是……"})

# 裸句柄也可以
compress({from:"#a8c5", summary:"……"})
```

上面的锚点只是示例；使用当前会话中的锚点。锚点是随机句柄，不代表消息先后。

## 时机与提醒

每回合的第一次工具或命令调用时，就是压缩工具调用窗口：你必须考虑是否立即压缩、压缩多少；回合开始处的压缩失败可连续修正重试。有效窗口压力达到 10% 时，宿主还会注入一条提醒；低于 10% 不提醒。

起点规则与压力无关：没有摘要时只能选第一个 `F#` 锚点；有摘要时可选任一 `S#` 摘要锚点，或最后一个摘要后第一个可压缩 `F#` 锚点。选择最后一个摘要后的锚点会新增摘要块；选择摘要块锚点会把该块及其后的摘要合并。终点始终固定为最新回合首个消息锚点之前，当前轮始终保留。

有效窗口压力超过 **85%** 时，提醒改为「有效窗口已大于85%，必须先压缩一次再继续做事。」，并在当前回合有可寻址锚点时追加压缩范围「压缩从from锚点到⟦F#...⟧之前的历史（⟦F#...⟧锚点的内容不属于历史）。」。压力不超过 85% 且当前回合有可寻址锚点时，“必须先考虑是否立即压缩”句直接写明同一范围；没有当前回合锚点时仍写“压缩历史”。提醒末尾追加允许起点提示：有摘要时「from只能选择S#锚点或⟦F#...⟧锚点。」，没有摘要时「from只能选择⟦F#...⟧锚点。」。该阈值与 256K 的长上下文性能档位独立；系统提示词不写这条静态阈值，只由运行时提醒表达。

## 配置

| 键                             | 默认                   | 含义                                    |
| ------------------------------ | ---------------------- | --------------------------------------- |
| `enabled`                    | `true`               | 启用插件。                              |
| `contextWindowTokens`        | 路由值                 | 覆盖总窗口。                            |
| `reservedOutputTokens`       | 路由值                 | 覆盖输出预留。                          |
| `defaultContextWindowTokens` | `200000`             | 路由没有窗口时的回退值。                |
| `minSummaryChars`            | `20`                 | 摘要最小长度。                          |
| `maxSummaryChars`            | `10000`              | 摘要最大长度。                          |
| `maxMissTokens`              | `null`               | 可选一次性未命中 guard。                |
| `maxPaybackRequests`         | `null`               | 可选回本请求数 guard。                  |
| `audit`                      | `false`              | 写请求/压缩审计 JSONL。                 |
| `debug`                      | `false`              | 关键事件日志（压缩、提醒档位变化、错误），每行带会话名称；不打印逐请求信息。 |

**有效窗口** = 总窗口 − 输出预留。模型看到的压力是有效窗口占比；面板同时显示总窗口和预留，并显示总窗口占用行，便于对照内置上下文进度。当前 `deepseek-flash` 路由为 1,048,576 − 256,000 = 792,576（面板显示 793K）。压力、提醒和请求事实按 session 隔离，切换 session 时面板会更新。

提醒只在每轮开始时检查：有效窗口压力达到 10% 才注入，低于 10% 不提醒；同一回合最多一条；超过 85% 时提醒正文改为要求先压缩一次。性能档位仍按已用 token 分档：≤256K（当前有效窗口约 32%）普通，>256K 且 ≤500K（约 32%–63%）长上下文，>500K（约 63% 以上）低效区；档位只用于内部日志，不再写入提醒正文。

## 工作原理

宿主补丁增加 `modelMessageDecoration` 服务；插件注册装饰提供者，按 replay 状态给消息加前缀。agent-loop、token-meter 和请求 payload 使用同一份装饰。锚点来自 replay 的 surface 和确定性锚点池，不来自消息文本。

压缩写入 `compaction/start`、`compaction/summary`、替换用的 user 消息和 `compaction/end`；replay 重建块、tier、锚点引用计数和回收池。压缩只移除原文，不额外调用 summarizer。

状态模型、不变量和失败模式见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。模型可见中文提示词、工具描述、提醒和错误文案见 [`docs/PROMPTS.md`](docs/PROMPTS.md)。

## 限制与非目标

- **不可恢复**：没有 decompress、搜索或 spill 归档；这是刻意取舍。
- **需要宿主补丁**：装饰接缝不在上游；没有补丁无法安全展示锚点或 replay 锚点。
- **不自动压缩**：压缩始终由模型执行；提醒不会调用工具。官方自动策略已关闭，但手动 `/compact` 仍然可用。
- **`/compact` 是手动兜底**：它走官方后端并写官方 checkpoint，不是 context-decay 的 tier 块；只在会话已经大到无法正常请求时使用。
- **手动安装，不是市场包**：市场索引无法表达宿主补丁要求，`engines.dsh` 也无法区分打过补丁的宿主和原生宿主。
- **一个 profile 只配置一个压缩后端**：与其他压缩后端或原地 surface 改写器同时运行时，重放和 tool-call 配对更容易失稳。
- **带 agent preset 的 profile 需要改 preset**：bundle patch 和 profile overlay 的 id 只覆盖 host 层行；preset 内部的 `compaction-basic` / `tool-result-pruner` 不会被关闭。请在该 preset 中移除自动压缩组，只保留 `compaction-basic.auto: false` 和 `command-compact`（`dsh-home-test1` 的 `standard-no-compaction` 是示例），否则 preset 会与插件同时改写 surface。
- **replay 依赖当前事件格式**：压缩重放依赖当前 `surfaceOp` 和 compaction 事件形状。

## 开发

```bash
npm install          # 不在 DSH checkout 内构建时需要
npm run build        # src/ -> lib/（JS + 声明），client/ -> lib/client.js
npm run check        # 只做类型检查
npm test             # node:test，针对 lib/
```

本地开发可复用 DSH checkout 的 TypeScript：设置 `DSH_HARNESS_ROOT`，或把 checkout 放在同级目录。

## 许可

MIT，见 [LICENSE](LICENSE)。
