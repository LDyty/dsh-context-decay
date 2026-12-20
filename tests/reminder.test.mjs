/**
 * Minimal reminders: one per new turn, only at or above 10% effective pressure,
 * a short turn-start nudge, plus a required compression above 85%.
 *
 * 中文：自觉压缩提醒：每个新回合一条，仅有效窗口压力达到 10% 时注入；
 * 正文说明 compress 只能在每回合第一次工具或命令调用时使用，必须先考虑是否立即压缩历史；
 * 当前回合有锚点时还注明压缩范围在该锚点之前结束；超过 85% 时再要求先压缩一次再继续做事。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatAnchor } from '../lib/anchor.js'
import {
  HIGH_PRESSURE_RATIO,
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

test('10% of the effective window is the reminder floor', () => {
  assert.equal(REMINDER_MIN_RATIO, 0.10)
  assert.equal(turnStartReminderDue(true, false, 0.099), false)
  assert.equal(turnStartReminderDue(true, false, 0.10), true)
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
  const base = 'compress工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即压缩历史。'
  const text = reminderText({ tokens: 108_000, window: WINDOW, ratio: 108_000 / WINDOW })
  assert.equal(text, base)
  assert.match(text, /compress工具只能在每回合的第一次工具或命令调用时调用/)
  assert.match(text, /必须先考虑是否立即压缩历史/)
  assert.doesNotMatch(text, /自觉压缩提醒|来自自觉压缩工具|spans|摘要|锚点|请|token|百分比|普通|长上下文|低效区/)
  assert.equal(
    reminderText({ tokens: 300_000, window: WINDOW, ratio: 300_000 / WINDOW }),
    base,
  )
  assert.equal(
    reminderText({ tokens: 520_000, window: WINDOW, ratio: 520_000 / WINDOW }),
    base,
  )
})

test('the reminder names the protected current-turn anchor as the exclusive end', () => {
  const base = 'compress工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即压缩历史。'
  const end = formatAnchor('d7a3', 'O')
  const scope = `压缩从from锚点到${end}之前的历史；${end}锚点的内容不属于历史，不要写进摘要。`
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      protectedTurnAnchor: 'd7a3',
    }),
    `${base}${scope}`,
  )
  const next = formatAnchor('c9d1', 'O')
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: [],
      afterLastSummaryAnchor: 'c9d1',
      protectedTurnAnchor: 'd7a3',
    }),
    `${base}${scope}from只能选择${next}锚点。`,
  )
  assert.equal(
    reminderText({
      tokens: 700_000,
      window: WINDOW,
      ratio: 700_000 / WINDOW,
      protectedTurnAnchor: 'd7a3',
    }),
    `有效窗口已大于85%，必须先压缩一次再继续做事。${scope}`,
  )
})

test('above 85% effective context the reminder requires one compression', () => {
  const base = 'compress工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即压缩历史。'
  const below = reminderText({ tokens: 300_000, window: WINDOW, ratio: 300_000 / WINDOW })
  assert.equal(below, base)
  assert.doesNotMatch(below, /有效窗口已大于85%/)
  assert.equal(
    reminderText({
      tokens: 673_690,
      window: WINDOW,
      ratio: HIGH_PRESSURE_RATIO,
    }),
    base,
  )
  const above = reminderText({ tokens: 700_000, window: WINDOW, ratio: 700_000 / WINDOW })
  assert.equal(
    above,
    '有效窗口已大于85%，必须先压缩一次再继续做事。',
  )
  assert.doesNotMatch(above, /锚点|from/)
})

test('the reminder appends the summary-stack start constraint', () => {
  const base = 'compress工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即压缩历史。'
  const next = formatAnchor('c9d1', 'O')
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: [],
      afterLastSummaryAnchor: 'c9d1',
    }),
    `${base}from只能选择${next}锚点。`,
  )
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: ['a8c5', 'b7d2'],
      afterLastSummaryAnchor: 'c9d1',
    }),
    `${base}from只能选择摘要锚点或${next}锚点。`,
  )
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: ['a8c5'],
      afterLastSummaryAnchor: null,
    }),
    `${base}from只能选择摘要锚点。`,
  )
  assert.equal(
    reminderText({
      tokens: 700_000,
      window: WINDOW,
      ratio: 700_000 / WINDOW,
      summaryAnchors: ['a8c5'],
      afterLastSummaryAnchor: 'c9d1',
    }),
    `有效窗口已大于85%，必须先压缩一次再继续做事。from只能选择摘要锚点或${next}锚点。`,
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
    content: [{
      type: 'text',
      text: 'compress工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即压缩历史。',
    }],
    source: { kind: 'context-decay', form: 'notice', atTokens: 1234, ratio: 0.0017 },
  }, { surfaceOp: 'append' })
  const state = foldSession(session)
  assert.equal(state.lastReminderTokens, 1234)
  assert.equal(state.lastReminderTurn, 1)
})
