import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  FakeSession,
  compressRange,
  fakePluginContext,
  foldSession,
  longConversation,
  memoryStackedSession,
} from './helpers.mjs'
import {
  StateCache,
  observedMessageOf,
  turnFirstAnchorSeqs,
  turnLastAnchorSeqs,
} from '../lib/state.js'
import { resolveConfig } from '../lib/config.js'
import { registerTools } from '../lib/tools.js'
import { formatAnchor } from '../lib/anchor.js'
import { allowedCompressionStarts, memoryStackMergeRequired, summaryStackStats } from '../lib/blocks.js'
import { anchorDecorations, applyDecoration } from '../lib/render.js'

function harness(session, overrides = {}) {
  const ctx = fakePluginContext()
  const cache = new StateCache()
  const config = resolveConfig({ minMemoryChars: 20, maxMemoryChars: 10_000, ...overrides })
  registerTools(ctx, {
    config,
    stateOf: subject => cache.stateOf(subject),
    log: () => {},
  })
  const tools = Object.fromEntries(ctx.registered.map(definition => [definition.name, definition]))
  const exec = { agent: { session }, signal: new AbortController().signal }
  return { tools, call: (name, args) => tools[name].execute(args, exec), ctx, cache, config }
}

function anchorsOf(session) {
  return foldSession(session).nodes.filter(node => node.left !== null).map(node => node.left)
}

function render(session) {
  const state = foldSession(session)
  const messages = []
  for (const seq of session.surface.nodes) {
    const observed = observedMessageOf(session.snapshotEvents()[seq])
    if (observed === null) continue
    const message = observed.message
    if (message.role === 'system' || message.role === 'developer') continue
    if (message.role === 'assistant' && message.content.length === 0) continue
    messages.push(message)
  }
  const decorations = anchorDecorations(state, messages)
  return messages.map((message, index) => {
    const decorated = applyDecoration(message, decorations[index])
    return decorated.content.filter(block => block.type === 'text').map(block => block.text).join('')
  })
}

test('compress accepts a bare anchor and keeps drop unregistered', async () => {
  const session = longConversation(2)
  const harnessed = harness(session)
  assert.equal(harnessed.tools.drop, undefined)
  const anchors = anchorsOf(session)
  const compressed = await harnessed.call('forget', {
    from: `#${anchors[0]}`,
    'distilled-memory': 'The first exchange was summarized with a bare anchor argument.',
  })
  assert.equal(compressed.成功, true)
  assert.equal(compressed.遗忘.起点锚点, anchors[0])
  assert.equal(compressed.遗忘.终点锚点, anchors.at(-1))
})

test('compress folds from the requested anchor to the safe end and reports one pair', async () => {
  const session = longConversation(2)
  const harnessed = harness(session)
  const anchors = anchorsOf(session)
  const result = await harnessed.call('forget', {
    from: anchors[0],
    'distilled-memory': 'The first exchange asked about the context and was answered.',
    topic: 'setup',
  })
  assert.equal(result.成功, true)
  assert.equal(result.遗忘.起点锚点, anchors[0])
  assert.equal(result.遗忘.终点锚点, anchors.at(-1))
  assert.equal(result.遗忘.tier, undefined)
  assert.ok(result.估算.首次请求miss > 0)

  const state = foldSession(session)
  const blocks = state.nodes.filter(node => node.block)
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].left, anchors[0])
  assert.equal(blocks[0].right, anchors.at(-1))
  assert.equal(blocks[0].tier, 1)
  assert.equal(blocks[0].topic, 'setup')
  assert.ok(state.free.includes(anchors[1]))

  const events = session.snapshotEvents()
  const summaryIndex = events.findIndex(event => event.type === 'compaction/summary')
  assert.equal(events[summaryIndex - 1].type, 'compaction/start')
  assert.equal(events[summaryIndex + 2].type, 'compaction/end')
  const start = events[summaryIndex - 1]
  const end = events[summaryIndex + 2]
  assert.equal(start.data.compactionId, events[summaryIndex].data.compactionId)
  assert.equal(end.data.compactionId, events[summaryIndex].data.compactionId)
  const summaryEvent = events[summaryIndex]
  const ledger = JSON.parse(summaryEvent.data.rawOutput[0].text)
  assert.equal(ledger.kind, 'context-decay')
  assert.equal(ledger.from, anchors[0])
  assert.equal(ledger.to, anchors.at(-1))

  const replacement = events.find(event => event.type === 'user/message' && event.surfaceOp !== 'append')
  assert.deepEqual(replacement.surfaceOp, {
    op: 'replace',
    startSeq: summaryEvent.data.shadowedRange.start,
    endSeq: summaryEvent.data.shadowedRange.end,
  })
  for (const seq of summaryEvent.data.shadowedSeqs) assert.ok(replacement.sourceEventSeqs.includes(seq))
  assert.ok(replacement.sourceEventSeqs.includes(summaryEvent.seq))
  assert.equal(replacement.data.source.form, 'summary')
  assert.equal(replacement.data.source.plugin, 'context-forgetting')
})

