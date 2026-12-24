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
import type { AnchorKind } from './anchor.js';
import type { ContentBlock, MessageLike, SessionEventLike, SessionLike } from './types.js';
/**
 * One derived message observed at replay time.
 * 中文：重放时观察到的一条派生消息。
 */
export interface ObservedMessage {
    readonly message: MessageLike;
    readonly source: Readonly<Record<string, unknown>>;
}
/**
 * One event that produced a derived message.
 * 中文：产生一条派生消息的事件。
 */
export declare function observedMessageOf(event: SessionEventLike): ObservedMessage | null;
/**
 * Whether a message can carry an anchor without breaking durable replay metadata.
 * 中文：一条消息能否携带锚点而不破坏持久 replay 元数据。
 */
export declare function isAnchorable(message: MessageLike): boolean;
/**
 * One node of the replayed surface.
 * 中文：重放 surface 的一个节点。
 */
export interface NodeRecord {
    readonly seq: number;
    /**
     * Left anchor handle, or null when the node is not model-addressable.
     * 中文：左锚点句柄；节点不可被模型寻址时为 null。
     */
    readonly left: string | null;
    readonly messageId: string | null;
    readonly role: string | null;
    /**
     * Whether this node is a memory block (a `forget` summary or a host
     * compaction checkpoint) rather than ordinary history.
     * 中文：这个节点是否是精炼记忆块（`forget` 摘要或宿主压缩 checkpoint），而不是普通历史。
     */
    readonly block: boolean;
    /**
     * Exclusive right boundary of a block; null while the block reaches the end.
     * 中文：摘要块的排他右边界；摘要块一直延伸到末尾时为 null。
     */
    readonly right: string | null;
    readonly tier: number;
    readonly createdAtTurn: number | null;
    readonly tokens: number;
    readonly summaryChars: number;
    /**
     * Estimated model-visible text tokens of a memory block, using the same
     * language-aware text heuristic as every other local estimate.
     * 中文：精炼记忆块的预计文本 token 数，与其他本地估算共用区分语言的文本启发式。
     */
    readonly summaryTokens: number;
    /**
     * Whether a summary block's durable text already starts with the summary
     * marker. Old summaries without it receive the marker from the decoration.
     * 中文：摘要块的持久正文是否已经以摘要标记开头；没有标记的旧摘要由装饰层补齐。
     */
    readonly summaryMarker?: boolean;
    readonly topic: string | null;
    readonly toolCalls: number;
    readonly toolResult: boolean;
    /**
     * True when the event appended a new surface node (never a replacement).
     * 中文：事件新增了 surface 节点（不是 replacement）时为 true。
     */
    readonly appended: boolean;
}
/**
 * Whether this node may start a compression span: user and assistant messages
 * and context-decay summary blocks do; tool results do not.
 * 中文：这个节点能否作压缩起点：user/assistant 消息和摘要块可以，tool 结果不可以。
 */
export declare function isSelectableNode(node: NodeRecord): boolean;
/**
 * Seqs of the first anchorable appended message in each turn. Only a
 * selectable first message is exposed as the turn's `F#` anchor.
 * 中文：每个回合中第一条可锚定追加消息的 seq；只有可选的首条消息会显示为该回合的 F# 锚点。
 */
export declare function turnFirstAnchorSeqs(state: DecayState): Set<number>;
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
export declare function turnLastAnchorSeqs(state: DecayState): Set<number>;
/**
 * Model-visible anchor kind for one node: `S` for a summary block, `F` for a
 * turn's first selectable message or a completed turn's final message, or null
 * for an internal-only handle.
 * 中文：一个节点的模型可见锚点类型：摘要块为 `S`，回合首条可选消息或已结束回合的末条
 * 消息为 `F`，其余内部句柄为 null。
 */
export declare function visibleAnchorKindOf(node: NodeRecord, turnFirstSeqs: ReadonlySet<number>, turnLastSeqs: ReadonlySet<number>): AnchorKind | null;
/**
 * Provider usage of the latest assistant message.
 * 中文：最新 assistant 消息的 provider 用量。
 */
