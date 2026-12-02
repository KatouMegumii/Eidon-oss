import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createTestQueryClient,
  renderWithQuery,
  seedQuery,
} from '../../test/renderWithQuery.testkit'
import { queryKeys } from '../../lib/queryKeys'
import { pageApi, type CanvasPage } from '../../lib/pageApi'
import { PANEL_WIDTH_MAX, PANEL_WIDTH_MIN } from '../../lib/shellLayout'
import { ArtifactsPane } from './ArtifactsPane'
import {
  registerChatSplitCollapse,
  resetArtifactsNav,
  setArtifactsTab,
  setCanvasPageOpen,
} from '../../lib/artifactsNav'
import { resetCanvasPreview, setCanvasPreview } from '../../lib/canvasPreview'
import { useArtifactsPanel } from './useArtifactsPanel'

/**
 * 右侧「产物」栏（用户 2026-11-06）。
 *
 * 口径来自外壳提案：**产物 = 当前项目的页面**。
 * 这里钉四件事：列出页面 / 点一行进页面编辑器 / 三种空态 / 与左侧栏同一档宽度。
 */

const pages: CanvasPage[] = [
  {
    id: 'g1',
    project_id: 'p1',
    name: '门店经营总览',
    created_at: '2026-10-01 10:00:00',
    updated_at: '2026-10-01 10:00:00',
  },
  {
    id: 'g2',
    project_id: 'p1',
    name: '区域对比',
    created_at: '2026-10-02 10:00:00',
    updated_at: '2026-10-02 10:00:00',
  },
]

/** 把当前地址写在 DOM 上 —— 断言"真的跳了"，而不是"调了某个函数"。 */
function PathProbe() {
  const loc = useLocation()
  return <div data-testid="path">{loc.pathname}</div>
}

function renderPane({
  open = true,
  projectId = 'p1' as string | null,
  onWidthChange = () => {},
  onClose = () => {},
  seed = pages,
  path = '/projects/p1',
}: {
  open?: boolean
  projectId?: string | null
  onWidthChange?: (next: number) => void
  onClose?: () => void
  seed?: CanvasPage[]
  /** 当前所在地址：决定点一行是"整屏进编辑器"还是"在对话里三栏打开"。 */
  path?: string
} = {}) {
  const client = seedQuery(createTestQueryClient(), queryKeys.projectPages('p1'), seed)
  const { container } = renderWithQuery(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <ArtifactsPane
                open={open}
                width={280}
                onWidthChange={onWidthChange}
                onClose={onClose}
                projectId={projectId}
              />
              <PathProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
    { client },
  )
  return { container }
}

beforeEach(() => {
  document.body.innerHTML = ''
  resetArtifactsNav()
  resetCanvasPreview()
})

describe('产物栏 · 列表', () => {
  it('列出当前项目的页面（名字 + 数量），一个数据集都不算', () => {
    const { container } = renderPane()

    expect(screen.getByText('产物')).toBeInTheDocument()
    // 栏头那枚类型图标：`package`（对话栏是 message-square、编辑器栏是 layout-dashboard）
    expect(container.querySelector('.ws-artifacts__title-icon.lucide-package')).not.toBeNull()
    // 计数在**面板自己那一行**、写成「N 个页面」（用户 2026-11-09，与图层「N 个图层」同一套）
    expect(screen.getByText('2 个页面')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /门店经营总览/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /区域对比/ })).toBeInTheDocument()
  })

  it('点一行 = 进那个页面的编辑器', async () => {
    renderPane()

    await userEvent.click(screen.getByRole('button', { name: /区域对比/ }))

    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe(
        '/projects/p1/canvas/g2',
      ),
    )
  })

  it('在会话里点一行：不离开对话 —— 地址换成「对话 + 页面」三栏', async () => {
    renderPane({ path: '/chat/s1' })

    await userEvent.click(screen.getByRole('button', { name: /区域对比/ }))

    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe(
        '/chat/s1/canvas/p1/g2',
      ),
    )
  })

  it('不在会话里（数据集 / 设置）：照旧整屏进页面编辑器', async () => {
    renderPane({ path: '/datasets' })

    await userEvent.click(screen.getByRole('button', { name: /区域对比/ }))

    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe(
        '/projects/p1/canvas/g2',
      ),
    )
  })

  it('项目里还没有页面：说清是这个项目没有', () => {
    renderPane({ seed: [] })

    expect(screen.getByText('这个项目还没有页面')).toBeInTheDocument()
  })

  it('收起时：分隔条不渲染，aside 留在文档里但宽度归 0（动画要它活着）', () => {
    const { container } = renderPane({ open: false })
    const aside = container.querySelector<HTMLElement>('.ws-artifacts')!

    // 与左侧栏同一套动画：元素不卸载，宽度被动画到 0、内容由 overflow 裁掉
    expect(aside.getAttribute('aria-hidden')).toBe('true')
    expect(aside.style.width).toBe('0px')
    expect(container.querySelector('[data-splitter]')).toBeNull()
  })

  it('展开时 aside 的宽度由动画 hook 写在行内（与左侧栏同一个 hook）', () => {
    const { container } = renderPane({ open: true })
    const aside = container.querySelector<HTMLElement>('.ws-artifacts')!

    expect(aside.getAttribute('aria-hidden')).toBe('false')
    expect(aside.style.width).toBe('280px')
  })
})