test('forgetting recycles the inclusive F# end anchor and keeps the current turn first F', async () => {
  const session = longConversation(2)
  const harnessed = harness(session)
  let state = foldSession(session)
  const firstSeqs = turnFirstAnchorSeqs(state)
  const lastSeqs = turnLastAnchorSeqs(state)
  const currentFirst = state.nodes.find(node => firstSeqs.has(node.seq)
    && node.appended
    && node.createdAtTurn === state.openTurn)
  const previousEnd = state.nodes.find(node => lastSeqs.has(node.seq) && node.createdAtTurn === 2)
  assert.ok(currentFirst !== undefined && currentFirst.left !== null)
  assert.ok(previousEnd !== undefined && previousEnd.left !== null)
  const currentFirstLeft = currentFirst.left
  const previousEndLeft = previousEnd.left
  const starts = anchorsOf(session)

  const result = await harnessed.call('forget', {
    from: starts[0],
    'distilled-memory': 'The consumed history was folded while the current turn stayed protected.',
  })
  assert.equal(result.成功, true)
  assert.equal(result.遗忘.终点锚点, currentFirstLeft)

  state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.ok(block !== undefined && block.block && block.left !== null)
  assert.equal(block.left, starts[0])
  assert.equal(block.right, currentFirstLeft)
  assert.ok(state.free.includes(previousEndLeft))
  assert.equal(state.refs[previousEndLeft], undefined)
  assert.ok(!state.nodes.some(node => node.left === previousEndLeft))
  assert.ok(state.nodes.some(node => node.left === currentFirstLeft))
  assert.ok(state.refs[currentFirstLeft] >= 2, 'current turn first F is the next visible left and the block right boundary')
})

test('an inclusive end F# survives as the new memory anchor when it is also the chosen from', async () => {
  const session = new FakeSession()
  session.turnStart()
  const only = session.user('only old message')
  session.endTurn()
  session.turnStart()
  const current = session.user('current question')
  const harnessed = harness(session)
  let state = foldSession(session)
  const onlyNode = state.nodes.find(node => node.messageId === only.id)
  const currentNode = state.nodes.find(node => node.messageId === current.id)
  assert.ok(onlyNode !== undefined && onlyNode.left !== null)
  assert.ok(currentNode !== undefined && currentNode.left !== null)
  assert.ok(turnLastAnchorSeqs(state).has(onlyNode.seq))

  const result = await harnessed.call('forget', {
    from: onlyNode.left,
    'distilled-memory': 'The single old message became the first memory anchor of the session.',
  })
  assert.equal(result.成功, true)
  state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.ok(block !== undefined && block.block && block.left !== null)
  assert.equal(block.left, onlyNode.left)
  assert.equal(block.right, currentNode.left)
  assert.ok(!state.free.includes(onlyNode.left))
  assert.equal(state.refs[onlyNode.left], 1)
  assert.ok(state.nodes.some(node => node.left === onlyNode.left))
})

