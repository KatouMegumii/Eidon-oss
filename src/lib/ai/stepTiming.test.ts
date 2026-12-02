import { describe, it, expect } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { applyFirstTokenTimings, recordFirstToken } from './stepTiming'

const assistant = (timestamp: number, over: Record<string, unknown> = {}): AgentMessage =>
  ({
    role: 'assistant',
    content: [],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'm',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp,
    ...over,
  }) as AgentMessage

describe('首 token 等待（TTFT）的观测', () => {
  it('只记第一次：一轮里后面的增量不覆盖', () => {
    const times = new Map<number, number>()
    recordFirstToken(times, 1_000, 1_400)
    recordFirstToken(times, 1_000, 9_999)
    expect(times.get(1_000)).toBe(1_400)
  })

  it('写回消息：只写助手消息、只补还没有值的，负数夹成 0', () => {
    const messages = [
      { role: 'user', content: 'hi', timestamp: 1_000 } as AgentMessage,
      assistant(2_000),
      assistant(3_000, { eidonTtftMs: 777 }),
    ]
    applyFirstTokenTimings(
      messages,
      new Map([
        [1_000, 1_500], // 用户消息不写
        [2_000, 2_250],
        [3_000, 3_900], // 已有值不动
        [4_000, 3_000], // 没这条消息
      ]),
    )
    expect((messages[0] as { eidonTtftMs?: number }).eidonTtftMs).toBeUndefined()
    expect((messages[1] as { eidonTtftMs?: number }).eidonTtftMs).toBe(250)
    expect((messages[2] as { eidonTtftMs?: number }).eidonTtftMs).toBe(777)
    expect(messages).toHaveLength(3)
  })

  it('观测时间早于请求开始：按 0 收（时钟抖动不产生负数）', () => {
    const message = assistant(5_000)
    applyFirstTokenTimings([message], new Map([[5_000, 4_000]]))
    expect((message as { eidonTtftMs?: number }).eidonTtftMs).toBe(0)
  })

  it('空表什么都不做', () => {
    const message = assistant(5_000)
    applyFirstTokenTimings([message], new Map())
    expect((message as { eidonTtftMs?: number }).eidonTtftMs).toBeUndefined()
  })
})
