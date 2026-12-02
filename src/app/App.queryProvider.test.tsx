import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'

/**
 * 根节点必须提供 `QueryClientProvider`（2026-11-03 用户截图报的白屏：
 * 数据集页 / 项目概览整页变成 `No QueryClient set, useQueryClient must be used...`）。
 *
 * 为什么之前的 218 个测试文件一条都没红：每个测试文件都自己用
 * `renderWithQuery.testkit` 包了一层 provider。**测试替应用兜了底**，
 * 于是"App.tsx 漏挂 provider"永远测不出来 —— 那次是我回滚 `App.tsx` 时把它一起滚掉了。
 *
 * 这条用例的要求：
 *  ① 必须是**独立文件**：`src/app/router.tsx` 是模块级单例，同文件里只要有一个用例先
 *     import 过 App，路由就定在 `/` 了，之后 `pushState` 不再生效（实测）。
 *  ② 先改 URL 再 import App —— 浏览器路由创建时读 location，这才是等价写法；
 *     别用 `router.navigate()`：jsdom 里它会构造带 `AbortSignal` 的 Request 而抛
 *     "Expected signal to be an instance of AbortSignal"（实测）。
 *  ③ 先等**页面自己**渲染出来再断言，否则断言的是空树（注入验证会假绿，实测）。
 */
vi.mock('../lib/datasetApi', () => {
  const fail = () => Promise.reject(new Error('jsdom 无数据集数据'))
  return {
    datasetApi: {
      listAll: fail,
      list: fail,
      get: fail,
      usage: fail,
      create: fail,
      addLink: fail,
      removeLink: fail,
      rename: fail,
      archive: fail,
      remove: fail,
    },
  }
})

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }))

describe('App 根节点', () => {
  it('读 query 的路由不会因为缺 provider 白屏', { timeout: 30000 }, async () => {
    window.history.pushState({}, '', '/datasets')
    const App = (await import('./App')).default
    render(<App />)
    await act(async () => {
      await Promise.resolve()
    })

    // 页面级数据错误文案：只有"页面真的渲染出来、只是取数失败"才会出现
    // 启动闪屏有 MIN_SPLASH_MS（1300ms），默认 1s 的 findBy 等不到。
    // 2026-11-05：全量并行跑时这条三次超时（实测 10.9s / 13.9s 才渲染完；单独跑 4.3s）。
    // 它渲染的是**整个 App**（外壳 + 路由 + 懒加载页），并行负载下慢是正常现象，
    // 所以把预算放大到 20s —— 断言本身不动，只是不再用"刚好够用"的等待。
    expect(await screen.findByText('加载数据集失败', {}, { timeout: 20000 })).toBeInTheDocument()
    // 关键断言：不出现缺 provider 的崩溃
    expect(screen.queryByText(/No QueryClient/i)).toBeNull()
    expect(screen.queryByText(/useQueryClient must be used/i)).toBeNull()

    window.history.pushState({}, '', '/')
  })
})
