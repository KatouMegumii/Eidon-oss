import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { addComponent } from './pageEditorActions.testkit'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'
import { PageActionsProvider, PageActionsSlot } from '../../components/layout/PageActions'
import { PageContextProvider } from '../../components/layout/PageContext'
import { PageContextSlot } from '../../components/layout/PageContext.testkit'
import { ArtifactsSlot } from './artifactsSlot.testkit'
import { useEditorSettings } from '../../lib/editor/editorSettings'
import type { CanvasPage, PageLayout } from '../../lib/pageLayoutApi'

vi.mock('../../lib/pageApi', () => ({
  pageApi: { create: vi.fn(), list: vi.fn(), rename: vi.fn(), remove: vi.fn() },
}))

vi.mock('../../lib/pageLayoutApi', async (importOriginal) => ({
  // 图表的默认样式（`lib/pageEditor/nodes.ts` 建 `analysis` 节点时要读它）
  ...(await importOriginal<typeof import('../../lib/pageLayoutApi')>()),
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
 * 右栏**下缘**那两个大类（位置与尺寸 / 对齐参考）**默认收起**（2026-11-19 定的，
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

describe('PageEditorPage — 顶栏与兜底', () => {
  it('顶栏只留页面级动作（撤销/重做在画布工具栏）', async () => {
    await renderEditor()
    const topbar = within(screen.getByTestId('topbar-actions'))
    expect(topbar.queryByRole('button', { name: '撤销' })).toBeNull()
    expect(topbar.getByRole('button', { name: '导出' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '撤销' })).toHaveClass('icon-button')
  })

  it('页面不存在时如实说一句（不渲染画布）', async () => {
    mockPageApi.list.mockResolvedValue([])
    mockLayoutApi.get.mockRejectedValue(new Error('not found: page pg1'))
    const { container } = await renderEditor()
    expect(await screen.findByText('这个页面不存在')).toBeInTheDocument()
    expect(container.querySelector('.canvas')).toBeNull()
  })

  it('缩放：滑块改比例，点百分比向上弹档位菜单（含适应页面内容与自定义）', async () => {
    const { container, zoom100 } = await renderEditor()
    // 先等画布回报 fit 再改滑块 —— 否则 fit 晚一拍落地，会把刚设的 100 覆盖掉
    // （`zoom100` 的注释里记着这个竞态；2026-10-29 全量并行跑时这条就是这么偶发红的）。
    await zoom100()
    const slider = screen.getByLabelText('画布缩放') as HTMLInputElement
    expect(slider.value).toBe('100')
    expect(screen.getByRole('button', { name: '缩放' })).toHaveTextContent('100%')

    // 点百分比 → 菜单出来：预设档 + 适应页面内容 + 自定义；当前档带对勾
    await userEvent.click(screen.getByRole('button', { name: '缩放' }))
    const menu = await screen.findByRole('menu', { name: '缩放为' })
    expect(within(menu).getByRole('menuitemradio', { name: '100%' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(within(menu).getByRole('menuitemradio', { name: '适应页面内容' })).toHaveAttribute(
      'aria-checked',
      'false',
    )

    // 选一档 → 菜单关、比例跟着变
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: '150%' }))
    // 先等**正向终态**（比例变了），再断言菜单关 —— 反过来写会在"菜单还没关"时假绿/假红。
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '缩放' })).toHaveTextContent('150%'),
    )
    expect(screen.queryByRole('menu', { name: '缩放为' })).toBeNull()

    // 自定义：填 175 → 回车生效（并夹在 10–200 之间）
    await userEvent.click(screen.getByRole('button', { name: '缩放' }))
    const custom = await screen.findByLabelText('自定义缩放')
    await userEvent.clear(custom)
    await userEvent.type(custom, '175{Enter}')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '缩放' })).toHaveTextContent('175%'),
    )
    expect(screen.queryByRole('menu', { name: '缩放为' })).toBeNull()

    // 「适应页面内容」那一档也接真值（宽高都装得下，jsdom 里就是它自己算出来的数）
    await userEvent.click(screen.getByRole('button', { name: '缩放' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: '适应页面内容' }))
    await waitFor(() => expect(container.querySelector('.zoom-dropdown')).toBeNull())
  })

  it('右下角百分比旁那枚「适应页面内容」按钮：一键回到 fit（宽高都装下）', async () => {
    const { container, zoom100 } = await renderEditor()
    // 等画布挂上（`.stage-viewport` 只在版面读回来之后才渲染）
    await waitFor(() => expect(container.querySelector('.stage-viewport')).not.toBeNull())
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    // jsdom 量不到视口：自己造一份 1000×500（高度那一侧绑定：382/840 < 936/1200）
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 1000 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 500 })
    /** 画布上落着的实际缩放 */
    const scale = () =>
      Number.parseFloat(
        ((container.querySelector('.canvas') as HTMLElement).style.transform.match(
          /scale\(([^)]+)\)/,
        ) ?? [])[1] ?? 'NaN',
      )
    // 先切到 100%
    await zoom100()
    expect(scale()).toBe(1)

    const fit = screen.getByRole('button', { name: '适应页面内容' })
    expect(fit).toHaveAttribute('data-tooltip', '适应页面内容')
    await userEvent.click(fit)
    // 跟档位菜单里那一项**同一条路**（fitScale：宽高都装得下）
    expect(scale()).toBeCloseTo(382 / 840, 5)
    await userEvent.click(screen.getByRole('button', { name: '缩放' }))
    expect(
      within(screen.getByRole('menu', { name: '缩放为' })).getByRole('menuitemradio', {
        name: '适应页面内容',
      }),
    ).toHaveAttribute('aria-checked', 'true')
  })

  it('「适应页面内容」之后页面落在视口正中（两轴精确居中）', async () => {
    // J（2026-10-13）：视口是变换，居中就是解出来的 pan —— `pan = (视口 − 页面 × 缩放) / 2`，
    // 所以这里直接验"页面中心 = 视口中心"。
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const frame = container.querySelector('.paper-frame') as HTMLElement
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 900 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 700 })

    // ① 100%：1200×840 装不下 → **不动**平移（用户自己拖到哪就停在哪）
    await zoom100()
    expect(panOf(frame)).toEqual({ x: 0, y: 0 })

    // ② 适应页面内容：装得下了 → 两轴精确居中
    await userEvent.click(screen.getByRole('button', { name: '适应页面内容' }))
    await waitFor(() => expect(panOf(frame).x).not.toBe(0))
    const frameW = Number.parseFloat(frame.style.width)
    const frameH = Number.parseFloat(frame.style.height)
    expect(panOf(frame).x).toBeCloseTo((900 - frameW) / 2, 3)
    expect(panOf(frame).y).toBeCloseTo((700 - frameH) / 2, 3)
    // 状态栏的百分比与档位菜单都跟着这一档走（fit 还是那一个 fit）
    await userEvent.click(screen.getByRole('button', { name: '缩放' }))
    expect(
      within(screen.getByRole('menu', { name: '缩放为' })).getByRole('menuitemradio', {
        name: '适应页面内容',
      }),
    ).toHaveAttribute('aria-checked', 'true')
  })

  it('「适应页面内容」**每次点都重新居中**：已经在 fit 档、把视区拖走了也要拉回两向正中', async () => {
    // 用户 2026-10-13："现在如果大小合适，然后移动了视区位置，不会回到两向都居中"。
    // 旧实现把居中挂在 `scale` 那条 useLayoutEffect 的依赖上：缩放没变（已经等于 fit 比例）
    // 时同值 setState 被 React 挡掉 → 那条不重跑 → 视区停在拖走的位置。现在靠 recenterToken。
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const frame = container.querySelector('.paper-frame') as HTMLElement
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 900 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 700 })
    await zoom100()
    const fit = screen.getByRole('button', { name: '适应页面内容' })

    // ① 第一次：切到 fit 并居中，记下"居中"应有的坐标
    await userEvent.click(fit)
    await waitFor(() => expect(panOf(frame).x).not.toBe(0))
    const frameW = Number.parseFloat(frame.style.width)
    const frameH = Number.parseFloat(frame.style.height)
    const centred = { x: (900 - frameW) / 2, y: (700 - frameH) / 2 }

    // ② 把视区拖走（模拟平移工具拖过）—— 缩放比例**不变**（还是 fit）
    await userEvent.click(screen.getByRole('button', { name: '平移工具' }))
    fireEvent.pointerDown(vp, { button: 0, clientX: 500, clientY: 400 })
    fireEvent.pointerMove(vp, { clientX: 700, clientY: 500 })
    fireEvent.pointerUp(vp)
    expect(panOf(frame).x).not.toBeCloseTo(centred.x, 3)

    // ③ 再点一次：必须回到两向都居中，哪怕 scale 没变
    await userEvent.click(fit)
    await waitFor(() => expect(panOf(frame).x).toBeCloseTo(centred.x, 3))
    expect(panOf(frame).y).toBeCloseTo(centred.y, 3)
  })

  it('预览：收起两侧栏与工具栏', async () => {
    const { container } = await renderEditor()
    await userEvent.click(screen.getByRole('button', { name: '预览' }))
    expect(container.querySelector('.dash-page')).toHaveClass('preview-mode')
  })

  it('设置里改了键，编辑页**当场按新键走**（反显，不是只改显示）', async () => {
    // 用户 2026-10-10："每个都可以搜索，改键，然后能够在 ide / 编辑界面反显修改后的快捷键"
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 200)] })
    const { boxes, container } = await renderEditor()
    // 把「复制组件」从 ⌘D 改成 ⌘J（写进 store 就等于在设置里改完了）
    // 匹配时 ⌘ 与 Ctrl 都算同一个修饰位，所以这里按 mac 的样子存、按 Meta 按
    const mod = true
    useEditorSettings.setState({
      keybindings: { 'canvas:duplicate': { key: 'j', mod, shift: false, alt: false } },
    })
    const node = container.querySelector('.canvas .node') as HTMLElement
    fireEvent.pointerDown(node, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    const before = boxes().length

    // 老键（⌘D）不再生效
    await userEvent.keyboard('{Meta>}d{/Meta}')
    expect(boxes().length).toBe(before)

    // 新键（⌘J）生效
    await userEvent.keyboard('{Meta>}j{/Meta}')
    expect(boxes().length).toBe(before + 1)
    useEditorSettings.setState({ keybindings: {} })
  })

  it('⌘/Ctrl + 滚轮 = 缩放；普通滚轮 = 平移（**有界**，且被画布接管不滚祖先）', async () => {
    // 用户 2026-10-10："加一个快捷键操作吧，cmd/ctrl + 滚轮，缩放页面大小"
    // 用户 2026-10-13（J 补充）："滚动不要超出视区限制，但是拖动模式可以"。
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const frame = container.querySelector('.paper-frame') as HTMLElement
    // 视口 800×600；页面 1200×840 装不下 → 纵向允许范围 [600 − 840, 0] = [−240, 0]
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 600 })
    await zoom100() // 先钉到 100%，免得被 jsdom 里量不到的视口算出的 fit 比例带偏
    const zoomText = () => document.querySelector('.zoom-value')?.textContent

    // 普通滚轮：缩放不变，但**平移**了；滚到页面边缘就停
    const before = zoomText()
    expect(before).toBe('100%')
    const p0 = panOf(frame)
    // 画布接管滚轮（preventDefault）→ 不会去滚祖先（用户报的"上滚下滚"）
    expect(fireEvent.wheel(vp, { deltaY: 100 })).toBe(false)
    expect(zoomText()).toBe(before)
    expect(panOf(frame).y).toBeCloseTo(p0.y - 100, 3) // 向下滚 = 看下面的内容 = pan.y 变小
    for (let i = 0; i < 10; i += 1) fireEvent.wheel(vp, { deltaY: 100 })
    expect(panOf(frame).y).toBeCloseTo(-240, 3) // 夹在"页面下缘贴视口下缘"

    // ⌘ + 向上滚 = 放大。**幅度跟滚动距离成比例**（用户 2026-10-10："幅度太大了，平滑一点"）：
    // 一格 100px ≈ 5%，而不是原来的固定 10%
    fireEvent.wheel(vp, { deltaY: -100, metaKey: true })
    expect(zoomText()).toBe('105%')

    // 滚一点点只动一点点（触控板那种细粒度：4px ≈ 0.2%）
    fireEvent.wheel(vp, { deltaY: -4, metaKey: true })
    expect(zoomText()).toBe('105%') // 0.2% 在整数显示上看不出来 —— 但**不是**一次跳 5%

    // Ctrl + 向下滚 = 缩小回去
    fireEvent.wheel(vp, { deltaY: 100, ctrlKey: true })
    expect(zoomText()).toBe('100%')

    // 单次巨大的 deltaY 也不会一下干到底（夹 ±8%）
    fireEvent.wheel(vp, { deltaY: -100000, ctrlKey: true })
    expect(zoomText()).toBe('108%')

    // 但连续滚总能到上下限
    for (let i = 0; i < 60; i += 1) fireEvent.wheel(vp, { deltaY: -100, ctrlKey: true })
    expect(zoomText()).toBe('200%')
    for (let i = 0; i < 200; i += 1) fireEvent.wheel(vp, { deltaY: 100, ctrlKey: true })
    expect(zoomText()).toBe('10%')
  })

  it('普通滚轮：页面**装得下**时纹丝不动（像没得滚的滚动条）', async () => {
    // 用户 2026-10-13："滚动不要超出视区限制，但是拖动模式可以"。
    mockLayoutApi.get.mockResolvedValue({
      page: { ...canvasPage, width: 300, height: 200 },
      nodes: [],
    })
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const frame = container.querySelector('.paper-frame') as HTMLElement
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 600 })
    await zoom100()
    // 装得下 → 居中（pan ≠ 0），滚轮不许把它挪走
    await waitFor(() => expect(panOf(frame).x).not.toBe(0))
    const centred = panOf(frame)
    for (let i = 0; i < 5; i += 1) fireEvent.wheel(vp, { deltaY: 120, deltaX: 120 })
    expect(panOf(frame)).toEqual(centred)
  })

  it('拖动**可以**越过滚轮的边界（拖动无界、滚轮有界）', async () => {
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const frame = container.querySelector('.paper-frame') as HTMLElement
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 600 })
    await zoom100()
    // 滚轮先把页面滚到边界（纵向 −240 = 600 − 840）
    for (let i = 0; i < 10; i += 1) fireEvent.wheel(vp, { deltaY: 100 })
    expect(panOf(frame).y).toBeCloseTo(-240, 3)
    // 再用手型拖动：越过那条边界，一路拖到 −1000
    await userEvent.click(screen.getByRole('button', { name: '平移工具' }))
    fireEvent.pointerDown(vp, { button: 0, clientX: 500, clientY: 400 })
    fireEvent.pointerMove(vp, { clientX: 500, clientY: -360 }) // dy = −760
    fireEvent.pointerUp(vp)
    expect(panOf(frame).y).toBeCloseTo(-1000, 3)
  })

  it('⌘+滚轮：光标下那个画布点缩放前后不动（"装得下就居中"那条不许把它拽走）', async () => {
    // 2026-10-13 加了"装得下就把整页居中"之后，缩放这一下**两条 effect 都会跑**：
    // 居中那条（useLayoutEffect）必须给光标锚点让路 —— 否则放大时看的东西会跑掉。
    // J（同日）把锚点换算换成 pan 模型：`pan' = 光标 − 画布点 × 缩放'`。
    mockLayoutApi.get.mockResolvedValue({
      page: { ...canvasPage, width: 300, height: 200 },
      nodes: [],
    })
    const { container, zoom100 } = await renderEditor()
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    const frame = container.querySelector('.paper-frame') as HTMLElement
    const canvas = container.querySelector('.canvas') as HTMLElement
    // 视口 800×600、画布（300×200）装得下 —— 正是"居中那条会动手"的情形
    Object.defineProperty(vp, 'clientWidth', { configurable: true, get: () => 800 })
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => 600 })
    await zoom100()
    // 画布此刻在屏幕上的位置（jsdom 没有布局，这是唯一要造的事实）
    Object.defineProperty(frame, 'getBoundingClientRect', {
      configurable: true,
      value: () => rect(100, 50, 300, 200),
    })
    // 光标 (300, 250) → 画布点 ((300−100)/1, (250−50)/1) = (200, 200)（视口原点在 0,0）
    fireEvent.wheel(vp, { deltaY: -100, metaKey: true, clientX: 300, clientY: 250 })
    const scale = Number.parseFloat(
      (canvas.style.transform.match(/scale\(([^)]+)\)/) ?? [])[1] ?? 'NaN',
    )
    expect(scale).toBeCloseTo(1.0513, 3) // 一格 ≈ 5%（见 zoomFactorForWheel）
    // 缩放后：屏幕位置 = pan + 画布坐标 × 缩放，仍应落在光标处
    expect(panOf(frame).x + 200 * scale).toBeCloseTo(300, 3)
    expect(panOf(frame).y + 200 * scale).toBeCloseTo(250, 3)
  })

  it('预览是开关：进去后那枚按钮变闭眼 + 点亮，再点一次（或 Esc）退出', async () => {
    const { container } = await renderEditor()
    // 编辑态：睁眼、没点亮、无障碍名字是"预览"
    const before = screen.getByRole('button', { name: '预览' })
    expect(before).toHaveAttribute('aria-pressed', 'false')
    expect(before.querySelector('.lucide-eye')).not.toBeNull()

    await userEvent.click(before)
    // 预览态：闭眼 + 点亮（`--on`），名字与提示都改成"退出预览" —— 用户 2026-10-10：
    // "现在这个完全没有引导用户再点一次退出"
    const inPreview = screen.getByRole('button', { name: '退出预览' })
    expect(inPreview).toHaveAttribute('aria-pressed', 'true')
    expect(inPreview).toHaveClass('topbar-icon-btn--on')
    expect(inPreview.querySelector('.lucide-eye-off')).not.toBeNull()
    expect(inPreview.querySelector('.lucide-eye')).toBeNull()

    // 再点一次 = 退出
    await userEvent.click(inPreview)
    expect(container.querySelector('.dash-page')).not.toHaveClass('preview-mode')
    expect(screen.getByRole('button', { name: '预览' })).toHaveAttribute('aria-pressed', 'false')

    // Esc 也能退（设计稿就是这条）
    await userEvent.click(screen.getByRole('button', { name: '预览' }))
    expect(container.querySelector('.dash-page')).toHaveClass('preview-mode')
    await userEvent.keyboard('{Escape}')
    expect(container.querySelector('.dash-page')).not.toHaveClass('preview-mode')
  })
})

