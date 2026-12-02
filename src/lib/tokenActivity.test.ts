import { describe, it, expect } from 'vitest'
import {
  usageByModel,
  barLevel,
  buildTokenHeatmap,
  tokenLevel,
  tokenThresholds,
  type TokenHeatmap,
} from './tokenActivity'
import type { TokenPoint } from './agentSessionApi'

/**
 * Token 活动热力图（2026-11-17，用户给了三张截图：每日 / 每周 / 累计）。
 *
 * 钉三件事：
 * ① 窗口是「11 个月前的 1 号 → 今天」，按周一对齐；窗口外的点 / 未来日期不参与；
 * ② 每日 = 当天 token 四档；每周 / 累计 = **每列一根从下往上长的条形**（用户点名的）；
 * ③ 强度 / 列高都不编：0 就是 0，有量至少亮一格。
 */

const NOW = new Date(2026, 10, 17, 12) // 2026-11-17 本地中午

const point = (date: Date, tokens: number): TokenPoint => ({
  at: Math.round(date.getTime() / 1000),
  tokens,
})

const weekOf = (heatmap: TokenHeatmap, date: string) =>
  heatmap.weeks.find((week) => week.days.some((day) => day.date === date))
const dayOf = (heatmap: TokenHeatmap, date: string) =>
  heatmap.weeks.flatMap((week) => week.days).find((day) => day.date === date)

describe('buildTokenHeatmap', () => {
  it('窗口是 11 个月前的 1 号到 today，周一对齐，月份标签 12 个', () => {
    const heatmap = buildTokenHeatmap([], NOW)
    // 2025-12-01 是周一；到 2026-11-17 共 352 天 = 51 列
    expect(heatmap.weeks).toHaveLength(51)
    expect(heatmap.weeks[0]?.start).toBe('2025-12-01')
    expect(heatmap.months.map((m) => m.label)).toEqual([
      '12月',
      '1月',
      '2月',
      '3月',
      '4月',
      '5月',
      '6月',
      '7月',
      '8月',
      '9月',
      '10月',
      '11月',
    ])
    expect(heatmap.months[0]?.column).toBe(0)
    expect(heatmap.months[heatmap.months.length - 1]?.column).toBe(47)
    expect(heatmap.hasData).toBe(false)
    expect(heatmap.total).toBe(0)
  })

  it('每日：当天合计；累计随日期单调增长', () => {
    const heatmap = buildTokenHeatmap(
      [
        point(new Date(2026, 10, 17, 10), 1000),
        point(new Date(2026, 10, 16, 10), 500),
        point(new Date(2026, 10, 10, 10), 2000),
      ],
      NOW,
    )
    expect(heatmap.total).toBe(3500)
    expect(dayOf(heatmap, '2026-11-17')).toMatchObject({ daily: 1000, cumulative: 3500 })
    expect(dayOf(heatmap, '2026-11-16')).toMatchObject({ daily: 500, cumulative: 2500 })
    expect(dayOf(heatmap, '2026-11-10')).toMatchObject({ daily: 2000, cumulative: 2000 })
  })

  it('每周 / 累计：每列是一根条形，高度取这一列的值', () => {
    const heatmap = buildTokenHeatmap(
      [
        point(new Date(2026, 10, 17, 10), 1000),
        point(new Date(2026, 10, 16, 10), 500),
        point(new Date(2026, 10, 10, 10), 2000),
      ],
      NOW,
    )
    // 11-09 那周只有 11-10 的 2000；11-16 那周是 1000 + 500
    const week10 = weekOf(heatmap, '2026-11-10')
    expect(week10).toMatchObject({
      start: '2026-11-09',
      end: '2026-11-15',
      total: 2000,
      cumulative: 2000,
      inWindow: true,
    })
    const week17 = weekOf(heatmap, '2026-11-17')
    expect(week17).toMatchObject({
      start: '2026-11-16',
      end: '2026-11-17',
      total: 1500,
      cumulative: 3500,
      inWindow: true,
    })
    expect(heatmap.max.weekly).toBe(2000)
    expect(heatmap.max.cumulative).toBe(3500)
  })

  it('窗口外的点 / 未来日期都不进统计', () => {
    const heatmap = buildTokenHeatmap(
      [
        point(new Date(2025, 5, 1, 10), 9999), // 窗口起点之前
        point(new Date(2026, 11, 1, 10), 777), // 今天之后
        point(new Date(2026, 10, 17, 10), 1000),
      ],
      NOW,
    )
    expect(heatmap.total).toBe(1000)
    expect(heatmap.max.daily).toBe(1000)
    // 未来那天在最后一列里，但 date 是 null（只占位）
    const lastWeek = heatmap.weeks[heatmap.weeks.length - 1]
    expect(lastWeek?.days.some((day) => day.date === null)).toBe(true)
  })

  it('同一天的多条消息按天合并', () => {
    const heatmap = buildTokenHeatmap(
      [point(new Date(2026, 10, 17, 10), 1000), point(new Date(2026, 10, 17, 11), 250)],
      NOW,
    )
    expect(dayOf(heatmap, '2026-11-17')?.daily).toBe(1250)
  })
})

