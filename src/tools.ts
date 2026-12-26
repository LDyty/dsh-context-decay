/**
 * Model-facing tool: forget.
 *
 * Every call validates against the replayed surface before writing anything, so
 * a rejected call leaves the Session unchanged and returns one actionable error
 * to the model. Writes reuse the harness's sanitized event vocabulary:
 * `compaction/summary` (shadow price + ledger) immediately followed by the
 * replacement `user/message`.
 *
 * 中文：模型可见工具：forget。
 * 每次调用写任何东西之前都先对重放 surface 校验，因此被拒绝的调用不会改变 Session，
 * 只向模型返回一条可操作的错误。写入复用宿主已消毒的事件词汇：
 * `compaction/summary`（shadow price + ledger）后面紧跟 replacement `user/message`。
 */

import { randomUUID } from 'node:crypto'
import type {
  JsonSchema,
  PluginContextLike,
  SessionLike,
  ToolDefinitionLike,
  ToolRegistryLike,
  ToolRunContextLike,
} from './types.js'
import type { DecayState, NodeRecord } from './state.js'
import {
  allowedCompressionStarts,
  DecayError,
  carrierStartIndex,
  memoryStackMergeRequired,
  MERGED_MEMORY_CHARS_PER_BLOCK,
  oldestMemoryOnlyStarts,
  resolveSpan,
  summaryStackStats,
} from './blocks.js'
import type { CompressionStarts, ResolvedSpan } from './blocks.js'
import { estimateMiss } from './pricing.js'
import type { MissEstimate } from './pricing.js'
import { parseAnchorArgument, stripAnchors } from './anchor.js'
import { stripLeadingSummaryMarker } from './render.js'
import { memoryMergeHint, memoryStartHint } from './prompt.js'
import type { ResolvedConfig } from './config.js'
import type { ReservationSource, WindowSource } from './window.js'
import { windowForSession } from './window.js'

/**
 * Pressure facts shared by the reminder and the panel.
 * 中文：提醒和面板共享的压力事实。
 */
export interface PressureReading {
  readonly tokens: number
  /**
   * Effective denominator: total window minus the output reservation.
   * 中文：有效分母：总窗口减去输出预留。
   */
  readonly window: number
  readonly ratio: number
  readonly totalWindow: number
  readonly reservedOutput: number
  readonly windowSource: WindowSource
  readonly reservationSource: ReservationSource
  /**
   * Where the token count came from: the patched meter, provider usage, or the local estimate.
   * 中文：token 数的来源：打过补丁的 meter、provider 用量，或本地估算。
   */
  readonly source: 'meter' | 'usage' | 'estimate'
}

/**
 * Runtime dependencies of the tool set.
 * 中文：工具集的运行时依赖。
 */
export interface ToolDeps {
  readonly config: ResolvedConfig
  readonly stateOf: (session: SessionLike) => DecayState
  /**
   * Optional human-readable session name for diagnostics.
   * 中文：诊断用的可选会话名称。
   */
  readonly label?: (session: SessionLike) => string
  readonly log: (line: string) => void
}

/**
 * Per-span outcome reported to the model.
 * 中文：向模型汇报的每个 span 结果。
 */
interface AppliedForget {
  readonly from: string
  readonly to: string | null
  readonly memoryChars: number
  readonly shadowedMessages: number
  readonly shadowedTokens: number
}

/**
 * Failed compression attempts at the current turn start.
 * 中文：当前回合开始时失败的压缩尝试。
 */
interface ForgetRetry {
  readonly turnStartSeq: number
  readonly attempts: number
}

const OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    '成功': { type: 'boolean' },
    '遗忘': { type: 'object' },
    '估算': { type: 'object' },
  },
  additionalProperties: true,
}

/**
 * Register the context-decay tool on the global tool registry.
 * 中文：把 context-decay 的工具注册到全局 tool registry。
 */
export function registerTools(ctx: PluginContextLike, deps: ToolDeps): void {
  const tools = ctx.get('tools') as ToolRegistryLike | undefined
  if (tools === undefined) throw new Error('context-forgetting：tools 服务不可用')
  const definition = forgetTool(deps)
  ctx.effect(() => tools.register(definition))
}

/**
 * Build the `forget` tool.
 * 中文：构造 `forget` 工具。
 */
