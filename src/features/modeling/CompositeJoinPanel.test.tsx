import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CompositeJoinPanel, type JoinPanelSource } from './CompositeJoinPanel'
import type { FieldConflict, JoinMap } from '../../lib/joinBuilder'

/**
 * 可视化关联面板（数据层）：画布那一格只负责画布 + 如实提示。
 *
 * 片段（筛选 / 新建字段）**不再**以常驻行的形式挂在画布下面：它们归页头那两枚按钮
 * （`FragmentListDialog` 里的列表弹窗）管，见 `FragmentListDialog.test.tsx`。生成 SQL 的
 * 那半条链路在 `lib/joinBuilder.test.ts` 里测。
 */

const sources: JoinPanelSource[] = [
  { alias: 'a', columns: ['订单ID', '站点', 'gmv'], datasetName: '订单明细', versionLabel: 'v1' },
  { alias: 'b', columns: ['会员ID', '城市'], datasetName: '会员明细', versionLabel: 'v2' },
]

/** b 挂在 a 下面（关联表按**子表**别名做键）。 */
const joins: JoinMap = {
  b: { type: 'LEFT', conditions: [{ left: 'a.站点', op: '=', right: 'b.城市' }] },
}

function renderPanel(
  overrides: {
    inertFragments?: string[]
    conflicts?: FieldConflict[]
    selectedAlias?: string | null
    /** 换一份关联（"还没设条件"那种）。 */
    joins?: JoinMap
    /** 宿主补进牌子的**事实**（向导那边把"还没设条件的线"放这里）。 */
    extraNotices?: Array<{
      title: string
      groups?: Array<{ label: string; items: string[] }>
      rank?: number
    }>
  } = {},
) {
  const onEditTable = vi.fn()
  const onSelectTable = vi.fn()
  const onMakePrimary = vi.fn()

  function Harness() {
    return (
      <CompositeJoinPanel
        sources={sources}
        joins={overrides.joins ?? joins}
        onEditTable={onEditTable}
        selectedAlias={overrides.selectedAlias ?? null}
        onSelectTable={onSelectTable}
        onMakePrimary={onMakePrimary}
        conflicts={overrides.conflicts ?? []}
        inertFragments={overrides.inertFragments ?? []}
        extraNotices={overrides.extraNotices ?? []}
      />
    )
  }

  render(<Harness />)
  return { onEditTable, onSelectTable, onMakePrimary }
}

