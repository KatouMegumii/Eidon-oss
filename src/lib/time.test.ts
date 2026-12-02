import { describe, it, expect } from 'vitest'
import { relativeTime } from './time'

function utcSecondsAgo(s: number): string {
  return new Date(Date.now() - s * 1000)
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d+Z$/, '')
}

describe('relativeTime', () => {
  it('returns empty string for null', () => {
    expect(relativeTime(null)).toBe('')
  })

  it('returns empty string for undefined', () => {
    expect(relativeTime(undefined)).toBe('')
  })

  it('returns 刚刚 for < 60 seconds', () => {
    expect(relativeTime(utcSecondsAgo(30))).toBe('刚刚')
  })

  it('returns minutes for < 1 hour', () => {
    expect(relativeTime(utcSecondsAgo(90))).toBe('1 分钟前')
  })

  it('returns hours for < 24 hours', () => {
    expect(relativeTime(utcSecondsAgo(7200))).toBe('2 小时前')
  })

  it('returns days for < 30 days', () => {
    expect(relativeTime(utcSecondsAgo(86400 * 3))).toBe('3 天前')
  })

  it('accepts ISO T format', () => {
    const iso = new Date(Date.now() - 60 * 1000).toISOString()
    expect(relativeTime(iso)).toBe('1 分钟前')
  })
})
