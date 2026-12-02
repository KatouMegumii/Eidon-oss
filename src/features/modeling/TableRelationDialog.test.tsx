import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TableRelationDialog, type RelationTable } from './TableRelationDialog'
import type { JoinMap } from '../../lib/joinBuilder'

/**
 * 「这条连线的关联」弹窗：**点连线上那枚胶囊打开**，一进来就是展开的配置。
 *
 * 连线两端是固定的（用户："连接线上固定左表右表"）：左表恒为主表（`FROM` 那张），右表就是这条线
 * 自己那张表。所以这里没有方向开关、没有"选一张对方表"、也没有新建/删除——一份来源一条线，
 * 那是自动挂的。还没配过的线会给一份**同名列的现成草稿**（用户点开看一眼就能按「保存」）。
 */

const tables: RelationTable[] = [
  {
    alias: '订单',
    columns: ['订单ID', '会员ID', '金额'],
    subtitle: '订单明细 · v1',
    tableAlias: 'a',
    primary: true,
  },
  {
    alias: '会员',
    columns: ['会员ID', '城市'],
    subtitle: '会员明细 · v2',
    tableAlias: 'b',
    primary: false,
  },
  {
    alias: '收货',
    columns: ['订单ID', '地址'],
    subtitle: '收货地址 · v1',
    tableAlias: 'c',
    primary: false,
  },
]

function renderDialog(options: { self?: string; joins?: JoinMap } = {}) {
  const table = tables.find((t) => t.alias === (options.self ?? '会员')) as RelationTable
  const onChange = vi.fn()
  const onClose = vi.fn()
  render(
    <TableRelationDialog
      table={table}
      tables={tables}
      joins={options.joins ?? {}}
      onChange={onChange}
      onClose={onClose}
    />,
  )
  return { onChange, onClose }
}

const memberOnOrder: JoinMap = {
  会员: {
    type: 'LEFT',
    conditions: [{ left: '订单.会员ID', op: '=', right: '会员.会员ID' }],
  },
}

