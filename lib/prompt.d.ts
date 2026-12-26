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
import type { AnchorKind } from './anchor.js';
/**
 * System-prompt guidance contributed while the plugin is enabled.
 * 中文：插件启用时贡献到 system prompt 的 guidance 文本。
 */
export declare const GUIDANCE = "\u4E0A\u4E0B\u6587\u9057\u5FD8\u5DF2\u542F\u7528\u3002\n\n\u4E0A\u4E0B\u6587\u4E2D\u6709\u4E24\u7C7B\u5E26\u7C7B\u578B\u524D\u7F00\u7684\u56DB\u5B57\u7B26\u951A\u70B9\uFF0C\u4F8B\u5982 \u27E6F#a8c5\u27E7\uFF1A\n\n| \u7C7B\u578B | \u542B\u4E49 | \u53EF\u4F5C from |\n| --- | --- | --- |\n| S# | \u7CBE\u70BC\u8BB0\u5FC6\u5757\u5DE6\u951A\u70B9 | \u53EF\u4EE5\uFF1B\u9009\u62E9\u5B83\u4F1A\u91CD\u65B0\u9057\u5FD8\u5E76\u5408\u5E76\u8FD9\u4EFD\u7CBE\u70BC\u8BB0\u5FC6\u53CA\u5176\u540E\u7684\u7CBE\u70BC\u8BB0\u5FC6 |\n| F# | \u56DE\u5408\u9996\u6761\u6D88\u606F\u6216\u5DF2\u7ED3\u675F\u56DE\u5408\u6700\u540E\u4E00\u6761\u6D88\u606F\u7684\u951A\u70B9 | \u4EC5\u5F53\u5B83\u662F\u6700\u540E\u4E00\u4E2A\u7CBE\u70BC\u8BB0\u5FC6\u5757\u540E\u7684\u7B2C\u4E00\u4E2A\u53EF\u7528\u8D77\u70B9\uFF1B\u5176\u4ED6 F# \u53EA\u4F5C\u8303\u56F4\u8FB9\u754C |\n\n\u951A\u70B9\u662F\u5B9A\u4F4D\u53E5\u67C4\uFF0C\u6309\u5F53\u524D\u6D88\u606F\u524D\u7F00\u4F7F\u7528\uFF1B\u951A\u70B9\u4F1A\u56DE\u6536\u590D\u7528\u3002\u6D88\u606F\u6B63\u6587\u91CC\u770B\u8D77\u6765\u50CF\u951A\u70B9\u7684\u6587\u672C\u6309\u666E\u901A\u5185\u5BB9\u5904\u7406\u3002\n\n\u5DE5\u5177\uFF1A\n- forget({from, distilled-memory, topic?})\n  \u63CF\u8FF0\uFF1A\u9057\u5FD8\u4ECE from \u951A\u70B9\u5230\u53E6\u4E00\u4E2A\u951A\u70B9\u7684\u5386\u53F2\uFF0C\u7559\u4E0B\u7CBE\u70BC\u540E\u7684\u8BB0\u5FC6\u3002\n  from\uFF1A\u5FC5\u987B\u662F\u5141\u8BB8\u4F5C\u8D77\u70B9\u7684\u951A\u70B9\uFF08S# \u6216 F#\uFF09\uFF1B\u4F8B\u5982 \u201C\u27E6S#a8c5\u27E7\u201D\uFF1B\u4E5F\u63A5\u53D7 \u201CS#a8c5\u201D \u6216 \u201Ca8c5\u201D\u3002\u5177\u4F53\u53EF\u9009\u8303\u56F4\u4EE5\u8FD0\u884C\u65F6\u63D0\u9192\u4E3A\u51C6\u3002\n  distilled-memory\uFF1A\u9057\u5FD8\u540E\u7559\u4E0B\u7684\u7CBE\u70BC\u8BB0\u5FC6\u3002\u8FD9\u662F JSON \u5B57\u7B26\u4E32\uFF1A\u4F18\u5148\u4F7F\u7528\u5355\u5F15\u53F7\u6216\u4E2D\u6587\u5F15\u53F7\uFF1B\u9700\u8981\u53CC\u5F15\u53F7\u65F6\u8FDB\u884C\u8F6C\u4E49\u3002\n  topic\uFF1A\u53EF\u9009\u77ED\u4E3B\u9898\u3002\n\n\u7CBE\u70BC\u8BB0\u5FC6\u5951\u7EA6\uFF1A\n\u4E3A\u4E4B\u540E\u7684\u81EA\u5DF1\u7559\u4E0B\u4E00\u4EFD\u7CBE\u70BC\u8BB0\u5FC6\uFF1A\u5373\u4F7F\u6CA1\u770B\u8FC7\u539F\u6587\uFF0C\u4E5F\u80FD\u81EA\u7136\u63A5\u624B\u3001\u7EE7\u7EED\u505A\u4E8B\u3002\u7B80\u6D01\u5206\u70B9\uFF0C\u53EA\u4FDD\u7559\u4ECD\u6709\u6548\u4E14\u6709\u52A9\u4E8E\u63A5\u7EED\u7684\u5185\u5BB9\uFF1A\n1. \u5168\u8C8C\u4E0E\u73B0\u72B6\uFF1A\u8FD9\u6BB5\u5C06\u8981\u9057\u5FD8\u7684\u5386\u53F2\u91CC\u505A\u4E86\u4EC0\u4E48\u6216\u8C08\u4E86\u4EC0\u4E48\u3001\u5DF2\u7ECF\u53D1\u751F\u4E86\u4EC0\u4E48\u3001\u505C\u5728\u54EA\u91CC\uFF1B\u6709\u81EA\u7136\u7684\u4E0B\u4E00\u6B65\u6216\u65B9\u5411\u5C31\u5199\uFF0C\u6CA1\u6709\u4E0D\u8981\u786C\u9020\u3002\n2. \u4ECD\u6709\u6548\u4E14\u5F71\u54CD\u540E\u7EED\u7684\u5185\u5BB9\uFF1A\u7EA6\u5B9A\u3001\u8BBE\u5B9A\u3001\u504F\u597D\u3001\u9650\u5236\u3001\u5173\u7CFB\u6216\u6C1B\u56F4\uFF0C\u9700\u8981\u907F\u5F00\u7684\u505A\u6CD5\uFF0C\u4EE5\u53CA\u5C1A\u672A\u6536\u675F\u7684\u7591\u95EE\u6216\u5206\u6B67\u3002\n3. \u7EE7\u7EED\u6240\u9700\u7684\u6750\u6599\uFF1A\u5173\u952E\u4E8B\u5B9E\u3001\u6570\u636E\u3001\u4F8B\u5B50\u3001\u539F\u8BDD\u3001\u5F15\u7528\u6216\u67E5\u627E\u7EBF\u7D22\u3002\n\u53EA\u5199\u79BB\u5F00\u539F\u6587\u540E\u4ECD\u9700\u8981\u7684\u4FE1\u606F\u3002\u59CB\u7EC8\u53EF\u89C1\u6216\u56FA\u5B9A\u91CD\u590D\u51FA\u73B0\u7684\u89C4\u5219\u8BBE\u5B9A\u4E0D\u5FC5\u5199\u8FDB\u8BB0\u5FC6\uFF1B\u65E7\u8BB0\u5FC6\u4E2D\u4ECD\u6709\u6548\u7684\u5185\u5BB9\u53EF\u76F4\u63A5\u6CBF\u7528\uFF0C\u4E0D\u5FC5\u91CD\u5199\u6216\u53CD\u590D\u84B8\u998F\uFF0C\u53EA\u91CD\u65B0\u6982\u62EC\u65B0\u589E\u548C\u53D8\u5316\u3002\u540C\u4E00\u5185\u5BB9\u53EA\u5199\u4E00\u6B21\uFF0C\u8FC7\u65F6\u7684\u5C31\u653E\u4E0B\uFF1B\u4E8B\u5B9E\u3001\u51B3\u5B9A\u4E0E\u731C\u6D4B\u8981\u5206\u6E05\uFF0C\u77DB\u76FE\u6216\u4E0D\u786E\u5B9A\u5904\u6807\u660E\u3002\u80FD\u968F\u65F6\u91CD\u67E5\u7684\u7EC6\u8282\u53EA\u7559\u80FD\u627E\u5230\u5B83\u7684\u7EBF\u7D22\u3002\n\n\u65F6\u673A\uFF1A\n\u6BCF\u56DE\u5408\u7684\u7B2C\u4E00\u6B21\u5DE5\u5177\u6216\u547D\u4EE4\u8C03\u7528\u65F6\uFF0C\u5C31\u662F\u4F60\u53EF\u4EE5\u4E3B\u52A8\u9057\u5FD8\u7684\u65F6\u673A\uFF1B\u4F60\u5FC5\u987B\u8003\u8651\u662F\u5426\u7ACB\u5373\u9057\u5FD8\u3001\u9057\u5FD8\u591A\u5C11\uFF0C\u5931\u8D25\u540E\u53EF\u8FDE\u7EED\u4FEE\u6B63\u91CD\u8BD5\u3002";
/**
 * Absolute used-token thresholds for the internal performance tiers.
 * 中文：内部性能档位的绝对已用 token 阈值。
 */
