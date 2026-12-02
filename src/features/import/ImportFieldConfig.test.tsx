import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FieldDtype, SchemaField } from '../../lib/fileIngestApi'
import { SchemaFieldList } from './ImportFieldConfig'

/**
 * 导入第二步的字段列表（2026-11-19 起按角色分组）。
 *
 * 这里最要紧的不是"有没有标题"，而是**分组换了排法、序号没换** ——
 * `onEdit` 收的是源表的列序号，点「度量」组里那一行，回传的必须还是它在源表里的位置。
 */
const field = (
  name: string,
  dtype: FieldDtype,
  semantic_role?: 'dimension' | 'measure' | 'auto',
): SchemaField => ({
  name,
  dtype,
  nullable: true,
  semantic_role,
})

describe('SchemaFieldList 按角色分组', () => {
  it('维度在前、度量在后，标题各一段', () => {
    render(
      <SchemaFieldList
        fields={[field('区域', 'string'), field('GMV', 'decimal'), field('渠道', 'string')]}
      />,
    )
    expect(screen.getAllByText(/^(维度|度量)$/).map((n) => n.textContent)).toEqual(['维度', '度量'])
  })

  it('按角色分而不是按类型：文本的度量排在度量组', () => {
    render(
      <SchemaFieldList
        fields={[field('客户编号', 'string', 'measure'), field('区域', 'string')]}
      />,
    )
    const groups = document.querySelectorAll('.schema-field-list__group')
    expect(groups).toHaveLength(2)
    expect(groups[0].textContent).toContain('区域')
    expect(groups[1].textContent).toContain('客户编号')
    expect(groups[1].textContent).not.toContain('区域')
  })

  it('点一行回传的是**源表序号**，不是分组里的位置', async () => {
    const onEdit = vi.fn()
    render(
      <SchemaFieldList
        fields={[field('区域', 'string'), field('GMV', 'decimal'), field('渠道', 'string')]}
        onEdit={onEdit}
      />,
    )
    // 维度组里第二行是「渠道」，它的源表序号是 2（不是 1）
    await userEvent.click(screen.getByRole('button', { name: /渠道/ }))
    expect(onEdit).toHaveBeenCalledWith(2)
  })

  it('只有一类时不出空标题', () => {
    render(<SchemaFieldList fields={[field('GMV', 'decimal')]} />)
    expect(screen.queryByText('维度')).toBeNull()
    expect(screen.getByText('度量')).toBeInTheDocument()
  })
})
