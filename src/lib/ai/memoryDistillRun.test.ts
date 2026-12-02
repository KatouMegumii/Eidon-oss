import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { agentMemoryApi } from '../agentMemoryApi'

const ask = vi.fn()

vi.mock('./agent', () => ({
  askModelOnce: (...args: unknown[]) => ask(...args),
}))
vi.mock('../agentMemoryApi', () => ({
  agentMemoryApi: { list: vi.fn(), add: vi.fn(), remove: vi.fn() },
}))

import { applyMemoryAdded, cachedMemories, resetMemoryCache } from './memory'
import { resetDistillProgress } from './memoryDistill'
import { runMemoryDistill, resetMemoryDistillRun } from './memoryDistillRun'
import { resetMemorySettings, setMemorySettings } from './memorySettings'

const api = vi.mocked(agentMemoryApi)

const user = (text: string): AgentMessage =>
  ({ role: 'user', content: text, timestamp: 1 }) as AgentMessage
const assistant = (text: string): AgentMessage =>
  ({ role: 'assistant', content: [{ type: 'text', text }], timestamp: 2 }) as never

/** 六轮完整对话（正好触发一次蒸馏）。 */
const sixTurns = Array.from({ length: 6 }, (_, i) => [user(`第${i}问`), assistant('答')]).flat()

beforeEach(() => {
  vi.clearAllMocks()
  resetMemoryCache()
  resetDistillProgress()
  resetMemoryDistillRun()
  resetMemorySettings()
  api.list.mockResolvedValue([])
  ask.mockResolvedValue('["金额单位统一用万元"]')
  api.add.mockImplementation(async (text: string, source: 'manual' | 'auto' = 'manual') => ({
    id: `id-${text}`,
    text,
    source,
    created_at: 1,
    updated_at: 2,
  }))
})

describe('runMemoryDistill —— 轮末自动蒸馏', () => {
  it('攒够轮数：问模型、写成 auto、同步缓存', async () => {
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' })

    expect(ask).toHaveBeenCalledTimes(1)
    expect(api.add).toHaveBeenCalledWith('金额单位统一用万元', 'auto')
    expect(cachedMemories().map((m) => m.text)).toEqual(['金额单位统一用万元'])
  })

  it('同一段不再重复跑（节流）', async () => {
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' })
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' })
    expect(ask).toHaveBeenCalledTimes(1)
  })

  it('换会话就重新开始攒（上一段的轮数不算进这一段的进度）', async () => {
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' })
    await runMemoryDistill({ sessionId: 's2', messages: sixTurns, modelId: 'm1' })
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('设置里关掉 = 一次调用都不发', async () => {
    setMemorySettings({ autoDistill: false })
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' })
    expect(ask).not.toHaveBeenCalled()
    expect(api.add).not.toHaveBeenCalled()
  })

  it('轮数不够 / 没模型 / 还没会话：什么都不做', async () => {
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns.slice(0, 4), modelId: 'm1' })
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: '' })
    await runMemoryDistill({ sessionId: null, messages: sixTurns, modelId: 'm1' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('模型答了空数组 / 或与已有记忆重复：不写库', async () => {
    ask.mockResolvedValue('[]')
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' })
    expect(api.add).not.toHaveBeenCalled()

    resetMemoryDistillRun()
    applyMemoryAdded({
      id: 'm1',
      text: '报表按周汇总',
      source: 'manual',
      created_at: 1,
      updated_at: 1,
    })
    ask.mockResolvedValue('["报表按周汇总"]')
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' })
    expect(api.add).not.toHaveBeenCalled()
  })

  it('模型调用失败：静默（不抛、不写）', async () => {
    ask.mockRejectedValue(new Error('network'))
    await expect(
      runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' }),
    ).resolves.toBeUndefined()
    expect(api.add).not.toHaveBeenCalled()
  })

  it('写库失败（例如存满）：停下，不把后面的也堆上去', async () => {
    ask.mockResolvedValue('["甲","乙"]')
    api.add.mockRejectedValueOnce(new Error('记忆已经存满'))
    await runMemoryDistill({ sessionId: 's1', messages: sixTurns, modelId: 'm1' })
    expect(api.add).toHaveBeenCalledTimes(1)
  })
})
