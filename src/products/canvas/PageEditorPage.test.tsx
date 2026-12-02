import { readFileSync } from 'node:fs'
import { useCanvasPreview } from '../../lib/canvasPreview'
import { resolve } from 'node:path'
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

/** 外壳看到的预览状态（`lib/canvasPreview`）—— 预览要占满右侧，靠它传达。 */
function PreviewProbe() {
  return <span data-testid="previewing">{String(useCanvasPreview())}</span>
}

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
            {/* 右侧「产物」栏的落点：图层面板只画在那里（外壳那一栏在页面用例里不存在）。 */}
            <ArtifactsSlot panel="layers" />
            <PreviewProbe />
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

describe('PageEditorPage — 工作台骨架', () => {
  it('三条横带 + 三栏 + 画布都在，分割条是共享 .splitbar', async () => {
    const { container } = await renderEditor()
    expect(container.querySelector('.dash-page > .toolbar')).not.toBeNull()
    expect(container.querySelector('.dash-page > .status')).not.toBeNull()
    // 页面条被用户圈掉了（2026-09-24），不该回来
    expect(container.querySelector('.dash-page > .pages')).toBeNull()
    // 左栏那块图层**不在画布三栏里**了（用户 2026-11-09："把图一这个去掉"）：
    // 同一棵树只在右侧「产物」栏画一次（用例里就是那个 slot）。
    expect(container.querySelector('.dash-page__body > .left')).toBeNull()
    expect(container.querySelector('[data-testid="slot-layers"] .left')).not.toBeNull()
    // 右栏（组件设置）也一样搬进产物栏了（用户 2026-11-09："这个也可以去掉了"）
    expect(container.querySelector('.dash-page__body > .right')).toBeNull()
    expect(container.querySelector('[data-testid="slot-component"] .right')).not.toBeNull()
    // 左栏被圈掉的三块（搜索框 / 快速搭建 / 搭建操作）不该回来
    expect(screen.queryByLabelText('搜索组件')).toBeNull()
    expect(container.textContent).not.toContain('快速搭建')
    expect(container.textContent).not.toContain('搭建操作')

    // 主体**一条缝都不剩**：左右两栏都搬进「产物」栏，画布自己占满
    expect(container.querySelectorAll('.dash-page__body > .splitbar')).toHaveLength(0)

    // 画布：固定尺寸的一页 + 标尺 + 网格层；默认没有组件就是空态
    expect(container.querySelector('.stage-viewport')).not.toBeNull()
    expect(container.querySelector('.canvas')).not.toBeNull()
    expect((container.querySelector('.canvas') as HTMLElement).style.width).toBe('1200px')
    expect((container.querySelector('.canvas') as HTMLElement).style.height).toBe('840px')
    expect(container.querySelector('.ruler-x')).not.toBeNull()
    // 只剩自由画布一种：网格画法固定是**细线**（用户 2026-10-10："点阵也不要了"）
    expect(container.querySelector('.canvas.line-grid')).not.toBeNull()
    expect(container.querySelector('.canvas.free-grid')).toBeNull()
    expect(container.querySelector('.empty-canvas')).not.toBeNull()

    // 图层与组件两块面板都只画在「产物」栏里（画布主体没有左右栏，用户 2026-11-09）
    expect(container.querySelectorAll('.panel-tabs button')).toHaveLength(0)
    expect(container.querySelector('.component-tile')).toBeNull()
    expect(container.querySelector('.left .layers-list')).not.toBeNull()
    expect(container.querySelector('.right')).not.toBeNull()
    // 未选中时不再有标题行，改由空态块说这一句（用户 2026-10-10）
    expect(container.querySelector('.inspector-head')).toBeNull()
    expect(container.querySelector('.inspector-empty')?.textContent).toContain('未选中组件')
    expect(container.querySelector('.inspector-empty')?.textContent).not.toContain('工具栏')
  })

  it('组件面板只在「产物」栏那一格：自己不设宽，靠那一栏的 flex 吃满（对齐参考才贴底）', async () => {
    // 用户 2026-11-09："这个也可以去掉了" —— 画布右栏删掉之后，`.right` 只剩产物栏这一份。
    // 它是 flex **列**里的一格：不 `flex:1` 的话 `.inspector-content` 没得长，
    // 「对齐参考」就挤在内容下面（同一天前一轮报过的那条）。
    const { container } = await renderEditor()
    expect(document.querySelectorAll('.right')).toHaveLength(1)
    const slot = container.querySelector('[data-testid="slot-component"]')
    expect(slot?.querySelector('.right')).not.toBeNull()

    const css = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    )
    const at = css.indexOf('\n.dash .right {')
    const rule = css.slice(at, css.indexOf('}', at) + 1)
    expect(rule).toContain('flex: 1')
    expect(rule).toContain('min-height: 0')
    expect(rule).toContain('width: 100%')
    // 不再有"另一份"（`right--pane` 已并进 `.right`）
    expect(css).not.toContain('.right--pane')
  })

  it('预览状态会告诉外壳（右侧整个视区让位）；退出预览立刻复位（用户 2026-11-09）', async () => {
    await renderEditor()
    expect(screen.getByTestId('previewing').textContent).toBe('false')

    await userEvent.click(screen.getByRole('button', { name: '预览' }))
    expect(screen.getByTestId('previewing').textContent).toBe('true')

    // 再点一次 = 退出（同一枚按钮，提示语与状态都翻回去）
    await userEvent.click(screen.getByRole('button', { name: '退出预览' }))
    expect(screen.getByTestId('previewing').textContent).toBe('false')
  })

  it('节点面板的标签与控件也同行（粗细 / 对齐 / 适应 / 方向）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    // 选中文本组件 → 右栏样式 tab
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    await userEvent.click(screen.getByRole('tab', { name: '样式' }))
    const rows = Array.from(container.querySelectorAll('.right .field-row-label'))
    const texts = rows.map((r) => r.querySelector('span')?.textContent ?? '')
    expect(texts).toContain('字号')
    expect(texts).toContain('粗细')
    expect(texts).toContain('对齐')
    expect(texts).toContain('颜色')
    // 节点面板里也不该再有"标签独占一行"的老写法
    expect(container.querySelectorAll('.right .form-label')).toHaveLength(0)
  })

  it('画布设置**不在右栏**了：未选中时右栏只有一句空态（设置都在工具栏上）', async () => {
    // 用户 2026-10-10："不再需要单开一栏设置，这样操作上更方便"；
    // 后来又要"上 1/3 显示 icon + 未选中组件，不要那个文字提示了"
    const { container } = await renderEditor()
    const empty = container.querySelector('.inspector-empty')
    expect(empty?.textContent).toBe('未选中组件')
    // 那句"画布设置在上面那条工具栏上"不再常驻
    expect(container.querySelector('.inspector-content')?.textContent).not.toContain('工具栏')
    // 右栏不该再有这些老字段 —— 它们现在都在**工具栏**上（`画布宽` 只剩工具栏那一份）
    const toolbar = container.querySelector('.toolbar') as HTMLElement
    // 值类在工具栏上是**按钮**（点开才是输入框）；右栏一份都没有
    // 栏上只剩**两个下拉**（用户 2026-10-13："整合成一个下拉框……栏上只做展示"）
    expect(within(toolbar).getByRole('button', { name: '网格与视图' })).toBeInTheDocument()
    expect(within(toolbar).getByRole('button', { name: '画布尺寸' })).toBeInTheDocument()
    expect(container.querySelector('.right')?.querySelector('[aria-label="画布宽"]')).toBeNull()
    expect(container.querySelector('.right')?.querySelector('[aria-label="网格步长"]')).toBeNull()
    expect(screen.queryByRole('group', { name: '布局模式' })).toBeNull()
  })

  it('缩略图：整页看得见时不显示；放大到只看得到一块时出现，拖它能移动视区', async () => {
    // 用户 2026-10-10："只要视区没有 100% 展示看板，就显示"
    const { container, zoom100 } = await renderEditor()
    // jsdom 里矩形全是 0 → 等于"整页都看得见"，所以不显示
    expect(screen.queryByTestId('minimap')).toBeNull()

    // 把视口与画布的矩形造出来：画布比视口大（放大到只看得到一块）
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const canvas = container.querySelector('.canvas') as HTMLElement
    vp.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 800,
        bottom: 600,
        width: 800,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect
    canvas.getBoundingClientRect = () =>
      ({
        left: -200,
        top: -100,
        right: 2200,
        bottom: 1100,
        width: 2400,
        height: 1200,
        x: -200,
        y: -100,
        toJSON: () => ({}),
      }) as DOMRect
    // 触发一次重新量（J 起视口不滚了：改一次缩放即可，measure 在 scale/pan 变化时重跑）
    await zoom100()
    await waitFor(() => expect(screen.getByTestId('minimap')).toBeInTheDocument())
    // 视区框在缩略图里
    expect(container.querySelector('.minimap__view')).not.toBeNull()

    // 拖缩略图 → 视区跟着移动（平移量变了）。**必须按住**（buttons:1）——hover 不动。
    const mini = screen.getByTestId('minimap')
    mini.getBoundingClientRect = () => rect(1000, 700, 172, 84)
    const frame = container.querySelector('.paper-frame') as HTMLElement
    const before = panOf(frame)
    fireEvent.pointerDown(mini, { clientX: 1140, clientY: 760 }) // 按在视区框里 → 按下不跳
    expect(panOf(frame)).toEqual(before)
    fireEvent.pointerMove(mini, { clientX: 1060, clientY: 720, buttons: 1 })
    expect(panOf(frame)).not.toEqual(before)
    fireEvent.pointerUp(mini, { clientX: 1060, clientY: 720 })
  })

  it('缩略图：只有**按住**才拖（hover 不动），松手就停；平移 / 选择两种工具都一样', async () => {
    // 用户 2026-10-13："应该是点击缩略图拖动视区，现在是一旦有缩略图，鼠标移动上去就直接动视区了"。
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const canvas = container.querySelector('.canvas') as HTMLElement
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 600 })
    vp.getBoundingClientRect = () => rect(0, 0, 800, 600)
    canvas.getBoundingClientRect = () => rect(-200, -100, 2400, 1200)
    await zoom100()
    await waitFor(() => expect(screen.getByTestId('minimap')).toBeInTheDocument())
    const frame = container.querySelector('.paper-frame') as HTMLElement
    const mini = screen.getByTestId('minimap')
    mini.getBoundingClientRect = () => rect(1000, 700, 172, 84)

    for (const tool of ['平移工具', '选择工具'] as const) {
      await userEvent.click(screen.getByRole('button', { name: tool }))
      const p0 = panOf(frame)
      // ① 单纯 hover（没有按下）→ 纹丝不动
      fireEvent.pointerMove(mini, { clientX: 1100, clientY: 740 })
      fireEvent.pointerMove(mini, { clientX: 1050, clientY: 730 })
      expect(panOf(frame)).toEqual(p0)
      // ② 按住（**按在视区框里**）→ 按下**不跳**（抓住框，而不是重新定位）
      fireEvent.pointerDown(mini, { clientX: 1140, clientY: 760 })
      const p1 = panOf(frame)
      expect(p1).toEqual(p0)
      // 拖 → 动，而且**一直在动**（拖动状态没丢）
      fireEvent.pointerMove(mini, { clientX: 1080, clientY: 730, buttons: 1 })
      const p2 = panOf(frame)
      expect(p2).not.toEqual(p1)
      fireEvent.pointerMove(mini, { clientX: 1040, clientY: 715, buttons: 1 })
      expect(panOf(frame)).not.toEqual(p2)
      // ③ 松手之后再移动 → 不动了
      fireEvent.pointerUp(mini, { clientX: 1040, clientY: 715 })
      const p3 = panOf(frame)
      fireEvent.pointerMove(mini, { clientX: 1010, clientY: 705 })
      expect(panOf(frame)).toEqual(p3)
    }
  })

  it('缩略图拖动**扛得住重渲染**：中途缩略图消失也照样拖到松手（window 监听是来源）', async () => {
    // 用户 2026-10-13 复测："基本上都有概率发生丢 dragging"。拖动期间每次 pan 都会重渲染，
    // 所以指针流不能押在元素身上 —— 这条把元素**直接拿掉**（视区变全可见），拖动仍要继续。
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const canvas = container.querySelector('.canvas') as HTMLElement
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 600 })
    vp.getBoundingClientRect = () => rect(0, 0, 800, 600)
    canvas.getBoundingClientRect = () => rect(-200, -100, 2400, 1200) // 看不全 → 有缩略图
    await zoom100()
    await waitFor(() => expect(screen.getByTestId('minimap')).toBeInTheDocument())
    const frame = container.querySelector('.paper-frame') as HTMLElement
    const mini = screen.getByTestId('minimap')
    mini.getBoundingClientRect = () => rect(1000, 700, 172, 84)

    fireEvent.pointerDown(mini, { clientX: 1140, clientY: 760 })
    fireEvent.pointerMove(mini, { clientX: 1100, clientY: 740, buttons: 1 })
    const p1 = panOf(frame)

    // 拖动中途：画布"整页都看得见了" → 缩略图被 React 渲染成空（DOM 节点没了）
    canvas.getBoundingClientRect = () => rect(100, 100, 600, 400)
    fireEvent.pointerMove(mini, { clientX: 1060, clientY: 720, buttons: 1 })
    await waitFor(() => expect(screen.queryByTestId('minimap')).toBeNull())
    const p2 = panOf(frame)
    expect(p2).not.toEqual(p1)

    // 元素已经不在 DOM 里了：指针流照样冒到 window → 拖动**不断**
    fireEvent.pointerMove(window, { clientX: 1020, clientY: 705, buttons: 1 })
    const p3 = panOf(frame)
    expect(p3).not.toEqual(p2)
    // 松手 → 停
    fireEvent.pointerUp(window, { clientX: 1020, clientY: 705 })
    fireEvent.pointerMove(window, { clientX: 1000, clientY: 700, buttons: 1 })
    expect(panOf(frame)).toEqual(p3)
  })

  it('缩略图：按在**视区框里**= 抓住框 —— 按下不跳，位移一比一（画布像素）', async () => {
    // 用户 2026-10-13："点击缩略图，是先感觉像是重新定位了，而不是直接选中视区，然后进行拖动"
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const canvas = container.querySelector('.canvas') as HTMLElement
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 600 })
    vp.getBoundingClientRect = () => rect(0, 0, 800, 600)
    canvas.getBoundingClientRect = () => rect(-200, -100, 2400, 1200)
    await zoom100()
    await waitFor(() => expect(screen.getByTestId('minimap')).toBeInTheDocument())
    const frame = container.querySelector('.paper-frame') as HTMLElement
    const mini = screen.getByTestId('minimap')
    mini.getBoundingClientRect = () => rect(1000, 700, 172, 84)
    // 视区框（画布坐标）= {x:200,y:100,w:800,h:600}；k = 168/1200 = 0.14
    // 按点 (1080,750) → 画布 (571.4, 357.1)：**在框里**
    const p0 = panOf(frame)
    fireEvent.pointerDown(mini, { clientX: 1080, clientY: 750 })
    expect(panOf(frame)).toEqual(p0) // 按下**不跳**
    // 拖 (-14,-7) 缩略图 px = (-100,-50) 画布 px → 框跟着走 → pan 反向 (+100,+50)（缩放 1）
    fireEvent.pointerMove(mini, { clientX: 1066, clientY: 743, buttons: 1 })
    expect(panOf(frame).x).toBeCloseTo(p0.x + 100, 2)
    expect(panOf(frame).y).toBeCloseTo(p0.y + 50, 2)
    fireEvent.pointerUp(mini, { clientX: 1066, clientY: 743 })
  })

  it('缩略图：按在**框外**= 重新定位（按下就跳到位），之后是相对拖', async () => {
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const canvas = container.querySelector('.canvas') as HTMLElement
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 600 })
    vp.getBoundingClientRect = () => rect(0, 0, 800, 600)
    canvas.getBoundingClientRect = () => rect(-200, -100, 2400, 1200)
    await zoom100()
    await waitFor(() => expect(screen.getByTestId('minimap')).toBeInTheDocument())
    const frame = container.querySelector('.paper-frame') as HTMLElement
    const mini = screen.getByTestId('minimap')
    mini.getBoundingClientRect = () => rect(1000, 700, 172, 84)
    // 按点 (1170,790) → 画布 (1214.3, 642.9)：**在框外**（框右下角 = 1000,700）
    fireEvent.pointerDown(mini, { clientX: 1170, clientY: 790 })
    // 重新定位：把点到的位置移到视区中心 → pan = 视口一半 − 画布点 × 缩放
    expect(panOf(frame).x).toBeCloseTo(400 - 1214.29, 1)
    expect(panOf(frame).y).toBeCloseTo(300 - 642.86, 1)
    const p1 = panOf(frame)
    // 之后是相对拖：再移 (-10,-7) 缩略图 px = (-71.4,-50) 画布 px → pan 反向
    fireEvent.pointerMove(mini, { clientX: 1160, clientY: 783, buttons: 1 })
    expect(panOf(frame).x).toBeCloseTo(p1.x + 71.43, 1)
    expect(panOf(frame).y).toBeCloseTo(p1.y + 50, 1)
    fireEvent.pointerUp(mini, { clientX: 1160, clientY: 783 })
  })

  it('边距虚线**逐边**画：为 0 的那条不出（用户 2026-10-14）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      // 只留上和左，另外两边归零
      page: { ...emptyLayout.page, marginTop: 40, marginRight: 0, marginBottom: 0, marginLeft: 80 },
      nodes: [textNode('n1', 200, 200)],
    })
    const { container } = await renderEditor()
    const cls = Array.from(container.querySelectorAll('.margin-edge')).map((el) => el.className)
    expect(cls).toHaveLength(2)
    expect(cls.some((c) => c.includes('margin-edge--top'))).toBe(true)
    expect(cls.some((c) => c.includes('margin-edge--left'))).toBe(true)
    // 为 0 的那两条**不生成元素**（不是"生成了但看不见"）
    expect(cls.some((c) => c.includes('margin-edge--right'))).toBe(false)
    expect(cls.some((c) => c.includes('margin-edge--bottom'))).toBe(false)
    // 压暗那层还在（它按可用范围拼四块，0 厚度的那块自然没有）
    expect(container.querySelector('.margin-layer')).not.toBeNull()
  })

  it('预览里**没有编辑器引导**：边距的压暗/虚线框与网格都不出（用户 2026-10-14）', async () => {
    // 用户："预览的时候，怎么就只预览边距以内嘞？这不符合预期吧" —— 那层压暗是**编辑器引导**，
    // 预览该是终端用户看到的那一页。跟 `showGrid = !preview && …`、选中框、投影同一条口径。
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      page: { ...emptyLayout.page, gridVisible: true, gridSize: 8 },
      nodes: [textNode('n1', 100, 100)],
    })
    const { container } = await renderEditor()
    // 编辑态：引导都在（边距默认 24，网格开着）
    expect(container.querySelector('.margin-layer')).not.toBeNull()
    expect(container.querySelector('.grid-overlay')).not.toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '预览' }))
    // `.dash-page` 才是工作台根（用例里的产物栏落点也带 `.dash`，别抓错那个）
    expect(container.querySelector('.dash-page')).toHaveClass('preview-mode')
    // 预览态：两层引导都**不渲染**（不是只藏样式）
    expect(container.querySelector('.margin-layer')).toBeNull()
    expect(container.querySelector('.grid-overlay')).toBeNull()

    // 退出预览又回来
    await userEvent.keyboard('{Escape}')
    expect(container.querySelector('.margin-layer')).not.toBeNull()
    expect(container.querySelector('.grid-overlay')).not.toBeNull()
  })

  it('「画布尺寸」里多了一组「边距设置」：四边独立 + 同步锁（icon only，与锁定比例同一位置）', async () => {
    // 用户 2026-10-14："这个预设下面再加一组，边距设置，四边边距都可单独设置，然后跟上面
    // 同样的位置，也加个锁 icon only 表示同步调整边距"
    const { container } = await renderEditor()
    await userEvent.click(screen.getByRole('button', { name: '画布尺寸' }))
    const panel = container.querySelector('.tool-pop__panel') as HTMLElement
    expect(within(panel).getByText('边距设置')).toBeInTheDocument()

    // 四个边各一格，且**都在边距设置那一组里**（顺序：上右下左）
    const fields = ['上边距', '右边距', '下边距', '左边距']
    for (const name of fields) {
      expect(within(panel).getByLabelText(name)).toHaveValue(24)
    }

    // 同步锁：icon only，位置与「锁定宽高比例」一样在标题行靠右
    const lock = within(panel).getByRole('button', { name: '同步调整边距' })
    expect(lock.textContent).toBe('')
    expect(lock.querySelector('.icon')).not.toBeNull()
    expect(lock).toHaveAttribute('aria-pressed', 'false')
    const head = lock.closest('.menu-field-head') as HTMLElement
    expect(head.querySelector('.menu-field-label')?.textContent).toBe('边距设置')
    // 与上面那把锁同一个位置/同一套选中态
    const aspectLock = within(panel).getByRole('button', { name: '锁定宽高比例' })
    expect(aspectLock.closest('.menu-field-head')).not.toBeNull()

    // 不锁：只改这一边
    fireEvent.change(within(panel).getByLabelText('上边距'), { target: { value: '8' } })
    fireEvent.blur(within(panel).getByLabelText('上边距'))
    expect(within(panel).getByLabelText('上边距')).toHaveValue(8)
    expect(within(panel).getByLabelText('左边距')).toHaveValue(24)

    // 锁上：改任意一边，四条一起改
    await userEvent.click(lock)
    expect(lock).toHaveClass('active')
    fireEvent.change(within(panel).getByLabelText('右边距'), { target: { value: '40' } })
    fireEvent.blur(within(panel).getByLabelText('右边距'))
    for (const name of fields) {
      expect(within(panel).getByLabelText(name)).toHaveValue(40)
    }
  })

  it('两个下拉的内容：网格步长预设 / 尺寸预设 / 锁定宽高比例 / 显示小地图', async () => {
    // 用户 2026-10-13 给的两张图（图1 网格与视图、图4 画布尺寸）
    const { container } = await renderEditor()
    const toolbar = container.querySelector('.toolbar') as HTMLElement

    // ① 网格与视图：步长预设 8/16/24/32，点一下改步长
    await userEvent.click(within(toolbar).getByRole('button', { name: '网格与视图' }))
    // 这块也**不画大标题**（用户 2026-11-10："然后这个也一样，主标题不要了"）
    expect(
      screen.getByRole('dialog', { name: '网格与视图' }).querySelector('.menu-title'),
    ).toBeNull()
    // 网格步长（2026-11-10 改版）：标签靠左、数字靠右，hover 展开**二级侧边菜单**
    // （8 / 16 / 24 / 32 / 自定义）；选中那行只在行尾落一枚勾
    const step = screen.getByLabelText('网格步长')
    // 当前值就写在行右缘（数字 + `›`）
    const stepNow = Number(step.textContent?.replace('›', ''))
    fireEvent.mouseEnter(step.parentElement as HTMLElement)
    const sub = await screen.findByRole('menu', { name: '网格步长' })
    const rows = within(sub).getAllByRole('menuitemradio')
    expect(rows.map((r) => r.textContent)).toEqual(['8', '16', '24', '32', '自定义'])
    // 当前那一档：`aria-checked` + 行尾一枚勾
    const checked = rows.find((r) => r.getAttribute('aria-checked') === 'true')!
    expect(checked.textContent).toBe(String(stepNow))
    expect(checked.querySelector('.icon')).not.toBeNull()
    await userEvent.click(within(sub).getByRole('menuitemradio', { name: '32' }))
    expect(screen.getByLabelText('网格步长').textContent).toContain('32')
    // 菜单选完就收
    expect(screen.queryByRole('menu', { name: '网格步长' })).toBeNull()
    // 显示小地图开关在（默认开）
    expect(screen.getByRole('switch', { name: '显示小地图' })).toHaveAttribute(
      'aria-checked',
      'true',
    )

    // ② 画布尺寸：预设 select + 宽高 + 锁定宽高比例
    await userEvent.click(within(toolbar).getByRole('button', { name: '画布尺寸' }))
    const preset = screen.getByLabelText('尺寸预设')
    // 它**不单独占一行**（用户 2026-11-10："这个不用专门开一行了吧，直接在锁左侧做一个按钮，
    // 用 inspection-panel，然后展开的下拉菜单不变"）：一枚 24 的图标触发器，与「尺寸预设」标签
    // 和锁同在一行；身上没有可见文字（值由 title / aria-label 表达）
    const presetHead = container.querySelector('.menu-field-head') as HTMLElement
    expect(presetHead.contains(preset)).toBe(true)
    expect(preset.textContent).toBe('')
    expect(preset.querySelector('.icon')).not.toBeNull()
    expect(preset.className).toContain('sel--icon')
    await userEvent.click(preset)
    // 展开时那枚触发器点亮（`active`：蓝底蓝字），不是 hover 灰（用户 2026-11-11："展开的选中态
    // 依然有 hover 样式"）；浮层右缘对齐触发器、往左展开（否则会盖到隔壁产物栏）
    expect(preset.className).toContain('active')
    // 「尺寸预设」是一份**菜单**（用户 2026-11-10："这里的也忘记改了，sync 一下……选中的样式也是你刚
    // 刚做的"）：浮层走菜单那一档（`.sel__pop--menu`），当前那一档靠**行尾一枚勾**表达、不铺底
    const pop = document.querySelector('.sel__pop')
    expect(pop?.classList.contains('sel__pop--menu')).toBe(true)
    const current = screen
      .getAllByRole('option')
      .find((o) => o.getAttribute('aria-selected') === 'true')!
    // 当前那一档：行尾一枚勾（那一档的样式本身由 `PageEditorPage.inspectorStyle.test.tsx` 钉）
    expect(current.querySelector('.sel__opt-check')).not.toBeNull()
    expect(current.className).toContain('sel__opt--selected')
    await userEvent.click(screen.getByRole('option', { name: '1440 × 900' }))
    expect(screen.getByLabelText('画布宽')).toHaveValue(1440)
    expect(screen.getByLabelText('画布高')).toHaveValue(900)
    // 锁定宽高比例：icon only、挂在「尺寸预设」标题**同一行**靠右；改宽会等比改高
    const aspectLock = screen.getByRole('button', { name: '锁定宽高比例' })
    expect(aspectLock.textContent).toBe('')
    expect(aspectLock.querySelector('.icon')).not.toBeNull()
    // **同一行**：它和「尺寸预设」那个标签在同一个 `.menu-field-head` 里，
    // 而且不能是整宽按钮（整宽就会把锁挤到下一行 —— 用户 2026-10-14 问的正是这个）
    const head = container.querySelector('.menu-field-head') as HTMLElement
    expect(head).not.toBeNull()
    expect(head.querySelector('.menu-field-label')?.textContent).toBe('尺寸预设')
    expect(head.contains(aspectLock)).toBe(true)
    expect(aspectLock.className).not.toContain('lock-aspect')
    await userEvent.click(aspectLock)
    // 选中态跟「新增组件」那枚**同一个配方**：浅蓝底 + 蓝字（用户 2026-10-14：
    // "这个的选中，为什么不是新增组件那个样式？蓝底蓝字的"）
    expect(aspectLock).toHaveClass('active')
    expect(aspectLock).toHaveAttribute('aria-pressed', 'true')
    const w = screen.getByLabelText('画布宽')
    fireEvent.change(w, { target: { value: '720' } })
    fireEvent.blur(w)
    expect(screen.getByLabelText('画布高')).toHaveValue(450)
  })

  it('显示网格 ⇄ 吸附联动：关掉网格自动取消吸附并置灰，打开网格吸附默认打开', async () => {
    // 用户 2026-10-10："不显示网格，也就没有吸附……不显示网格，就自动取消吸附，并且置灰吧，
    // 然后如果显示网格，默认打开，可以自己关掉吸附"
    const { container } = await renderEditor()
    const toolbar = container.querySelector('.toolbar') as HTMLElement
    await userEvent.click(within(toolbar).getByRole('button', { name: '网格与视图' }))
    const grid = () => screen.getByRole('switch', { name: '显示网格' })
    const snap = () => screen.getByRole('switch', { name: '吸附到网格' })
    expect(snap()).toHaveAttribute('aria-checked', 'true')

    // 关掉「显示网格」→ 吸附一起关，并且置灰
    await userEvent.click(grid())
    expect(snap()).toHaveAttribute('aria-checked', 'false')
    expect(snap()).toBeDisabled()

    // 打开「显示网格」→ 吸附默认打开，且可以自己再关掉
    await userEvent.click(grid())
    expect(snap()).toHaveAttribute('aria-checked', 'true')
    expect(snap()).not.toBeDisabled()
    await userEvent.click(snap())
    expect(snap()).toHaveAttribute('aria-checked', 'false')
  })

  it('值类点开是浮层：打开时是**蓝边框**，点画布也能关掉', async () => {
    // 用户 2026-10-10："还是改回去吧，就是选中（编辑中）的样式变一下，加一个篮边框就好，
    // 跟其他选中区分；然后可以点击任意位置关闭，现在点画布是关闭不了的"
    const { container } = await renderEditor()
    const toolbar = container.querySelector('.toolbar') as HTMLElement
    const size = within(toolbar).getByRole('button', { name: '画布尺寸' })
    await userEvent.click(size)
    // 打开中：蓝边框（不是开关那种浅蓝底）
    expect(size.className).toContain('tool-menu__btn--open')
    const w = screen.getByLabelText('画布宽')
    expect(w).toHaveValue(1200)
    fireEvent.change(w, { target: { value: '1600' } })
    fireEvent.blur(w)
    expect(container.querySelector('.canvas')).toHaveStyle({ width: '1600px' })

    // 点画布（任意位置）关掉。Base UI 的鼠标"点外面"认的是一次完整的 click，不是 pointerdown
    await userEvent.click(container.querySelector('.stage-viewport') as HTMLElement)
    expect(screen.queryByLabelText('画布宽')).toBeNull()
  })

  it('下拉里点过一项（焦点在下拉里）之后，点别处照样关；右键画布也关，只留右键菜单', async () => {
    // 踩过（2026-11-02 换 Base UI）：焦点从下拉移出会先报一次"焦点移出"关闭，没作废的话
    // 紧跟着的 click 就不算点外面 —— 加完组件再点检查器的 tab，下拉关不掉。
    const { container } = await renderEditor()
    await addComponent('文本')
    expect(screen.getByRole('dialog', { name: '新增组件' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: '样式' }))
    expect(screen.queryByRole('dialog', { name: '新增组件' })).toBeNull()

    // 右键（Base UI 的鼠标外点只认左键）：工具栏下拉收起，右键菜单开出来
    await userEvent.click(screen.getByRole('button', { name: '画布尺寸' }))
    expect(screen.getByRole('dialog', { name: '画布尺寸' })).toBeInTheDocument()
    fireEvent.contextMenu(container.querySelector('.canvas') as HTMLElement, {
      clientX: 400,
      clientY: 300,
    })
    expect(screen.queryByRole('dialog', { name: '画布尺寸' })).toBeNull()
    expect(container.querySelector('.canvas-menu')).not.toBeNull()
  })

  it('加组件：落在第一个空位、右栏切到数据 tab、画布不再空态', async () => {
    const { container, boxes } = await renderEditor()
    await addComponent('文本')
    expect(container.querySelectorAll('.canvas .node')).toHaveLength(1)
    expect(container.querySelector('.empty-canvas')).toBeNull()
    expect(boxes()[0]).toMatchObject({ left: 24, top: 24, width: 500, height: 64 })
    expect(screen.getByLabelText('文本内容')).toBeInTheDocument()
    // 位置 / 尺寸在下缘那组里，默认收起 → 先展开
    await openSection(container, '位置与尺寸')
    expect(screen.getByLabelText('X')).toHaveValue(24)
    expect(screen.getByLabelText('W')).toHaveValue(500)
  })

  it('「新增」下拉是两级：一级只有两行（正常行样式），二级放条目 / 图标 / 待接入', async () => {
    const { container } = await renderEditor()
    await userEvent.click(screen.getByRole('button', { name: '新增组件' }))
    const panel = screen.getByRole('dialog', { name: '新增组件' })
    // 纯菜单面板：没有那行大主标题（用户 2026-11-10："首先把新增组件的大主标题删掉"）
    expect(panel).toHaveClass('tool-pop__panel--menu')
    expect(panel.querySelector('.menu-title')).toBeNull()

    // **一级只有两行**，而且是正常的菜单行：不再有分组标题那一档小字
    // （用户 2026-11-10："字号、字体、颜色都变成正常的行样式，不再是标题了"）
    expect(panel.querySelector('.menu-field-label')).toBeNull()
    const groups = Array.from(panel.querySelectorAll<HTMLButtonElement>('.menu-row > .menu-item'))
    expect(groups.map((b) => b.textContent)).toEqual(['基础组件›', '分析图表›'])
    for (const row of groups) {
      expect(row).toHaveAttribute('aria-haspopup', 'menu')
      expect(row).toHaveAttribute('aria-expanded', 'false')
    }

    // 悬停展开二级菜单：条目、图标、待接入都在这一层
    const openGroup = async (title: string) => {
      await userEvent.hover(screen.getByRole('button', { name: title }))
      return screen.getByRole('menu', { name: title })
    }
    const basic = await openGroup('基础组件')
    const items = Array.from(basic.querySelectorAll<HTMLButtonElement>('.menu-item'))
    expect(items.map((b) => b.textContent)).toEqual([
      '文本',
      '图片',
      '纵向分隔线',
      '横向分隔线',
      '筛选器待接入',
    ])
    // 图标逐个对上（lucide-react 会同时挂 `lucide` 与 `lucide-<name>` 两个类）
    const iconName = (b: HTMLElement) =>
      Array.from(b.querySelector('.icon')?.classList ?? []).find((c) => c.startsWith('lucide-'))
    expect(items.map(iconName)).toEqual([
      'lucide-type',
      'lucide-image',
      'lucide-separator-vertical',
      'lucide-separator-horizontal',
      'lucide-funnel',
    ])
    // 没实现的（筛选器）是灰的、点不动
    expect(items.filter((b) => b.disabled).map((b) => b.textContent)).toEqual(['筛选器待接入'])

    // 另一组：2026-11-18 起五种画法接了同一个 `analysis` 组件（`mark` 只是初值），
    // 所以它们是**能点的**；指标卡 / 地图还没做，仍然灰着。
    const charts = await openGroup('分析图表')
    const chartItems = Array.from(charts.querySelectorAll<HTMLButtonElement>('.menu-item'))
    expect(chartItems.map((b) => b.textContent)).toEqual([
      '条形图',
      '折线图',
      '面积图',
      '饼图',
      '数据表',
      '指标卡待接入',
      '地图待接入',
    ])
    expect(chartItems.filter((b) => b.disabled).map((b) => b.textContent)).toEqual([
      '指标卡待接入',
      '地图待接入',
    ])

    // 能点的那一项真的加上了；加完**只收起二级菜单**，整个下拉留着（可以连着加几枚）
    await openGroup('基础组件')
    await userEvent.click(screen.getByRole('button', { name: '文本' }))
    expect(container.querySelectorAll('.canvas .node')).toHaveLength(1)
    expect(screen.getByRole('dialog', { name: '新增组件' })).toBeInTheDocument()
    expect(screen.queryByRole('menu', { name: '基础组件' })).toBeNull()
  })

  it('工具栏下拉的对齐：「新增」在最左 → 左缘对齐往右展开；另两个右缘对齐（2026-10-13）', async () => {
    // 原来靠 `.tool-pop__panel--start {left:0;right:auto}` 一条 CSS 规则；下拉换成 AnchoredLayer
    // 之后，对齐是定位层算出来的（`data-align`），这里直接对运行时结果。
    await renderEditor()
    const alignOf = async (trigger: string, dialog: string) => {
      await userEvent.click(screen.getByRole('button', { name: trigger }))
      const panel = screen.getByRole('dialog', { name: dialog })
      const align = panel.parentElement?.getAttribute('data-align')
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('dialog', { name: dialog })).toBeNull()
      return align
    }
    expect(await alignOf('新增组件', '新增组件')).toBe('start')
    expect(await alignOf('网格与视图', '网格与视图')).toBe('end')
    expect(await alignOf('画布尺寸', '画布尺寸')).toBe('end')
  })

  it('分割线拆成纵向 / 横向：插进去就带方向，默认尺寸也跟着方向（纵向别横着落地）', async () => {
    const { container, boxes } = await renderEditor()
    await addComponent('纵向分隔线')
    await addComponent('横向分隔线')
    // 纵向那条：瘦高（细边被 `boundNode` 的最小尺寸 100 抬起来）；横向那条：宽扁（高抬到 48）
    expect(boxes()[0]).toMatchObject({ width: 100, height: 600 })
    expect(boxes()[1]).toMatchObject({ width: 600, height: 48 })
    // 右栏标题行显示的是带方向的名字，图层行也是
    expect(container.querySelector('.inspector-head')?.textContent).toContain('横向分隔线')
    expect(container.querySelector('.layers-list')?.textContent).toContain('纵向分隔线')
  })

  it('再放一枚：避开第一枚（不重叠）', async () => {
    const { boxes } = await renderEditor()
    await addComponent('文本')
    await addComponent('文本')
    const [a, b] = boxes()
    const overlap =
      a.left < b.left + b.width &&
      b.left < a.left + a.width &&
      a.top < b.top + b.height &&
      b.top < a.top + a.height
    expect(overlap).toBe(false)
  })

  it('右栏改 X/Y/W/H 直接落在画布上', async () => {
    const { container, boxes } = await renderEditor()
    await addComponent('文本')
    await openSection(container, '位置与尺寸')
    await setNum('X', 300)
    await setNum('W', 640)
    expect(boxes()[0]).toMatchObject({ left: 300, width: 640 })
  })

  it('保存：整页写回（栅格设置 + 像素几何），有改动时保存那枚亮一个点', async () => {
    const { container } = await renderEditor()
    await addComponent('文本')
    expect(container.querySelector('.topbar-icon-btn__dot')).not.toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mockLayoutApi.save).toHaveBeenCalled())
    const [pageIdArg, settingsArg, nodesArg] = mockLayoutApi.save.mock.calls[0]
    expect(pageIdArg).toBe('pg1')
    expect(settingsArg).toMatchObject({ width: 1200, height: 840, layout: 'free', gridSize: 8 })
    expect(nodesArg[0]).toMatchObject({ x: 24, y: 24, w: 500, h: 64, hidden: false, locked: false })
  })
})
