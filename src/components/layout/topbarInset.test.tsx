import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ReactNode } from 'react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'
import { useHideTopbar } from './usePageContext'

vi.mock('../../lib/projectApi', () => ({
  projectApi: { list: vi.fn().mockResolvedValue([]), create: vi.fn(), open: vi.fn() },
}))

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: { list: vi.fn().mockResolvedValue([]), create: vi.fn() },
}))

import { AppShell } from './AppShell'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'
import { EDGE_MIN_INSET } from '../../lib/routeUtils'
import { SIDEBAR_ANIM_MS } from '../../lib/anim'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 顶栏两侧与"内容列"对齐：`WorkspaceShell` 按当前内容列的左右缘算内边距，而全宽页面
 * （内容贴边）两个值都会算成 0 —— 左边 context 贴到窗口左边（看着比别的页面的 context
 * 更靠左：它原来对齐的是那圈被去掉的圆角矩形的左缘），右边动作区贴到窗口右边（按钮提示
 * 顶到窗口圆角）。
 *
 * **这里返回的是附加量**：`.ws-topbar` 自己已经有 `--sp-3`（12）的基础内边距。
 * 全宽页面附加 0 → 总 12（= `EDGE_MIN_INSET`）；宽栏页面附加 12 → 总 24（对齐 frame 的
 * 24 内边距）。2026-11-16 之前这里对 0 又兜底了 12，全宽页面实际落到 24 —— 对话页外壳
 * 顶栏与四栏对话栏头因此差 12px，点页面进 / 出四栏时标题会往里跳一下。
 *
 * jsdom 的窗口是 1024px：侧栏展开约 228 → mainWidth < 1440，没有 1440 居中偏移，于是
 * 宽栏页面（/tasks）附加正好是 `frame padding 24 − topbar padding 12 = 12`；全宽页面
 * （/datasets）附加是 0。
 */
const TOPBAR_BASE_PAD = 12
/** 附加量 + `.ws-topbar` 的基础内边距 = 屏幕上真正的内边距。 */
const totalInset = (value: string | undefined) => Number.parseFloat(value ?? '0') + TOPBAR_BASE_PAD
function renderRoute(path: string) {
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
  return {
    contextPad: container.querySelector<HTMLElement>('.ws-topbar__context')?.style.paddingLeft,
    // 2026-11-06 起右缘内边距挂在**右端那一簇**上（产物开关与动作区共用同一根右缘）。
    actionsInset: container.querySelector<HTMLElement>('.ws-topbar__trailing')?.style.marginRight,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  document.body.innerHTML = ''
})

/** 一个"请求隐藏顶栏"的页（新建对话就是这么做的）。 */
function HideTopbarProbe() {
  useHideTopbar(true)
  return <div data-testid="hide-page" />
}

function renderWithShell(path: string, element: ReactNode) {
  const { container } = renderWithQuery(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path={path} element={element} />
          </Route>
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  )
  return container
}

describe('顶栏 context / 动作区的贴边', () => {
  it('宽栏页面：附加 12 → 总 24，对齐 frame 的 24 内边距', () => {
    const { contextPad, actionsInset } = renderRoute('/tasks')
    expect(contextPad).toBe('12px')
    expect(actionsInset).toBe('12px')
    expect(totalInset(contextPad)).toBe(24)
    expect(totalInset(actionsInset)).toBe(24)
  })

  it('全宽页面（/datasets）：附加 0 → 总 12（`EDGE_MIN_INSET`），不贴到窗口两缘', () => {
    const { contextPad, actionsInset } = renderRoute('/datasets')
    expect(contextPad).toBe('0px')
    expect(actionsInset).toBe('0px')
    expect(totalInset(contextPad)).toBe(EDGE_MIN_INSET)
    expect(totalInset(actionsInset)).toBe(EDGE_MIN_INSET)
  })

  it('数据集详情（也是全宽）与列表页一致', () => {
    const { contextPad, actionsInset } = renderRoute('/datasets/d1')
    expect(contextPad).toBe('0px')
    expect(actionsInset).toBe('0px')
    expect(totalInset(contextPad)).toBe(EDGE_MIN_INSET)
    expect(totalInset(actionsInset)).toBe(EDGE_MIN_INSET)
  })

  it('页面要求隐藏顶栏时：标题栏不画，但**透明拖拽带**还在（新建对话）', () => {
    const container = renderWithShell('/hide-probe', <HideTopbarProbe />)
    // 画出来的那条没了（没有 context / 动作 / 标题）。
    // 注意限定 `.ws-main`：右侧产物栏的头也挂 `.ws-topbar`（复用同一套度量，2026-11-06）。
    expect(container.querySelector('.ws-main header.ws-topbar')).toBeNull()
    // 但窗口还得能拖：同高的一条透明带，拖拽 handler 挂在它上面
    expect(container.querySelector('.ws-topbar--ghost')).not.toBeNull()
    expect(container.querySelector('.ws-topbar--ghost')).toHaveClass('ws-topbar')
  })
})