describe('产物行：与左侧栏同一套 + 选中态 + 行末 ⋯（用户 2026-11-09）', () => {
  it('打开着的那一页**亮着**（别的行不亮）', () => {
    // 亮着 = 地址指向它 **且编辑器真的在显示**（`PageEditorPage` 上报 `pageOpen`）；
    // 所以这里先把那一档打开（真实运行时编辑器一定在）。
    setCanvasPageOpen(true)
    const { container } = renderPane({ path: '/projects/p1/canvas/g2' })
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.ws-artifacts__row'))
    // 面板序同数据：门店经营总览（g1）、区域对比（g2）
    expect(rows.map((r) => r.dataset['active'] ?? null)).toEqual([null, 'true'])
    expect(rows[1]!.classList.contains('ws-artifacts__row--active')).toBe(true)
    // 换一页 → 亮的那一行跟着换
    const other = renderPane({ path: '/chat/s1/canvas/p1/g1' })
    const rows2 = Array.from(other.container.querySelectorAll<HTMLElement>('.ws-artifacts__row'))
    expect(rows2.map((r) => r.dataset['active'] ?? null)).toEqual(['true', null])
  })

  it('编辑器让位（对话整屏 / 竖栏收起）时那一行**不再亮**（用户 2026-11-10）', () => {
    // 地址还指着 g2，但编辑器没显示 → 不亮（`pageOpen` 由 `PageEditorPage` 的 active 上报）
    const { container } = renderPane({ path: '/projects/p1/canvas/g2' })
    const rows = Array.from(container.querySelectorAll<HTMLElement>('.ws-artifacts__row'))
    expect(rows.map((r) => r.dataset['active'] ?? null)).toEqual([null, null])
    // 编辑器回来 → 又亮起（状态在模块级 store 里，用 act 包一下让 React 真的重渲染）
    act(() => setCanvasPageOpen(true))
    const shown = Array.from(container.querySelectorAll<HTMLElement>('.ws-artifacts__row'))
    expect(shown.map((r) => r.dataset['active'] ?? null)).toEqual([null, 'true'])
  })

  it('编辑器让位时点那一页 = 把编辑区收回来（不是"再点关闭"）', async () => {
    // 对话展开成整屏 → 编辑区让位（pageOpen=false）→ 那一行不亮；点它必须**重新打开**同一页
    // （地址不变，`location.key` 仍会变，四栏那条 effect 才会把对话收回去并播展开动画）。
    const { container } = renderPane({ path: '/chat/s1/canvas/p1/g2' })
    const row = Array.from(container.querySelectorAll<HTMLElement>('.ws-artifacts__row')).find(
      (r) => r.textContent?.includes('区域对比'),
    )!
    await userEvent.click(within(row).getByRole('button', { name: /区域对比/ }))
    expect(container.querySelector('[data-testid="path"]')!.textContent).toBe(
      '/chat/s1/canvas/p1/g2',
    )
  })

  it('关掉那一页时**先播完收起动画再跳**（用户 2026-11-10："取消选中的时候也没有动画"）', async () => {
    // 四栏那一屏把"播一趟收起"登记给产物栏；这里用一个假的句柄验收**顺序**：
    // 动画没走完之前地址不许变（否则组件卸载，屏幕上就是"啪"一下没了）。
    setCanvasPageOpen(true)
    let finishCollapse: (() => void) | null = null
    const collapse = vi.fn(() => new Promise<void>((resolve) => (finishCollapse = resolve)))
    registerChatSplitCollapse(collapse)

    const { container } = renderPane({ path: '/chat/s1/canvas/p1/g2' })
    const row = container.querySelector<HTMLElement>('.ws-artifacts__row--active')!
    await userEvent.click(within(row).getByRole('button', { name: /区域对比/ }))

    expect(collapse).toHaveBeenCalledTimes(1)
    // 收起还没走完：还留在那一页上
    expect(container.querySelector('[data-testid="path"]')!.textContent).toBe(
      '/chat/s1/canvas/p1/g2',
    )
    await act(async () => {
      finishCollapse?.()
    })
    expect(container.querySelector('[data-testid="path"]')!.textContent).toBe('/chat/s1')
  })

  it('再点一下开着的那一页 = 取消选中并关掉它（用户 2026-11-10）', async () => {
    setCanvasPageOpen(true)
    // ① 会话里：退回那段对话（四栏回到只有对话），页面不再打开
    const inChat = renderPane({ path: '/chat/s1/canvas/p1/g2' })
    const chatRow = inChat.container.querySelector<HTMLElement>('.ws-artifacts__row--active')!
    await userEvent.click(within(chatRow).getByRole('button', { name: /区域对比/ }))
    expect(inChat.container.querySelector('[data-testid="path"]')!.textContent).toBe('/chat/s1')

    // ② 不在会话里：回项目概览
    const inProject = renderPane({ path: '/projects/p1/canvas/g2' })
    const projectRow = inProject.container.querySelector<HTMLElement>('.ws-artifacts__row--active')!
    await userEvent.click(within(projectRow).getByRole('button', { name: /区域对比/ }))
    expect(inProject.container.querySelector('[data-testid="path"]')!.textContent).toBe(
      '/projects/p1',
    )
  })

  it('图标槽与名字的落点跟「图层」那一份同一列（用户 2026-11-09："间距明显不一样"）', () => {
    // 度量取的是图层行的同一套：行 padding-left `--sp-1`(4) → 图标槽 `--control-h-sm`(24) → gap 8
    // → 名字在行内 36；ul 两侧 `--sp-3`(12)，于是绝对位置 12+4+24+8 = 48 —— 与图层行逐像素同一列。
    const { container } = renderPane()
    const row = container.querySelector<HTMLElement>('.ws-artifacts__row')!
    const slot = row.querySelector<HTMLElement>('.ws-artifacts__icon')!
    // 图标包在**槽**里（不是裸 svg 贴着高亮左缘）
    expect(slot.tagName).toBe('SPAN')
    expect(slot.querySelector('svg')).not.toBeNull()
    expect(slot.getAttribute('aria-hidden')).toBeNull() // 无障碍名交给行本身
    expect(slot.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')

    const css = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const rule = (sel: string) => {
      const at = css.indexOf(`\n${sel}`)
      expect(at, `找不到规则：${sel}`).toBeGreaterThan(-1)
      return css.slice(at, css.indexOf('}', at) + 1)
    }
    expect(rule('.ws-artifacts__row {')).toContain('padding: 0 var(--sp-3) 0 var(--sp-1)')
    const glyph = rule('.ws-artifacts__icon {')
    expect(glyph).toContain('width: var(--control-h-sm)')
    expect(glyph).toContain('justify-content: center')
    // 与图层行（canvas 那份）同一个槽宽：两份对得上才不会一切页签就错位
    // 「N 个页面」与「N 个图层」同一档：主文字色（用户 2026-11-10："字体都变黑"）
    expect(rule('.ws-artifacts__count {')).toContain('color: var(--text-primary)')
    const canvasCss = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    )
    const layerAt = canvasCss.indexOf('\n.dash .layer-toggle {')
    expect(canvasCss.slice(layerAt, canvasCss.indexOf('}', layerAt) + 1)).toContain(
      'width: var(--control-h-sm)',
    )
  })

  it('行与行之间是 3px 缝（用户 2026-11-16：跟侧栏树、图层树同一个值）', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const rule = (source: string, sel: string) => {
      const at = source.indexOf(`\n${sel}`)
      expect(at, `找不到规则：${sel}`).toBeGreaterThan(-1)
      return source.slice(at, source.indexOf('}', at) + 1)
    }
    // 圆角高亮行挨着排会在四角留缺口（看着像间隔不对）：换成 3px 的缝。
    const list = rule(css, '.ws-artifacts__list {')
    expect(list).toContain('display: flex')
    expect(list).toContain('flex-direction: column')
    expect(list).toContain('gap: 3px')
    // 侧栏会话树与画布图层树都是 3px —— 三处同一个值，改一处这里就会对不上。
    expect(rule(css, '.ws-tree-pages__inner {')).toContain('gap: 3px')
    const canvasCss = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    )
    const layersAt = canvasCss.indexOf('.dash .left--pane .layers-list {')
    expect(layersAt).toBeGreaterThan(-1)
    expect(canvasCss.slice(layersAt, canvasCss.indexOf('}', layersAt) + 1)).toContain('gap: 3px')
  })

  it('行上**没有悬浮提示框**（用户 2026-11-10："不要那个悬浮提示框"）', () => {
    // 名字就在行里；`data-tooltip` 会在下面压出一个小白框盖住下一行。
    const { container } = renderPane()
    const row = container.querySelector<HTMLElement>('.ws-artifacts__row')!
    expect(row.hasAttribute('data-tooltip')).toBe(false)
    // 行末那枚 ⋯ 自己的提示要留着（icon only 的按钮靠它给名字），删的只是行上那个
    expect(row.querySelector('.ws-tree-row-btn')!.getAttribute('data-tooltip')).toBe('页面操作')
  })

  it('选中行 hover **不变灰**（合起来再声明一次底与字色）', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const at = css.indexOf('.ws-artifacts__row--active:hover')
    expect(at, '缺少 `--active:hover` 那条').toBeGreaterThan(-1)
    const rule = css.slice(at, css.indexOf('}', at) + 1)
    expect(rule).toContain('background: var(--sidebar-item-bg)')
    expect(rule).toContain('color: var(--sidebar-item-fg)')
    // 菜单开着时同理（同一组选择器里）
    expect(rule).toContain(".ws-artifacts__row--active[data-menu-open='true']")
    // hover / 菜单开着**仍然铺底**（用户 2026-11-10 澄清：要删的是提示框，不是 hover 底色）
    const hoverAt = css.indexOf('\n.ws-artifacts__row:hover {')
    expect(hoverAt, '缺少 hover 底色那条').toBeGreaterThan(-1)
    expect(css.slice(hoverAt, css.indexOf('}', hoverAt) + 1)).toContain(
      'background: var(--bg-neutral-fill)',
    )
  })

  it('行末那枚 ⋯ 在（hover 才展开；样式就是侧栏那枚 `.ws-tree-row-btn`，点它开菜单）', () => {
    const { container } = renderPane()
    const firstRow = container.querySelector('.ws-artifacts__row') as HTMLElement
    const more = within(firstRow).getByRole('button', { name: '页面操作' })
    expect(more.classList.contains('ws-tree-row-btn')).toBe(true)
    expect(more).toBeEnabled()
    expect(more).toHaveAttribute('aria-haspopup', 'menu')

    const css = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const rule = (sel: string) => {
      const at = css.indexOf(`\n${sel}`)
      expect(at, `找不到规则：${sel}`).toBeGreaterThan(-1)
      return css.slice(at, css.indexOf('}', at) + 1)
    }
    // 行 hover（或菜单开着）→ 从 0 宽展开成与侧栏同宽（28），不做出现动画
    const revealAt = css.indexOf('.ws-artifacts__row:hover .ws-tree-row-btn')
    expect(revealAt).toBeGreaterThan(-1)
    const reveal = css.slice(revealAt, css.indexOf('}', revealAt) + 1)
    expect(reveal).toContain('width: var(--control-h-md)')
    expect(reveal).toContain('opacity: 1')
    expect(reveal).toContain(".ws-artifacts__row[data-menu-open='true'] .ws-tree-row-btn")
    // 时间让位（= 侧栏那句「18 天前」）
    expect(rule('.ws-artifacts__row:hover .ws-artifacts__meta {')).toContain('display: none')
    // 行：行高 30 / 正文 14 / 圆角 r-md（侧栏那些行同一套）
    const rowRule = rule('.ws-artifacts__row {')
    expect(rowRule).toContain('min-height: var(--row-h-sm)')
    expect(rowRule).toContain('font-size: var(--text-body)')
    expect(rowRule).toContain('border-radius: var(--r-md)')
    // 选中：与侧栏选中行同一对 token
    const active = rule('.ws-artifacts__row--active {')
    expect(active).toContain('background: var(--sidebar-item-bg)')
    expect(active).toContain('color: var(--sidebar-item-fg)')
    // 时间：caption + 三级色 + 等宽数字（侧栏「18 天前」那一档）
    const meta = rule('.ws-artifacts__meta {')
    expect(meta).toContain('font-size: var(--text-caption)')
    expect(meta).toContain('color: var(--text-tertiary)')
    expect(meta).toContain('font-variant-numeric: tabular-nums')
    // 两侧留白跟侧栏一致（12）
    expect(rule('.ws-artifacts__list {')).toContain('padding: 0 var(--sp-3) var(--sp-2)')
  })
})