function forgetTool(deps: ToolDeps): ToolDefinitionLike {
  const retries = new WeakMap<object, ForgetRetry>()
  return {
    name: 'forget',
    description: '遗忘从 from 锚点到另一个锚点的历史，留下精炼后的记忆。',
    parameters: {
      type: 'object',
      properties: {
        from: {
          type: 'string',
          description: '必须是允许作起点的锚点（S# 或 F#）；例如 “⟦S#a8c5⟧”；也接受 “S#a8c5” 或 “a8c5”。具体可选范围以运行时提醒为准。',
        },
        'distilled-memory': {
          type: 'string',
          description: '遗忘后留下的精炼记忆。这是 JSON 字符串：优先使用单引号或中文引号；需要双引号时进行转义。',
        },
        topic: {
          type: 'string',
          description: '可选短主题。',
        },
      },
      required: ['from', 'distilled-memory'],
      additionalProperties: false,
    },
    output: { schema: OUTPUT_SCHEMA, render: renderJson },
    execute: async (args, exec) => executeForget(args, exec, deps, retries),
  }
}

/**
 * Execute one `forget` call, allowing a retry after a failed attempt at turn start.
 * 中文：执行一次 `forget` 调用；回合开始时的失败允许在同一回合内重试。
 */
async function executeForget(
  args: unknown,
  exec: ToolRunContextLike,
  deps: ToolDeps,
  retries: WeakMap<object, ForgetRetry>,
): Promise<unknown> {
  const session = requireSession(exec, 'forget')
  const state = deps.stateOf(session)
  const retry = retryStateOf(session, state, retries)
  const atStart = isTurnStart(state, retry)
  let wrote = false
  try {
    const result = await executeForgetInner(args, exec, deps, retries, () => {
      wrote = true
    })
    retries.delete(session)
    return result
  } catch (error) {
    if (wrote) {
      // A failed write may have left partial state; do not invite a retry.
      // 中文：写入失败可能留下部分状态，不再允许重试。
      retries.delete(session)
    } else if (atStart) {
      recordForgetFailure(session, state, retries)
    }
    throw error
  }
}

/**
 * One forgetting attempt; the retry wrapper above owns failure tracking.
 * 中文：一次遗忘尝试；上层的重试包装负责失败记录。
 */
async function executeForgetInner(
  args: unknown,
  exec: ToolRunContextLike,
  deps: ToolDeps,
  retries: WeakMap<object, ForgetRetry>,
  markWrite: () => void,
): Promise<unknown> {
  const session = requireSession(exec, 'forget')
  const record = asRecord(args, 'forget')
  if (record['spans'] !== undefined || record['to'] !== undefined) {
    throw new DecayError('forget：只接受 from、distilled-memory、topic；不再支持 spans 或 to。')
  }
  const state = deps.stateOf(session)
  const window = windowForSession(session, deps.config)
  const mergeRequired = memoryStackMergeRequired(state, window.effective)
  const stack = summaryStackStats(state)
  const starts = allowedCompressionStarts(state)
  const limit = mergeRequired
    ? { chars: stack.count * MERGED_MEMORY_CHARS_PER_BLOCK, count: stack.count }
    : null
  const request = parseRequest(record, deps.config, limit)
  const allowedStarts = mergeRequired ? oldestMemoryOnlyStarts(starts) : starts
  const span = resolveSpan(state, request.from, allowedStarts)
  assertTurnStart(state, retryStateOf(session, state, retries))
  assertAllowedStart(allowedStarts, span.from, mergeRequired)
  const estimate = estimateMiss(state, [span], [request.memory])
  assertCostGuards(deps.config, estimate)
  markWrite()
  const applied = applyForget(session, state, span, request, deps)
  const result = {
    '成功': true,
    '遗忘': {
      '起点锚点': applied.from,
      '终点锚点': applied.to,
      '精炼记忆字符数': applied.memoryChars,
      '遗忘消息数': applied.shadowedMessages,
      '遗忘token数': applied.shadowedTokens,
    },
    '估算': {
      '精炼记忆token数': estimate.summaryTokens,
      '保留消息数': estimate.keptTailMessages,
      '保留token数': estimate.keptTailTokens,
      '锚点token数': estimate.anchorTokens,
      '首次请求miss': estimate.oneTimeMissTokens,
      '回本次数': estimate.paybackRequests,
    },
  }
  // Fold the just-appended transaction so the logged free count is current.
  // 中文：把刚追加的事务也折叠进来，让日志里的 free 计数是最新的。
  const after = deps.stateOf(session)
  deps.log(
    `[${deps.label?.(session) ?? '未命名会话'}] 遗忘：遮蔽 ${estimate.shadowedTokens} tokens，精炼记忆 ${estimate.summaryTokens}，`
    + `保留 tail ${estimate.keptTailTokens}，一次性 miss ~${estimate.oneTimeMissTokens}，`
    + `free ${after.free.length}（复用 ${after.reusedPositions}）`,
  )
  return result
}

