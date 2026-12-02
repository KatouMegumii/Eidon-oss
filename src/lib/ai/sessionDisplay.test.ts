import { describe, it, expect } from 'vitest'
import { formatMessageClock, formatRunTime } from './sessionDisplay'

/** 固定"现在"：2026-10-15 15:00 本地时间。跨天判定必须用本地自然日。 */
const NOW = new Date(2026, 9, 15, 15, 0, 0).getTime()
const at = (y: number, mo: number, d: number, h: number, mi: number) =>
  Math.floor(new Date(y, mo, d, h, mi, 0).getTime() / 1000)

describe('formatRunTime —— 跨天按**本地自然日**算，不是按 24 小时', () => {
  it('今天 / 昨天 带时分', () => {
    expect(formatRunTime(at(2026, 9, 15, 9, 42), NOW)).toBe('今天 09:42')
    expect(formatRunTime(at(2026, 9, 14, 16, 8), NOW)).toBe('昨天 16:08')
  })

  it('昨天 23:59 与今天 00:01 相差两分钟，但**不是同一天**', () => {
    const justBefore = new Date(2026, 9, 15, 0, 1, 0).getTime()
    expect(formatRunTime(at(2026, 9, 14, 23, 59), justBefore)).toBe('昨天 23:59')
    expect(formatRunTime(at(2026, 9, 15, 0, 1), justBefore)).toBe('今天 00:01')
  })

  it('一周内说"N 天前"，再早给日期', () => {
    expect(formatRunTime(at(2026, 9, 12, 10, 0), NOW)).toBe('3 天前')
    expect(formatRunTime(at(2026, 9, 1, 10, 0), NOW)).toBe('2026/10/01')
  })

  it('没有这一格（迁移前的老会话）返回空串，不猜', () => {
    expect(formatRunTime(null, NOW)).toBe('')
    expect(formatRunTime(undefined, NOW)).toBe('')
  })
})

describe('formatMessageClock —— 照 DSH（今天/同年/跨年）', () => {
  const now = new Date(2026, 9, 20, 12, 0, 0).getTime()
  const ts = (y: number, mo: number, d: number, h: number, mi: number) =>
    new Date(y, mo, d, h, mi, 0).getTime()

  it('今天只给 HH:mm', () => {
    expect(formatMessageClock(ts(2026, 9, 20, 10, 18), now)).toBe('10:18')
  })

  it('同年不同日：M月D日 HH:mm', () => {
    expect(formatMessageClock(ts(2026, 9, 19, 10, 18), now)).toBe('10月19日 10:18')
    expect(formatMessageClock(ts(2026, 0, 5, 9, 5), now)).toBe('1月5日 09:05')
  })

  it('跨年：YYYY年M月D日 HH:mm', () => {
    expect(formatMessageClock(ts(2025, 11, 31, 23, 59), now)).toBe('2025年12月31日 23:59')
  })

  it('空值 / 坏值给空串', () => {
    expect(formatMessageClock(undefined, now)).toBe('')
    expect(formatMessageClock(Number.NaN, now)).toBe('')
  })
})
