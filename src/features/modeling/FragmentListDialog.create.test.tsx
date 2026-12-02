import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/**
 * Monaco 在 jsdom 里起不来，按老办法换成一段 textarea（值/回调照旧）。
 * 顺带把 props 记下来：高级档到底有没有把"来源表 + 列"喂给补全，只有从这里量得到。
 */
const editorProps: { current: Record<string, unknown> | null } = { current: null }
/** 卡片对编辑器做的两件事（格式化 / 往光标处插字段）都在这里留痕。 */
const editorCalls: { format: number; inserted: string[] } = { format: 0, inserted: [] }
vi.mock('../import/SqlMonacoEditor', async () => {
  const { forwardRef, useImperativeHandle } = await import('react')
  return {
    SqlMonacoEditor: forwardRef(function MockSqlEditor(
      props: { value: string; onChange: (v: string) => void },
      ref,
    ) {
      editorProps.current = props as unknown as Record<string, unknown>
      useImperativeHandle(
        ref,
        () => ({
          format: () => {
            editorCalls.format += 1
          },
          insertText: (text: string) => {
            editorCalls.inserted.push(text)
          },
        }),
        [],
      )
      return (
        <textarea
          aria-label="表达式"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )
    }),
  }
})

import { FragmentListDialog, type DialogSource } from './FragmentListDialog'
import type { Fragment, JoinMap } from '../../lib/joinBuilder'

/**
 * 「筛选 / 新建字段」两个列表弹窗。
 *
 * 两条主线：
 * 1. **信息读得懂**：一行里看出"改了什么、来源是哪张表的哪一列"，两条创作路径共用同一个
 *    `来源` 口径（可视化字段显示引用到的表/列，手写 SQL 的派生列显示 `SQL 手写`）；
 * 2. **改的是草稿**：新建 / 改 / 删都只动副本，`保存` 才写回；`✕ / Esc / 遮罩` 一个字符都不写回；
 *    保存时没填完的行会被抖出来并提示。
 *
 * 生成 SQL 的那半条链路在 `lib/joinBuilder.test.ts` 里测，不在这里重复。
 */

const sources: DialogSource[] = [
  {
    alias: '订单明细',
    datasetName: '订单明细',
    columns: ['订单ID', 'gmv', '站点'],
    // 列类型：界面拿它把算不了的**置灰**（文本列不给求和/平均值）
    dtypes: { 订单ID: 'integer', gmv: 'decimal', 站点: 'string' },
  },
  {
    alias: '会员',
    datasetName: '会员明细',
    columns: ['会员ID', '城市'],
    dtypes: { 会员ID: 'integer', 城市: 'string' },
  },
]

/**
 * 受控壳（跟向导里一样）：草稿在弹窗里，`保存` 才回传——所以这里也要真的把回传落成状态，
 * 这样"保存之后 / 再打开还是不是它"才量得出来。
 */
/**
 * 这份关联的线：主表 = 数组里的第一份（订单明细），所以「会员」在 SQL 里是 `b`——
 * 清单里那句生成 SQL 就是按这套算出来的。
 */
const joins: JoinMap = {
  会员: { type: 'LEFT', conditions: [{ left: '订单明细.订单ID', op: '=', right: '会员.会员ID' }] },
}

function renderDialog(
  overrides: {
    kind?: 'filter' | 'field'
    fragments?: Fragment[]
    sql?: string
    sources?: DialogSource[]
    joins?: JoinMap
  } = {},
) {
  const onChange = vi.fn()
  const onClose = vi.fn()

  function Harness() {
    const [fragments, setFragments] = useState<Fragment[]>(overrides.fragments ?? [])
    return (
      <FragmentListDialog
        kind={overrides.kind ?? 'filter'}
        fragments={fragments}
        sources={overrides.sources ?? sources}
        sql={overrides.sql ?? ''}
        joins={overrides.joins ?? joins}
        onChange={(next) => {
          onChange(next)
          setFragments(next)
        }}
        onClose={onClose}
      />
    )
  }

  render(<Harness />)
  return { onChange, onClose }
}

/**
 * 某一行的 DOM（`.flist__row`）。
 *
 * `label` 传**名称列**里的那一段（列名 / 新列名）；完整引用（`别名.列`）在 title 与按钮的
 * aria-label 上。
 */