describe('侧栏收起 / 展开时的补间（用户 2026-11-06："先左跳右跳一下才到位"）', () => {
  const layout = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
  const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')

  it('context / actions 的补间与侧栏动画同一条时长与缓动', () => {
    // 侧栏宽度走 WAAPI（180ms / 同一条 cubic-bezier），标题的内边距必须用**同一条**，
    // 否则两者轨迹不同：标题先瞬移、再跟着侧栏滑，就是"跳一下才到位"。
    const easing = 'cubic-bezier(0.25, 0.1, 0.25, 1)'
    expect(layout).toContain(`transition: padding-left var(--dur-180) ${easing};`)
    expect(layout).toContain(`transition: margin-right var(--dur-180) ${easing};`)
    // 时长只有一处数字：CSS 的 token 必须等于 JS 那个常量
    expect(tokens).toContain('--dur-180: 180ms')
    expect(SIDEBAR_ANIM_MS).toBe(180)
  })

  it('四栏栏头与外壳顶栏 context 同一档：`gap` 必须是 `--sp-2`', () => {
    /* `.ws-topbar` 的 `gap: --sp-3` 写在文件后面，单类同权重会把 `.ws-split-head`
       的 `--sp-2` 压掉 —— 图标到标题差 4px。点页面进 / 出四栏时栏头在外壳顶栏和
       四栏栏头之间切换，那 4px 就是用户看到的"往里面缩了一下"。 */
    expect(layout).toMatch(/\.ws-topbar\.ws-split-head\s*\{[^}]*gap:\s*var\(--sp-2\)/)
    expect(layout).toContain('.ws-topbar__context {')
  })

  it('补间只在"正在收起 / 展开"这个窗口里开，不拖慢 resize 与换路由', () => {
    expect(layout).toContain(".ws[data-sidebar-animating='true'] .ws-topbar__context {")
    expect(layout).toContain(".ws[data-sidebar-animating='true'] .ws-topbar__actions {")
  })

  it('四栏栏头吃同一条补间（用户 2026-11-16："窄形态下收起 context 又会左右跳"）', () => {
    /* 四栏那一屏没有外壳顶栏，栏头自己就是 context（`.ws-split-head` 的 padding-left
       由外壳按 `topbarPadLeft` 写在行内）。少了这条补间它会**瞬移**：侧栏一收，
       padding 12 → 224（让开红绿灯），而对话栏此刻还只有 320 宽 —— 栏头内容放不下，
       右端那簇按钮被栏的 `overflow:hidden` 裁掉再随栏宽长回来（同一件事的第二个症状：
       "只有最右边那枚按钮会抖一下"）。 */
    expect(layout).toContain(".ws[data-sidebar-animating='true'] .ws-split-head {")
    expect(layout).toMatch(
      /\.ws\[data-sidebar-animating='true'\] \.ws-split-head \{\s*transition: padding-left var\(--dur-180\) cubic-bezier\(0\.25, 0\.1, 0\.25, 1\);/,
    )
    // 减弱动态效果时跟另外两处一起关掉（不能只关一部分）。
    expect(layout).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.ws\[data-sidebar-animating='true'\] \.ws-topbar__context,\s*\.ws\[data-sidebar-animating='true'\] \.ws-topbar__actions,\s*\.ws\[data-sidebar-animating='true'\] \.ws-split-head \{\s*transition: none;/,
    )
  })
})
