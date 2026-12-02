import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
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

describe('新建字段列表弹窗 · 编辑卡与高级', () => {
  it('右上角是「保存」+「✕ 放弃这次改动」两枚；没有页脚，也没有底部的「完成」和垃圾桶', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    const head = card.querySelector('.fcard__head') as HTMLElement
    const buttons = [...head.querySelectorAll('button.iconbtn')]
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['保存', '放弃这次改动'])
    // 两枚都是**素 icon 按钮**（静止一样，只有 hover 分两种：保存 = 中性那套浅底 + 强调色，
    // ✕ = "关闭/删除"那套红）——用户："保存的样式跟叉一样，就是 hover 是蓝色风格的而已"
    expect(buttons[0].className.trim()).toBe('iconbtn')
    expect(buttons[1].className).toContain('iconbtn--danger')
    expect(card.querySelector('.fcard__foot')).toBeNull()
    expect(within(card).queryByRole('button', { name: '完成' })).toBeNull()
    // 删除不在这张卡里（列表每行右侧已经有「移除」，一处只做一件事）
    expect(within(card).queryByRole('button', { name: '删除这个字段' })).toBeNull()
    expect(
      screen.getByRole('button', { name: '移除 求和(金额)', hidden: true }),
    ).toBeInTheDocument()
  })

  it('✕（放弃这次改动）：把这一条退回到打开卡片前的样子，**只有这一条**', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [
        { kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' },
        { kind: 'derive', name: '两倍', expression: 'a."gmv" * 2' },
      ],
    })
    // 另一条在列表里就被改掉（复制按钮直接写草稿），用来量"只有这一条退回去"
    await userEvent.click(screen.getByRole('button', { name: '复制 两倍' }))

    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '本单总额')
    expect(rowOf('本单总额')).toBeInTheDocument()

    await userEvent.click(within(card).getByRole('button', { name: '放弃这次改动' }))
    // 这一条回到原名（连带它那句 SQL 也跟着回退）
    expect(rowOf('求和(金额)')).toBeInTheDocument()
    expect(screen.queryByText('本单总额')).toBeNull()
    // 别的改动（那条复制出来的）不受影响：保存下去还是三条
    await save()
    expect(onChange).toHaveBeenCalledWith([
      { kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' },
      { kind: 'derive', name: '两倍', expression: 'a."gmv" * 2' },
      { kind: 'derive', name: '两倍', expression: 'a."gmv" * 2' },
    ])
  })

  it('「分组依据」那一行在套窗口时才有（它就是 PARTITION BY）', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    expect(within(card).getByText('分组依据')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '添加分组依据' })).toBeInTheDocument()
  })

  it('分组依据：一开始只有一枚 ＋；点它出一个选字段的 Select，后面那枚 ＋ 还在', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 求和(金额)' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    // 一行都没配 = 只有那枚 ＋（默认按关联键分组），它静止带一条虚线框（不然只是个素图标，看不出能加）
    expect(within(card).queryByRole('button', { name: '分组依据第 1 个字段' })).toBeNull()
    expect(within(card).getByRole('button', { name: '添加分组依据' }).className).toContain(
      'fcard__add',
    )
    await userEvent.click(within(card).getByRole('button', { name: '添加分组依据' }))

    // 出来一个下拉（还没选 → 占位「选字段」），＋ 仍在
    const first = within(card).getByRole('button', { name: '分组依据第 1 个字段' })
    expect(first.textContent).toContain('选字段')
    expect(within(card).getByRole('button', { name: '添加分组依据' })).toBeInTheDocument()

    await userEvent.click(first)
    await userEvent.click(await screen.findByRole('option', { name: /^站点/ }))
    // 再加一行 → 第二枚下拉（第一行留着）
    await userEvent.click(within(card).getByRole('button', { name: '添加分组依据' }))
    expect(within(card).getByRole('button', { name: '分组依据第 2 个字段' })).toBeInTheDocument()

    // 每行那枚移除 ✕ 就是共享的"关闭/删除"那一档（`.iconbtn--danger`：静止素 ✕、hover 红底红字），
    // 它紧跟在自己那一格下拉后面
    const del = within(card).getByRole('button', { name: '移除分组依据第 1 个字段' })
    expect(del.className).toContain('iconbtn--danger')
    expect(del.closest('.fcard__part')).not.toBeNull()

    // 第二行没选字段 → 这一行算"没填完"（列表里如实写出来），保存被拦下
    expect(within(rowOf('求和(金额)')).getByText(/还有 1 格没选/)).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(within(card).getByText('分组依据还缺字段')).toBeInTheDocument()
    await save()
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText(/没填完/)).toBeInTheDocument()

    // 选上第二个字段 → 存下来的是两列分区
    // （保存被拦下时那张卡是**重开**的，`card` 已经是旧节点，重新拿一次）
    const reopened = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.click(within(reopened).getByRole('button', { name: '分组依据第 2 个字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^订单ID/ }))
    await userEvent.click(within(reopened).getByRole('button', { name: '保存' }))
    await save()
    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'agg',
        table: '订单明细',
        field: 'gmv',
        fn: 'sum',
        name: '求和(金额)',
        partition: [
          { alias: '订单明细', column: '站点' },
          { alias: '订单明细', column: '订单ID' },
        ],
      },
    ])
  })

  it('高级档：表达式交给 Monaco（duckdb 方言 + 按 **SQL 表别名** 喂补全），并有选表选字段一键插入', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [{ kind: 'derive', name: '毛利率', expression: 'a."gmv" * 0.8' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 毛利率' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    const box = await within(card).findByLabelText('表达式')
    expect(box).toHaveValue('a."gmv" * 0.8')

    expect(editorProps.current?.dialect).toBe('duckdb')
    // 外观与"看这一列的 SQL"那个窗口一致（不再走 compact 那档），只是不做语句级诊断
    expect(editorProps.current?.compact).toBeUndefined()
    expect(editorProps.current?.diagnostics).toBe(false)
    // 补全喂的是**SQL 表别名**（a / b，按来源顺序）——这段表达式是拼进生成的 SELECT 的
    expect(editorProps.current?.tables).toEqual([
      { name: 'a', columns: ['订单ID', 'gmv', '站点'] },
      { name: 'b', columns: ['会员ID', '城市'] },
    ])
    // 选表 + 选字段 → 点一下把**SQL 里真在用的那个引用**插进去（表别名按来源顺序算：订单明细是 a）
    // 选表选字段那两格与插入按钮都在**「插入字段」这一行**上
    const insertRow = (
      within(card).getByRole('button', { name: '插入到表达式' }) as HTMLElement
    ).closest('.fcard__row') as HTMLElement
    expect(insertRow.textContent).toContain('插入字段')
    expect(within(insertRow).getByRole('button', { name: '插入字段：哪张表' })).toBeInTheDocument()
    expect(
      within(insertRow).getByRole('button', { name: '插入字段：哪个字段' }),
    ).toBeInTheDocument()

    editorCalls.inserted.length = 0
    await userEvent.click(within(card).getByRole('button', { name: '插入字段：哪张表' }))
    await userEvent.click(await screen.findByRole('option', { name: '订单明细' }))
    await userEvent.click(within(card).getByRole('button', { name: '插入字段：哪个字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^gmv/ }))
    await userEvent.click(within(card).getByRole('button', { name: '插入到表达式' }))
    expect(editorCalls.inserted).toEqual(['a."gmv"'])

    // 那一行右侧那枚「格式化」走的是编辑器自己的 format()
    editorCalls.format = 0
    await userEvent.click(within(card).getByRole('button', { name: '格式化' }))
    expect(editorCalls.format).toBe(1)

    // 在编辑器里改字 → 写进片段 → 保存
    await userEvent.clear(box)
    await userEvent.type(box, 'a."gmv" * 1.2')
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await save()
    expect(onChange).toHaveBeenCalledWith([
      { kind: 'derive', name: '毛利率', expression: 'a."gmv" * 1.2' },
    ])
  })

  it('复制：在当前行后面插一条同样的（icon 按钮）', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '复制 求和(金额)' }))
    await save()
    expect(onChange).toHaveBeenCalledWith([
      { kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' },
      { kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' },
    ])
  })

  it('改类型（在编辑卡里）：表里能选主表，也能选后面 join 进来的表', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'cast', field: '订单明细.gmv', target: 'DECIMAL(18,4)' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 订单明细.gmv' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    const tableBtn = within(card).getByRole('button', { name: '来源表' })
    expect(tableBtn.textContent).toContain('订单明细')
    await userEvent.click(tableBtn)
    const tables = await screen.findByRole('listbox', { name: '来源表' })
    expect(
      within(tables)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['订单明细', '会员（会员明细）'])
  })

  it('换表之后字段**空着等选**（不替你落到第一个列上）；字段下拉只列那张表的字段', async () => {
    const { onChange } = renderDialog({
      kind: 'filter',
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '展开编辑 订单明细.gmv' }))

    // 字段下拉里只有这一列所在那张表的字段
    await userEvent.click(screen.getByRole('button', { name: '筛选字段' }))
    const own = await screen.findByRole('listbox', { name: '筛选字段' })
    expect(
      within(own)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['订单ID', 'gmv', '站点'])
    await userEvent.keyboard('{Escape}')

    // 换成后面 join 进来的表 → 字段**清空等选**：这一行写着"还没选字段"，保存被拦
    await userEvent.click(screen.getByRole('button', { name: '筛选字段来自哪张表' }))
    const tables = await screen.findByRole('listbox', { name: '筛选字段来自哪张表' })
    await userEvent.click(within(tables).getByRole('option', { name: '会员（会员明细）' }))
    expect(screen.getByRole('button', { name: '筛选字段' }).textContent).toContain('选字段')
    expect(screen.getByText('还没选字段')).toBeInTheDocument()
    await save()
    expect(onChange).not.toHaveBeenCalled()

    // 自己选一列 → 才存得下去（表还是刚选的那张）
    await userEvent.click(screen.getByRole('button', { name: '筛选字段' }))
    const cols = await screen.findByRole('listbox', { name: '筛选字段' })
    await userEvent.click(within(cols).getByRole('option', { name: /^城市/ }))
    await save()
    expect(onChange).toHaveBeenCalledWith([
      { kind: 'filter', field: '会员.城市', op: '=', value: '100' },
    ])
  })

  it('改类型行：名称列是列名、来源列是哪张表；中间那一格写的是**生成的那句 SQL**', () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'cast', field: '订单明细.gmv', target: 'INTEGER' }],
    })
    const row = rowOf('gmv')
    expect(within(row).getByText('改类型')).toBeInTheDocument()
    expect(within(row).getByText('CAST(a."gmv" AS INTEGER)')).toBeInTheDocument()
    expect(row.querySelector('.flist__origin-value')?.textContent).toBe('订单明细')
  })

  it('公式行：中间那一格是生成的那句 SQL；来源 = 表达式引用到的来源字段', () => {
    renderDialog({
      kind: 'field',
      fragments: [
        { kind: 'derive', name: '两倍gmv', expression: 'a."gmv" * 2' },
        { kind: 'derive', name: '城市订单', expression: 'b."城市" || a."站点"' },
      ],
    })
    expect(screen.getByText('(a."gmv" * 2)')).toBeInTheDocument()
    expect(screen.getByText('(b."城市" || a."站点")')).toBeInTheDocument()
    // 来源那两列仍然按"引用到了谁"写（表别名 a / b 还原成来源别名）
    expect(screen.getByText('订单明细.gmv')).toBeInTheDocument()
    expect(screen.getByText('会员.城市、订单明细.站点')).toBeInTheDocument()
  })

  it('计算行：中间那一格就是那句 `SUM(…) OVER (PARTITION BY …)`，点它开只读小窗', async () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '订单明细', field: 'gmv', fn: 'sum', name: '求和(金额)' }],
    })
    const sql = 'SUM(a."gmv") OVER (PARTITION BY a."订单ID")'
    const cell = screen.getByRole('button', { name: '查看 求和(金额) 的 SQL' })
    expect(cell.textContent).toBe(sql)

    await userEvent.click(cell)
    const peek = await screen.findByRole('dialog', { name: '求和(金额)' })
    // 窗口就是「配置生成的 SQL」那个（同一套 `.sqlpeek` 尺寸），不是按内容缩出来的小框
    expect(peek.className).toBe('sqlpeek')
    // 里面默认是**排好版**的（同一句，只是 `OVER (` 之后换行）——不是原样一行长 SQL
    const shown = (within(peek).getByLabelText('表达式') as HTMLTextAreaElement).value
    expect(shown).toContain('SUM(a."gmv") OVER (')
    expect(shown).toContain('PARTITION BY')
    expect(shown.split('\n').length).toBeGreaterThan(1)
    expect(within(peek).getByRole('button', { name: '复制 SQL' })).toBeInTheDocument()
    // Esc 关掉（跟整段 SQL 那个窗口同一套）
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '求和(金额)' })).toBeNull()
  })

  it('还没填完的行**不写 SQL**（写不出就不写），仍旧写人话摘要', () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'agg', table: '', field: '', fn: 'sum', name: '求和(金额)' }],
    })
    const row = rowOf('求和(金额)')
    expect(row.querySelector('.flist__sql')).toBeNull()
    expect(within(row).getByText(/（按关联键分组）/)).toBeInTheDocument()
  })

  it('没起名字/没写表达式的行被标出来（它不会生效，别让人以为配好了）', () => {
    renderDialog({ kind: 'field', fragments: [{ kind: 'derive', name: '', expression: '' }] })
    expect(screen.getByText('未命名')).toBeInTheDocument()
    expect(screen.getByText('= 还没写表达式')).toBeInTheDocument()
  })

  it('维度档：选表 → 选字段 → 选函数，存下来的是 dim 片段；列表那一格写它生成的 SQL', async () => {
    const { onChange } = renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '站点前两个字')
    await userEvent.click(within(card).getByRole('button', { name: '字段设置' }))
    await userEvent.click(await screen.findByRole('option', { name: '维度' }))
    // 换档**不抹掉刚打的名字**（先写名字再挑实现方式是常态）
    expect(within(card).getByLabelText('字段名')).toHaveValue('站点前两个字')
    // 换档的起点是「去空格」：零额外参数
    expect(within(card).getByRole('button', { name: '去空格' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await userEvent.click(within(card).getByRole('button', { name: '来源表' }))
    await userEvent.click(await screen.findByRole('option', { name: '订单明细' }))
    await userEvent.click(within(card).getByRole('button', { name: '维度字段第 1 个' }))
    await userEvent.click(await screen.findByRole('option', { name: /^站点/ }))
    // 换成截取 → 多出"从第几个字 / 取几个字"
    await userEvent.click(within(card).getByRole('button', { name: '截取' }))
    await userEvent.clear(within(card).getByLabelText('取几个字'))
    await userEvent.type(within(card).getByLabelText('取几个字'), '2')
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await save()

    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'dim',
        op: 'substr',
        table: '订单明细',
        fields: ['站点'],
        name: '站点前两个字',
        length: 2,
      },
    ])
  })

  it('维度档：拼接可以加好几格字段，上一格没选就不给加（抖 + 说一句）', async () => {
    renderDialog({
      kind: 'field',
      fragments: [
        {
          kind: 'dim',
          op: 'concat',
          table: '订单明细',
          fields: ['站点'],
          sep: '-',
          name: '站点-金额',
        },
      ],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 站点-金额' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    const partOf = () =>
      (within(card).getByRole('button', { name: '维度字段第 2 个' }) as HTMLElement).closest(
        '.fcard__part',
      ) as HTMLElement

    // 拼接（多字段档）才有 ＋ 与每格的 ✕
    await userEvent.click(within(card).getByRole('button', { name: '添加维度字段' }))
    expect(within(card).getByRole('button', { name: '维度字段第 2 个' }).textContent).toContain(
      '选字段',
    )
    // 第二格还没选 → 不给加第三格
    await userEvent.click(within(card).getByRole('button', { name: '添加维度字段' }))
    expect(within(card).queryByRole('button', { name: '维度字段第 3 个' })).toBeNull()
    expect(partOf().className).toContain('fcard__part--shake')
    expect(within(card).getByText('还没选字段')).toBeInTheDocument()

    // 那一格也能单独移除
    await userEvent.click(within(card).getByRole('button', { name: '移除维度字段第 2 个' }))
    expect(within(card).queryByRole('button', { name: '维度字段第 2 个' })).toBeNull()
  })

  it('分桶档（按条件）：一档一条 + 空值那一档 + 兜底那一档，存下来的是 bucket 片段', async () => {
    const { onChange } = renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '金额档')
    await userEvent.click(within(card).getByRole('button', { name: '字段设置' }))
    await userEvent.click(await screen.findByRole('option', { name: '分桶' }))
    // 起点是「按条件」，且**一个空档都不预置**（"不给默认值"）
    expect(within(card).getByRole('button', { name: '按条件' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(card).queryByLabelText('第 1 档条件')).toBeNull()

    await userEvent.click(within(card).getByRole('button', { name: '来源表' }))
    await userEvent.click(await screen.findByRole('option', { name: '订单明细' }))
    await userEvent.click(within(card).getByRole('button', { name: '分桶字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^gmv/ }))

    await userEvent.click(within(card).getByRole('button', { name: '添加一档' }))
    await userEvent.type(within(card).getByLabelText('第 1 档的值'), '1000')
    await userEvent.type(within(card).getByLabelText('第 1 档叫什么'), '大额')
    await userEvent.type(within(card).getByLabelText('空值这一档叫什么'), '未填写')
    await userEvent.type(within(card).getByLabelText('都不满足兜到哪一档'), '其它')
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await save()

    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'bucket',
        mode: 'conds',
        table: '订单明细',
        field: 'gmv',
        conds: [{ op: '>=', value: '1000', label: '大额' }],
        nullLabel: '未填写',
        elseLabel: '其它',
        name: '金额档',
      },
    ])
  })

  it('分桶档（等宽区间）：填最小 / 最大 / 切几段，列表那一格写出来的是 CASE WHEN', async () => {
    const { onChange } = renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '金额档')
    await userEvent.click(within(card).getByRole('button', { name: '字段设置' }))
    await userEvent.click(await screen.findByRole('option', { name: '分桶' }))
    await userEvent.click(within(card).getByRole('button', { name: '来源表' }))
    await userEvent.click(await screen.findByRole('option', { name: '订单明细' }))
    await userEvent.click(within(card).getByRole('button', { name: '分桶字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^gmv/ }))
    await userEvent.click(within(card).getByRole('button', { name: '等宽区间' }))
    await userEvent.type(within(card).getByLabelText('区间最小'), '0')
    await userEvent.type(within(card).getByLabelText('区间最大'), '300')
    await userEvent.type(within(card).getByLabelText('切几段'), '3')
    await userEvent.type(within(card).getByLabelText('都不满足兜到哪一档'), '其它')
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))

    // 列表那一格显示的是它生成的 SQL（真跑的那一句）
    const row = rowOf('金额档')
    expect(row.querySelector('.flist__sql')?.textContent).toContain('CASE WHEN a."gmv" < 100')
    await save()
    expect(onChange).toHaveBeenCalledWith([
      {
        kind: 'bucket',
        mode: 'range',
        table: '订单明细',
        field: 'gmv',
        conds: [],
        nullLabel: '',
        elseLabel: '其它',
        name: '金额档',
        min: 0,
        max: 300,
        bins: 3,
      },
    ])
  })

  it('维度档：只要一个字段的档**不带 ✕**（难看又误导），拼接/合并空值才有多格那套', async () => {
    renderDialog({
      kind: 'field',
      fragments: [
        { kind: 'dim', op: 'trim', table: '订单明细', fields: ['站点'], name: '去空格站点' },
      ],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 去空格站点' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })

    // 去空格：一个普通下拉，没有 ✕、没有 ＋、也没有"框里带 ✕"那层壳
    expect(within(card).getByRole('button', { name: '维度字段第 1 个' })).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: '移除维度字段第 1 个' })).toBeNull()
    expect(within(card).queryByRole('button', { name: '添加维度字段' })).toBeNull()
    expect(
      within(card).getByRole('button', { name: '维度字段第 1 个' }).closest('.fcard__part'),
    ).toBeNull()

    // 换成拼接：同一格变成"框里带 ✕"的多格，并且出现了 ＋
    await userEvent.click(within(card).getByRole('button', { name: '拼接' }))
    const first = within(card).getByRole('button', { name: '维度字段第 1 个' })
    expect(first.closest('.fcard__part')).not.toBeNull()
    expect(within(card).getByRole('button', { name: '移除维度字段第 1 个' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: '添加维度字段' })).toBeInTheDocument()

    // 换回单字段档（大写）：多余的格子被截掉，✕ 也跟着收起来
    await userEvent.click(within(card).getByRole('button', { name: '大写' }))
    expect(within(card).queryByRole('button', { name: '移除维度字段第 1 个' })).toBeNull()
    expect(
      within(card).getByRole('button', { name: '维度字段第 1 个' }).closest('.fcard__part'),
    ).toBeNull()
  })

  it('分桶没说"都不满足兜到哪"也算没填完（以前列表放行、生成的 SQL 却把这一列丢掉）', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [
        {
          kind: 'bucket',
          mode: 'conds',
          table: '订单明细',
          field: 'gmv',
          conds: [{ op: '>=', value: '100', label: '大额' }],
          nullLabel: '',
          elseLabel: '',
          name: '金额档',
        },
      ],
    })
    // 列表里就标出来
    expect(rowOf('金额档').querySelector('.flist__name--missing')).not.toBeNull()
    await save()
    expect(onChange).not.toHaveBeenCalled()

    // 卡片里点「保存」同样被拦，并说清缺什么
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    expect(within(card).getByText('还没说"都不满足兜到哪"')).toBeInTheDocument()
  })

  it('大类在编辑卡里换：高级 → 改类型（列引用带过去）', async () => {
    const { onChange } = renderDialog({
      kind: 'field',
      fragments: [{ kind: 'derive', name: '两倍', expression: 'b."城市"' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '编辑 两倍' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.click(within(card).getByRole('button', { name: '字段设置' }))
    await userEvent.click(await screen.findByRole('option', { name: '改类型' }))
    await userEvent.click(within(card).getByRole('button', { name: '来源表' }))
    await userEvent.click(await screen.findByRole('option', { name: '会员（会员明细）' }))
    await userEvent.click(within(card).getByRole('button', { name: '字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^城市/ }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await save()
    expect(onChange).toHaveBeenCalledWith([{ kind: 'cast', field: '会员.城市', target: 'INTEGER' }])
  })

  it('新建出来的那条也能在卡里切成「改类型」（草稿里的行；探针抓过一次读错数组的 bug）', async () => {
    const { onChange } = renderDialog({ kind: 'field' })
    await userEvent.click(screen.getByRole('button', { name: '新建字段' }))
    const card = await screen.findByRole('dialog', { name: '编辑字段' })
    await userEvent.clear(within(card).getByLabelText('字段名'))
    await userEvent.type(within(card).getByLabelText('字段名'), '站点整数')
    await userEvent.click(within(card).getByRole('button', { name: '字段设置' }))
    await userEvent.click(await screen.findByRole('option', { name: '改类型' }))
    await userEvent.click(within(card).getByRole('button', { name: '来源表' }))
    await userEvent.click(await screen.findByRole('option', { name: '订单明细' }))
    await userEvent.click(within(card).getByRole('button', { name: '字段' }))
    await userEvent.click(await screen.findByRole('option', { name: /^站点/ }))
    await userEvent.click(within(card).getByRole('button', { name: '保存' }))
    await save()
    expect(onChange).toHaveBeenCalledWith([
      { kind: 'cast', field: '订单明细.站点', target: 'INTEGER' },
    ])
  })

  it('手写 SQL 的派生列用同一个「来源」口径列出来（只读，不能在这里删/改）', () => {
    renderDialog({
      kind: 'field',
      fragments: [{ kind: 'cast', field: '订单明细.gmv', target: 'INTEGER' }],
      sql: 'SELECT a."gmv" * 2 AS 两倍, a."gmV" AS gmv FROM 订单明细 a',
    })
    expect(screen.getByText(/自定义 SQL 手写的派生列（1）/)).toBeInTheDocument()
    expect(screen.getByText(/切到「自定义 SQL」时生效/)).toBeInTheDocument()
    // 派生列本身：名字 + 表达式；`a."gmV" AS gmv` 是改名/透传，不算派生
    expect(screen.getByText('两倍')).toBeInTheDocument()
    expect(screen.getByText('= a."gmv" * 2')).toBeInTheDocument()
    expect(screen.getAllByText('SQL 手写').length).toBeGreaterThan(0)
    // 只读：那一块没有垃圾桶
    expect(screen.queryByRole('button', { name: '移除 两倍' })).toBeNull()
    // 可视化那一条还是能删的（两条路不互相影响）
    expect(screen.getByRole('button', { name: '移除 订单明细.gmv' })).toBeInTheDocument()
  })

  it('SQL 草稿是空的时候不出现那一块（不装），筛选那边也不出现', () => {
    renderDialog({ kind: 'field' })
    expect(screen.queryByText(/自定义 SQL 手写的派生列/)).toBeNull()
    renderDialog({ kind: 'filter', sql: 'SELECT a."gmv" * 2 AS 两倍 FROM 订单明细 a' })
    expect(screen.queryByText(/自定义 SQL 手写的派生列/)).toBeNull()
  })
})
