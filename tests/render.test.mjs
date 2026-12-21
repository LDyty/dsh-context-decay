import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeSession, compressRange, foldSession, longConversation, tailSession } from './helpers.mjs'
import { observedMessageOf } from '../lib/state.js'
import { anchorDecorations, applyDecoration, decorationOverheadTokens, mergeDecorations } from '../lib/render.js'

/**
 * Derive the fake session's model-visible messages and their decorations.
 * 中文：派生假 session 的模型可见消息及其装饰。
 */
export function decorate(session) {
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
  const rendered = messages.map((message, index) => applyDecoration(message, decorations[index]))
  return {
    state,
    messages,
    decorations,
    rendered,
    texts: rendered.map(message => message.content
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')),
  }
}

test('turn-first messages get F anchors and internal-only handles stay hidden', () => {
  const session = longConversation(2)
  const { texts, decorations, state } = decorate(session)
  const anchors = texts
    .map(text => text.match(/^⟦F#([a-z0-9]{4})⟧ /)?.[1])
    .filter(anchor => anchor !== undefined)
  assert.equal(anchors.length, 3)
  assert.equal(new Set(anchors).size, anchors.length)
  const firstByTurn = new Map()
  for (const node of state.nodes) {
    if (!node.appended || node.createdAtTurn === null || node.left === null) continue
    if (!firstByTurn.has(node.createdAtTurn)) firstByTurn.set(node.createdAtTurn, node.left)
  }
  assert.deepEqual(anchors, [...firstByTurn.values()])
  assert.equal(texts.length, 6)
  assert.match(texts[1], /^assistant answer 0/)
  assert.equal(decorations[1], undefined)
  // the tool-call-only current-turn assistant has no anchor
  // 中文：只有 tool-call 的当前回合 assistant 没有锚点
  assert.equal(texts.at(-1), '')
  assert.equal(decorations.at(-1), undefined)
})

test('other selectable messages and tool results render without anchors', () => {
  const session = new FakeSession()
  session.turnStart()
  session.user('read the file')
  session.assistant({ toolCalls: [{ id: 'call-1', name: 'read' }] })
  session.toolResult('call-1', 'file contents')
  session.assistant({ text: 'done' })
  session.endTurn()
  const { texts, decorations } = decorate(session)
  assert.match(texts[0], /^⟦F#[a-z0-9]{4}⟧ /)
  assert.equal(texts[1], '')
  assert.equal(texts[2], 'file contents')
  assert.equal(texts[3], 'done')
  assert.equal(decorations[2], undefined)
  assert.equal(decorations[3], undefined)
})

test('a turn-first assistant message is decorated in place without changing block count', () => {
  const session = new FakeSession()
  session.turnStart()
  session.assistant({ text: 'first assistant message', reasoning: 'internal' })
  const { messages, rendered } = decorate(session)
  const original = messages.find(message => message.role === 'assistant')
  const decorated = rendered.find(message => message.id === original.id)
  assert.equal(decorated.content.length, original.content.length)
  for (let index = 0; index < original.content.length; index += 1) {
    assert.equal(decorated.content[index].type, original.content[index].type)
  }
  assert.match(decorated.content.find(block => block.type === 'text').text, /^⟦F#[a-z0-9]{4}⟧ first assistant message$/)
})

test('an assistant message without a text block never gets a new block', () => {
  const session = new FakeSession()
  session.turnStart()
  session.user('question')
  session.assistant({ toolCalls: [{ id: 'call-1', name: 'read' }] })
  const state = foldSession(session)
  const messages = []
  for (const seq of session.surface.nodes) {
    const observed = observedMessageOf(session.snapshotEvents()[seq])
    if (observed !== null) messages.push(observed.message)
  }
  const decorations = anchorDecorations(state, messages)
  const assistant = messages.find(message => message.role === 'assistant')
  const decorated = applyDecoration(assistant, decorations[messages.indexOf(assistant)])
  assert.equal(decorated, assistant)
  assert.equal(decorated.content.length, 1)
})

test('a summary block renders its S anchor and adjacent blocks stay clean', () => {
  const session = longConversation(2)
  let state = foldSession(session)
  const nodes = state.nodes.filter(node => node.left !== null)
  compressRange(session, nodes[0].seq, nodes[1].seq, 'First summary of the oldest exchange with enough detail.')
  const first = decorate(session)
  assert.match(first.texts[0], /^⟦S#[a-z0-9]{4}⟧ First summary/)
  assert.doesNotMatch(first.texts[0], /【摘要锚点】/)
  assert.match(first.texts[1], /^⟦F#[a-z0-9]{4}⟧ /)

  state = foldSession(session)
  const afterFirst = state.nodes.filter(node => node.left !== null)
  const secondStart = afterFirst.find(node => !node.block && node.left !== afterFirst[0].left)
  const secondEnd = afterFirst.filter(node => !node.block)[1]
  compressRange(session, secondStart.seq, secondEnd.seq, 'Second summary of the next exchange with enough detail.')
  const adjacent = decorate(session)
  assert.match(adjacent.texts[0], /^⟦S#[a-z0-9]{4}⟧ First summary/)
  assert.match(adjacent.texts[1], /^⟦S#[a-z0-9]{4}⟧ Second summary/)
})

test('a tail summary renders only its S anchor with no suffix', () => {
  const session = tailSession()
  const state = foldSession(session)
  const visible = state.nodes.filter(node => node.left !== null)
  compressRange(session, visible[0].seq, visible.at(-1).seq, 'Tail summary covering the whole visible history.')
  const folded = decorate(session)
  assert.match(folded.texts[0], /^⟦S#[a-z0-9]{4}⟧ Tail summary/)
  assert.equal(folded.texts[0].match(/⟦[SF]#[a-z0-9]{4}⟧/g)?.length, 1)
})

test('a legacy stored summary marker is stripped by decoration', () => {
  const session = longConversation(2)
  const state = foldSession(session)
  const nodes = state.nodes.filter(node => node.left !== null)
  compressRange(
    session,
    nodes[0].seq,
    nodes[1].seq,
    '【摘要锚点】\nFirst summary whose marker is stored in the session content.',
  )
  const stored = foldSession(session).nodes.find(node => node.block)
  assert.equal(stored?.summaryMarker, true)
  const rendered = decorate(session)
  assert.match(
    rendered.texts[0],
    /^⟦S#[a-z0-9]{4}⟧ First summary whose marker is stored/,
  )
  assert.doesNotMatch(rendered.texts[0], /【摘要锚点】/)
})

test('visible anchor prefixes are priced and hidden handles add nothing', () => {
  const session = longConversation(1)
  const state = foldSession(session)
  // Two turn-first messages; `⟦F#a8c5⟧ ` has 2 non-ASCII and 6 ASCII chars = 4 tokens each.
  // 中文：两条回合首条消息；`⟦F#a8c5⟧ ` 有 2 个非 ASCII、6 个 ASCII 字符 = 各 4 token。
  assert.equal(decorationOverheadTokens(state), 8)

  const folded = longConversation(2)
  const before = foldSession(folded)
  const nodes = before.nodes.filter(node => node.left !== null)
  compressRange(folded, nodes[0].seq, nodes[1].seq, 'Summary priced with its prefix but no rendered suffix here.')
  const after = foldSession(folded)
  // summary block + two surviving turn-first messages = 3 visible prefixes
  // 中文：摘要块 + 两条存活回合首条消息 = 3 个可见前缀
  assert.equal(decorationOverheadTokens(after), 12)

  const stored = longConversation(2)
  const storedBefore = foldSession(stored)
  const storedNodes = storedBefore.nodes.filter(node => node.left !== null)
  compressRange(
    stored,
    storedNodes[0].seq,
    storedNodes[1].seq,
    '【摘要锚点】\nSummary with its marker stored in durable content.',
  )
  const storedAfter = foldSession(stored)
  assert.equal(storedAfter.nodes.find(node => node.block)?.summaryMarker, true)
  assert.equal(decorationOverheadTokens(storedAfter), 12)
})

test('leading copied anchors are stripped from assistant replies at the request boundary', () => {
  const message = {
    role: 'assistant',
    content: [{ type: 'text', text: '⟦S#a8c5⟧ ⟦F#c9d1⟧ Hello' }],
  }
  const decorated = applyDecoration(message, { prefix: '⟦F#e2f3⟧ ' })
  assert.equal(decorated.content[0].text, '⟦F#e2f3⟧ Hello')

  const legacy = {
    role: 'assistant',
    content: [{ type: 'text', text: '⟦O#a8c5⟧ ⟦R#c9d1⟧ Hello' }],
  }
  assert.equal(applyDecoration(legacy, { prefix: '⟦F#e2f3⟧ ' }).content[0].text, '⟦F#e2f3⟧ Hello')

  const plain = {
    role: 'assistant',
    content: [{ type: 'text', text: '[#99] Hello' }],
  }
  assert.equal(applyDecoration(plain, { prefix: '⟦F#e2f3⟧ ' }).content[0].text, '⟦F#e2f3⟧ [#99] Hello')

  const user = {
    role: 'user',
    content: [{ type: 'text', text: '⟦F#a8c5⟧ Hello' }],
  }
  assert.equal(applyDecoration(user, { prefix: '⟦F#e2f3⟧ ' }).content[0].text, '⟦F#e2f3⟧ ⟦F#a8c5⟧ Hello')
})

test('a message without a replayed surface anchor fails the request loudly', () => {
  const session = longConversation(1)
  const state = foldSession(session)
  const { messages } = decorate(session)
  const orphan = { ...messages[0], id: 'not-in-the-log' }
  assert.throws(
    () => anchorDecorations(state, [orphan]),
    /没有可重放的 surface 锚点/,
  )
})

test('multiple decorations concatenate in registration order', () => {
  assert.deepEqual(mergeDecorations(undefined, { prefix: '⟦F#a8c5⟧ ' }), { prefix: '⟦F#a8c5⟧ ' })
  assert.deepEqual(mergeDecorations({ prefix: 'a', suffix: 'b' }, { prefix: 'c' }), { prefix: 'ac', suffix: 'b' })
})
