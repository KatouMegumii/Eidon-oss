import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ChartCalcFieldDialog } from './ChartCalcFieldDialog'
import type { PickableField } from './ChartFieldPicker'

/**
 * 「自定义维度 / 指标」弹窗（2026-11-20）。
 *
 * 钉四件事：新建时给一个不重名的默认名、没选来源字段时保存不可点、
 * 保存下去的是**结构化描述**（名字 + 字段 + 计算方式 + 分组依据）、编辑态多一枚「删除」。
 */
const FIELDS: PickableField[] = [
  { name: '区域', dtype: 'varchar', role: 'dimension' },
  { name: '金额', dtype: 'decimal', role: 'measure' },
]

const base = {
  open: true,
  editing: null,
  fields: FIELDS,
  dims: ['区域'],
  onClose: vi.fn(),
  onSave: vi.fn(),
}

describe('自定义字段弹窗', () => {
  it('新建：默认名不跟已有字段重名；没选来源字段时保存不可点', async () => {
    render(<ChartCalcFieldDialog {...base} />)
    expect(screen.getByText('新建字段')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '字段名称' })).toHaveValue('计算字段1')
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument()
    // 编辑态才有的「删除」不在
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull()
  })

  it('选好字段：保存下去的是结构化描述（计算方式 + 分组依据）', async () => {
    const onSave = vi.fn()
    render(<ChartCalcFieldDialog {...base} onSave={onSave} />)
    await userEvent.click(screen.getByRole('button', { name: '来源字段' }))
    await userEvent.click(await screen.findByRole('option', { name: '金额' }))
    await userEvent.click(screen.getByRole('button', { name: '分组依据' }))
    await userEvent.click(await screen.findByRole('option', { name: '区域' }))
    const save = screen.getByRole('button', { name: '保存' })
    expect(save).toBeEnabled()
    await userEvent.click(save)
    expect(onSave).toHaveBeenCalledWith({
      name: '计算字段1',
      field: '金额',
      agg: 'sum',
      partition_by: ['区域'],
    })
  })

  it('编辑：按现有那一条回填，并能删除定义', async () => {
    const onDelete = vi.fn()
    render(
      <ChartCalcFieldDialog
        {...base}
        editing={{ name: '区域总额', field: '金额', agg: 'max', partition_by: ['区域'] }}
        onDelete={onDelete}
      />,
    )
    expect(screen.getByText('编辑字段')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '字段名称' })).toHaveValue('区域总额')
    expect(screen.getByRole('button', { name: '计算方式' })).toHaveTextContent('最大值')
    await userEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(onDelete).toHaveBeenCalledWith('区域总额')
  })
})
