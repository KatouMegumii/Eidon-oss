import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FieldRow } from './FieldRow'

describe('FieldRow（标签 + 控件同一行）', () => {
  it('渲染成 .field-row-label：标签在左列，控件是同一行的下一个子元素', () => {
    const { container } = render(
      <FieldRow label="显示网格">
        <button type="button">开关</button>
      </FieldRow>,
    )
    const row = container.querySelector('.field-row-label') as HTMLElement
    expect(row).not.toBeNull()
    expect(row.children[0].tagName).toBe('SPAN')
    expect(row.children[0]).toHaveTextContent('显示网格')
    expect(row.children[1].tagName).toBe('BUTTON')
  })

  it('labelClassName 给标签加小节样式（group-subtitle）', () => {
    const { container } = render(
      <FieldRow label="位置" labelClassName="group-subtitle">
        <span>x</span>
      </FieldRow>,
    )
    expect(container.querySelector('.field-row-label > .group-subtitle')).not.toBeNull()
  })

  it('className 与其余属性叠在行上（--tight / style / key）', () => {
    const { container } = render(
      <FieldRow label="尺寸" className="field-row-label--tight" style={{ marginTop: 13 }}>
        <span>x</span>
      </FieldRow>,
    )
    const row = container.querySelector('.field-row-label') as HTMLElement
    expect(row).toHaveClass('field-row-label--tight')
    expect(row).toHaveStyle({ marginTop: '13px' })
    expect(screen.getByText('尺寸')).toBeInTheDocument()
  })

  it('label 可以是元素（表达式标签）', () => {
    render(
      <FieldRow label={<strong>横向</strong>}>
        <span>x</span>
      </FieldRow>,
    )
    expect(screen.getByText('横向').tagName).toBe('STRONG')
  })
})
