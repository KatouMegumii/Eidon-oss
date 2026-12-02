import { describe, it, expect } from 'vitest'
import type { ChatItem } from './transcript'
import {
  deriveContextBreakdown,
  deriveContextOccupancy,
  deriveLastPromptTokens,
  deriveSessionStats,
  deriveSessionUsage,
  formatCacheHitPercent,
  formatCompactDuration,
  formatCompactTokens,
  formatCnTokens,
  formatExactTokens,
  formatTokensPerSecond,
  sessionAverageTtft,
  sessionTokensPerSecond,
} from './sessionStats'

const item = (over: Partial<ChatItem> = {}): ChatItem => ({
  id: 'i1',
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

const usage = (input: number, cacheRead: number, cacheWrite: number, output: number) => ({
  input,
  cacheRead,
  cacheWrite,
  output,
})

describe('会话统计：从 transcript 折出来（DSH 口径）', () => {
  it('轮 / 步 / 模型用时 / 工具用时 / TTFT / 解码速度', () => {
    const items = [
      item({ id: 'u1', index: 0, role: 'user' }),
      item({
        id: 'a1',
        index: 1,
        usage: usage(100, 900, 0, 50),
        timing: { durationMs: 2_000, ttftMs: 500 },
        tools: [{ id: 't1', name: 'x', args: {}, status: 'ok', resultText: '', durationMs: 300 }],
      }),
      item({ id: 'u2', index: 2, role: 'user' }),
      item({
        id: 'a2',
        index: 3,
        usage: usage(200, 1_800, 100, 100),
        timing: { durationMs: 4_000, ttftMs: 1_000 },
      }),
    ]
    const stats = deriveSessionStats(items)
    expect(stats).toMatchObject({
      turns: 2,
      steps: 2,
      llmMs: 6_000,
      toolMs: 300,
      ttftMs: 1_500,
      ttftSteps: 2,
      // 解码时间 = (2000-500) + (4000-1000)；tok 只算量到解码时间的那两步
      decodeMs: 4_500,
      decodeTokens: 150,
    })
    expect(sessionTokensPerSecond(stats)).toBeCloseTo(33.33, 2)
    expect(sessionAverageTtft(stats)).toBe(750)
  })

  it('还在生成的那条（index = -1）不算进统计，老消息没读数就整项省略', () => {
    const stats = deriveSessionStats([
      item({ id: 'u1', role: 'user' }),
      item({ id: 'a1', index: 1, usage: usage(10, 0, 0, 5) }),
      item({
        id: 'streaming',
        index: -1,
        streaming: true,
        timing: { durationMs: 9_000, ttftMs: 100 },
      }),
    ])
    expect(stats.steps).toBe(1)
    expect(stats.llmMs).toBe(0)
    expect(stats.ttftSteps).toBe(0)
    expect(sessionTokensPerSecond(stats)).toBeNull()
    expect(sessionAverageTtft(stats)).toBeNull()
  })

  it('Token 用量：未缓存输入 / 缓存读写 / 输出，缓存命中只有全中才 100%', () => {
    const items = [
      item({ id: 'a1', index: 1, usage: usage(100, 900, 0, 50) }),
      item({ id: 'a2', index: 3, usage: usage(200, 1_800, 100, 100) }),
      item({ id: 'streaming', index: -1, streaming: true, usage: usage(9_999, 9_999, 0, 0) }),
    ]
    const u = deriveSessionUsage(items)
    expect(u).toMatchObject({
      uncachedInput: 300,
      cacheRead: 2_700,
      cacheWrite: 100,
      output: 150,
      billedInput: 3_100,
      total: 3_250,
      // 2700 / 3100 = 87.09…
      cacheHitPercent: '87',
    })
  })

  it('上下文占用取最后一条已落定助手消息的用量（输入已含之前全部对话）', () => {
    const items = [
      item({ id: 'a1', index: 1, usage: usage(100, 900, 0, 50) }),
      item({ id: 'a2', index: 3, usage: usage(200, 1_800, 100, 100) }),
    ]
    expect(deriveContextOccupancy(items, 200_000)).toEqual({
      percent: 1,
      usedTokens: 2_200,
      contextWindow: 200_000,
    })
    expect(deriveContextOccupancy([], 200_000)).toBeNull()
    expect(deriveContextOccupancy(items, 0)).toBeNull()
    expect(deriveContextOccupancy([item({ usage: usage(0, 0, 0, 0) })], 200_000)).toBeNull()
  })
})

describe('上下文分项（系统 / 工具 / 对话）', () => {
  it('估算值只给比例，绝对量按 provider 的 prompt 总数等比例缩放', () => {
    const rows = deriveContextBreakdown(
      { systemTokens: 100, toolsTokens: 400, messageTokens: 500 },
      10_000,
    )
    expect(rows).toEqual([
      { key: 'system', label: '系统提示词', tokens: 1_000, share: 0.1 },
      { key: 'tools', label: '工具定义', tokens: 4_000, share: 0.4 },
      { key: 'messages', label: '对话消息', tokens: 5_000, share: 0.5 },
    ])
    expect(rows!.reduce((sum, row) => sum + row.tokens, 0)).toBe(10_000)
  })

  it('四舍五入的零头补给最大的一块，三行之和仍等于总数', () => {
    const rows = deriveContextBreakdown({ systemTokens: 1, toolsTokens: 1, messageTokens: 1 }, 10)!
    expect(rows.reduce((sum, row) => sum + row.tokens, 0)).toBe(10)
  })

  it('没有构成 / prompt 为 0 → null（卡片退化成一整条）', () => {
    expect(deriveContextBreakdown(null, 1_000)).toBeNull()
    expect(
      deriveContextBreakdown({ systemTokens: 0, toolsTokens: 0, messageTokens: 0 }, 1_000),
    ).toBeNull()
    expect(
      deriveContextBreakdown({ systemTokens: 1, toolsTokens: 1, messageTokens: 1 }, 0),
    ).toBeNull()
  })

  it('deriveLastPromptTokens：取最后一条已落定助手消息的 prompt 部分（不含输出）', () => {
    const items = [
      item({ id: 'a1', index: 1, usage: usage(100, 900, 0, 50) }),
      item({ id: 'a2', index: 3, usage: usage(200, 1_800, 100, 100) }),
      item({ id: 'streaming', index: -1, streaming: true, usage: usage(9_999, 9_999, 0, 0) }),
    ]
    expect(deriveLastPromptTokens(items)).toBe(2_100)
    expect(deriveLastPromptTokens([item({ role: 'user' })])).toBe(0)
  })
})

describe('会话统计的格式化（照 DSH）', () => {
  it('紧凑 token：K / M 各留到一位', () => {
    expect(formatCompactTokens(999)).toBe('999')
    expect(formatCompactTokens(1_200)).toBe('1.2K')
    expect(formatCompactTokens(12_000)).toBe('12K')
    expect(formatCompactTokens(6_921_000)).toBe('6.9M')
    expect(formatCompactTokens(250_000_000)).toBe('250M')
  })

  it('精确 token 有千分位；速度 ≥10 取整、<10 一位小数', () => {
    expect(formatExactTokens(6_932_331)).toBe('6,932,331')
    // 带单位后保留一位小数：万 / 亿（2026-11-18）。
    expect(formatCnTokens(9_999)).toBe('9,999')
    expect(formatCnTokens(15_300)).toBe('1.5万')
    expect(formatCnTokens(1_117_852)).toBe('111.8万')
    expect(formatCnTokens(120_000_000)).toBe('1.2亿')
    expect(formatExactTokens(999)).toBe('999')
    expect(formatTokensPerSecond(243.4)).toBe('243')
    expect(formatTokensPerSecond(9.87)).toBe('9.9')
  })

  it('紧凑时长：不足一分钟是 45.2秒，其余 2分42秒', () => {
    expect(formatCompactDuration(45_200)).toBe('45.2秒')
    expect(formatCompactDuration(6_000)).toBe('6秒')
    expect(formatCompactDuration(162_000)).toBe('2分42秒')
  })

  it('缓存命中：差一点也不能显示成 100%', () => {
    expect(formatCacheHitPercent(900, 1_000)).toBe('90')
    expect(formatCacheHitPercent(1_000, 1_000)).toBe('100')
    expect(formatCacheHitPercent(9_999, 10_000)).toBe('99.99')
    expect(formatCacheHitPercent(0, 0)).toBeNull()
    expect(formatCacheHitPercent(0, 100)).toBe('0')
    // 用量弹窗用一位小数（DSH 的 TurnUsagePanel）
    expect(formatCacheHitPercent(863, 1_000, 1)).toBe('86.3')
    expect(formatCacheHitPercent(980, 1_000, 1)).toBe('98')
    expect(formatCacheHitPercent(1_000, 1_000, 1)).toBe('100')
  })
})