describe('页面编辑器在预览（用户 2026-11-09："预览应该在右边整个视区"）', () => {
  it('整栏让位；退出预览原样回来（`open` 与宽度都没改过）', () => {
    // 走真接线：外壳用 `useArtifactsPanel` 算 `shown` 再交给这一栏
    function Host() {
      const panel = useArtifactsPanel('p1')
      return (
        <ArtifactsPane
          open={panel.shown}
          width={panel.width}
          onWidthChange={panel.setWidth}
          onClose={panel.close}
          projectId="p1"
        />
      )
    }
    const client = seedQuery(createTestQueryClient(), queryKeys.projectPages('p1'), pages)
    const { container } = renderWithQuery(
      <MemoryRouter initialEntries={['/projects/p1']}>
        <Host />
      </MemoryRouter>,
      { client },
    )
    // 那条缝在 = 这一栏占着宽度（主区让出 280）
    expect(container.querySelector('[role="separator"]')).not.toBeNull()

    act(() => setCanvasPreview(true))
    // 与"窗口太窄"同一档：缝不画了 → 主区直接占满，不留空
    expect(container.querySelector('[role="separator"]')).toBeNull()

    act(() => setCanvasPreview(false))
    expect(container.querySelector('[role="separator"]')).not.toBeNull()
  })

  it('是 `shown` 里的一档，不是把用户的 `open` 关掉', () => {
    function Probe() {
      const panel = useArtifactsPanel('p1')
      return (
        <div>
          <span data-testid="shown">{String(panel.shown)}</span>
          <span data-testid="open">{String(panel.open)}</span>
          <span data-testid="px">{panel.px}</span>
        </div>
      )
    }
    renderWithQuery(<Probe />, { client: createTestQueryClient() })
    expect(screen.getByTestId('shown').textContent).toBe('true')

    act(() => setCanvasPreview(true))
    expect(screen.getByTestId('shown').textContent).toBe('false')
    expect(screen.getByTestId('px').textContent).toBe('0') // 主区直接占满
    expect(screen.getByTestId('open').textContent).toBe('true') // 用户偏好没动

    act(() => setCanvasPreview(false))
    expect(screen.getByTestId('shown').textContent).toBe('true')
  })
})