describe('PageEditorPage — 右栏组件动作（icon only + 二次确认）', () => {
  /** 点一下画布上的组件 = 单选 */
  const selectNode = (container: HTMLElement, index = 0) => {
    const el = container.querySelectorAll<HTMLElement>('.canvas .node')[index]
    fireEvent.pointerDown(el, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
  }

  it('标题行两枚动作都是 icon-only：重命名（square-pen）+ 移除', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    selectNode(container)
    const actions = container.querySelector('.inspector-head__actions') as HTMLElement
    expect(actions).not.toBeNull()
    const buttons = within(actions).getAllByRole('button')
    // 2026-10-13 用户："设置里的功能三键就去掉对应功能，然后重命名从点击名称，改成一个功能键，
    // 放在删除的左侧，用 square-pen 这个 icon" —— 锁定 / 可视搬去图层行，这里剩两枚。
    expect(buttons).toHaveLength(2)
    for (const b of buttons) {
      expect(b.querySelector('.icon')).not.toBeNull()
      expect(b.textContent).toBe('')
    }
    // 移除那枚走危险档（红字 + hover 红底），重命名那枚是普通 icon-button
    expect(within(actions).getByRole('button', { name: '移除组件' })).toHaveClass(
      'icon-button--danger',
    )
    const renameBtn = within(actions).getByRole('button', { name: '重命名' })
    expect(renameBtn).toHaveClass('icon-button')
    expect(renameBtn.querySelector('.icon')?.classList.contains('lucide-square-pen')).toBe(true)
    // 顺序：重命名在**删除左侧**
    expect(buttons[0]).toBe(renameBtn)
    expect(buttons[1]).toBe(within(actions).getByRole('button', { name: '移除组件' }))
    // 标题行 = 图标 + 名字 + 三枚动作：**类型那枚文字标签删掉了**（用户 2026-10-13：
    // "文字表述的组件类型，不再需要了"），图标也换成点名的 `type`
    const head = container.querySelector('.inspector-head') as HTMLElement
    expect(head.querySelector('.tag')).toBeNull()
    expect(head.textContent).toBe('n1')
    expect(head.querySelector('.icon')?.classList.contains('lucide-type')).toBe(true)
  })

  it('移除：取消不动组件，确认才删', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    selectNode(container)

    await userEvent.click(screen.getByRole('button', { name: '移除组件' }))
    // 二次确认与已有的改名 / 删页面同一套 `.modal`
    expect(screen.getByText('将「n1」移除？')).toBeInTheDocument()
    expect(document.querySelector('.modal .modal__title')?.textContent).toBe('移除组件')
    await userEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('将「n1」移除？')).toBeNull()
    expect(container.querySelectorAll('.canvas .node')).toHaveLength(1)

    await userEvent.click(screen.getByRole('button', { name: '移除组件' }))
    await userEvent.click(screen.getByRole('button', { name: '移除' }))
    expect(container.querySelectorAll('.canvas .node')).toHaveLength(0)
  })

  it('右栏上下两块：具体的设置靠上（tab 从上往下）、两个大类钉在下缘且默认收起；多选不出位置与尺寸', async () => {
    // 用户 2026-10-13："把位置和尺寸，和对齐参考，靠下往上展示吧，注意折叠的效果；
    // 然后具体的设置靠上从上往下展示，然后位置和尺寸，和对齐参考，这俩设置默认收起"
    // —— 上一轮"从上往下依次排开、整栏一起滚"的排法作废。
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 40, 40), textNode('n2', 600, 40)],
    })
    const { container, zoom100 } = await renderEditor()
    selectNode(container)

    const right = container.querySelector('.right') as HTMLElement
    // `.right` 从上到下 = 标题行 / **上块**（tab 与内容）/ **下块**（两个大类，钉在下缘）
    expect(Array.from(right.children).map((el) => el.className)).toEqual([
      'inspector-head',
      'inspector-content',
      'inspector-bottom',
    ])
    // 上块：三个 tab 在最上、内容紧随其后（从上往下）；两个大类**不在**这一块里
    const content = right.querySelector('.inspector-content') as HTMLElement
    const kids = Array.from(content.children) as HTMLElement[]
    expect(kids[0].className).toBe('inspector-tabs')
    expect(Array.from(kids[0].querySelectorAll('button')).map((b) => b.textContent)).toEqual([
      '数据',
      '样式',
      '交互',
    ])
    expect(kids[1].textContent).toContain('文本内容')
    expect(content.querySelector('.group-title')).toBeNull()

    // 下块：两个大类按「位置与尺寸 → 对齐参考」钉在下缘；**默认都收起**（2026-11-19）
    const bottom = right.querySelector('.inspector-bottom') as HTMLElement
    const secs = Array.from(bottom.children) as HTMLElement[]
    expect(secs.map((s) => s.querySelector('.group-title')?.textContent)).toEqual([
      '位置与尺寸',
      '对齐参考',
    ])
    expect(secs.map((s) => s.getAttribute('data-collapsed'))).toEqual(['true', 'true'])
    // 收起 = 内容留在 DOM 里（动画要它）但被 CSS 归零、且 `inert` 挡在 tab 序外
    expect(secs.map((s) => s.querySelector('.collapse-body')?.hasAttribute('inert'))).toEqual([
      true,
      true,
    ])
    expect(secs.map((s) => s.querySelector('.group-body')?.className)).toEqual([
      'collapse-body group-body',
      'collapse-body group-body',
    ])

    // 展开之后：位置 / 尺寸 两行；水平 / 垂直 / 分散 / 统一尺寸 四行 + 那个 select
    await openSection(container, '位置与尺寸')
    await openSection(container, '对齐参考')
    expect(
      Array.from(secs[0].querySelectorAll('.group-subtitle')).map((el) => el.textContent),
    ).toEqual(['位置', '尺寸'])
    expect(
      Array.from(secs[1].querySelectorAll('.group-subtitle')).map((el) => el.textContent),
    ).toEqual(['水平', '垂直', '分散', '统一尺寸'])
    expect(within(secs[1]).getByLabelText('对齐参考')).toBeInTheDocument()

    // 多选：摘要在上块、per-node 的位置 / 尺寸不出现（下块只剩对齐那一组）；开合状态跟着不重置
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
    // 标题行说的就是"几枚已选中"（用户 2026-11-10："n 个组件已选中改到……标题那里"）
    expect(container.querySelector('.inspector-head')?.textContent).toContain('2 个组件已选中')
    const multiContent = container.querySelector('.inspector-content') as HTMLElement
    expect(multiContent.querySelector('.inspector-tabs')).toBeNull()
    // 主体是**选中清单**（具体是哪几枚），不再是那句摘要
    expect(multiContent.querySelector('.selection-summary')).toBeNull()
    expect(multiContent.querySelectorAll('.layer-row').length).toBeGreaterThanOrEqual(2)
    expect(multiContent.querySelector('.group-title')).toBeNull()
    const multiBottom = container.querySelector('.inspector-bottom') as HTMLElement
    expect(
      Array.from(multiBottom.querySelectorAll('.group-title')).map((el) => el.textContent),
    ).toEqual(['对齐参考'])
    expect(multiBottom.querySelector('[aria-label="X"]')).toBeNull()
    expect(multiBottom.querySelector('.align-grid')).not.toBeNull()
  })

  it('两级标题：两个主标题共用 .group-title，六个行标签共用 .group-subtitle 且与控件同一行（10 枚按钮 icon-only）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 120)] })
    const { container } = await renderEditor()
    selectNode(container)
    // 两个大类在下缘、默认收起 —— 先把它们都展开（行才挂载）
    const geom = container.querySelector('.inspector-bottom') as HTMLElement
    for (const sec of Array.from(geom.children) as HTMLElement[]) {
      await userEvent.click(sec.querySelector('.collapse-toggle') as HTMLElement)
    }

    // 主标题 = 两个大类，顺序照用户说的来；样式类只此一个（跟「画布尺寸」面板标题共用）
    const titles = Array.from(geom.querySelectorAll<HTMLElement>('.group-title'))
    expect(titles.map((el) => el.textContent)).toEqual(['位置与尺寸', '对齐参考'])
    // 二级标题 = 六个行标签，顺序不变，且**都**是那个共用类
    const subs = Array.from(geom.querySelectorAll<HTMLElement>('.group-subtitle'))
    expect(subs.map((el) => el.textContent)).toEqual([
      '位置',
      '尺寸',
      '水平',
      '垂直',
      '分散',
      '统一尺寸',
    ])

    /** 行标签所在的那一行（标签与控件必须在**同一个** `.field-row-label` 里） */
    const row = (label: string) => {
      const el = Array.from(geom.querySelectorAll<HTMLElement>('.field-row-label')).find(
        (r) => r.querySelector('.group-subtitle')?.textContent === label,
      )
      expect(el, `找不到行：${label}`).toBeTruthy()
      return el as HTMLElement
    }

    // 位置 = X/Y，尺寸 = W/H（成对数字仍走 .field-grid，与标签同行）
    expect(
      Array.from(row('位置').querySelectorAll('input')).map((el) => el.getAttribute('aria-label')),
    ).toEqual(['X', 'Y'])
    expect(
      Array.from(row('尺寸').querySelectorAll('input')).map((el) => el.getAttribute('aria-label')),
    ).toEqual(['W', 'H'])

    /** 一行里的按钮可访问名（icon-only 的读 aria-label） */
    const names = (label: string) =>
      Array.from(row(label).querySelectorAll('button')).map((el) => el.getAttribute('aria-label'))

    expect(names('水平')).toEqual(['左对齐', '水平居中', '右对齐'])
    expect(names('垂直')).toEqual(['顶对齐', '垂直居中', '底对齐'])
    expect(names('分散')).toEqual(['水平等距', '垂直等距'])
    // 同宽 / 同高 跟对齐/分散是两回事，自己一组
    expect(names('统一尺寸')).toEqual(['同宽', '同高'])

    // 10 枚对齐 / 分布 / 统一尺寸按钮一个不少，全是 icon-only（无可见文字）+ tooltip
    const alignButtons = Array.from(geom.querySelectorAll<HTMLElement>('.align-grid button'))
    expect(alignButtons).toHaveLength(10)
    expect(alignButtons.map((b) => b.getAttribute('aria-label'))).toEqual([
      '左对齐',
      '水平居中',
      '右对齐',
      '顶对齐',
      '垂直居中',
      '底对齐',
      '水平等距',
      '垂直等距',
      '同宽',
      '同高',
    ])
    for (const b of alignButtons) {
      expect(b).toHaveClass('icon-button')
      expect(b.textContent).toBe('')
      expect(b.querySelector('.icon')).not.toBeNull()
      // 提示走 data-tooltip（仓里唯一的 tooltip 原语），不是原生 title
      expect(b.getAttribute('data-tooltip')).toBe(b.getAttribute('aria-label'))
      expect(b.getAttribute('title')).toBeNull()
    }

    // 「画布尺寸」下拉面板**不画大标题**（用户 2026-11-10："然后这个也一样，主标题不要了"）：
    // 面板名字由触发器与 aria-label 表达，不再和右栏那些主标题抢一层。
    await userEvent.click(screen.getByRole('button', { name: '画布尺寸' }))
    const sizePanel = container.querySelector('.tool-pop__panel') as HTMLElement
    expect(sizePanel.querySelector('.menu-title')).toBeNull()
  })

  it('「所选组件」select 在**对齐参考主标题同一行靠右**（不再自己独占一行）', async () => {
    // 用户 2026-10-13："这个所选组件放到和主标题同一行靠右"
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 120)] })
    const { container } = await renderEditor()
    selectNode(container)
    // 这两个大类默认收起（2026-11-19），而「所选组件」是**内容**的一部分 ——
    // 收起时它跟着一起收，所以要先展开再看它在标题行里的位置。
    await openSection(container, '对齐参考')
    const bottom = container.querySelector('.inspector-bottom') as HTMLElement
    const align = bottom.children[1] as HTMLElement
    expect(within(align).queryByLabelText('对齐参考')).not.toBeNull()
    const head = align.querySelector('.group-head') as HTMLElement
    expect(head).not.toBeNull()
    // 主标题就在这一行里
    expect(head.querySelector('.group-title')?.textContent).toBe('对齐参考')
    // 开合按钮在前、select 在后：原语里 `.collapse-toggle` 是 `flex:1 1 auto` → 右槽被推到右缘
    const toggle = head.querySelector('.collapse-toggle') as HTMLElement
    const sel = within(head).getByLabelText('对齐参考')
    expect(toggle.contains(head.querySelector('.group-title'))).toBe(true)
    expect(sel.previousElementSibling).toBe(toggle)
    // 旧位置（select 自己占一行）不再有
    expect(container.querySelector('.field-row-label [aria-label="对齐参考"]')).toBeNull()
  })

  it('两个大类默认收起；各自只藏自己的行、标题留着、aria-expanded 翻转；切组件不重置', async () => {
    // 用户 2026-10-13："上面位置与尺寸、对齐参考这俩我希望可以收起来，类似于数据集预览的侧边栏"
    // + "这俩设置默认收起"；同日又改口要展开，2026-11-19 再次要求收起（见 `DashInspector` 的注释）。
    // 开合走**共享折叠原语** CollapsibleSection（数据洞察那三个块头也是它）。
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 120), textNode('n2', 600, 120)],
    })
    const { container } = await renderEditor()
    selectNode(container)
    const bottom = container.querySelector('.inspector-bottom') as HTMLElement
    const geom = bottom.children[0] as HTMLElement
    const align = bottom.children[1] as HTMLElement
    const geomToggle = geom.querySelector('.collapse-toggle') as HTMLElement
    const alignToggle = align.querySelector('.collapse-toggle') as HTMLElement
    const geomBody = geom.querySelector('.collapse-body') as HTMLElement
    const alignBody = align.querySelector('.collapse-body') as HTMLElement
    // **默认都收起**（用户 2026-11-19："这俩变成默认收起来吧"）
    expect(geomToggle).toHaveAttribute('aria-expanded', 'false')
    expect(alignToggle).toHaveAttribute('aria-expanded', 'false')
    expect(geom).toHaveAttribute('data-collapsed', 'true')
    expect(geomBody).toHaveAttribute('inert')
    expect(alignBody).toHaveAttribute('inert')

    // 展开「位置与尺寸」：两行出来、标题与开关还在、内容可聚焦；「对齐参考」不动
    await userEvent.click(geomToggle)
    expect(geomToggle).toHaveAttribute('aria-expanded', 'true')
    expect(geom).toHaveAttribute('data-collapsed', 'false')
    expect(geomBody).not.toHaveAttribute('inert')
    expect(geom.querySelector('.group-title')?.textContent).toBe('位置与尺寸')
    expect(
      Array.from(geom.querySelectorAll('.group-subtitle')).map((el) => el.textContent),
    ).toEqual(['位置', '尺寸'])
    expect(alignToggle).toHaveAttribute('aria-expanded', 'false')
    expect(alignBody).toHaveAttribute('inert')

    // 再收起：原样回来
    await userEvent.click(geomToggle)
    expect(geomToggle).toHaveAttribute('aria-expanded', 'false')
    expect(geomBody).toHaveAttribute('inert')

    // 展开「对齐参考」：四行 + 那个 select 一起可用
    await userEvent.click(alignToggle)
    expect(alignToggle).toHaveAttribute('aria-expanded', 'true')
    expect(alignBody).not.toHaveAttribute('inert')
    expect(align.querySelectorAll('.group-subtitle')).toHaveLength(4)
    expect(within(align).getByLabelText('对齐参考')).toBeInTheDocument()

    // 折叠状态在**面板组件**里（跟数据洞察一样）：切到另一枚组件 = 重渲染，仍然照旧
    selectNode(container, 1)
    expect(container.querySelector('.inspector-head')?.textContent).toContain('n2')
    const after = container.querySelector('.inspector-bottom') as HTMLElement
    expect(after.children[0].querySelector('.collapse-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(after.children[1].querySelector('.collapse-toggle')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    // 下缘那一组仍然在 `.right` 的最后（钉底）—— 展开没把它挪走
    expect(container.querySelector('.right')?.lastElementChild?.className).toBe('inspector-bottom')
  })

  it('「对齐参考」那枚下拉：当前项**带勾**，行按菜单基准档（用户 2026-11-10："包括那个对号入座"）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 120)] })
    const { container } = await renderEditor()
    selectNode(container)
    // 按标题找那一组（顺序会变，别按下标猜）：折叠时控件不渲染，先展开
    const align = Array.from(
      container.querySelectorAll<HTMLElement>('.inspector-bottom > .property-section'),
    ).find((sec) => sec.querySelector('.group-title')?.textContent === '对齐参考')!
    // 初始可能已经是展开的（默认口径就是展开）—— 只在收起时点一下，别把它点回去
    const toggle = align.querySelector('.collapse-toggle') as HTMLElement
    if (toggle.getAttribute('aria-expanded') === 'false') await userEvent.click(toggle)
    await act(async () => {})

    // 默认是「整个画布」（`useCanvasEditorState` 的初值）→ 勾在第二行，第一行没有
    await userEvent.click(screen.getByLabelText('对齐参考'))
    const options = screen.getAllByRole('option')
    expect(options.map((el) => el.textContent)).toEqual(['所选组件', '整个画布'])
    expect(options[0].getElementsByClassName('sel__opt-check')).toHaveLength(0)
    const check = options[1].getElementsByClassName('sel__opt-check')[0] as SVGElement | undefined
    expect(check, '当前值那一行要画勾').toBeTruthy()
    expect(check!.tagName.toLowerCase()).toBe('svg')
    // 选中那一行是 `--selected`，但**不铺底**（底色只在 hover / 键盘高亮时给）：
    // 与左侧栏 `.ws-proj-menu` 同一个长相（用户 2026-11-10："选中的样式（包括那个对号入座）"）。
    expect(options[1].className).toContain('sel__opt--selected')
    // 浮层走菜单档：宽度 / 边距 / 间距按侧栏那一档画（`controls.css` 的 `.sel__pop--menu`）
    const pop = options[0].closest('.sel__pop') as HTMLElement
    expect(pop.className).toContain('sel__pop--menu')
    // 纯文字：行首不画图标（用户 2026-11-10："然后 icon 不要纯文字就行"）
    expect(pop.getElementsByClassName('sel__opt-icon')).toHaveLength(0)
    // 打开时**不高亮任何一行**：当前项只留那枚勾，不能一打开就顶着蓝底
    expect(pop.getElementsByClassName('sel__opt--active')).toHaveLength(0)
  })

  it('展开下缘那一组不会动上面的 tab：`.right` 的三段顺序不变、tab 还是上块的第一个孩子', async () => {
    // ⚠️ jsdom 没有排版（所有矩形都是 0）—— 这条钉的是**结构与 CSS 不变量**，不是量出来的像素：
    //   ① `.right` 的三段顺序 = 标题行 / 上块 / 下块（下块在最后 → 钉下缘）；
    //   ② tab 行始终是上块的第一个孩子，且展开前后**是同一个 DOM 节点**（不会被重建/挪位）；
    //   ③ "向上长" 靠 CSS：上块 `flex:1 1 auto` 吃满剩余高度、下块 `flex:0 0 auto` 钉底
    //      （静态断言在 `dashboardBuilder.test.ts`：下块 `max-height:calc(100% - 46px - 120px)`
    //       + 自己滚，所以两个都展开时上块仍留 120px，800×600 下 tab 与内容都够得着）。
    //   真几何（1280×820 / 800×600 两种窗口、四种开合组合）用探针量过，见任务记录。
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 120)] })
    const { container } = await renderEditor()
    selectNode(container)
    const right = container.querySelector('.right') as HTMLElement
    const order = () => Array.from(right.children).map((el) => el.className)
    const content = () => container.querySelector('.inspector-content') as HTMLElement
    const tabsBefore = container.querySelector('.inspector-tabs') as HTMLElement
    expect(order()).toEqual(['inspector-head', 'inspector-content', 'inspector-bottom'])
    expect(content().firstElementChild).toBe(tabsBefore)

    // 两个分区默认收起；**都展开**（最占高度的那一档）时三段顺序与 tab 归属都不变
    await openSection(container, '位置与尺寸')
    await openSection(container, '对齐参考')
    expect(order()).toEqual(['inspector-head', 'inspector-content', 'inspector-bottom'])
    expect(container.querySelector('.inspector-tabs')).toBe(tabsBefore)
    expect(content().firstElementChild).toBe(tabsBefore)
    expect(
      Array.from(
        container.querySelectorAll<HTMLElement>('.inspector-bottom > .property-section'),
      ).map((s) => s.getAttribute('data-collapsed')),
    ).toEqual(['false', 'false'])
    // 内容仍在上块里（没被下缘那一组吞掉）
    expect(content().textContent).toContain('文本内容')
  })

  it('多选：标题行的移除管整集（同样二次确认）；可见 / 锁定改由图层行逐行管', async () => {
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

    // 多选时标题行**没有**可见 / 锁定（它们只在图层行逐行给）
    expect(screen.queryByRole('button', { name: '隐藏' })).toBeNull()
    expect(screen.queryByRole('button', { name: '锁定' })).toBeNull()
    // 图层行里逐行隐藏 → 两枚都不画了
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.layers-list .layer-row'))
    for (const row of rows) {
      await userEvent.click(within(row).getByRole('button', { name: /^隐藏/ }))
    }
    expect(container.querySelectorAll('.canvas .node')).toHaveLength(0)

    // 整集移除：先确认
    await userEvent.click(screen.getByRole('button', { name: '移除组件' }))
    expect(screen.getByText('将选中的 2 个组件移除？')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '移除' }))
    expect(container.querySelectorAll('.canvas .node')).toHaveLength(0)
  })
})
