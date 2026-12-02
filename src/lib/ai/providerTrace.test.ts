import { describe, it, expect, beforeEach, vi } from 'vitest'
import { formatTraceText, MAX_TRACE_ENTRIES, pushTrace } from './providerTrace'
import {
  clearTrace,
  getTrace,
  resetTrace,
  setTraceWatched,
  subscribeTrace,
} from './providerTrace.testkit'

beforeEach(() => resetTrace())

describe('providerTrace —— 排障用的一份原始记录', () => {
  it('格式化：字符串原样、对象转 JSON、超长截断', () => {
    expect(formatTraceText('plain')).toBe('plain')
    expect(formatTraceText({ a: 1 })).toBe('{"a":1}')
    const long = 'x'.repeat(3000)
    const out = formatTraceText(long)
    expect(out.length).toBeLessThan(2100)
    // 超长留**头 + 尾**（尾部是每请求注入的上下文 / 模式说明），中间折成一句说明。
    expect(out).toContain('省略 1000 字')
    expect(out.endsWith('x')).toBe(true)
  })

  it('循环引用也不许抛（一份记录不能把一整轮搞挂）', () => {
    const circular: Record<string, unknown> = {}
    circular['self'] = circular
    expect(() => formatTraceText(circular)).not.toThrow()
  })

  it('是个滚动窗口：只留最近 N 条', () => {
    for (let i = 0; i < MAX_TRACE_ENTRIES + 20; i += 1) pushTrace('event', i)
    const trace = getTrace()
    expect(trace).toHaveLength(MAX_TRACE_ENTRIES)
    expect(trace[trace.length - 1].text).toBe(String(MAX_TRACE_ENTRIES + 19))
  })

  it('**没人看的时候不惊动 React**（流事件是按 token 来的）', () => {
    const listener = vi.fn()
    subscribeTrace(listener)

    pushTrace('event', 'a')
    expect(listener).not.toHaveBeenCalled()

    setTraceWatched(true)
    expect(listener).toHaveBeenCalledTimes(1) // 打开时补一次，把已有内容显示出来

    pushTrace('event', 'b')
    expect(listener).toHaveBeenCalledTimes(2)

    setTraceWatched(false)
    pushTrace('event', 'c')
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('清空只清内容，不动订阅者', () => {
    const listener = vi.fn()
    subscribeTrace(listener)
    setTraceWatched(true)
    pushTrace('request', { model: 'm' })
    expect(getTrace()).toHaveLength(1)

    clearTrace()
    expect(getTrace()).toHaveLength(0)
    expect(listener).toHaveBeenCalled()
  })
})
