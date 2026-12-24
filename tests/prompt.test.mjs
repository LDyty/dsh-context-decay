/**
 * Model-facing text consistency for the forgetting vocabulary: memory-first
 * guidance, one forget tool, and no leftover summary/compression wording.
 *
 * 中文：遗忘口径的模型可见文案一致性：自己的精炼记忆、唯一 forget 工具，不残留摘要/压缩措辞。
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

test('guidance uses the memory/forgetting vocabulary and keeps the three-part memory contract', () => {
  assert.match(GUIDANCE, /^上下文遗忘已启用。/)
  assert.match(GUIDANCE, /上下文中有两类带类型前缀的四字符锚点/)
  assert.match(GUIDANCE, /\| S# \| 精炼记忆块左锚点 \|/)
  assert.match(GUIDANCE, /\| F# \| 回合首条消息或已结束回合最后一条消息的锚点 \|/)
  assert.match(GUIDANCE, /锚点是定位句柄/)
  assert.match(GUIDANCE, /锚点会回收复用/)
  assert.match(GUIDANCE, /forget\(\{from, distilled-memory, topic\?\}\)/)
  assert.match(GUIDANCE, /描述：遗忘从 from 锚点到当前回合开始前最后一条历史的锚点（F# 或 S#）为止的历史，留下精炼后的记忆。/)
  assert.match(GUIDANCE, /from：必须是允许作起点的锚点（S# 或 F#）；例如 “⟦S#a8c5⟧”；也接受 “S#a8c5” 或 “a8c5”。具体可选范围以运行时提醒为准。/)
  assert.match(GUIDANCE, /distilled-memory：遗忘后留下的精炼记忆。这是 JSON 字符串：优先使用单引号或中文引号；需要双引号时进行转义。/)
  assert.match(GUIDANCE, /topic：可选短主题/)
  assert.match(GUIDANCE, /精炼记忆契约/)
  assert.match(GUIDANCE, /为之后的自己留下一份精炼记忆：即使没看过原文，也能自然接手、继续做事/)
  assert.match(GUIDANCE, /1\. 全貌与现状/)
  assert.match(GUIDANCE, /2\. 仍有效且影响后续的内容/)
  assert.match(GUIDANCE, /3\. 继续所需的材料/)
  assert.match(GUIDANCE, /始终可见或固定重复出现的规则设定不必写进记忆/)
  assert.match(GUIDANCE, /旧记忆中仍有效的内容可直接沿用/)
  assert.match(GUIDANCE, /只重新概括新增和变化/)
  assert.match(GUIDANCE, /同一内容只写一次，过时的就放下/)
  assert.match(GUIDANCE, /能随时重查的细节只留能找到它的线索/)
  assert.match(GUIDANCE, /每回合的第一次工具或命令调用时，就是你可以主动遗忘的时机；你必须考虑是否立即遗忘、遗忘多少/)
  assert.match(GUIDANCE, /失败后可连续修正重试/)
  assert.doesNotMatch(GUIDANCE, /摘要|压缩|compress|summary/i)
  assert.doesNotMatch(GUIDANCE, /O#|R#|【摘要锚点】|【首】/)
  assert.doesNotMatch(GUIDANCE, /高保真|自包含|唯一保留|唯一剩下的记录/)
  assert.doesNotMatch(GUIDANCE, /10%|15%|20%|85%|3000|字符上限/)
  assert.doesNotMatch(GUIDANCE, /spans|“end”|end 只/)
  assert.equal(HIGH_PRESSURE_RATIO, 0.85)
  assert.ok(GUIDANCE.length <= 2_500, `GUIDANCE is ${GUIDANCE.length} characters; expected <= 2500`)
})

test('forget is the only registered tool and its schema carries the memory terminology', () => {
  const tools = toolDefinitions()
  assert.deepEqual(Object.keys(tools), ['forget'])
  assert.equal(tools.compress, undefined)
  assert.equal(tools.drop, undefined)
  assert.equal(tools.context_status, undefined)
  assert.equal(
    tools.forget.description,
    '遗忘从 from 锚点到当前回合开始前最后一条历史的锚点（F# 或 S#）为止的历史，留下精炼后的记忆。',
  )
  assert.equal(
    tools.forget.parameters.properties.from.description,
    '必须是允许作起点的锚点（S# 或 F#）；例如 “⟦S#a8c5⟧”；也接受 “S#a8c5” 或 “a8c5”。具体可选范围以运行时提醒为准。',
  )
  assert.equal(
    tools.forget.parameters.properties['distilled-memory'].description,
    '遗忘后留下的精炼记忆。这是 JSON 字符串：优先使用单引号或中文引号；需要双引号时进行转义。',
  )
  assert.equal(tools.forget.parameters.properties.topic.description, '可选短主题。')
  assert.equal(tools.forget.output.schema.properties['遗忘'].type, 'object')
  assert.equal(tools.forget.output.schema.properties['压缩'], undefined)
  assert.equal(tools.forget.parameters.properties.summary, undefined)
  assert.equal(tools.forget.parameters.properties.spans, undefined)
  assert.equal(tools.forget.parameters.properties.to, undefined)
  assert.deepEqual(tools.forget.parameters.required, ['from', 'distilled-memory'])
  assert.equal(tools.forget.parameters.additionalProperties, false)
  const visible = JSON.stringify({
    description: tools.forget.description,
    properties: tools.forget.parameters.properties,
    output: tools.forget.output.schema,
  })
  assert.doesNotMatch(visible, /compress|summary|摘要|压缩|高保真|自包含|唯一保留|O#|R#/i)
})

test('the old English guidance and numbered warning bands are gone', () => {
  assert.doesNotMatch(GUIDANCE, /Context decay is enabled for this session/)
  assert.doesNotMatch(GUIDANCE, /warning level follows the current pressure band/)
  assert.doesNotMatch(GUIDANCE, /CRITICAL:/)
  assert.doesNotMatch(GUIDANCE, /drop\(\{from:/)
})
