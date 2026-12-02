import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { RunningStatus } from './RunningStatus'
import { formatRunDuration, formatRunDurationParts } from '../../lib/ai/processGroups'

describe('formatRunDuration', () => {
  it('不到一分钟：秒（向下取整，最少 0）', () => {
    expect(formatRunDuration(0)).toBe('0秒')
    expect(formatRunDuration(999)).toBe('0秒')
    expect(formatRunDuration(1000)).toBe('1秒')
    expect(formatRunDuration(59_999)).toBe('59秒')
  })

  it('分钟 / 小时：不补前导零（DSH 的 formatRunDuration 口径）', () => {
    expect(formatRunDuration(60_000)).toBe('1分0秒')
    expect(formatRunDuration(65_000)).toBe('1分5秒')
    expect(formatRunDuration(3_665_000)).toBe('1小时1分5秒')
  })

  it('数字与单位分开（组头里数字走等宽、单位走正文）', () => {
    expect(formatRunDurationParts(228_000)).toEqual([
      { text: '3', numeric: true },
      { text: '分', numeric: false },
      { text: '48', numeric: true },
      { text: '秒', numeric: false },
    ])
  })
})

describe('RunningStatus', () => {
  it('纯文字 Eidosing + 用时 + 省略号，没有图标', () => {
    const { container } = render(
      <RunningStatus startedAt={Date.now() - 3200} showDivider={false} />,
    )
    const run = container.querySelector('.ai-run') as HTMLElement
    expect(run).not.toBeNull()
    expect(run.querySelector('.ai-run__content')?.textContent).toMatch(/Eidosing，用时 \d+秒 ···/)
    // 用户 2026-10-20：这里就是纯文字（没有鲸鱼/转圈）
    expect(run.querySelector('svg')).toBeNull()
  })

  it('前面已有内容时才有那条分割线', () => {
    const { container, rerender } = render(
      <RunningStatus startedAt={Date.now()} showDivider={false} />,
    )
    expect(container.querySelector('.ai-run__divider')).toBeNull()
    rerender(<RunningStatus startedAt={Date.now()} showDivider />)
    expect(container.querySelector('.ai-run__divider')).not.toBeNull()
  })

  it('拿不到开始时间时只显示 Eidosing（不编一个用时）', () => {
    const { container } = render(<RunningStatus startedAt={null} showDivider={false} />)
    expect(container.querySelector('.ai-run__content .shimmer__content')?.textContent).toBe(
      'Eidosing',
    )
  })
})
