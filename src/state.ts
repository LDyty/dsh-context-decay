/**
 * Deterministic replay of the Session surface into anchors and memory blocks.
 *
 * The presentation layer never stores anchor handles in the session format:
 * every live anchor is a pure function of the committed surface operations
 * (append / replace) plus the deterministic pool seeded by the durable session
 * id. Anchors are four-character handles, not counts; a compressed range's
 * interior handles return to the free list and may be reused by newer messages,
 * while shared left/right boundaries stay refcounted.
 *
 * 中文：把 Session surface 确定性重放成锚点和精炼记忆块（`forget` 摘要与宿主
 * `/compact` checkpoint 共用）。
 * 展示层从不把锚点句柄写进 session 格式：每个 live 锚点都是已提交 surface 操作
 * （append / replace）加上由持久 session id 种子的确定性锚点池的纯函数。锚点是 4 位
 * 句柄，不是计数；被压缩区间内部的句柄回到 free list，可被更新的消息复用，共享的
 * 左右边界保持引用计数。F# 同时标记每个回合的首条可选消息与已结束回合的末条消息；
 * 只有 `turn/end` 折叠后的回合才会获得末条 F#。
 */

import {
  ANCHOR_POOL_INITIAL,
  ANCHOR_POOL_LOW_WATER,
  ANCHOR_POOL_REFILL,
  anchorSeedOf,
  nextUnusedAnchor,
  LEGACY_SUMMARY_ANCHOR_MARKER,
} from './anchor.js'
import type { AnchorKind } from './anchor.js'
import type { ContentBlock, MessageLike, SessionEventLike, SessionLike } from './types.js'

/**
 * One derived message observed at replay time.
 * 中文：重放时观察到的一条派生消息。
 */
export interface ObservedMessage {
  readonly message: MessageLike
  readonly source: Readonly<Record<string, unknown>>
}

/**
 * One event that produced a derived message.
 * 中文：产生一条派生消息的事件。
 */
export function observedMessageOf(event: SessionEventLike): ObservedMessage | null {
  if (!isRecord(event.data)) return null
  const raw = event.type === 'user/message' ? event.data : event.data['message']
  if (!isRecord(raw)) return null
  const message = raw as unknown as MessageLike
  if (typeof message.id !== 'string' || typeof message.role !== 'string' || !Array.isArray(message.content)) return null
  return { message, source: isRecord(message.source) ? message.source as Readonly<Record<string, unknown>> : {} }
}

/**
 * Whether a replacement message is a memory block rather than ordinary history.
 * `forget` writes `context-decay`/`summary`; the host's manual `/compact` writes
 * `compact-checkpoint`. Treating both as blocks keeps one S# stack and one
 * anchor replay for the two compaction paths.
 * 中文：替换消息是否是精炼记忆块而不是普通历史。`forget` 写 `context-decay`/`summary`，
 * 宿主手动 `/compact` 写 `compact-checkpoint`。两者都按记忆块处理，让两条压缩路径共用
 * 同一套 S# 栈和锚点 replay。
 */
function isMemoryBlockSource(source: Readonly<Record<string, unknown>>): boolean {
  return (source['kind'] === 'context-decay' && source['form'] === 'summary')
    || source['kind'] === 'compact-checkpoint'
}

/**
 * Whether a message can carry an anchor without breaking durable replay metadata.
 * 中文：一条消息能否携带锚点而不破坏持久 replay 元数据。
 */
export function isAnchorable(message: MessageLike): boolean {
  if (message.role === 'user' || message.role === 'tool') return true
  // Assistant replay metadata (thinking signatures) is index-aligned per content
  // block, so an assistant message may only be decorated when it already has a
  // text block whose text can be rewritten in place.
  // 中文：assistant 的 replay 元数据（thinking 签名）按 content 块索引对齐，所以只有
  // 已经存在可原地改写 text 块时，才能给 assistant 消息加锚点。
  return message.role === 'assistant' && message.content.some(block => block.type === 'text')
}

/**
 * Whether a surface event derives a model-visible message.
 * 中文：一个 surface 事件是否派生模型可见消息。
 */
function derivesMessage(message: MessageLike): boolean {
  if (message.role === 'user' || message.role === 'tool') return true
  return message.role === 'assistant' && message.content.length > 0
}