describe('每日强度 / 每周累计条形', () => {
  it('每日按非零值分位取四档；空值是 0', () => {
    const heatmap = buildTokenHeatmap(
      [
        point(new Date(2026, 10, 17, 10), 2000),
        point(new Date(2026, 10, 16, 10), 1000),
        point(new Date(2026, 10, 15, 10), 500),
      ],
      NOW,
    )
    const thresholds = tokenThresholds(heatmap)
    expect(thresholds).toEqual([500, 1000, 1000])
    expect(tokenLevel(0, thresholds)).toBe(0)
    expect(tokenLevel(500, thresholds)).toBe(1)
    expect(tokenLevel(1000, thresholds)).toBe(2)
    expect(tokenLevel(2000, thresholds)).toBe(4)
  })

  it('没有非零值 / 所有非零值一样时也有可见档位', () => {
    expect(tokenThresholds(buildTokenHeatmap([], NOW))).toBeNull()
    expect(tokenLevel(0, null)).toBe(0)
    expect(tokenLevel(1, null)).toBe(4)
    const flat = buildTokenHeatmap(
      [point(new Date(2026, 10, 17, 10), 500), point(new Date(2026, 10, 16, 10), 500)],
      NOW,
    )
    const thresholds = tokenThresholds(flat)
    expect(thresholds).toEqual([500, 500, 500])
    expect(tokenLevel(500, thresholds)).toBe(3)
  })

  it('条形高度：0 → 0 格，有量至少 1 格，满值 7 格', () => {
    expect(barLevel(0, 100)).toBe(0)
    expect(barLevel(100, 0)).toBe(0)
    expect(barLevel(1, 100)).toBe(1)
    expect(barLevel(50, 100)).toBe(4)
    expect(barLevel(100, 100)).toBe(7)
    expect(barLevel(120, 100)).toBe(7)
  })
})

describe('usageByModel（设置 → 用量 · 按模型）', () => {
  const now = new Date(2026, 11, 2, 12)
  const at = (daysAgo: number) => Math.floor(now.getTime() / 1000) - daysAgo * 86_400
  it('最近 30 天按模型合计，大的在前；没记模型的归「其他」；费用只累加正数', () => {
    const rows = usageByModel(
      [
        { at: at(1), tokens: 100, model: 'a', cost: 0.5 },
        { at: at(2), tokens: 300, model: 'b', cost: null },
        { at: at(3), tokens: 50, model: 'a', cost: 0.25 },
        { at: at(4), tokens: 10 },
        { at: at(40), tokens: 9999, model: 'old' },
      ],
      now,
    )
    expect(rows).toEqual([
      { model: 'b', tokens: 300, cost: null },
      { model: 'a', tokens: 150, cost: 0.75 },
      { model: '其他', tokens: 10, cost: null },
    ])
  })
})
