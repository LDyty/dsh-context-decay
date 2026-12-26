import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeSession, compressRange, foldSession, hostCompactRange, longConversation, tailSession } from './helpers.mjs'
import { allowedCompressionStarts, historyEndAnchor } from '../lib/blocks.js'
import { reminderText } from '../lib/prompt.js'
import {
  estimateBlockTokens,
  estimateMessageTokens,
  estimateTextTokens,
  observedMessageOf,
  turnFirstAnchorSeqs,
  turnLastAnchorSeqs,
  visibleAnchorKindOf,
} from '../lib/state.js'

function visible(state) {
  return state.nodes.filter(node => node.left !== null)
}

function closedHistory() {
  const session = new FakeSession()
  session.turnStart()
  session.system('You are a test agent.')
  session.stepStart()
  session.user('first question')
  session.assistant({ text: 'first answer' })
  session.endTurn()
  session.turnStart()
  session.stepStart()
  session.user('second question')
  session.assistant({ text: 'second answer' })
  session.endTurn()
  return session
}

test('appends allocate distinct anchors and skip non-addressable nodes', () => {
  const session = longConversation(2)
  const state = foldSession(session)
  const nodes = visible(state)
  assert.equal(nodes.length, 5)
  for (const node of nodes) assert.match(node.left, /^[a-z0-9]{4}$/)
  assert.equal(new Set(nodes.map(node => node.left)).size, nodes.length)
  // the system prompt and the tool-call-only assistant turn are not addressable
  // 中文：system prompt 和只有 tool-call 的 assistant 回合不可寻址
  assert.equal(state.nodes.filter(node => node.left === null).length, 2)
  assert.deepEqual(nodes.map(node => node.role), ['user', 'assistant', 'user', 'assistant', 'user'])
})

test('a summary replacement creates a block with the next visible anchor as its right boundary', () => {
  const session = longConversation(2)
  let state = foldSession(session)
  let nodes = visible(state)
  compressRange(session, nodes[0].seq, nodes[1].seq, 'Summarized early context that no longer matters.')
  state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.equal(block.left, nodes[0].left)
  assert.equal(block.right, nodes[2].left)
  assert.equal(block.tier, 1)
  assert.equal(block.summaryChars, 'Summarized early context that no longer matters.'.length)
})

test('re-compressing one block keeps its pair and increments the tier', () => {
  const session = longConversation(2)
  let state = foldSession(session)
  const nodes = visible(state)
  compressRange(session, nodes[0].seq, nodes[1].seq, 'First summary with enough characters to pass.')
  state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  compressRange(session, block.seq, block.seq, 'Shorter second summary with enough characters.')
  state = foldSession(session)
  const recompressed = state.nodes.find(node => node.block)
  assert.equal(recompressed.left, block.left)
  assert.equal(recompressed.right, block.right)
  assert.equal(recompressed.tier, 2)
})

test('merging adjacent blocks uses the outer pair and the maximum inner tier plus one', () => {
  const session = longConversation(2)
  let state = foldSession(session)
  let nodes = visible(state)
  compressRange(session, nodes[0].seq, nodes[1].seq, 'First block summary with enough characters.')
  state = foldSession(session)
  const block1 = state.nodes.find(node => node.block)
  nodes = visible(state)
  const secondStart = nodes.find(node => !node.block)
  const secondEnd = visible(state).filter(node => !node.block)[1]
  compressRange(session, secondStart.seq, secondEnd.seq, 'Second block summary with enough characters.')
  state = foldSession(session)
  const blocks = state.nodes.filter(node => node.block)
  assert.equal(blocks.length, 2)
  const merged = compressRange(session, block1.seq, blocks[1].seq, 'Merged outer summary with enough characters.')
  state = foldSession(session)
  const only = state.nodes.filter(node => node.block)
  assert.equal(only.length, 1)
  assert.equal(only[0].left, block1.left)
  assert.equal(only[0].right, state.nodes.filter(node => node.left !== null).at(-1).left)
  assert.equal(only[0].tier, 2)
  assert.equal(only[0].messageId, merged.id)
})

