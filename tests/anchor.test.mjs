/**
 * Anchor arguments and pool behavior: visible `⟦S#a8c5⟧` / `⟦F#a8c5⟧`,
 * legacy `⟦O#a8c5⟧` / `⟦R#a8c5⟧` / `⟦#a8c5⟧`, bare forms, and raw `a8c5`;
 * `to` also accepts `end`.
 *
 * 中文：锚点参数与锚点池行为：接受可见 `⟦S#a8c5⟧`/`⟦F#a8c5⟧`、旧式
 * `⟦O#a8c5⟧`/`⟦R#a8c5⟧`/`⟦#a8c5⟧`、裸写法与裸 `a8c5`；`to` 还接受 `end`。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ANCHOR_POOL_INITIAL,
  ANCHOR_POOL_LOW_WATER,
  formatAnchor,
  generateAnchor,
  parseAnchor,
  parseAnchorArgument,
  parseAnchorBound,
  stripAnchors,
  stripLeadingAnchors,
} from '../lib/anchor.js'
import { createState } from '../lib/state.js'
import { FakeSession, foldSession } from './helpers.mjs'

const A = 'a8c5'
const B = 'c9d1'

test('anchor arguments accept visible S/F, legacy forms, bare, raw, and padded forms', () => {
  for (const value of [
    '⟦S#a8c5⟧', '⟦F#a8c5⟧', '⟦O#a8c5⟧', '⟦R#a8c5⟧', '⟦#a8c5⟧',
    'S#a8c5', 'F#a8c5', 'O#a8c5', 'R#a8c5', '#a8c5', 'a8c5',
    '  ⟦S#A8C5⟧  ', '  F#A8C5  ',
  ]) {
    assert.equal(parseAnchorArgument(value), A, JSON.stringify(value))
  }
  for (const value of ['end', '⟦X#a8c5⟧', 'X#a8c5', '⟦p12⟧', 'p12', 12, 'a8c', 'a8c55', '', null, undefined, {}]) {
    assert.equal(parseAnchorArgument(value), null, JSON.stringify(value))
  }
})

test('bound parsing keeps the "end" sentinel separate from anchor text', () => {
  assert.equal(parseAnchorBound('end'), 'end')
  assert.equal(parseAnchorBound('⟦S#c9d1⟧'), B)
  assert.equal(parseAnchorBound('⟦F#c9d1⟧'), B)
  assert.equal(parseAnchorBound('S#c9d1'), B)
  assert.equal(parseAnchorBound('⟦#c9d1⟧'), B)
  assert.equal(parseAnchorBound('#c9d1'), B)
  assert.equal(parseAnchorBound('END'), null)
  assert.equal(parseAnchorBound('⟦O#end⟧'), null)
})

test('format, parse, and strip handle S/F and legacy anchor text', () => {
  assert.equal(formatAnchor(A, 'S'), '⟦S#a8c5⟧')
  assert.equal(formatAnchor(A, 'F'), '⟦F#a8c5⟧')
  assert.equal(parseAnchor('⟦S#a8c5⟧ text'), A)
  assert.equal(parseAnchor('⟦F#a8c5⟧ text'), A)
  assert.equal(parseAnchor('⟦O#a8c5⟧ text'), A)
  assert.equal(parseAnchor('⟦R#a8c5⟧ text'), A)
  assert.equal(parseAnchor('⟦#a8c5⟧ text'), A)
  assert.equal(parseAnchor('text only'), null)
  assert.equal(stripLeadingAnchors('⟦S#a8c5⟧ ⟦F#c9d1⟧ reply'), 'reply')
  assert.equal(stripLeadingAnchors('⟦S#A8C5⟧ reply'), 'reply')
  assert.equal(stripLeadingAnchors('⟦O#a8c5⟧ ⟦R#c9d1⟧ reply'), 'reply')
  assert.equal(stripAnchors('see ⟦S#a8c5⟧ and [#3]'), 'see and [#3]')
  assert.equal(stripAnchors('see ⟦F#a8c5⟧ and [#3]'), 'see and [#3]')
  assert.equal(stripAnchors('keep [a8c5] as ordinary content'), 'keep [a8c5] as ordinary content')
})

test('the type prefix is presentation only and does not change the handle', () => {
  assert.equal(parseAnchorArgument('⟦S#a8c5⟧'), parseAnchorArgument('⟦F#a8c5⟧'))
  assert.equal(parseAnchorArgument('S#a8c5'), parseAnchorArgument('F#a8c5'))
  assert.equal(parseAnchorArgument('⟦S#a8c5⟧'), parseAnchorArgument('a8c5'))
  assert.equal(parseAnchorArgument('⟦O#a8c5⟧'), parseAnchorArgument('a8c5'))
})

test('the generated pool is unique and deterministic for a seed', () => {
  const first = createState('session-anchor-pool')
  assert.equal(first.anchorPool.length, ANCHOR_POOL_INITIAL)
  assert.equal(new Set(first.anchorPool).size, first.anchorPool.length)
  for (const anchor of first.anchorPool) assert.match(anchor, /^[a-z0-9]{4}$/)
  // `createState` consumes the same generator stream: same seed, same pool.
  const second = createState('session-anchor-pool')
  assert.deepEqual(second.anchorPool, first.anchorPool)
  const other = createState('another-session')
  assert.notDeepEqual(other.anchorPool, first.anchorPool)
})

test('generation is stable and collision-free for sequential counters', () => {
  const seen = new Set()
  for (let counter = 0; counter < 500; counter += 1) {
    const anchor = generateAnchor('stable-seed', counter)
    assert.match(anchor, /^[a-z0-9]{4}$/)
    seen.add(anchor)
  }
  assert.equal(seen.size, 500)
})

test('the pool refills before it runs dry', () => {
  const session = new FakeSession()
  session.turnStart()
  const count = ANCHOR_POOL_INITIAL + 20
  for (let index = 0; index < count; index += 1) session.user(`message ${index}`)
  const state = foldSession(session)
  assert.equal(state.allocated, count)
  assert.equal(state.issued.length, count)
  assert.equal(new Set(state.issued).size, state.issued.length)
  assert.ok(state.anchorPool.length >= ANCHOR_POOL_LOW_WATER)
})
