import { describe, it, expect, beforeEach, vi } from 'vitest'
import { lastAppRoute, rememberAppRoute } from './lastAppRoute'
import { resetLastAppRoute } from './lastAppRoute.testkit'

beforeEach(() => {
  resetLastAppRoute()
})

describe('lastAppRoute', () => {
  it('没记过就回 /chat（不是空白首页）', () => {
    // 首页 `HomePage` 是故意留空的，拿它当兜底 = 白屏（用户 2026-10-22）。
    expect(lastAppRoute()).toBe('/chat')
  })

  it('记到 sessionStorage：刷新（模块变量清空）之后仍然记得', async () => {
    rememberAppRoute('/chat/agent-42')
    // 模拟刷新：丢掉模块实例，重新 import 一份全新的
    vi.resetModules()
    const fresh = await import('./lastAppRoute')
    expect(fresh.lastAppRoute()).toBe('/chat/agent-42')
  })

  it('记住最近一个非设置路由（含查询串）', () => {
    rememberAppRoute('/chat/agent-1')
    expect(lastAppRoute()).toBe('/chat/agent-1')

    rememberAppRoute('/datasets/ds1?fromProject=p1')
    expect(lastAppRoute()).toBe('/datasets/ds1?fromProject=p1')
  })

  it('设置页自己不算 —— 否则"返回应用"会退回上一个设置页', () => {
    rememberAppRoute('/chat/agent-1')
    rememberAppRoute('/settings')
    rememberAppRoute('/settings/shortcuts/editor')
    expect(lastAppRoute()).toBe('/chat/agent-1')
  })

  it('凭证管理（`/credentials`）也算设置页族 —— 不许被记成"应用页面"', () => {
    // 2026-10-22 用户报"返回应用点击没反应"：凭证页是 `/credentials`、不在 `/settings`
    // 下面，早先按 `/settings` 前缀过滤，于是它被记住 → 点返回 = navigate('/credentials')。
    rememberAppRoute('/chat/agent-7')
    rememberAppRoute('/credentials')
    expect(lastAppRoute()).toBe('/chat/agent-7')
    // 带查询串也一样
    rememberAppRoute('/credentials?tab=data')
    expect(lastAppRoute()).toBe('/chat/agent-7')
  })

  it('只认 /settings 这一段，别的以 /settings 开头的路径不该被误伤', () => {
    rememberAppRoute('/settingsx')
    expect(lastAppRoute()).toBe('/settingsx')
  })
})