/** 列表里的一行。编辑卡开着时列表被标成 aria-hidden（模态：背后的不可达），所以带上 hidden。 */
function rowOf(label: string): HTMLElement {
  const row = screen
    .getAllByRole('listitem', { hidden: true })
    .find((li) => li.querySelector('.flist__name')?.textContent === label)
  if (!row) throw new Error(`找不到「${label}」那一行`)
  return row
}

/**
 * 点**列表底部**那枚「保存」。
 *
 * 为什么不能直接 `screen.getByRole('button', { name: '保存' })`：编辑卡右上角也有一枚同名的
 * （它只管"这一条填完了、回列表"），卡片开着时两枚会撞车——所以这里收进 `.flist__foot` 那一格。
 */
/** 列表那枚「保存」（编辑卡开着时列表是 aria-hidden，带上 hidden 才找得到；验的是同一个口径）。 */
const save = () =>
  userEvent.click(
    within(document.querySelector('.flist__foot') as HTMLElement).getByRole('button', {
      name: '保存',
      hidden: true,
    }),
  )

describe('新建字段列表弹窗 · 新建与计算', () => {
  it('底部是三枚 icon only、靠右：新建 / 清除所有 / 保存', () => {
    renderDialog({ kind: 'field' })
    const foot = document.querySelector('.flist__foot') as HTMLElement
    const buttons = [...foot.querySelectorAll('button')]
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      '新建字段',
      '清除所有',
      '保存',
    ])
    for (const b of buttons) {
      expect((b.textContent ?? '').trim()).toBe('')
      expect(b.className).toContain('btn--tool')
      expect(b.className).toContain('btn--icon')
    }
    // 靠右：提示位（spacer）在它们左边
    expect(foot.querySelector('.phead__spacer')).not.toBeNull()
  })

  it('三枚按钮的图标是用户点名的那三个：＋ / 垃圾桶 / 存盘', () => {
    renderDialog({ kind: 'field' })
    const svgOf = (label: string) =>
      screen.getByRole('button', { name: label }).querySelector('svg')?.getAttribute('class') ?? ''
    expect(svgOf('新建字段')).toContain('lucide-plus')
    // 用户："删除所有改成 trash，保存改成 save"
    expect(svgOf('清除所有')).toContain('lucide-trash-2')
    expect(svgOf('保存')).toContain('lucide-save')
  })

  it('新建字段那一页的确认卡说的是"字段"（措辞跟着这一页走）', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [
        { kind: 'derive', name: '毛利率', expression: 'a."gmv" * 0.8' },
        { kind: 'cast', field: '订单明细.gmv', target: 'DECIMAL(18,4)' },
      ],
    })
    await userEvent.click(screen.getByRole('button', { name: '清除所有' }))
    const card = screen.getByRole('dialog', { name: '清除所有新建字段' })
    expect(within(card).getByText('是否确认清除 2 个新建字段？')).toBeInTheDocument()

    // 确认即写回（不再需要点一次「保存」）
    await userEvent.click(within(card).getByRole('button', { name: '清除' }))
    expect(onChange).toHaveBeenCalledWith([])
  })

  it('新建字段：建出来的是**空的「计算」**，参数在编辑卡里选（保存先被拦下）', async () => {
    const { onChange } = renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    // 列表只展示：一条带**自动编号名字**的计算行（`未命名字段1`）
    expect(rowOf('未命名字段1')).toBeInTheDocument()
    // 行里那枚小徽章写着大类（"计算"）
    expect(within(rowOf('未命名字段1')).getByText('计算')).toBeInTheDocument()
    // 编辑卡当场打开：大类 + 名字 + 来源表/字段/去重/计算方式/窗口
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    // 名字给的是自动编号（设计稿定的），参数全空
    expect(within(card).getByLabelText('字段名')).toHaveValue('未命名字段1')
    expect(within(card).getByRole('button', { name: '来源表' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '去重' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '求和' })).toBeInTheDocument()
    // 没填完 → 卡片里的「保存」自己被拦下（不关卡片，把头一抖并说清缺什么）
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(screen.getByRole('dialog', { name: '编辑字段' })).toBeInTheDocument()
    expect(within(card).getByText('还没选来源表')).toBeInTheDocument()
    expect(card.querySelector('.fcard__head--shake')).not.toBeNull()

    // 列表那枚「保存」同样拦（口径是同一个 `fieldProblem`）
    await save()
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText(/没填完/)).toBeInTheDocument()
  })

  it('卡片里的「保存」也查必填项：填上缺的那格，提示自己就消失', async () => {
    renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    // 名字是自动编号（有默认）→ 先不说名字；清掉才是"还没起名字"
    expect(within(card).getByLabelText('字段名')).toHaveValue('未命名字段1')
    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(within(card).getByText('还没起名字')).toBeInTheDocument()

    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '求和(金额)')
    expect(within(card).queryByText('还没起名字')).toBeNull()
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(within(card).getByText('还没选来源表')).toBeInTheDocument()

    // 选了来源表（字段会跟着落在这张表的第一个字段上，与计算档同一个约定）→ 还缺「计算方式」
    await userEvent.click(within(card).getByRole('button', { name: '来源表' }))
    await userEvent.click(await screen.findByRole('option', { name: '订单明细' }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(within(card).getByText('还没选计算方式')).toBeInTheDocument()

    // 选上计算方式 → 还缺字段（换表之后字段**空着等选**，不替你选）
    await userEvent.click(within(card).getByRole('button', { name: '计数' }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(within(card).getByText('还没选字段')).toBeInTheDocument()

    // 选上字段 → 配齐了，卡片自己关掉、回列表
    await userEvent.click(within(card).getByRole('button', { name: '字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^gmv/ }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(screen.queryByRole('dialog', { name: '编辑字段' })).toBeNull()
  })

  it('计算档：选表 → 选字段 → 选算法 → 存下来的是 agg 片段（默认套窗口）', async () => {
    const { onChange } = renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '求和(金额)')
    await userEvent.click(within(card).getByRole('button', { name: '来源表' }))
    await userEvent.click(await screen.findByRole('option', { name: '订单明细' }))
    await userEvent.click(within(card).getByRole('button', { name: '字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^gmv/ }))
    await userEvent.click(within(card).getByRole('button', { name: '求和' }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await save()

    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'agg',
        table: '订单明细',
        field: 'gmv',
        fn: 'sum',
        distinct: false,
        window: true,
        name: '求和(金额)',
      },
    ])
  })

  it('字段档整行都给手型光标（连「来源」那一列也是入口，不然看着像点不动）', () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    const row = rowOf('求和(金额)')
    const head = row.querySelector('.flist__row-head') as HTMLElement
    expect(head.className).toContain('flist__row-head--click')
    // 「来源」那一格确实在这个"整行"里（点它走的就是整行那条路）
    expect(head.querySelector('.flist__origin')).not.toBeNull()
  })

  it('筛选档不给这个手型（它的入口就是行主体那枚按钮，右边几枚 icon 周围不该看着能点）', () => {
    renderDialog({
      kind: 'filter',
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    const head = rowOf('gmv').querySelector('.flist__row-head') as HTMLElement
    expect(head.className).not.toContain('flist__row-head--click')
  })

  it('字段设置那几档的顺序：改类型 / 计算 / 维度 / 分桶 ──（分隔线）── 高级（自定义SQL）', async () => {
    renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.click(within(card).getByRole('button', { name: '字段设置' }))

    const list = await screen.findByRole('listbox', { name: '字段设置' })
    expect(
      within(list)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['改类型', '计算', '维度', '分桶', '高级（自定义SQL）'])
    // 分隔线只有一条，而且正好在「分桶」与「高级」之间（它不是选项，所以不参与上下键）
    const kids = [...list.children]
    const sepAt = kids.findIndex((k) => k.classList.contains('sel__sep'))
    expect(kids.filter((k) => k.classList.contains('sel__sep'))).toHaveLength(1)
    expect(kids[sepAt - 1].textContent).toBe('分桶')
    expect(kids[sepAt + 1].textContent).toBe('高级（自定义SQL）')
  })

  it('计算档的参数**一个控件一行**：来源表与字段各占一行（用户："这俩拆成两行吧"）', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    const rows = [...card.querySelectorAll('.fcard__row')]
    const rowOf = (label: string) =>
      rows.find((r) => r.querySelector('.fcard__label')?.textContent === label)
    for (const label of ['来源表', '字段', '计算方式']) {
      const row = rowOf(label)
      expect(row).toBeTruthy()
      // 这一行里**只有**它自己那个控件（并排挤一行时，长表名 + 长列名都得省略号）
      expect(row!.querySelectorAll('.sel, .fcard__chips').length).toBe(1)
    }
  })

  it('计算档里有一条分界线：上面是"怎么算"（来源表/字段/计算方式），下面是"算法选项与分组"', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    const seps = card.querySelectorAll('.fcard__sep')
    expect(seps).toHaveLength(1)
    // 它在计算方式那一行**下面**、在「去重」那一行**上面**
    const prev = seps[0].previousElementSibling as HTMLElement
    const next = seps[0].nextElementSibling as HTMLElement
    expect(prev.textContent).toContain('计算方式')
    expect(within(next).getByRole('button', { name: '去重' })).toBeInTheDocument()
  })

  it('上一格还没选字段：＋ **不给加新行**，抖那一格并说一句', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    await userEvent.click(within(card).getByRole('button', { name: '添加分组依据' }))
    const partOf = () =>
      (within(card).getByRole('button', { name: '分组依据第 1 个字段' }) as HTMLElement).closest(
        '.fcard__part',
      ) as HTMLElement
    expect(within(card).getByRole('button', { name: '分组依据第 1 个字段' }).textContent).toContain(
      '选字段', // 还没选
    )

    // 再点 ＋：加不出第二行，抖的是那一格，并且说清是什么事
    await userEvent.click(within(card).getByRole('button', { name: '添加分组依据' }))
    expect(within(card).queryByRole('button', { name: '分组依据第 2 个字段' })).toBeNull()
    // 抖动靠重挂那一格来重放（key 里揉了 tick），所以这里要**重新拿一次**节点
    expect(partOf().className).toContain('fcard__part--shake')
    expect(partOf().className).toContain('fcard__part--missing')
    expect(within(card).getByText('还没选字段')).toBeInTheDocument()

    // 选上字段之后就能再加一行了
    await userEvent.click(within(card).getByRole('button', { name: '分组依据第 1 个字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^站点/ }))
    await userEvent.click(within(card).getByRole('button', { name: '添加分组依据' }))
    expect(within(card).getByRole('button', { name: '分组依据第 2 个字段' })).toBeInTheDocument()
  })

  it('移除 ✕ 在**框里**（紧挨下拉箭头），静止红底红字、hover 走共享的那套', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.click(within(card).getByRole('button', { name: '添加分组依据' }))

    const part = (
      within(card).getByRole('button', { name: '分组依据第 1 个字段' }) as HTMLElement
    ).closest('.fcard__part') as HTMLElement
    const del = within(part).getByRole('button', { name: '移除分组依据第 1 个字段' })
    // 那枚 ✕ 与下拉**同在一个框里**（这就是"做到框里"）：它自己是红底那一档
    expect(part.querySelector('.sel')).not.toBeNull()
    expect(del.parentElement).toBe(part)
    expect(del.className).toContain('fcard__part-del')
    expect(del.className).toContain('iconbtn--danger')
  })

  it('「去重」与「窗口函数」是**二选一**（两枚都点得动，点哪个另一个取消）；关掉窗口后分组依据收起', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    const btn = (name: string) => within(card).getByRole('button', { name })

    // 默认套窗口
    expect(btn('窗口函数')).toHaveAttribute('aria-pressed', 'true')
    expect(btn('去重')).toHaveAttribute('aria-pressed', 'false')
    expect(btn('去重')).toBeEnabled() // 不灰：算法支持去重
    expect(within(card).getByText('分组依据')).toBeInTheDocument()

    // 点去重 → 窗口自己取消（去重与窗口不共存）
    await userEvent.click(btn('去重'))
    expect(btn('去重')).toHaveAttribute('aria-pressed', 'true')
    expect(btn('窗口函数')).toHaveAttribute('aria-pressed', 'false')
    // 不套窗口了 → 分组依据没有意义，收起来
    expect(within(card).queryByText('分组依据')).toBeNull()

    // 点窗口函数 → 去重自己取消，分组依据回来
    await userEvent.click(btn('窗口函数'))
    expect(btn('窗口函数')).toHaveAttribute('aria-pressed', 'true')
    expect(btn('去重')).toHaveAttribute('aria-pressed', 'false')
    expect(within(card).getByText('分组依据')).toBeInTheDocument()

    // 再点一次窗口 → 两枚都不亮（既不套窗口也不去重）
    await userEvent.click(btn('窗口函数'))
    expect(btn('窗口函数')).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(btn('保存'))
    expect(rowOf('求和(金额)').querySelector('.flist__sql')?.textContent).toBe('SUM(a."gmv")')
    await save()
    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'agg',
        table: '订单明细',
        field: 'gmv',
        fn: 'sum',
        name: '求和(金额)',
        distinct: false,
        window: false,
      },
    ])
  })

  it('选了「去重」那一侧：生成的是不带 OVER 的那句（窗口被它顶掉了）', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.click(within(card).getByRole('button', { name: '去重' }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))

    expect(rowOf('求和(金额)').querySelector('.flist__sql')?.textContent).toBe(
      'SUM(DISTINCT a."gmv")',
    )
    await save()
    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'agg',
        table: '订单明细',
        field: 'gmv',
        fn: 'sum',
        name: '求和(金额)',
        distinct: true,
        window: false,
      },
    ])
  })

  it('用户选的「不套窗口」不会被偷偷改写（打开卡片看一眼再保存，还是 false）', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [
        {
          kind: 'agg',
          table: '订单明细',
          field: 'gmv',
          fn: 'sum',
          window: false,
          name: '求和(金额)',
        },
      ],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    expect(within(card).getByRole('button', { name: '窗口函数' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await save()
    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'agg',
        table: '订单明细',
        field: 'gmv',
        fn: 'sum',
        name: '求和(金额)',
        window: false,
      },
    ])
  })

  it('新建的计算字段**不预选计算方式**：六枚都不亮、去重也点不了、保存被拦（不给默认）', async () => {
    const { onChange } = renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '合计')

    // 六枚都没亮（默认不替你选）
    for (const label of ['求和', '计数', '平均值', '最大值', '最小值', '行数']) {
      expect(within(card).getByRole('button', { name: label })).toHaveAttribute(
        'aria-pressed',
        'false',
      )
    }
    // 计算方式还没选 → 去重**不去灰**（那时谈不上"支持不支持"；别让人以为点不动）
    expect(within(card).getByRole('button', { name: '去重' })).toBeEnabled()

    // 选了来源表：字段**空着等选**（不替你落到第一个列上）→ 仍缺计算方式
    await userEvent.click(within(card).getByRole('button', { name: '来源表' }))
    await userEvent.click(await screen.findByRole('option', { name: /^订单明细/ }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(within(card).getByText('还没选计算方式')).toBeInTheDocument()

    // 列表那枚「保存」同样拦（同一个口径），而且列表那一行就写着"还没选计算方式"
    expect(within(rowOf('合计')).getByText(/还没选计算方式/)).toBeInTheDocument()
    await save()
    expect(onChange).not.toHaveBeenCalled()

    // 再选上「计数」与字段 → 一切都通了
    await userEvent.click(within(card).getByRole('button', { name: '计数' }))
    await userEvent.click(within(card).getByRole('button', { name: '字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^gmv/ }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await save()
    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'agg',
        table: '订单明细',
        field: 'gmv',
        window: true,
        name: '合计',
        fn: 'count',
        distinct: false,
      },
    ])
  })

  it('选了算不了的算法（文本列 + 求和）：那一枚仍亮着，但**保存被拦**并说清是哪一列', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [
        // 站点是 string：求和算不了
        { kind: 'agg', table: '订单明细', field: '站点', fn: 'sum', name: '站点合计' },
      ],
    })
    const row = rowOf('站点合计')
    // 列表那一行就标了"没填完"，并且写清为什么
    expect(row.querySelector('.flist__name--missing')).not.toBeNull()
    await save()
    expect(onChange).not.toHaveBeenCalled()

    await screen.findByRole('dialog', { name: '编辑字段' })
    // 卡片里那枚仍然是"选中"状态（用户看到的"置灰了还显示选中"——数据里确实还选着它）
    const card = screen.getByRole('dialog', { name: '编辑字段' })
    expect(within(card).getByRole('button', { name: '求和' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(card).getByRole('button', { name: '求和' })).toBeDisabled()
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(within(card).getByText('「站点」这一列是字符串 String，算不了求和')).toBeInTheDocument()

    // 换成「计数」→ 拦住的那句话消失
    await userEvent.click(within(card).getByRole('button', { name: '计数' }))
    expect(within(card).queryByText(/算不了求和/)).toBeNull()
  })

  it('按列类型把算不了的**置灰（不是藏起来）**：文本列不给求和/平均值，数值列才给', async () => {
    const render = (field: string) =>
      renderDialog({
        kind: 'field',
        fragments: [{ kind: 'agg', table: '订单明细', field, fn: 'count', name: '计数' }],
      })
    const cardOf = async () => {
      await userEvent.click(screen.getByRole('button', { name: '编辑 计数' }))
      return screen.findByRole('dialog', { name: '编辑字段' })
    }

    // 文本列（站点：string）→ 求和/平均值在位、但点不动，且说清为什么
    render('站点')
    const card = await cardOf()
    const sum = within(card).getByRole('button', { name: '求和' })
    expect(sum).toBeInTheDocument()
    expect(sum).toBeDisabled()
    expect(sum.getAttribute('title')).toContain('算不了求和')
    expect(within(card).getByRole('button', { name: '平均值' })).toBeDisabled()
    // 计数 / 行数 / 最大值 / 最小值 照旧可用（最大值对文本列也有意义：字典序最大）
    for (const label of ['计数', '最大值', '最小值', '行数']) {
      expect(within(card).getByRole('button', { name: label })).toBeEnabled()
    }

    // 数值列（gmv：decimal）→ 求和可用
    cleanup()
    render('gmv')
    const card2 = await cardOf()
    expect(within(card2).getByRole('button', { name: '求和' })).toBeEnabled()
    expect(within(card2).getByRole('button', { name: '平均值' })).toBeEnabled()
  })

  it('字段下拉里带**类型小灰字**；读不到类型的来源什么都不拦（不知道就别猜）', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: '站点', fn: 'count', name: '计数' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 计数' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.click(within(card).getByRole('button', { name: '字段' }))
    const list = await screen.findByRole('listbox', { name: '字段' })
    const texts = within(list)
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(texts.some((t) => t?.includes('gmv') && t?.includes('小数 Decimal'))).toBe(true)
    expect(texts.some((t) => t?.includes('站点') && t?.includes('字符串 String'))).toBe(true)

    // 没有类型信息（老数据 / 还没加载）→ 六种都不拦
    cleanup()
    renderDialog({
      kind: 'field',
      sources: sources.map(({ alias, datasetName, columns }) => ({ alias, datasetName, columns })),
      fragments: [{ kind: 'agg', table: '订单明细', field: '站点', fn: 'count', name: '计数' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 计数' }))
    const card2 = await screen.findByRole('dialog', { name: '编辑字段' })
    expect(within(card2).getByRole('button', { name: '求和' })).toBeEnabled()
  })

  it('「去重」对最大值/最小值/行数也点不了（MAX(DISTINCT x) ≡ MAX(x)；COUNT(*) 没有列）', async () => {
    renderDialog({
      kind: 'field',
      fragments: [
        {
          kind: 'agg',
          table: '订单明细',
          field: 'gmv',
          fn: 'sum',
          window: false,
          name: '求和(金额)',
        },
      ],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    const distinct = () => within(card).getByRole('button', { name: '去重' })

    expect(distinct()).toBeEnabled()
    await userEvent.click(within(card).getByRole('button', { name: '最大值' }))
    expect(distinct()).toBeDisabled()
    expect(distinct().getAttribute('title')).toContain('最大值/最小值')
    await userEvent.click(within(card).getByRole('button', { name: '计数' }))
    expect(distinct()).toBeEnabled()
    await userEvent.click(within(card).getByRole('button', { name: '行数' }))
    expect(distinct()).toBeDisabled()
    expect(distinct().getAttribute('title')).toContain('没有可去重的列')
  })
})