/**
 * One node of the replayed surface.
 * 中文：重放 surface 的一个节点。
 */
export interface NodeRecord {
  readonly seq: number
  /**
   * Left anchor handle, or null when the node is not model-addressable.
   * 中文：左锚点句柄；节点不可被模型寻址时为 null。
   */
  readonly left: string | null
  readonly messageId: string | null
  readonly role: string | null
  /**
   * Whether this node is a memory block (a `forget` summary or a host
   * compaction checkpoint) rather than ordinary history.
   * 中文：这个节点是否是精炼记忆块（`forget` 摘要或宿主压缩 checkpoint），而不是普通历史。
   */
  readonly block: boolean
  /**
   * Exclusive right boundary of a block; null while the block reaches the end.
   * 中文：摘要块的排他右边界；摘要块一直延伸到末尾时为 null。
   */
  readonly right: string | null
  readonly tier: number
  readonly createdAtTurn: number | null
  readonly tokens: number
  readonly summaryChars: number
  /**
   * Estimated model-visible text tokens of a memory block, using the same
   * language-aware text heuristic as every other local estimate.
   * 中文：精炼记忆块的预计文本 token 数，与其他本地估算共用区分语言的文本启发式。
   */
  readonly summaryTokens: number
  /**
   * Whether a summary block's durable text already starts with the summary
   * marker. Old summaries without it receive the marker from the decoration.
   * 中文：摘要块的持久正文是否已经以摘要标记开头；没有标记的旧摘要由装饰层补齐。
   */
  readonly summaryMarker?: boolean
  readonly topic: string | null
  readonly toolCalls: number
  readonly toolResult: boolean
  /**
   * True when the event appended a new surface node (never a replacement).
   * 中文：事件新增了 surface 节点（不是 replacement）时为 true。
   */
  readonly appended: boolean
}

/**
 * Whether this node may start a compression span: user and assistant messages
 * and context-decay summary blocks do; tool results do not.
 * 中文：这个节点能否作压缩起点：user/assistant 消息和摘要块可以，tool 结果不可以。
 */
export function isSelectableNode(node: NodeRecord): boolean {
  return node.block || node.role === 'user' || node.role === 'assistant'
}

/**
 * Seqs of the first anchorable appended message in each turn. Only a
 * selectable first message is exposed as the turn's `F#` anchor.
 * 中文：每个回合中第一条可锚定追加消息的 seq；只有可选的首条消息会显示为该回合的 F# 锚点。
 */
export function turnFirstAnchorSeqs(state: DecayState): Set<number> {
  const seen = new Set<number>()
  const first = new Set<number>()
  for (const node of state.nodes) {
    if (!node.appended || node.createdAtTurn === null || node.left === null) continue
    if (seen.has(node.createdAtTurn)) continue
    seen.add(node.createdAtTurn)
    if (isSelectableNode(node)) first.add(node.seq)
  }
  return first
}

/**
 * Seqs of the last appended message in each turn that has already been closed
 * by `turn/end`, when that message is anchorable. A completed turn's final
 * message receives an `F#` anchor so the next turn can name the inclusive end
 * of the history it may forget. The current open turn is never included, and a
 * final message that cannot carry an anchor (for example a tool-call-only
 * assistant message) gets no `F#` at all.
 * 中文：已经被 `turn/end` 结束的回合中，最后一条追加消息的 seq（该消息可锚定时）。
 * 已结束回合的最后一条消息会获得 `F#` 锚点，让下一回合能指出允许遗忘历史的包含端点。
 * 当前未结束的回合不计入；最后一条消息无法携带锚点（例如只含 tool-call 的 assistant
 * 消息）时，整个回合都没有末条 F#。
 */
export function turnLastAnchorSeqs(state: DecayState): Set<number> {
  const closed = new Set(state.closedTurns ?? [])
  const lastByTurn = new Map<number, NodeRecord>()
  for (const node of state.nodes) {
    if (!node.appended || node.createdAtTurn === null) continue
    lastByTurn.set(node.createdAtTurn, node)
  }
  const last = new Set<number>()
  for (const [turn, node] of lastByTurn) {
    if (!closed.has(turn) || node.left === null) continue
    last.add(node.seq)
  }
  return last
}

