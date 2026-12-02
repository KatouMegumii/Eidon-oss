import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { createToolStartLedger, stampTurnDurationOn } from './messageStamps'

const assistant = (calls: string[], over: Record<string, unknown> = {}): AgentMessage =>
  ({
    role: 'assistant',
    content: calls.map((id) => ({ type: 'toolCall', id, name: 'x', arguments: {} })),
    timestamp: 1,
    ...over,
  }) as unknown as AgentMessage

const starts = (message: AgentMessage): Record<string, number> | undefined =>
  (message as AgentMessage & { eidonToolStarts?: Record<string, number> }).eidonToolStarts

describe('工具派发时刻', () => {
  it('从没见过的历史会话一条都不补（打开老会话不会把时间线拉成几个月）', () => {
    const stamp = createToolStartLedger()
    const history = assistant(['t1'])
    stamp([history], undefined, 5_000)
    expect(starts(history)).toBeUndefined()
  })

  it('流结束后 pi 换了消息对象：账本把最早那次的值补回去', () => {
    const stamp = createToolStartLedger()
    const live = assistant(['t1'])
    stamp([], live, 5_000)
    // 定型时 pi 浅拷贝出另一个对象，标记丢了；这一趟运行里见过，就该补回来
    const finalized = assistant(['t1'])
    stamp([finalized], undefined, 7_000)
    expect(starts(finalized)).toEqual({ t1: 5_000 })
  })

  it('运行中的工具在派发那一刻记一笔，随后不覆盖', () => {
    const stamp = createToolStartLedger()
    const live = assistant(['t1'])
    stamp([], live, 5_000)
    expect(starts(live)).toEqual({ t1: 5_000 })

    stamp([], live, 9_000)
    expect(starts(live)).toEqual({ t1: 5_000 })
  })

  it('pi 重建流式对象时取最早观测值', () => {
    const stamp = createToolStartLedger()
    const first = assistant(['t1'])
    stamp([], first, 5_000)
    const rebuilt = assistant(['t1'])
    stamp([], rebuilt, 7_000)
    expect(starts(rebuilt)).toEqual({ t1: 5_000 })
  })

  it('老消息上已有的值不覆盖', () => {
    const stamp = createToolStartLedger()
    const live = assistant(['t1'], { eidonToolStarts: { t1: 123 } })
    stamp([], live, 5_000)
    expect(starts(live)).toEqual({ t1: 123 })
  })
})

describe('轮末墙上时间', () => {
  it('写在这一轮最后一条 assistant 上，只写一次，且不短于 1 秒', () => {
    const first = assistant([])
    const last = assistant([])
    stampTurnDurationOn([first, last], 1_000, 1_200)
    expect((last as AgentMessage & { eidonTurnDurationMs?: number }).eidonTurnDurationMs).toBe(
      1_000,
    )
    expect(
      (first as AgentMessage & { eidonTurnDurationMs?: number }).eidonTurnDurationMs,
    ).toBeUndefined()

    stampTurnDurationOn([first, last], 1_000, 9_000)
    expect((last as AgentMessage & { eidonTurnDurationMs?: number }).eidonTurnDurationMs).toBe(
      1_000,
    )
  })

  it('没有起点就不写（量不到就不编）', () => {
    const message = assistant([])
    stampTurnDurationOn([message], null)
    expect(
      (message as AgentMessage & { eidonTurnDurationMs?: number }).eidonTurnDurationMs,
    ).toBeUndefined()
  })
})