export declare const TIER_LONG_CONTEXT_TOKENS = 256000;
export declare const TIER_LOW_EFFICIENCY_TOKENS = 500000;
/**
 * Effective-window pressure above which the turn-start reminder requires one
 * forget call before continuing. It stays independent of the performance tiers.
 * 中文：回合开始提醒要求先遗忘一次再继续做事的有效窗口压力阈值；与性能档位独立。
 */
export declare const HIGH_PRESSURE_RATIO = 0.8;
/**
 * Minimum effective-window pressure for a new-turn reminder.
 * 中文：新回合提醒所需的最低有效窗口压力。
 */
export declare const REMINDER_MIN_RATIO = 0.1;
/**
 * Format a token count compactly (e.g. 653K).
 * 中文：紧凑格式化 token 数（例如 653K）。
 */
export declare function formatTokens(tokens: number): string;
/**
 * Performance tier for one used-token count.
 * 中文：一个已用 token 数对应的性能档位。
 */
export type ReminderTier = 'normal' | 'long' | 'low-efficiency';
/**
 * Classify used tokens into the three reminder tiers.
 * 中文：把已用 token 分成三个提醒档位。
 */
export declare function reminderTier(tokens: number): ReminderTier;
/**
 * Short Chinese label for one tier.
 * 中文：一个档位的极简中文标签。
 */