/**
 * Model-visible anchor kind for one node: `S` for a summary block, `F` for a
 * turn's first selectable message or a completed turn's final message, or null
 * for an internal-only handle.
 * 中文：一个节点的模型可见锚点类型：摘要块为 `S`，回合首条可选消息或已结束回合的末条
 * 消息为 `F`，其余内部句柄为 null。
 */
export function visibleAnchorKindOf(
  node: NodeRecord,
  turnFirstSeqs: ReadonlySet<number>,
  turnLastSeqs: ReadonlySet<number>,
): AnchorKind | null {
  if (node.left === null) return null
  if (node.block) return 'S'
  return turnFirstSeqs.has(node.seq) || turnLastSeqs.has(node.seq) ? 'F' : null
}

/**
 * Provider usage of the latest assistant message.
 * 中文：最新 assistant 消息的 provider 用量。
 */
export interface UsageSnapshot {
  readonly inputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
}

/**
 * Replayed state for one Session.
 * 中文：一个 Session 的重放状态。
 */
export interface DecayState {
  /**
   * Owning session id when the state is used as a projection checkpoint.
   * Tool/decorator caches omit it; projection views use it to select runtime facts.
   * 中文：状态作为 projection checkpoint 时所属的 session id；工具/装饰缓存不填，
   * projection 视图靠它选择运行时事实。
   */
  readonly sessionId?: string
  /**
   * Number of log events already folded.
   * 中文：已经折叠的日志事件数。
   */
  applied: number
  /**
   * Number of anchors allocated in this session; recycled allocations count.
   * 中文：本会话已分配锚点的次数；复用回收锚点也计数。
   */
  allocated: number
  /**
   * Recycled anchors available for reuse, in original issuance order.
   * 中文：可复用的回收锚点，按最初的发放顺序排列。
   */
  free: string[]
  /**
   * Every anchor ever issued in this session, live or recycled.
   * 中文：本会话曾经发放过的所有锚点，包括 live 和已回收的。
   */
  issued: string[]
  /**
   * Pre-generated anchors that have not been issued yet.
   * 中文：已预生成、尚未发放的锚点。
   */
  anchorPool: string[]
  /**
   * Deterministic seed of the anchor pool.
   * 中文：锚点池的确定性种子。
   */
  anchorSeed: string
  /**
   * Next counter value for the anchor generator.
   * 中文：锚点生成器的下一个计数器值。
   */
  anchorCounter: number
  /**
   * Live references per anchor: left handles and rendered right boundaries.
   * Plain JSON for projection checkpoints.
   * 中文：每个锚点的 live 引用数：左锚点和渲染出的右边界。用普通 JSON 存储，供
   * projection checkpoint 使用。
   */
  refs: Record<string, number>
  nodes: NodeRecord[]
  openTurn: number | null
  /**
   * Turns whose `turn/end` event has been folded. Only a completed turn's last
   * message is allowed to display an `F#` anchor, so replay must remember the
   * close explicitly instead of guessing from the current open turn.
   * 中文：已经折叠过 `turn/end` 事件的回合。只有已结束回合的最后一条消息才允许显示
   * `F#` 锚点，所以重放必须显式记录关闭，而不能只根据当前 openTurn 推断。
   */
  closedTurns: number[]
  step: number
  /**
   * Seq of the latest `turn/start` event.
   * 中文：最新 `turn/start` 事件的 seq。
   */
  turnStartSeq: number
  lastReminderTurn: number | null
  /**
   * Used-token reading shown by the latest reminder in this turn; the panel
   * displays it.
   * 中文：本回合最新提醒展示的已用 token 读数；供面板展示。
   */
  lastReminderTokens: number
  /**
   * Effective-window ratio recorded by the latest reminder in this turn.
   * 中文：本回合最新提醒记录的有效窗口占比（诊断用）。
   */
  lastReminderRatio: number
  usage: UsageSnapshot | null
  blocksCreated: number
  /**
   * Model responses (assistant/message events) seen in this session so far.
   * 中文：本会话到目前为止看到的模型回复数（assistant/message 事件）。
   */
  assistantRequests: number
  /**
   * Number of allocations that reused a recycled anchor (diagnostics only).
   * 中文：复用已回收锚点的分配次数（仅诊断用）。
   */
  reusedPositions: number
}

/**
 * A fresh state before any event is folded.
 * 中文：尚未折叠任何事件时的初始状态。
 */
