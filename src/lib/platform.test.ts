import { describe, it, expect } from 'vitest'
import { detectMac } from './platform'

describe('detectMac', () => {
  it('detects macOS user agents', () => {
    expect(detectMac('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe(true)
    expect(detectMac('Mozilla/5.0 (Macintosh; Intel Mac OS X 13_5)')).toBe(true)
    expect(detectMac('mac os x')).toBe(true)
  })

  it('rejects Windows and Linux user agents', () => {
    expect(detectMac('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(false)
    expect(detectMac('Mozilla/5.0 (X11; Linux x86_64)')).toBe(false)
  })

  it('defaults to false for an unknown/empty agent', () => {
    expect(detectMac('')).toBe(false)
    expect(detectMac('Chrome/120')).toBe(false)
  })
})
