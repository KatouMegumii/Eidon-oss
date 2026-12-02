import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { addComponent } from './pageEditorActions.testkit'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'
import { PageActionsProvider, PageActionsSlot } from '../../components/layout/PageActions'
import { PageContextProvider } from '../../components/layout/PageContext'
import { PageContextSlot } from '../../components/layout/PageContext.testkit'
import { ArtifactsSlot } from './artifactsSlot.testkit'
import type { CanvasPage, PageLayout } from '../../lib/pageLayoutApi'
import { SHORTCUT_SCOPES } from '../../lib/shortcuts/registry'

vi.mock('../../lib/pageApi', () => ({
  pageApi: { create: vi.fn(), list: vi.fn(), rename: vi.fn(), remove: vi.fn() },
}))

vi.mock('../../lib/pageLayoutApi', () => ({
  pageLayoutApi: {
    get: vi.fn(),
    save: vi.fn(),
    importImage: vi.fn(),
    readAsset: vi.fn(),
  },
}))

const notify = vi.fn()
vi.mock('../../components/notifications/useToast', () => ({
  useToast: () => ({ notify }),
}))

import { pageApi, type CanvasPage as CanvasPageDto } from '../../lib/pageApi'
import { pageLayoutApi } from '../../lib/pageLayoutApi'
import PageEditorPage from './PageEditorPage'

const mockPageApi = vi.mocked(pageApi)
const mockLayoutApi = vi.mocked(pageLayoutApi)

const page1: CanvasPageDto = {
  id: 'pg1',
  project_id: 'p1',
  name: '未命名页面 1',
  created_at: '2024-01-02 00:00:00',
  updated_at: '2024-01-02 00:00:00',
}

const canvasPage: CanvasPage = {
  ...page1,
  background: 'white',
  width: 1200,
  height: 840,
  layout: 'free',
  gridVisible: true,
  gridStyle: 'dots',
  gridSize: 8,
  snap: true,
  guides: true,
  rulers: true,
  columns: 12,
  margin: 24,
  marginTop: 24,
  marginRight: 24,
  marginBottom: 24,
  marginLeft: 24,
  gutter: 16,
  rowHeight: 24,
  // 用户参考线是页面内容（`page.userGuides`，迁移 038）
  userGuides: [],
}

const emptyLayout: PageLayout = { page: canvasPage, nodes: [] }

const textNode = (id: string, x: number, y: number, w = 480, h = 64) => ({
  id,
  kind: 'text' as const,
  props: { text: id, size: 24, weight: 600, color: '#1d2532', align: 'left' as const },
  x,
  y,
  w,
  h,
  hidden: false,
  locked: false,
})

beforeEach(() => {
  vi.clearAllMocks()
  notify.mockClear()
  mockPageApi.list.mockResolvedValue([page1])
  mockLayoutApi.get.mockResolvedValue(emptyLayout)
  mockLayoutApi.save.mockResolvedValue(emptyLayout)
  mockLayoutApi.readAsset.mockResolvedValue('data:image/png;base64,AAA')
})