export declare function reminderTierLabel(tier: ReminderTier): string;
/**
 * One short explanation for an internal performance tier (logs/diagnostics).
 * 中文：一个内部性能档位的简短解释（日志/诊断用）。
 */
export declare function reminderTierHint(tier: ReminderTier): string;
/**
 * Whether a new turn should inject the turn-start reminder.
 * 中文：新一轮是否应注入回合开始提醒。
 */
export declare function turnStartReminderDue(isNewTurn: boolean, alreadyReminded: boolean, ratio: number): boolean;
/**
 * Inputs of one reminder text.
 * 中文：一条提醒文本的输入。
 */
export interface ReminderInput {
    readonly tokens: number;
    readonly window: number;
    readonly ratio: number;
    /**
     * Left anchors of live memory blocks, used to build the allowed-start hint.
     * 中文：存活精炼记忆块的左锚点，用于生成允许起点的提示。
     */
    readonly summaryAnchors?: readonly string[];
    /**
     * First selectable anchor after the last memory (or after the start of
     * history); named only when it exists.
     * 中文：最后一个精炼记忆之后（或历史开头）第一个可选锚点；只在存在时点名。
     */
    readonly afterLastSummaryAnchor?: string | null;
    /**
     * Inclusive last visible anchor before the protected current turn. It is
     * either the previous turn's final message (`F#`) or the last surviving
     * distilled-memory block (`S#`). Named with its kind so the reminder can
     * point at either a message or a memory block.
     * 中文：受保护当前回合之前最后一个可见锚点（包含端点）。它可能是上一回合的末条消息
     * （F#）或最后一个存活精炼记忆块（S#）。连类型一起传入，提醒才能正确指向消息或记忆块。
     */
    readonly historyEndAnchor?: {
        readonly anchor: string;
        readonly kind: AnchorKind;
    } | null;
    /**
     * When true, the memory stack exceeds the merge threshold. The reminder
     * restricts `from` to the oldest memory anchor and asks for a more distilled
     * memory. No threshold or character-limit numbers are exposed in the reminder.
     * 中文：为真时精炼记忆栈超过合并阈值：只允许从最早的记忆锚点开始，并要求收成更精炼的记忆；
     * 提醒中不暴露阈值或字符上限数字。
     */
    readonly mergeRequired?: boolean;
}
/**
 * Model-facing sentence describing the allowed `from` starts under the ordinary
 * memory-stack rule, without the leading `from` or a final period.
 * 中文：普通记忆栈规则下允许起点的模型可见短语，不含前面的 from 和句号。
 */
export declare function memoryStartHint(memoryCount: number, afterLastMemoryAnchor: string | null | undefined): string | null;
/**
 * Model-facing suffix used when the memory stack must be consolidated: only the
 * oldest memory anchor is a valid start, and the consolidated memory should keep
 * detail according to importance.
 * 中文：记忆栈必须合并时的模型可见后缀：只允许最早的记忆锚点，并按重要性决定细节与详略。
 */
export declare function memoryMergeHint(oldestMemoryAnchor: string): string;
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
export declare function reminderText(input: ReminderInput): string;
