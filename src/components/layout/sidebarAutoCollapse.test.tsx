import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'

vi.mock('../../lib/projectApi', () => ({
  projectApi: { list: vi.fn().mockResolvedValue([]), create: vi.fn(), open: vi.fn() },
}))

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: { list: vi.fn().mockResolvedValue([]), create: vi.fn() },
}))

import { AppShell } from './AppShell'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'

/**
 * 进页面编辑器时侧栏**自动收起**（用户 2026-10-10：「打开页面编辑的时候，这个侧边栏自动收起」）。
 *
 * 这条规则长在 `WorkspaceShell` 上（`.ws[data-sidebar-collapsed]`），所以这里挂真 `AppShell`；
 * 画布那一格用占位元素 —— 外壳只认**路径**，不认里面渲染谁，这样测试不必拖进整套画布依赖。
 *
 * 另一条要一起钉住的性质：编辑器这一档**不写回 localStorage**（`ws.sidebarCollapsed.v1`），
 * 否则"在画布上退出应用"会让下次启动也是收起的 —— 那是两回事。
 */
function renderAt(path: string, withExitLink = false, state?: unknown, withPageLink = false) {
  const { container } = renderWithQuery(
    <ThemeProvider>
      <MemoryRouter initialEntries={[state === undefined ? path : { pathname: path, state }]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route
              path="/projects/:projectId/canvas/:pageId"
              element={
                <div data-testid="page">
                  {withPageLink && <Link to="/projects/p1/canvas/pg2">换一页</Link>}
                  {withExitLink && <Link to="/tasks">去任务中心</Link>}
                </div>
              }
            />
            <Route path="/tasks" element={<div data-testid="page" />} />
            {/* 「对话 + 页面」三栏：四栏并排，侧栏**不收起**（用户 2026-11-06） */}
            <Route
              path="/chat/:sessionId/canvas/:projectId/:pageId"
              element={<div data-testid="page" />}
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
  const ws = () => container.querySelector<HTMLElement>('.ws')
  return { container, ws, collapsed: () => ws()?.dataset['sidebarCollapsed'] }
}

beforeEach(() => {
  vi.clearAllMocks()
  try {
    localStorage.removeItem('ws.sidebarCollapsed.v1')
  } catch {
    /* ignore */
  }
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('侧栏：进页面编辑器自动收起', () => {
  it('画布页收起，普通页不收起', () => {
    expect(renderAt('/projects/p1/canvas/pg1').collapsed()).toBe('true')
    document.body.innerHTML = ''
    expect(renderAt('/tasks').collapsed()).toBe('false')
  })

  it('「对话 + 页面」三栏不收起：那一屏是 侧栏 | 对话 | 编辑器 | 产物 四栏', () => {
    expect(renderAt('/chat/s1/canvas/p1/pg1').collapsed()).toBe('false')
  })

  it('离开画布就还原成用户自己的偏好（不是永久收起）', async () => {
    const { collapsed } = renderAt('/projects/p1/canvas/pg1', true)
    expect(collapsed()).toBe('true')
    await userEvent.click(screen.getByRole('link', { name: '去任务中心' }))
    expect(collapsed()).toBe('false')
  })

  it('「浏览产物」那一趟带 keep 意图：进编辑器**不**收侧栏（用户 2026-11-19："一直留着"）', () => {
    expect(renderAt('/projects/p1/canvas/pg1', false, { editorSidebar: 'keep' }).collapsed()).toBe(
      'false',
    )
  })

  it('编辑器里换页面（另一条导航、没带 keep）不会又替用户收起来', async () => {
    const { collapsed } = renderAt(
      '/projects/p1/canvas/pg1',
      false,
      { editorSidebar: 'keep' },
      true,
    )
    expect(collapsed()).toBe('false')
    await userEvent.click(screen.getByRole('link', { name: '换一页' }))
    expect(collapsed()).toBe('false')
  })

  it('带 keep 也压不过用户自己的偏好：本来收着就还是收着', () => {
    localStorage.setItem('ws.sidebarCollapsed.v1', 'true')
    expect(renderAt('/projects/p1/canvas/pg1', false, { editorSidebar: 'keep' }).collapsed()).toBe(
      'true',
    )
  })

  it('用户本来就把侧栏收着 → 画布页照样收起，且这一档不写回偏好', () => {
    localStorage.setItem('ws.sidebarCollapsed.v1', 'true')
    const { collapsed } = renderAt('/projects/p1/canvas/pg1')
    expect(collapsed()).toBe('true')
    document.body.innerHTML = ''
    // 普通页仍然是用户自己那一档（true），说明没被编辑器的自动收起污染成别的值
    expect(renderAt('/tasks').collapsed()).toBe('true')
  })
})

/**
 * 侧栏边界（2026-11-03）。
 *
 * 用户指着截图问"这俩 splitter 为什么看着不一样"—— 因为左边那条根本不是共享原语，
 * 是外壳自己写的一份：`position:absolute; width:6px`，hover 铺一整条半透明蓝带，
 * 只有 onMouseDown、没有键盘、没有整窗锁。页内那条是 1px 缝 + 悬停只染色。
 *
 * 收进 `<Splitter/>` 之后钉三件事：它是 `.splitbar`、键盘能调、侧栏不再自己画边框
 * （否则原语那条缝 + border-right 会并排成两条线）。
 */
describe('侧栏边界 —— 与页内同一个分割条原语', () => {
  it('是共享 .splitbar（可聚焦、可键盘调宽），不再是 6px 手写把手', () => {
    renderAt('/tasks')
    const sep = screen.getByRole('separator', { name: '调整侧栏宽度' })
    expect(sep.className).toContain('splitbar')
    expect(sep.className).toContain('splitbar--col')
    expect(sep).toHaveAttribute('aria-orientation', 'vertical')
    expect(sep).toHaveAttribute('tabindex', '0')

    const stage = document.querySelector('.ws-sidebar__stage') as HTMLElement
    expect(stage.style.width).toBe('280px')
    // 条在侧栏右缘 → 往右（ArrowRight）= 变宽，一档 16
    fireEvent.keyDown(sep, { key: 'ArrowRight' })
    expect(stage.style.width).toBe('296px')
  })

  it('CSS：侧栏不再自己画右边框，也不再留那份手写把手', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const at = css.indexOf('\n.ws-sidebar {')
    expect(at).toBeGreaterThan(-1)
    const block = css.slice(at, css.indexOf('}', at))
    expect(block, '侧栏又画了自己的右边框 —— 会和原语的缝并排成两条线').not.toContain(
      'border-right',
    )
    expect(css, '`.ws-sidebar__splitter` 是第二份手写把手，已经收进原语了').not.toContain(
      '.ws-sidebar__splitter',
    )
  })
})
