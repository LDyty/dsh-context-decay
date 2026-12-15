/**
 * Malformed tool-call JSON retry routing.
 *
 * DSH 0.3.0 reports malformed tool arguments as INVALID_TOOL_ARGUMENTS;
 * earlier hosts reported MALFORMED_RESPONSE with a fixed message. The plugin
 * retries once per step for both, and leaves unrelated request errors alone.
 *
 * 中文：工具参数 JSON 非法时的重试路由。
 * DSH 0.3.0 用 INVALID_TOOL_ARGUMENTS 报告非法工具参数；更早的宿主用
 * MALFORMED_RESPONSE 加固定文案。插件对两者都在每个 step 重试一次，其余请求错误原样放行。
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../lib/index.js'

function requestErrorListener() {
  const listeners = new Map()
  const ctx = {
    get(name) {
      if (name === 'tools') return { register: () => () => {} }
      if (name === 'systemPrompt') return { section: () => () => {} }
      return undefined
    },
    provide: () => () => {},
    effect(fn) {
      return fn()
    },
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {}
    },
  }
  apply(ctx, {})
  const listener = listeners.get('agent/request-error')?.[0]
  assert.equal(typeof listener, 'function')
  return listener
}

const session = { id: 'session-retry' }
const payload = (code, message) => ({
  agent: { session },
  turn: 1,
  step: 1,
  failure: { code, message },
})

test('INVALID_TOOL_ARGUMENTS retries once per step', async () => {
  const listener = requestErrorListener()
  const next = async () => undefined
  const failure = payload('INVALID_TOOL_ARGUMENTS', 'Tool call "compress": Unexpected token')
  assert.deepEqual(await listener(failure, next), { kind: 'retry' })
  assert.equal(await listener(failure, next), undefined)
})

test('the pre-0.3.0 malformed tool-call error still retries', async () => {
  const listener = requestErrorListener()
  const next = async () => undefined
  const failure = payload('MALFORMED_RESPONSE', 'DeepSeek Messages stream: tool input is invalid JSON')
  assert.deepEqual(await listener(failure, next), { kind: 'retry' })
})

test('unrelated request errors pass through to the next listener', async () => {
  const listener = requestErrorListener()
  let calls = 0
  const next = async () => {
    calls += 1
    return { kind: 'other' }
  }
  assert.deepEqual(await listener(payload('RATE_LIMIT', 'busy'), next), { kind: 'other' })
  assert.equal(calls, 1)
})
