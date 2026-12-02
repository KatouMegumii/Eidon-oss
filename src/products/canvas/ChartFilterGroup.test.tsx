import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PlanFilter } from '../../lib/queryPlan'
import { ChartFilterGroup } from './ChartFilterGroup'
import type { PickableField } from './ChartFieldPicker'

/**
 * 「筛选」通道（2026-11-20 接入）。
 *
 * 钉四件事：空态那枚虚线行是入口、挑字段就落一条条件（操作符给默认「等于」）、
 * 取值 / 操作符改得动（换成"为空"时取值要清掉，后端会拒"该条件不需要取值"）、
 * 移除把这一条摘掉。
 */
const FIELDS: PickableField[] = [
  { name: '区域', dtype: 'varchar', role: 'dimension' },
  { name: '订单数', dtype: 'integer', role: 'measure' },
]

const base = {
  fields: FIELDS,
  filters: [] as PlanFilter[],
  onChange: vi.fn(),
}

describe('筛选 · 空态', () => {
  it('卡头与虚线行都是入口，不写"待接入"', async () => {
    const onChange = vi.fn()
    render(<ChartFilterGroup {...base} onChange={onChange} />)
    expect(screen.getByRole('button', { name: '添加筛选条件' })).toBeInTheDocument()
    const empty = screen.getByRole('button', { name: '选择筛选字段' })
    expect(empty.textContent).toContain('添加条件')
    expect(screen.queryByText('待接入')).toBeNull()

    await userEvent.click(empty)
    const pop = await screen.findByRole('dialog', { name: '选择筛选字段' })
    expect(within(pop).getByText('按字段筛选')).toBeInTheDocument()
    // 字段列表里没有「维度 / 度量」小标题（用户 2026-11-20："不需要这个"）
    expect(pop.querySelector('.chart-pick__group')).toBeNull()
    await userEvent.click(within(pop).getByRole('button', { name: /区域/ }))
    // 一条新条件：字段 + 默认「等于」，取值留空等人填；挑完就收起来
    expect(onChange).toHaveBeenCalledWith([{ field: '区域', op: 'eq', value: null, values: [] }])
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('筛选 · 一条条件', () => {
  const one: PlanFilter[] = [{ field: '区域', op: 'eq', value: '北京', values: [] }]

  it('字段名 + 操作符 + 取值都在；改取值写回整份条件表', async () => {
    const onChange = vi.fn()
    render(<ChartFilterGroup {...base} filters={one} onChange={onChange} />)
    expect(screen.getByRole('button', { name: '筛选字段：区域' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '筛选方式' })).toHaveTextContent('等于')
    const value = screen.getByRole('textbox', { name: '筛选取值' })
    expect(value).toHaveValue('北京')

    await userEvent.type(value, '市')
    expect(onChange).toHaveBeenLastCalledWith([{ ...one[0], value: '北京市' }])
  })

  it('换成「为空」：取值输入框消失、value 清空（后端拒"该条件不需要取值"）', async () => {
    const onChange = vi.fn()
    render(<ChartFilterGroup {...base} filters={one} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: '筛选方式' }))
    await userEvent.click(await screen.findByRole('option', { name: '为空' }))
    expect(onChange).toHaveBeenLastCalledWith([{ ...one[0], op: 'is_null', value: null }])
    const last = onChange.mock.calls[onChange.mock.calls.length - 1]?.[0] as PlanFilter[]
    expect(last[0]?.value).toBeNull()
  })

  it('移除这一条：写回空表', async () => {
    const onChange = vi.fn()
    render(<ChartFilterGroup {...base} filters={one} onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: '移除筛选' }))
    expect(onChange).toHaveBeenCalledWith([])
  })
})
