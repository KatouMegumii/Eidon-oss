import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Badge } from './Badge'

describe('Badge（全站唯一一份徽章）', () => {
  it('默认是 md 胶囊，不带尺寸/形状修饰类', () => {
    render(<Badge>就绪</Badge>)
    const el = screen.getByText('就绪')
    expect(el.className).toBe('badge')
  })

  it('色档、尺寸、形状各拼一个修饰类', () => {
    render(
      <Badge tone="green" size="sm" shape="rect" className="fcard__badge">
        字段设置
      </Badge>,
    )
    expect(screen.getByText('字段设置')).toHaveClass(
      'badge',
      'badge--green',
      'badge--sm',
      'badge--rect',
      'fcard__badge',
    )
  })

  it('xs / lg 与 solid（计数气泡）', () => {
    render(
      <Badge size="xs" tone="solid">
        3
      </Badge>,
    )
    expect(screen.getByText('3')).toHaveClass('badge', 'badge--xs', 'badge--solid')
  })

  it('其余属性原样透传（title / role / aria-label）', () => {
    render(
      <Badge tone="amber" role="note" title="缺 2 个值" aria-label="缺 2 个值">
        不完整
      </Badge>,
    )
    const el = screen.getByRole('note')
    expect(el).toHaveAttribute('title', '缺 2 个值')
    expect(el).toHaveAttribute('aria-label', '缺 2 个值')
  })
})