describe('产物行末的 ⋯ 菜单（用户 2026-11-09："action bar 的删除不要了，放在三个点里"）', () => {
  /**
   * 打开第一行的 ⋯，并**等菜单真的挂上**。
   *
   * `Menu` 是 `lazy()` 进来的（`ArtifactsRowMenu` 顶部），chunk 解析可能慢于 `findBy*` 的轮询上限
   * —— 2026-11-10 全量跑里偶发红过（"Unable to find role=\"menuitem\""，单独跑三次全绿）。
   * 轮询上限统一在 `src/test/setup.ts` 给（`asyncUtilTimeout`），这里只管"点开并等它挂上"。
   */
  async function openMenu(): Promise<void> {
    const rows = screen.getAllByRole('button', { name: '页面操作' })
    await userEvent.click(rows[0]!)
    await screen.findAllByRole('menuitem')
  }

  it('菜单就是侧栏那一份：重命名 / 在 Finder 中显示 / 删除，删除走危险档', async () => {
    renderPane()
    await openMenu()

    const items = await screen.findAllByRole('menuitem')
    expect(items.map((el) => el.textContent)).toEqual(['重命名', '在 Finder 中显示', '删除'])
    // 菜单面板与侧栏同一个类（样式只有一份）
    expect(document.querySelector('.ws-proj-menu')).not.toBeNull()
    // 删除那条是危险档：红字（hover 红底红字，见 layout.css）
    expect(items[2]!.className).toContain('ws-proj-menu__item--danger')
    // 分隔线在"在 Finder 中显示"和"删除"之间
    expect(document.querySelectorAll('.ws-proj-menu .ws-proj-menu__sep')).toHaveLength(1)
  })

  it('重命名：那张卡和侧栏同一张（名词是「页面」），确认后落库', async () => {
    const rename = vi.spyOn(pageApi, 'rename').mockResolvedValue(pages[0]!)
    renderPane()
    await openMenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))

    expect(await screen.findByText('重命名页面', { selector: '.modal__title' })).toBeInTheDocument()
    const input = screen.getByLabelText('新名称')
    await userEvent.clear(input)
    await userEvent.type(input, '门店复盘{Enter}')
    await waitFor(() => expect(rename).toHaveBeenCalledWith('g1', '门店复盘'))
    rename.mockRestore()
  })

  it('在 Finder 中显示：页面落在共享的 SQLite 里，走 page_reveal', async () => {
    const reveal = vi.spyOn(pageApi, 'reveal').mockResolvedValue(true)
    renderPane()
    await openMenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: '在 Finder 中显示' }))
    await waitFor(() => expect(reveal).toHaveBeenCalledWith('g1'))
    reveal.mockRestore()
  })

  it('删除：先二次确认，确认后落库；删的正是打开着的那一页就把人带回项目', async () => {
    const remove = vi.spyOn(pageApi, 'remove').mockResolvedValue(undefined)
    renderPane({ path: '/projects/p1/canvas/g1' })
    await openMenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: '删除' }))

    // 确认卡（danger 档），文案带着页面名
    expect(await screen.findByText('删除页面', { selector: '.modal__title' })).toBeInTheDocument()
    expect(screen.getByText('将「门店经营总览」移到回收站？')).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: '移到回收站' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('g1'))
    // 开着的这一页被删 → 退回项目概览（留在原地会对着不存在的页面继续编辑）
    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe('/projects/p1'),
    )
    remove.mockRestore()
  })

  it('删的是别的页：人留在原地（不抢当前编辑器）', async () => {
    const remove = vi.spyOn(pageApi, 'remove').mockResolvedValue(undefined)
    renderPane({ path: '/projects/p1/canvas/g1' })
    // 第二行（区域对比 g2）
    await userEvent.click(screen.getAllByRole('button', { name: '页面操作' })[1]!)
    await userEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    await userEvent.click(screen.getByRole('button', { name: '移到回收站' }))

    await waitFor(() => expect(remove).toHaveBeenCalledWith('g2'))
    expect(document.querySelector('[data-testid="path"]')?.textContent).toBe(
      '/projects/p1/canvas/g1',
    )
    remove.mockRestore()
  })
})

