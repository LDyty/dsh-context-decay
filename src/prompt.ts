/**
 * Model-facing text: the Chinese guidance section and the minimal turn-start
 * reminder.
 *
 * The prompt is intentionally concise and positive: it describes the desired
 * compression behavior, then gives the summary contract and timing advice.
 * Hard safety invariants stay explicit in affirmative form.
 *
 * 中文：模型可见文本：中文 guidance 段和极简回合开始提醒。
 * 提示词保持简洁、正向：先说明期望的压缩行为，再给出摘要契约和时机建议；
 * 必须遵守的硬性保护用肯定句式明确写出。
 */

import { formatAnchor } from './anchor.js'

/**
 * System-prompt guidance contributed while the plugin is enabled.
 * 中文：插件启用时贡献到 system prompt 的 guidance 文本。
 */
export const GUIDANCE = `上下文自觉压缩已启用。

每条可被寻址的消息前有一个带类型前缀（“O#”或“R#”）的四字符锚点，例如 ⟦O#a8c5⟧ 或 ⟦R#a8c5⟧，⟦O#a8c5⟧ 可用作压缩起点 from 参数。锚点是定位句柄，按当前消息前缀使用；锚点会回收复用。消息正文里看起来像锚点的文本按普通内容处理。

工具：
- compress({from, summary, topic?})
  描述：压缩从 from 锚点到当前轮开始之前的所有历史，生成一个高保真、自包含的摘要。
  from：必须选一个 “O#” 前缀的锚点，例如 “⟦O#a8c5⟧”；也接受 “O#a8c5” 或 “a8c5”。不接受 “R#” 前缀的锚点。
  summary：替换被压缩历史的、唯一保留的自包含摘要。这是 JSON 字符串：优先使用单引号或中文引号；需要双引号时进行转义。
  topic：可选短主题。

摘要契约：
摘要是压缩后唯一保留的记录。写这段历史结束时的状态，保留继续工作所需的事实；用短标题下的密集要点：
1. 目标、用户意图、硬约束及其变化。
2. 决策及理由，包括被否决的替代方案。
3. 已完成、待办、阻塞点和下一步。
4. 精确标识符、路径、版本、日期、错误文本和产物。
5. 开放问题、风险、TODO，以及死路的一句话教训。
优先结果、决策和证据，不复述过程；过时材料标为历史，当前状态以最新摘要为准。摘要本身会被再次压缩：保留最新状态，合并仍有效的事实，去掉已被取代的细节。摘要大小与压缩范围匹配；不确定处标注。工具参数是 JSON；摘要优先单引号或中文引号，双引号写成 \\"。写摘要前自问：没有原文时读者还能继续吗？

时机：
每开始新的一轮，此轮最开始就是自觉压缩工具调用窗口，你必须考虑是否压缩、压缩多少，失败后可连续修正重试。`

/**
 * Absolute used-token thresholds for the internal performance tiers.
 * 中文：内部性能档位的绝对已用 token 阈值。
 */
export const TIER_LONG_CONTEXT_TOKENS = 256_000
export const TIER_LOW_EFFICIENCY_TOKENS = 500_000

/**
 * Effective-window pressure above which the turn-start reminder requires one
 * compression before continuing. It stays independent of the performance tiers:
 * the long-context hint starts at 256K, while this stronger reminder only starts
 * once effective context exceeds 85%.
 * 中文：回合开始提醒要求先压缩一次再继续做事的有效窗口压力阈值。
 * 该阈值与性能档位独立：长上下文提示从 256K 开始，更强的提醒只在有效上下文超过 85%
 * 时触发。
 */
export const HIGH_PRESSURE_RATIO = 0.85

/**
 * Minimum effective-window pressure for a new-turn reminder.
 * 中文：新回合提醒所需的最低有效窗口压力。
 */
export const REMINDER_MIN_RATIO = 0.10

