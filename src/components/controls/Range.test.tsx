import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { Range } from './Range'

describe('Range — 范围滑块原语', () => {
  it('固定 type=range，透传 className 与 onChange', () => {
    const onChange = vi.fn()
    render(
      <Range
        className="zoom-slider"
        aria-label="画布缩放"
        min={10}
        max={400}
        value={100}
        onChange={onChange}
      />,
    )
    const input = screen.getByLabelText('画布缩放') as HTMLInputElement
    expect(input.type).toBe('range')
    expect(input).toHaveClass('zoom-slider')
    fireEvent.change(input, { target: { value: '120' } })
    expect(onChange).toHaveBeenCalled()
  })
})