async function renderEditor() {
  const view = render(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/projects/p1/canvas/pg1']}>
        <PageActionsProvider>
          <PageContextProvider>
            <div data-testid="topbar-context">
              <PageContextSlot />
            </div>
            <div data-testid="topbar-actions">
              <PageActionsSlot />
            </div>
            {/* 「组件」页签的落点：组件设置面板只画在那里（外壳那一栏在页面用例里不存在）。 */}
            <ArtifactsSlot panel="component" />
            <Routes>
              <Route path="/projects/:projectId" element={<div>项目概览</div>} />
              <Route path="/projects/:projectId/canvas/:pageId" element={<PageEditorPage />} />
            </Routes>
          </PageContextProvider>
        </PageActionsProvider>
      </MemoryRouter>
    </ThemeProvider>,
  )
  await screen.findByRole('button', { name: '保存' })
  /**
   * **再等版面真的读回来**（2026-10-14 修偶发）。
   *
   * 「保存」按钮在版面读回来**之前**就存在（它是顶栏动作，不看 `layout`），
   * 所以只等它是不够的：任何依赖"画布已挂好 / 组件已渲染"的用例都会跟异步加载赛跑，
   * 表现是**全量跑偶发红、单文件跑不出来**（本文件此前已经为此在 `zoom100` 里打过补丁，
   * 并留了注释）。这里直接等画布出现 —— `PageCanvas` 只在有版面时才挂载，
   * 于是"等到 `.canvas`"就是"版面已就绪"的确定信号，一次把这类竞态全部消掉。
   */
  await waitFor(() =>
    expect(
      view.container.querySelector('.canvas') ?? screen.queryByText('这个页面不存在'),
    ).not.toBeNull(),
  )
  /**
   * **再等画布把 fit 回报上来**（2026-10-29 修偶发）。
   *
   * 只等 `.canvas` 还不够：画布挂载后还会量一次视口、把 `scale` 从初值 1 改成 fit 比例，
   * 那次 re-render 会**在右键刚打开菜单之后落地**，把菜单关掉/把右键目标换掉 ——
   * 表现是 `Unable to find role="menu"`，且只在全量并行（208 个文件抢 CPU）时出现。
   * 缩放滑块不再是 100% = 画布已回报 fit，此后没有挂起的重渲染，右键才是确定的。
   */
  const zoomSlider = screen.getByLabelText('画布缩放') as HTMLInputElement
  await waitFor(() => expect(zoomSlider.value).not.toBe('100'))
  const container = view.container
  /** 画布上每枚组件的像素框（inline style，画布坐标） */
  const boxes = () =>
    Array.from(container.querySelectorAll<HTMLElement>('.canvas .node')).map((el) => ({
      left: Number.parseFloat(el.style.left),
      top: Number.parseFloat(el.style.top),
      width: Number.parseFloat(el.style.width),
      height: Number.parseFloat(el.style.height),
    }))
  /**
   * 缩放设成 100%：测试里指针位移就是画布位移（jsdom 量不到视口，否则是"适应页面内容"那档）。
   * 状态栏那个缩放 2026-10-10 换成了滑块，jsdom 里拖不了滑块，用 change 直接给值（等价于拖到 100）。
   *
   * **先等画布把 fit 的真实比例回报上来**：`scale` 的初值是 1，画布挂载之前滑块显示的就是
   * 100%，这时 change 到 100 会被 React 的值跟踪器当成"值没变"而**吞掉**（`onZoom` 不触发），
   * 于是画布停在 fit 比例、指针位移被按小比例算 —— 2026-10-13 全量跑时抓到的偶发
   * （单个文件跑不出来；`renderEditor` 等的「保存」按钮在版面读回来之前就存在，所以这里有竞态）。
   * 等到滑块不再是 100%（= 画布已回报 fit）再改，就既确定又顺带保证画布挂好了。
   */
  const zoom100 = async () => {
    const slider = screen.getByLabelText('画布缩放') as HTMLInputElement
    await waitFor(() => expect(slider.value).not.toBe('100'))
    fireEvent.change(slider, { target: { value: '100' } })
  }
  return { ...view, boxes, zoom100, container }
}

const setNum = async (label: string, v: number) => {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.type(input, String(v))
  await userEvent.tab()
}

/**
 * 右栏**下缘**那两个大类（位置与尺寸 / 对齐参考）现在**默认展开**（用户 2026-10-13：
 * "改成默认展开这俩吧"）。这个辅助函数是**幂等**的：已经展开就不点，收起时点开 ——
 * 于是"要动里面的控件就先展开"的用例不用关心默认值。返回那个分区元素。
 */