export interface UsageSnapshot {
    readonly inputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly outputTokens: number;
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
    readonly sessionId?: string;
    /**
     * Number of log events already folded.
     * 中文：已经折叠的日志事件数。
     */
    applied: number;
    /**
     * Number of anchors allocated in this session; recycled allocations count.
     * 中文：本会话已分配锚点的次数；复用回收锚点也计数。
     */
    allocated: number;
    /**
     * Recycled anchors available for reuse, in original issuance order.
     * 中文：可复用的回收锚点，按最初的发放顺序排列。
     */
    free: string[];
    /**
     * Every anchor ever issued in this session, live or recycled.
     * 中文：本会话曾经发放过的所有锚点，包括 live 和已回收的。
     */
    issued: string[];
    /**
     * Pre-generated anchors that have not been issued yet.
     * 中文：已预生成、尚未发放的锚点。
     */
    anchorPool: string[];
    /**
     * Deterministic seed of the anchor pool.
     * 中文：锚点池的确定性种子。
     */
    anchorSeed: string;
    /**
     * Next counter value for the anchor generator.
     * 中文：锚点生成器的下一个计数器值。
     */
    anchorCounter: number;
    /**
     * Live references per anchor: left handles and rendered right boundaries.
     * Plain JSON for projection checkpoints.
     * 中文：每个锚点的 live 引用数：左锚点和渲染出的右边界。用普通 JSON 存储，供
     * projection checkpoint 使用。
     */
    refs: Record<string, number>;
    nodes: NodeRecord[];
    openTurn: number | null;
    /**
     * Turns whose `turn/end` event has been folded. Only a completed turn's last
     * message is allowed to display an `F#` anchor, so replay must remember the
     * close explicitly instead of guessing from the current open turn.
     * 中文：已经折叠过 `turn/end` 事件的回合。只有已结束回合的最后一条消息才允许显示
     * `F#` 锚点，所以重放必须显式记录关闭，而不能只根据当前 openTurn 推断。
     */
    closedTurns: number[];
    step: number;
    /**
     * Seq of the latest `turn/start` event.
     * 中文：最新 `turn/start` 事件的 seq。
     */
    turnStartSeq: number;
    lastReminderTurn: number | null;
    /**
     * Used-token reading shown by the latest reminder in this turn; the panel
     * displays it.
     * 中文：本回合最新提醒展示的已用 token 读数；供面板展示。
     */
    lastReminderTokens: number;
    /**
     * Effective-window ratio recorded by the latest reminder in this turn.
     * 中文：本回合最新提醒记录的有效窗口占比（诊断用）。
     */
    lastReminderRatio: number;
    usage: UsageSnapshot | null;
    blocksCreated: number;
    /**
     * Model responses (assistant/message events) seen in this session so far.
     * 中文：本会话到目前为止看到的模型回复数（assistant/message 事件）。
     */
    assistantRequests: number;
    /**
     * Number of allocations that reused a recycled anchor (diagnostics only).
     * 中文：复用已回收锚点的分配次数（仅诊断用）。
     */
    reusedPositions: number;
}
/**
 * A fresh state before any event is folded.
 * 中文：尚未折叠任何事件时的初始状态。
 */
export declare function createState(sessionId?: string): DecayState;
/**
 * Heap-stable in-memory replay cache keyed by the live Session object.
 * 中文：以 live Session 对象为 key 的堆稳定内存重放缓存。
 */
export declare class StateCache {
    private readonly states;
    /**
     * Fold the session's committed tail into its cached state.
     * 中文：把 session 已提交的尾部事件折叠进缓存状态。
     */
    stateOf(session: SessionLike): DecayState;
}
/**
 * Fold the whole event array (tests and one-shot reconstruction).
 * 中文：折叠整个事件数组（测试和一次性重建用）。
 */
export declare function foldAll(events: readonly SessionEventLike[], sessionId?: string): DecayState;
/**
 * Apply one committed event to the replay state in place.
 * 中文：把一个已提交事件原地应用到重放状态。
 */
export declare function foldEvent(state: DecayState, event: SessionEventLike): void;
/**
 * Estimate model-visible tokens of one message with the same language-aware
 * text heuristic used for blocks, summaries, and anchors.
 * 中文：使用与块、精炼记忆和锚点相同的区分语言文本启发式，估算一条消息的模型可见 token 数。
 */
export declare function estimateMessageTokens(message: MessageLike): number;
/**
 * Estimate tokens of one content block with the same language-aware text
 * heuristic used for messages, summaries, and anchors.
 * 中文：使用与消息、精炼记忆和锚点相同的区分语言文本启发式，估算一个 content 块的 token 数。
 */
export declare function estimateBlockTokens(block: ContentBlock): number;
/**
 * Estimate tokens of plain text: ASCII prose ≈ 4 chars/token, other scripts ≈ 1 char/token.
 * 中文：估算纯文本 token 数：ASCII 文本约 4 字符/token，其他文字约 1 char/token。
 */
export declare function estimateTextTokens(text: string): number;
/**
 * Narrow an unknown value to a plain JSON object.
 * 中文：把 unknown 收窄为普通 JSON 对象。
 */
export declare function isRecord(value: unknown): value is Record<string, unknown>;
