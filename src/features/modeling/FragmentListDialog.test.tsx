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

describe('筛选列表弹窗', () => {
  it('空态就一句话；新建**不给默认值**，没填完不许保存（抖一下 + 说一句）', async () => {
    const { onChange } = renderDialog()
    expect(screen.getByRole('dialog', { name: '筛选' })).toBeInTheDocument()
    // 用户："里面没有内容的提示词也简单一点，分别就只展示暂无筛选条件、暂无新建字段"
    expect(screen.getByText('暂无筛选条件')).toBeInTheDocument()

    // 底部的 ＋ 是 icon only（hover 那套样式就是共享的 .btn--tool）
    const add = screen.getByRole('button', { name: '新建筛选' })
    expect((add.textContent ?? '').trim()).toBe('')
    expect(add.className).toContain('btn--tool')
    await userEvent.click(add)

    // 不给默认值：字段空着（"还没选字段"），当场展开等你填
    expect(onChange).not.toHaveBeenCalled()
    expect(rowOf('还没选字段')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '筛选字段' }).textContent).toContain('选字段')

    // 没填完就保存 → 抖一下 + 说一句，**不写回**
    await save()
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText(/没填完/)).toBeInTheDocument()
    expect(document.querySelector('.flist__row--shake')).not.toBeNull()
  })

  it('填完之后点保存才写回，并且弹窗自己关掉（保存是唯一出口）', async () => {
    const { onChange, onClose } = renderDialog()
    await userEvent.click(screen.getByRole('button', { name: '新建筛选' }))
    await userEvent.click(screen.getByRole('button', { name: '筛选字段' }))
    const fields = await screen.findByRole('listbox', { name: '筛选字段' })
    await userEvent.click(within(fields).getByRole('option', { name: /^站点/ }))
    await userEvent.type(screen.getByLabelText('筛选值'), '上海')

    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText('未保存')).toBeInTheDocument()
    await save()
    expect(onChange).toHaveBeenCalledWith([
      { kind: 'filter', field: '订单明细.站点', op: '=', value: '上海' },
    ])
    expect(onClose).toHaveBeenCalled()
  })

  it('一行读得出「名称 运算符 值」，来源列写清是哪张表的字段', () => {
    renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '>=', value: '1000' }],
    })
    // 名称列 = 列名（与右边「输出字段」同一种读法），完整引用留在 title 上
    const row = rowOf('gmv')
    expect(row.querySelector('.flist__name')?.getAttribute('title')).toBe('订单明细.gmv')
    expect(within(row).getByText('大于等于')).toBeInTheDocument()
    expect(within(row).getByText('1000')).toBeInTheDocument()
    // 来源 = 这张表（用户："这个来源为什么是不产生新列…是不是应该要支持配置是哪个表的字段"）
    expect(row.querySelector('.flist__origin-value')?.textContent).toBe('订单明细')
  })

  it('展开的那条能改运算符与值，改完点保存才传出去', async () => {
    const { onChange } = renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '展开编辑 订单明细.gmv' }))
    await userEvent.click(screen.getByRole('button', { name: '筛选条件' }))
    const ops = await screen.findByRole('listbox', { name: '筛选条件' })
    await userEvent.click(within(ops).getByRole('option', { name: '大于' }))
    expect(onChange).not.toHaveBeenCalled()
    await save()
    expect(onChange).toHaveBeenCalledWith([
      { kind: 'filter', field: '订单明细.gmv', op: '>', value: '100' },
    ])
  })

  it('一条筛选能被单独删掉（垃圾桶是"危险档"）；删完保存才写回', async () => {
    const { onChange } = renderDialog({
      fragments: [
        { kind: 'filter', field: '订单明细.gmv', op: '>', value: '1' },
        { kind: 'filter', field: '会员.城市', op: '=', value: '上海' },
      ],
    })
    const trash = screen.getByRole('button', { name: '移除 订单明细.gmv' })
    expect(trash.className).toContain('iconbtn--danger')
    await userEvent.click(trash)
    expect(onChange).not.toHaveBeenCalled()
    await save()
    expect(onChange).toHaveBeenCalledWith([
      { kind: 'filter', field: '会员.城市', op: '=', value: '上海' },
    ])
  })

  it('「清除所有」先问一句，**确认就直接写回**（用户："点确认后不需要再点保存了"）', async () => {
    const { onChange, onClose } = renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '>', value: '1' }],
    })
    const clear = screen.getByRole('button', { name: '清除所有' })
    expect(clear.className).toContain('flist__clear')

    // 点垃圾桶只是把确认卡摊出来：一条都还没清掉
    await userEvent.click(clear)
    const card = screen.getByRole('dialog', { name: '清除所有筛选' })
    // 只问那一句（用户："这字还是太多了，就问他是否确认清除 x 个条件就行"）
    expect(within(card).getByText('是否确认清除 1 条筛选？')).toBeInTheDocument()
    expect(card.textContent).not.toContain('只清这一页的草稿')
    expect(screen.getByText('gmv')).toBeInTheDocument()
    expect(clear).not.toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()

    // 取消：回列表，什么都没变
    await userEvent.click(within(card).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '清除所有筛选' })).toBeNull()
    expect(screen.getByText('gmv')).toBeInTheDocument()

    // Esc 也能关掉这张卡（换上共享 ConfirmDialog 之后新有的行为）
    await userEvent.click(clear)
    const cardEsc = screen.getByRole('dialog', { name: '清除所有筛选' })
    expect(cardEsc.querySelector('.modal__title-icon svg')).not.toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '清除所有筛选' })).toBeNull()
    expect(onChange).not.toHaveBeenCalled()

    // 再点一次，这次按「清除」：**当场写回并关窗**（不用再点保存）
    await userEvent.click(clear)
    await userEvent.click(
      within(screen.getByRole('dialog', { name: '清除所有筛选' })).getByRole('button', {
        name: '清除',
      }),
    )
    expect(onChange).toHaveBeenCalledWith([])
    expect(onClose).toHaveBeenCalled()
  })

  it('确认卡开着时 Esc / 点暗底都只关卡，**不**顺手把整个弹窗关掉（那才是真丢东西）', async () => {
    const { onClose, onChange } = renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '清除所有' }))
    expect(screen.getByRole('dialog', { name: '清除所有筛选' })).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '清除所有筛选' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: '筛选' })).toBeInTheDocument()
    expect(screen.getByText('gmv')).toBeInTheDocument() // 草稿一条没少

    // 点卡片周围那片暗底：同样只是关卡
    await userEvent.click(screen.getByRole('button', { name: '清除所有' }))
    await userEvent.click(document.querySelector('.modal-overlay') as HTMLElement)
    expect(screen.queryByRole('dialog', { name: '清除所有筛选' })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText('gmv')).toBeInTheDocument()

    // 卡关了之后，Esc 还是原来那个行为：关掉整个弹窗（一个字符都不写回）
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('没改动时：✕ / Esc / 遮罩都是直接关（不弹那张卡）', async () => {
    const { onClose } = renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog', { name: '还没保存' })).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('有改动没保存就点 ✕：先弹一句「还没保存」（和关联弹窗同一套，用户点名要的）', async () => {
    const { onChange } = renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '展开编辑 订单明细.gmv' }))
    await userEvent.type(screen.getByLabelText('筛选值'), '9')
    await userEvent.click(screen.getByRole('button', { name: '关闭' }))

    const ask = await screen.findByRole('dialog', { name: '还没保存' })
    expect(ask.textContent).toContain('这一页的改动还没保存')
    // 「取消」= 回去接着改：弹窗还在、改动还在、什么都没写回
    await userEvent.click(within(ask).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '还没保存' })).toBeNull()
    expect(screen.getByRole('dialog', { name: '筛选' })).toBeInTheDocument()
    expect(screen.getByLabelText('筛选值')).toHaveValue('1009')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('「保存」= 写回并关掉；「不保存」= 直接丢掉关掉', async () => {
    const first = renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '展开编辑 订单明细.gmv' }))
    await userEvent.type(screen.getByLabelText('筛选值'), '9')
    await userEvent.click(screen.getByRole('button', { name: '关闭' }))
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: '还没保存' })).getByRole('button', {
        name: '保存',
      }),
    )
    expect(first.onChange).toHaveBeenCalledWith([
      { kind: 'filter', field: '订单明细.gmv', op: '=', value: '1009' },
    ])
    expect(first.onClose).toHaveBeenCalled()

    const second = renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    const dialogs = screen.getAllByRole('dialog', { name: '筛选' })
    const dialog = dialogs[dialogs.length - 1]
    await userEvent.click(within(dialog).getByRole('button', { name: '展开编辑 订单明细.gmv' }))
    await userEvent.type(within(dialog).getByLabelText('筛选值'), '9')
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: '还没保存' })).getByRole('button', {
        name: '不保存',
      }),
    )
    expect(second.onChange).not.toHaveBeenCalled()
    expect(second.onClose).toHaveBeenCalled()
  })

  it('Esc 与 ✕ 同一套：有改动时也先问那句', async () => {
    const { onChange } = renderDialog({
      fragments: [{ kind: 'filter', field: '订单明细.gmv', op: '=', value: '100' }],
    })
    await userEvent.click(screen.getByRole('button', { name: '展开编辑 订单明细.gmv' }))
    await userEvent.type(screen.getByLabelText('筛选值'), '9')
    await userEvent.keyboard('{Escape}')
    // 先弹卡，**没有**直接关掉整个弹窗、也没有写回
    expect(await screen.findByRole('dialog', { name: '还没保存' })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    // 卡上再按 Esc = 收卡，弹窗照旧开着
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '还没保存' })).toBeNull()
    expect(screen.getByRole('dialog', { name: '筛选' })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('SQL 草稿非空也不往空态里塞说明（空态只有那一句），筛选也不列 SQL 里的 WHERE', () => {
    renderDialog({ sql: 'select * from 订单明细 where a.x > 1' })
    expect(screen.getByText('暂无筛选条件')).toBeInTheDocument()
    expect(screen.queryByText(/自定义 SQL 手写的派生列/)).toBeNull()
  })
})

describe('弹窗的关闭方式', () => {
  it('✕ 是危险档（hover 红底红字），Esc / 点遮罩同样能关', async () => {
    const { onClose } = renderDialog()
    const close = screen.getByRole('button', { name: '关闭' })
    expect(close.className).toContain('iconbtn--danger')
    await userEvent.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)

    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)

    await userEvent.click(document.querySelector('.dlg-overlay') as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(3)
  })
})