test('appending after a tail block closes its right boundary at a recycled anchor', () => {
  const session = tailSession()
  let state = foldSession(session)
  const nodes = visible(state)
  compressRange(session, nodes[0].seq, nodes.at(-1).seq, 'Tail summary covering everything up to the end.')
  state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.equal(block.right, null)
  const recycled = state.free[0]
  assert.ok(recycled)
  session.user('a new question arrives after the tail block')
  state = foldSession(session)
  const appended = state.nodes.filter(node => node.left !== null).at(-1)
  assert.equal(appended.left, recycled)
  assert.equal(state.nodes.find(node => node.block).right, recycled)
  assert.equal(state.reusedPositions, 1)
})

test('text estimation separates ASCII prose from other scripts', () => {
  assert.equal(estimateTextTokens('abcd'), 1)
  assert.equal(estimateTextTokens('上下文自觉压缩'), 7)
  assert.equal(estimateTextTokens(''), 0)
})

test('message, block, system, and tool-call estimates share the language-aware heuristic', () => {
  assert.equal(estimateBlockTokens({ type: 'text', text: '上下文自觉压缩' }), 11)
  assert.equal(estimateBlockTokens({ type: 'reasoning', text: 'abcd' }), 5)
  assert.equal(estimateBlockTokens({ type: 'tool-call', name: 'abc', arguments: '文件' }), 7)
  assert.equal(estimateMessageTokens({
    id: 'assistant-1',
    role: 'assistant',
    source: {},
    content: [{ type: 'text', text: '上下文自觉压缩' }],
  }), 15)
  assert.equal(estimateMessageTokens({
    id: 'system-1',
    role: 'system',
    source: {},
    content: [{ type: 'text', text: '系统提示词' }],
  }), 9)
})

test('only a turn closed by turn/end marks its final appended message as a turn-end F anchor', () => {
  const session = new FakeSession()
  session.turnStart()
  session.user('first question')
  session.assistant({ text: 'first answer' })
  session.endTurn()
  session.turnStart()
  session.user('current question')
  session.assistant({ text: 'current answer' })

  let state = foldSession(session)
  assert.deepEqual(state.closedTurns, [1])
  const first = turnFirstAnchorSeqs(state)
  const last = turnLastAnchorSeqs(state)
  const nodes = state.nodes.filter(node => node.left !== null)
  const firstTurnUser = nodes[0]
  const firstTurnFinal = nodes[1]
  const currentFirst = nodes[2]
  const currentFinal = nodes[3]
  assert.equal(last.size, 1)
  assert.ok(last.has(firstTurnFinal.seq))
  assert.equal(visibleAnchorKindOf(firstTurnUser, first, last), 'F')
  assert.equal(visibleAnchorKindOf(firstTurnFinal, first, last), 'F')
  assert.equal(visibleAnchorKindOf(currentFirst, first, last), 'F')
  assert.equal(visibleAnchorKindOf(currentFinal, first, last), null)

  session.endTurn()
  state = foldSession(session)
  assert.deepEqual(state.closedTurns, [1, 2])
  assert.ok(turnLastAnchorSeqs(state).has(currentFinal.seq))
})

test('a turn whose final message cannot carry an anchor gets no turn-end F', () => {
  const session = new FakeSession()
  session.turnStart()
  session.user('read the file')
  session.assistant({ toolCalls: [{ id: 'call-1', name: 'read' }] })
  session.endTurn()
  session.turnStart()
  const state = foldSession(session)
  assert.deepEqual(state.closedTurns, [1])
  assert.equal(turnLastAnchorSeqs(state).size, 0)
  const first = turnFirstAnchorSeqs(state)
  const last = turnLastAnchorSeqs(state)
  const user = state.nodes.find(node => node.role === 'user' && node.left !== null)
  assert.ok(user !== undefined && user.left !== null)
  assert.equal(visibleAnchorKindOf(user, first, last), 'F')
})

