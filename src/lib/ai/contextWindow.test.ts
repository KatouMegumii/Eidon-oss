import { describe, it, expect } from 'vitest'
import { DEFAULT_CONTEXT_WINDOW, contextWindowForModel } from './contextWindow'

describe('上下文窗口按模型名解析（2026-10-20 用户选 A）', () => {
  it('认 [1M] / [200K] 后缀（大小写、空格都行）', () => {
    expect(contextWindowForModel('claude-deepseek-v4.1-flash[1M]')).toBe(1_000_000)
    expect(contextWindowForModel('qwen3.7-max[200K]')).toBe(200_000)
    expect(contextWindowForModel('x[200k]')).toBe(200_000)
    expect(contextWindowForModel('x[ 200 K ]')).toBe(200_000)
    expect(contextWindowForModel('x[1.5m]')).toBe(1_500_000)
  })

  it('没有后缀 / 解析不出 / 明显不合理 → 兜底 200k', () => {
    expect(contextWindowForModel('claude-deepseek-v4.1-flash')).toBe(DEFAULT_CONTEXT_WINDOW)
    expect(contextWindowForModel('x[abc]')).toBe(DEFAULT_CONTEXT_WINDOW)
    expect(contextWindowForModel('x[0.5K]')).toBe(DEFAULT_CONTEXT_WINDOW)
    expect(contextWindowForModel('x[99M]')).toBe(DEFAULT_CONTEXT_WINDOW)
    expect(contextWindowForModel('')).toBe(DEFAULT_CONTEXT_WINDOW)
    expect(contextWindowForModel(null)).toBe(DEFAULT_CONTEXT_WINDOW)
  })
})
