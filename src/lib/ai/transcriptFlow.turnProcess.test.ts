import { describe, it, expect } from 'vitest'
import { buildTurnProcess } from './transcriptFlow'
import type { ChatItem, TurnUsage } from './transcript'

const usage = (over: Partial<TurnUsage> = {}): TurnUsage => ({
  calls: 1,
  input: 10,
  output: 20,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 30,
  cost: 0,
  models: ['m'],
  durationMs: 1_200,
  ...over,
})

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  id: 'i',
  index: 0,
  role: 'assistant',
  text: '',
  thinking: '',
  streaming: false,
  error: null,
  stopped: false,
  tools: [],
  ...over,
})

describe('buildTurnProcess', () => {
  it('按用户消息分轮；组头挂在第一条有步骤的 assistant 上', () => {
    const items = [
      item({ id: 'u1', role: 'user', text: '问' }),
      item({ id: 'a1', thinking: '想一下' }),
      item({
        id: 'a2',
        text: '答',
        turnUsage: usage({ wallDurationMs: 228_000 }),
      }),
    ]
    const view = buildTurnProcess(items, false)

    expect(view.infos).toHaveLength(1)
    const turn = view.infos[0]
    expect(turn.id).toBe('u1')
    expect(turn.hasProcess).toBe(true)
    expect(turn.firstProcessId).toBe('a1')
    expect(turn.complete).toBe(true)
    // DSH 的 `已完成，用时 3分48秒` 用墙上时间
    expect(turn.durationMs).toBe(228_000)
    expect(view.byItemId.get('a2')).toBe(turn)
  })

  it('没有步骤的轮不出组头（hasProcess=false）', () => {
    const view = buildTurnProcess(
      [item({ id: 'u', role: 'user' }), item({ id: 'a', text: '答', turnUsage: usage() })],
      false,
    )
    expect(view.infos[0].hasProcess).toBe(false)
    expect(view.infos[0].firstProcessId).toBeNull()
  })

  it('最后一轮还在跑时不算完成（组头等跑完才出）', () => {
    const items = [
      item({ id: 'u', role: 'user' }),
      item({
        id: 'a',
        thinking: '想',
        streaming: true,
        turnUsage: usage({ wallDurationMs: 5_000 }),
      }),
    ]
    const streaming = buildTurnProcess(items, true)
    expect(streaming.infos[0].complete).toBe(false)

    const settled = buildTurnProcess(
      items.map((x) => ({ ...x, streaming: false })),
      false,
    )
    expect(settled.infos[0].complete).toBe(true)
  })

  it('老会话没有墙上时间：退回模型净耗时；都没有就是 0', () => {
    const fallback = buildTurnProcess(
      [
        item({ id: 'u', role: 'user' }),
        item({ id: 'a', thinking: '想', turnUsage: usage({ durationMs: 65_000 }) }),
      ],
      false,
    )
    expect(fallback.infos[0].durationMs).toBe(65_000)

    const none = buildTurnProcess(
      [item({ id: 'u', role: 'user' }), item({ id: 'a', thinking: '想' })],
      false,
    )
    expect(none.infos[0].durationMs).toBe(0)
  })

  it('失败 / 停止会被标出来（组头据此换文案、不显示用时）', () => {
    const failed = buildTurnProcess(
      [item({ id: 'u', role: 'user' }), item({ id: 'a', thinking: '想', error: 'boom' })],
      false,
    )
    expect(failed.infos[0].failed).toBe(true)
    expect(failed.infos[0].complete).toBe(true)

    const stopped = buildTurnProcess(
      [item({ id: 'u', role: 'user' }), item({ id: 'a', thinking: '想', stopped: true })],
      false,
    )
    expect(stopped.infos[0].stopped).toBe(true)
  })

  it('历史轮一律已接收；最后一轮要等 turnUsage / 失败 / 停止', () => {
    const view = buildTurnProcess(
      [
        item({ id: 'u1', role: 'user' }),
        item({ id: 'a1', thinking: '第一步' }),
        item({ id: 'u2', role: 'user' }),
        item({ id: 'a2', thinking: '第二步' }),
      ],
      false,
    )
    expect(view.infos[0].complete).toBe(true)
    expect(view.infos[1].complete).toBe(false)
  })
})
