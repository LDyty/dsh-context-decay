/**
 * Presentation of anchors on model-visible messages.
 *
 * Every model-addressable message is preceded by `⟦O#a8c5⟧ ` when it can start
 * a compression span (user/assistant messages and summary blocks) or
 * `⟦R#a8c5⟧ ` otherwise (tool results). A summary block is preceded by its left
 * marker and the visible `【摘要锚点】` label, then, only while no visible node
 * owns its right boundary, followed by the right marker, which always renders
 * as `R` because it cannot start a span.
 * Rendering never mutates durable content: it copies the one text block it
 * decorates.
 *
 * Copied leading anchors on assistant replies are stripped at this request
 * boundary before the real prefix is added.
 *
 * Wrapping rule (load-bearing): assistant replay metadata is index-aligned per
 * content block, so an assistant message is decorated ONLY by rewriting an
 * existing text block. If it has none (tool-call-only turn), it stays
 * unanchored rather than risking a native thinking-signature mismatch.
 *
 * 中文：模型可见消息的锚点展示。
 * 每条可寻址消息前加 `⟦O#a8c5⟧ `（可作起点：user/assistant 消息、摘要块）或
 * `⟦R#a8c5⟧ `（tool 结果）。摘要块加左标记和可见的 `【摘要锚点】` 标签，只有在
 * 没有可见节点负责右边界时才加右标记；右边界不能作起点，所以固定用 `R`。渲染
 * 不改写持久内容，只复制它装饰的那一个 text 块。
 * assistant 回复开头复制的锚点会在请求边界先被剥离。
 * 包装规则（关键）：assistant 的 replay 元数据按 content 块索引对齐，所以 assistant
 * 消息只能通过改写已有 text 块来加锚点；没有 text 块（纯 tool-call 回合）就保持
 * 无锚点，避免原生 thinking 签名错位。
 */
import type { MessageLike } from './types.js';
import type { DecayState } from './state.js';
/**
 * Visible label inserted after a summary block's anchor. It lets the model
 * distinguish summary anchors from ordinary O anchors in history.
 * 中文：摘要块锚点后插入的可见标记，让模型能在历史中区分摘要锚点与普通 O 锚点。
 */
export declare const SUMMARY_ANCHOR_MARKER = "\u3010\u6458\u8981\u951A\u70B9\u3011";
/**
 * Prefix/suffix text added around one message.
 * 中文：加到一条消息前后的前缀/后缀文本。
 */
export interface Decoration {
    readonly prefix?: string;
    readonly suffix?: string;
}
/**
 * Estimated request tokens added by the anchor prefix/suffix text (for the token-meter seam).
 * 中文：锚点前缀/后缀给请求增加的估算 token 数（供 token meter 使用）。
 */
export declare function decorationOverheadTokens(state: DecayState): number;
/**
 * Compute the anchor decoration of every message, aligned to the input array.
 * 中文：按输入数组顺序计算每条消息的锚点装饰。
 */
export declare function anchorDecorations(state: DecayState, messages: readonly MessageLike[]): Array<Decoration | undefined>;
/**
 * Remove any summary-anchor marker the model copied to the start of a new
 * summary. The marker is presentation only and must not enter durable content.
 * 中文：去掉模型复制到新摘要开头的摘要锚点标记；标记只属于展示层，不能进入持久内容。
 */
export declare function stripLeadingSummaryMarker(text: string): string;
/**
 * Apply one decoration to one message, preserving durable identity and replay metadata.
 * 中文：给一条消息应用装饰，同时保留持久身份和 replay 元数据。
 */
export declare function applyDecoration(message: MessageLike, decoration: Decoration | undefined): MessageLike;
/**
 * Concatenate decorations from multiple registered decorators in registration order.
 * 中文：按注册顺序拼接多个装饰器的前缀/后缀。
 */
export declare function mergeDecorations(left: Decoration | undefined, right: Decoration | undefined): Decoration | undefined;
