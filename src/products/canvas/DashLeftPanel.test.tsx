import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { DashLeftPanel } from './DashLeftPanel'
import type { PageNode } from '../../lib/pageLayoutApi'

/**
 * 图层面板（用户 2026-11-09）。
 *
 * 画在右侧「产物」栏的「图层」页签里，**只有这一份**（编辑器自己那条左栏 2026-11-09 去掉：
 * 用户："把图一这个去掉"）。头照抄左侧栏「项目」那一行：左「N 个图层」、右三枚常驻
 * （搜索 / 全部收起 / 全部展开），搜索框点开才在**同一格**里展开；展开 / 收起动画
 * 与侧栏同一套（`useCollapseAnim`，用户："能不能直接把左边的搬过来"）。
 */

const node = (id: string, kind: PageNode['kind'] = 'text'): PageNode =>
  ({ id, kind, x: 0, y: 0, w: 100, h: 40, props: {} }) as PageNode

const noop = () => {}

function renderPanel(nodes: PageNode[] = [node('n1')]) {
  return render(
    <DashLeftPanel
      nodes={nodes}
      selection={[]}
      onSelect={noop}
      onReorderLayer={vi.fn()}
      onToggleLock={noop}
      onToggleHidden={noop}
    />,
  )
}

describe('图层面板（用户 2026-11-09）', () => {
  it('头 = 「N 个图层」+ 三枚常驻（搜索 / 全部收起 / 全部展开），树在下面', () => {
    const { container } = renderPanel([node('n1'), node('g1', 'group')])

    const head = container.querySelector('.layer-head')
    expect(head).not.toBeNull()
    expect(screen.getByText('2 个图层')).toBeInTheDocument()
    // 三枚**都在**（不是 rail 那种"只露有意义的那一枚"）
    expect(screen.getByRole('button', { name: '搜索' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '全部收起' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '全部展开' })).toBeInTheDocument()
    // 常态不是搜索态：搜索框叠在同一格里，不占高
    expect(head?.getAttribute('data-searching')).toBeNull()
    expect(container.querySelectorAll('.layer-row')).toHaveLength(2)
    // 编辑器左栏那一份已经整个去掉（用户 2026-11-09："把图一这个去掉"）：只有这一份
    expect(container.querySelector('.section-label')).toBeNull()
    expect(container.querySelectorAll('.left')).toHaveLength(1)
    // 变体类：吃满整栏宽度
    expect(container.querySelector('.left--pane')).not.toBeNull()
  })

  it('组合那一枚图标就是开关：收起 layout-list / 展开 layout-grid，且不再有箭头', () => {
    // 用户 2026-11-09："前面的箭头不要了，直接改成点 icon 收起、展开"。
    const { container } = renderPanel([
      node('n1'),
      node('g1', 'group'),
      { ...node('c1'), group_id: 'g1' } as PageNode,
    ])
    const groupRow = container.querySelector('[data-layer="g1"]') as HTMLElement
    const toggle = () => groupRow.querySelector<HTMLElement>('.layer-toggle')!
    const iconName = () =>
      Array.from(toggle().querySelector('.icon')?.classList ?? []).find((c) =>
        c.startsWith('lucide-'),
      )

    // 一开始是展开着的 → grid（用户 2026-11-09 让两态对换：收起 list / 展开 grid）
    expect(iconName()).toBe('lucide-layout-grid')
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    // 点这一枚 = 收起（而且不是"选行"）
    fireEvent.click(toggle())
    expect(iconName()).toBe('lucide-layout-list')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    // 再点回去
    fireEvent.click(toggle())
    expect(iconName()).toBe('lucide-layout-grid')

    // 箭头那一套元素不该再有；叶子行还是自己的类型图标，占同一个槽
    expect(container.querySelector('.layer-caret')).toBeNull()
    expect(container.querySelector('[data-layer="n1"] .layer-glyph .icon')).not.toBeNull()
  })

  it('pane：点搜索 → 同一格换成搜索框（与左侧栏「项目」同一套手势），Esc 收回', () => {
    const { container } = renderPanel()
    const head = () => container.querySelector('.layer-head')

    fireEvent.click(screen.getByRole('button', { name: '搜索' }))
    expect(head()?.getAttribute('data-searching')).toBe('true')
    const input = screen.getByRole('searchbox', { name: '搜索图层' })
    expect(input).toHaveFocus()

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(head()?.getAttribute('data-searching')).toBeNull()
  })

  it('pane：没得收 / 没得展的那一枚灰着（三枚常在，但不假装能点）', () => {
    const { rerender } = render(
      <DashLeftPanel
        nodes={[node('n1')]}
        selection={[]}
        onSelect={noop}
        onReorderLayer={vi.fn()}
        onToggleLock={noop}
        onToggleHidden={noop}
      />,
    )
    // 没有组合：两枚都灰
    expect(screen.getByRole('button', { name: '全部收起' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '全部展开' })).toBeDisabled()

    // 有一个展开着的组合：能收、不能展
    rerender(
      <DashLeftPanel
        nodes={[node('n1'), node('g1', 'group')]}
        selection={[]}
        onSelect={noop}
        onReorderLayer={vi.fn()}
        onToggleLock={noop}
        onToggleHidden={noop}
      />,
    )
    expect(screen.getByRole('button', { name: '全部收起' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '全部展开' })).toBeDisabled()
  })

  it('再点一次已选中的行 = 取消选中（用户 2026-11-09）', () => {
    const onSelect = vi.fn()
    const { container, rerender } = render(
      <DashLeftPanel
        nodes={[node('n1')]}
        selection={[]}
        onSelect={onSelect}
        onReorderLayer={vi.fn()}
        onToggleLock={noop}
        onToggleHidden={noop}
      />,
    )
    const click = (id = 'n1') => {
      const row = container.querySelector(`[data-layer="${id}"]`) as HTMLElement
      fireEvent.pointerDown(row, { button: 0, clientX: 0, clientY: 0 })
      fireEvent.pointerUp(row)
    }

    // 没选中 → 选中它
    click()
    expect(onSelect).toHaveBeenLastCalledWith(['n1'])

    // 已经是"唯一选中" → 再点一次取消（给空集）
    rerender(
      <DashLeftPanel
        nodes={[node('n1')]}
        selection={['n1']}
        onSelect={onSelect}
        onReorderLayer={vi.fn()}
        onToggleLock={noop}
        onToggleHidden={noop}
      />,
    )
    click()
    expect(onSelect).toHaveBeenLastCalledWith([])

    // 多选时点其中一行是"收窄到它"，不是取消
    rerender(
      <DashLeftPanel
        nodes={[node('n1'), node('n2')]}
        selection={['n1', 'n2']}
        onSelect={onSelect}
        onReorderLayer={vi.fn()}
        onToggleLock={noop}
        onToggleHidden={noop}
      />,
    )
    click()
    expect(onSelect).toHaveBeenLastCalledWith(['n1'])
  })

  it('pane 也能点行选中（与 rail 同一条交互）', () => {
    const onSelect = vi.fn()
    const { container } = render(
      <DashLeftPanel
        nodes={[node('n1')]}
        selection={[]}
        onSelect={onSelect}
        onReorderLayer={vi.fn()}
        onToggleLock={noop}
        onToggleHidden={noop}
      />,
    )
    const row = container.querySelector('.layer-row') as HTMLElement
    fireEvent.pointerDown(row, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(row)
    expect(onSelect).toHaveBeenCalledWith(['n1'])
  })
})

describe('拖动虚影一定收得回来（用户 2026-11-09："拖动动画有 bug，会留在上面"）', () => {
  const rows = [node('n1'), node('n2')]

  function renderRows() {
    return render(
      <DashLeftPanel
        nodes={rows}
        selection={[]}
        onSelect={noop}
        onReorderLayer={vi.fn()}
        onToggleLock={noop}
        onToggleHidden={noop}
      />,
    )
  }

  /** `attachDragGhost` 把虚影挂在 body 上：`.drag-ghost` 就是它。 */
  const ghosts = () => document.body.querySelectorAll('.drag-ghost--layer, .drag-ghost')

  it('在 window 上松手（哪怕指针已经离开那一行）→ 虚影被收走', () => {
    const { container } = renderRows()
    const row = container.querySelector('.layer-row') as HTMLElement
    fireEvent.pointerDown(row, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(window, { clientX: 12, clientY: 60 })
    expect(ghosts().length).toBeGreaterThan(0)

    fireEvent.pointerUp(window)
    expect(ghosts()).toHaveLength(0)
  })

  it('虚影带着 `dash` 作用域：不然图标回默认尺寸、行也不是 flex（用户 2026-11-09 的糊影）', () => {
    // 虚影挂 body 上，画布样式整份限定在 `.dash` 之下（连 token 都在 `.dash` 上）——
    // 不带这一层，克隆出来的行落在作用域外，就出现"大图标 + 文字叠在一起"。
    const { container } = renderRows()
    const row = container.querySelector('[data-layer="n1"]') as HTMLElement
    fireEvent.pointerDown(row, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(window, { clientX: 12, clientY: 60 })

    const ghost = document.body.querySelector<HTMLElement>('.drag-ghost')!
    expect(ghost).not.toBeNull()
    // 作用域链：`.dash`（token）→ `.left--pane`（那一行的度量）→ 克隆体
    expect(ghost.parentElement?.className).toBe('left--pane')
    expect(ghost.parentElement?.parentElement?.className).toBe('dash')
    expect(ghost.classList.contains('layer-row')).toBe(true)

    fireEvent.pointerUp(window)
    // 松手后壳一起收掉（别在 body 上留空壳）
    expect(document.body.querySelector('.drag-ghost__layer > .dash')).toBeNull()
  })

  it('拖动中面板被卸载（切页签 / 收起这一栏）→ 虚影跟着走', () => {
    const { container, unmount } = renderRows()
    const row = container.querySelector('.layer-row') as HTMLElement
    fireEvent.pointerDown(row, { button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(window, { clientX: 12, clientY: 60 })
    expect(ghosts().length).toBeGreaterThan(0)

    unmount()
    expect(ghosts()).toHaveLength(0)
  })
})

describe('pane 变体的度量与左侧栏同一档（用户 2026-11-09）', () => {
  /** 画布的样式表整份限定在 `.dash` 下；这里只断言 variant 那几条覆盖。 */
  const css = readFileSync(
    resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
    'utf8',
  )

  function block(selector: string): string {
    const at = css.indexOf(selector)
    expect(at, `找不到规则：${selector}`).toBeGreaterThan(-1)
    return css.slice(at, css.indexOf('}', at) + 1)
  }

  it('行：--row-h-sm / --r-md / --text-body / --sp-2（与侧栏的行同一档）', () => {
    const row = block('.dash .left--pane .layer-row {')
    // 侧栏的会话 / 项目行是 `min-height: var(--row-h-sm)`（30），不是导航行那档 32。
    expect(row).toContain('height: var(--row-h-sm)')
    expect(row).toContain('border-radius: var(--r-md)')
    expect(row).toContain('font-size: var(--text-body)')
    expect(row).toContain('gap: var(--sp-2)')
  })

  it('头：46 高 + 通栏底线（与编辑器工具栏那一行对齐），搜索框居中定高', () => {
    // 用户 2026-11-09 圈着编辑器工具栏那条线说"这条线延伸过来吧"：两栏的底线要落在同一个 y。
    // 编辑器是 `grid-template-rows: 46px`（含 1px 底线），所以这一行也是 46 + 1，且底线通栏。
    const head = block('.dash .layer-head {')
    expect(head).toContain('height: 46px')
    // 颜色跟 `.dash .toolbar` 那条一样（`--separator-subtle`），否则两栏接起来会露出断口
    expect(head).toContain('border-bottom: 1px solid var(--separator-subtle)')
    // 通栏：左右内边距在这一行自己身上（负外边距吃掉 `.left-content` 的 12）
    expect(head).toContain('margin: 0 calc(-1 * var(--sp-3)) var(--sp-3)')
    expect(head).toContain('padding: 0 var(--sp-3)')
    // 搜索框：36 定高、在 46 那行里居中，左右让 --sp-3
    const search = block('.dash .layer-head__search {')
    expect(search).toContain('height: var(--control-h-cta)')
    expect(search).toContain('top: 50%')
    expect(search).toContain('left: var(--sp-3)')
    expect(search).toContain('border-radius: var(--r-md)')
    expect(search).toContain('gap: var(--sp-2)')
  })

  it('搜索动画与左侧栏同一段：opacity + scaleX(.9)，从右缘起，两档时长都是 token', () => {
    const idle = block('.dash .layer-head__search {')
    expect(idle).toContain('opacity: 0')
    expect(idle).toContain('translateY(-50%) scaleX(0.9)')
    expect(idle).toContain('transform-origin: right center')
    expect(idle).toContain('opacity var(--t-fast)')
    expect(idle).toContain('transform var(--t-normal)')

    const headline = block('.dash .layer-head__headline {')
    expect(headline).toContain('opacity var(--t-fast)')
    expect(headline).toContain('transform var(--t-fast)')

    const open = block(".dash .layer-head[data-searching='true'] .layer-head__search {")
    expect(open).toContain('opacity: 1')
    // 展开时只回正横向缩放，垂直居中那半个位移得留着（否则搜索框会跳 23px）
    expect(open).toContain('transform: translateY(-50%)')
    expect(block(".dash .layer-head[data-searching='true'] .layer-head__headline {")).toContain(
      'opacity: 0',
    )
    // 与侧栏那一条同一个口径（同一个类名，不是各写一份近似值）
    const sidebar = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const at = sidebar.indexOf(
      ".ws-sidebar__project-header[data-searching='true'] .ws-sidebar__search {",
    )
    expect(sidebar.slice(at, sidebar.indexOf('}', at) + 1)).toContain('transform: none')
  })

  it('图标占 24 的槽（不再有 chevron / 占位）；pane 缩进按层级 24 递增', () => {
    // 用户 2026-11-09："然后做缩进吧" —— 每深一级 +24（正好一个图标槽），行左缘仍从 4 起。
    const { container } = renderPanel([
      node('g1', 'group'),
      { ...node('c1'), group_id: 'g1' } as PageNode,
      { ...node('c2'), group_id: 'g1' } as PageNode,
    ])
    const indent = (id: string) =>
      Number.parseFloat(
        (container.querySelector(`[data-layer="${id}"]`) as HTMLElement).style.paddingLeft,
      )
    expect(indent('g1')).toBe(4)
    expect(indent('c1')).toBe(28)
    const glyph = block('.dash .layer-glyph,')
    expect(glyph).toContain('width: var(--control-h-sm)')
    // chevron 撤了：箭头那一套类不该再出现在样式表里
    expect(css).not.toContain('.layer-caret')
    expect(css).not.toContain('.layer-caret-spacer')
  })

  it('头与行都是 --text-body（与侧栏「项目」/ 会话行同一个字号，实测都是 14px）', () => {
    // 2026-11-09 用户问"这俩栏的字号真的一样大吗"：岛自己的默认字号是 --text-control（13），
    // 所以这两处必须**显式**吃 --text-body；漏一处就是 13 vs 14 的观感差。
    expect(block('.dash .layer-head__title {')).toContain('font-size: var(--text-body)')
    expect(block('.dash .left--pane .layer-row {')).toContain('font-size: var(--text-body)')
    // 字色是**主文字色**（用户 2026-11-10："这个和产物那个，字体都变黑"）：它是这一栏内容的标题，
    // 不是附注；二级灰让它读起来像说明。
    expect(block('.dash .layer-head__title {')).toContain('color: var(--text-primary)')
  })

  it('槽里的图标 15（侧栏那个文件夹图标就是 lucide 的 15）+ 三级色', () => {
    const icon = block('.dash .left--pane .layer-glyph .icon,')
    expect(icon).toContain('width: 15px')
    expect(icon).toContain('height: 15px')
    expect(icon).toContain('color: var(--text-tertiary)')
  })

  it('hover 只铺灰、图标是灰的；提亮只给选中（用户 2026-11-09 图3）', () => {
    // 用户 2026-11-09："这个 hover 的样式也跟左边拉齐" —— 侧栏列表行 hover = --bg-neutral-fill 一块灰。
    // 同一天又指着组合那枚图标说（图3）："hover 整行的时候应该是灰的，选上去才是蓝的，然后选中是蓝的"
    // —— 先前照侧栏 folder 那样"行 hover 就跟着亮"亮过一版，被否掉了。
    expect(block('.dash .layer-row:hover {')).toContain('background:var(--soft)')
    expect(css).not.toContain('.dash .left--pane .layer-row:hover .layer-glyph .icon')
    // 行 hover 不许给开关换色（写了反而会压掉锁定那档的蓝）
    expect(css).not.toContain('.dash .left--pane .layer-row:hover .layer-toggle .icon')
    // **图标自己**被 hover 时必须给反馈（用户 2026-11-09："hover 到 icon 本身的时候，没有变蓝"）
    expect(block('.dash .left--pane .layer-toggle:hover .icon {')).toContain(
      'color: var(--accent-primary)',
    )
    // 选中才是蓝的（类型图标与开关一起）
    expect(block('.dash .left--pane .layer-row.selected .layer-glyph .icon,')).toContain(
      'color: var(--sidebar-item-fg)',
    )
    // `--soft` 必须还是侧栏那个中性灰
    expect(css).toContain('--soft: var(--bg-neutral-fill)')
  })

  it('行文字上提 1px（与侧栏 label 同一条修法，否则中文看着比图标低）', () => {
    // 用户 2026-11-09："文字 vs icon，感觉不是居中的，文字偏低了"
    const name = block('.dash .layer-row .name {')
    expect(name).toContain('position:relative')
    expect(name).toContain('top:-1px')
    // 侧栏同一处也是这么修的（同一条量出来的 0.75px）
    const sidebar = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const at = sidebar.indexOf('.ws-tree-session-row .ws-tree-page-label,')
    expect(sidebar.slice(at, sidebar.indexOf('}', at) + 1)).toContain('top: -1px')
  })

  it('状态配方与侧栏同一套：组合 500 / 选中走 --sidebar-item-* / 图标三级色', () => {
    // 2026-11-09 用户："还有什么跟左边不一样的，对齐一哈" —— 这几条是逐个量过之后定的：
    // 侧栏「项目」行 500 字重、选中行用浅蓝**渐变** + 强调色 + 500、图标是三级色（不是正文色）。
    expect(block('.dash .left--pane .layer-row.is-group .name {')).toContain(
      'font-weight: var(--font-weight-medium)',
    )
    const selected = block('.dash .left--pane .layer-row.selected {')
    expect(selected).toContain('background: var(--sidebar-item-bg)')
    expect(selected).toContain('color: var(--sidebar-item-fg)')
    expect(selected).toContain('font-weight: var(--font-weight-medium)')
    // 开关是 `<button>`（未分层的 `button { color: inherit }` 会压过分层里的规则），
    // 所以颜色必须写在**槽里的 svg** 上 —— 这条断言就是防止它被改回按钮上。
    // 提亮只给选中（hover 不换色，2026-11-09 跟侧栏的列表行对齐）
    expect(block('.dash .left--pane .layer-row.selected .layer-glyph .icon,')).toContain(
      'color: var(--sidebar-item-fg)',
    )
    expect(block('.dash .left--pane .layer-row.selected .layer-count {')).toContain('opacity: 0.72')
  })

  it('展开 / 收起动画**就是左侧栏那一套**：同一个 useCollapseAnim、同一个容器、同一段 180ms', async () => {
    // 用户 2026-11-09："这俩地方的收起、展开的动画，你跟我汇报的说是逐帧一致，其实完全不一致，
    // 能不能直接把左边的搬过来，这样体感一样"。
    // 于是不再自己写 keyframe / 标 `is-entering`：组合的子层有自己的容器，
    // 容器高度走 `lib/anim.ts` 的 `useCollapseAnim`（与侧栏「项目 → 会话」同一个 hook、同一条缓动）。
    const panel = readFileSync(resolve(process.cwd(), 'src/products/canvas/LayerTree.tsx'), 'utf8')
    expect(panel).toContain("import { useCollapseAnim } from '../../lib/anim'")
    expect(panel).toContain('useCollapseAnim(open)')
    // 那套 CSS keyframe 已经拆掉了（一个机制只留一份）
    expect(css).not.toContain('@keyframes layer-enter')
    expect(css).not.toContain('is-entering')
    // 容器只留静止态 + 裁剪（高度与透明度由 hook 写在 inline style 上）
    const children = block('.dash .layer-children {')
    expect(children).toContain('display: block')
    expect(children).toContain('overflow: hidden')
    // 3px 节奏放在**容器里面**（跟着高度一起被裁出来），与侧栏 `.ws-tree-pages` 的 margin-top 同值
    expect(block('.dash .layer-children__inner {')).toContain('padding-top: 3px')
    expect(block('.dash .layer-children__inner {')).toContain('gap: 3px')

    const { container } = renderPanel([
      node('g1', 'group'),
      { ...node('c1'), group_id: 'g1' } as PageNode,
    ])
    const box = () => container.querySelector('.layer-children') as HTMLElement
    // 一开始展开着：容器开着、子行在
    expect(box().getAttribute('data-open')).toBe('true')
    expect(container.querySelector('[data-layer="c1"]')).not.toBeNull()

    // 收起：容器关掉（内容不卸载 —— 与侧栏一样保留，再展开才能从 0 长出来）
    fireEvent.click(container.querySelector<HTMLElement>('[data-layer="g1"] .layer-toggle')!)
    await waitFor(() => expect(box().getAttribute('data-open')).toBe('false'))
    expect(container.querySelector('[data-layer="c1"]')).not.toBeNull()

    // 再展开：容器回到开着
    fireEvent.click(container.querySelector<HTMLElement>('[data-layer="g1"] .layer-toggle')!)
    await waitFor(() => expect(box().getAttribute('data-open')).toBe('true'))
  })

  it('计数 = 「N 个组件」，与侧栏「18 天前」同一档', () => {
    const count = block('.dash .layer-count {')
    expect(count).toContain('font-size: var(--text-caption)')
    expect(count).toContain('color:var(--text-tertiary)')
    expect(count).toContain('font-variant-numeric:tabular-nums')
    expect(count).toContain('margin-left:auto')
    expect(count).toContain('padding-left:var(--sp-2)')
    // 侧栏那句时间同样是 caption + 三级色 + 等宽数字（同一个口径）
    const sidebar = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    // 顶层那条（前面还有一条 `.ws-tree-page-row--active .ws-tree-session-time`，是选中态变体）
    const at = sidebar.indexOf('\n.ws-tree-session-time {')
    const time = sidebar.slice(at, sidebar.indexOf('}', at) + 1)
    expect(time).toContain('font-size: var(--text-caption)')
    expect(time).toContain('color: var(--text-tertiary)')
  })

  it('hover：计数让位、右缘两枚从 0 宽展开（与侧栏的行同一套逻辑与样式）', () => {
    // 用户 2026-11-09："hover 的按钮出现逻辑、样式，也跟左边拉齐"
    expect(block('.dash .layer-row:hover .layer-count {')).toContain('display:none')
    const actions = block('.dash .layer-row .layer-actions .icon-button {')
    expect(actions).toContain('width:0')
    expect(actions).toContain('min-width:0')
    expect(actions).toContain('color:var(--text-tertiary)')
    expect(actions).toContain('border-radius:var(--r-sm)')
    const open = block('.dash .layer-row:hover .layer-actions .icon-button {')
    expect(open).toContain('width:var(--control-h-sm)')
    expect(open).toContain('min-width:var(--control-h-sm)')
    // 只有按钮自己 hover 才转强调色（行 hover 时保持灰）
    expect(block('.dash .layer-row .layer-actions .icon-button:hover {')).toContain(
      'color:var(--accent-primary)',
    )
    // 不许吃 :focus-within（点完焦点还在按钮上，会让它 hover 结束也不消失）
    expect(css).not.toContain('.layer-row:focus-within .layer-actions')
    // row 的 `gap` 会给宽 0 的按钮留 8px —— 收着的时候得吃掉，计数才跟侧栏的「18 天前」同一条右缘
    expect(block('.dash .layer-row:not(:hover) .layer-actions {')).toContain(
      'margin-left: calc(-1 * var(--sp-2))',
    )
    // 侧栏那条参照：同宽、同一条"不做出现动画"
    const sidebar = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const at = sidebar.indexOf('.ws-tree-project-row:hover .ws-tree-row-btn {')
    expect(sidebar.slice(at, sidebar.indexOf('}', at) + 1)).toContain('width: var(--control-h-md)')
  })

  it('锁定：图标与「N 个组件」也变蓝；不可见：只灰掉、不划线', () => {
    // 用户 2026-11-09："不可见全部都画条线，锁定 icon 和 x 个组件也都变蓝"
    expect(block('.dash .layer-row.is-locked .layer-glyph .icon,')).toContain('color:var(--blue)')
    expect(block('.dash .layer-row.is-locked .layer-count {')).toContain('color:var(--blue)')
    // 两个状态同时命中：**不可见优先**（用户 2026-11-09）—— 灰掉、不画蓝框、图标与计数也不蓝
    const both = block('.dash .layer-row.is-locked.hidden-node {')
    expect(both).toContain('color: var(--text-tertiary)')
    expect(both).toContain('box-shadow: none')
    expect(block('.dash .layer-row.is-locked.hidden-node .layer-glyph .icon,')).toContain(
      'color: var(--text-tertiary)',
    )
    // 不可见 = **只灰掉，不划线**（用户 2026-11-09："隐藏就不需要画线了吧，就变灰就好了"）
    expect(block('.dash .layer-row.hidden-node {')).toContain('color:var(--text-tertiary)')
    // 不划线：既没有伪元素那条通栏线，也没有任何 `text-decoration`
    expect(css).not.toContain('.hidden-node::after')
    expect(css).not.toContain('text-decoration:line-through')
    expect(css).not.toContain('line-through')
  })

  it('行高跟侧栏的两档对齐：组合（有下属）34、叶子 30', () => {
    expect(block('.dash .left--pane .layer-row {')).toContain('height: var(--row-h-sm)')
    expect(block('.dash .left--pane .layer-row.is-group {')).toContain('height: var(--row-h-lg)')
  })

  it('到两侧的留白跟左侧栏一致：内容左右各 --sp-3（12），行不再外扩', () => {
    // 侧栏是 `.ws-sidebar__stage` 的 `padding: 6px 12px 0`、栏头是 `.ws-topbar` 的
    // `padding: 0 var(--sp-3)`；这一份原来只有 4px，搜索框几乎贴着栏边（用户 2026-11-09）。
    // 顶部 0：那一行头要贴到栏头下面，底线才能跟编辑器工具栏那条对齐（见上一条）
    expect(block('.dash .left--pane .left-content {')).toContain(
      'padding: 0 var(--sp-3) var(--sp-2)',
    )
    // 行再加那 2px 外扩就成了 14，跟侧栏的行 highlight（12 起）对不上。
    expect(block('.dash .left--pane .layer-row {')).toContain('margin: 0')
  })

  it('行距跟左侧栏同一个节奏：3px 缝（侧栏 `.ws-tree-pages__inner` 也是 3px）', () => {
    const list = block('.dash .left--pane .layers-list {')
    expect(list).toContain('display: flex')
    expect(list).toContain('flex-direction: column')
    expect(list).toContain('gap: 3px')
    // 侧栏那一份还是 3px —— 两边是同一个数，不是各抄一个近似值。
    const sidebar = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const at = sidebar.indexOf('.ws-tree-pages__inner {')
    expect(sidebar.slice(at, sidebar.indexOf('}', at) + 1)).toContain('gap: 3px')
  })

  it('栏头不再有工具槽：入口只有面板自己那一行（不许两个入口）', () => {
    const layout = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    expect(layout).not.toContain('.ws-artifacts__tools')
  })
})