export function createState(sessionId?: string): DecayState {
  const anchorSeed = anchorSeedOf(sessionId)
  const state: DecayState = {
    ...(sessionId === undefined ? {} : { sessionId }),
    applied: 0,
    allocated: 0,
    free: [],
    issued: [],
    anchorPool: [],
    anchorSeed,
    anchorCounter: 0,
    refs: {},
    nodes: [],
    openTurn: null,
    closedTurns: [],
    step: 0,
    turnStartSeq: -1,
    lastReminderTurn: null,
    lastReminderTokens: 0,
    lastReminderRatio: 0,
    usage: null,
    blocksCreated: 0,
    assistantRequests: 0,
    reusedPositions: 0,
  }
  refillAnchorPool(state, ANCHOR_POOL_INITIAL)
  return state
}

/**
 * Heap-stable in-memory replay cache keyed by the live Session object.
 * 中文：以 live Session 对象为 key 的堆稳定内存重放缓存。
 */
export class StateCache {
  private readonly states = new WeakMap<object, DecayState>()

  /**
   * Fold the session's committed tail into its cached state.
   * 中文：把 session 已提交的尾部事件折叠进缓存状态。
   */
  stateOf(session: SessionLike): DecayState {
    const events = session.snapshotEvents()
    const state = this.states.get(session) ?? createState(session.id)
    for (let index = state.applied; index < events.length; index += 1) {
      foldEvent(state, events[index]!)
    }
    state.applied = events.length
    this.states.set(session, state)
    return state
  }
}

/**
 * Fold the whole event array (tests and one-shot reconstruction).
 * 中文：折叠整个事件数组（测试和一次性重建用）。
 */
export function foldAll(events: readonly SessionEventLike[], sessionId?: string): DecayState {
  const state = createState(sessionId)
  for (const event of events) foldEvent(state, event)
  state.applied = events.length
  return state
}

/**
 * Apply one committed event to the replay state in place.
 * 中文：把一个已提交事件原地应用到重放状态。
 */
export function foldEvent(state: DecayState, event: SessionEventLike): void {
  if (event.type === 'turn/start') {
    state.openTurn = turnOf(event) ?? null
    state.turnStartSeq = event.seq
    state.step = 0
    return
  }
  if (event.type === 'turn/end') {
    if (state.openTurn !== null) {
      const closed = state.closedTurns ?? (state.closedTurns = [])
      if (!closed.includes(state.openTurn)) closed.push(state.openTurn)
    }
    state.openTurn = null
    return
  }
  if (event.type === 'step/start') {
    state.step = stepOf(event) ?? state.step
    return
  }
  if (event.type === 'assistant/message') {
    state.assistantRequests += 1
    recordUsage(state, event)
  }
  const observed = observedMessageOf(event)
  if (observed !== null) {
    const source = observed.source
    if (source['kind'] === 'context-decay' && source['form'] === 'notice') {
      state.lastReminderTurn = state.openTurn
      state.lastReminderTokens = typeof source['atTokens'] === 'number' ? source['atTokens'] : 0
      state.lastReminderRatio = typeof source['ratio'] === 'number' ? source['ratio'] : 0
    }
  }
  const op = event.surfaceOp
  if (op === undefined || observed === null) return
  const message = observed.message
  if (op === 'append') {
    appendNode(state, event, message)
    return
  }
  replaceNode(state, event, message, op.startSeq, op.endSeq)
}

/**
 * Append one surface node, allocating an anchor when addressable.
 * 中文：追加一个 surface 节点；可寻址时分配一个锚点。
 */
function appendNode(state: DecayState, event: SessionEventLike, message: MessageLike): void {
  if (!derivesMessage(message)) {
    state.nodes.push(invisibleNode(state, event, message, true))
    return
  }
  const anchorable = isAnchorable(message)
  const left = anchorable ? allocateAnchor(state) : null
  if (left !== null) closeTailBlocks(state, left)
  state.nodes.push(nodeOf(state, event, message, left, false, null, 0, true))
}

/**
 * Take a recycled anchor first, otherwise a pre-generated one; reserve one reference.
 * 中文：优先取回收锚点，否则取预生成锚点；两条路径都预留一个引用。
 */
