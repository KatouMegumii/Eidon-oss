import { beforeEach, describe, expect, it, vi } from 'vitest'
import { agentMemoryApi, type AgentMemory } from '../agentMemoryApi'
import {
  applyMemoryAdded,
  applyMemoryRemoved,
  cachedMemories,
  ensureMemoriesLoaded,
  formatMemories,
  MAX_CONTEXT_MEMORIES,
  resetMemoryCache,
} from './memory'

vi.mock('../agentMemoryApi', () => ({
  agentMemoryApi: { list: vi.fn(), add: vi.fn(), remove: vi.fn() },
}))

const api = vi.mocked(agentMemoryApi)

const memory = (text: string, over: Partial<AgentMemory> = {}): AgentMemory => ({
  id: `id-${text}`,
  text,
  created_at: 1,
  updated_at: 2,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  resetMemoryCache()
})

describe('ensureMemoriesLoaded —— 读一次进内存，请求路径上不再读', () => {
  it('读到之后缓存住，并发调用只发一次请求', async () => {
    api.list.mockResolvedValue([memory('金额单位用万元')])
    await Promise.all([ensureMemoriesLoaded(), ensureMemoriesLoaded()])
    await ensureMemoriesLoaded()

    expect(api.list).toHaveBeenCalledTimes(1)
    expect(cachedMemories()).toHaveLength(1)
  })

  it('读失败 = 空，不抛（记忆不该让第一轮请求失败）', async () => {
    api.list.mockRejectedValue(new Error('db down'))
    await expect(ensureMemoriesLoaded()).resolves.toBeUndefined()
    expect(cachedMemories()).toEqual([])
  })
})

describe('缓存随工具写入 / 删除同步', () => {
  it('新增排到最前，同 id 不重复', () => {
    api.list.mockResolvedValue([memory('旧的')])
    return ensureMemoriesLoaded().then(() => {
      applyMemoryAdded(memory('新的'))
      applyMemoryAdded(memory('新的', { updated_at: 99 }))
      expect(cachedMemories().map((m) => m.text)).toEqual(['新的', '旧的'])
    })
  })

  it('删除只去掉那一条', async () => {
    api.list.mockResolvedValue([memory('甲'), memory('乙')])
    await ensureMemoriesLoaded()
    applyMemoryRemoved('id-甲')
    expect(cachedMemories().map((m) => m.text)).toEqual(['乙'])
  })
})

describe('formatMemories —— 给模型的那一块', () => {
  it('没有记忆就不占 token', () => {
    expect(formatMemories([])).toBeNull()
  })

  it('只列文字，不列 id（忘掉按原文匹配）', () => {
    const block = formatMemories([memory('金额单位用万元')]) ?? ''
    expect(block).toContain('- 金额单位用万元')
    expect(block).not.toContain('id-')
    expect(block).toContain('无关就别硬套')
  })

  it('条数超上限：截断并如实说还有几条', () => {
    const many = Array.from({ length: MAX_CONTEXT_MEMORIES + 3 }, (_, i) => memory(`记忆${i}`))
    const block = formatMemories(many) ?? ''
    expect(block).toContain('另有 3 条没列')
    expect(block).not.toContain(`记忆${MAX_CONTEXT_MEMORIES + 2}`)
  })

  it('字符预算按整条收：放不下就停，不截半句', () => {
    const long = 'x'.repeat(900)
    const block = formatMemories([memory(long), memory(long), memory('短的')]) ?? ''
    expect(block).toContain(long) // 第一条整条进
    expect(block).not.toContain('短的') // 第二条已经放不下
    expect(block).toContain('另有 2 条没列')
  })
})