/**
 * Number of tool invocations tolerated at a turn start for `forget`.
 * The model-facing rule still asks for the first invocation; this grace window
 * is an execution fallback, not an advertised rule.
 * 中文：回合开始时容忍的 forget 工具调用次数。模型可见规则仍只要求第一次调用；
 * 这个窗口是执行兜底，不对外宣传。
 */
const TURN_START_TOOL_GRACE = 3

/**
 * Whether this call is still eligible under the turn-start execution rule.
 *
 * The model-facing rule still names only the first tool call, but execution
 * tolerates the first three tool invocations of a turn as a fallback. A retry
 * after failed compression attempts remains allowed past that window when the
 * turn contains only those attempts.
 *
 * 中文：这次调用是否仍符合回合开始处的执行规则。
 * 模型可见规则仍只写第一次工具调用；执行上容忍每回合前三次工具调用作为兜底。
 * 回合开始处失败的压缩尝试仍可在当前回合仅包含这些尝试时继续重试。
 */
function isTurnStart(state: DecayState, retry?: ForgetRetry): boolean {
  const currentStart = carrierStartIndex(state)
  const current = state.nodes.slice(currentStart)
  const priorToolResults = current.filter(node => node.toolResult).length
  const assistantOutputs = current.filter(node => node.appended && node.role === 'assistant').length
  const toolCalls = current.reduce((count, node) => count + node.toolCalls, 0)
  if (retry !== undefined
    && priorToolResults === retry.attempts
    && assistantOutputs === retry.attempts + 1) {
    return true
  }
  return toolCalls <= TURN_START_TOOL_GRACE && assistantOutputs <= priorToolResults + 1
}

/**
 * Remember one failed forgetting attempt for the current turn.
 * 中文：记录当前回合的一次遗忘失败尝试。
 */
function recordForgetFailure(session: SessionLike, state: DecayState, retries: WeakMap<object, ForgetRetry>): void {
  const retry = retryStateOf(session, state, retries)
  retries.set(session, {
    turnStartSeq: state.turnStartSeq,
    attempts: (retry?.attempts ?? 0) + 1,
  })
}

/**
 * Look up failed attempts only when they belong to the current turn.
 * 中文：只取属于当前回合的失败尝试记录。
 */
function retryStateOf(
  session: SessionLike,
  state: DecayState,
  retries: WeakMap<object, ForgetRetry>,
): ForgetRetry | undefined {
  const retry = retries.get(session)
  return retry !== undefined && retry.turnStartSeq === state.turnStartSeq ? retry : undefined
}

/**
 * Compression is accepted within the first three tool invocations of a turn.
 *
 * The model still sees the first-call wording. Execution tolerates the first
 * three tool calls as a fallback so a missed first opportunity does not lock
 * the turn; a failed compression attempt at turn start can still be retried
 * after that window when the turn contains only those attempts. The current
 * turn itself remains protected by the fold boundary.
 *
 * 中文：每回合前三次工具调用内接受压缩。模型仍看到“第一次”口径；执行上把这三次
 * 作为兜底，错过第一次后本回合仍可遗忘。回合开始处的失败尝试在回合仅包含这些尝试时
 * 仍可继续重试；当前回合本身始终由折叠边界保护。
 */
function assertTurnStart(state: DecayState, retry?: ForgetRetry): void {
  if (isTurnStart(state, retry)) return
  throw new DecayError(
    'forget：遗忘只在每个新回合开始时进行。当前回合已经产生过工具结果或多次 assistant 输出，请在下一回合开始再遗忘。',
  )
}

/**
 * Enforce the summary-stack rule: `from` is either a live summary block's left
 * anchor or the first selectable anchor after the last summary (the first
 * selectable anchor when no summary exists).
 * 中文：执行摘要堆栈规则：`from` 只能是存活摘要块的左锚点，或最后一个摘要后的第一个
 * 可选锚点（没有摘要时就是第一个可选锚点）。
 */
