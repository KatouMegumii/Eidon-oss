import { describe, it, expect, vi, beforeEach } from 'vitest'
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
 * 右栏**下缘**那两个大类（位置与尺寸 / 对齐参考）**默认收起**（2026-11-19 定的；
 * 2026-10-13 曾短暂改成展开）。这个辅助函数是**幂等**的：已经展开就不点，收起时点开 ——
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

describe('PageEditorPage — 用户参考线（参考线）', () => {
  const openGuideSubmenu = async (container: HTMLElement, x: number, y: number) => {
    fireEvent.contextMenu(container.querySelector('.canvas') as HTMLElement, {
      clientX: x,
      clientY: y,
    })
    const menu = screen.getByRole('menu', { name: '画布菜单' })
    await userEvent.hover(within(menu).getByRole('menuitem', { name: '网格和参考线' }))
    return screen.getByRole('menu', { name: '网格和参考线' })
  }

  const addGuide = async (container: HTMLElement, x: number, y: number, kind: '垂直' | '水平') => {
    const sub = await openGuideSubmenu(container, x, y)
    await userEvent.click(within(sub).getByRole('menuitem', { name: `添加${kind}参考线` }))
  }

  /** 菜单里的条目顺序（与右键菜单那一组同一个读法） */
  const labelsOf = (scope: HTMLElement) =>
    within(scope)
      .getAllByRole('menuitem')
      .map((b) => b.getAttribute('aria-label'))

  it('加垂直 / 水平参考线：落在右键点到的位置，且**不是组件**', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100()

    await addGuide(container, 300, 200, '垂直')
    const v = container.querySelector('.user-guide.vertical') as HTMLElement
    expect(v).not.toBeNull()
    expect(v.style.left).toBe('300px')
    // 参考线没有 data-node → 不进框选、不进 layout.nodes、不会被保存/导出
    expect(v.hasAttribute('data-node')).toBe(false)
    expect(container.querySelectorAll('.canvas .node')).toHaveLength(0)

    await addGuide(container, 150, 400, '水平')
    const h = container.querySelector('.user-guide.horizontal') as HTMLElement
    expect(h.style.top).toBe('400px')
    expect(container.querySelectorAll('.user-guide')).toHaveLength(2)
  })

  it('参考线拖得动：位置跟着走；拖出画布只**夹回页面内**，不删它', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    await addGuide(container, 300, 200, '垂直')
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const guide = () => container.querySelector('.user-guide.vertical') as HTMLElement

    fireEvent.pointerDown(guide(), { button: 0, clientX: 300, clientY: 100 })
    fireEvent.pointerMove(vp, { clientX: 500, clientY: 100 })
    expect(guide().style.left).toBe('500px')
    fireEvent.pointerUp(vp)
    expect(guide().style.left).toBe('500px')

    // 拖出画布（画布 x < 0）→ 夹回 0，**不删**（删除只有"选中 + 右键"一条路）
    fireEvent.pointerDown(guide(), { button: 0, clientX: 500, clientY: 100 })
    fireEvent.pointerMove(vp, { clientX: -60, clientY: 100 })
    fireEvent.pointerUp(vp)
    expect(guide()).not.toBeNull()
    expect(guide().style.left).toBe('0px')
  })

  it('拖动参考线松手后不再停在"拖动态"（用户 2026-11-10："要点一下才会变回去"）', async () => {
    // 选中态与拖动中是同一套实线 + 光晕，拖完还留着选中，看着就像一直没松手。
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    await addGuide(container, 300, 200, '垂直')
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const guide = () => container.querySelector('.user-guide.vertical') as HTMLElement

    fireEvent.pointerDown(guide(), { button: 0, clientX: 300, clientY: 100 })
    fireEvent.pointerMove(vp, { clientX: 500, clientY: 100 })
    // 拖动中：同时挂着选中与拖动中（视觉同一套）
    expect(guide()).toHaveClass('is-dragging')
    expect(guide()).toHaveClass('is-selected')
    fireEvent.pointerUp(vp)
    // 松手即回常态：位置落下，两个状态都不留
    expect(guide().style.left).toBe('500px')
    expect(guide()).not.toHaveClass('is-dragging')
    expect(guide()).not.toHaveClass('is-selected')

    // 单击（不拖）仍然选中 —— 那条"选中 + 右键 → 删除"的路不受影响
    fireEvent.pointerDown(guide(), { button: 0, clientX: 500, clientY: 100 })
    fireEvent.pointerUp(vp)
    expect(guide()).toHaveClass('is-selected')
  })

  it('左键点中参考线 = 选中（有可见的选中态）；点空白取消选中', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    await addGuide(container, 300, 200, '垂直')
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const guide = () => container.querySelector('.user-guide.vertical') as HTMLElement
    expect(guide()).not.toHaveClass('is-selected')

    fireEvent.pointerDown(guide(), { button: 0, clientX: 300, clientY: 100 })
    fireEvent.pointerUp(vp)
    expect(guide()).toHaveClass('is-selected')

    // 点空白 → 取消选中
    fireEvent.pointerDown(vp, { button: 0, clientX: 900, clientY: 700 })
    fireEvent.pointerUp(vp)
    expect(guide()).not.toHaveClass('is-selected')
  })

  it('右键命中参考线：菜单变成**平铺四项**（没有「网格和参考线 ›」壳），删除只删这一条', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    await addGuide(container, 200, 200, '垂直')
    await addGuide(container, 300, 300, '水平')
    expect(container.querySelectorAll('.user-guide')).toHaveLength(2)

    // 右键点在纵线上：它被选中
    fireEvent.contextMenu(container.querySelector('.user-guide.vertical') as HTMLElement, {
      clientX: 200,
      clientY: 200,
    })
    expect(container.querySelector('.user-guide.vertical')).toHaveClass('is-selected')
    const menu = screen.getByRole('menu', { name: '画布菜单' })
    expect(labelsOf(menu)).toEqual(['添加垂直参考线', '添加水平参考线', '颜色', '删除'])
    // 平铺：没有那层壳
    expect(within(menu).queryByRole('menuitem', { name: '网格和参考线' })).toBeNull()
    // 剪切 / 复制 / 粘贴也不在参考线菜单里
    expect(within(menu).queryByRole('menuitem', { name: '剪切' })).toBeNull()

    const del = within(menu).getByRole('menuitem', { name: '删除' })
    expect(del).not.toBeDisabled()
    await userEvent.click(del)

    // 只少了那一条
    expect(container.querySelectorAll('.user-guide')).toHaveLength(1)
    expect(container.querySelector('.user-guide.vertical')).toBeNull()
    expect(container.querySelector('.user-guide.horizontal')).not.toBeNull()

    await userEvent.keyboard('{Meta>}z{/Meta}')
    await waitFor(() => expect(container.querySelectorAll('.user-guide')).toHaveLength(2))
  })

  it('空白右键：还是画布菜单（有「网格和参考线 ›」），「删除」灰着、一条都不少', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    await addGuide(container, 200, 200, '垂直')
    await addGuide(container, 300, 300, '水平')
    expect(container.querySelectorAll('.user-guide')).toHaveLength(2)

    const sub = await openGuideSubmenu(container, 900, 700)
    const del = within(sub).getByRole('menuitem', { name: '删除' })
    expect(del).toBeDisabled()
    // 灰着就点不动：硬点也不许删掉任何一条
    await userEvent.click(del)
    expect(container.querySelectorAll('.user-guide')).toHaveLength(2)
  })

  it('颜色：右键参考线 → 「颜色」子菜单是一排色块；点一块改**这条线**的颜色（可撤销 + 落库）', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    await addGuide(container, 200, 200, '垂直')
    await addGuide(container, 300, 300, '水平')

    fireEvent.contextMenu(container.querySelector('.user-guide.vertical') as HTMLElement, {
      clientX: 200,
      clientY: 200,
    })
    const menu = screen.getByRole('menu', { name: '画布菜单' })
    await userEvent.hover(within(menu).getByRole('menuitem', { name: '颜色' }))
    const swatches = within(menu).getByRole('group', { name: '颜色' })
    const swatchButtons = within(swatches).getAllByRole('button')
    expect(swatchButtons).toHaveLength(10)
    // 默认色（强调蓝）那一块是选中的
    expect(within(swatches).getByRole('button', { name: '蓝' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await userEvent.click(within(swatches).getByRole('button', { name: '橙' }))
    // 菜单关掉、纵线换成橙色（只改这一条，横线还是默认色）
    expect(screen.queryByRole('menu', { name: '画布菜单' })).toBeNull()
    const v = container.querySelector('.user-guide.vertical') as HTMLElement
    const h = container.querySelector('.user-guide.horizontal') as HTMLElement
    expect(v.style.getPropertyValue('--guide-color')).toBe('#f97316')
    expect(h.style.getPropertyValue('--guide-color')).toBe('#3965e9')

    // 是页面数据改动：保存时带着颜色
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mockLayoutApi.save).toHaveBeenCalled())
    const calls = mockLayoutApi.save.mock.calls
    const last = calls[calls.length - 1]
    expect(last?.[1].userGuides).toEqual([
      expect.objectContaining({ axis: 'v', pos: 200, color: '#f97316' }),
      expect.objectContaining({ axis: 'h', pos: 300 }),
    ])

    // 撤销能退回默认色
    await userEvent.keyboard('{Meta>}z{/Meta}')
    await waitFor(() =>
      expect(
        (container.querySelector('.user-guide.vertical') as HTMLElement).style.getPropertyValue(
          '--guide-color',
        ),
      ).toBe('#3965e9'),
    )
  })

  it('老数据（没有 color）照样画：用默认色，长相不变', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      page: {
        ...canvasPage,
        userGuides: [
          { id: 'g1', axis: 'v', pos: 250 },
          { id: 'g2', axis: 'h', pos: 120, color: '#22c55e' },
        ],
      },
    })
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    expect(
      (container.querySelector('.user-guide.vertical') as HTMLElement).style.getPropertyValue(
        '--guide-color',
      ),
    ).toBe('#3965e9')
    expect(
      (container.querySelector('.user-guide.horizontal') as HTMLElement).style.getPropertyValue(
        '--guide-color',
      ),
    ).toBe('#22c55e')
  })

  it('拖动时跟光标显示**相对页面中心**的 ±px（0 = 正中）；hover 不显示', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100() // 画布 1200×840 → 中心 x=600、y=420
    await addGuide(container, 600, 200, '垂直') // 正中：相对 0
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const guide = () => container.querySelector('.user-guide.vertical') as HTMLElement
    const label = () => screen.queryByTestId('guide-drag-label')

    // hover：没有这个标签（还是现在这套 hover 表现）
    await userEvent.hover(guide())
    expect(label()).toBeNull()

    fireEvent.pointerDown(guide(), { button: 0, clientX: 600, clientY: 100 })
    fireEvent.pointerMove(vp, { clientX: 600, clientY: 100 })
    // 页面中心 → 0；标签跟着光标
    expect(label()?.textContent).toBe('0')
    expect((label() as HTMLElement).style.left).toBe('600px')
    expect((label() as HTMLElement).style.top).toBe('100px')

    // 往右 120px → +120
    fireEvent.pointerMove(vp, { clientX: 720, clientY: 100 })
    expect(label()?.textContent).toBe('+120')
    // 往左 80px → -80
    fireEvent.pointerMove(vp, { clientX: 520, clientY: 100 })
    expect(label()?.textContent).toBe('-80')

    // 松手就没了
    fireEvent.pointerUp(vp)
    expect(label()).toBeNull()
  })

  it('水平参考线的标签也按**页面中心**算（+ 向下 / - 向上）', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100() // 中心 y = 420
    await addGuide(container, 200, 420, '水平')
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const label = () => screen.queryByTestId('guide-drag-label')

    fireEvent.pointerDown(container.querySelector('.user-guide.horizontal') as HTMLElement, {
      button: 0,
      clientX: 200,
      clientY: 420,
    })
    fireEvent.pointerMove(vp, { clientX: 200, clientY: 420 })
    expect(label()?.textContent).toBe('0')
    fireEvent.pointerMove(vp, { clientX: 200, clientY: 500 })
    expect(label()?.textContent).toBe('+80')
    fireEvent.pointerMove(vp, { clientX: 200, clientY: 340 })
    expect(label()?.textContent).toBe('-80')
    fireEvent.pointerUp(vp)
  })

  // ── 吸附：每条都断言**精确坐标**（差半像素、吸错边、吸错轴都会红）──────────────
  // 关掉网格吸附（`snap:false`）单独验参考线那条；网格与参考线的相互作用另有两例。

  /** 单组件 + 可选参考线的版面（坐标都是画布像素） */
  const snapLayout = (opts: {
    guides?: { id: string; axis: 'v' | 'h'; pos: number }[]
    snap?: boolean
    node?: [number, number]
  }) => ({
    ...emptyLayout,
    page: { ...canvasPage, snap: opts.snap ?? false, userGuides: opts.guides ?? [] },
    nodes: [textNode('n1', opts.node?.[0] ?? 500, opts.node?.[1] ?? 200)],
  })

  /** 从组件身上按下、拖 (dx, dy)（100% 缩放下指针位移 = 画布位移） */
  const dragNode = (container: HTMLElement, dx: number, dy: number, alt = false) => {
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerMove(vp, { clientX: dx, clientY: dy, altKey: alt })
    return vp
  }

  /** 先选中，再从某个把手拖 (dx, dy) */
  const dragHandle = (container: HTMLElement, dir: string, dx: number, dy: number, alt = false) => {
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerUp(vp)
    const handle = container.querySelector(`.resize-handle[data-dir="${dir}"]`) as HTMLElement
    fireEvent.pointerDown(handle, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(vp, { clientX: dx, clientY: dy, altKey: alt })
    return vp
  }

  it('MOVE：左缘**精确**吸到纵向参考线（x = 300），对齐线也画在 300', async () => {
    mockLayoutApi.get.mockResolvedValue(snapLayout({ guides: [{ id: 'g1', axis: 'v', pos: 300 }] }))
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 500 − 203 = 297，离参考线 300 差 3（阈值 5）→ 正好贴到 300
    const vp = dragNode(container, -203, 0)
    expect(container.querySelector<HTMLElement>('.guide.vertical')?.style.left).toBe('300px')
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 300, top: 200, width: 480, height: 64 })
  })

  it('MOVE 对照：附近没有参考线就**不吸**（停在拖到的 400，不出对齐线）', async () => {
    mockLayoutApi.get.mockResolvedValue(snapLayout({ guides: [{ id: 'g1', axis: 'v', pos: 300 }] }))
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 500 − 100 = 400：离参考线 300 有 100px，离画布中线 600 也有 40px → 谁都不吸
    const vp = dragNode(container, -100, 0)
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 400, top: 200, width: 480, height: 64 })
  })

  it('MOVE：纵向参考线**只吸 X**，Y 照旧（不会被它带跑）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ guides: [{ id: 'g1', axis: 'v', pos: 300 }], node: [500, 300] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    const vp = dragNode(container, -203, 37)
    expect(container.querySelector<HTMLElement>('.guide.vertical')?.style.left).toBe('300px')
    expect(container.querySelector('.guide.horizontal')).toBeNull()
    fireEvent.pointerUp(vp)
    // x 吸到 300；y = 337 离画布 0/420/840 都远 → 原样
    expect(boxes()[0]).toEqual({ left: 300, top: 337, width: 480, height: 64 })
  })

  it('MOVE：横向参考线**只吸 Y**，X 照旧（不会被它带跑）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ guides: [{ id: 'g1', axis: 'h', pos: 200 }], node: [500, 300] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 300 − 97 = 203，离参考线 200 差 3 → 吸到 200
    const vp = dragNode(container, 0, -97)
    expect(container.querySelector<HTMLElement>('.guide.horizontal')?.style.top).toBe('200px')
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 500, top: 200, width: 480, height: 64 })
  })

  it('MOVE + 网格：网格与参考线**竞争**，网格更近（差 1 vs 差 2）→ 网格赢、不出对齐线', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ snap: true, guides: [{ id: 'g1', axis: 'v', pos: 305 }] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 500 − 197 = 303：网格线 304（差 1）比参考线 305（差 2）更近 → 网格赢
    // （上一轮是"先量化到 304 再看参考线在不在 304 附近"，那口径下参考线总是赢 —— 用户说那是错的）
    const vp = dragNode(container, -197, 0)
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0].left).toBe(304)
  })

  it('MOVE + 网格：**平手**时参考线赢（差 1 = 差 1）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ snap: true, guides: [{ id: 'g1', axis: 'v', pos: 306 }] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 500 − 195 = 305：网格线 304（差 1）、参考线 306（差 1）→ 平手 → 参考线赢
    const vp = dragNode(container, -195, 0)
    expect(container.querySelector<HTMLElement>('.guide.vertical')?.style.left).toBe('306px')
    fireEvent.pointerUp(vp)
    expect(boxes()[0].left).toBe(306) // 306 % 8 = 2 → 不是网格线
  })

  it('MOVE + 网格：参考线离网格线太远就**网格照旧**（不出对齐线）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ snap: true, guides: [{ id: 'g1', axis: 'v', pos: 315 }] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 303 → 网格 304；参考线 315 离原始位置 12px > 阈值 5 → 不是候选 → 网格
    const vp = dragNode(container, -197, 0)
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0].left).toBe(304)
  })

  it('MOVE：按住 Alt = 临时忽略吸附（网格与参考线一起放行）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ snap: true, guides: [{ id: 'g1', axis: 'v', pos: 300 }] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 303 既不是 8 的倍数、离参考线 300 也只有 3 —— 按了 Alt 就原样停在 303
    const vp = dragNode(container, -197, 0, true)
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 303, top: 200, width: 480, height: 64 })
  })

  it('RESIZE：拖右边缘 → 右缘**精确**落在参考线上（左缘不动）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ guides: [{ id: 'g1', axis: 'v', pos: 700 }], node: [100, 200] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 480 + 123 = 603 → 右缘 703，离参考线 700 差 3 → 吸到 700（宽 600）
    const vp = dragHandle(container, 'e', 123, 0)
    expect(container.querySelector<HTMLElement>('.guide.vertical')?.style.left).toBe('700px')
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 100, top: 200, width: 600, height: 64 })
  })

  it('RESIZE 对照：右缘附近没有参考线就**不吸**（宽停在 580）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ guides: [{ id: 'g1', axis: 'v', pos: 700 }], node: [100, 200] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 480 + 100 = 580 → 右缘 680，离 700 有 20px → 不吸
    const vp = dragHandle(container, 'e', 100, 0)
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 100, top: 200, width: 580, height: 64 })
  })

  it('RESIZE + 网格：参考线在阈值外就**网格照旧**（量化尺寸 580 → 584，不出对齐线）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ snap: true, guides: [{ id: 'g1', axis: 'v', pos: 690 }], node: [100, 200] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 原始右缘 680：网格量化尺寸 580 → 584（边 684，差 4）；参考线 690 差 10 > 阈值 → 网格
    const vp = dragHandle(container, 'e', 100, 0)
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 100, top: 200, width: 584, height: 64 })
  })

  it('RESIZE + 网格：参考线更近（差 3 vs 网格差 4）→ 参考线赢', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ snap: true, guides: [{ id: 'g1', axis: 'v', pos: 683 }], node: [100, 200] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 原始右缘 680：网格边 684（差 4）；参考线 683（差 3）→ 参考线赢（宽 583）
    const vp = dragHandle(container, 'e', 100, 0)
    expect(container.querySelector<HTMLElement>('.guide.vertical')?.style.left).toBe('683px')
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 100, top: 200, width: 583, height: 64 })
  })

  it('RESIZE：横向参考线只吸被拖的底边（宽度不动）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ guides: [{ id: 'g1', axis: 'h', pos: 300 }], node: [100, 200] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 64 + 33 = 97 → 底边 297，离参考线 300 差 3 → 吸到 300（高 100）
    const vp = dragHandle(container, 's', 0, 33)
    expect(container.querySelector<HTMLElement>('.guide.horizontal')?.style.top).toBe('300px')
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 100, top: 200, width: 480, height: 100 })
  })

  it('RESIZE：按住 Alt = 临时忽略吸附（与移动那条一致）', async () => {
    mockLayoutApi.get.mockResolvedValue(
      snapLayout({ guides: [{ id: 'g1', axis: 'v', pos: 700 }], node: [100, 200] }),
    )
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    const vp = dragHandle(container, 'e', 123, 0, true)
    expect(container.querySelector('.guide.vertical')).toBeNull()
    fireEvent.pointerUp(vp)
    expect(boxes()[0]).toEqual({ left: 100, top: 200, width: 603, height: 64 })
  })

  it('「删除」是页面数据改动：走撤销栈，参考线能退回来', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    await addGuide(container, 200, 200, '垂直')
    await addGuide(container, 300, 300, '水平')
    expect(container.querySelectorAll('.user-guide')).toHaveLength(2)

    fireEvent.contextMenu(container.querySelector('.user-guide.horizontal') as HTMLElement, {
      clientX: 300,
      clientY: 300,
    })
    // 命中参考线 → 平铺菜单，删除就在第一层
    const menu = screen.getByRole('menu', { name: '画布菜单' })
    await userEvent.click(within(menu).getByRole('menuitem', { name: '删除' }))
    expect(container.querySelector('.user-guide.horizontal')).toBeNull()

    await userEvent.keyboard('{Meta>}z{/Meta}')
    await waitFor(() => expect(container.querySelectorAll('.user-guide')).toHaveLength(2))
  })

  it('参考线是页面数据：从 page.userGuides 读回来就画出来，画在 paper-host 那一层（不在画布里）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      page: {
        ...canvasPage,
        userGuides: [
          { id: 'g1', axis: 'v', pos: 250 },
          { id: 'g2', axis: 'h', pos: 120 },
        ],
      },
    })
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    const v = container.querySelector('.user-guide.vertical') as HTMLElement
    const h = container.querySelector('.user-guide.horizontal') as HTMLElement
    expect(v).not.toBeNull()
    expect(h).not.toBeNull()
    // 位置是画布坐标（jsdom 里画布偏移量到 0、缩放 1 → 屏幕位置 = 画布坐标）
    expect(v.style.left).toBe('250px')
    expect(h.style.top).toBe('120px')
    // **横跨整个编辑视图**：画在 `.paper-host` 这一层，不在 `.canvas` 里
    expect(v.closest('.paper-host')).not.toBeNull()
    expect(container.querySelector('.canvas')?.contains(v)).toBe(false)
    expect(container.querySelector('.canvas')?.contains(h)).toBe(false)
    // 不是组件
    expect(v.hasAttribute('data-node')).toBe(false)
  })

  it('缩放时参考线跟着画布一起缩：屏幕位置 = 画布偏移 + **画布坐标 × 缩放**', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      page: { ...canvasPage, userGuides: [{ id: 'g1', axis: 'v', pos: 400 }] },
    })
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    const at = () => (container.querySelector('.user-guide.vertical') as HTMLElement).style.left
    // 100%：屏幕位置 = 画布坐标（jsdom 里画布偏移量到 0）
    expect(at()).toBe('400px')
    // 50%：跟画布同一套换算（画布 `transform: scale(0.5)`）→ 位置减半，仍钉在页面的同一个点上
    fireEvent.change(screen.getByLabelText('画布缩放'), { target: { value: '50' } })
    await waitFor(() => expect(at()).toBe('200px'))
    // 150%：放大同理
    fireEvent.change(screen.getByLabelText('画布缩放'), { target: { value: '150' } })
    await waitFor(() => expect(at()).toBe('600px'))
  })

  it('加参考线会置脏，走**正常保存**写回页面（localStorage 那条权宜路径已经没有了）', async () => {
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    await addGuide(container, 250, 200, '垂直')

    // 手动保存一次（节流保存要等 800ms，这里直接点顶栏那枚）
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mockLayoutApi.save).toHaveBeenCalled())
    const calls = mockLayoutApi.save.mock.calls
    const last = calls[calls.length - 1]
    expect(last?.[0]).toBe('pg1')
    expect(last?.[1].userGuides).toEqual([expect.objectContaining({ axis: 'v', pos: 250 })])

    // 只剩"页面数据"这一条持久化路径
    expect(localStorage.getItem('eidon-canvas-guides')).toBeNull()
  })
})

/**
 * P7 · ④：AI 待确认改动的高亮。
 *
 * 端到端走真链路：页面编辑器注册桥 → 有人（真实应用里是 `beforeToolCall`）调
 * `setPreview` → 画布上出高亮框 → 收掉。这条链断在任何一环，用户就只能看着
 * 一句文字摘要猜"它要动哪儿"。
 */