function allocateAnchor(state: DecayState): string {
  if (state.free.length > 0) {
    const recycled = state.free.shift()!
    state.reusedPositions += 1
    state.allocated += 1
    bumpRef(state, recycled)
    return recycled
  }
  if (state.anchorPool.length === 0) refillAnchorPool(state, ANCHOR_POOL_REFILL)
  const anchor = state.anchorPool.shift()!
  state.issued.push(anchor)
  state.allocated += 1
  bumpRef(state, anchor)
  ensureAnchorPool(state)
  return anchor
}

/**
 * Reserve one reference to an anchor.
 * 中文：给一个锚点预留一个引用。
 */
function bumpRef(state: DecayState, anchor: string): void {
  state.refs[anchor] = (state.refs[anchor] ?? 0) + 1
}

/**
 * Refill the pre-generated pool to `target` unused anchors.
 * 中文：把预生成池补到 `target` 个未使用锚点。
 */
function refillAnchorPool(state: DecayState, target: number): void {
  const used = new Set<string>(state.issued)
  for (const anchor of state.anchorPool) used.add(anchor)
  while (state.anchorPool.length < target) {
    const next = nextUnusedAnchor(state.anchorSeed, state.anchorCounter, used)
    state.anchorCounter = next.counter
    state.anchorPool.push(next.anchor)
    used.add(next.anchor)
  }
}

/**
 * Keep the pre-generated pool above its low-water mark, counting recycled anchors.
 * 中文：让预生成池保持在低水位以上，已回收锚点也计入可用量。
 */
function ensureAnchorPool(state: DecayState): void {
  if (state.anchorPool.length + state.free.length >= ANCHOR_POOL_LOW_WATER) return
  refillAnchorPool(state, ANCHOR_POOL_REFILL)
}

/**
 * Replay one recorded surface replacement.
 * 中文：重放一次已记录的 surface replacement。
 */
function replaceNode(
  state: DecayState,
  event: SessionEventLike,
  message: MessageLike,
  startSeq: number,
  endSeq: number,
): void {
  const startIdx = state.nodes.findIndex(node => node.seq === startSeq)
  const endIdx = state.nodes.findIndex(node => node.seq === endSeq)
  if (startIdx < 0 || endIdx < 0 || startIdx > endIdx) {
    throw new Error(
      `context-forgetting: surface replace at log seq ${event.seq} names range ${startSeq}..${endSeq}, `
      + 'which the replayed surface does not contain (corrupt or foreign surface operation)',
    )
  }
  const shadowed = state.nodes.slice(startIdx, endIdx + 1)
  const source = isRecord(message.source) ? message.source : {}
  const summary = isMemoryBlockSource(source)
  const anchorable = derivesMessage(message) && isAnchorable(message)
  const firstAnchorable = shadowed.find(node => node.left !== null)
  const firstLeft = firstAnchorable?.left ?? null
  let replacement: NodeRecord
  if (summary && anchorable) {
    // A host checkpoint can replace a range whose first nodes carry no handle;
    // allocate one so the checkpoint is still an S#-addressable memory block.
    // 中文：宿主 checkpoint 可能替换掉开头节点都没有句柄的区间；重新分配句柄，
    // 让 checkpoint 仍可作为 S# 记忆块被寻址。
    const left = firstLeft ?? (source['kind'] === 'compact-checkpoint' ? allocateAnchor(state) : null)
    if (left === null) {
      replacement = invisibleNode(state, event, message, false)
    } else {
      const last = shadowed[shadowed.length - 1]
      const right = last !== undefined && last.block ? last.right : nextAnchorableLeft(state.nodes, endIdx + 1)
      const innerTier = shadowed.reduce((max, node) => node.block ? Math.max(max, node.tier) : max, 0)
      replacement = nodeOf(state, event, message, left, true, right, innerTier + 1, false)
      state.blocksCreated += 1
      closeTailBlocksBefore(state, startIdx, left)
    }
  } else if (anchorable && firstLeft !== null) {
    // In-place content rewrite (tool-result pruning, image offload, …): keep the slot.
    // 中文：原地改写内容（tool result 裁剪、图片 offload 等）：保留原来的位置槽。
    const only = shadowed.length === 1 ? shadowed[0] : undefined
    if (only !== undefined && only.block) {
      replacement = {
        ...nodeOf(state, event, message, firstLeft, true, only.right, only.tier, false),
        createdAtTurn: only.createdAtTurn,
      }
    } else {
      replacement = nodeOf(state, event, message, firstLeft, false, null, 0, false)
    }
  } else {
    replacement = invisibleNode(state, event, message, false)
  }
  state.nodes.splice(startIdx, endIdx - startIdx + 1, replacement)
  recomputeReferences(state)
}