function assertAllowedStart(starts: CompressionStarts, from: string, mergeRequired: boolean): void {
  if (mergeRequired) {
    const oldest = starts.summaries[0]
    if (oldest !== undefined && from === oldest) return
    throw new DecayError(oldest === undefined
      ? 'forget：当前没有可合并的精炼记忆锚点。'
      : `forget：${memoryMergeHint(oldest)}`)
  }
  if (from === starts.afterLast || starts.summaries.includes(from)) return
  const hint = memoryStartHint(starts.summaries.length, starts.afterLast)
  throw new DecayError(hint === null
    ? 'forget：当前没有可作起点的锚点。'
    : `forget：from${hint}。`)
}

/**
 * Enforce the optional cost guards before anything is appended.
 *
 * Rejection explains the measured cost and the actionable alternatives; both
 * guards are off by default because the right threshold is deployment-specific.
 *
 * 中文：在追加任何内容之前执行可选的成本保护。
 * 拒绝时解释实测成本和可操作的替代方案；两个保护默认都关闭，因为合适的阈值取决于
 * 部署环境。
 */
function assertCostGuards(config: ResolvedConfig, estimate: MissEstimate): void {
  const suggestions = '建议：把 from 往前移到更早的锚点、遗忘更多已消费内容、'
    + '或把精炼记忆写得更短。'
  if (config.maxMissTokens !== null && estimate.oneTimeMissTokens > config.maxMissTokens) {
    throw new DecayError(
      `forget：被 miss guard 拒绝：这次遗忘后的首次请求预计 miss 约 ${estimate.oneTimeMissTokens} tokens`
      + `（上限 ${config.maxMissTokens}；精炼记忆 ${estimate.summaryTokens}，保留 tail ${estimate.keptTailTokens}，`
      + `锚点 ${estimate.anchorTokens}）。${suggestions}`,
    )
  }
  if (config.maxPaybackRequests === null) return
  if (estimate.paybackRequests === null) {
    throw new DecayError(
      'forget：被 payback guard 拒绝：精炼记忆不比被遗忘内容小，这次遗忘永远无法回本'
      + `其约 ${estimate.oneTimeMissTokens} tokens 的首次请求 miss（上限 ${config.maxPaybackRequests} 次请求）。`
      + '请遗忘更多内容，或写更短的精炼记忆。',
    )
  }
  if (estimate.paybackRequests > config.maxPaybackRequests) {
    throw new DecayError(
      `forget：被 payback guard 拒绝：这次遗忘约需 ${estimate.paybackRequests} 次请求才能回本`
      + `其约 ${estimate.oneTimeMissTokens} tokens 的首次请求 miss（上限 ${config.maxPaybackRequests}）。${suggestions}`,
    )
  }
}

/**
 * One parsed forgetting request.
 * 中文：一条已解析的遗忘请求。
 */
interface ForgetRequest {
  readonly from: string
  readonly memory: string
  readonly topic: string | null
}

/**
 * Character limit facts for a forced memory-stack merge.
 * 中文：强制合并记忆栈时本次调用的字符上限信息。
 */
interface MergeLimit {
  readonly chars: number
  readonly count: number
}

/**
 * Parse and validate one forgetting request.
 * 中文：解析并校验一条遗忘请求。
 */
function parseRequest(
  record: Record<string, unknown>,
  config: ResolvedConfig,
  mergeLimit: MergeLimit | null,
): ForgetRequest {
  const from = parseAnchorArgument(record['from'])
  const memory = record['distilled-memory']
  const topic = record['topic']
  if (from === null) {
    throw new DecayError(
      'forget：from 必须是类似 “⟦S#a8c5⟧” 或 “⟦F#a8c5⟧” 的允许起点锚点（也接受去掉括号或类型前缀的写法）',
    )
  }
  if (typeof memory !== 'string') {
    throw new DecayError('forget：distilled-memory 必须是字符串')
  }
  if (topic !== undefined && typeof topic !== 'string') {
    throw new DecayError('forget：topic 存在时必须是字符串')
  }
  // Anchors are presentation, never summary content.
  // 中文：锚点只是展示，永远不能进入摘要内容。
  const stripped = stripLeadingSummaryMarker(stripAnchors(memory))
  if (stripped.length < config.minMemoryChars) {
    throw new DecayError(
      `forget：distilled-memory 至少要有 ${config.minMemoryChars} 个字符（当前 ${stripped.length}）`,
    )
  }
  if (mergeLimit !== null) {
    if (stripped.length > mergeLimit.chars) {
      throw new DecayError(
        `forget：distilled-memory 共 ${stripped.length} 字符，超过本次上限 ${mergeLimit.chars} 字符`
        + `（合并前有 ${mergeLimit.count} 个精炼记忆块，${mergeLimit.count} × ${MERGED_MEMORY_CHARS_PER_BLOCK} 字符）。`
        + `本次遗忘没有生效，请收束到 ${mergeLimit.chars} 字符以内再试。`,
      )
    }
  } else if (stripped.length > config.maxMemoryChars) {
    throw new DecayError(
      `forget：distilled-memory 有 ${stripped.length} 个字符；上限是 ${config.maxMemoryChars}`,
    )
  }
  return {
    from,
    memory: stripped,
    topic: typeof topic === 'string' && topic.trim().length > 0 ? topic.trim() : null,
  }
}

