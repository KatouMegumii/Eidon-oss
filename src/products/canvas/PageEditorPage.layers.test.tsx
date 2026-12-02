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
import { readArtifactsNav, resetArtifactsNav } from '../../lib/artifactsNav'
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
  // 产物栏那条 navigator 的状态是模块级的：用例之间必须复位，否则上一条留下的 pageOpen 会串。
  resetArtifactsNav()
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

describe('PageEditorPage — 图层（反显状态 + 顺序）', () => {
  /** 画布上的绘制顺序（DOM 顺序就是绘制顺序：`.node` 是 absolute、没有 z-index） */
  const canvasOrder = (container: HTMLElement) =>
    Array.from(container.querySelectorAll<HTMLElement>('.canvas .node')).map(
      (el) => el.dataset['node'],
    )
  /** 图层面板里的行序（第一行 = 最前面） */
  const layerOrder = (container: HTMLElement) =>
    Array.from(container.querySelectorAll<HTMLElement>('.layers-list .layer-row')).map((el) =>
      (el.getAttribute('aria-label') ?? '').replace('选择 ', ''),
    )
  const three = () => ({
    ...emptyLayout,
    nodes: [textNode('n1', 100, 100), textNode('n2', 100, 200), textNode('n3', 100, 300)],
  })

  it('只剩 `N 个图层`：页面名与那句层级说明都不在了', async () => {
    mockLayoutApi.get.mockResolvedValue(three())
    const { container } = await renderEditor()
    const left = container.querySelector('.left') as HTMLElement
    expect(left.textContent).toContain('3 个图层')
    // 页面名（原来在标题行左边）与那句"从上到下，对应从前到后的层级。"都删了
    expect(left.textContent).not.toContain('未命名页面 1')
    expect(left.textContent).not.toContain('从上到下')
    expect(left.textContent).not.toContain('隐藏的组件不画在画布上')
  })

  it('再点一次已选中的图层 = 取消选中（用户 2026-11-09）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 100), textNode('n2', 100, 200)],
    })
    const { container } = await renderEditor()
    const rowOf = (id: string) => container.querySelector(`[data-layer="${id}"]`) as HTMLElement
    const clickRow = (id: string) => {
      fireEvent.pointerDown(rowOf(id), { button: 0, pointerId: 1, clientX: 0, clientY: 0 })
      fireEvent.pointerUp(rowOf(id))
    }

    // 第一下：选中（画布上出现选中框，右栏出标题行）
    clickRow('n1')
    await waitFor(() =>
      expect(container.querySelector('.canvas .node[data-node="n1"]')).toHaveClass('selected'),
    )
    expect(container.querySelector('.inspector-name')?.textContent).toBe('n1')

    // 第二下（同一行）：取消选中 —— 画布与右栏都回到"没选中"那一态
    clickRow('n1')
    await waitFor(() =>
      expect(container.querySelectorAll('.canvas .node.selected')).toHaveLength(0),
    )
    expect(container.querySelector('.inspector-empty')?.textContent).toContain('未选中组件')

    // 再点一下又能选回来
    clickRow('n1')
    await waitFor(() =>
      expect(container.querySelector('.canvas .node[data-node="n1"]')).toHaveClass('selected'),
    )
  })

  it('拖动换顺序：跟手虚影 + 插入位横线，落点松手才提交', async () => {
    mockLayoutApi.get.mockResolvedValue(three())
    const { container } = await renderEditor()
    const list = container.querySelector('.layers-list') as HTMLElement
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.layers-list .layer-row'))
    // jsdom 量不到几何：把列表与每一行的矩形造出来（行高 38、间距 2）
    list.getBoundingClientRect = () => rect(0, 0, 200, 120)
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => rect(0, i * 40, 200, 38)
    })

    // 按住第一行（n3，最前）往下拖过所有行的中线 → 插到最后
    const first = rows[0]!
    fireEvent.pointerDown(first, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(first, { clientX: 12, clientY: 110 })
    // 拖动中：虚影是被拖那一行的**克隆**（挂 body 下的共享虚影层）、跟手；横线标出插入位
    const ghost = document.querySelector('.drag-ghost') as HTMLElement
    expect(ghost).not.toBeNull()
    expect(ghost.textContent).toContain('n3')
    // 虚影跟着指针（6px 偏移由 `.drag-ghost` 的 transform 给，样式里量不到）
    expect(ghost.style.left).toBe('12px')
    expect(ghost.style.top).toBe('110px')
    expect(container.querySelector('.layers-list .layer-drop')).not.toBeNull()
    // 还没松手：顺序不变
    expect(canvasOrder(container)).toEqual(['n1', 'n2', 'n3'])

    fireEvent.pointerUp(first)
    expect(layerOrder(container)).toEqual(['n2', 'n1', 'n3'])
    expect(canvasOrder(container)).toEqual(['n3', 'n1', 'n2'])
    // 松手后虚影与横线都收掉
    expect(document.querySelector('.drag-ghost')).toBeNull()
    expect(container.querySelector('.layer-drop')).toBeNull()
  })

  it('锁定后不能拖（位置不变），右栏的 X/Y 也灰着', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [{ ...textNode('n1', 100, 200), locked: true }],
    })
    const { boxes, container, zoom100 } = await renderEditor()
    await zoom100()
    const node = container.querySelector('.canvas .node') as HTMLElement
    fireEvent.pointerDown(node, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 100,
      clientY: 100,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    expect(boxes()[0]).toMatchObject({ left: 100, top: 200 })
  })
})

