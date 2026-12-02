import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { TokenActivity } from './TokenActivity'
import type { TokenPoint } from '../../../lib/agentSessionApi'

/**
 * 用量热力图（2026-11-17）：7 行格子 + 月份标签；粒度由外面给（页签在「用量」块标题右侧）。
 * 算法 / 窗口在 `lib/tokenActivity.test.ts`，这里看渲染有没有接上。
 */

const point = (date: Date, tokens: number): TokenPoint => ({
  at: Math.round(date.getTime() / 1000),
  tokens,
})

const NOW = new Date(2026, 10, 17, 12)

const POINTS = [
  point(new Date(2026, 10, 17, 10), 2000),
  point(new Date(2026, 10, 16, 10), 1000),
  point(new Date(2026, 10, 10, 10), 500),
]

describe('Token 活动', () => {
  it('月份标签与格子都在', () => {
    render(<TokenActivity points={POINTS} mode="daily" now={NOW} />)
    // 12 个月标签（窗口 = 11 个月前的 1 号 → 今天）
    expect(document.querySelectorAll('.token__month')).toHaveLength(12)
    // 一周 7 行 × 约 51 列
    expect(document.querySelectorAll('.token__cell').length).toBeGreaterThan(300)
    // 每日的 tooltip = x月x日用了多少 token
    expect(
      [...document.querySelectorAll('.token__cell')]
        .map((cell) => cell.getAttribute('data-tooltip'))
        .filter(Boolean),
    ).toContain('11月17日用了 2,000 tokens')
  })

  it('上万 / 上亿的 tooltip 用「万 / 亿」并保留一位小数', () => {
    render(
      <TokenActivity
        points={[...POINTS, point(new Date(2026, 9, 20, 9), 1_117_852)]}
        mode="daily"
        now={NOW}
      />,
    )
    const titles = [...document.querySelectorAll('.token__cell')]
      .map((cell) => cell.getAttribute('data-tooltip'))
      .filter(Boolean)
    expect(titles).toContain('10月20日用了 111.8万 tokens')
  })

  it('「每周 / 累计」是把方块当条形图：从下往上填，不是逐格热力', () => {
    const { rerender } = render(<TokenActivity points={POINTS} mode="weekly" now={NOW} />)
    // 两列有数据：11-09 周 500 → 2 格；11-16 周 3000（最大）→ 7 格
    expect(document.querySelectorAll('.token__cell--4')).toHaveLength(9)
    const weeklyTitles = [...document.querySelectorAll('.token__cell--4')]
      .map((cell) => cell.getAttribute('data-tooltip') ?? '')
      .filter(Boolean)
    expect(weeklyTitles.some((title) => title === '11月16日-11月17日用了 3,000 tokens')).toBe(true)

    rerender(<TokenActivity points={POINTS} mode="cumulative" now={NOW} />)
    // 11-09 周 500 / 3500 → 1 格；11-16 周 3500 → 7 格
    expect(document.querySelectorAll('.token__cell--4')).toHaveLength(8)
    const cumulativeTitles = [...document.querySelectorAll('.token__cell--4')]
      .map((cell) => cell.getAttribute('data-tooltip') ?? '')
      .filter(Boolean)
    expect(cumulativeTitles.some((title) => title === '截止到 11月17日 用了 3,500 tokens')).toBe(
      true,
    )
  })

  it('没有任何记录时只画空网格（空格子本身就说明了，不另写一句）', () => {
    render(<TokenActivity points={[]} mode="daily" now={NOW} />)
    expect(document.querySelectorAll('.token__cell').length).toBeGreaterThan(300)
    expect(
      document.querySelectorAll(
        '.token__cell--1, .token__cell--2, .token__cell--3, .token__cell--4',
      ),
    ).toHaveLength(0)
  })
})