describe('产物栏 · 自己那一行（用户 2026-11-09："也跟图层一样"）', () => {
  it('「N 个页面」+ 三枚按钮：搜索 / 新建页面（sticky-note-plus）/ 更多', () => {
    const { container } = renderPane()
    const head = container.querySelector<HTMLElement>('.ws-artifacts__head-row')!
    expect(head).not.toBeNull()
    expect(within(head).getByText('2 个页面')).toBeInTheDocument()

    const buttons = Array.from(head.querySelectorAll<HTMLElement>('.ws-artifacts__actions button'))
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['搜索', '新建页面', '更多'])
    // 三枚盒子与侧栏 / 图层头是同一个类（`.ws-ctrl-btn`）
    for (const b of buttons) expect(b.classList.contains('ws-ctrl-btn')).toBe(true)
    // 用户点名 `sticky-note-plus`
    expect(buttons[1]!.querySelector('.lucide-sticky-note-plus')).not.toBeNull()
    // 「更多」先只做视觉：灰着、不假装能点
    expect(buttons[2]).toBeDisabled()
  })

  it('搜索：点开在同一格里换输入框，按名字过滤列表，Esc 收回并清掉查询', async () => {
    renderPane()

    await userEvent.click(screen.getByRole('button', { name: '搜索' }))
    const input = screen.getByRole('searchbox', { name: '搜索页面' })
    expect(input).toHaveFocus()

    await userEvent.type(input, '区域')
    expect(screen.getByRole('button', { name: /区域对比/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /门店经营总览/ })).toBeNull()

    // 搜不到：说清是"没有匹配"，不是"这个项目没有页面"
    await userEvent.clear(input)
    await userEvent.type(input, 'zzz')
    expect(screen.getByText('没有匹配的页面')).toBeInTheDocument()
    expect(screen.queryByText('这个项目还没有页面')).toBeNull()

    // Esc：收回（搜索框与标题行叠在同一格里，收的是 `data-searching`，不是把它从 DOM 摘掉）、
    // 查询清掉、列表回来
    await userEvent.keyboard('{Escape}')
    expect(
      document.querySelector('.ws-artifacts__head-row')?.getAttribute('data-searching'),
    ).toBeNull()
    expect(screen.getByRole('searchbox', { name: '搜索页面' })).toHaveValue('')
    expect(screen.getByRole('button', { name: /门店经营总览/ })).toBeInTheDocument()
  })

  it('新建页面：建完直接进它的编辑器（在会话里就三栏打开）', async () => {
    const created = {
      id: 'g9',
      project_id: 'p1',
      name: '未命名页面 3',
      created_at: '2026-11-09 10:00:00',
      updated_at: '2026-11-09 10:00:00',
    }
    const client = seedQuery(createTestQueryClient(), queryKeys.projectPages('p1'), pages)
    const create = vi.fn().mockResolvedValue(created)
    vi.spyOn(pageApi, 'create').mockImplementation(create)
    renderWithQuery(
      <MemoryRouter initialEntries={['/projects/p1']}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <ArtifactsPane
                  open
                  width={280}
                  onWidthChange={() => {}}
                  onClose={() => {}}
                  projectId="p1"
                />
                <PathProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
      { client },
    )

    await userEvent.click(screen.getByRole('button', { name: '新建页面' }))
    await waitFor(() => expect(create).toHaveBeenCalledWith('p1', undefined))
    await waitFor(() =>
      expect(document.querySelector('[data-testid="path"]')?.textContent).toBe(
        '/projects/p1/canvas/g9',
      ),
    )
    vi.restoreAllMocks()
  })

  it('没有页面时这一行照在：「0 个页面」+ 新建入口（空态不再是死胡同）', () => {
    renderPane({ seed: [] })

    expect(screen.getByText('0 个页面')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建页面' })).toBeEnabled()
    expect(screen.getByText('这个项目还没有页面')).toBeInTheDocument()
  })
})

