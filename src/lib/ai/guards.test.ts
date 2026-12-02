/**
 * 回路护栏的契约（2026-11-12）。
 *
 * 三条规则的判定全部从会话历史里算，所以这里不搭 agent、不等网络：喂一段历史，
 * 断言"该不该拦、理由说不说得清"。真实踩到的形状见 `guards.ts` 顶部注释。
 */
import { describe, it, expect } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import {
  guardToolCall,
  MAX_TOOL_CALLS,
  SAME_CALL_FAILS,
  SAME_TOOL_FAILS,
  stableKey,
  toolCallsInRun,
} from './guards'

const user = (): AgentMessage => ({ role: 'user', content: [] }) as unknown as AgentMessage

const call = (id: string, name: string, args: unknown = {}) =>
  ({ type: 'toolCall', id, name, arguments: args }) as never

const assistant = (...calls: ReturnType<typeof call>[]): AgentMessage =>
  ({ role: 'assistant', content: calls }) as unknown as AgentMessage

const result = (toolCallId: string, isError = false): AgentMessage =>
  ({ role: 'toolResult', toolCallId, isError, content: [] }) as unknown as AgentMessage

describe('stableKey · 参数比对不受键序影响', () => {
  it('同样的参数、顺序不同，算同一个调用', () => {
    expect(stableKey({ a: 1, b: 2 })).toBe(stableKey({ b: 2, a: 1 }))
    expect(stableKey({ a: [1, { c: 3, d: 4 }] })).toBe(stableKey({ a: [1, { d: 4, c: 3 }] }))
  })

  it('不同的参数一定不同', () => {
    expect(stableKey({ page_id: 'p1' })).not.toBe(stableKey({ page_id: 'p2' }))
  })
})

describe('护栏 · 只算这一次请求', () => {
  it('用户消息之前的历史不计数', () => {
    const messages = [
      assistant(call('c1', 'list_pages')),
      result('c1'),
      user(),
      assistant(call('c2', 'list_datasets')),
    ]
    expect(toolCallsInRun(messages)).toBe(1)
  })
})

describe('护栏 · 最大步数', () => {
  const many = (count: number) => {
    const messages: AgentMessage[] = [user()]
    for (let index = 0; index < count; index += 1) {
      messages.push(assistant(call(`c${index}`, 'list_datasets')))
    }
    return messages
  }

  it('没到上限就放行', () => {
    expect(guardToolCall(many(MAX_TOOL_CALLS - 1), { name: 'list_datasets', arguments: {} })).toBe(
      undefined,
    )
  })

  it('超了就拦，并且**结束这一段**（不是继续赌第 41 次）', () => {
    const verdict = guardToolCall(many(MAX_TOOL_CALLS + 1), {
      name: 'list_datasets',
      arguments: {},
    })
    expect(verdict?.block).toBe(true)
    expect(verdict?.terminate).toBe(true)
    expect(verdict?.reason).toContain(String(MAX_TOOL_CALLS))
  })
})

describe('护栏 · 原样重试', () => {
  const looping = (fails: number) => {
    const messages: AgentMessage[] = [user()]
    for (let index = 0; index < fails; index += 1) {
      messages.push(assistant(call(`c${index}`, 'list_pages', { limit: 10 })))
      messages.push(result(`c${index}`, true))
    }
    return messages
  }

  it('同一个工具 + 同样参数失败两次之后再调就拦下', () => {
    expect(
      guardToolCall(looping(SAME_CALL_FAILS - 1), { name: 'list_pages', arguments: { limit: 10 } }),
    ).toBeUndefined()

    const verdict = guardToolCall(looping(SAME_CALL_FAILS), {
      name: 'list_pages',
      arguments: { limit: 10 },
    })
    expect(verdict?.block).toBe(true)
    expect(verdict?.reason).toContain('同样的参数')
    // 这条不 terminate：换个参数还有救
    expect(verdict?.terminate).toBeUndefined()
  })

  it('换了参数就不算"原样重试"（但连续失败仍会触发另一条）', () => {
    const messages = looping(SAME_CALL_FAILS)
    const verdict = guardToolCall(messages, { name: 'list_pages', arguments: { limit: 99 } })
    // 参数变了 → 不是"同参数"那条；还没到连续失败三次
    expect(verdict).toBeUndefined()
  })

  it('参数顺序不同也算同一个调用', () => {
    const messages: AgentMessage[] = [user()]
    messages.push(assistant(call('c1', 'read_page', { page_id: 'p1', depth: 1 })))
    messages.push(result('c1', true))
    messages.push(assistant(call('c2', 'read_page', { depth: 1, page_id: 'p1' })))
    messages.push(result('c2', true))

    const verdict = guardToolCall(messages, {
      name: 'read_page',
      arguments: { page_id: 'p1', depth: 1 },
    })
    expect(verdict?.block).toBe(true)
  })

  it('成功过的调用不算失败', () => {
    const messages: AgentMessage[] = [user()]
    messages.push(assistant(call('c1', 'list_pages', { limit: 10 })))
    messages.push(result('c1', false))
    messages.push(assistant(call('c2', 'list_pages', { limit: 10 })))
    messages.push(result('c2', false))

    expect(
      guardToolCall(messages, { name: 'list_pages', arguments: { limit: 10 } }),
    ).toBeUndefined()
  })
})

describe('护栏 · 同一工具连续失败', () => {
  it('参数一直在换，但连着失败三次就拦', () => {
    const messages: AgentMessage[] = [user()]
    for (let index = 0; index < SAME_TOOL_FAILS; index += 1) {
      messages.push(assistant(call(`c${index}`, 'list_pages', { limit: index + 1 })))
      messages.push(result(`c${index}`, true))
    }

    const verdict = guardToolCall(messages, { name: 'list_pages', arguments: { limit: 999 } })
    expect(verdict?.block).toBe(true)
    expect(verdict?.reason).toContain('连续失败')
  })

  it('中间成功过一次就重新计数', () => {
    const messages: AgentMessage[] = [user()]
    for (let index = 0; index < SAME_TOOL_FAILS - 1; index += 1) {
      messages.push(assistant(call(`a${index}`, 'list_pages', { limit: index + 1 })))
      messages.push(result(`a${index}`, true))
    }
    messages.push(assistant(call('ok', 'list_pages', { limit: 7 })))
    messages.push(result('ok', false))
    messages.push(assistant(call('b1', 'list_pages', { limit: 8 })))
    messages.push(result('b1', true))

    expect(guardToolCall(messages, { name: 'list_pages', arguments: { limit: 9 } })).toBeUndefined()
  })
})

describe('护栏 · 空历史', () => {
  it('没有历史就放行（首次调用不该被拦）', () => {
    expect(guardToolCall([], { name: 'list_datasets', arguments: {} })).toBeUndefined()
  })
})