/**
 * Append one forget transaction and return its model-facing outcome.
 * 中文：追加一次遗忘事务，并返回其模型可见结果。
 */
function applyForget(
  session: SessionLike,
  state: DecayState,
  span: ResolvedSpan,
  request: ForgetRequest,
  deps: ToolDeps,
): AppliedForget {
  const first = span.shadowed[0]
  const last = span.shadowed[span.shadowed.length - 1]
  if (first === undefined || last === undefined) throw new DecayError('forget：解析出的 span 为空')
  const storedMemory = request.memory
  const shadowedSeqs = span.shadowed.map(node => node.seq)
  const tier = blockTierOf(span.shadowed)
  const context = session.requestContext?.()
  const ledger = {
    v: 1,
    kind: 'context-decay',
    mode: 'compress',
    from: span.from,
    to: span.to,
    tier,
    chars: request.memory.length,
    topic: request.topic,
    shadowedTokens: span.shadowedTokens,
  }
  // The session-format reader requires every `compaction/summary` to sit
  // inside one open start/end bracket whose owner turn is the current turn.
  // 中文：session-format reader 要求每个 `compaction/summary` 都位于一对已打开的
  // start/end 括号内，且所属 turn 是当前 turn。
  const compactionId = randomUUID()
  const turn = state.openTurn
  session.append('compaction/start', { compactionId, turn })
  const summaryEvent = session.append('compaction/summary', {
    compactionId,
    summary: [{ type: 'text', text: storedMemory }],
    shadowedRange: { start: first.seq, end: last.seq },
    shadowedSeqs,
    shadowedTokenCount: span.shadowedTokens,
    provider: context?.provider ?? 'context-decay',
    model: context?.model ?? 'model-authored',
    rawOutput: [{ type: 'text', text: JSON.stringify(ledger) }],
  })
  const message = {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: storedMemory }],
    source: {
      kind: 'context-decay',
      plugin: 'context-forgetting',
      form: 'summary',
      ...request.topic === null ? {} : { topic: request.topic },
    },
  }
  session.append('user/message', message, {
    surfaceOp: { op: 'replace', startSeq: first.seq, endSeq: last.seq },
    sourceEventSeqs: [summaryEvent.seq, ...shadowedSeqs],
  })
  session.append('compaction/end', { compactionId, turn })
  return {
    from: span.from,
    to: span.to,
    memoryChars: request.memory.length,
    shadowedMessages: span.shadowed.length,
    shadowedTokens: span.shadowedTokens,
  }
}

/**
 * Tier of a summary block produced over the given shadowed nodes.
 * 中文：由给定被遮蔽节点生成的摘要块的层级。
 */
function blockTierOf(shadowed: readonly NodeRecord[]): number {
  const only = shadowed.length === 1 ? shadowed[0] : undefined
  if (only !== undefined && only.block) return only.tier + 1
  return shadowed.reduce((max, node) => node.block ? Math.max(max, node.tier) : max, 0) + 1
}

/**
 * Require an agent session for a tool call.
 * 中文：要求工具调用必须有 agent session。
 */
function requireSession(exec: ToolRunContextLike, tool: string): SessionLike {
  const session = exec.agent?.session
  if (session === undefined) throw new DecayError(`${tool}：本次工具调用没有可用的 agent session`)
  return session
}

/**
 * Narrow tool arguments to a JSON object.
 * 中文：把工具参数收窄为 JSON 对象。
 */
function asRecord(value: unknown, subject: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DecayError(`${subject}：参数必须是 JSON 对象`)
  }
  return value as Record<string, unknown>
}

/**
 * Render a canonical tool value as one compact text block.
 * 中文：把一个规范工具值渲染成一个紧凑 text 块。
 */
function renderJson(_args: unknown, value: unknown): readonly { type: string; text: string }[] {
  return [{ type: 'text', text: JSON.stringify(value) }]
}