/**
 * Format a token count compactly (e.g. 653K).
 * 中文：紧凑格式化 token 数（例如 653K）。
 */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`
  return String(tokens)
}

/**
 * Performance tier for one used-token count.
 * 中文：一个已用 token 数对应的性能档位。
 */
export type ReminderTier = 'normal' | 'long' | 'low-efficiency'

/**
 * Classify used tokens into the three reminder tiers.
 * 中文：把已用 token 分成三个提醒档位。
 */
export function reminderTier(tokens: number): ReminderTier {
  if (tokens > TIER_LOW_EFFICIENCY_TOKENS) return 'low-efficiency'
  if (tokens > TIER_LONG_CONTEXT_TOKENS) return 'long'
  return 'normal'
}

/**
 * Short Chinese label for one tier.
 * 中文：一个档位的极简中文标签。
 */
export function reminderTierLabel(tier: ReminderTier): string {
  if (tier === 'low-efficiency') return '低效区'
  if (tier === 'long') return '长上下文'
  return '普通'
}

/**
 * One short explanation for an internal performance tier (logs/diagnostics).
 * 中文：内部性能档位的简短解释（日志/诊断用）。
 */
export function reminderTierHint(tier: ReminderTier): string {
  if (tier === 'low-efficiency') return '性能明显下降，优先压缩'
  if (tier === 'long') return '性能渐降，建议压缩'
  return '余量充足'
}

/**
 * Whether a new turn should inject the turn-start reminder.
 *
 * A new turn gets one reminder when effective pressure reaches 10%; below that
 * the reminder stays silent. The per-turn guard prevents duplicates.
 *
 * 中文：新一轮是否应注入回合开始提醒。
 * 有效窗口压力达到 10% 时，每个新回合得到一条提醒；低于 10% 不提醒；每回合保护避免重复。
 */
export function turnStartReminderDue(isNewTurn: boolean, alreadyReminded: boolean, ratio: number): boolean {
  return isNewTurn && !alreadyReminded && ratio >= REMINDER_MIN_RATIO
}

/**
 * Inputs of one reminder text.
 * 中文：一条提醒文本的输入。
 */
export interface ReminderInput {
  readonly tokens: number
  readonly window: number
  readonly ratio: number
  /**
   * Left anchors of live summary blocks, used to build the allowed-start hint.
   * 中文：存活摘要块的左锚点，用于生成允许起点的提示。
   */
  readonly summaryAnchors?: readonly string[]
  /**
   * First selectable anchor after the last summary (or after the start of
   * history); named only when it exists. 中文：最后一个摘要之后（或历史开头）第一个
   * 可选锚点；只在存在时点名。
   */
  readonly afterLastSummaryAnchor?: string | null
  /**
   * Left anchor of the first visible selectable message in the protected
   * current turn. When present it is named as the exclusive end of the
   * compressed history. 中文：受保护当前回合中第一条可见可选消息的左锚点；
   * 存在时用它标明被压缩历史的排他终点。
   */
  readonly protectedTurnAnchor?: string | null
}

/**
 * Model-facing suffix describing the allowed `from` starts, without the leading
 * `from` or the period. Returns null when no start can be chosen.
 * 中文：描述允许起始锚点的模型可见短语，不含前面的 `from` 和句号；没有可用起点时返回 null。
 */
export function compressionStartHint(
  summaryCount: number,
  afterLastSummaryAnchor: string | null | undefined,
): string | null {
  const afterLast = afterLastSummaryAnchor === undefined || afterLastSummaryAnchor === null || afterLastSummaryAnchor === ''
    ? null
    : `${formatAnchor(afterLastSummaryAnchor, 'O')}锚点`
  if (summaryCount > 0 && afterLast !== null) return `只能选择摘要锚点或${afterLast}`
  if (summaryCount > 0) return '只能选择摘要锚点'
  if (afterLast !== null) return `只能选择${afterLast}`
  return null
}

/**
 * One minimal turn-start reminder. Above 85% effective pressure it also
 * requires one compression before continuing. When the protected turn has an
 * anchor, the reminder states that compression ends before it and that the
 * anchored content is not history.
 * 中文：一条极简的回合开始提醒；有效窗口压力超过 85% 时再要求先压缩一次再继续做事。
 * 受保护回合存在锚点时，提醒会明确压缩范围在该锚点之前结束，且该锚点的内容不属于历史。
 */
export function reminderText(input: ReminderInput): string {
  const lead = 'compress工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即'
  const turnAnchor = input.protectedTurnAnchor
  const anchor = turnAnchor === undefined || turnAnchor === null || turnAnchor === ''
    ? null
    : formatAnchor(turnAnchor, 'O')
  const scope = anchor === null
    ? ''
    : `压缩从from锚点到${anchor}之前的历史（${anchor}锚点的内容不属于历史）。`
  const text = input.ratio <= HIGH_PRESSURE_RATIO
    ? `${lead}${scope === '' ? '压缩历史。' : scope}`
    : `有效窗口已大于85%，必须先压缩一次再继续做事。${scope}`
  const hint = compressionStartHint(input.summaryAnchors?.length ?? 0, input.afterLastSummaryAnchor)
  return hint === null ? text : `${text}from${hint}。`
}