describe('产物栏 · 底部 navigator（用户 2026-11-09）', () => {
  it('页面没打开：不画导航 —— 这一栏还是老样子', () => {
    const { container } = renderPane()

    expect(container.querySelector('.ws-artifacts__nav')).toBeNull()
    expect(screen.getByRole('button', { name: /门店经营总览/ })).toBeInTheDocument()
  })

  it('页面打开：底部出现 产物 / 图层 / 组件 三枚，默认停在「产物」= 页面列表', () => {
    setCanvasPageOpen(true)
    const { container } = renderPane()

    const nav = container.querySelector<HTMLElement>('.ws-artifacts__nav')
    expect(nav).not.toBeNull()
    expect(
      within(nav as HTMLElement)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['产物', '图层', '组件'])
    expect(screen.getByRole('button', { name: /门店经营总览/ })).toBeInTheDocument()
  })

  it('三枚只有文字：不带图标，字色 / 字号跟侧栏资源卡同一档（用户 2026-11-09）', () => {
    // "这些 icon 不要了，字体跳成黑色，大小跟图 2 一致" —— 图 2 是左侧栏那三块资源卡
    // （`--text-primary` + `--text-body`）。页签原来灰一档、小一号（13）还带 14px 图标。
    setCanvasPageOpen(true)
    const { container } = renderPane()

    const nav = container.querySelector<HTMLElement>('.ws-artifacts__nav')!
    expect(nav.querySelectorAll('svg')).toHaveLength(0)

    const css = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const at = css.indexOf('\n.ws-artifacts__tab {')
    const rule = css.slice(at, css.indexOf('}', at) + 1)
    expect(rule).toContain('color: var(--text-primary)')
    expect(rule).toContain('font-size: var(--text-body)')
    // 字重也跟左侧栏的项目名同一档（用户 2026-11-10："这几个文字，都加粗，跟侧边栏具体项目名的那个一样"）
    expect(rule).toContain('font-weight: var(--font-weight-medium)')
    // 选中那枚**仍然变蓝**（用户 2026-11-09 明确要保留），底下那条 2px 也在
    const active = css.indexOf('\n.ws-artifacts__tab.active {')
    expect(css.slice(active, css.indexOf('}', active) + 1)).toContain(
      'color: var(--accent-primary)',
    )

    // 卡片那一条：两边是同一对值
    const card = css.indexOf('.ws-sidebar__resource {')
    const cardRule = css.slice(card, css.indexOf('}', card) + 1)
    expect(cardRule).toContain('color: var(--text-primary)')
    expect(cardRule).toContain('font-size: var(--text-body)')
    expect(cardRule).toContain('font-weight: var(--font-weight-medium)')
  })

  it('切到「图层 / 组件」：列表让位给画布 portal 的落点（容器带 `.dash`）', async () => {
    setCanvasPageOpen(true)
    const { container } = renderPane()

    await userEvent.click(screen.getByRole('tab', { name: '图层' }))
    const panel = container.querySelector<HTMLElement>('.ws-artifacts__panel')
    expect(panel).not.toBeNull()
    // 落点必须带 `dash`：画布的样式表整份限定在它下面，否则面板会是一堆裸元素
    expect(panel?.classList.contains('dash')).toBe(true)
    expect(screen.queryByRole('button', { name: /门店经营总览/ })).toBeNull()

    await userEvent.click(screen.getByRole('tab', { name: '组件' }))
    expect(container.querySelector('.ws-artifacts__panel')).not.toBeNull()
    // 页签真的选中了（`Tabs` 原语的 active 类 + `aria-selected`）
    expect(screen.getByRole('tab', { name: '组件' }).getAttribute('aria-selected')).toBe('true')
  })

  it('切回「产物」：页面列表回来', async () => {
    setCanvasPageOpen(true)
    setArtifactsTab('layers')
    renderPane()

    await userEvent.click(screen.getByRole('tab', { name: '产物' }))
    expect(screen.getByRole('button', { name: /门店经营总览/ })).toBeInTheDocument()
  })
})

