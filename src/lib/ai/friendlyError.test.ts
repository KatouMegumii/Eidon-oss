/**
 * 端点报错 → 一句人话。
 *
 * 钉两件事：① 认得出来的给**具体**原因（不是笼统的"出错了"）；
 * ② 认不出来的**不编原因**，只说"这一轮没跑成"，原文一律保留在 detail 里。
 */
import { describe, it, expect } from 'vitest'
import { friendlyError } from './friendlyError'

const raw = (s: string) => `internal error: GET http://x/v1/models -> ${s}`

describe('friendlyError', () => {
  it('401 / 403 → 端点鉴权失败', () => {
    expect(
      friendlyError(raw('401 Unauthorized: {"error":"Invalid or expired API key"}')).summary,
    ).toBe('端点鉴权失败')
    expect(friendlyError(raw('403 Forbidden')).summary).toBe('端点鉴权失败')
  })

  it('429 → 限流', () => {
    expect(friendlyError(raw('429 Too Many Requests')).summary).toBe('端点限流，稍后再试')
  })

  it('5xx → 端点出错并带上状态码', () => {
    expect(friendlyError(raw('503 Service Unavailable')).summary).toBe('端点出错（503）')
  })

  it('超时与网络问题分开说', () => {
    expect(friendlyError('request timeout after 30s').summary).toBe('请求超时')
    expect(friendlyError('Failed to fetch').summary).toBe('连不上端点')
  })

  it('「还在处理」是抢在收尾空档里发了，不冤枉这一轮', () => {
    // 2026-11-18：插话之后紧接着再发，撞进 pi 的收尾窗口，界面却说"本轮运行失败"。
    const out = friendlyError(
      'Agent is already processing a prompt. Use steer() or followUp() to queue messages, or wait for completion.',
    )
    expect(out.summary).toBe('上一轮还在收尾，这条没发出去')
    expect(out.code).toBe('BUSY')
  })

  it('认不出来就**不编原因**，只说这一轮没成', () => {
    const out = friendlyError('some unexpected provider thing')
    expect(out.summary).toBe('这一轮没跑成')
  })

  it('原文永远完整保留（排障要看那一串）', () => {
    const text = raw('401 Unauthorized: {"error":"x"}')
    expect(friendlyError(text).detail).toBe(text)
  })
})