test('memory-only history recycles the final S# endpoint and keeps the current turn first F', async () => {
  const session = new FakeSession({ contextWindow: 60_000 })
  session.turnStart()
  session.user('old question one')
  session.assistant({ text: 'old answer one' })
  session.endTurn()
  session.turnStart()
  session.user('old question two')
  session.assistant({ text: 'old answer two' })
  session.endTurn()
  const oldNodes = foldSession(session).nodes.filter(node => node.left !== null && !node.block)
  assert.equal(oldNodes.length, 4)
  compressRange(session, oldNodes[0].seq, oldNodes[1].seq, 'First old memory block with enough detail to survive.')
  compressRange(session, oldNodes[2].seq, oldNodes[3].seq, 'Second old memory block with enough detail to survive.')
  session.turnStart()
  session.stepStart()
  session.user('current question')
  const harnessed = harness(session)
  let state = foldSession(session)
  const blocks = state.nodes.filter(node => node.block)
  assert.equal(blocks.length, 2)
  const firstBlock = blocks[0]
  const lastBlock = blocks[1]
  assert.ok(firstBlock !== undefined && firstBlock.left !== null)
  assert.ok(lastBlock !== undefined && lastBlock.left !== null)
  assert.equal(firstBlock.right, lastBlock.left)
  assert.equal(lastBlock.right, anchorsOf(session).at(-1), 'last memory block reaches the current turn first F')
  const currentFirstLeft = lastBlock.right
  assert.ok(currentFirstLeft !== null)
  const firstBlockLeft = firstBlock.left
  const lastBlockLeft = lastBlock.left

  const result = await harnessed.call('forget', {
    from: firstBlockLeft,
    'distilled-memory': 'Both old memory blocks were folded into one more distilled memory.',
  })
  assert.equal(result.成功, true)
  state = foldSession(session)
  const merged = state.nodes.filter(node => node.block)
  assert.equal(merged.length, 1)
  assert.equal(merged[0].left, firstBlockLeft)
  assert.equal(merged[0].right, currentFirstLeft)
  assert.ok(state.free.includes(lastBlockLeft))
  assert.equal(state.refs[lastBlockLeft], undefined)
  assert.ok(!state.nodes.some(node => node.left === lastBlockLeft))
  assert.ok(state.nodes.some(node => node.left === currentFirstLeft))
})

test('re-compressing the summary block increments the tier', async () => {
  const session = longConversation(2)
  const harnessed = harness(session)
  const anchors = anchorsOf(session)
  await harnessed.call('forget', {
    from: anchors[0],
    'distilled-memory': 'First summary of the oldest exchange with enough detail.',
  })
  const block = foldSession(session).nodes.find(node => node.block)
  const second = await harnessed.call('forget', {
    from: block.left,
    'distilled-memory': 'Shorter second summary of the same exchange.',
  })
  assert.equal(second.遗忘.tier, undefined)
  const state = foldSession(session)
  assert.equal(state.nodes.filter(node => node.block).length, 1)
  assert.equal(state.nodes.find(node => node.block).tier, 2)
})

