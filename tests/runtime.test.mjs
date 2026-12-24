/**
 * Runtime-routing tests: the sidebar projection must read pressure and request
 * facts from the session that owns the view, including after switching to a
 * restored session that has not run a pre-step in this process.
 *
 * 中文：运行时路由测试：侧栏 projection 必须读取视图所属 session 的压力与请求事实，
 * 包括切换到一个本进程尚未跑过 pre-step 的恢复会话之后。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeSession, foldSession, memoryStackedSession } from './helpers.mjs'
import { formatAnchor } from '../lib/anchor.js'
import { apply } from '../lib/index.js'

function fakeContext(sessions, measurements) {
  const listeners = new Map()
  let projection
  const ctx = {
    get(name) {
      if (name === 'tools') return { register: () => () => {} }
      if (name === 'systemPrompt') return { section: () => () => {} }
      if (name === 'tokenMeter') {
        return {
          measure(session) {
            return { totalTokens: measurements[session.id] ?? 0, decorationOverheadTokens: 0 }
          },
        }
      }
      if (name === 'sessions') {
        return { get: id => sessions.find(session => session.id === id) }
      }
      if (name === 'sessionProjections') {
        return { register: definition => { projection = definition; return () => {} } }
      }
      return undefined
    },
    provide: () => () => {},
    effect(fn) {
      const disposer = fn()
      return disposer
    },
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {}
    },
  }
  return { ctx, listeners, projection: () => projection }
}

async function preStep(listeners, session, messages = []) {
  const listener = listeners.get('agent/pre-step')?.[0]
  assert.equal(typeof listener, 'function')
  return listener(
    { agent: { session }, messages },
    async () => ({ kind: 'enter', ...(messages.length === 0 ? {} : { messages }) }),
  )
}

test('new turns remind only at or above 10% effective pressure', async () => {
  const session = new FakeSession({ contextWindow: 60_000 })
  session.turnStart()
  const measurements = { [session.id]: 5_000 }
  const { ctx, listeners } = fakeContext([session], measurements)
  apply(ctx, {})

  const below = await preStep(listeners, session)
  assert.equal(below.messages, undefined)

  session.turnStart()
  measurements[session.id] = 6_000
  const first = await preStep(listeners, session)
  assert.equal(first.messages.length, 1)
  assert.equal(first.messages[0].source.reason, 'turn-start')
  assert.equal(
    first.messages[0].content[0].text,
    'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即遗忘历史。',
  )

  const sameTurn = await preStep(listeners, session)
  assert.equal(sameTurn.messages, undefined)

  session.turnStart()
  const nextTurn = await preStep(listeners, session)
  assert.equal(nextTurn.messages.length, 1)
  assert.equal(nextTurn.messages[0].source.reason, 'turn-start')
})

test('a claimed user message predicts the anchor used by the turn-start reminder', async () => {
  const session = new FakeSession({ contextWindow: 60_000 })
  session.turnStart()
  const measurements = { [session.id]: 6_000 }
  const { ctx, listeners } = fakeContext([session], measurements)
  apply(ctx, {})

  const claimed = {
    id: 'claimed-user',
    role: 'user',
    content: [{ type: 'text', text: 'a message claimed before it is appended' }],
    source: { kind: 'user' },
  }
  const reminder = await preStep(listeners, session, [claimed])
  const notice = reminder.messages.find(message => message.source?.kind === 'context-decay')
  assert.ok(notice !== undefined)
  assert.equal(notice.source.plugin, 'context-forgetting')
  const text = notice.content[0].text
  session.user('a message claimed before it is appended')
  const state = foldSession(session)
  const current = state.nodes.find(node => node.appended
    && node.createdAtTurn === state.openTurn
    && node.role === 'user'
    && node.left !== null)
  assert.ok(current !== undefined && current.left !== null)
  assert.ok(
    text.includes(
      `遗忘从from锚点到${formatAnchor(current.left, 'F')}之前的历史（${formatAnchor(current.left, 'F')}锚点的内容不属于历史）。`,
    ),
  )
})

test('above 85% effective context the reminder requires one compression', async () => {
  const session = new FakeSession({ contextWindow: 792_576 })
  session.turnStart()
  session.user('first question')
  session.endTurn()
  session.turnStart()
  session.user('second question')
  const measurements = { [session.id]: 700_000 }
  const { ctx, listeners } = fakeContext([session], measurements)
  apply(ctx, {})

  const result = await preStep(listeners, session)
  assert.equal(result.messages.length, 1)
  const text = result.messages[0].content[0].text
  const state = foldSession(session)
  const first = state.nodes.find(node => node.left !== null
    && (node.block || node.role === 'user' || node.role === 'assistant'))
  assert.ok(first !== undefined && first.left !== null)
  const currentTurn = state.nodes.find(node => node.appended
    && node.createdAtTurn === state.openTurn
    && node.left !== null)
  assert.ok(currentTurn !== undefined && currentTurn.left !== null)
  assert.equal(
    text,
    '有效窗口已大于85%，必须先遗忘一次再继续做事。'
      + `遗忘从from锚点到${formatAnchor(currentTurn.left, 'F')}之前的历史（${formatAnchor(currentTurn.left, 'F')}锚点的内容不属于历史）。`
      + `from只能选择${formatAnchor(first.left, 'F')}锚点。`,
  )
  assert.doesNotMatch(text, /摘要锚点/)
})

test('the turn-start reminder switches to oldest-memory-only above 15% of the effective window', async () => {
  const session = memoryStackedSession({ blocks: 4, blockChars: 3_000 })
  const measurements = { [session.id]: 10_000 }
  const { ctx, listeners } = fakeContext([session], measurements)
  apply(ctx, {})

  const result = await preStep(listeners, session)
  assert.equal(result.messages.length, 1)
  const text = result.messages[0].content[0].text
  const state = foldSession(session)
  const oldest = state.nodes.find(node => node.block)?.left
  assert.ok(oldest !== undefined && oldest !== null)
  assert.match(text, new RegExp(`from只能选择最早的记忆锚点${formatAnchor(oldest, 'S')}锚点。`))
  assert.match(text, /更老旧的记忆必须收成一份更精炼的记忆，依据重要性决定留下哪些细节、记到多详细。/)
  assert.doesNotMatch(text, /from只能选择S#锚点或|from只能选择⟦F#/)
  assert.doesNotMatch(text, /15%|3000|字符上限|×/)
})

test('each session view keeps its own pressure after switching sessions', async () => {
  const a = new FakeSession({ contextWindow: 60_000 })
  const b = new FakeSession({ contextWindow: 60_000 })
  const measurements = { [a.id]: 100, [b.id]: 200 }
  const { ctx, listeners, projection } = fakeContext([a, b], measurements)
  apply(ctx, {})
  const definition = projection()
  assert.ok(definition)

  await preStep(listeners, a)
  await preStep(listeners, b)

  const viewA = definition.wire.view(definition.init({ id: a.id }))
  const viewB = definition.wire.view(definition.init({ id: b.id }))
  assert.equal(viewA.pressure.tokens, 100)
  assert.equal(viewB.pressure.tokens, 200)
  assert.equal(viewA.pressure.window, 60_000)
  assert.equal(viewB.pressure.window, 60_000)
})

test('a restored session view hydrates its own reading on first read', () => {
  const a = new FakeSession({ contextWindow: 60_000 })
  const restored = new FakeSession({ contextWindow: 200_000 })
  const measurements = { [a.id]: 100, [restored.id]: 300 }
  const { ctx, projection } = fakeContext([a, restored], measurements)
  apply(ctx, {})
  const definition = projection()

  const view = definition.wire.view(definition.init({ id: restored.id }))
  assert.equal(view.pressure.tokens, 300)
  assert.equal(view.pressure.window, 200_000)
})

test('session/created hydration covers a session the store does not expose', () => {
  const restored = new FakeSession({ contextWindow: 200_000 })
  const measurements = { [restored.id]: 300 }
  const { ctx, listeners, projection } = fakeContext([], measurements)
  apply(ctx, {})
  const definition = projection()
  const created = listeners.get('session/created')?.[0]
  assert.equal(typeof created, 'function')
  created(restored)

  const view = definition.wire.view(definition.init({ id: restored.id }))
  assert.equal(view.pressure.tokens, 300)
  assert.equal(view.pressure.window, 200_000)
})
