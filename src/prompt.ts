/**
 * Model-facing text: the Chinese guidance section and the minimal turn-start
 * reminder for context forgetting.
 *
 * The prompt describes forgetting as the model's own memory management: choose
 * what to let go, and leave a distilled memory of what still matters.
 *
 * 中文：模型可见文本：上下文遗忘的中文 guidance 段和极简回合开始提醒。
 * 提示词把遗忘描述成模型自己的记忆管理：决定放下什么，并把仍重要的内容
 * 收成一份精炼后的记忆。
 */

import { formatAnchor } from './anchor.js'
import type { AnchorKind } from './anchor.js'

/**
 * System-prompt guidance contributed while the plugin is enabled.
 * 中文：插件启用时贡献到 system prompt 的 guidance 文本。
 */
export const GUIDANCE = `上下文遗忘已启用。

上下文中有两类带类型前缀的四字符锚点，例如 ⟦F#a8c5⟧：

| 类型 | 含义 | 可作 from |
| --- | --- | --- |
| S# | 精炼记忆块左锚点 | 可以；选择它会重新遗忘并合并这份精炼记忆及其后的精炼记忆 |
| F# | 回合首条消息或已结束回合最后一条消息的锚点 | 仅当它是最后一个精炼记忆块后的第一个可用起点；其他 F# 只作范围边界 |

锚点是定位句柄，按当前消息前缀使用；锚点会回收复用。消息正文里看起来像锚点的文本按普通内容处理。

工具：
- forget({from, distilled-memory, topic?})
  描述：遗忘从 from 锚点到另一个锚点的历史，留下精炼后的记忆。
  from：必须是允许作起点的锚点（S# 或 F#）；例如 “⟦S#a8c5⟧”；也接受 “S#a8c5” 或 “a8c5”。具体可选范围以运行时提醒为准。
  distilled-memory：遗忘后留下的精炼记忆。这是 JSON 字符串：优先使用单引号或中文引号；需要双引号时进行转义。
  topic：可选短主题。

精炼记忆契约：
为之后的自己留下一份精炼记忆：即使没看过原文，也能自然接手、继续做事。简洁分点，只保留仍有效且有助于接续的内容：
1. 全貌与现状：这段将要遗忘的历史里做了什么或谈了什么、已经发生了什么、停在哪里；有自然的下一步或方向就写，没有不要硬造。
2. 仍有效且影响后续的内容：约定、设定、偏好、限制、关系或氛围，需要避开的做法，以及尚未收束的疑问或分歧。
3. 继续所需的材料：关键事实、数据、例子、原话、引用或查找线索。
只写离开原文后仍需要的信息。始终可见或固定重复出现的规则设定不必写进记忆；旧记忆中仍有效的内容可直接沿用，不必重写或反复蒸馏，只重新概括新增和变化。同一内容只写一次，过时的就放下；事实、决定与猜测要分清，矛盾或不确定处标明。能随时重查的细节只留能找到它的线索。

时机：
每回合的第一次工具或命令调用时，就是你可以主动遗忘的时机；你必须考虑是否立即遗忘、遗忘多少，失败后可连续修正重试。`

/**
 * Absolute used-token thresholds for the internal performance tiers.
 * 中文：内部性能档位的绝对已用 token 阈值。
 */
export const TIER_LONG_CONTEXT_TOKENS = 256_000
export const TIER_LOW_EFFICIENCY_TOKENS = 500_000

/**
 * Effective-window pressure above which the turn-start reminder requires one
 * forget call before continuing. It stays independent of the performance tiers.
 * 中文：回合开始提醒要求先遗忘一次再继续做事的有效窗口压力阈值；与性能档位独立。
 */
export const HIGH_PRESSURE_RATIO = 0.8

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
 * 中文：一个内部性能档位的简短解释（日志/诊断用）。
 */
export function reminderTierHint(tier: ReminderTier): string {
  if (tier === 'low-efficiency') return '性能明显下降，优先遗忘'
  if (tier === 'long') return '性能渐降，建议遗忘'
  return '余量充足'
}

