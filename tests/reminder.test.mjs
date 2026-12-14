/**
 * Minimal reminders: one per new turn, only at or above 20% effective pressure,
 * a short turn-start nudge, plus the first-anchor constraint above 90%.
 *
 * 中文：自觉压缩提醒：每个新回合一条，仅有效窗口压力达到 20% 时注入；
 * 正文是一句简短的回合开始提示，超过 90% 时再追加第一个 O 锚点约束。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEEP_SWEEP_RATIO,
  REMINDER_MIN_RATIO,
  TIER_LONG_CONTEXT_TOKENS,
  TIER_LOW_EFFICIENCY_TOKENS,
  formatTokens,
  reminderTier,
  reminderTierHint,
  reminderTierLabel,
  reminderText,
  turnStartReminderDue,
} from '../lib/prompt.js'
import { FakeSession, foldSession } from './helpers.mjs'

const WINDOW = 792_576

test('20% of the effective window is the reminder floor', () => {
  assert.equal(REMINDER_MIN_RATIO, 0.20)
  assert.equal(turnStartReminderDue(true, false, 0.199), false)
  assert.equal(turnStartReminderDue(true, false, 0.20), true)
  assert.equal(turnStartReminderDue(true, false, 0.5), true)
  assert.equal(turnStartReminderDue(false, false, 0.5), false)
  assert.equal(turnStartReminderDue(true, true, 0.5), false)
})

test('tiers are based on used tokens, not the effective-window ratio', () => {
  assert.equal(reminderTier(TIER_LONG_CONTEXT_TOKENS), 'normal')
  assert.equal(reminderTier(TIER_LONG_CONTEXT_TOKENS + 1), 'long')
  assert.equal(reminderTier(TIER_LOW_EFFICIENCY_TOKENS), 'long')
  assert.equal(reminderTier(TIER_LOW_EFFICIENCY_TOKENS + 1), 'low-efficiency')
  assert.equal(reminderTierLabel('normal'), '普通')
  assert.equal(reminderTierLabel('long'), '长上下文')
  assert.equal(reminderTierLabel('low-efficiency'), '低效区')
  assert.equal(reminderTierHint('normal'), '余量充足')
  assert.equal(reminderTierHint('long'), '性能渐降，建议压缩')
  assert.equal(reminderTierHint('low-efficiency'), '性能明显下降，优先压缩')
})

test('the reminder is a short new-turn prompt with no token or tier detail', () => {
  const base = '这是新的一轮开始，立即考虑一次是否压缩历史。'
  const text = reminderText({ tokens: 108_000, window: WINDOW, ratio: 108_000 / WINDOW })
  assert.equal(text, base)
  assert.doesNotMatch(text, /自觉压缩提醒|来自自觉压缩工具|compress|spans|摘要|锚点|必须|请|token|百分比|普通|长上下文|低效区/)
  assert.equal(
    reminderText({ tokens: 300_000, window: WINDOW, ratio: 300_000 / WINDOW }),
    base,
  )
  assert.equal(
    reminderText({ tokens: 520_000, window: WINDOW, ratio: 520_000 / WINDOW }),
    base,
  )
})

test('above 90% effective context the reminder appends the first O anchor', () => {
  const base = '这是新的一轮开始，立即考虑一次是否压缩历史。'
  const below = reminderText({
    tokens: 300_000,
    window: WINDOW,
    ratio: 300_000 / WINDOW,
    deepSweepAnchor: 'a8c5',
  })
  assert.equal(below, base)
  assert.doesNotMatch(below, /当前有效窗口压力下/)
  assert.equal(
    reminderText({
      tokens: 713_318,
      window: WINDOW,
      ratio: DEEP_SWEEP_RATIO,
      deepSweepAnchor: 'a8c5',
    }),
    base,
  )
  assert.equal(
    reminderText({ tokens: 720_000, window: WINDOW, ratio: 720_000 / WINDOW, deepSweepAnchor: 'a8c5' }),
    base + '当前有效窗口压力下，from 只能选第一个 O 锚点 ⟦O#a8c5⟧。',
  )
  assert.equal(
    reminderText({ tokens: 720_000, window: WINDOW, ratio: 720_000 / WINDOW }),
    base,
  )
})

test('token formatting stays compact', () => {
  assert.equal(formatTokens(999), '999')
  assert.equal(formatTokens(1_000), '1K')
  assert.equal(formatTokens(256_000), '256K')
  assert.equal(formatTokens(792_576), '793K')
  assert.equal(formatTokens(1_000_000), '1.0M')
})

test('a folded notice restores the last reminder from the session log', () => {
  const session = new FakeSession()
  session.turnStart()
  session.append('user/message', {
    id: 'notice-1',
    role: 'user',
    content: [{ type: 'text', text: '这是新的一轮开始，立即考虑一次是否压缩历史。' }],
    source: { kind: 'context-decay', form: 'notice', atTokens: 1234, ratio: 0.0017 },
  }, { surfaceOp: 'append' })
  const state = foldSession(session)
  assert.equal(state.lastReminderTokens, 1234)
  assert.equal(state.lastReminderTurn, 1)
})
