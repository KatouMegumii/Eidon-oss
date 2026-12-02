import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider } from '../../context/ThemeContext'
import { ARTIFACTS_MIN_VIEWPORT } from '../../lib/shellLayout'

vi.mock('../../lib/projectApi', () => ({
  projectApi: { list: vi.fn().mockResolvedValue([]), create: vi.fn(), open: vi.fn() },
}))

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: { list: vi.fn().mockResolvedValue([]), create: vi.fn() },
}))

import { AppShell } from './AppShell'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'

/**
 * 外壳右侧「产物」栏的开合（用户 2026-11-06："右边给我加一栏……他也是拖动条的"）。
 *
 * 这条挂在真 `AppShell` 上（跟 `topbarInset` / `sidebarAutoCollapse` 同一套），
 * 因为开合状态长在外壳里：顶栏那颗开关、窄窗口自动让位、分隔条，三者是同一件事。
 */

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  window.dispatchEvent(new Event('resize'))
}

function renderShell(path = '/projects/p1') {
  const { container } = renderWithQuery(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path={path} element={<div data-testid="page" />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
  return container
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('产物栏 · 外壳', () => {
  it('默认打开：顶栏有一颗开关，右栏与分隔条都在；点一下收起、再点回来', async () => {
    setViewport(1400)
    const container = renderShell()

    // 分隔条有**两根**：左栏一根、产物栏一根（收起时要跟着少一根）
    const splitters = () => container.querySelectorAll('[data-splitter]').length

    await screen.findByTestId('page')
    expect(container.querySelector('.ws-artifacts')?.getAttribute('aria-hidden')).toBe('false')
    expect(splitters()).toBe(2)
    // 展开时顶栏**没有**展开键：收起键在产物栏自己的右上角（用户 2026-11-06）
    expect(screen.queryByRole('button', { name: '显示产物栏' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '收起产物栏' }))
    // 元素留着（宽度动画到 0），只是 aria-hidden + 宽度 0
    expect(container.querySelector('.ws-artifacts')?.getAttribute('aria-hidden')).toBe('true')
    // 收起时连分隔条一起走：主区贴着窗口右缘
    expect(splitters()).toBe(1)
    // 收起之后，展开键出现在顶栏（页面动作的右侧）
    expect(screen.getByRole('button', { name: '显示产物栏' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '显示产物栏' }))
    expect(container.querySelector('.ws-artifacts')?.getAttribute('aria-hidden')).toBe('false')
    expect(screen.queryByRole('button', { name: '显示产物栏' })).toBeNull()
  })

  it('产物栏的头就是顶栏本身（复用 `.ws-topbar`，不再手写一套度量）', async () => {
    setViewport(1400)
    const container = renderShell()
    await screen.findByTestId('page')

    const head = container.querySelector('.ws-artifacts__head')!
    expect(head.classList.contains('ws-topbar')).toBe(true)
    // 收起键也走顶栏那一档的图标钮（32 见方），不是面板自造的 24
    expect(head.querySelector('.topbar-icon-btn')).not.toBeNull()
  })

  it('四栏那一屏：外壳顶栏整条不画 —— 顶栏让给了三栏各自的栏头', async () => {
    setViewport(1400)
    const container = renderShell('/chat/s1/canvas/p1/pg1')

    await screen.findByTestId('page')
    // 主区里没有顶栏那一行（连透明拖拽带都不留）；产物栏的头还在 —— 它就是这一栏的栏头
    expect(container.querySelector('.ws-main .ws-topbar')).toBeNull()
    expect(container.querySelector('.ws-artifacts .ws-topbar')).not.toBeNull()
  })

  it('不在项目里（数据集 / 设置）：整栏不存在 —— 连顶栏那枚开关也不画（用户 2026-11-09）', async () => {
    setViewport(1400)
    const container = renderShell('/datasets')

    await screen.findByTestId('page')
    // 产物 = 当前项目的页面：没有项目就没有这一栏，主区直接占满（只剩左栏那一根分隔条）
    expect(container.querySelector('.ws-artifacts')?.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelectorAll('[data-splitter]')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '显示产物栏' })).toBeNull()
    expect(screen.queryByRole('button', { name: '收起产物栏' })).toBeNull()

    // 回到项目里照旧展开（收的是"显示"，不是偏好）
    setViewport(1400)
  })

  it('窗口太窄就不占地方；拉宽自动回来（收的是显示，不是偏好）', async () => {
    setViewport(ARTIFACTS_MIN_VIEWPORT - 100)
    const container = renderShell()

    await screen.findByTestId('page')
    expect(container.querySelector('.ws-artifacts')?.getAttribute('aria-hidden')).toBe('true')
    // 窄窗口下就是"收起着"：顶栏给展开键
    expect(screen.getByRole('button', { name: '显示产物栏' })).toBeInTheDocument()

    setViewport(1400)
    // 用户的偏好没被改掉：拉宽之后自动回来，展开键消失
    await waitFor(() =>
      expect(container.querySelector('.ws-artifacts')?.getAttribute('aria-hidden')).toBe('false'),
    )
    expect(screen.queryByRole('button', { name: '显示产物栏' })).toBeNull()
  })
})
