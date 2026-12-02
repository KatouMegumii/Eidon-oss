import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { createRef } from 'react'
import { Input } from './Input'

/**
 * `Input` 原语（2026-10-22，判据 4 的 `Input` 一档）。
 *
 * 它**不碰视觉**（外观本来就只有一份，在 `tokens.css` 的 `input` 里），只管两件事：
 * ① 类名的出处（`field-input` / `modal-form__input` 两套收成 `variant`）；
 * ② 给 `NumberField` 一个共同祖先（以前它自己手写 `<input className="field-input">`）。
 *
 * 所以这里钉的重点是 **DOM 必须逐字不变** —— 迁移 17 处时如果 class 串变了，
 * 就是静默的视觉改动，而这种改动不会在任何别的测试里出现。
 */
describe('Input — 文本框原语', () => {
  it('默认输出 `field-input`（与迁移前手写的一模一样）', () => {
    const { container } = render(<Input aria-label="名称" />)
    const el = container.querySelector('input') as HTMLInputElement
    expect(el.className).toBe('field-input')
  })

  it('`variant="form"` 输出 `modal-form__input`', () => {
    const { container } = render(<Input variant="form" aria-label="名称" />)
    expect((container.querySelector('input') as HTMLInputElement).className).toBe(
      'modal-form__input',
    )
  })

  it('`variant="panel"` 带着基础类 `field-input` 再加面板档（岛里的上下文布局规则照旧命中）', () => {
    const { container } = render(<Input variant="panel" aria-label="宽" />)
    expect((container.querySelector('input') as HTMLInputElement).className).toBe(
      'field-input field-input--panel',
    )
  })

  it('额外类名接在原语类后面（顺序稳定）', () => {
    const { container } = render(
      <Input variant="form" className="import-config__num" aria-label="上限" />,
    )
    expect((container.querySelector('input') as HTMLInputElement).className).toBe(
      'modal-form__input import-config__num',
    )
  })

  it('原生属性全部透传（type / value / placeholder / disabled / aria）', () => {
    render(<Input aria-label="宽度" type="number" placeholder="24" disabled value={24} readOnly />)
    const el = screen.getByLabelText('宽度') as HTMLInputElement
    expect(el.type).toBe('number')
    expect(el.placeholder).toBe('24')
    expect(el.disabled).toBe(true)
    expect(el.value).toBe('24')
  })

  it('onChange 能拿到输入（受控用法照常）', () => {
    const onChange = vi.fn()
    render(<Input aria-label="名称" onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'abc' } })
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('ref 指到真实 input（NumberField 靠它做拖动与聚焦）', () => {
    const ref = createRef<HTMLInputElement>()
    render(<Input ref={ref} aria-label="值" />)
    expect(ref.current).toBeInstanceOf(HTMLInputElement)
    expect(ref.current).toBe(screen.getByLabelText('值'))
  })

  it('`invalid` 落成 aria-invalid；不传则没有这个属性', () => {
    const { container: a } = render(<Input aria-label="甲" invalid />)
    expect(a.querySelector('input')?.getAttribute('aria-invalid')).toBe('true')
    const { container: b } = render(<Input aria-label="乙" />)
    expect(b.querySelector('input')?.hasAttribute('aria-invalid')).toBe(false)
  })

  it('不渲染任何包装元素（`<input>` 是唯一子节点，layout 不受影响）', () => {
    const { container } = render(<Input aria-label="名称" />)
    expect(container.children).toHaveLength(1)
    expect(container.firstElementChild?.tagName).toBe('INPUT')
  })
})