test('a tool result can be the final message of a completed turn', () => {
  const session = new FakeSession()
  session.turnStart()
  session.user('run the tool')
  session.assistant({ toolCalls: [{ id: 'call-1', name: 'read' }] })
  session.toolResult('call-1', 'tool output')
  session.endTurn()
  session.turnStart()
  const state = foldSession(session)
  const last = turnLastAnchorSeqs(state)
  assert.equal(last.size, 1)
  const node = state.nodes.find(candidate => last.has(candidate.seq))
  assert.equal(node?.role, 'tool')
})

test('an official compaction checkpoint replays as an S# memory block', () => {
  const session = closedHistory()
  const initial = foldSession(session)
  const nodes = visible(initial)
  hostCompactRange(session, nodes[0].seq, nodes.at(-1).seq, 'host checkpoint summary')
  const state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.ok(block)
  assert.equal(block.left, nodes[0].left)
  assert.equal(block.right, null)
  assert.equal(block.tier, 1)
  assert.equal(block.appended, false)
  assert.equal(visibleAnchorKindOf(block, turnFirstAnchorSeqs(state), turnLastAnchorSeqs(state)), 'S')
  const starts = allowedCompressionStarts(state)
  assert.deepEqual(starts.summaries, [block.left])
  assert.equal(starts.afterLast, null)
  assert.equal(historyEndAnchor(state)?.kind, 'S')
  const reminder = reminderText({
    tokens: 1_000,
    window: 100_000,
    ratio: 0.1,
    summaryAnchors: starts.summaries,
    afterLastSummaryAnchor: starts.afterLast,
    historyEndAnchor: historyEndAnchor(state),
  })
  assert.match(reminder, new RegExp(`到⟦S#${block.left}⟧锚点的历史。`))
  assert.doesNotMatch(reminder, /⟦F#/)
})

test('an official checkpoint over a previous memory block keeps its anchor and increments the tier', () => {
  const session = closedHistory()
  let state = foldSession(session)
  const nodes = visible(state)
  compressRange(session, nodes[0].seq, nodes[1].seq, 'plugin memory block')
  state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.ok(block)
  const remaining = visible(state).filter(node => node.seq !== block.seq)
  hostCompactRange(session, block.seq, remaining.at(-1).seq, 'host checkpoint merge')
  state = foldSession(session)
  const blocks = state.nodes.filter(node => node.block)
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].left, block.left)
  assert.equal(blocks[0].tier, 2)
  assert.equal(blocks[0].appended, false)
  assert.equal(visibleAnchorKindOf(blocks[0], turnFirstAnchorSeqs(state), turnLastAnchorSeqs(state)), 'S')
})

test('a host checkpoint whose replaced range has no addressable node still gets an S# anchor', () => {
  const session = new FakeSession()
  session.turnStart()
  session.system('You are a test agent.')
  session.stepStart()
  session.assistant({ text: '' })
  session.endTurn()
  const initial = foldSession(session)
  const target = initial.nodes.find(node => node.role === 'assistant')
  assert.ok(target)
  assert.equal(target.left, null)
  hostCompactRange(session, target.seq, target.seq, 'host checkpoint over unaddressable history')
  const state = foldSession(session)
  const block = state.nodes.find(node => node.block)
  assert.ok(block)
  assert.ok(block.left)
  assert.equal(block.tier, 1)
  assert.equal(block.right, null)
  assert.equal(historyEndAnchor(state)?.kind, 'S')
})

test('observedMessageOf reads user messages directly and wrapped messages from data.message', () => {
  const session = longConversation(1)
  const events = session.snapshotEvents()
  const user = events.find(event => event.type === 'user/message')
  assert.equal(observedMessageOf(user).message.role, 'user')
  const assistant = events.find(event => event.type === 'assistant/message')
  assert.equal(observedMessageOf(assistant).message.role, 'assistant')
  assert.equal(observedMessageOf({ type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } }), null)
})