test('summaries drop legacy markers and anchor text while keeping the requested topic', async () => {
  const session = longConversation(2)
  const harnessed = harness(session)
  const anchors = anchorsOf(session)
  const result = await harnessed.call('forget', {
    from: anchors[0],
    'distilled-memory': `【摘要锚点】\nSee ${formatAnchor(anchors.at(-1), 'F')} and [#3] for details; the first exchange is summarized here anyway.`,
    topic: 'history',
  })
  assert.equal(result.成功, true)
  const texts = render(session)
  assert.match(texts[0], /^⟦S#[a-z0-9]{4}⟧ See /)
  assert.doesNotMatch(texts[0], /【摘要锚点】/)
  assert.doesNotMatch(texts[0], new RegExp(formatAnchor(anchors.at(-1), 'F')))
  assert.match(texts[0], /\[#3\]/)
  const replacement = session.snapshotEvents()
    .find(event => event.type === 'user/message' && event.surfaceOp?.op === 'replace')
  assert.ok(replacement !== undefined)
  const storedText = replacement.data.content.map(block => block.text ?? '').join('')
  assert.match(storedText, /^See /)
  assert.doesNotMatch(storedText, /【摘要锚点】/)
  const state = foldSession(session)
  assert.equal(state.nodes.find(node => node.block).topic, 'history')
})

test('compress rejects unknown or missing anchors and the removed spans/to shape', async () => {
  const session = longConversation(1)
  const harnessed = harness(session)
  const anchors = anchorsOf(session)
  await assert.rejects(
    harnessed.call('forget', { from: 'zzzz', 'distilled-memory': 'x'.repeat(40) }),
    /找不到锚点/,
  )
  await assert.rejects(
    harnessed.call('forget', { from: anchors[0], to: anchors[2], 'distilled-memory': 'x'.repeat(40) }),
    /只接受 from/,
  )
  await assert.rejects(
    harnessed.call('forget', { spans: [{ from: anchors[0], 'distilled-memory': 'x'.repeat(40) }] }),
    /只接受 from/,
  )
  await assert.rejects(
    harnessed.call('forget', { 'distilled-memory': 'x'.repeat(40) }),
    /from 必须是/,
  )
})

test('compress rejects a from anchor inside the protected current turn', async () => {
  const session = longConversation(1)
  session.assistant({ text: 'working inside the protected turn' })
  const harnessed = harness(session)
  const current = anchorsOf(session).at(-1)
  await assert.rejects(
    harnessed.call('forget', { from: current, 'distilled-memory': 'x'.repeat(40) }),
    /当前轮开始前没有可遗忘历史/,
  )
})

test('compress rejects a from anchor that splits an assistant tool-call group', async () => {
  const session = new FakeSession()
  session.turnStart()
  session.user('please read the file')
  session.assistant({ toolCalls: [{ id: 'call-1', name: 'read' }] })
  session.toolResult('call-1', 'file contents')
  session.assistant({ text: 'the file says hello' })
  session.endTurn()
  session.turnStart()
  session.user('next question')
  const harnessed = harness(session)
  const anchors = anchorsOf(session)
  const before = session.snapshotEvents().length
  await assert.rejects(
    harnessed.call('forget', {
      from: anchors[1],
      'distilled-memory': 'The file was read and reported hello in the first exchange.',
    }),
    (error) => {
      assert.match(error.message, new RegExp(`#${anchors[1]}`))
      assert.match(error.message, /tool 结果锚点/)
      assert.match(error.message, /前一个可作起点的锚点/)
      assert.match(error.message, new RegExp(formatAnchor(anchors[0], 'F')))
      assert.doesNotMatch(error.message, new RegExp(formatAnchor(anchors[2], 'F')))
      assert.ok(error.message.length < 200, `error should stay short: ${error.message}`)
      return true
    },
  )
  assert.equal(session.snapshotEvents().length, before)
  assert.equal(session.snapshotEvents().filter(event => event.type === 'compaction/summary').length, 0)
})

test('compress stops before an unanchored current-turn prefix', async () => {
  const session = new FakeSession()
  session.turnStart()
  session.system('You are a test agent.')
  session.user('previous question')
  session.assistant({ text: 'previous answer' })
  session.endTurn()
  session.turnStart()
  session.system('runtime context for the protected turn')
  session.user('current question')

  const harnessed = harness(session)
  const anchors = anchorsOf(session)
  const result = await harnessed.call('forget', {
    from: anchors[0],
    'distilled-memory': 'The previous exchange was summarized before the protected current turn.',
  })
  assert.equal(result.成功, true)
  assert.equal(result.遗忘.终点锚点, anchors[2])
  assert.equal(result.遗忘.遗忘消息数, 2)

  const state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.ok(block)
  assert.equal(block.left, anchors[0])
  assert.equal(block.right, anchors[2])
  assert.deepEqual(anchorsOf(session), [block.left, block.right])
})

test('compress rejects a later from anchor before any summary exists', async () => {
  const session = longConversation(2)
  const anchors = anchorsOf(session)
  const harnessed = harness(session)
  await assert.rejects(
    harnessed.call('forget', {
      from: anchors[2],
      'distilled-memory': 'A suffix compression that starts at a later anchor.',
    }),
    (error) => {
      assert.match(error.message, /from只能选择/)
      assert.match(error.message, new RegExp(formatAnchor(anchors[0], 'F')))
      assert.doesNotMatch(error.message, /摘要锚点/)
      return true
    },
  )
  assert.equal(session.snapshotEvents().filter(event => event.type === 'compaction/summary').length, 0)
})

test('summary stack accepts summary anchors and the start after the last summary', async () => {
  const session = longConversation(2)
  const anchors = anchorsOf(session)
  const harnessed = harness(session)
  await harnessed.call('forget', {
    from: anchors[0],
    'distilled-memory': 'First summary at the base of the stack.',
  })
  session.toolResult('call-compress', 'compressed')
  session.assistant({ text: 'after the first compression' })
  session.endTurn()
  session.turnStart()
  session.stepStart()
  session.user('second question')
  session.assistant({ toolCalls: [{ id: 'call-compress-2', name: 'forget' }] })

  const beforeSecond = foldSession(session)
  const firstBlock = beforeSecond.nodes.find(node => node.block)
  assert.ok(firstBlock !== undefined && firstBlock.left !== null)
  const blockIndex = beforeSecond.nodes.indexOf(firstBlock)
  const nextNode = beforeSecond.nodes.slice(blockIndex + 1).find(node => node.left !== null)
  assert.ok(nextNode !== undefined && nextNode.left !== null)
  const nextAnchor = nextNode.left
  const later = beforeSecond.nodes.slice(blockIndex + 1)
    .find(node => node.left !== null && node.left !== nextAnchor && node.role === 'assistant')
  assert.ok(later !== undefined && later.left !== null)
  await assert.rejects(
    harnessed.call('forget', {
      from: later.left,
      'distilled-memory': 'A later anchor that is not part of the summary stack.',
    }),
    (error) => {
      assert.match(error.message, /S#锚点/)
      assert.match(error.message, new RegExp(formatAnchor(nextAnchor, 'F')))
      return true
    },
  )
  session.toolResult('call-compress-2', 'forget error')
  session.assistant({ toolCalls: [{ id: 'call-compress-3', name: 'forget' }] })

  const second = await harnessed.call('forget', {
    from: nextAnchor,
    'distilled-memory': 'Second summary pushed after the first one.',
  })
  assert.equal(second.成功, true)
  const afterSecond = foldSession(session)
  const blocks = afterSecond.nodes.filter(node => node.block)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].left, firstBlock.left)
  assert.equal(blocks[1].left, nextAnchor)

  session.toolResult('call-compress-3', 'compressed again')
  session.assistant({ text: 'after the second compression' })
  session.endTurn()
  session.turnStart()
  session.stepStart()
  session.user('third question')
  session.assistant({ toolCalls: [{ id: 'call-compress-4', name: 'forget' }] })
  const third = await harnessed.call('forget', {
    from: firstBlock.left,
    'distilled-memory': 'Re-merged the stack from the oldest summary anchor.',
  })
  assert.equal(third.成功, true)
  const merged = foldSession(session).nodes.filter(node => node.block)
  assert.equal(merged.length, 1)
  assert.equal(merged[0].left, firstBlock.left)
  assert.equal(merged[0].tier, 2)
})

test('compression accepts calls within the first three tool invocations', async () => {
  for (const priorCalls of [1, 2]) {
    const session = longConversation(1, 'query')
    const anchors = anchorsOf(session)
    for (let index = 0; index < priorCalls; index += 1) {
      const callId = index === 0 ? 'call-other' : `call-other-${index + 1}`
      session.toolResult(callId, `tool output ${index + 1}`)
      if (index + 1 < priorCalls) {
        session.assistant({ toolCalls: [{ id: `call-other-${index + 2}`, name: 'query' }] })
      }
    }
    session.assistant({ toolCalls: [{ id: 'call-compress', name: 'forget' }] })
    const result = await harness(session).call('forget', {
      from: anchors[0],
      'distilled-memory': `A fallback forgetting call after ${priorCalls} previous tool invocations.`,
    })
    assert.equal(result.成功, true)
  }
})

test('compression rejects a call beyond the third tool invocation', async () => {
  const session = longConversation(1, 'query')
  const anchors = anchorsOf(session)
  for (let index = 0; index < 3; index += 1) {
    session.toolResult(index === 0 ? 'call-other' : `call-other-${index + 1}`, `tool output ${index + 1}`)
    if (index < 2) {
      session.assistant({ toolCalls: [{ id: `call-other-${index + 2}`, name: 'query' }] })
    }
  }
  session.assistant({ toolCalls: [{ id: 'call-compress', name: 'forget' }] })
  await assert.rejects(
    harness(session).call('forget', {
      from: anchors[0],
      'distilled-memory': 'A compression attempted after three previous tool invocations.',
    }),
    /遗忘只在每个新回合开始时进行/,
  )
  assert.equal(session.snapshotEvents().filter(event => event.type === 'compaction/summary').length, 0)
})

test('a failed compression at turn start can be retried in the same turn', async () => {
  const session = longConversation(1)
  const anchors = anchorsOf(session)
  const harnessed = harness(session)
  await assert.rejects(
    harnessed.call('forget', {}),
    /from 必须是/,
  )
  // Simulate the host appending the failed call's result and the retry call.
  // 中文：模拟宿主追加失败调用的结果，以及重试的 assistant 调用。
  session.toolResult('call-compress', 'forget：from 必须是类似 ⟦S#a8c5⟧ 或 ⟦F#a8c5⟧ 的允许起点锚点')
  session.assistant({ toolCalls: [{ id: 'call-compress-retry', name: 'forget' }] })
  const result = await harnessed.call('forget', {
    from: anchors[0],
    'distilled-memory': 'The corrected compression retried at the turn start.',
  })
  assert.equal(result.成功, true)
  assert.equal(session.snapshotEvents().filter(event => event.type === 'compaction/summary').length, 1)
})

test('a failed compression can still use the fallback after unrelated work', async () => {
  const session = longConversation(1)
  const anchors = anchorsOf(session)
  const harnessed = harness(session)
  await assert.rejects(harnessed.call('forget', {}), /from 必须是/)
  session.toolResult('call-compress', 'forget：from 必须是类似 ⟦S#a8c5⟧ 或 ⟦F#a8c5⟧ 的允许起点锚点')
  session.assistant({ toolCalls: [{ id: 'call-other', name: 'query' }] })
  session.toolResult('call-other', 'query output from the current turn')
  session.assistant({ toolCalls: [{ id: 'call-compress-retry', name: 'forget' }] })
  const result = await harnessed.call('forget', {
    from: anchors[0],
    'distilled-memory': 'A retry after unrelated work within the fallback window.',
  })
  assert.equal(result.成功, true)
  assert.equal(session.snapshotEvents().filter(event => event.type === 'compaction/summary').length, 1)
})

test('the fixed end stops before the protected current turn', async () => {
  const session = longConversation(2)
  const anchors = anchorsOf(session)
  const harnessed = harness(session)
  const result = await harnessed.call('forget', {
    from: anchors[0],
    'distilled-memory': 'The whole consumed history is folded through the safe boundary.',
  })
  assert.equal(result.成功, true)
  assert.ok(render(session).some(text => text.includes('current turn question')))
  const state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.ok(block)
  assert.equal(block.right, anchors.at(-1))
})

test('the miss guard rejects a high first-request miss before appending anything', async () => {
  const session = longConversation(2)
  const anchors = anchorsOf(session)
  const eventsBefore = session.snapshotEvents().length
  const harnessed = harness(session, { maxMissTokens: 1 })
  await assert.rejects(
    harnessed.call('forget', {
      from: anchors[0],
      'distilled-memory': 'A summary that the miss guard must reject before writing.',
    }),
    /miss guard.*上限 1/s,
  )
  assert.equal(session.snapshotEvents().length, eventsBefore)
  assert.equal(session.snapshotEvents().filter(event => event.type === 'compaction/summary').length, 0)
})

test('the payback guard rejects a fold that needs more requests than allowed', async () => {
  const session = longConversation(2)
  const anchors = anchorsOf(session)
  const harnessed = harness(session, { maxPaybackRequests: 1 })
  await assert.rejects(
    harnessed.call('forget', {
      from: anchors[0],
      'distilled-memory': 'x'.repeat(4_000),
    }),
    /payback guard/,
  )
  assert.equal(session.snapshotEvents().filter(event => event.type === 'compaction/summary').length, 0)
})

test('configuration rejects unknown keys and invalid values', () => {
  assert.equal(resolveConfig({}).maxMemoryChars, 10_000)
  assert.throws(() => resolveConfig({ nope: true }), /未知配置 key/)
  assert.throws(() => resolveConfig({ maxSummaryChars: 100 }), /未知配置 key/)
  assert.throws(() => resolveConfig({ minSummaryChars: 1 }), /未知配置 key/)
  assert.throws(() => resolveConfig({ maxSpansPerCall: 0 }), /未知配置 key/)
  assert.throws(() => resolveConfig({ maxMissTokens: 0 }), /maxMissTokens/)
  assert.throws(() => resolveConfig({ maxPaybackRequests: 'many' }), /maxPaybackRequests/)
  assert.throws(() => resolveConfig({ reservedOutputTokens: 0 }), /reservedOutputTokens/)
  assert.throws(() => resolveConfig({ growthTokens: 1 }), /未知配置 key/)
  const guards = resolveConfig({ maxMissTokens: null, maxPaybackRequests: 12, reservedOutputTokens: 1_000 })
  assert.equal(guards.maxMissTokens, null)
  assert.equal(guards.maxPaybackRequests, 12)
  assert.equal(guards.reservedOutputTokens, 1_000)
})

test('the memory stack uses language-aware tokens and crosses the 15% threshold strictly', () => {
  const session = memoryStackedSession({ blocks: 4, blockChars: 3_000 })
  const state = foldSession(session)
  const stats = summaryStackStats(state)
  assert.equal(stats.count, 4)
  assert.equal(stats.tokens, 12_000)
  assert.equal(stats.firstAnchor, allowedCompressionStarts(state).summaries[0])
  assert.equal(memoryStackMergeRequired(state, 80_000), false, 'equal to 15% does not force a merge')
  assert.equal(memoryStackMergeRequired(state, 79_999), true)
})

test('above 15% only the oldest memory anchor is allowed as from', async () => {
  const session = memoryStackedSession({ blocks: 4, blockChars: 3_000 })
  const harnessed = harness(session)
  const starts = allowedCompressionStarts(foldSession(session))
  assert.equal(starts.summaries.length, 4)
  assert.ok(starts.afterLast !== null)
  const before = session.snapshotEvents().length
  const longEnough = '旧'.repeat(100)
  await assert.rejects(
    harnessed.call('forget', { from: starts.afterLast, 'distilled-memory': longEnough }),
    (error) => {
      assert.match(error.message, /from只能选择最早的记忆锚点/)
      assert.match(error.message, new RegExp(formatAnchor(starts.summaries[0], 'S')))
      assert.match(error.message, /更老旧的记忆必须收成一份更精炼的记忆，依据重要性决定留下哪些细节、记到多详细。/)
      return true
    },
  )
  assert.equal(session.snapshotEvents().length, before)

  const fresh = memoryStackedSession({ blocks: 4, blockChars: 3_000 })
  const freshHarness = harness(fresh)
  const freshStarts = allowedCompressionStarts(foldSession(fresh))
  const freshBefore = fresh.snapshotEvents().length
  await assert.rejects(
    freshHarness.call('forget', { from: freshStarts.summaries[1], 'distilled-memory': longEnough }),
    /from只能选择最早的记忆锚点/,
  )
  assert.equal(fresh.snapshotEvents().length, freshBefore)
})

test('a forced merge allows N × 3000 characters, even above the ordinary configured cap', async () => {
  const session = memoryStackedSession({ blocks: 4, blockChars: 3_000 })
  const harnessed = harness(session)
  const starts = allowedCompressionStarts(foldSession(session))
  const memory = '记'.repeat(11_000)
  assert.ok(memory.length > harnessed.config.maxMemoryChars)
  const result = await harnessed.call('forget', {
    from: starts.summaries[0],
    'distilled-memory': memory,
  })
  assert.equal(result.成功, true)
  assert.equal(result.遗忘.精炼记忆字符数, 11_000)
  const after = foldSession(session)
  const blocks = after.nodes.filter(node => node.block)
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].left, starts.summaries[0])
  assert.equal(blocks[0].summaryChars, 11_000)
  assert.equal(blocks[0].summaryTokens, 11_000)
})

