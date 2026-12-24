/**
 * Presentation of anchors on model-visible messages.
 *
 * Summary blocks are preceded by `⟦S#a8c5⟧ `, each turn's first selectable
 * message by `⟦F#a8c5⟧ `, and a completed turn's final message by another
 * `⟦F#a8c5⟧ `. Other messages allocate internal handles for stable replay but
 * display no anchor. Legacy summary markers are stripped from the rendered
 * copy, never from durable content.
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
 * 摘要块前加 `⟦S#a8c5⟧ `，每回合首条可选消息前加 `⟦F#a8c5⟧ `，已结束回合的末条消息
 * 再加一个 `⟦F#a8c5⟧ `。其他消息仍分配内部句柄以稳定重放，但不显示锚点。旧摘要正文
 * 中的遗留标记只从渲染副本剥离，不改写持久内容。
 * assistant 回复开头复制的锚点会在请求边界先被剥离。
 * 包装规则（关键）：assistant 的 replay 元数据按 content 块索引对齐，所以 assistant
 * 消息只能通过改写已有 text 块来加锚点；没有 text 块（纯 tool-call 回合）就保持
 * 无锚点，避免原生 thinking 签名错位。
 */

import type { ContentBlock, MessageLike } from './types.js'
import { estimateTextTokens, turnFirstAnchorSeqs, turnLastAnchorSeqs, visibleAnchorKindOf } from './state.js'
import type { DecayState } from './state.js'
import { formatAnchor, stripLeadingAnchors, LEGACY_SUMMARY_ANCHOR_MARKER } from './anchor.js'

/**
 * Prefix/suffix text added around one message.
 * 中文：加到一条消息前后的前缀/后缀文本。
 */
export interface Decoration {
  readonly prefix?: string
  readonly suffix?: string
}

/**
 * Estimated request tokens added by visible anchor prefixes (for the token-meter seam).
 * 中文：可见锚点前缀给请求增加的估算 token 数（供 token meter 使用）。
 */
export function decorationOverheadTokens(state: DecayState): number {
  const firstSeqs = turnFirstAnchorSeqs(state)
  const lastSeqs = turnLastAnchorSeqs(state)
  let tokens = 0
  for (const node of state.nodes) {
    if (node.left === null) continue
    const kind = visibleAnchorKindOf(node, firstSeqs, lastSeqs)
    if (kind === null) continue
    tokens += estimateTextTokens(`${formatAnchor(node.left, kind)} `)
  }
  return tokens
}

/**
 * Compute the anchor decoration of every message, aligned to the input array.
 * 中文：按输入数组顺序计算每条消息的锚点装饰。
 */
export function anchorDecorations(state: DecayState, messages: readonly MessageLike[]): Array<Decoration | undefined> {
  const byId = new Map<string, { node: DecayState['nodes'][number] }>()
  for (const node of state.nodes) {
    if (node.messageId !== null) byId.set(node.messageId, { node })
  }
  const firstSeqs = turnFirstAnchorSeqs(state)
  const lastSeqs = turnLastAnchorSeqs(state)
  return messages.map(message => {
    if (message.role === 'system' || message.role === 'developer') return undefined
    const entry = byId.get(message.id)
    if (entry === undefined) {
      if (message.role === 'user' || message.role === 'assistant' || message.role === 'tool') {
        throw new Error(
          `context-forgetting：${message.role} 消息 ${message.id} 没有可重放的 surface 锚点。`
          + '展示层拒绝发送无法从日志重建锚点的模型请求。',
        )
      }
      return undefined
    }
    const node = entry.node
    if (node.left === null) return undefined
    const kind = visibleAnchorKindOf(node, firstSeqs, lastSeqs)
    if (kind === null) return undefined
    return { prefix: `${formatAnchor(node.left, kind)} ` }
  })
}

/**
 * Remove any summary-anchor marker the model copied to the start of a new
 * summary. The marker is presentation only and must not enter durable content.
 * 中文：去掉模型复制到新摘要开头的摘要锚点标记；标记只属于展示层，不能进入持久内容。
 */
export function stripLeadingSummaryMarker(text: string): string {
  let remaining = text
  for (;;) {
    const leading = /^\s*/u.exec(remaining)?.[0] ?? ''
    const rest = remaining.slice(leading.length)
    if (!rest.startsWith(LEGACY_SUMMARY_ANCHOR_MARKER)) return remaining
    remaining = rest.slice(LEGACY_SUMMARY_ANCHOR_MARKER.length).trimStart()
  }
}

/**
 * Whether this is a context-decay summary message whose legacy marker must be
 * hidden from rendered content.
 * 中文：这是否是带旧摘要标记、需要在渲染内容中隐藏该标记的 context-decay 摘要消息。
 */
function isSummaryMessage(message: MessageLike): boolean {
  return message.source?.['kind'] === 'context-decay' && message.source?.['form'] === 'summary'
}

/**
 * Apply one decoration to one message, preserving durable identity and replay metadata.
 * 中文：给一条消息应用装饰，同时保留持久身份和 replay 元数据。
 */
export function applyDecoration(message: MessageLike, decoration: Decoration | undefined): MessageLike {
  if (decoration === undefined) return message
  const prefix = decoration.prefix ?? ''
  const suffix = decoration.suffix ?? ''
  if (prefix.length === 0 && suffix.length === 0) return message
  const textIndex = message.content.findIndex(block => block.type === 'text')
  if (textIndex >= 0) {
    const content = [...message.content]
    const block = content[textIndex]!
    const raw = block.text ?? ''
    const text = message.role === 'assistant'
      ? stripLeadingAnchors(raw)
      : isSummaryMessage(message)
        ? stripLeadingSummaryMarker(raw)
        : raw
    content[textIndex] = { ...block, text: `${prefix}${text}${suffix}` }
    return { ...message, content }
  }
  // Adding a block would shift native replay metadata for assistant history.
  // 中文：给 assistant 历史临时加块会让原生 replay 元数据错位。
  if (message.role === 'assistant') return message
  const anchor: ContentBlock = { type: 'text', text: `${prefix}${suffix}` }
  return { ...message, content: [anchor, ...message.content] }
}

/**
 * Concatenate decorations from multiple registered decorators in registration order.
 * 中文：按注册顺序拼接多个装饰器的前缀/后缀。
 */
export function mergeDecorations(left: Decoration | undefined, right: Decoration | undefined): Decoration | undefined {
  if (left === undefined) return right
  if (right === undefined) return left
  return {
    ...left.prefix !== undefined || right.prefix !== undefined
      ? { prefix: `${left.prefix ?? ''}${right.prefix ?? ''}` }
      : {},
    ...left.suffix !== undefined || right.suffix !== undefined
      ? { suffix: `${left.suffix ?? ''}${right.suffix ?? ''}` }
      : {},
  }
}