describe('CompositeJoinPanel：画布下面那一块', () => {
  it('画布那一格不摆片段工具条，也不再把片段行挂在画布下面（改由页头两个弹窗管）', () => {
    renderPanel()
    for (const label of ['筛选', '类型转换', '派生列', '去重', '新建字段']) {
      expect(screen.queryByRole('button', { name: label })).toBeNull()
    }
  })

  it('画布上面留了一行页头（带分界线，标题以后再补）——与左右两列同一套 .phead', () => {
    renderPanel()
    const head = document.querySelector('.cjoin > .phead')
    expect(head).not.toBeNull()
    expect(document.querySelectorAll('.cjoin .phead')).toHaveLength(1)
    // 空行就是"占位"：先占住高度与分界线，别让以后补标题把画布往下挤
    expect(head?.textContent).toBe('')
  })

  it('画布铺在分割区里：不套卡片/圆角，节点和连线都在', () => {
    renderPanel()
    const canvas = document.querySelector('.jcanvas')
    expect(canvas).not.toBeNull()
    expect(document.querySelectorAll('.jcanvas__node')).toHaveLength(2)
    expect(document.querySelector('.jcanvas__edges path')?.getAttribute('d')).toContain('C')
  })

  it('单主表模式：卡片在、徽章只写「主表」、点卡片不从这条入口开关联弹窗', async () => {
    const onEditTable = vi.fn()
    render(
      <CompositeJoinPanel
        sources={[sources[0]]}
        joins={{}}
        onEditTable={onEditTable}
        // 能删（宿主给了移除入口）——单主表也要有那枚垃圾桶
        onRemoveSource={() => {}}
        conflicts={[]}
        inertFragments={[]}
      />,
    )
    // 用户："一直显示这个面板，每添加一个数据集，就放一个卡片进去"
    expect(document.querySelectorAll('.jcanvas__node')).toHaveLength(1)
    const card = document.querySelector('.jcanvas__node') as HTMLElement
    expect(card.textContent).toContain('主表')
    // 用户："这个时候显示单主表即可，多个才显示别名"
    expect(card.querySelector('.cjoin__card-badge')?.textContent).toBe('主表')
    expect(card.querySelector('.cjoin__card-badge')?.getAttribute('title')).toContain('FROM')
    // 没有第二个来源 → 没有连线、没有连接器胶囊
    expect(document.querySelector('.jcanvas__edges path')).toBeNull()
    expect(document.querySelector('.cjoin__pill')).toBeNull()
    // 用户："当只有一个表的时候，就不能打开关联的弹窗了"——单主表模式没有线、也没有胶囊；
    // 卡片头那枚图标是数据集自己的符号，不可点
    expect(card.querySelector('[aria-label^="配置"]')).toBeNull()
    const dsIcon = card.querySelector('.cjoin__card-icon') as HTMLElement
    expect(dsIcon.tagName).toBe('SPAN') // 不可点
    expect(dsIcon.querySelector('svg')?.getAttribute('class')).toContain('lucide-database')
    // 单主表也要能删（用户："单主表下怎么没有这个删除按钮了嘞"）：每张卡都有垃圾桶
    const del = card.querySelector('.cjoin__card-del') as HTMLElement
    expect(del).not.toBeNull()
    expect(del.querySelector('svg')?.getAttribute('class')).toContain('lucide-trash-2')
    await userEvent.click(card.querySelector('.cjoin__card-head') as HTMLElement)
    expect(onEditTable).not.toHaveBeenCalled()
  })

  it('一份来源都没有时：只说一句事实，左上角那组动作**照旧在**（不然一份都加不进来）', () => {
    const onEditTable = vi.fn()
    render(
      <CompositeJoinPanel
        sources={[]}
        joins={{}}
        onEditTable={onEditTable}
        conflicts={[]}
        inertFragments={[]}
        actions={
          <button type="button" aria-label="选择数据源">
            ＋
          </button>
        }
      />,
    )
    expect(screen.getByText('还没有数据源')).toBeInTheDocument()
    expect(document.querySelectorAll('.jcanvas__node')).toHaveLength(0)
    // 空态 → 有来源 换的是画布本体；动作组在同一层（`cjoin__stage`）里，不跟着重挂
    expect(document.querySelector('.cjoin__stage .jcanvas__corner')).not.toBeNull()
    expect(screen.getByRole('button', { name: '选择数据源' })).toBeInTheDocument()
  })

  it('点连线中间那枚胶囊 = 配置**这条线**（关联的唯一入口）', async () => {
    const { onEditTable } = renderPanel()
    const pill = document.querySelector('.cjoin__pill') as HTMLElement
    // 用户："我希望还是回到通过点击连线中间 badge 的方式来设置链接"
    expect(pill.tagName).toBe('BUTTON')
    expect(pill.textContent).toContain('左连接')
    expect(pill.getAttribute('aria-label')).toBe('配置 b 的关联')
    // 那条关联自己的条件读成了话，收在 title 里（事实，不是指示）
    expect(pill.getAttribute('title')).toContain('a → b')
    await userEvent.click(pill)
    expect(onEditTable).toHaveBeenCalledWith('b') // 这条线的**右表**别名
  })

  it('没设条件的胶囊写「未设条件」——照样可以点进去配', async () => {
    const { onEditTable } = renderPanel({ joins: { b: { type: 'LEFT', conditions: [] } } })
    const pill = document.querySelector('.cjoin__pill') as HTMLElement
    expect(pill.textContent).toContain('未设条件')
    expect(pill.className).toContain('cjoin__pill--empty')
    expect(pill.tagName).toBe('BUTTON')
    await userEvent.click(pill)
    expect(onEditTable).toHaveBeenCalledWith('b')
  })

  it('卡片头那枚图标一律是数据集符号，纯展示：不可点、没有 hover、点卡片是"选中"', async () => {
    const { onEditTable, onSelectTable } = renderPanel()
    const card = (i: number) => document.querySelectorAll('.jcanvas__node')[i] as HTMLElement
    const icon = (i: number) => card(i).querySelector('.cjoin__card-icon') as HTMLElement

    // 用户："卡片上表示链接状态的 icon 不用了，统一都用单主表的那个数据集，也不需要可点击了，
    //       就纯展示，也不要 hover 样式"
    for (const i of [0, 1]) {
      expect(icon(i).tagName).toBe('SPAN')
      expect(icon(i).querySelector('svg')?.getAttribute('class')).toContain('lucide-database')
      expect(icon(i).getAttribute('aria-hidden')).toBe('true')
    }
    // 这枚图标不再开关联弹窗（唯一入口是线上那枚胶囊）
    await userEvent.click(icon(1))
    expect(onEditTable).not.toHaveBeenCalled()

    // 点卡片**本身** = 选中
    await userEvent.click(card(0).querySelector('.cjoin__card') as HTMLElement)
    expect(onSelectTable).toHaveBeenCalledWith('a')
    expect(onEditTable).not.toHaveBeenCalled()
  })

  it('选中的那张卡外面套一圈蓝描边，而且一次只有一张', () => {
    renderPanel({ selectedAlias: 'b' })
    const cards = document.querySelectorAll('.cjoin__card')
    expect(cards[0].className).not.toContain('cjoin__card--sel')
    expect(cards[1].className).toContain('cjoin__card--sel')
    expect(document.querySelectorAll('.cjoin__card--sel')).toHaveLength(1)
  })

  it('键行写出**哪一列对哪一列**（站点 ⟷ b.城市），完整那一对也在 title 里', () => {
    renderPanel()
    const card = (i: number) => document.querySelectorAll('.cjoin__card')[i] as HTMLElement
    // 主表那张：站点 ⟷ b.城市；会员明细那张：城市 ⟷ a.站点（条件写的是 a.站点 = b.城市）
    // 用户："你这样依然看不出来是哪个字段对哪个字段啊" —— 对端只写表名不够，得写到列
    expect(card(0).querySelector('.cjoin__key-name')?.textContent).toBe('站点')
    expect(card(0).querySelector('.cjoin__key-other')?.textContent).toBe('b.城市')
    expect(card(0).querySelector('.cjoin__key')?.getAttribute('title')).toBe('站点 = b.城市')
    expect(card(1).querySelector('.cjoin__key-name')?.textContent).toBe('城市')
    expect(card(1).querySelector('.cjoin__key-other')?.textContent).toBe('a.站点')
    expect(card(1).querySelector('.cjoin__key')?.getAttribute('title')).toBe('城市 = a.站点')
    // 箭头与键标记是 SVG（不是文字符号）：基线/字重不会再随机器变，尺寸也写死
    expect(card(0).querySelector('svg.cjoin__key-tie')).not.toBeNull()
    expect(card(0).querySelector('svg.cjoin__key-tag')).not.toBeNull()
    expect(card(0).querySelector('.cjoin__key-tie')?.getAttribute('width')).toBe('14')
    expect(card(0).querySelector('.cjoin__key-tag')?.getAttribute('width')).toBe('14')
  })

  it('一列对到多张表：每个对端各写一对（表.列），不是只写表名', () => {
    render(
      <CompositeJoinPanel
        sources={[
          { alias: 'a', columns: ['区域'], datasetName: '主表', versionLabel: 'v1' },
          { alias: 'b', columns: ['区域'], datasetName: 'b表', versionLabel: 'v1' },
          { alias: 'c', columns: ['区域'], datasetName: 'c表', versionLabel: 'v1' },
        ]}
        joins={{
          b: { type: 'LEFT', conditions: [{ left: 'a.区域', op: '=', right: 'b.区域' }] },
          c: { type: 'LEFT', conditions: [{ left: 'a.区域', op: '=', right: 'c.区域' }] },
        }}
        onEditTable={vi.fn()}
        selectedAlias={null}
        onSelectTable={vi.fn()}
        onMakePrimary={vi.fn()}
        conflicts={[]}
        inertFragments={[]}
      />,
    )
    const first = document.querySelectorAll('.cjoin__card')[0] as HTMLElement
    expect(first.querySelector('.cjoin__key-other')?.textContent).toBe('b.区域、c.区域')
    expect(first.querySelector('.cjoin__key')?.getAttribute('title')).toBe(
      '区域 = b.区域，区域 = c.区域',
    )
  })

  it('聚焦联动：鼠标压在某张卡上，与它无关的线淡出去；离开就恢复', async () => {
    render(
      <CompositeJoinPanel
        sources={[
          ...sources,
          { alias: 'c', columns: ['城市'], datasetName: '城市码', versionLabel: 'v1' },
        ]}
        joins={{
          b: { type: 'LEFT', conditions: [{ left: 'a.站点', op: '=', right: 'b.城市' }] },
          c: { type: 'LEFT', conditions: [{ left: 'a.站点', op: '=', right: 'c.城市' }] },
        }}
        conflicts={[]}
        inertFragments={[]}
      />,
    )
    const opacity = () =>
      [...document.querySelectorAll('.jcanvas__edges path')].map((p) =>
        Number(p.getAttribute('stroke-opacity') ?? 1),
      )
    expect(opacity()).toEqual([1, 1])
    // 压在主表上：两条线都连着它 → 都不淡
    fireEvent.pointerEnter(document.querySelectorAll('.jcanvas__node')[0] as HTMLElement)
    expect(opacity()).toEqual([1, 1])
    // 压在「会员明细」那张卡上：只留 a→b 那条，另一条淡出去
    fireEvent.pointerEnter(document.querySelectorAll('.jcanvas__node')[1] as HTMLElement)
    expect(opacity()).toEqual([1, 0.2])
    fireEvent.pointerLeave(document.querySelectorAll('.jcanvas__node')[1] as HTMLElement)
    expect(opacity()).toEqual([1, 1])
  })

  it('最近动过的那张卡抬到最上层（点它、展开它的字段列表都算）', async () => {
    renderPanel()
    const node = (i: number) => document.querySelectorAll('.jcanvas__node')[i] as HTMLElement
    // 一开始谁都不是"活动"的（同一层，按 DOM 顺序画）
    expect(node(0).className).not.toContain('jcanvas__node--active')
    expect(node(1).className).not.toContain('jcanvas__node--active')

    // 用户（截图：上面那张卡展开的字段列表被下面那张卡盖住）："操作谁、点击谁、哪个卡片就该在顶层"
    fireEvent.pointerDown(node(1).querySelector('.cjoin__card') as HTMLElement)
    expect(node(1).className).toContain('jcanvas__node--active')
    expect(node(0).className).not.toContain('jcanvas__node--active')

    // 换成另一张：抬起来的是它，前一张放回去
    fireEvent.pointerDown(node(0).querySelector('.cjoin__card') as HTMLElement)
    expect(node(0).className).toContain('jcanvas__node--active')
    expect(node(1).className).not.toContain('jcanvas__node--active')

    // 展开字段列表也算"在操作它"（点那枚 ＋ N 个字段）
    await userEvent.click(within(node(1)).getByRole('button', { name: /个字段/ }))
    expect(node(1).className).toContain('jcanvas__node--active')
  })

  it('拖动**不算**选中：位移超过 4px 就不当点击（原地按一下才算）', () => {
    const { onSelectTable } = renderPanel()
    const card = document.querySelectorAll('.cjoin__card')[0] as HTMLElement
    const at = (x: number, y: number) => ({ clientX: x, clientY: y, bubbles: true })
    // 拖了 70px：不选中
    card.dispatchEvent(new MouseEvent('pointerdown', at(100, 100)))
    card.dispatchEvent(new MouseEvent('pointerup', at(170, 130)))
    expect(onSelectTable).not.toHaveBeenCalled()
    // 只挪了 1px：算点一下
    card.dispatchEvent(new MouseEvent('pointerdown', at(100, 100)))
    card.dispatchEvent(new MouseEvent('pointerup', at(101, 100)))
    expect(onSelectTable).toHaveBeenCalledWith('a')
  })

  it('按一下卡片**头**就能选中它（用户报过"点卡片点不动"），从正文按下就锁住文字', async () => {
    const { onSelectTable } = renderPanel()
    const card = document.querySelectorAll('.cjoin__card')[0] as HTMLElement
    const head = card.querySelector('.cjoin__card-head') as HTMLElement
    const at = (x: number, y: number) => ({ clientX: x, clientY: y, bubbles: true })
    head.dispatchEvent(new MouseEvent('pointerdown', at(100, 100)))
    head.dispatchEvent(new MouseEvent('pointerup', at(100, 100)))
    expect(onSelectTable).toHaveBeenCalledWith('a')
    // 卡片头那个拖动把手会 stopPropagation —— 但"按下位置"是在**捕获阶段**记的，所以没漏
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(false)

    // 从卡片正文（元信息那一行）按下 = 要拖了：整窗禁选文字，松手解除
    const meta = card.querySelector('.cjoin__card-meta') as HTMLElement
    meta.dispatchEvent(new MouseEvent('pointerdown', at(120, 140)))
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(true)
    window.dispatchEvent(new MouseEvent('pointerup', at(120, 140)))
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(false)
  })

  it('点画布空白处 = 取消选中；拖画布（平移）不算点，选中留着', () => {
    const { onSelectTable } = renderPanel({ selectedAlias: 'a' })
    const canvas = document.querySelector('.jcanvas') as HTMLElement
    const at = (x: number, y: number) => ({ clientX: x, clientY: y, bubbles: true })
    // 拖 80px（平移视野）：不清选中
    canvas.dispatchEvent(new MouseEvent('pointerdown', at(40, 40)))
    canvas.dispatchEvent(new MouseEvent('pointerup', at(120, 60)))
    expect(onSelectTable).not.toHaveBeenCalled()
    // 原地点一下：清选中
    canvas.dispatchEvent(new MouseEvent('pointerdown', at(40, 40)))
    canvas.dispatchEvent(new MouseEvent('pointerup', at(41, 40)))
    expect(onSelectTable).toHaveBeenCalledWith(null)
  })

  it('点连线上的胶囊不算"点空白"（不会把选中清掉）', () => {
    const { onSelectTable } = renderPanel({ selectedAlias: 'b' })
    const pill = document.querySelector('.cjoin__pill') as HTMLElement
    pill.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    pill.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    expect(onSelectTable).not.toHaveBeenCalled()
  })

  it('卡片上就能改表名 / 换版本（A1：这两个入口原来只在左栏）', async () => {
    const onAliasRename = vi.fn()
    const onVersionChange = vi.fn()
    render(
      <CompositeJoinPanel
        sources={[
          {
            ...sources[0],
            versionId: 'v1',
            versions: [
              { value: 'v1', label: 'v1' },
              { value: 'v2', label: 'v2' },
            ],
          },
        ]}
        joins={{}}
        conflicts={[]}
        inertFragments={[]}
        onAliasRename={onAliasRename}
        onVersionChange={onVersionChange}
      />,
    )
    // 点标题就地改（回车 / 失焦即生效，与左栏那套一致）
    await userEvent.click(screen.getByRole('button', { name: '改卡片表名 订单明细 v1' }))
    const input = screen.getByRole('textbox', { name: '改卡片表名 订单明细 v1' })
    await userEvent.clear(input)
    await userEvent.type(input, '订单{Enter}')
    // 面板这一层是 (别名, 新名字) 的形状；卡片那一层只认「新名字」
    expect(onAliasRename).toHaveBeenCalledWith('a', '订单')
    // 元信息行上的版本下拉：换一个版本
    await userEvent.click(screen.getByRole('button', { name: '卡片版本 订单明细 v1' }))
    const list = await screen.findByRole('listbox', { name: '卡片版本 订单明细 v1' })
    await userEvent.click(within(list).getByRole('option', { name: 'v2' }))
    expect(onVersionChange).toHaveBeenCalledWith('a', 'v2')
  })

  it('点徽章 = 把这张表设为主表（主表那枚自己不可点）', async () => {
    const { onMakePrimary } = renderPanel()
    const badges = document.querySelectorAll('.cjoin__card-badge')
    expect(badges[0].tagName).toBe('SPAN')
    expect(badges[0].textContent).toBe('主表 a')
    await userEvent.click(screen.getByRole('button', { name: '设为主表 会员明细 v2' }))
    expect(onMakePrimary).toHaveBeenCalledWith('b')
  })

  it('卡内自己的控件不参与选中（点 ✕ / 徽章 / 连线胶囊不会顺手选中这张卡）', async () => {
    const { onSelectTable } = renderPanel()
    const card = document.querySelectorAll('.cjoin__card')[1] as HTMLElement
    await userEvent.click(card.querySelector('.cjoin__card-del') as HTMLElement)
    await userEvent.click(screen.getByRole('button', { name: '设为主表 会员明细 v2' }))
    await userEvent.click(document.querySelector('.cjoin__pill') as HTMLElement)
    expect(onSelectTable).not.toHaveBeenCalled()
  })

  it('没设条件的线：线照样挂着、胶囊写「未设条件」（点它能进去配）', () => {
    render(
      <CompositeJoinPanel
        sources={sources}
        joins={{}}
        onEditTable={vi.fn()}
        conflicts={[]}
        inertFragments={[]}
      />,
    )
    const card = document.querySelectorAll('.jcanvas__node')[1] as HTMLElement
    // 表别名照常给（它就在 SQL 里），不再有"未接上"这种状态
    expect(card.querySelector('.cjoin__card-badge')?.textContent).toBe('表别名 b')
    // 这条线还没配条件这件事，写在线上那枚胶囊上（不靠卡片图标表示）
    const pill = document.querySelector('.cjoin__pill') as HTMLElement
    expect(pill.tagName).toBe('BUTTON')
    expect(pill.className).toContain('cjoin__pill--empty')
    expect(pill.getAttribute('title')).toContain('还没设关联条件')
    // 线是**自动挂**出来的：一份来源一条
    expect(document.querySelectorAll('.jcanvas__edges path')).toHaveLength(1)
    expect(document.querySelectorAll('.cjoin__pill')).toHaveLength(1)
    // 画布下面**不再铺说明文字**：这条线还没设条件这件事，向导那边会说（「下一步」按住）
    expect(document.querySelector('.cjoin__note')).toBeNull()
    expect(document.querySelector('.jcanvas__alert')).toBeNull()
  })

  it('画布上"跑不顺"的事收进左上角那枚警告牌（这里用同名冲突举例）', () => {
    renderPanel({ conflicts: [{ alias: 'b', column: '站点', name: '站点', conflictWith: '站点' }] })
    const alert = document.querySelector('.jcanvas__alert') as HTMLElement
    expect(alert).not.toBeNull()
    fireEvent.click(alert)
    const tip = (document.querySelector('.jcanvas__alert-tip') as HTMLElement).textContent ?? ''
    // 结论一行（计数在前）+ 表名一行（不再是 `…：b.站点、b.城市…` 串在结论后面）
    expect(tip).toContain('1 个字段同名没进产物')
    expect(tip).toContain('b：站点')
    // 只说事实，不给"去哪儿点哪个按钮"的指示
    expect(tip).not.toMatch(/点画布|请切到|要去/)
  })

  it('星形分两列：主表在第 0 列，其余每一份来源都在第 1 列（没有第二层）', () => {
    const three: JoinPanelSource[] = [
      ...sources,
      { alias: 'c', columns: ['城市'], datasetName: '城市码', versionLabel: 'v1' },
    ]
    render(
      <CompositeJoinPanel
        sources={three}
        joins={{
          b: { type: 'LEFT', conditions: [] },
          c: { type: 'LEFT', conditions: [] },
        }}
        onEditTable={vi.fn()}
        conflicts={[]}
        inertFragments={[]}
      />,
    )
    const colOf = (i: number) =>
      Number(
        (document.querySelectorAll('.jcanvas__node')[i] as HTMLElement).style.left.replace(
          'px',
          '',
        ),
      )
    expect(colOf(0)).toBe(0)
    expect(colOf(1)).toBe(colOf(2)) // 星形：B、C 都在第 1 列
    // 两条线、两枚胶囊：一份非主表来源一条
    expect(document.querySelectorAll('.jcanvas__edges path')).toHaveLength(2)
    expect(document.querySelectorAll('.cjoin__pill')).toHaveLength(2)
  })

  it('三份来源：每条线都是主表出发的实线，没有虚线引用那回事', () => {
    const three: JoinPanelSource[] = [
      ...sources,
      { alias: 'c', columns: ['城市'], datasetName: '城市码', versionLabel: 'v1' },
    ]
    render(
      <CompositeJoinPanel
        sources={three}
        joins={{
          b: {
            type: 'LEFT',
            conditions: [{ left: 'a.站点', op: '=', right: 'b.城市' }],
          },
          c: {
            type: 'INNER',
            conditions: [{ left: 'a.站点', op: '=', right: 'c.城市' }],
          },
        }}
        onEditTable={vi.fn()}
        conflicts={[]}
        inertFragments={[]}
      />,
    )
    const paths = [...document.querySelectorAll('.jcanvas__edges path')]
    // 两条线（a→b、a→c）：一条 JOIN 一条线，画布与生成的 SQL 一一对应
    expect(paths).toHaveLength(2)
    expect(paths.every((p) => p.getAttribute('stroke-dasharray') === null)).toBe(true)
    expect(document.querySelectorAll('.cjoin__pill')).toHaveLength(2)
    const colOf = (i: number) =>
      Number(
        (document.querySelectorAll('.jcanvas__node')[i] as HTMLElement).style.left.replace(
          'px',
          '',
        ),
      )
    expect(colOf(1)).toBe(colOf(2))
    // 两条线都设了条件 → 两枚胶囊都不是"未设条件"那一档
    for (const el of document.querySelectorAll('.cjoin__pill')) {
      expect(el.className).not.toContain('cjoin__pill--empty')
    }
  })

  it('拖动时整窗禁选文字、松手解除（不然会把底下的文案拖蓝）', () => {
    renderPanel()
    const head = document.querySelector('.cjoin__card-head') as HTMLElement
    head.dispatchEvent(new MouseEvent('pointerdown', { clientX: 300, clientY: 200, bubbles: true }))
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(true)

    const node = document.querySelectorAll('.jcanvas__node')[1] as HTMLElement
    node.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    expect(document.body.classList.contains('is-dragging-canvas')).toBe(false)
  })

  it('空白处滚轮缩放画布，幅度是"细"的（一格不超过 8%）', () => {
    renderPanel()
    const layer = document.querySelector('.jcanvas__layer') as HTMLElement
    const before = Number(layer.style.zoom || 1)
    act(() => {
      document
        .querySelector('.jcanvas')!
        .dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    })

    const after = Number(layer.style.zoom)
    expect(after).toBeGreaterThan(before)
    // 原来固定 12%/事件，鼠标滚一格就跳一大截
    expect(after / before).toBeLessThanOrEqual(1.081)
  })

  it('在卡片里滚动（字段列表）不缩放画布', () => {
    renderPanel()
    const layer = document.querySelector('.jcanvas__layer') as HTMLElement
    const before = layer.style.zoom
    const head = document.querySelector('.cjoin__card-head') as HTMLElement
    head.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    expect(layer.style.zoom).toBe(before)
  })

  it('配了但没生效的片段：收进左下角那枚警告牌，**点一下**才展开（展开的内容在图标右侧）', () => {
    renderPanel({ inertFragments: ['类型转换的列「a.站点」不在输出列里（重名被跳过），没有生效'] })
    const alert = document.querySelector('.jcanvas__alert') as HTMLElement
    expect(alert).not.toBeNull()
    expect(alert.querySelector('svg')?.getAttribute('class')).toContain('lucide-circle-alert')
    // 它是**按钮**（用户："是 hover 显示的，改成点击展开具体提示"），收起时 aria-expanded=false
    expect(alert.tagName).toBe('BUTTON')
    expect(alert.getAttribute('aria-expanded')).toBe('false')
    // 平时收着：**只有那枚带底的小方块**，一个字都不摆（文字块根本没渲染）
    expect(document.querySelector('.jcanvas__alert-tip')).toBeNull()
    // 事实挂在容器的 aria-label 上（读屏读得到，屏幕上不铺文字）
    expect(alert.getAttribute('aria-label')).toContain('没有生效')
    // **hover 不再展开**（用户点名要改掉的那条）
    fireEvent.mouseOver(alert)
    expect(document.querySelector('.jcanvas__alert-tip')).toBeNull()
    // 点一下才展开：文字以**白底块**出现
    fireEvent.click(alert)
    const tip = document.querySelector('.jcanvas__alert-tip') as HTMLElement
    expect(tip).not.toBeNull()
    expect(alert.getAttribute('aria-expanded')).toBe('true')
    expect(tip.textContent).toContain('没有生效')
    // 再点一下收起（开关，不是一次性的）
    fireEvent.click(alert)
    expect(document.querySelector('.jcanvas__alert-tip')).toBeNull()
  })

  it('点**任何别处**都把展开的提示收起来（点空白 / 点卡片都算）', () => {
    renderPanel({ inertFragments: ['类型转换的列「a.站点」不在输出列里（重名被跳过），没有生效'] })
    const tip = () => document.querySelector('.jcanvas__alert-tip')
    const open = () => fireEvent.click(document.querySelector('.jcanvas__alert') as HTMLElement)

    // 点画布空白
    open()
    expect(tip()).not.toBeNull()
    const canvas = document.querySelector('.jcanvas') as HTMLElement
    fireEvent.pointerDown(canvas, { clientX: 40, clientY: 40 })
    fireEvent.pointerUp(canvas, { clientX: 41, clientY: 40 })
    expect(tip()).toBeNull()

    // 点**卡片**（用户："现在我点击了卡片……不会关闭这个"）
    open()
    expect(tip()).not.toBeNull()
    fireEvent.pointerDown(document.querySelectorAll('.jcanvas__node')[0] as HTMLElement, {
      clientX: 200,
      clientY: 120,
    })
    expect(tip()).toBeNull()

    // 提示框**自己**里点/滚不该把它关掉（要能滚、能选字）
    open()
    const box = tip() as HTMLElement
    fireEvent.pointerDown(box, { clientX: 260, clientY: 140 })
    expect(tip()).not.toBeNull()
  })

  it('在提示框里滚轮 = 滚它自己的内容，不缩放画布', () => {
    renderPanel({ inertFragments: ['类型转换的列「a.站点」不在输出列里（重名被跳过），没有生效'] })
    const layer = document.querySelector('.jcanvas__layer') as HTMLElement
    const before = layer.style.zoom
    fireEvent.click(document.querySelector('.jcanvas__alert') as HTMLElement)
    const box = document.querySelector('.jcanvas__alert-tip') as HTMLElement
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    expect(layer.style.zoom).toBe(before)
  })

  it('牌子上**根因先报**：线还没接上排在字段同名前面（用户："为什么会先报字段的错呢"）', () => {
    renderPanel({
      conflicts: [{ alias: 'b', column: '站点', name: '站点', conflictWith: '站点' }],
      // 向导把"还没设条件的线"作为补充事实放进来，权重 1（同名冲突是 2）
      extraNotices: [
        { title: '1 条连线还没设条件', groups: [{ label: '', items: ['b'] }], rank: 1 },
      ],
    })
    fireEvent.click(document.querySelector('.jcanvas__alert') as HTMLElement)
    const titles = [...document.querySelectorAll('.jcanvas__alert-title')].map(
      (el) => el.textContent ?? '',
    )
    expect(titles[0]).toContain('还没设条件')
    expect(titles[1]).toContain('同名')
  })

  it('明细压缩成两行：结论一行 + 表名一行（表名后面跟样本列名和个数）', () => {
    const many: FieldConflict[] = [
      ...['站点', '城市', '区域'].map((column) => ({
        alias: 'b',
        column,
        name: column,
        conflictWith: column,
      })),
      ...['站点', '城市', '区域', '门店'].map((column) => ({
        alias: 'c',
        column,
        name: column,
        conflictWith: column,
      })),
    ]
    renderPanel({ conflicts: many })
    fireEvent.click(document.querySelector('.jcanvas__alert') as HTMLElement)
    // 结论一行：计数是全量（7 条）
    expect(document.querySelector('.jcanvas__alert-title')?.textContent).toBe(
      '7 个字段同名没进产物',
    )
    // 表名一行/表：`表名：样本列名、样本列名等 N 个`（每张表最多摆 2 个列名）
    const lines = [...document.querySelectorAll('.jcanvas__alert-table')].map(
      (el) => el.textContent ?? '',
    )
    expect(lines).toEqual(['b：站点、城市等 3 个', 'c：站点、城市等 4 个'])
    // 列名清单**不再铺在牌子上**（就地那行红字才是权威）
    expect(document.querySelectorAll('.jcanvas__alert-item')).toHaveLength(0)
    // 只有两三个时不留省略号那截（没有"等 N 个"可等）
    expect(lines.map((l) => l.includes('等'))).toEqual([true, true])
  })

  it('一张表只有一两个重名列时，那一行就写全，不带"等 N 个"', () => {
    renderPanel({
      conflicts: [
        { alias: 'b', column: '站点', name: '站点', conflictWith: '站点' },
        { alias: 'b', column: '城市', name: '城市', conflictWith: '城市' },
      ],
    })
    fireEvent.click(document.querySelector('.jcanvas__alert') as HTMLElement)
    const lines = [...document.querySelectorAll('.jcanvas__alert-table')].map(
      (el) => el.textContent ?? '',
    )
    expect(lines).toEqual(['b：站点、城市'])
    // 拆成多行那句（表名重复两遍那种）已经没了
    expect(document.querySelector('.jcanvas__alert-group-label')).toBeNull()
  })

  it('同名没进产物的列：警告牌里只说事实（不教用户去哪儿做什么）', () => {
    renderPanel({ conflicts: [{ alias: 'b', column: '站点', name: '站点', conflictWith: '站点' }] })
    const alert = document.querySelector('.jcanvas__alert') as HTMLElement
    fireEvent.click(alert)
    const pop = document.querySelector('.jcanvas__alert-tip') as HTMLElement
    // 结论一行 + 表名一行（表名只写一次，不跟着每条列名重复）
    expect(pop.querySelector('.jcanvas__alert-title')?.textContent).toBe('1 个字段同名没进产物')
    const lines = [...pop.querySelectorAll('.jcanvas__alert-table')]
    expect(lines.map((el) => el.textContent)).toEqual(['b：站点'])
    // 那一整句留在 title 里（截断了也查得到）
    expect(lines[0].getAttribute('title')).toBe('b：站点')
    const tip = pop.textContent ?? ''
    expect(tip).not.toContain('自定义 SQL')
    // 也不给指示（"去……点……"）：只写发生了什么
    expect(tip).not.toContain('去')
    expect(tip).not.toContain('点击')
  })
})