/**
 * Rebuild the reference counts and the free list from the current nodes.
 *
 * Replacements are rare (compressions and in-place rewrites), so a full rebuild
 * keeps the invariant obvious: an issued anchor is free exactly when no live
 * node uses it as a left handle or as a summary block's right boundary.
 *
 * 中文：根据当前节点重建引用计数和空闲列表。
 * replacement 很少（压缩和原地改写），所以全量重建能让不变量保持直观：
 * 一个已发放锚点空闲，当且仅当没有任何 live 节点把它当左锚点或摘要块右边界。
 */
function recomputeReferences(state: DecayState): void {
  const refs: Record<string, number> = {}
  const bump = (anchor: string): void => {
    refs[anchor] = (refs[anchor] ?? 0) + 1
  }
  for (const node of state.nodes) {
    if (node.left !== null) bump(node.left)
    if (node.block && node.right !== null) bump(node.right)
  }
  state.refs = refs
  state.free = state.issued.filter(anchor => refs[anchor] === undefined)
}

/**
 * Close every trailing end-block before newly appended content starts at `left`.
 * 中文：新追加内容从 `left` 开始时，关闭所有尾部未闭合块。
 */
function closeTailBlocks(state: DecayState, left: string): void {
  closeTailBlocksBefore(state, state.nodes.length, left)
}

/**
 * Close trailing end-blocks strictly before `beforeIdx`.
 * 中文：关闭严格位于 `beforeIdx` 之前的尾部未闭合块。
 */
function closeTailBlocksBefore(state: DecayState, beforeIdx: number, left: string): void {
  for (let index = beforeIdx - 1; index >= 0; index -= 1) {
    const node = state.nodes[index]!
    if (node.left === null) continue
    if (node.block && node.right === null) {
      state.nodes[index] = { ...node, right: left }
      // Appends rely on the incremental count; replacements rebuild it after the splice.
      // 中文：append 路径依赖这里的增量计数；replacement 会在 splice 之后全量重建。
      bumpRef(state, left)
    }
    return
  }
}

/**
 * First anchorable handle at or after `fromIdx`, or null at the end.
 * 中文：`fromIdx` 起第一个可锚定句柄；到末尾仍没有则为 null。
 */
function nextAnchorableLeft(nodes: readonly NodeRecord[], fromIdx: number): string | null {
  for (let index = fromIdx; index < nodes.length; index += 1) {
    const left = nodes[index]?.left
    if (left !== undefined && left !== null) return left
  }
  return null
}

/**
 * Build a node record for one surface event.
 * 中文：为一个 surface 事件构造节点记录。
 */
function nodeOf(
  state: DecayState,
  event: SessionEventLike,
  message: MessageLike,
  left: string | null,
  block: boolean,
  right: string | null,
  tier: number,
  appended: boolean,
): NodeRecord {
  const source = isRecord(message.source) ? message.source : {}
  const firstText = message.content.find(block => block.type === 'text')?.text
  const summaryMarker = block && typeof firstText === 'string'
    && firstText.trimStart().startsWith(LEGACY_SUMMARY_ANCHOR_MARKER)
  const summaryText = message.content
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('')
  return {
    seq: event.seq,
    left,
    messageId: message.id,
    role: message.role,
    block,
    right,
    tier,
    createdAtTurn: state.openTurn,
    tokens: estimateMessageTokens(message),
    summaryChars: block ? textLength(message.content) : 0,
    summaryTokens: block ? estimateTextTokens(summaryText) : 0,
    summaryMarker,
    topic: typeof source['topic'] === 'string' ? source['topic'] : null,
    toolCalls: message.content.reduce((count, item) => item.type === 'tool-call' ? count + 1 : count, 0),
    toolResult: message.role === 'tool',
    appended,
  }
}

/**
 * Build a node that projects no model-visible message.
 * 中文：构造一个不投影模型可见消息的节点。
 */
function invisibleNode(state: DecayState, event: SessionEventLike, message: MessageLike, appended: boolean): NodeRecord {
  return nodeOf(state, event, message, null, false, null, 0, appended)
}