const openSection = async (container: HTMLElement, title: string) => {
  const sec = Array.from(
    container.querySelectorAll<HTMLElement>('.inspector-bottom > .property-section'),
  ).find((s) => s.querySelector('.group-title')?.textContent === title)
  expect(sec, `找不到分区：${title}`).toBeTruthy()
  const toggle = sec!.querySelector('.collapse-toggle') as HTMLElement
  if (toggle.getAttribute('aria-expanded') === 'false') await userEvent.click(toggle)
  return sec as HTMLElement
}

/**
 * 加组件**只有工具栏「新增」一个入口**了（2026-10-13 用户："组件在 bar 上面加个按钮新增"，
 * 左栏组件库整个收掉）：先点开那个下拉，再点菜单里那一项。
 * `name` 就是菜单里的字（文本 / 图片 / 纵向分隔线 …）。
 *
 * **幂等**：面板点开一次就留着（跟「网格与视图」那两个下拉同一口径，连续加几枚不用反复开），
 * 所以已经开着就不再点触发按钮（再点一下是"收起"）。
 */

/** jsdom 里所有矩形都是 0 —— 需要几何的用例自己造一份 */
const rect = (left: number, top: number, width: number, height: number) =>
  ({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect

/**
 * `.paper-frame` 的内联 translate = **视口平移**（屏幕 px）。
 * J（2026-10-13）起平移不再走 `scrollLeft/scrollTop`（视口是变换，不是滚动容器），
 * 所以断言平移一律看这里。
 */
const panOf = (frame: HTMLElement) => {
  const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(frame.style.transform)
  return { x: Number(m?.[1] ?? Number.NaN), y: Number(m?.[2] ?? Number.NaN) }
}

// 拆成多份测试后，每份都复制这段 header；统一导出，避免"本文件没用到某个 helper"
// 被 no-unused-vars / TS6133 判成死代码。
export {
  notify,
  mockPageApi,
  mockLayoutApi,
  page1,
  canvasPage,
  emptyLayout,
  textNode,
  renderEditor,
  setNum,
  openSection,
  addComponent,
  rect,
  panOf,
}

describe('PageEditorPage — 画布右键菜单', () => {
  /**
   * 选中态菜单：右键一个组件。
   *
   * 用 `findByRole` 而不是 `getByRole`：菜单是在事件处理里挂上来的，全量并行跑（208 个文件）
   * 时 React 的提交可能晚一拍，同步断言会偶发 "unable to find role=menu"
   * （2026-10-29 全量跑抓到一次，单文件跑不出来）。`findBy*` 等的是**确定的终态**，不是加超时。
   */
  const openNodeMenu = async (container: HTMLElement, id: string) => {
    fireEvent.contextMenu(container.querySelector(`[data-node="${id}"]`) as HTMLElement, {
      clientX: 300,
      clientY: 200,
    })
    return screen.findByRole('menu', { name: '组件菜单' })
  }

  /** 无选中态菜单：右键画布空白 */
  const openCanvasMenu = async (container: HTMLElement, x = 400, y = 300) => {
    fireEvent.contextMenu(container.querySelector('.canvas') as HTMLElement, {
      clientX: x,
      clientY: y,
    })
    return screen.findByRole('menu', { name: '画布菜单' })
  }

  const labelsOf = (scope: HTMLElement) =>
    within(scope)
      .getAllByRole('menuitem')
      .map((b) => b.getAttribute('aria-label'))

  it('右键组件：条目顺序照设计稿，快捷键只是**标签**（注册表里没有这些键位）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    const menu = await openNodeMenu(container, 'n1')

    expect(labelsOf(menu)).toEqual(['剪切', '复制', '粘贴', '组合', '置于顶层', '置于底层', '锁定'])
    expect(menu.querySelectorAll('.menu-divider')).toHaveLength(1)
    // 快捷键标签是设计稿的规格，显示出来；但**不新建全局键位**
    const shortcutOf = (name: string) =>
      within(menu).getByRole('menuitem', { name }).querySelector('.shortcut')?.textContent
    expect(shortcutOf('剪切')).toBe('⌘X')
    expect(shortcutOf('复制')).toBe('⌘C')
    expect(shortcutOf('粘贴')).toBe('⌘V')
    const canvasIds = SHORTCUT_SCOPES.find((s) => s.scope === 'canvas')!.actions.map((a) => a.id)
    // 组合那三条 2026-10-13 起是**真键位**（组合功能补全了），不再是"只做展示"；
    // 其余几条仍然只是设计稿上的标签。
    for (const id of ['cut', 'front', 'back', 'forward', 'backward']) {
      expect(canvasIds).not.toContain(id)
    }
    for (const id of ['group', 'regroup', 'ungroup']) {
      expect(canvasIds).toContain(id)
    }
  })

  it('子菜单：组合三条按选中集可点（单枚时灰）、置于顶层 / 置于底层 悬停向右展开', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    const menu = await openNodeMenu(container, 'n1')
    expect(screen.queryByRole('menu', { name: '组合' })).toBeNull()

    await userEvent.hover(within(menu).getByRole('menuitem', { name: '组合' }))
    const group = screen.getByRole('menu', { name: '组合' })
    expect(labelsOf(group)).toEqual(['组合', '重新组合', '取消组合'])
    // 只选中一枚：三条都点不了（一枚成组没意义，也没选中任何组合）
    for (const label of ['组合', '重新组合', '取消组合']) {
      expect(within(group).getByRole('menuitem', { name: new RegExp(`^${label}`) })).toBeDisabled()
    }
    // 没实现的条目**画出来但是灰的**（不是隐藏，也不是能点的假控件）
    within(group)
      .getAllByRole('menuitem')
      .forEach((b) => expect(b).toBeDisabled())
    expect(
      within(group).getByRole('menuitem', { name: '组合' }).querySelector('.shortcut')?.textContent,
    ).toBe('⌥⌘G')
    expect(group.querySelectorAll('.menu-divider')).toHaveLength(1)

    await userEvent.hover(within(menu).getByRole('menuitem', { name: '置于顶层' }))
    const front = screen.getByRole('menu', { name: '置于顶层' })
    expect(labelsOf(front)).toEqual(['置于顶层', '前移一层'])
    expect(
      within(front).getByRole('menuitem', { name: '前移一层' }).querySelector('.shortcut')
        ?.textContent,
    ).toBe('⌥⇧⌘F')

    await userEvent.hover(within(menu).getByRole('menuitem', { name: '置于底层' }))
    const back = screen.getByRole('menu', { name: '置于底层' })
    expect(labelsOf(back)).toEqual(['置于底层', '后移一层'])
    expect(
      within(back).getByRole('menuitem', { name: '后移一层' }).querySelector('.shortcut')
        ?.textContent,
    ).toBe('⌥⇧⌘B')
  })

  it('没选中组件：剪切 / 复制 灰着，粘贴可用；「网格和参考线」在，删除按**右键有没有命中参考线**灰', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    // 先用选中态菜单里的「复制」把剪贴板填上（粘贴才有意义）
    const nodeMenu = await openNodeMenu(container, 'n1')
    await userEvent.click(within(nodeMenu).getByRole('menuitem', { name: '复制' }))
    expect(screen.queryByRole('menu')).toBeNull()

    // 再右键空白：剪切 / 复制 无从下手 → 灰；粘贴只挑剪贴板里有没有东西
    const menu = await openCanvasMenu(container)
    expect(labelsOf(menu)).toEqual(['剪切', '复制', '粘贴', '网格和参考线'])
    expect(within(menu).getByRole('menuitem', { name: '剪切' })).toBeDisabled()
    expect(within(menu).getByRole('menuitem', { name: '复制' })).toBeDisabled()
    expect(within(menu).getByRole('menuitem', { name: '粘贴' })).not.toBeDisabled()

    await userEvent.hover(within(menu).getByRole('menuitem', { name: '网格和参考线' }))
    const sub = screen.getByRole('menu', { name: '网格和参考线' })
    expect(labelsOf(sub)).toEqual(['添加垂直参考线', '添加水平参考线', '删除'])
    // 空白右键：没有命中的参考线 → 「删除」灰着（不会"空右键删全部"）
    expect(within(sub).getByRole('menuitem', { name: '删除' })).toBeDisabled()
  })

  it('菜单执行完就关；点别处 / Esc / 画布平移也关', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement

    // 点别处（Base UI 的鼠标"点外面"认完整的 click，不是 pointerdown）
    await openNodeMenu(container, 'n1')
    await userEvent.click(document.body)
    expect(screen.queryByRole('menu')).toBeNull()

    // Esc
    await openNodeMenu(container, 'n1')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()

    // 画布平移（J：视口不滚了，普通滚轮 = 平移）也关菜单
    await openNodeMenu(container, 'n1')
    fireEvent.wheel(vp, { deltaY: -100 })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('画布右键菜单：挂在工作台顶层（.dash-page），层级盖过工具栏 / 状态栏 / 缩略图 / 参考线', async () => {
    // 用户 2026-10-13："右键菜单的层级太低了，应该是嘴上一层才对"。
    const { container } = await renderEditor()
    const canvas = container.querySelector('.canvas') as HTMLElement
    fireEvent.contextMenu(canvas, { clientX: 120, clientY: 90 })
    const menu = container.querySelector('.canvas-menu') as HTMLElement
    expect(menu).not.toBeNull()
    // ① 结构：菜单（经 AnchoredLayer 的定位层）portal 进 `.dash-page`，不在 `.stage` / `.dash-page__body`
    //    （三栏）里面。层叠上下文一旦在三栏那层成立，再高的 z-index 也出不来（本仓在顶栏踩过同款坑）。
    //    z-index 必须落在定位层上（它才是 fixed 的那层），所以菜单的父节点就是带 z-index 的那层。
    const layer = menu.parentElement as HTMLElement
    expect(layer.classList.contains('canvas-menu-layer')).toBe(true)
    expect(layer.parentElement?.closest('.dash-page')).not.toBeNull()
    expect(menu.closest('.stage')).toBeNull()
    expect(menu.closest('.dash-page__body')).toBeNull()
    // ② 层级：jsdom 不加载样式表，所以这条是**静态 CSS 断言**（值写在一处、这里对一遍）。
    const css = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    )
    const zOf = (sel: string) => {
      const i = css.indexOf(`\n${sel}`)
      expect(i, `找不到规则：${sel}`).toBeGreaterThan(-1)
      const m = /z-index:\s*(\d+)/.exec(css.slice(i, css.indexOf('}', i)))
      expect(m, `${sel} 没有 z-index`).not.toBeNull()
      return Number(m![1])
    }
    const menuZ = zOf('.dash .canvas-menu-layer {')
    expect(menuZ).toBeGreaterThan(zOf('.dash .toolbar {')) // 24
    expect(menuZ).toBeGreaterThan(zOf('.dash .status {')) // 25
    expect(menuZ).toBeGreaterThan(zOf('.dash .minimap {')) // 20
    expect(menuZ).toBeGreaterThan(zOf('.dash .user-guide {')) // 40
    // 仍低于真正的顶层浮层（模态 200 / toast 300）
    expect(menuZ).toBeLessThan(zOf('.dash .modal-backdrop {'))
    expect(menuZ).toBeLessThan(zOf('.dash .toast {'))
  })

  it('画布浮层一律挂在产品根上：工具栏下拉 / 缩放档位 / 取色盘都不在触发器那条祖先链里（2026-11-04）', async () => {
    // 原来工具栏下拉挂回自己的 `.tool-pop`、缩放档位挂回 `.zoom-menu`：样式靠 `.toolbar` / `.status`
    // 祖先链才命中，层级也被两条栏（24 / 25）的层叠上下文关住。现在样式只认面板自己的类。
    const { container } = await renderEditor()
    const root = container.querySelector('[data-product="canvas"]') as HTMLElement
    expect(root).not.toBeNull()
    /** 定位层（面板的父节点）往上第一个"不是 portal 壳"的元素必须就是产品根 */
    const hostOf = (panel: Element | null) => {
      expect(panel).not.toBeNull()
      let el = panel!.parentElement!.parentElement
      while (el?.hasAttribute('data-base-ui-portal')) el = el.parentElement
      return el
    }
    await userEvent.click(screen.getByRole('button', { name: '画布尺寸' }))
    const panel = container.querySelector('.tool-pop__panel')
    expect(panel!.parentElement).toHaveClass('bar-menu-layer')
    expect(hostOf(panel)).toBe(root)
    await userEvent.click(within(panel as HTMLElement).getByRole('button', { name: '画布颜色' }))
    expect(hostOf(container.querySelector('.picker'))).toBe(root)
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(container.querySelector('.tool-pop__panel')).toBeNull())

    await userEvent.click(screen.getByRole('button', { name: '缩放' }))
    const zoom = await waitFor(() => {
      const el = container.querySelector('.zoom-dropdown')
      expect(el).not.toBeNull()
      return el
    })
    expect(zoom!.parentElement).toHaveClass('bar-menu-layer')
    expect(hostOf(zoom)).toBe(root)

    // 层级（静态 CSS 断言）：高于两条栏 / 缩略图 / 参考线，低于从它里面开出来的取色盘与右键菜单
    const css = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    )
    const zOf = (sel: string) => {
      const i = css.indexOf(`\n${sel}`)
      expect(i, `找不到规则：${sel}`).toBeGreaterThan(-1)
      return Number(/z-index:\s*(\d+)/.exec(css.slice(i, css.indexOf('}', i)))?.[1])
    }
    const bar = zOf('.dash .bar-menu-layer {')
    for (const below of [
      '.dash .toolbar {',
      '.dash .status {',
      '.dash .minimap {',
      '.dash .user-guide {',
    ])
      expect(bar, below).toBeGreaterThan(zOf(below))
    expect(bar).toBeLessThan(zOf('.dash .picker-layer {'))
    expect(bar).toBeLessThan(zOf('.dash .canvas-menu-layer {'))
  })

  it('菜单动作真的改了版面（置于顶层），而且走撤销栈', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 100), textNode('n2', 140, 140)],
    })
    const { container } = await renderEditor()
    /** 画布 DOM 顺序 = 层叠（数组靠后画在上面） */
    const order = () =>
      Array.from(container.querySelectorAll('.canvas .node')).map(
        (el) => (el as HTMLElement).dataset.node,
      )
    expect(order()).toEqual(['n1', 'n2'])

    const menu = await openNodeMenu(container, 'n1')
    await userEvent.hover(within(menu).getByRole('menuitem', { name: '置于顶层' }))
    const front = screen.getByRole('menu', { name: '置于顶层' })
    await userEvent.click(within(front).getByRole('menuitem', { name: '置于顶层' }))
    expect(order()).toEqual(['n2', 'n1'])
    expect(screen.queryByRole('menu')).toBeNull()

    await userEvent.keyboard('{Meta>}z{/Meta}')
    await waitFor(() => expect(order()).toEqual(['n1', 'n2']))
  })

  it('「锁定」用同一个 toggleLock：锁上之后右键菜单那一条变成「解锁」', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    const menu = await openNodeMenu(container, 'n1')
    await userEvent.click(within(menu).getByRole('menuitem', { name: '锁定' }))
    expect(container.querySelector('.canvas .node.locked')).not.toBeNull()
    const again = await openNodeMenu(container, 'n1')
    expect(within(again).getByRole('menuitem', { name: '解锁' })).toBeInTheDocument()
    // 锁定的组件不能剪切（跟删除那条同一个口径）→ 剪切灰着
    expect(within(again).getByRole('menuitem', { name: '剪切' })).toBeDisabled()
  })
})
