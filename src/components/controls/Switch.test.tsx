import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Switch } from './Switch'

/** 受控宿主：真实用法都是「外部状态 + onChange 翻」。 */
function Host({
  initial = false,
  disabled = false,
  onChange = vi.fn(),
}: {
  initial?: boolean
  disabled?: boolean
  onChange?: (next: boolean) => void
}) {
  const [on, setOn] = useState(initial)
  return (
    <Switch
      label="显示网格"
      checked={on}
      disabled={disabled}
      onChange={(next) => {
        setOn(next)
        onChange(next)
      }}
    />
  )
}

describe('Switch（全站唯一一份开关）', () => {
  it('是可访问的 switch：role + aria-checked 反映状态', async () => {
    render(<Host />)
    const el = screen.getByRole('switch', { name: '显示网格' })
    expect(el).toHaveAttribute('aria-checked', 'false')
    // 它是真的 <button>（键盘 Space/Enter 天然可用），不是 div 拼的
    expect(el.tagName).toBe('BUTTON')
    expect(el).toHaveAttribute('type', 'button')

    await userEvent.click(el)
    expect(el).toHaveAttribute('aria-checked', 'true')
  })

  it('点击只报"翻到哪个值"，不自己造状态', async () => {
    const onChange = vi.fn()
    render(<Host onChange={onChange} />)
    const el = screen.getByRole('switch')
    await userEvent.click(el)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(true)
    await userEvent.click(el)
    expect(onChange).toHaveBeenLastCalledWith(false)
  })

  it('禁用时不报变更', async () => {
    const onChange = vi.fn()
    render(<Host disabled onChange={onChange} />)
    await userEvent.click(screen.getByRole('switch'))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('尺寸只有两档：默认 md，sm 补 `switch--sm`', () => {
    const { rerender } = render(<Switch label="a" checked={false} />)
    expect(screen.getByRole('switch')).toHaveClass('switch')
    expect(screen.getByRole('switch')).not.toHaveClass('switch--sm')

    rerender(<Switch label="a" checked size="sm" />)
    expect(screen.getByRole('switch')).toHaveClass('switch', 'switch--sm')
  })

  it('调用方要拦冒泡时（套在可点击行里）onChange 仍然生效', async () => {
    const onChange = vi.fn()
    const onRowClick = vi.fn()
    render(
      <div onClick={onRowClick}>
        <Switch
          label="b"
          checked={false}
          onChange={onChange}
          onClick={(e) => e.stopPropagation()}
        />
      </div>,
    )
    await userEvent.click(screen.getByRole('switch'))
    expect(onChange).toHaveBeenCalledWith(true)
    expect(onRowClick).not.toHaveBeenCalled()
  })
})