/**
 * Whether a new turn should inject the turn-start reminder.
 * 中文：新一轮是否应注入回合开始提醒。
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
   * Left anchors of live memory blocks, used to build the allowed-start hint.
   * 中文：存活精炼记忆块的左锚点，用于生成允许起点的提示。
   */
  readonly summaryAnchors?: readonly string[]
  /**
   * First selectable anchor after the last memory (or after the start of
   * history); named only when it exists.
   * 中文：最后一个精炼记忆之后（或历史开头）第一个可选锚点；只在存在时点名。
   */
  readonly afterLastSummaryAnchor?: string | null
  /**
   * Inclusive last visible anchor before the protected current turn. It is
   * either the previous turn's final message (`F#`) or the last surviving
   * distilled-memory block (`S#`). Named with its kind so the reminder can
   * point at either a message or a memory block.
   * 中文：受保护当前回合之前最后一个可见锚点（包含端点）。它可能是上一回合的末条消息
   * （F#）或最后一个存活精炼记忆块（S#）。连类型一起传入，提醒才能正确指向消息或记忆块。
   */
  readonly historyEndAnchor?: { readonly anchor: string; readonly kind: AnchorKind } | null
  /**
   * When true, the memory stack exceeds the merge threshold. The reminder
   * restricts `from` to the oldest memory anchor and asks for a more distilled
   * memory. No threshold or character-limit numbers are exposed in the reminder.
   * 中文：为真时精炼记忆栈超过合并阈值：只允许从最早的记忆锚点开始，并要求收成更精炼的记忆；
   * 提醒中不暴露阈值或字符上限数字。
   */
  readonly mergeRequired?: boolean
}

/**
 * Model-facing sentence describing the allowed `from` starts under the ordinary
 * memory-stack rule, without the leading `from` or a final period.
 * 中文：普通记忆栈规则下允许起点的模型可见短语，不含前面的 from 和句号。
 */
export function memoryStartHint(
  memoryCount: number,
  afterLastMemoryAnchor: string | null | undefined,
): string | null {
  const afterLast = afterLastMemoryAnchor === undefined || afterLastMemoryAnchor === null || afterLastMemoryAnchor === ''
    ? null
    : `${formatAnchor(afterLastMemoryAnchor, 'F')}锚点`
  if (memoryCount > 0 && afterLast !== null) return `只能选择S#锚点或${afterLast}`
  if (memoryCount > 0) return '只能选择S#锚点'
  if (afterLast !== null) return `只能选择${afterLast}`
  return null
}

/**
 * Model-facing suffix used when the memory stack must be consolidated: only the
 * oldest memory anchor is a valid start, and the consolidated memory should keep
 * detail according to importance.
 * 中文：记忆栈必须合并时的模型可见后缀：只允许最早的记忆锚点，并按重要性决定细节与详略。
 */
export function memoryMergeHint(oldestMemoryAnchor: string): string {
  return `from只能选择最早的记忆锚点${formatAnchor(oldestMemoryAnchor, 'S')}锚点。`
    + '更老旧的记忆必须收成一份更精炼的记忆，依据重要性决定留下哪些细节、记到多详细。'
}

/**
 * One minimal turn-start reminder. Above 80% effective pressure it also
 * requires one forget call before continuing. Allowed starts are embedded in
 * parentheses immediately after the `from` anchor; a forced memory-stack merge
 * names the oldest memory there and appends consolidation advice after the
 * history range.
 * 中文：一条极简的回合开始提醒；有效窗口压力超过 80% 时再要求先遗忘一次。
 * 允许的起点直接写在 from 锚点后的括号里；强制合并记忆栈时，括号中只列最早的
 * 记忆锚点，并在历史范围之后追加合并建议。
 */
export function reminderText(input: ReminderInput): string {
  const lead = 'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即'
  const end = input.historyEndAnchor
  const anchor = end === undefined || end === null
    ? null
    : formatAnchor(end.anchor, end.kind)
  const oldestMemory = input.summaryAnchors?.[0]
  const mergeRequired = input.mergeRequired === true && oldestMemory !== undefined
  const hint = memoryStartHint(input.summaryAnchors?.length ?? 0, input.afterLastSummaryAnchor)
  const start = mergeRequired
    ? `from只能选择最早的记忆锚点${formatAnchor(oldestMemory, 'S')}锚点`
    : hint === null
      ? null
      : `from${hint}`
  const startNote = start === null ? '' : `（${start}）`
  const scope = anchor === null
    ? `遗忘从from锚点${startNote}开始的历史。`
    : `遗忘从from锚点${startNote}到${anchor}锚点的历史。`
  const text = input.ratio <= HIGH_PRESSURE_RATIO
    ? `${lead}${scope}`
    : `有效窗口已大于80%，必须先遗忘一次再继续做事。${scope}`
  return mergeRequired
    ? `${text}更老旧的记忆必须收成一份更精炼的记忆，依据重要性决定留下哪些细节、记到多详细。`
    : text
}