describe('关联弹窗（这一条线 + 打开就是配置 + 保存）', () => {
  it('一行读成「连接方式 + 被连接的表名 + 条件摘要」，换行下面是条件那几行', () => {
    renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    const rows = dialog.querySelectorAll('.flist__row')
    expect(rows).toHaveLength(1)
    const row = rows[0] as HTMLElement
    /**
     * 用户："这个设置的视角该是主表的吧，应该是『左连接 链接的表的名字』" —— 行上写的是
     * **被连接的那张表**（这条线的右表 = 本表），不是主表；主表名在条件那几行的列头里。
     */
    const head = row.querySelector('.flist__row-head') as HTMLElement
    expect(head.querySelector('.flist__row-type')).not.toBeNull() // 连接方式就在这一行里改
    expect(head.querySelector('.sel__value')?.textContent).toBe('左连接')
    expect(head.querySelector('.flist__name')?.textContent).toBe('会员')
    expect(head.querySelector('.flist__detail')?.textContent).toBe('会员ID = 会员ID')
    // 连接方式一个下拉 + 条件里的三格（左列 / 运算符 / 右列）
    expect(row.querySelectorAll('.sel')).toHaveLength(4)
    // 条件那几行的列头写的是**左右两张表**：主表 订单 在左、本表 会员 在右
    expect([...row.querySelectorAll('.cjoin__pop-table')].map((el) => el.textContent)).toEqual([
      '订单',
      '会员',
    ])
  })

  it('底部三枚：新增条件 / 清除所有条件 / 保存（与「筛选」同一个布局与顺序）', async () => {
    renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    /**
     * 用户："把这个新建条件的按钮放到保存的左边吧，然后中间再跟筛选那些一样，插入一个清除所有条件的
     * 按钮" —— 顺序照「筛选」那一页：新建 / 全部清除 / 保存。
     */
    const foot = dialog.querySelector('.flist__foot') as HTMLElement
    const buttons = [...foot.querySelectorAll('button')]
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      '新增条件',
      '清除所有条件',
      '保存',
    ])
    for (const b of buttons) {
      expect((b.textContent ?? '').trim()).toBe('')
      expect(b.className).toContain('btn--tool')
      expect(b.className).toContain('btn--icon')
    }
    // 加出来的那一条接在条件列表下面
    await userEvent.click(within(dialog).getByRole('button', { name: '新增条件' }))
    expect(dialog.querySelectorAll('.cjoin__pop-cond')).toHaveLength(2)
  })

  it('清除所有条件：只问一句，**确认就直接写回并关窗**（不用再点保存）', async () => {
    const { onChange, onClose } = renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '清除所有条件' }))
    const card = await screen.findByRole('dialog', { name: '清除所有条件' })
    // 用户："这字还是太多了，就问他是否确认清除 x 个条件就行"
    expect(within(card).getByText('是否确认清除这 1 个条件？')).toBeInTheDocument()
    expect(card.textContent).not.toContain('这一步只清草稿')

    // 取消 → 条件还在，什么都没写回
    await userEvent.click(within(card).getByRole('button', { name: '取消' }))
    expect(dialog.querySelectorAll('.cjoin__pop-cond')).toHaveLength(1)
    expect(onChange).not.toHaveBeenCalled()

    // Esc 也能关掉这张卡（换上共享 ConfirmDialog 之后新有的行为），关的是卡不是整个关联弹窗
    await userEvent.click(within(dialog).getByRole('button', { name: '清除所有条件' }))
    const card2 = await screen.findByRole('dialog', { name: '清除所有条件' })
    // 共享卡：标题行带一枚警示图标（原来手写卡没有）
    expect(card2.querySelector('.modal__title-icon svg')).not.toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: '清除所有条件' })).toBeNull()
    expect(screen.getByRole('dialog', { name: '关联 会员' })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()

    // 再来一次并确认 → 清空 + 写回 + 关窗（用户："点确认后不需要再点保存了"）
    await userEvent.click(within(dialog).getByRole('button', { name: '清除所有条件' }))
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: '清除所有条件' })).getByRole('button', {
        name: '清除',
      }),
    )
    expect(onChange).toHaveBeenCalledWith({ 会员: { type: 'LEFT', conditions: [] } })
    expect(onClose).toHaveBeenCalled()
  })

  it('还没配过的线：**不替用户填条件**（只有链接、没有条件也是一种正常状态）', () => {
    renderDialog()
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    const row = dialog.querySelector('.flist__row') as HTMLElement
    /**
     * 用户："怎么就一直会有一个默认条件嘞？我删了也不行，应该是允许有链接但条件未配情况啊"
     * —— 打开弹窗时条件**照实**显示：没配过就是空的，一点都不填。
     */
    expect(row.querySelector('.flist__detail')?.textContent).toBe('还没设条件')
    expect(row.querySelectorAll('.cjoin__pop-cond')).toHaveLength(0)
    // 也没变"未保存"（我们什么都没动）
    expect(dialog.querySelector('.flist__dirty')).toBeNull()
  })

  it('「新增条件」那一下才按**同名列**给个默认值（优先挑"像主键"的那个）', async () => {
    renderDialog()
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '新增条件' }))
    const row = dialog.querySelector('.flist__row') as HTMLElement
    expect(row.querySelector('.flist__detail')?.textContent).toBe('会员ID = 会员ID')
    expect([...row.querySelectorAll('.cjoin__pop-table')].map((el) => el.textContent)).toEqual([
      '订单',
      '会员',
    ])
  })

  it('删掉条件再保存 → 再打开还是空的（不会自己长回来）', async () => {
    const { onChange } = renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '移除 关联 1 条件 1' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(onChange).toHaveBeenCalledWith({ 会员: { type: 'LEFT', conditions: [] } })

    // 拿这份结果再开一次弹窗（就是用户"删了也不行"的那个来回）：条件必须还是空的
    renderDialog({ joins: { 会员: { type: 'LEFT', conditions: [] } } })
    const dialogs = screen.getAllByRole('dialog', { name: '关联 会员' })
    const again = dialogs[dialogs.length - 1]
    expect(again.querySelectorAll('.cjoin__pop-cond')).toHaveLength(0)
    expect(again.querySelector('.flist__detail')?.textContent).toBe('还没设条件')
  })

  it('没有同名列就不猜：条件留空，写「还没设条件」', () => {
    render(
      <TableRelationDialog
        table={{ ...tables[1], columns: ['城市'] }}
        tables={[tables[0], { ...tables[1], columns: ['城市'] }, tables[2]]}
        joins={{}}
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    const row = dialog.querySelector('.flist__row') as HTMLElement
    expect(row.querySelector('.flist__detail')?.textContent).toBe('还没设条件')
    expect(row.querySelectorAll('.cjoin__pop-cond')).toHaveLength(0)
  })

  it('保存：把这一条线的改动写回（连接方式能改）', async () => {
    const { onChange, onClose } = renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '关联 1 连接方式' }))
    const list = await screen.findByRole('listbox', { name: '关联 1 连接方式' })
    await userEvent.click(within(list).getByRole('option', { name: '内连接' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    expect(onChange).toHaveBeenCalledWith({
      会员: {
        type: 'INNER',
        conditions: [{ left: '订单.会员ID', op: '=', right: '会员.会员ID' }],
      },
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('左列只能选左表（主表）的列：连线两端是固定的，跨表引用请去手写 SQL', async () => {
    renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '关联 1 条件 1 左列' }))
    const list = await screen.findByRole('listbox', { name: '关联 1 条件 1 左列' })
    const labels = [...list.querySelectorAll('[role="option"]')].map((o) => o.textContent)
    // 主表（订单）的三列都在，别的表一列都不在
    expect(labels).toEqual(['订单ID', '会员ID', '金额'])
  })

  it('新增 / 删掉一条条件都马上反映在这条线上', async () => {
    const { onChange } = renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '新增条件' }))
    expect(dialog.querySelectorAll('.cjoin__pop-cond')).toHaveLength(2)
    await userEvent.click(within(dialog).getByRole('button', { name: '移除 关联 1 条件 2' }))
    expect(dialog.querySelectorAll('.cjoin__pop-cond')).toHaveLength(1)
    await userEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(onChange).toHaveBeenCalledWith({
      会员: {
        type: 'LEFT',
        conditions: [{ left: '订单.会员ID', op: '=', right: '会员.会员ID' }],
      },
    })
  })

  it('条件一行都没有时也能保存（「下一步」那会儿由向导按住并说清是哪张表）', async () => {
    const { onChange } = renderDialog()
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(onChange).toHaveBeenCalledWith({ 会员: { type: 'LEFT', conditions: [] } })
  })

  it('没改动就点 ✕ / Esc：直接关，不问（没什么可失去的）', async () => {
    const { onChange, onClose } = renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    expect(onClose).toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()

    await userEvent.keyboard('{Escape}')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('有改动没保存就点 ✕：先弹一句「还没保存」（用户点名要的）', async () => {
    const { onChange } = renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    // 改一下：加一条条件
    await userEvent.click(within(dialog).getByRole('button', { name: '新增条件' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭' }))

    const ask = await screen.findByRole('dialog', { name: '还没保存' })
    expect(ask.textContent).toContain('这条连线的改动还没保存')
    // 「取消」= 回去接着改：弹窗还在、改动还在
    await userEvent.click(within(ask).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '还没保存' })).toBeNull()
    expect(screen.getByRole('dialog', { name: '关联 会员' })).toBeInTheDocument()
    expect(dialog.querySelectorAll('.cjoin__pop-cond')).toHaveLength(2)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('「保存」= 写回并关掉；「不保存」= 直接丢掉关掉', async () => {
    const first = renderDialog({ joins: memberOnOrder })
    let dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '新增条件' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: '还没保存' })).getByRole('button', {
        name: '保存',
      }),
    )
    // 保存走的是同一条路：写回 + 关掉
    expect(first.onChange).toHaveBeenCalledTimes(1)
    expect(first.onClose).toHaveBeenCalled()
    expect(first.onChange.mock.calls[0][0]['会员'].conditions).toHaveLength(2)

    // 再来一次：这次选「不保存」
    const second = renderDialog({ joins: memberOnOrder })
    const dialogs = screen.getAllByRole('dialog', { name: '关联 会员' })
    dialog = dialogs[dialogs.length - 1]
    await userEvent.click(within(dialog).getByRole('button', { name: '新增条件' }))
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
    const { onChange } = renderDialog({ joins: memberOnOrder })
    const dialog = screen.getByRole('dialog', { name: '关联 会员' })
    await userEvent.click(within(dialog).getByRole('button', { name: '新增条件' }))
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('dialog', { name: '还没保存' })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })
})
