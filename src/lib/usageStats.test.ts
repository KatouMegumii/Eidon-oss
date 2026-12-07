import { describe, it, expect } from 'vitest'
import type { TokenPoint } from './agentSessionApi'
import { buildUsageReport, formatDuration } from './usageStats'

/** 2026-11-17 是周二；本周从 11-16（周一）起算。 */
const NOW = new Date(2026, 10, 17, 12)
const at = (day: number, hour = 12) => Math.round(new Date(2026, 10, day, hour).getTime() / 1000)
const p = (point: Partial<TokenPoint> & { at: number; tokens: number }): TokenPoint => point

const points: TokenPoint[] = [
  p({
    at: at(16, 9),
    tokens: 100,
    input: 50,
    cache_read: 50,
    model: 'm1',
    cost: 1,
    session_id: 's1',
  }),
  p({
    at: at(16, 10),
    tokens: 200,
    input: 100,
    cache_read: 100,
    model: 'm1',
    cost: 2,
    session_id: 's1',
  }),
  p({ at: at(15), tokens: 300, input: 300, model: null, cost: null, session_id: 's2' }),
  p({ at: at(17, 8), tokens: 400, input: 400, model: 'm2', cost: null, session_id: 's3' }),
  p({ at: at(17, 9), tokens: 0, model: null, missing_usage: true }),
]

describe('buildUsageReport · 五格 KPI', () => {
  it('总量 / 峰值 / 连续天数 / 最长聊天', () => {
    const report = buildUsageReport(points, NOW)
    expect(report.totals).toEqual({
      total: 1000,
      peak: 400,
      currentStreak: 3,
      longestStreak: 3,
      longestSessionMs: 3_600_000,
    })
  })

  it('覆盖：缺失 usage / 价格未知 / 兜底模型', () => {
    expect(buildUsageReport(points, NOW).coverage).toEqual({
      missingTokens: 1,
      unknownPrice: 2,
      fallbackModel: 1,
    })
  })
})

describe('buildUsageReport · 模型明细', () => {
  it('按 token 排序；缓存命中按未缓存输入算', () => {
    const rows = buildUsageReport(points, NOW, 'all').models
    expect(rows.map((r) => r.model)).toEqual(['m2', 'm1', '其他'])
    const m1 = rows.find((r) => r.model === 'm1')!
    expect(m1.tokens).toBe(300)
    expect(m1.cost).toBe(3)
    expect(m1.cacheHitPercent).toBe(50)
    const m2 = rows.find((r) => r.model === 'm2')!
    expect(m2.cost).toBeNull()
    expect(m2.cacheHitPercent).toBe(0)
  })

  it('今日 / 本周只算范围内的点', () => {
    expect(buildUsageReport(points, NOW, 'today').models.map((r) => r.model)).toEqual(['m2'])
    expect(buildUsageReport(points, NOW, 'week').models.map((r) => r.model)).toEqual(['m2', 'm1'])
  })
})

describe('buildUsageReport · 运行次数与来源', () => {
  const runs = [
    { model: 'm1', started_at: at(16, 10), endpoint_id: 'ep1' },
    { model: 'm1', started_at: at(16, 11), endpoint_id: 'ep1' },
    { model: 'm2', started_at: at(17, 8), endpoint_id: 'ep2' },
    { model: 'm2', started_at: at(17, 9), endpoint_id: 'ep1' },
    { model: 'm1', started_at: at(15), endpoint_id: 'ep1' },
  ]
  const endpoints = [
    { id: 'ep1', label: '本地 Ollama' },
    { id: 'ep2', label: 'Coding Plan' },
  ]

  it('按时间范围数运行；多个端点显示「多个端点」', () => {
    const all = buildUsageReport(points, NOW, 'all', runs, endpoints).models
    expect(all.find((r) => r.model === 'm1')).toMatchObject({
      runs: 3,
      source: '本地 Ollama',
    })
    expect(all.find((r) => r.model === 'm2')).toMatchObject({ runs: 2, source: '多个端点' })

    const week = buildUsageReport(points, NOW, 'week', runs, endpoints).models
    expect(week.find((r) => r.model === 'm1')).toMatchObject({ runs: 2 })
  })

  it('没有运行账本时 runs / source 为 null，不编造', () => {
    const row = buildUsageReport(points, NOW, 'all').models.find((r) => r.model === 'm1')!
    expect(row.runs).toBeNull()
    expect(row.source).toBeNull()
  })
})

describe('formatDuration', () => {
  it('按天 / 小时 / 分 / 秒给最短可读写法', () => {
    expect(formatDuration(null)).toBe('—')
    expect(formatDuration(2_000)).toBe('2 秒')
    expect(formatDuration(90_000)).toBe('1 分')
    expect(formatDuration(3_600_000)).toBe('1 小时')
    expect(formatDuration(23_400_000)).toBe('6 小时 30 分')
    expect(formatDuration(93_600_000)).toBe('1 天 2 小时')
  })
})
