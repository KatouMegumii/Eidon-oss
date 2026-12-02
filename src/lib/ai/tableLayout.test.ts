import { describe, it, expect } from 'vitest'
import { tableLayout } from './tableLayout'

describe('tableLayout', () => {
  it('自然宽度装得下 ⇒ 铺满正文列', () => {
    expect(tableLayout({ natural: 600, column: 712, bodyInner: 900 })).toEqual({
      mode: 'fill',
      bleed: 0,
    })
    // 刚好等宽也算装得下（亚像素容差）
    expect(tableLayout({ natural: 712.4, column: 712, bodyInner: 900 }).mode).toBe('fill')
  })

  it('装不下 ⇒ 伸进两侧留白（每侧 = (正文区内容宽 − 列宽) / 2）', () => {
    expect(tableLayout({ natural: 900, column: 712, bodyInner: 1000 })).toEqual({
      mode: 'bleed',
      bleed: 144,
    })
  })

  it('没有留白可伸（窗口窄 / 列已顶满）⇒ 伸 0，原地横向滚', () => {
    expect(tableLayout({ natural: 900, column: 712, bodyInner: 712 })).toEqual({
      mode: 'bleed',
      bleed: 0,
    })
  })

  it('量不到（0 / NaN）时退回铺满，不把表格撑坏', () => {
    expect(tableLayout({ natural: 0, column: 0, bodyInner: 0 }).mode).toBe('fill')
    expect(tableLayout({ natural: Number.NaN, column: 712, bodyInner: 900 }).mode).toBe('fill')
  })
})
