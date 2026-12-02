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
import { DEFAULT_COLOR_PRESETS, paletteFor, usePalette } from '../../lib/colorHistory'
import { readArtifactsNav, setArtifactsTab } from '../../lib/artifactsNav'
import { getPageBridge } from '../../lib/bridges'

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
            {/* 右侧「产物」栏的落点：图层面板只画在那里（外壳那一栏在页面用例里不存在）。 */}
            <ArtifactsSlot panel="layers" />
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

describe('PageEditorPage — 自由画布：拖动 / 改大小 / 参考线', () => {
  it('拖动：松手停在拖到的地方，撤销一步回原处', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 200)] })
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    const node = container.querySelector('.canvas .node') as HTMLElement

    fireEvent.pointerDown(node, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 200,
      clientY: 120,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    // 100 → 300、200 → 320，再吸到 8 的整数倍
    expect(boxes()[0]).toMatchObject({ left: 304, top: 320 }) // 300/320 吸到最近的 8 的整数倍
    await userEvent.keyboard('{Meta>}z{/Meta}')
    await waitFor(() => expect(boxes()[0].left).toBe(100))
  })

  it('图层树里点一行：只选中，不抢页签（画布点选才自动切「组件」，规则在 artifactsNav）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 200)] })
    const { container } = await renderEditor()
    // 只是把页签切到「图层」：**别**再 reset（那会把这一栏的落点一起清掉，
    // 面板就被卸载了 —— 图层行只在产物栏里画，2026-11-09）。
    setArtifactsTab('layers')

    // 图层行是"按下 → 松手才点选"（拖动排序挂在同一个手势上，拖过就不算点选）
    const row = container.querySelector('.layer-row') as HTMLElement
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(row)

    // 选中真的换过去了（否则这条用例是空转）
    await waitFor(() =>
      expect(container.querySelectorAll('.canvas .node.selected')).toHaveLength(1),
    )
    expect(readArtifactsNav().tab).toBe('layers')
  })

  it('拖到别的组件左边缘附近 → 出参考线并吸住', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 200), textNode('n2', 500, 200)],
    })
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    const second = container.querySelectorAll<HTMLElement>('.canvas .node')[1]

    fireEvent.pointerDown(second, { button: 0, clientX: 0, clientY: 0 })
    // 500 → 99：离 n1 左缘 100 只有 1px（网格线 96 差 3）→ **参考线更近，参考线赢**
    // （原来这里拖到 96 —— 那正好压在网格线上，新口径下网格该赢，见下面那两例）
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: -401,
      clientY: 0,
    })
    expect(container.querySelector('.guide.vertical')).not.toBeNull()
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    expect(boxes()[1]).toMatchObject({ left: 100 }) // 吸到 n1 的左边缘
  })

  it('拖右下角把手改大小（8 个把手都在选中态出现）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 200)] })
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 先选中（点一下组件，不拖）：选中态才出把手
    const nodeEl = container.querySelector('.canvas .node') as HTMLElement
    fireEvent.pointerDown(nodeEl, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    expect(container.querySelectorAll('.resize-handle')).toHaveLength(8)

    const se = container.querySelector('.resize-handle[data-dir="se"]') as HTMLElement
    fireEvent.pointerDown(se, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 160,
      clientY: 80,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    expect(boxes()[0]).toMatchObject({ width: 640, height: 144 })
  })

  it('两种工具的指针形状不同（平移模式给 grab，选择模式不给）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    // 选择模式：默认箭头（不写 data-tool='hand'）
    expect(vp.dataset['tool']).toBe('select')
    await userEvent.click(screen.getByRole('button', { name: '平移工具' }))
    expect(vp.dataset['tool']).toBe('hand')
    // 平移手势按下 → data-down=pan（CSS 靠它把指针从 grab 换成 grabbing）
    fireEvent.pointerDown(vp, { button: 0, clientX: 40, clientY: 40 })
    expect(vp.dataset['down']).toBe('pan')
    fireEvent.pointerUp(vp)
    expect(vp.dataset['down']).toBeUndefined()
    await userEvent.click(screen.getByRole('button', { name: '选择工具' }))
    expect(vp.dataset['tool']).toBe('select')
  })

  it('平移：画布装得下时四个方向都拖得动，而且**无界**（拖过好几个屏幕宽也不夹取）', async () => {
    // 用户 2026-10-13："能完整显示的时候，拖动模式下，就拖不动了，感觉应该还是可以拖动的才对吧"。
    // J（同日）把视口换成 pan-offset：平移就是改 `pan`（屏幕 px、无界），
    // 所以这里验的是**手势 → pan** 这一段，而且顺手验"没有滚动模型那种 ±320 夹取"。
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const frame = container.querySelector('.paper-frame') as HTMLElement
    // 造一个"画布（1200×840 缩到 fit）装得下"的视口，再走一次「适应页面内容」
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 900 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 700 })
    await zoom100()
    await userEvent.click(screen.getByRole('button', { name: '适应页面内容' }))
    await waitFor(() => expect(panOf(frame).x).not.toBe(0))
    await userEvent.click(screen.getByRole('button', { name: '平移工具' }))

    const drag = (dx: number, dy: number) => {
      fireEvent.pointerDown(vp, { button: 0, clientX: 500, clientY: 400 })
      fireEvent.pointerMove(vp, { clientX: 500 + dx, clientY: 400 + dy })
      fireEvent.pointerUp(vp)
    }
    const p0 = panOf(frame)
    // 往右下拖 = 页面跟着往右下走 = pan 变大
    drag(40, 30)
    expect(panOf(frame).x).toBeCloseTo(p0.x + 40, 3)
    expect(panOf(frame).y).toBeCloseTo(p0.y + 30, 3)
    // 往左上拖 = pan 变小
    drag(-40, -30)
    drag(-40, -30)
    expect(panOf(frame).x).toBeCloseTo(p0.x - 40, 3)
    expect(panOf(frame).y).toBeCloseTo(p0.y - 30, 3)
    // **无界**：一次拖过好几个屏幕宽，位置就是"起点 + 位移"，没有被夹回
    drag(-4000, -3000)
    expect(panOf(frame).x).toBeCloseTo(p0.x - 4040, 3)
    expect(panOf(frame).y).toBeCloseTo(p0.y - 3030, 3)
  })

  it('框选要拦掉默认行为（不拦就会把页面上别的元素文字一起选蓝）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    // 空白处按下 = 框选：fireEvent 返回 false 表示 defaultPrevented（浏览器不会开始选文字）
    expect(fireEvent.pointerDown(vp, { button: 0, clientX: 20, clientY: 20 })).toBe(false)
    fireEvent.pointerUp(vp)
  })

  it('从锁定的组件上按下也要拦默认行为（原来这条也没拦）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [{ ...textNode('n1', 100, 100), locked: true }],
    })
    const { container } = await renderEditor()
    const node = container.querySelector('.canvas .node') as HTMLElement
    expect(fireEvent.pointerDown(node, { button: 0, clientX: 0, clientY: 0 })).toBe(false)
  })

  it('框选：拖空白圈住两枚 → 多选（右栏出多选态）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 40, 40), textNode('n2', 600, 40)],
    })
    const { container, zoom100 } = await renderEditor()
    await zoom100()

    fireEvent.pointerDown(container.querySelector('.stage-viewport') as HTMLElement, {
      button: 0,
      clientX: 20,
      clientY: 20,
    })
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 1100,
      clientY: 200,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)

    expect(container.querySelector('.multi-bounds')).not.toBeNull()
    expect(container.querySelector('.inspector-head')?.textContent).toContain('个组件已选中')
  })

  it('重复入口已收口：工具栏没有插入 / 对齐与分布 / 锁定，多选锁定在右栏', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 40, 40), textNode('n2', 600, 40)],
    })
    const { container, zoom100 } = await renderEditor()
    const toolbar = container.querySelector('.toolbar') as HTMLElement
    // 这些各有唯一去处：加组件→工具栏「新增」（2026-10-13 从左栏搬来）；
    // 对齐/分布/统一→右栏；锁定→右栏与图层行；
    // 页面设置→工具栏右半边（2026-10-10 从右栏搬来）；复制→⌘D（用户 2026-10-13：
    // "top bar 的复制不要了"，工具栏那枚已删）
    for (const gone of [
      '插入',
      '对齐与分布',
      '锁定组件',
      '视图',
      '网格布局',
      '布局模式',
      '复制组件',
    ]) {
      expect(within(toolbar).queryByRole('button', { name: gone })).toBeNull()
    }
    // 工具栏：**最左**是「新增组件」（用户 2026-10-13："新增放在最左"），接着是
    // **模式选择（选择/平移）在左、撤销/重做在右**（"这两对交换下顺序"）；
    // 右半边是页面设置，收成**两个下拉**
    //（标尺/参考线/吸附/显示网格/步长 进「网格与视图」，背景色/尺寸进「画布尺寸」）。
    const add = within(toolbar).getByRole('button', { name: '新增组件' })
    expect(add).toBeInTheDocument()
    expect(add).toHaveTextContent('新增组件')
    expect(toolbar.firstElementChild).toBe(add.parentElement) // 它前面没有别的控件
    // 主行动那一档：浅蓝底 + 蓝字（类名由样式表钉住，这里只看它挂了那一档）
    expect(add.className).toContain('tool-menu__btn--accent')
    // 控件顺序：新增组件 → 选择 → 平移 → 撤销 → 重做（两对交换过了）
    expect(
      Array.from(toolbar.querySelectorAll<HTMLElement>('button.icon-button, button.tool-menu__btn'))
        .slice(0, 5)
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['新增组件', '选择工具', '平移工具', '撤销', '重做'])
    expect(within(toolbar).getByRole('button', { name: '网格与视图' })).toBeInTheDocument()
    const size = within(toolbar).getByRole('button', { name: '画布尺寸' })
    expect(size).toHaveTextContent('1200 × 840')
    // 散在栏上的那些控件都不在了
    for (const gone of ['标尺', '参考线', '吸附', '显示网格', '画布颜色', '网格步长', '画布大小']) {
      expect(within(toolbar).queryByRole('button', { name: gone })).toBeNull()
    }

    // 加组件只有「新增」这一个入口：左栏一个组件格子都没有了
    expect(container.querySelector('.component-tile')).toBeNull()

    await zoom100()
    // 框选两枚 → 多选：右栏标题行那枚 icon-only 锁定按钮管整集（工具栏那枚锁定收口到这儿）
    fireEvent.pointerDown(container.querySelector('.stage-viewport') as HTMLElement, {
      button: 0,
      clientX: 20,
      clientY: 20,
    })
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 1100,
      clientY: 200,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)

    // 锁定 / 可视的入口 2026-10-13 从右栏搬到了**图层行**（行右侧那两枚），
    // 右栏标题行只剩 [重命名][移除]。这里逐行点锁。
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.layers-list .layer-row'))
    for (const row of rows) {
      await userEvent.click(within(row).getByRole('button', { name: /^锁定/ }))
    }
    expect(container.querySelectorAll('.canvas .node.locked')).toHaveLength(2)
    for (const row of rows) {
      await userEvent.click(within(row).getByRole('button', { name: /^解锁/ }))
    }
    expect(container.querySelectorAll('.canvas .node.locked')).toHaveLength(0)
  })

  it('图层行右侧两枚 = **锁定 / 可视**（icon only + tooltip + aria-pressed），点着就生效', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    const row = container.querySelector('.layers-list .layer-row') as HTMLElement
    // 2026-10-13 用户："图层右侧的两个按钮，换成锁定和可视"（层级调整改由拖动承担）
    for (const name of ['锁定', '隐藏']) {
      const b = within(row).getByRole('button', { name: new RegExp(`^${name}`) })
      expect(b.textContent).toBe('')
      expect(b.querySelector('.icon')).not.toBeNull()
      expect(b.getAttribute('data-tooltip')).toBe(name)
      expect(b).toHaveAttribute('aria-pressed', 'false')
    }
    await userEvent.click(within(row).getByRole('button', { name: /^锁定/ }))
    expect(container.querySelectorAll('.canvas .node.locked')).toHaveLength(1)
    expect(within(row).getByRole('button', { name: /^解锁/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await userEvent.click(within(row).getByRole('button', { name: /^隐藏/ }))
    expect(container.querySelectorAll('.canvas .node')).toHaveLength(0)
    expect(within(row).getByRole('button', { name: /^显示/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('确认弹窗按 Esc 能关掉（原来手写的壳都没有 Esc —— 2026-10-14 code review 修）', async () => {
    // 走**真入口**：点顶栏那枚页面名 chip → 提交新名，开的是「确认重命名」那张卡
    // （「删除页面」那张 2026-11-09 搬去「产物」行的 ⋯ 菜单，那条链路由 `ArtifactsPane` 自己钉）
    await renderEditor()
    await userEvent.click(screen.getByTitle('点击重命名'))
    const input = screen.getByLabelText('页面名称')
    await userEvent.clear(input)
    await userEvent.type(input, '经营看板{Enter}')
    expect(document.querySelector('.modal-overlay')).not.toBeNull()
    expect(screen.getByText('确认重命名', { selector: '.modal__title' })).toBeInTheDocument()

    // 真按键：从焦点处冒泡到 document / window（只往 window 上派发，Base UI 在 document 上听不到）
    await userEvent.keyboard('{Escape}')
    expect(document.querySelector('.modal-overlay')).toBeNull()
  })

  it('项目色板**按项目分开**：工作台把路由里的 projectId 传给了调色盘（用户 2026-10-14）', async () => {
    // 路由是 /projects/p1/canvas/pg1 → 色板那一格就该是 p1
    usePalette.setState({ byProject: {} })
    const { container } = await renderEditor()
    await userEvent.click(screen.getByRole('button', { name: '画布尺寸' }))
    const panel = container.querySelector('.tool-pop__panel') as HTMLElement
    await userEvent.click(within(panel).getByRole('button', { name: '画布颜色' }))
    const dialog = screen.getByRole('dialog', { name: '画布颜色' })
    // 换一个默认色板里没有的颜色，再加进色板
    fireEvent.change(within(dialog).getByLabelText('HEX颜色值'), { target: { value: '123456' } })
    fireEvent.blur(within(dialog).getByLabelText('HEX颜色值'))
    await userEvent.click(within(dialog).getByRole('button', { name: '添加当前颜色' }))
    // 落在 p1 那一格（不是全局兜底、也不是别的项目）
    expect(paletteFor(usePalette.getState().byProject, 'p1')).toContain('#123456')
    expect(usePalette.getState().byProject['__global__']).toBeUndefined()
  })

  it('嵌套浮层：在工具栏下拉里点开调色盘，点调色盘里的控件**两个都不许关**（用户 2026-10-14）', async () => {
    // 用户："点这里的任何一个组件，下拉框就关掉了，先修复这个我才能测"
    // 当时的真因：调色盘面板 portal 挂到 .dash 上（为了逃出滚动容器的裁剪），DOM 上不是下拉的后代，
    // 下拉的 dismiss 钩子就把面板里的点击当成"点了外面"。现在两层都是 AnchoredLayer（Base UI
    // Popover），按 React 树判内外：portal 出去的子层仍算里面。
    const { container } = await renderEditor()
    await userEvent.click(screen.getByRole('button', { name: '画布尺寸' }))
    const dropdown = container.querySelector('.tool-pop__panel') as HTMLElement
    expect(dropdown).not.toBeNull()

    await userEvent.click(within(dropdown).getByRole('button', { name: '画布颜色' }))
    expect(screen.getByRole('dialog', { name: '画布颜色' })).toBeInTheDocument()

    // ① 点调色盘里的模式切换 → 两个都还在
    await userEvent.click(screen.getByRole('tab', { name: '线性渐变' }))
    expect(screen.getByRole('dialog', { name: '画布颜色' })).toBeInTheDocument()
    expect(container.querySelector('.tool-pop__panel')).not.toBeNull()

    // ② 点调色盘里的色板 → 两个都还在
    const first = DEFAULT_COLOR_PRESETS[0]!
    await userEvent.click(screen.getByRole('button', { name: `选择颜色 ${first}` }))
    expect(screen.getByRole('dialog', { name: '画布颜色' })).toBeInTheDocument()
    expect(container.querySelector('.tool-pop__panel')).not.toBeNull()

    // ③ 点下拉里、调色盘**外面**的地方 → 调色盘关掉，下拉留着
    await userEvent.click(within(dropdown).getByText('尺寸预设'))
    expect(screen.queryByRole('dialog', { name: '画布颜色' })).toBeNull()
    expect(container.querySelector('.tool-pop__panel')).not.toBeNull()

    // ④ 点画布（真正的"外面"）→ 下拉也关掉
    //    Base UI 的鼠标"点外面"认完整的 click，不是 pointerdown
    await userEvent.click(container.querySelector('.canvas') as HTMLElement)
    expect(container.querySelector('.tool-pop__panel')).toBeNull()
  })

  it('画布背景也能是**渐变**（同一个调色盘；存的是 CSS 值）', async () => {
    const grad = 'linear-gradient(135deg, #536de9ff 0%, #c798ddff 100%)'
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      page: { ...emptyLayout.page, background: grad },
      nodes: [textNode('n1', 100, 100)],
    })
    const { container } = await renderEditor()
    // 画布把它当 CSS 背景用
    expect((container.querySelector('.canvas') as HTMLElement).style.background).toContain(
      'linear-gradient',
    )
    // 工具栏「画布尺寸」里那枚色块点开就是同一个调色盘，且认出这是线性渐变
    await userEvent.click(screen.getByRole('button', { name: '画布尺寸' }))
    const panel = container.querySelector('.tool-pop__panel') as HTMLElement
    const swatch = within(panel).getByRole('button', { name: '画布颜色' })
    await userEvent.click(swatch)
    const dialog = screen.getByRole('dialog', { name: '画布颜色' })
    expect(within(dialog).getByRole('tab', { name: '线性渐变' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(within(dialog).getByText('渐变色标')).toBeInTheDocument()
  })

  it('节点**填充**（迁移 041）：存的是 CSS 值、画在内容下面，右栏能改（渐变全覆盖）', async () => {
    // 用户 2026-10-14 选了 B："组件也加'填充'概念（渐变全覆盖）"
    const grad = 'linear-gradient(135deg, #536de9ff 0%, #c798ddff 100%)'
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [{ ...textNode('n1', 100, 100), fill: grad }],
    })
    const { container } = await renderEditor()
    // 画布上多了一层填充，值原样铺上去
    const layer = container.querySelector('.node-fill') as HTMLElement
    expect(layer).not.toBeNull()
    expect(layer.style.background).toContain('linear-gradient')

    // 右栏「样式」里有「填充」那一行，点开是**同一个**调色盘
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    await userEvent.click(screen.getByRole('tab', { name: '样式' }))
    const fillBtn = screen.getByRole('button', { name: '填充' })
    await userEvent.click(fillBtn)
    const panel = screen.getByRole('dialog', { name: '填充' })
    expect(panel.querySelector('.mode-tabs')).not.toBeNull()
    expect(panel.querySelector('.sv')).not.toBeNull()
  })

  it('没有填充的节点不画那一层（老数据原样）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    expect(container.querySelector('.node-fill')).toBeNull()
  })

  it('颜色统一成一套：右栏用的是**共享取色盘**，不再有原生 `type=color`', async () => {
    // 用户 2026-10-14："能不能统一帮我写一套颜色控件？……复刻一下 Figma"
    // 之前右栏是原生 `<input type="color">` —— 点开弹的是**操作系统**的对话框。
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    // 颜色在「样式」tab 里
    await userEvent.click(screen.getByRole('tab', { name: '样式' }))

    expect(container.querySelectorAll('input[type="color"]')).toHaveLength(0)
    // 触发器是共享取色盘那颗色块按钮
    const trigger = screen.getByRole('button', { name: '文字颜色' })
    expect(trigger.className).toContain('color-swatch-btn')
    expect(trigger.querySelector('.color-picker__swatch')).not.toBeNull()
    // 点开就是设计稿那套面板（**浮层**：portal 到 .dash 里、fixed 摆位，
    // 不然会被右栏那个滚动容器裁掉 —— 用户 2026-10-14："点击颜色，出现下拉框或者弹窗，
    // 而不是直接在下拉框或者侧边栏里做一整套"）
    await userEvent.click(trigger)
    const panel = screen.getByRole('dialog', { name: '文字颜色' })
    expect(panel.querySelector('.picker-head')).not.toBeNull()
    expect(panel.querySelector('.sv')).not.toBeNull()
    expect(panel.querySelector('.mode-tabs')).not.toBeNull()
    expect(panel.className).toContain('picker')
  })

  it('「位置与尺寸」两行往左 28px（标签列 40），「尺寸」后面多一枚锁定比例', async () => {
    // 明确给成 100×100，比例 1:1，断言"锁定后改 W 会一起改 H"最直观
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 100, 100, 100)],
    })
    const { container } = await renderEditor()
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)

    // 两行都挂 `--tight`（标签列 68 → 40px = 输入框整体往左 28px）
    const tight = container.querySelectorAll('.inspector-bottom .field-row-label--tight')
    expect(tight).toHaveLength(2)
    expect(Array.from(tight).map((el) => el.querySelector('span')?.textContent)).toEqual([
      '位置',
      '尺寸',
    ])

    // 锁：icon only、默认没锁，只在**尺寸**那一行
    const lock = screen.getByRole('button', { name: '锁定比例' })
    expect(lock.textContent).toBe('')
    expect(lock.querySelector('.icon')).not.toBeNull()
    expect(lock).toHaveAttribute('aria-pressed', 'false')
    expect(lock.closest('.field-row-label--tight')?.textContent).toContain('尺寸')
    // 锁必须在 W/H **后面**（"尺寸后面加一个锁"）
    const row = lock.closest('.field-row-label--tight') as HTMLElement
    expect(row.lastElementChild).toBe(lock)

    // **两排框对齐**（用户 2026-10-14："两个输入框长度，位置对齐吧"）：尺寸行右侧是那枚锁，
    // 位置行右侧是**同宽的占位** —— 否则尺寸行的 W/H 会比 X/Y 窄 28px，两排对不齐。
    const [posRow, sizeRow] = Array.from(tight) as HTMLElement[]
    expect(posRow.lastElementChild).toHaveClass('size-lock-spacer')
    expect(sizeRow.lastElementChild).toBe(lock)
    // 两行的控件列结构一致：标签 + .field-grid + 右侧 28px 那一列
    for (const r of [posRow, sizeRow]) {
      expect(r.children).toHaveLength(3)
      expect(r.children[1]).toHaveClass('field-grid')
    }

    // 锁定后改 W 会按比例一起改 H：W 100 → 200，H 100 → 200
    const w = container.querySelector('input[aria-label="W"]') as HTMLInputElement
    const h = container.querySelector('input[aria-label="H"]') as HTMLInputElement
    expect(w.value).toBe('100')
    await userEvent.click(lock)
    expect(lock).toHaveAttribute('aria-pressed', 'true')
    expect(lock).toHaveClass('active')
    fireEvent.change(w, { target: { value: '200' } })
    fireEvent.blur(w)
    expect(w.value).toBe('200')
    expect(h.value).toBe('200')

    // 解锁之后各改各的
    await userEvent.click(lock)
    fireEvent.change(h, { target: { value: '300' } })
    fireEvent.blur(h)
    expect(w.value).toBe('200')
  })

  it('数字框 = **可拖动调值**（Scrubby Slider）：横向拖改数、单击仍是打字、Shift 粗调', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    // 选中它（这个 describe 里没有共用的 selectNode）
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    const box = container.querySelector('input[aria-label="X"]') as HTMLInputElement
    expect(box).not.toBeNull()
    expect(box.value).toBe('100')

    // 横向拖 +40px → 100 + 40（默认每 px 一个单位）
    fireEvent.pointerDown(box, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(box, { clientX: 40, clientY: 0 })
    // 拖动期间：整窗禁选那把锁在（`docs/ENGINEERING.md` §4.2），并且默认行为被拦掉
    expect(document.body.classList.contains('is-dragging-scrub')).toBe(true)
    fireEvent.pointerUp(box)
    expect(document.body.classList.contains('is-dragging-scrub')).toBe(false)
    expect(box.value).toBe('140')

    // Shift = ×10 粗调：再拖 +10px → +100
    fireEvent.pointerDown(box, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(box, { clientX: 10, clientY: 0, shiftKey: true })
    fireEvent.pointerUp(box)
    expect(box.value).toBe('240')

    // **按下那一刻就拦默认行为**（否则浏览器从 mousedown 起就拉原生选择 ——
    // 用户 2026-10-14："左右任何地方拖动都不应该有选中这个行为"）
    const down = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 0,
    })
    box.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(document.body.classList.contains('is-dragging-scrub')).toBe(true)
    // 3px 以内算单击：不改值，但**焦点照样落进框里**（默认行为被拦了，靠松手时手动 focus 补回）
    fireEvent.pointerMove(box, { clientX: 2, clientY: 0 })
    fireEvent.pointerUp(box)
    expect(box.value).toBe('240')
    expect(document.activeElement).toBe(box)
    expect(document.body.classList.contains('is-dragging-scrub')).toBe(false)

    // 焦点已经在框里（正在打字 / 选数字）→ 那一下是选文字，不许被抢去调值。
    // 用真的 `.focus()`：`fireEvent.focus` 只发事件、不动 `document.activeElement`，
    // 而"焦点在不在框里"正是这条分支的判据（真实浏览器里点一下就是这个状态）。
    box.focus()
    fireEvent.pointerDown(box, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(box, { clientX: 60, clientY: 0 })
    fireEvent.pointerUp(box)
    expect(box.value).toBe('240')
  })

  it('Shift + 拖角 = **同比缩放**（宽高比不变）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 100, 200, 100)],
    })
    const { container, boxes, zoom100 } = await renderEditor()
    await zoom100()
    const before = boxes()[0]
    // 先选中才有把手
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    const handle = container.querySelector('.resize-handle[data-dir="se"]') as HTMLElement
    fireEvent.pointerDown(handle, { button: 0, clientX: 0, clientY: 0 })
    // 只往右拖很多、往下拖一点点：不按 Shift 会变成"很扁"；按了 Shift 两轴同比例
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 200,
      clientY: 10,
      shiftKey: true,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    const after = boxes()[0]
    expect(after.width).toBeGreaterThan(before.width)
    // 原比例 2:1，缩放后仍是 2:1（差一点点是吸附取整）
    expect(Math.abs(after.width / after.height - 2)).toBeLessThan(0.12)
  })

  it('对齐：单选时对画布（左对齐 → X=0）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 300, 200)] })
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    // 先选中，再点右栏那排对齐按钮的第一个（左对齐）
    fireEvent.pointerDown(container.querySelector('.canvas .node') as HTMLElement, {
      button: 0,
      clientX: 0,
      clientY: 0,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    // 对齐那一组在下缘、默认收起 → 先展开，再点那排对齐按钮的第一个（左对齐）
    await openSection(container, '对齐参考')
    const alignGrid = container.querySelector('.align-grid') as HTMLElement
    await userEvent.click(within(alignGrid).getByRole('button', { name: '左对齐' }))
    expect(boxes()[0].left).toBe(0)
  })
})

describe('PageEditorPage — 整页设置也走画布桥（agent 的 update_page_settings 靠它落地）', () => {
  it('applyNodes(nodes, settings)：设置与节点一起进同一次保存', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 300, 200)] })
    await renderEditor()
    const bridge = getPageBridge()
    expect(bridge).not.toBeNull()
    // AI 只改设置、不动节点：这里直接用桥写一次，等于 `update_page_settings` 的落地方式。
    bridge!.applyNodes(bridge!.getLayout().nodes, {
      background: 'transparent',
      width: 900,
      snap: false,
    })
    await waitFor(() => expect(mockLayoutApi.save).toHaveBeenCalled())
    const calls = mockLayoutApi.save.mock.calls
    const last = calls[calls.length - 1]!
    expect(last[1].background).toBe('transparent')
    expect(last[1].width).toBe(900)
    expect(last[1].snap).toBe(false)
    expect(last[2]).toHaveLength(1)
  })
})