describe('产物栏 · 栏头跟着页签走（用户 2026-11-09）', () => {
  it('切到「图层」：栏头图标与标题变成图层，**不给计数**（计数长在面板自己那一行）', async () => {
    setCanvasPageOpen(true)
    const { container } = renderPane()

    // 默认「产物」：栏头只有标题，计数在面板自己那一行
    expect(container.querySelector('.ws-artifacts__title')?.textContent).toBe('产物')
    expect(container.querySelector('.ws-artifacts__count')?.textContent).toBe('2 个页面')

    await userEvent.click(screen.getByRole('tab', { name: '图层' }))
    expect(container.querySelector('.ws-artifacts__title')?.textContent).toBe('图层')
    // 用户 2026-11-09：计数与三枚按钮搬到图层面板那一行（`DashLeftPanel` 的 `layer-head`）
    expect(container.querySelector('.ws-artifacts__count')).toBeNull()
    // 图标也跟着换（`layers`，与页签同一枚）
    expect(container.querySelector('.ws-artifacts__title-icon.lucide-layers')).not.toBeNull()
  })

  it('切到「组件」：标题变成组件，且不给计数（没有"几个组件"这回事）', async () => {
    setCanvasPageOpen(true)
    const { container } = renderPane()

    await userEvent.click(screen.getByRole('tab', { name: '组件' }))
    expect(container.querySelector('.ws-artifacts__title')?.textContent).toBe('组件')
    expect(container.querySelector('.ws-artifacts__count')).toBeNull()
  })

  it('「图层」页签的栏头不再留工具槽（入口只有面板自己那一行，用户 2026-11-09）', async () => {
    setCanvasPageOpen(true)
    const { container } = renderPane()

    await userEvent.click(screen.getByRole('tab', { name: '图层' }))
    expect(container.querySelector('.ws-artifacts__tools')).toBeNull()
    // 栏头只剩：类型图标 + 标题 + 收起键
    const head = container.querySelector('.ws-artifacts__head')!
    expect(head.querySelectorAll('button')).toHaveLength(1)
    expect(head.querySelector('.ws-artifacts__close')).not.toBeNull()
  })
})

