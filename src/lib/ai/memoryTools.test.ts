import { beforeEach, describe, expect, it, vi } from 'vitest'
import { agentMemoryApi, type AgentMemory } from '../agentMemoryApi'
import { cachedMemories, formatMemories, resetMemoryCache } from './memory'
import { forgetMemoryTool, listMemoriesTool, rememberTool } from './memoryTools'

vi.mock('../agentMemoryApi', () => ({
  agentMemoryApi: { list: vi.fn(), add: vi.fn(), remove: vi.fn() },
}))

const api = vi.mocked(agentMemoryApi)

const memory = (text: string): AgentMemory => ({
  id: `id-${text}`,
  text,
  created_at: 1,
  updated_at: 2,
})

const run = <T>(
  tool: { execute: (...a: never[]) => Promise<unknown> },
  args: unknown,
): Promise<{ content: { text: string }[]; details: T }> =>
  tool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: T
  }>

beforeEach(() => {
  vi.clearAllMocks()
  resetMemoryCache()
})

describe('remember —— 只存长期有效的约定', () => {
  it('写库、同步缓存，并把原文给确认卡干跑', async () => {
    api.add.mockResolvedValue(memory('金额单位用万元'))

    expect(rememberTool.permission).toBe('ask')
    expect(rememberTool.preview?.({ text: '金额单位用万元' })).toEqual({
      text: '记住：「金额单位用万元」',
    })

    const result = await run<{ saved: AgentMemory; total: number }>(rememberTool, {
      text: '金额单位用万元',
    })
    expect(api.add).toHaveBeenCalledWith('金额单位用万元', 'manual')
    expect(result.details.saved).toEqual(memory('金额单位用万元'))
    expect(cachedMemories().map((m) => m.text)).toEqual(['金额单位用万元'])
    expect(formatMemories()).toContain('金额单位用万元')
  })

  it('空内容也在前端拦一句（后端还会再拦）', () => {
    expect(rememberTool.preview?.({ text: '   ' })).toEqual({ text: '记住一条内容' })
  })
})

describe('forget_memory —— 按原文删，找不到就如实报错', () => {
  it('找到就删，并同步缓存', async () => {
    api.list.mockResolvedValue([memory('甲'), memory('乙')])
    api.remove.mockResolvedValue(true)

    const result = await run<{ forgotten: string }>(forgetMemoryTool, { text: '甲' })
    expect(api.remove).toHaveBeenCalledWith('id-甲')
    expect(result.details.forgotten).toBe('甲')
    expect(cachedMemories()).toEqual([])
  })

  it('找不到这条记忆 = 报错，不假装删掉了', async () => {
    api.list.mockResolvedValue([memory('甲')])
    await expect(run(forgetMemoryTool, { text: '丙' })).rejects.toThrow(/没有这条记忆/)
    expect(api.remove).not.toHaveBeenCalled()
  })

  it('后端说已经不在 = 也报错', async () => {
    api.list.mockResolvedValue([memory('甲')])
    api.remove.mockResolvedValue(false)
    await expect(run(forgetMemoryTool, { text: '甲' })).rejects.toThrow(/已经不在了/)
  })
})

describe('list_memories —— 用户问"你记得什么"', () => {
  it('返回全部（不只是上下文里那一小撮）', async () => {
    api.list.mockResolvedValue([memory('甲'), memory('乙')])
    const result = await run<{ count: number; memories: Array<{ text: string }> }>(
      listMemoriesTool,
      {},
    )
    expect(api.list).toHaveBeenCalledWith(100)
    expect(result.details.count).toBe(2)
    expect(result.details.memories.map((m) => m.text)).toEqual(['甲', '乙'])
  })

  it('只读工具：只读档下也在（不需要确认）', () => {
    expect(listMemoriesTool.permission).toBe('auto')
    expect(forgetMemoryTool.permission).toBe('ask')
  })
})