test('a forced merge over N × 3000 reports the limit and changes nothing', async () => {
  const session = memoryStackedSession({ blocks: 4, blockChars: 3_000 })
  const harnessed = harness(session)
  const starts = allowedCompressionStarts(foldSession(session))
  const before = session.snapshotEvents().length
  const memory = '记'.repeat(12_001)
  await assert.rejects(
    harnessed.call('forget', {
      from: starts.summaries[0],
      'distilled-memory': memory,
    }),
    (error) => {
      assert.equal(
        error.message,
        'forget：distilled-memory 共 12001 字符，超过本次上限 12000 字符'
          + '（合并前有 4 个精炼记忆块，4 × 3000 字符）。'
          + '本次遗忘没有生效，请收束到 12000 字符以内再试。',
      )
      return true
    },
  )
  assert.equal(session.snapshotEvents().length, before)
  assert.equal(foldSession(session).nodes.filter(node => node.block).length, 4)
})

test('ordinary forgetting still enforces the configured maxMemoryChars', async () => {
  const session = longConversation(2)
  const harnessed = harness(session, { maxMemoryChars: 100 })
  const anchors = anchorsOf(session)
  await assert.rejects(
    harnessed.call('forget', {
      from: anchors[0],
      'distilled-memory': 'x'.repeat(101),
    }),
    /distilled-memory 有 101 个字符；上限是 100/,
  )
})