/**
 * Count text by density class: ASCII takes about four characters per token,
 * while other scripts take about one token per character.
 * 中文：按密度分类统计文本：ASCII 约 4 字符/token，其他文字约 1 字符/token。
 */
function textDensityOf(text: string): { readonly ascii: number; readonly other: number } {
  let ascii = 0
  let other = 0
  for (const char of text) {
    if (char.charCodeAt(0) < 0x80) ascii += 1
    else other += 1
  }
  return { ascii, other }
}

/**
 * Estimate model-visible tokens of one message with the same language-aware
 * text heuristic used for blocks, summaries, and anchors.
 * 中文：使用与块、精炼记忆和锚点相同的区分语言文本启发式，估算一条消息的模型可见 token 数。
 */
export function estimateMessageTokens(message: MessageLike): number {
  if (message.role === 'system') {
    let ascii = 0
    let other = 0
    let blocks = 0
    for (const block of message.content) {
      const text = block.type === 'text' && typeof block.text === 'string' ? block.text.trim() : JSON.stringify(block)
      if (text.length === 0) continue
      if (blocks > 0) ascii += 2
      const density = textDensityOf(text)
      ascii += density.ascii
      other += density.other
      blocks += 1
    }
    return blocks === 0 ? 0 : Math.ceil(ascii / 4) + other + 4
  }
  return 4 + message.content.reduce((sum, block) => sum + estimateBlockTokens(block), 0)
}

/**
 * Estimate tokens of one content block with the same language-aware text
 * heuristic used for messages, summaries, and anchors.
 * 中文：使用与消息、精炼记忆和锚点相同的区分语言文本启发式，估算一个 content 块的 token 数。
 */
export function estimateBlockTokens(block: ContentBlock): number {
  switch (block.type) {
    case 'text':
    case 'reasoning':
      return estimateTextTokens(typeof block.text === 'string' ? block.text : '') + 4
    case 'tool-call': {
      const name = typeof block.name === 'string' ? block.name : ''
      const args = typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments ?? '')
      return estimateTextTokens(name) + estimateTextTokens(args) + 4
    }
    default:
      return estimateTextTokens(JSON.stringify(block)) + 4
  }
}

/**
 * Estimate tokens of plain text: ASCII prose ≈ 4 chars/token, other scripts ≈ 1 char/token.
 * 中文：估算纯文本 token 数：ASCII 文本约 4 字符/token，其他文字约 1 char/token。
 */
export function estimateTextTokens(text: string): number {
  if (text.length === 0) return 0
  const density = textDensityOf(text)
  return Math.ceil(density.ascii / 4) + density.other
}

/**
 * Sum of visible text characters in a block list.
 * 中文：一个块列表里可见文本字符的总数。
 */
function textLength(content: readonly ContentBlock[]): number {
  return content.reduce((sum, block) => sum + (block.type === 'text' && typeof block.text === 'string' ? block.text.length : 0), 0)
}

/**
 * Record the latest assistant usage snapshot.
 * 中文：记录最新 assistant 的用量快照。
 */
function recordUsage(state: DecayState, event: SessionEventLike): void {
  if (!isRecord(event.data) || !isRecord(event.data['usage'])) return
  const usage = event.data['usage']
  const read = (key: string): number => typeof usage[key] === 'number' ? usage[key] as number : 0
  state.usage = {
    inputTokens: read('inputTokens'),
    cacheReadTokens: read('cacheReadTokens'),
    cacheWriteTokens: read('cacheWriteTokens'),
    outputTokens: read('outputTokens'),
  }
}

/**
 * Turn number of a `turn/*` event.
 * 中文：`turn/*` 事件的回合号。
 */
function turnOf(event: SessionEventLike): number | undefined {
  if (!isRecord(event.data)) return undefined
  return typeof event.data['turn'] === 'number' ? event.data['turn'] as number : undefined
}

/**
 * Step number of a `step/*` event.
 * 中文：`step/*` 事件的步骤号。
 */
function stepOf(event: SessionEventLike): number | undefined {
  if (!isRecord(event.data)) return undefined
  return typeof event.data['step'] === 'number' ? event.data['step'] as number : undefined
}

/**
 * Narrow an unknown value to a plain JSON object.
 * 中文：把 unknown 收窄为普通 JSON 对象。
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