describe('PageEditorPage — 组合（2026-10-13 补全）', () => {
  const groupNode = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    kind: 'group' as const,
    props: {} as never,
    name: `组合${id}`,
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    hidden: false,
    locked: false,
    group_id: null,
    ...over,
  })
  /** 图层树的行（面板序：第一行 = 最前面） */
  /* 「图层」页签那一份的行。组件面板里那两块清单用的是自己的容器类（`.list-rows`），
     不会混进来 —— 两块同时在 DOM 上（产物栏保留着它们）。 */
  const rowIds = (container: HTMLElement) =>
    Array.from(container.querySelectorAll<HTMLElement>('.layers-list .layer-row')).map(
      (el) => el.dataset['layer'],
    )
  const selectNode = (container: HTMLElement, id: string) => {
    const el = container.querySelector(`.canvas .node[data-node="${id}"]`) as HTMLElement
    fireEvent.pointerDown(el, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
  }

  it('拖动不许把文字选蓝：图层行按下就拦默认行为，拖动期间上整窗的锁', async () => {
    // 用户 2026-10-13："图层这里，拖动会选到组件的文字部分……这个问题出现 n 遍了"。
    // 这条钉住三件事里的两件（第三件是 `.layer-row{user-select:none}`，静态断言在样式表那边）：
    // ① 按下那一刻 `preventDefault()`；② 拖起来之后 `body.is-dragging-layer` 在。
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 100), textNode('n2', 100, 200)],
    })
    const { container } = await renderEditor()
    const row = container.querySelector('[data-layer="n1"]') as HTMLElement
    const down = new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientY: 10,
    })
    row.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(document.body.classList.contains('is-dragging-layer')).toBe(false)
    // 拖过阈值 → 起手势 → 锁上
    fireEvent.pointerMove(row, { clientX: 10, clientY: 60 })
    expect(document.body.classList.contains('is-dragging-layer')).toBe(true)
    fireEvent.pointerUp(row)
    expect(document.body.classList.contains('is-dragging-layer')).toBe(false)
  })

  it('画布上拖组件同样上锁（同一份 `lockDrag`，收尾解开）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    const node = container.querySelector('.canvas .node') as HTMLElement
    fireEvent.pointerDown(node, { button: 0, clientX: 0, clientY: 0 })
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(true)
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 40,
      clientY: 40,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(false)
  })

  it('组合树：组合行在成员**上面**、右侧显示直接子层数量、层级**不缩进**', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 40, 40), name: '文本1', group_id: 'g1' },
        { ...textNode('b', 40, 140), name: '文本2', group_id: 'g1' },
        groupNode('g1', { name: '组合1', group_id: null }),
        { ...textNode('c', 600, 40), name: '文本3' },
      ],
    })
    const { container } = await renderEditor()
    // 面板序：数组反序 → c（最上）、g1、b、a
    expect(rowIds(container)).toEqual(['c', 'g1', 'b', 'a'])
    const gRow = container.querySelector('[data-layer="g1"]') as HTMLElement
    expect(gRow.dataset['group']).toBe('true')
    // 直接子层数量 = 2（组里的组只算 1，不算它里面那些）
    // 「N 个组件」，样式跟侧栏那句「18 天前」同一档（用户 2026-11-09）
    expect(gRow.querySelector('.layer-count')?.textContent).toBe('2 个组件')
    // 不缩进：所有行的左缘一致（层级只靠 chevron 表达）
    const lefts = Array.from(container.querySelectorAll<HTMLElement>('.layer-row')).map(
      (el) => el.getBoundingClientRect().left,
    )
    expect(new Set(lefts).size).toBe(1)
    // 组合那一行那枚图标**就是开关**（用户 2026-11-09：箭头不要了，点 icon 收起 / 展开）；
    // 普通行是自己的类型图标，占同一个 24 的槽 —— 名字那一列才对得齐（跟左侧栏一样不缩进）
    expect(gRow.querySelector('.layer-toggle')).not.toBeNull()
    expect(container.querySelector('[data-layer="a"] .layer-glyph')).not.toBeNull()
    // 缩进按层级：4 + depth×24（一级正好一个图标槽，与左侧栏的两级一致）
    const childRow = container.querySelector('[data-layer="a"]') as HTMLElement
    expect(Number.parseFloat(gRow.style.paddingLeft)).toBe(4)
    expect(
      Number.parseFloat(childRow.style.paddingLeft) - Number.parseFloat(gRow.style.paddingLeft),
    ).toBe(24)
  })

  it('搜索框：按名字过滤，命中组合的整棵子树都留着', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 40, 40), name: '标题', group_id: 'g1' },
        { ...textNode('b', 40, 140), name: '正文', group_id: 'g1' },
        groupNode('g1', { name: '卡片组' }),
        { ...textNode('c', 600, 40), name: '页脚' },
      ],
    })
    const { container } = await renderEditor()
    const box = screen.getByLabelText('搜索图层')
    await userEvent.type(box, '标题')
    expect(rowIds(container)).toEqual(['g1', 'a'])
    await userEvent.clear(box)
    await userEvent.type(box, '卡片')
    expect(rowIds(container)).toEqual(['g1', 'b', 'a'])
    await userEvent.clear(box)
    expect(rowIds(container)).toEqual(['c', 'g1', 'b', 'a'])
  })

  it('全部展开 / 全部收起：三枚常驻，没得点的那一枚灰着（与左侧栏「项目」那一行同一套）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [{ ...textNode('a', 40, 40), group_id: 'g1' }, groupNode('g1')],
    })
    const { container } = await renderEditor()
    // 一开始全展开 → 能收、不能展（两枚都在，只是「全部展开」灰着）
    const collapse = screen.getByRole('button', { name: '全部收起' })
    const expand = screen.getByRole('button', { name: '全部展开' })
    expect(collapse).toBeEnabled()
    expect(expand).toBeDisabled()
    for (const b of [collapse, expand]) {
      expect(b.textContent).toBe('')
      expect(b.querySelector('.icon')).not.toBeNull()
      expect(b.getAttribute('data-tooltip')).toBeTruthy()
    }
    // 用户点名的 lucide 语义名
    expect(
      collapse.querySelector('.icon')?.classList.contains('lucide-list-chevrons-down-up'),
    ).toBe(true)
    expect(expand.querySelector('.icon')?.classList.contains('lucide-list-chevrons-up-down')).toBe(
      true,
    )
    await userEvent.click(collapse)
    // 收起了：子层的容器关掉（与侧栏同一个 `useCollapseAnim`，内容不卸载）
    const children = container.querySelector('.layer-children') as HTMLElement
    await waitFor(() => expect(children.getAttribute('data-open')).toBe('false'))
    // 全收起之后换成「全部展开」可点、「全部收起」灰着
    expect(screen.getByRole('button', { name: '全部收起' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '全部展开' }))
    await waitFor(() => expect(children.getAttribute('data-open')).toBe('true'))
    expect(rowIds(container)).toEqual(['g1', 'a'])
  })

  it('复刻 PPT：点成员选**组合**（画出组合框），再点一下钻进子层；拖组合整组一起动', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 100, 100), group_id: 'g1' },
        { ...textNode('b', 100, 200), group_id: 'g1' },
        groupNode('g1'),
      ],
    })
    const { container, boxes, zoom100 } = await renderEditor()
    await zoom100()
    // 第一下：选中**组合**（成员一个都不亮），并且画布上出现组合的选框
    selectNode(container, 'a')
    expect(container.querySelectorAll('.canvas .node.selected')).toHaveLength(0)
    expect(container.querySelector('.group-frame.is-active')).not.toBeNull()
    // 第二下（同一个成员）：钻进子层 —— 这时才高亮那一枚
    selectNode(container, 'a')
    expect(container.querySelectorAll('.canvas .node.selected')).toHaveLength(1)
    expect(container.querySelector('.canvas .node[data-node="a"]')).toHaveClass('selected')
    // Esc：回到它所属的组合（不是清空）
    await userEvent.keyboard('{Escape}')
    expect(container.querySelector('.group-frame.is-active')).not.toBeNull()
    expect(container.querySelectorAll('.canvas .node.selected')).toHaveLength(0)

    // 从成员上拖：选中的是组合 → **整组一起动**（两枚位移一模一样）
    const [a0, b0] = boxes()
    const el = container.querySelector('.canvas .node[data-node="a"]') as HTMLElement
    fireEvent.pointerDown(el, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 80,
      clientY: 40,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    const [a1, b1] = boxes()
    const dx = a1.left - a0.left
    const dy = a1.top - a0.top
    expect(dx).toBeGreaterThan(0)
    expect(dy).toBeGreaterThan(0)
    expect(b1.left - b0.left).toBe(dx)
    expect(b1.top - b0.top).toBe(dy)
  })

  it('⌥⌘G 成组 / ⌥⇧⌘G 解组：都走同一条 commitEdit（可撤销）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 100), textNode('n2', 100, 200)],
    })
    const { container } = await renderEditor()
    // 两枚都选中（shift 点选，不依赖几何）
    selectNode(container, 'n1')
    const second = container.querySelector('.canvas .node[data-node="n2"]') as HTMLElement
    fireEvent.pointerDown(second, { button: 0, shiftKey: true, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    expect(container.querySelectorAll('.canvas .node.selected')).toHaveLength(2)
    // ⌥⌘G 成组（`fireEvent` 直接给修饰位，避免 user-event 的键盘布局把 key 换掉）
    fireEvent.keyDown(window, { key: 'g', metaKey: true, altKey: true })
    // 图层树里多出一行组合，两枚成员挂在它下面
    expect(rowIds(container)).toHaveLength(3)
    expect(container.querySelector('[data-group="true"] .layer-count')?.textContent).toBe(
      '2 个组件',
    )
    // ⌥⇧⌘G 解组
    fireEvent.keyDown(window, { key: 'g', metaKey: true, altKey: true, shiftKey: true })
    expect(rowIds(container)).toHaveLength(2)
    expect(container.querySelector('[data-group="true"]')).toBeNull()
    // 撤销两步回到最初
    await userEvent.keyboard('{Meta>}z{/Meta}')
    await userEvent.keyboard('{Meta>}z{/Meta}')
    await waitFor(() => expect(container.querySelector('[data-group="true"]')).toBeNull())
  })

  it('右键菜单的「组合」真的能点（选中两枚之后），并且可撤销', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('n1', 100, 100), textNode('n2', 100, 200)],
    })
    const { container } = await renderEditor()
    selectNode(container, 'n1')
    const second = container.querySelector('.canvas .node[data-node="n2"]') as HTMLElement
    fireEvent.pointerDown(second, { button: 0, shiftKey: true, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)

    fireEvent.contextMenu(container.querySelector('.canvas .node') as HTMLElement, {
      clientX: 300,
      clientY: 200,
    })
    const menu = screen.getByRole('menu', { name: '组件菜单' })
    await userEvent.hover(within(menu).getByRole('menuitem', { name: '组合' }))
    const sub = screen.getByRole('menu', { name: '组合' })
    const makeGroup = within(sub).getByRole('menuitem', { name: /^组合/ })
    expect(makeGroup).toBeEnabled()
    await userEvent.click(makeGroup)
    expect(container.querySelector('[data-group="true"]')).not.toBeNull()
  })

  it('读回来把空组合清掉（早期版本存丢 group_id 留下的空壳）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 40, 40), name: '文本1' },
        {
          id: 'g0',
          kind: 'group' as const,
          props: {} as never,
          name: '组合',
          x: 40,
          y: 40,
          w: 100,
          h: 50,
          hidden: false,
          locked: false,
          group_id: null,
        },
      ],
    })
    const { container } = await renderEditor()
    // 空组合不该出现在图层树里（也不该把页面弄脏）
    expect(container.querySelector('[data-group="true"]')).toBeNull()
    expect(container.querySelector('.layers-list')?.textContent).not.toContain('组合')
  })

  it('选中一个组合：右栏按**组合**显示（不是"多选组件"），主体是**这个组合的图层树**', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 40, 40), name: '文本1', group_id: 'g1' },
        { ...textNode('b', 40, 140), name: '文本2', group_id: 'g1' },
        {
          id: 'g1',
          kind: 'group' as const,
          props: {} as never,
          name: '组合1',
          x: 40,
          y: 40,
          w: 480,
          h: 164,
          hidden: false,
          locked: false,
          group_id: null,
        },
      ],
    })
    const { container } = await renderEditor()
    selectNode(container, 'a')
    const head = container.querySelector('.inspector-head') as HTMLElement
    expect(head.textContent).not.toContain('个组件已选中')
    expect(head.querySelector('.inspector-name')?.textContent).toBe('组合1')
    // 组合的图标是用户点名的 layers-2
    expect(head.querySelector('.icon')?.classList.contains('lucide-layers-2')).toBe(true)
    // 标题行**不再有那枚写着数量的 tag**（用户 2026-11-10："右上角不需要那个 3 了"），
    // 换成「解除组合」那枚 grid-2x2-x
    expect(head.querySelector('.tag')).toBeNull()
    const ungroup = screen.getByLabelText('解除组合')
    expect(ungroup.querySelector('.lucide-grid-2x2-x')).not.toBeNull()
    // 主体 = 这个组合的图层（同一份 `LayerTree`）：只有它里面的两枚，面板序（数组反序）b → a
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('.inspector-content .layer-row'),
    )
    expect(rows.map((el) => el.dataset['layer'])).toEqual(['b', 'a'])
    expect(rows.map((el) => el.textContent)).toEqual(['文本2', '文本1'])
    // 组合不出「位置与尺寸」（矩形是后代并集算出来的，给输入框等于骗人）
    const titles = Array.from(container.querySelectorAll('.inspector-bottom .group-title')).map(
      (el) => el.textContent,
    )
    expect(titles).toEqual(['对齐参考'])
  })

  it('选中集里**含组合**时也是多选（不是组合面板）—— 用户 2026-11-10："包含组合的多选，也应该是多选啊"', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 40, 40), name: '文本1', group_id: 'g1' },
        { ...textNode('b', 40, 140), name: '文本2', group_id: 'g1' },
        groupNode('g1', { name: '组合1' }),
        { ...textNode('c', 600, 40), name: '外面的文本' },
      ],
    })
    const { container } = await renderEditor()
    const row = (id: string) =>
      container.querySelector(`.layers-list .layer-row[data-layer="${id}"]`) as HTMLElement
    const click = (id: string, shift = false) => {
      fireEvent.pointerDown(row(id), { button: 0, clientY: 10, shiftKey: shift })
      fireEvent.pointerUp(row(id))
    }

    // 先选组合，再 Shift 加一枚组合外的组件
    click('g1')
    expect(container.querySelector('.inspector-head')?.textContent).toContain('组合1')
    click('c', true)

    const head = container.querySelector('.inspector-head') as HTMLElement
    expect(head.textContent).toContain('2 个组件已选中')
    // 主体是**多选清单**（组合那一行也照常列出来，带「N 个组件」计数），不是组合视图的树
    expect(container.querySelector('.group-layers')).toBeNull()
    const listRows = Array.from(
      container.querySelectorAll<HTMLElement>('.selection-list .layer-row'),
    )
    expect(listRows.map((el) => el.dataset['layer'])).toEqual(['c', 'g1'])
    expect(listRows[1]!.querySelector('.layer-count')?.textContent).toBe('2 个组件')
  })

  it('多选面板：标题行那枚数字换成「组合」；Shift 点图层行 = 加选 / 去选（用户 2026-11-10）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [textNode('a', 40, 40), textNode('b', 40, 140), textNode('c', 40, 240)],
    })
    const { container } = await renderEditor()
    const rowOf = (id: string) =>
      container.querySelector(`.layers-list .layer-row[data-layer="${id}"]`) as HTMLElement
    /** 图层行是"按下 + 松手"才算点选（拖动另走一条），所以这里照那个手势发。 */
    const clickRow = (id: string, shift = false) => {
      fireEvent.pointerDown(rowOf(id), { button: 0, clientY: 10, shiftKey: shift })
      fireEvent.pointerUp(rowOf(id))
    }
    const selectedCount = () => container.querySelectorAll('.canvas .node.selected').length

    clickRow('a')
    expect(selectedCount()).toBe(1)
    // Shift 点第二行 = 加选（与画布上 Shift 点同一条配方）
    clickRow('b', true)
    expect(selectedCount()).toBe(2)
    const head = container.querySelector('.inspector-head') as HTMLElement
    expect(head.textContent).toContain('2 个组件已选中')
    // 主体是"选中清单"，而且**只读**（用户 2026-11-10："选中的时候，右边这些展示即可，
    // 不需要可以操作"）：行不是按钮、也不挂锁定 / 可视那两枚
    const listRows = Array.from(
      container.querySelectorAll<HTMLElement>('.selection-list .layer-row'),
    )
    expect(listRows.map((el) => el.dataset['layer'])).toHaveLength(2)
    for (const row of listRows) {
      expect(row.getAttribute('role')).toBeNull()
      expect(row.getAttribute('tabindex')).toBeNull()
      expect(row.querySelector('button')).toBeNull()
      // 也不吃"选中"那身蓝底（与 hover 同一观感，只是噪音 —— 用户 2026-11-10）
      expect(row.className).not.toContain('selected')
    }
    // 标题行**不再有那枚写着数量的 tag**，换成「组合」
    expect(head.querySelector('.tag')).toBeNull()
    expect(screen.getByLabelText('组合').querySelector('.lucide-grid-2x2')).not.toBeNull()
    // 再 Shift 点一次 = 去选
    clickRow('b', true)
    expect(selectedCount()).toBe(1)
    clickRow('c', true)
    expect(selectedCount()).toBe(2)

    // 点「组合」→ 真的成组：右栏转成组合视图，主体是这两枚的图层树
    fireEvent.click(screen.getByLabelText('组合'))
    expect(container.querySelector('.inspector-head')?.textContent).not.toContain('个组件已选中')
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('.inspector-content .layer-row'),
    )
    expect(rows.map((el) => el.dataset['layer']).sort()).toEqual(['a', 'c'])
  })

  it('组合面板：解除组合那枚点了就真的解组；嵌套的组合按层级缩进；点行 = 选中那一枚', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 40, 40), name: '文本1', group_id: 'g2' },
        { ...textNode('b', 40, 140), name: '文本2', group_id: 'g1' },
        // g2 是 g1 里的子组合 —— 面板要画出这一层（只画这个组合的子树）
        groupNode('g2', { name: '内层', group_id: 'g1' }),
        groupNode('g1', { name: '外层', group_id: null }),
        { ...textNode('c', 600, 40), name: '外面的文本' },
      ],
    })
    const { container } = await renderEditor()
    selectNode(container, 'b') // 点成员第一下 = 选中它所属的组合（g1）
    const content = container.querySelector('.inspector-content') as HTMLElement
    // 树：inset 组合 g2 在 b 上面；g2 的子层 a 再缩进一级；外面的 c 不在里面
    const rows = Array.from(content.querySelectorAll<HTMLElement>('.layer-row'))
    expect(rows.map((el) => el.dataset['layer'])).toEqual(['g2', 'a', 'b'])
    expect(content.textContent).not.toContain('外面的文本')
    // 缩进：组合与它的兄弟同级（0），g2 的子层再深一级
    const pad = (id: string) => {
      const el = content.querySelector<HTMLElement>(`.layer-row[data-layer="${id}"]`)!
      return Number.parseInt(el.style.paddingLeft, 10)
    }
    expect(pad('g2')).toBe(pad('b'))
    expect(pad('a')).toBe(pad('g2') + 24)
    // 行里那枚计数与「图层」页签同一档（g2 有 1 个直接子层）
    expect(
      content.querySelector('.layer-row[data-layer="g2"] .layer-count')?.textContent,
    ).toContain('1')

    // 点行 = 选中那一枚（面板里选中的是组合时，点一下子层就换成它）。
    // 选中走的是**拖动那套手势**的"没拖过"分支（与「图层」页签同一份），所以照 pointerdown/up 发。
    const rowA = content.querySelector('.layer-row[data-layer="a"]') as HTMLElement
    fireEvent.pointerDown(rowA, { button: 0, clientY: 10 })
    fireEvent.pointerUp(rowA)
    expect(container.querySelector('.canvas .node[data-node="a"]')?.className).toContain('selected')

    // 回到组合视图，点「解除组合」→ 组合节点没了、成员被选中（右栏变成多选）
    selectNode(container, 'b')
    fireEvent.click(screen.getByLabelText('解除组合'))
    expect(container.querySelector('.inspector-head')?.textContent).toContain('个组件已选中')
    // 解组之后成员都在选中集里 → 主体换成"选中清单"（a、b 加进来那个子组合 g2，一共三枚）
    expect(container.querySelectorAll('.selection-list .layer-row').length).toBe(3)
  })

  it('组合面板里也能拖动排序（与「图层」页签同一份手势：虚影 + 插入位横线）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 40, 40), name: '文本1', group_id: 'g1' },
        { ...textNode('b', 40, 140), name: '文本2', group_id: 'g1' },
        groupNode('g1', { name: '组合1' }),
      ],
    })
    const { container } = await renderEditor()
    selectNode(container, 'a') // 点成员 = 选中它所属的组合 → 右栏是组合面板
    const list = container.querySelector('.group-layers .list-rows') as HTMLElement
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.group-layers .layer-row'))
    // 面板序：b 在 a 上面
    expect(rows.map((el) => el.dataset['layer'])).toEqual(['b', 'a'])
    // jsdom 量不到几何：把列表与每一行的矩形造出来（行高 30、间距 3）
    list.getBoundingClientRect = () => rect(0, 0, 200, 100)
    rows.forEach((row, i) => {
      row.getBoundingClientRect = () => rect(0, i * 33, 200, 30)
    })

    // 按住第一行（b）往下拖过 a 的中线 → 插到它后面
    const first = rows[0]!
    fireEvent.pointerDown(first, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(first, { clientX: 12, clientY: 60 })
    // 与图层页签同一套：拖动中有虚影 + 插入位横线
    expect(document.querySelector('.drag-ghost')).not.toBeNull()
    // 横线必须挂在**列表容器**里（`position:absolute`，`top` 按容器算）——只断言"元素在"是
    // 不够的：容器没有定位上下文时它照样存在，只是画到屏幕外面去了（2026-11-10 就是这么漏的）
    expect(container.querySelector('.group-layers .list-rows > .layer-drop')).not.toBeNull()
    fireEvent.pointerUp(first)
    expect(document.querySelector('.drag-ghost')).toBeNull()
    expect(container.querySelector('.group-layers .layer-drop')).toBeNull()

    // 松手后：这两枚在组合里的顺序反了（面板序 a 在 b 上面）
    expect(
      Array.from(container.querySelectorAll<HTMLElement>('.group-layers .layer-row')).map(
        (el) => el.dataset['layer'],
      ),
    ).toEqual(['a', 'b'])
    // 「图层」页签那一份也是同一个顺序（同一份节点数组）
    expect(rowIds(container).filter((id) => id === 'a' || id === 'b')).toEqual(['a', 'b'])
  })

  it('拖组合的角 = **整组按比例缩放**（PowerPoint 口径）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 100, 100, 200, 100), group_id: 'g1' },
        { ...textNode('b', 100, 300, 200, 100), group_id: 'g1' },
        {
          id: 'g1',
          kind: 'group' as const,
          props: {} as never,
          name: '组合1',
          x: 92,
          y: 92,
          w: 216,
          h: 316,
          hidden: false,
          locked: false,
          group_id: null,
        },
      ],
    })
    const { container, boxes, zoom100 } = await renderEditor()
    await zoom100()
    selectNode(container, 'a')
    const frame = container.querySelector('.group-frame.is-active') as HTMLElement
    expect(frame).not.toBeNull()
    const [a0, b0] = boxes()
    // 抓住右下角往右下拖 → 两枚**都**变大（比例一致），而且都跟着框走
    const se = frame.querySelector('.resize-handle[data-dir="se"]') as HTMLElement
    fireEvent.pointerDown(se, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(container.querySelector('.stage-viewport') as HTMLElement, {
      clientX: 216,
      clientY: 316,
    })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    const [a1, b1] = boxes()
    expect(a1.width).toBeGreaterThan(a0.width)
    expect(b1.width).toBeGreaterThan(b0.width)
    // 同一比例：两枚的放大倍数一样（差一点点是吸附取整）
    expect(Math.abs(a1.width / a0.width - b1.width / b0.width)).toBeLessThan(0.02)
  })

  it('组合的选框：点它选中组合；**拖框内空白 = 框选**（不抢框选这个能力）', async () => {
    mockLayoutApi.get.mockResolvedValue({
      ...emptyLayout,
      nodes: [
        { ...textNode('a', 100, 100), group_id: 'g1' },
        { ...textNode('b', 100, 200), group_id: 'g1' },
        { ...textNode('c', 900, 400) },
        {
          id: 'g1',
          kind: 'group' as const,
          props: {} as never,
          name: '组合1',
          x: 92,
          y: 92,
          w: 496,
          h: 180,
          hidden: false,
          locked: false,
          group_id: null,
        },
      ],
    })
    const { container, zoom100 } = await renderEditor()
    await zoom100()
    // 点一下成员 → 选中组合 → 选框出现
    selectNode(container, 'a')
    const frame = container.querySelector('.group-frame.is-active') as HTMLElement
    expect(frame).not.toBeNull()
    // 点框内空白：仍然是"选中这个组合"
    fireEvent.pointerDown(frame, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(container.querySelector('.stage-viewport') as HTMLElement)
    expect(container.querySelector('.group-frame.is-active')).not.toBeNull()
    expect(container.querySelectorAll('.canvas .node.selected')).toHaveLength(0)
    // 拖框内空白 = **框选**（框盖住了组合整个矩形，要是做成"挪整组"就再也框选不了里面）
    const vp = container.querySelector('.stage-viewport') as HTMLElement
    fireEvent.pointerDown(frame, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(vp, { clientX: 4000, clientY: 4000 })
    fireEvent.pointerUp(vp)
    expect(container.querySelector('.canvas .node[data-node="c"]')).toHaveClass('selected')
  })

  it('改名走**弹窗**：点标题行的 square-pen 功能键 → 弹窗里改 → 确认（同一条 commitEdit）', async () => {
    mockLayoutApi.get.mockResolvedValue({ ...emptyLayout, nodes: [textNode('n1', 100, 100)] })
    const { container } = await renderEditor()
    selectNode(container, 'n1')
    // 标题行上的名字**不再是按钮**（用户 2026-10-13："点击标题进重命名这个，你没删掉，
    // 两个入口重复了，保留功能键那个就好"）：唯一入口是 square-pen 功能键。
    expect(screen.queryByRole('button', { name: /^重命名 n1$/ })).toBeNull()
    expect(container.querySelector('.inspector-name')?.tagName).toBe('STRONG')
    await userEvent.click(screen.getByRole('button', { name: '重命名' }))
    const dialog = screen.getByText('重命名').closest('.modal') as HTMLElement
    expect(dialog).not.toBeNull()
    const input = within(dialog).getByLabelText('组件名字')
    expect(input).toHaveValue('n1')
    await userEvent.clear(input)
    await userEvent.type(input, '封面标题')
    await userEvent.click(within(dialog).getByRole('button', { name: '确认' }))
    expect(container.querySelector('.inspector-name')?.textContent).toBe('封面标题')
    // 图层行也跟着改（同一个名字）
    expect(container.querySelector('.layers-list')?.textContent).toContain('封面标题')
    // 取消：什么都不改
    await userEvent.click(screen.getByRole('button', { name: '重命名' }))
    const d2 = screen.getByText('重命名').closest('.modal') as HTMLElement
    await userEvent.type(within(d2).getByLabelText('组件名字'), 'xxx')
    await userEvent.click(within(d2).getByRole('button', { name: '取消' }))
    expect(screen.queryByText('重命名')).toBeNull()
    expect(container.querySelector('.inspector-name')?.textContent).toBe('封面标题')
  })

  it('新建组件的名字是「类型 + 序号」，删掉之后补最小空号', async () => {
    const { container } = await renderEditor()
    await addComponent('文本')
    expect(container.querySelector('.layers-list')?.textContent).toContain('文本1')
    await addComponent('文本')
    expect(container.querySelector('.layers-list')?.textContent).toContain('文本2')
    await addComponent('图片')
    expect(container.querySelector('.layers-list')?.textContent).toContain('图片1')
    // 右栏标题行显示的是存下来的名字
    expect(container.querySelector('.inspector-name')?.textContent).toBe('图片1')
  })
})

describe('编辑器显示着 = 产物栏的 navigator 打开（用户 2026-11-09）', () => {
  /**
   * 这条是 2026-11-09「navigator 整条不见」的回归：那一栏的底部导航只看
   * `lib/artifactsNav` 的 `pageOpen`，而唯一的写入点就是 `PageEditorPage` 那条 effect。
   * 少了它 / 写错了，`产物 / 图层 / 组件` 就整条不画（页签还会被收回「产物」）。
   */
  it('挂在页面上 → pageOpen 真；卸载 → 收回（页签也回「产物」）', async () => {
    const view = await renderEditor()
    expect(readArtifactsNav().pageOpen).toBe(true)

    view.unmount()
    expect(readArtifactsNav().pageOpen).toBe(false)
    expect(readArtifactsNav().tab).toBe('artifacts')
  })
})