describe('产物栏 · 拖动条', () => {
  it('宽度档与左侧栏一致：260–320，Home 回 280', () => {
    const { container } = renderPane()
    const bar = container.querySelector('[role="separator"]')!

    expect(bar.getAttribute('aria-valuemin')).toBe(String(PANEL_WIDTH_MIN))
    expect(bar.getAttribute('aria-valuemax')).toBe(String(PANEL_WIDTH_MAX))
    expect(bar.getAttribute('aria-valuenow')).toBe('280')
    // 与左侧栏同一个无障碍名格式，读屏能分清是哪一根
    expect(bar.getAttribute('aria-label')).toBe('调整产物栏宽度')
  })

  it('拖出来的宽度会被夹回 260–320（与左侧栏同一口径）', async () => {
    function Probe() {
      const panel = useArtifactsPanel()
      return (
        <div>
          <span data-testid="w">{panel.width}</span>
          <button onClick={() => panel.setWidth(9999)}>太宽</button>
          <button onClick={() => panel.setWidth(10)}>太窄</button>
        </div>
      )
    }
    renderWithQuery(<Probe />, { client: createTestQueryClient() })

    await userEvent.click(screen.getByRole('button', { name: '太宽' }))
    expect(screen.getByTestId('w').textContent).toBe(String(PANEL_WIDTH_MAX))

    await userEvent.click(screen.getByRole('button', { name: '太窄' }))
    expect(screen.getByTestId('w').textContent).toBe(String(PANEL_WIDTH_MIN))
  })
})
