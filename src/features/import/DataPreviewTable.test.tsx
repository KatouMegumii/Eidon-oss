import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { DataPreviewTable } from './DataPreviewTable'

/**
 * 三个配置页共用的一张预览表（样式本来就是同一组规则，渲染代码原来有两份）。
 * 差异现在用 props 显式表达：`maxRows`（查询导入砍 100 行、复合全渲染）与
 * `emptyText`（复合写「无数据」、查询导入保持空表）——**调用点的现状一个都没改**。
 */
describe('DataPreviewTable · 三个配置页共用的一张表', () => {
  const props = { wrapClassName: 'w', tableClassName: 't' }

  it('表头与单元格按原样文本化；null/undefined 留空（不写 null）', () => {
    render(
      <DataPreviewTable
        columns={['a', 'b']}
        rows={[
          [1, null],
          ['x', undefined],
        ]}
        {...props}
      />,
    )
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['a', 'b'])
    const cells = screen.getAllByRole('cell').map((td) => td.textContent)
    expect(cells).toEqual(['1', '', 'x', ''])
  })

  it('maxRows：砍到 N 行（查询导入现状 100 行）', () => {
    const rows = Array.from({ length: 5 }, (_, i) => [String(i)])
    render(<DataPreviewTable columns={['n']} rows={rows} maxRows={3} {...props} />)
    expect(screen.getAllByRole('row')).toHaveLength(4) // 表头 1 + 数据 3
  })

  it('不传 maxRows = 全渲染（复合向导现状：行数交给"前 N 行"控制）', () => {
    const rows = Array.from({ length: 5 }, (_, i) => [String(i)])
    render(<DataPreviewTable columns={['n']} rows={rows} {...props} />)
    expect(screen.getAllByRole('row')).toHaveLength(6)
  })

  it('emptyText：没有数据时说的是那句话（复合现状）；不传就仍是空表（查询导入现状）', () => {
    const { unmount } = render(
      <DataPreviewTable columns={['n']} rows={[]} emptyText="无数据" {...props} />,
    )
    expect(screen.getByText('无数据')).toBeInTheDocument()
    unmount()
    render(<DataPreviewTable columns={['n']} rows={[]} {...props} />)
    expect(screen.queryByText('无数据')).toBeNull()
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  it('类名由调用点给（CSS 里那三组选择器指向同一组规则，合并时不改样式）', () => {
    const { container } = render(<DataPreviewTable columns={['n']} rows={[['1']]} {...props} />)
    expect(container.querySelector('.w .t')).not.toBeNull()
  })
})
