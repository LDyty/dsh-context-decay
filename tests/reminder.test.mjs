/**
 * Turn-start reminders for context forgetting: one per new turn at or above
 * 10% effective pressure, a forced forget above 80%, and an oldest-memory-only
 * start when the memory stack exceeds 15% of the effective window.
 *
 * 中文：上下文遗忘的回合开始提醒：有效窗口压力达到 10% 时每回合一条，超过 80% 时要求先遗忘；
 * 精炼记忆栈超过有效窗口 15% 时只允许从最早的记忆锚点开始。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatAnchor } from '../lib/anchor.js'
import { MEMORY_STACK_MERGE_RATIO } from '../lib/blocks.js'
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
const MERGE_ADVICE = '更老旧的记忆必须收成一份更精炼的记忆，依据重要性决定留下哪些细节、记到多详细。'

test('10% of the effective window is the reminder floor and 15% is the memory-stack merge threshold', () => {
  assert.equal(REMINDER_MIN_RATIO, 0.10)
  assert.equal(MEMORY_STACK_MERGE_RATIO, 0.15)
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
  assert.equal(reminderTierHint('long'), '性能渐降，建议遗忘')
  assert.equal(reminderTierHint('low-efficiency'), '性能明显下降，优先遗忘')
})

test('the reminder is a short new-turn prompt with no token or tier detail', () => {
  const base = 'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即遗忘从from锚点开始的历史。'
  const text = reminderText({ tokens: 108_000, window: WINDOW, ratio: 108_000 / WINDOW })
  assert.equal(text, base)
  assert.match(text, /forget工具只能在每回合的第一次工具或命令调用时调用/)
  assert.match(text, /必须先考虑是否立即遗忘从from锚点开始的历史/)
  assert.doesNotMatch(text, /compress|自觉压缩|摘要|压缩|spans|请|token|百分比|普通|长上下文|低效区|⟦/)
  assert.equal(
    reminderText({ tokens: 300_000, window: WINDOW, ratio: 300_000 / WINDOW }),
    base,
  )
  assert.equal(
    reminderText({ tokens: 520_000, window: WINDOW, ratio: 520_000 / WINDOW }),
    base,
  )
})

test('the reminder names the inclusive history-end anchor without an exclusion note', () => {
  const lead = 'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即'
  const end = formatAnchor('d7a3', 'F')
  const scope = `遗忘从from锚点到${end}锚点的历史。`
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      historyEndAnchor: { anchor: 'd7a3', kind: 'F' },
    }),
    `${lead}${scope}`,
  )
  const next = formatAnchor('c9d1', 'F')
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: [],
      afterLastSummaryAnchor: 'c9d1',
      historyEndAnchor: { anchor: 'd7a3', kind: 'F' },
    }),
    `${lead}遗忘从from锚点（from只能选择${next}锚点）到${end}锚点的历史。`,
  )
  assert.equal(
    reminderText({
      tokens: 700_000,
      window: WINDOW,
      ratio: 700_000 / WINDOW,
      historyEndAnchor: { anchor: 'd7a3', kind: 'F' },
    }),
    `有效窗口已大于80%，必须先遗忘一次再继续做事。${scope}`,
  )
})

test('the reminder can name a memory block as the inclusive history end', () => {
  const lead = 'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即'
  const end = formatAnchor('e3f4', 'S')
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: ['a8c5', 'e3f4'],
      afterLastSummaryAnchor: null,
      historyEndAnchor: { anchor: 'e3f4', kind: 'S' },
    }),
    `${lead}遗忘从from锚点（from只能选择S#锚点）到${end}锚点的历史。`,
  )
  assert.doesNotMatch(
    reminderText({
      tokens: 700_000,
      window: WINDOW,
      ratio: 700_000 / WINDOW,
      historyEndAnchor: { anchor: 'e3f4', kind: 'S' },
    }),
    /之前的历史|锚点的内容不属于历史/,
  )
})

test('above 80% effective context the reminder requires one forgetting', () => {
  const base = 'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即遗忘从from锚点开始的历史。'
  const below = reminderText({ tokens: 300_000, window: WINDOW, ratio: 300_000 / WINDOW })
  assert.equal(below, base)
  assert.doesNotMatch(below, /有效窗口已大于80%/)
  assert.equal(
    reminderText({
      tokens: 634_061,
      window: WINDOW,
      ratio: HIGH_PRESSURE_RATIO,
    }),
    base,
  )
  const above = reminderText({ tokens: 700_000, window: WINDOW, ratio: 700_000 / WINDOW })
  assert.equal(
    above,
    '有效窗口已大于80%，必须先遗忘一次再继续做事。遗忘从from锚点开始的历史。',
  )
  assert.doesNotMatch(above, /从from锚点到/)
})

test('the reminder embeds the ordinary memory-stack start constraint in the forgetting sentence', () => {
  const lead = 'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即'
  const next = formatAnchor('c9d1', 'F')
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: [],
      afterLastSummaryAnchor: 'c9d1',
    }),
    `${lead}遗忘从from锚点（from只能选择${next}锚点）开始的历史。`,
  )
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: ['a8c5', 'b7d2'],
      afterLastSummaryAnchor: 'c9d1',
    }),
    `${lead}遗忘从from锚点（from只能选择S#锚点或${next}锚点）开始的历史。`,
  )
  assert.equal(
    reminderText({
      tokens: 300_000,
      window: WINDOW,
      ratio: 300_000 / WINDOW,
      summaryAnchors: ['a8c5'],
      afterLastSummaryAnchor: null,
    }),
    `${lead}遗忘从from锚点（from只能选择S#锚点）开始的历史。`,
  )
  assert.equal(
    reminderText({
      tokens: 700_000,
      window: WINDOW,
      ratio: 700_000 / WINDOW,
      summaryAnchors: ['a8c5'],
      afterLastSummaryAnchor: 'c9d1',
    }),
    `有效窗口已大于80%，必须先遗忘一次再继续做事。遗忘从from锚点（from只能选择S#锚点或${next}锚点）开始的历史。`,
  )
})

test('an over-15% memory stack restricts the start to the oldest memory and asks for distillation', () => {
  const end = formatAnchor('d7a3', 'F')
  const scope = `遗忘从from锚点（from只能选择最早的记忆锚点${formatAnchor('a8c5', 'S')}锚点）到${end}锚点的历史。`
  const text = reminderText({
    tokens: 300_000,
    window: WINDOW,
    ratio: 300_000 / WINDOW,
    historyEndAnchor: { anchor: 'd7a3', kind: 'F' },
    summaryAnchors: ['a8c5', 'b7d2'],
    afterLastSummaryAnchor: 'c9d1',
    mergeRequired: true,
  })
  assert.equal(
    text,
    'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即'
      + scope
      + MERGE_ADVICE,
  )
  assert.doesNotMatch(text, /from只能选择S#锚点或|from只能选择⟦F#/)
  assert.doesNotMatch(text, /15%|3000|字符上限|上限.*字符|×/)

  const high = reminderText({
    tokens: 700_000,
    window: WINDOW,
    ratio: 700_000 / WINDOW,
    historyEndAnchor: { anchor: 'd7a3', kind: 'F' },
    summaryAnchors: ['a8c5', 'b7d2'],
    afterLastSummaryAnchor: 'c9d1',
    mergeRequired: true,
  })
  assert.equal(
    high,
    `有效窗口已大于80%，必须先遗忘一次再继续做事。${scope}${MERGE_ADVICE}`,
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
      text: 'forget工具只能在每回合的第一次工具或命令调用时调用；在调用任何其他工具或命令前，必须先考虑是否立即遗忘从from锚点开始的历史。',
    }],
    source: { kind: 'context-decay', form: 'notice', atTokens: 1234, ratio: 0.0017 },
  }, { surfaceOp: 'append' })
  const state = foldSession(session)
  assert.equal(state.lastReminderTokens, 1234)
  assert.equal(state.lastReminderTurn, 1)
})
