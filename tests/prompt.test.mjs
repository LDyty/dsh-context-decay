/**
 * Model-facing text consistency: concise Chinese guidance, single-anchor
 * compress, positive wording, and no leftover drop/tier instructions.
 *
 * 中文：模型可见文案一致性：简洁中文 guidance、单锚点 compress、正向描述，
 * 没有残留的 drop/分级说明。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fakePluginContext } from './helpers.mjs'
import { StateCache } from '../lib/state.js'
import { resolveConfig } from '../lib/config.js'
import { registerTools } from '../lib/tools.js'
import { GUIDANCE, HIGH_PRESSURE_RATIO } from '../lib/prompt.js'

function toolDefinitions() {
  const ctx = fakePluginContext()
  registerTools(ctx, {
    config: resolveConfig({}),
    stateOf: session => new StateCache().stateOf(session),
    log: () => {},
  })
  return Object.fromEntries(ctx.registered.map(definition => [definition.name, definition]))
}

test('guidance is concise and explains anchors, the single from boundary, and the summary contract', () => {
  assert.match(GUIDANCE, /^上下文自觉压缩已启用。/)
  assert.match(GUIDANCE, /上下文中有两类带类型前缀的四字符锚点/)
  assert.match(GUIDANCE, /\| S# \| 摘要块左锚点 \|/)
  assert.match(GUIDANCE, /\| F# \| 回合首条消息锚点（最新的 F# 是当前回合起点） \|/)
  assert.match(GUIDANCE, /锚点是定位句柄/)
  assert.match(GUIDANCE, /锚点会回收复用/)
  assert.match(GUIDANCE, /compress\(\{from, summary, topic\?\}\)/)
  assert.match(GUIDANCE, /描述：压缩从 from 锚点到最新回合首个消息锚点（F#）之前的所有历史，生成一份可接手的摘要。/)
  assert.match(GUIDANCE, /from：必须是允许作起点的锚点（S# 或 F#）；例如 “⟦S#a8c5⟧”；也接受 “S#a8c5” 或 “a8c5”。具体可选范围以运行时提醒为准。/)
  assert.match(GUIDANCE, /summary：替换被压缩历史的摘要。这是 JSON 字符串：优先使用单引号或中文引号；需要双引号时进行转义。/)
  assert.match(GUIDANCE, /topic：可选短主题/)
  assert.doesNotMatch(GUIDANCE, /返回：/)
  assert.match(GUIDANCE, /摘要契约/)
  assert.match(GUIDANCE, /写一份没看过原文也可接手、自然继续的上下文/)
  assert.match(GUIDANCE, /1\. 全貌与现状/)
  assert.match(GUIDANCE, /2\. 仍有效且影响后续的内容/)
  assert.match(GUIDANCE, /3\. 继续所需的材料/)
  assert.match(GUIDANCE, /始终可见或固定重复出现的规则设定不必写进摘要/)
  assert.match(GUIDANCE, /旧摘要中仍有效的内容可直接沿用/)
  assert.match(GUIDANCE, /只重新概括新增和变化/)
  assert.match(GUIDANCE, /能随时重查的细节只留定位方式/)
  assert.match(GUIDANCE, /每回合的第一次工具或命令调用时，就是自觉压缩工具调用窗口；你必须考虑是否立即压缩、压缩多少/)
  assert.match(GUIDANCE, /失败后可连续修正重试/)
  assert.doesNotMatch(GUIDANCE, /其他工具执行后/)
  assert.doesNotMatch(GUIDANCE, /10%|20%/)
  assert.doesNotMatch(GUIDANCE, /32\.30|256K\/793K|384K|85%/)
  assert.doesNotMatch(GUIDANCE, /未超过时可选任意锚点/)
  assert.doesNotMatch(GUIDANCE, /上下文中的锚点|上下文中的消息锚点|可见消息锚点|可见锚点|最老/)
  assert.equal(HIGH_PRESSURE_RATIO, 0.85)
  assert.doesNotMatch(GUIDANCE, /O#|R#|【摘要锚点】|【首】/)
  assert.doesNotMatch(GUIDANCE, /高保真|自包含|唯一保留|唯一剩下的记录/)
  assert.doesNotMatch(GUIDANCE, /每开始新的一轮/)
  assert.doesNotMatch(GUIDANCE, /已有摘要|更高层级|更高 tier/)
  assert.doesNotMatch(GUIDANCE, /spans/)
  assert.doesNotMatch(GUIDANCE, /\bto\b/)
  assert.doesNotMatch(GUIDANCE, /“end”|end 只/)
  assert.ok(GUIDANCE.length <= 2_500, `GUIDANCE is ${GUIDANCE.length} characters; expected <= 2500`)
})

test('compress is the only registered tool and its schema has one from boundary', () => {
  const tools = toolDefinitions()
  assert.equal(tools.drop, undefined)
  assert.equal(tools.context_status, undefined)
  assert.equal(
    tools.compress.description,
    '压缩从 from 锚点到最新回合首个消息锚点（F#）之前的所有历史，生成一份可接手的摘要。',
  )
  assert.equal(
    tools.compress.parameters.properties.from.description,
    '必须是允许作起点的锚点（S# 或 F#）；例如 “⟦S#a8c5⟧”；也接受 “S#a8c5” 或 “a8c5”。具体可选范围以运行时提醒为准。',
  )
  assert.equal(
    tools.compress.parameters.properties.summary.description,
    '替换被压缩历史的摘要。这是 JSON 字符串：优先使用单引号或中文引号；需要双引号时进行转义。',
  )
  assert.equal(tools.compress.parameters.properties.topic.description, '可选短主题。')
  assert.equal(tools.compress.output.schema.description, undefined)
  assert.doesNotMatch(tools.compress.description, /spans|\bto\b|“end”/)
  assert.equal(tools.compress.parameters.properties.spans, undefined)
  assert.equal(tools.compress.parameters.properties.to, undefined)
  assert.deepEqual(tools.compress.parameters.required, ['from', 'summary'])
  assert.equal(tools.compress.parameters.additionalProperties, false)
  assert.doesNotMatch(tools.compress.description, /高保真|自包含|唯一保留|O#|R#/)
  assert.doesNotMatch(tools.compress.parameters.properties.summary.description, /高保真|自包含|唯一保留|O#|R#/)
})

test('the old English guidance and numbered warning bands are gone', () => {
  assert.doesNotMatch(GUIDANCE, /Context decay is enabled for this session/)
  assert.doesNotMatch(GUIDANCE, /warning level follows the current pressure band/)
  assert.doesNotMatch(GUIDANCE, /CRITICAL:/)
  assert.doesNotMatch(GUIDANCE, /drop\(\{from:/)
})

test('model-facing guidance has no legacy anchor or summary-label wording', () => {
  const tools = toolDefinitions()
  for (const text of [GUIDANCE, tools.compress.description]) {
    assert.doesNotMatch(text, /O#|R#|【摘要锚点】|【首】|高保真|自包含|唯一保留/)
  }
})