/**
 * 卡片字段列表 = **产物列的唯一作者面**（C1）：行首那枚勾决定这一列进不进产物，
 * 点字段名就地改它在产物里的名字。右列「输出字段」只读地跟着它（C2）。
 */
describe('卡片字段列表：勾 / 全选全不选 / 就地改名', () => {
  const fieldSources: JoinPanelSource[] = [
    {
      alias: 'a',
      columns: ['订单ID', '站点', 'gmv'],
      datasetName: '订单明细',
      versionLabel: 'v1',
      fields: [
        { column: '订单ID', name: '订单ID', visible: false },
        { column: '站点', name: '站点名', visible: true },
        { column: 'gmv', name: 'gmv', visible: true },
      ],
    },
    {
      alias: 'b',
      columns: ['会员ID', '城市'],
      datasetName: '会员明细',
      versionLabel: 'v2',
      fields: [
        // 与主表那列同名、又没起名字：**没进产物**，这一行标红（tick 照常能点）
        { column: '会员ID', name: '会员ID', visible: false, conflict: '与「站点」同名，没进产物' },
        { column: '城市', name: '城市', visible: true },
      ],
    },
  ]

  function renderFields() {
    const onFieldToggle = vi.fn()
    const onFieldRename = vi.fn()
    render(
      <CompositeJoinPanel
        sources={fieldSources}
        joins={{}}
        conflicts={[]}
        inertFragments={[]}
        onFieldToggle={onFieldToggle}
        onFieldRename={onFieldRename}
      />,
    )
    return { onFieldToggle, onFieldRename }
  }

  /** 展开第 i 张卡的字段列表。 */
  async function expand(i: number) {
    const cards = document.querySelectorAll('.jcanvas__node')
    const more = within(cards[i] as HTMLElement).getByRole('button', { name: /个字段/ })
    await userEvent.click(more)
    return cards[i] as HTMLElement
  }

  it('每行行首一枚 tick box；表头那枚一键全不选 / 全选（只管这一屏看得见的行）', async () => {
    const { onFieldToggle } = renderFields()
    const card = await expand(0)
    const ticks = () => Array.from(card.querySelectorAll('.cjoin__col-tick')) as HTMLInputElement[]
    // 行首 3 行 + 表头 1 枚
    expect(ticks()).toHaveLength(4)
    expect((card.querySelector('.cjoin__col-tick--all') as HTMLInputElement).checked).toBe(false)

    // 表头那枚是全选 / 全不选：不全勾时点一下 = 全选（只对**没勾的那一行**发一次）
    await userEvent.click(card.querySelector('.cjoin__col-tick--all') as HTMLElement)
    expect(onFieldToggle).toHaveBeenCalledWith('a', '订单ID', true)
    expect(onFieldToggle).toHaveBeenCalledTimes(1)

    onFieldToggle.mockClear()
    // 行首那枚：勾/去这一列
    await userEvent.click(within(card).getByLabelText('保留字段 a.gmv'))
    expect(onFieldToggle).toHaveBeenCalledWith('a', 'gmv', false)
  })

  it('同名没进产物的行：标红、hover 说清原因，但勾照常能点（勾掉也是一种了结）', async () => {
    const { onFieldToggle } = renderFields()
    const card = await expand(1)
    const tick = within(card).getByLabelText('保留字段 b.会员ID') as HTMLInputElement
    expect(tick).not.toBeDisabled()
    expect(tick.checked).toBe(false)
    expect(tick.getAttribute('title')).toBe('与「站点」同名，没进产物')
    // 标红的那一行：名字也挂在同一句事实上（不是让人猜为什么这列不见了）
    const row = card.querySelector('.cjoin__col--conflict') as HTMLElement
    expect(row).not.toBeNull()
    expect(row.getAttribute('title')).toContain('与「站点」同名，没进产物')
    // 勾上这一列照常发出去（用户自己会让它进产物，或者干脆勾掉——两条路都算）
    await userEvent.click(tick)
    expect(onFieldToggle).toHaveBeenCalledWith('b', '会员ID', true)
  })

  it('点字段名就地改（回车 / 失焦生效），改的是**产物里的名字**', async () => {
    const { onFieldRename } = renderFields()
    const card = await expand(0)
    // 行上显示的是产物里的名字（改过名的那一列显示改过的名字）
    expect(within(card).getByRole('button', { name: '字段名 a.站点' }).textContent).toBe('站点名')
    await userEvent.click(within(card).getByRole('button', { name: '字段名 a.站点' }))
    const input = within(card).getByLabelText('改字段名 a.站点') as HTMLInputElement
    expect(input.value).toBe('站点名')
    await userEvent.clear(input)
    await userEvent.type(input, '站点{Enter}')
    expect(onFieldRename).toHaveBeenCalledWith('a', '站点', '站点')
    // 名字清空 = 不改（回退成列名由宿主那份投影兜底），不该写一个空名字进去
    onFieldRename.mockClear()
    await userEvent.click(within(card).getByRole('button', { name: '字段名 a.gmv' }))
    const again = within(card).getByLabelText('改字段名 a.gmv')
    await userEvent.clear(again)
    await userEvent.tab()
    expect(onFieldRename).not.toHaveBeenCalled()
  })

  it('搜索结果也照着勾：表头那枚全不选只碰这一屏列出来的行', async () => {
    const { onFieldToggle } = renderFields()
    const card = await expand(0)
    await userEvent.type(within(card).getByLabelText('搜索 订单明细 的字段'), '站点')
    const rows = card.querySelectorAll('.cjoin__col')
    expect(rows).toHaveLength(1)
    await userEvent.click(card.querySelector('.cjoin__col-tick--all') as HTMLElement)
    expect(onFieldToggle).toHaveBeenCalledTimes(1)
    expect(onFieldToggle).toHaveBeenCalledWith('a', '站点', false)
  })

  it('折起来那一行写的是**总字段数**（不扣掉关联键那几个），点它照样进得来', async () => {
    const onFieldToggle = vi.fn()
    const bridged: JoinPanelSource[] = [
      {
        alias: 'a',
        columns: ['订单ID'],
        datasetName: '订单明细',
        versionLabel: 'v1',
        fields: [{ column: '订单ID', name: '订单ID', visible: true }],
      },
      {
        alias: 'b',
        columns: ['订单ID'],
        datasetName: '明细',
        versionLabel: 'v1',
        fields: [{ column: '订单ID', name: '订单ID', visible: false }],
      },
    ]
    render(
      <CompositeJoinPanel
        sources={bridged}
        // 两张表都只有「订单ID」，它就是关联键 —— 那一行仍写「＋ 1 个字段」（总列数）
        joins={{
          b: { type: 'LEFT', conditions: [{ left: 'a.订单ID', op: '=', right: 'b.订单ID' }] },
        }}
        conflicts={[]}
        inertFragments={[]}
        onFieldToggle={onFieldToggle}
      />,
    )
    const card = document.querySelectorAll('.cjoin__card')[0] as HTMLElement
    expect(card.querySelector('.cjoin__key-name')?.textContent).toBe('订单ID')
    // 用户："有了链接键后，+ xx字段就会去掉链接键的那个数量…就展示总字段数就好了"
    expect(within(card).getByRole('button', { name: '＋ 1 个字段' })).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: '＋ 1 个字段' }))
    await userEvent.click(within(card).getByLabelText('保留字段 a.订单ID'))
    expect(onFieldToggle).toHaveBeenCalledWith('a', '订单ID', false)
  })
})
