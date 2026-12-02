import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NumberField } from './NumberField'

/**
 * `NumberField` 的行为契约（2026-10-22 补：这个原语此前**零测试**）。
 *
 * 它看着像个输入框，实际有三套互相打架的东西，每条都在文件头写着"为什么"：
 * 1. **草稿值**：清空重打时不能立刻被夹回下限，否则数字打不进去；
 * 2. **失焦 / 回车才提交**（夹进 [min,max]），`live` 模式边打边提交；
 * 3. **拖动调值**（Photoshop/Figma 的 scrub）：按下即 `preventDefault` + 上锁，
 *    横向过 3px 阈值才真开始拖，Shift ×10 / Alt ×0.1，没拖过阈值就要把焦点补回来。
 *
 * 这里按这三套分别钉住 —— 尤其是第 3 套里"按下就拦默认行为"这条，
 * 它是 AGENTS「拖动不许把文字选蓝」的落点，回退成"过阈值才拦"是踩过的坑。
 */
describe('NumberField — 数字输入原语', () => {
  beforeEach(() => {
    document.body.className = ''
  })
  afterEach(() => {
    document.body.className = ''
  })

  const setup = (props: Partial<React.ComponentProps<typeof NumberField>> = {}) => {
    const onValue = vi.fn()
    render(
      <NumberField
        value={8}
        min={2}
        max={24}
        label="列"
        ariaLabel="列数"
        onValue={onValue}
        {...props}
      />,
    )
    return { onValue, input: screen.getByLabelText('列数') as HTMLInputElement }
  }

  it('初值按整数显示', () => {
    const { input } = setup()
    expect(input.value).toBe('8')
  })

  it('precision 放开小数：12.5 原样提交，不再四舍五入成 13', async () => {
    const user = userEvent.setup()
    const { onValue, input } = setup({ value: 8, precision: 2 })
    await user.clear(input)
    await user.type(input, '12.5')
    await user.tab()
    expect(onValue).toHaveBeenLastCalledWith(12.5, true)
    expect(input.value).toBe('12.5')
  })

  describe('草稿值：清空重打不会被夹回去', () => {
    it('清空后输入 "12" 得到 12（而不是先被夹成 24 再变 2412）', async () => {
      const user = userEvent.setup()
      const { onValue, input } = setup()
      await user.clear(input)
      expect(input.value).toBe('')
      await user.type(input, '12')
      expect(input.value).toBe('12')
      // 打字过程中不提交（live=false 时一次都不该提交）
      expect(onValue).not.toHaveBeenCalled()
    })

    it('失焦时提交夹取后的值', async () => {
      const user = userEvent.setup()
      const { onValue, input } = setup()
      await user.clear(input)
      await user.type(input, '99')
      fireEvent.blur(input)
      // 99 超过 max=24 → 夹成 24
      expect(onValue).toHaveBeenCalledWith(24, true)
      expect(input.value).toBe('24')
    })

    it('低于下限时夹到 min', async () => {
      const user = userEvent.setup()
      const { onValue, input } = setup()
      await user.clear(input)
      await user.type(input, '1')
      fireEvent.blur(input)
      expect(onValue).toHaveBeenCalledWith(2, true)
    })

    it('空值 / 非数字回退成当前值', async () => {
      const user = userEvent.setup()
      const { onValue, input } = setup()
      await user.clear(input)
      fireEvent.blur(input)
      expect(onValue).toHaveBeenCalledWith(8, true)
    })
  })

  describe('键盘', () => {
    it('回车 = 失焦提交', async () => {
      const user = userEvent.setup()
      const { onValue, input } = setup()
      await user.clear(input)
      await user.type(input, '16{Enter}')
      expect(onValue).toHaveBeenCalledWith(16, true)
    })

    it('Esc = 丢弃草稿、回到原值', async () => {
      const user = userEvent.setup()
      const { onValue, input } = setup()
      await user.clear(input)
      await user.type(input, '20')
      await user.type(input, '{Escape}')
      // 草稿回到原值，**且不提交**（什么都没变，不该产生一次编辑）
      expect(input.value).toBe('8')
      expect(onValue).not.toHaveBeenCalled()
    })
  })

  describe('live 模式：边打边提交', () => {
    it('每次输入都提交 commit=false', async () => {
      const user = userEvent.setup()
      const { onValue, input } = setup({ live: true })
      await user.clear(input)
      await user.type(input, '12')
      const commits = onValue.mock.calls.filter(([, c]) => c === false)
      expect(commits.length).toBeGreaterThan(0)
      // live 模式下也不该出现 commit=true 的"逐字提交"
      expect(onValue.mock.calls.filter(([, c]) => c === true)).toEqual([])
    })
  })

  describe('拖动调值（scrub）', () => {
    it('按下那一刻就 preventDefault，并给 body 上拖动锁', () => {
      const { input } = setup()
      const ev = fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 })
      // fireEvent 返回 false = defaultPrevented
      expect(ev).toBe(false)
      expect(document.body.className).toContain('is-dragging')
    })

    it('横向过阈值才调值：拖 10px = +10', () => {
      const { onValue, input } = setup()
      fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 })
      fireEvent.pointerMove(input, { clientX: 102 }) // 未过 3px：不算拖
      expect(onValue).not.toHaveBeenCalled()
      fireEvent.pointerMove(input, { clientX: 110 })
      expect(onValue).toHaveBeenCalledWith(18, false)
      fireEvent.pointerUp(input)
      expect(onValue).toHaveBeenLastCalledWith(18, true)
    })

    it('Shift = ×10 粗调（阈率先过，再看倍率）', () => {
      const { onValue, input } = setup()
      fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 })
      // 4px（过 3px 阈值）× 1 × 10 = +40 → 夹到上限 24
      fireEvent.pointerMove(input, { clientX: 104, shiftKey: true })
      expect(onValue).toHaveBeenCalledWith(24, false)
      // 同一次拖动里反向拉回来：-4px × 10 = -40 → 夹到下限 2
      fireEvent.pointerMove(input, { clientX: 96, shiftKey: true })
      expect(onValue).toHaveBeenLastCalledWith(2, false)
    })

    it('Alt = ×0.1 细调（至少 ±1 的整数步进）', () => {
      const { onValue, input } = setup()
      fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 })
      fireEvent.pointerMove(input, { clientX: 110, altKey: true })
      // 10px × 0.1 = +1 → 9
      expect(onValue).toHaveBeenCalledWith(9, false)
    })

    it('拖动被上限夹住', () => {
      const { onValue, input } = setup()
      fireEvent.pointerDown(input, { button: 0, clientX: 0, pointerId: 1 })
      fireEvent.pointerMove(input, { clientX: 999 })
      expect(onValue).toHaveBeenCalledWith(24, false)
    })

    it('没拖过阈值 = 单击：把焦点补回来（默认行为已被按下时拦掉）', () => {
      const { input } = setup()
      fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 })
      fireEvent.pointerUp(input, { clientX: 100 })
      expect(document.activeElement).toBe(input)
      // 松开时不上锁
      expect(document.body.className).not.toContain('is-dragging')
    })

    it('焦点已在输入框里时，按下不抢（否则没法选一段数字重打）', () => {
      const { input } = setup()
      input.focus()
      const ev = fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 })
      // 没被拦（返回 true）→ 允许浏览器做正常的选字
      expect(ev).toBe(true)
      expect(document.body.className).not.toContain('is-dragging')
    })
  })

  describe('外观两档', () => {
    it('bare 只出输入框（标签由外层行给）', () => {
      const { container } = render(
        <NumberField
          bare
          value={8}
          min={2}
          max={24}
          label="列"
          ariaLabel="列数"
          onValue={vi.fn()}
        />,
      )
      expect(container.querySelector('.number-field')).toBeNull()
      expect(container.querySelector('input.field-input')).not.toBeNull()
    })

    it('boxed 带小标签与单位', () => {
      const { container } = render(
        <NumberField
          value={8}
          min={2}
          max={24}
          label="列"
          suffix="px"
          ariaLabel="列数"
          onValue={vi.fn()}
        />,
      )
      expect(container.querySelector('.number-field')).not.toBeNull()
      expect(container.querySelector('label')?.textContent).toBe('列')
      expect(container.querySelector('.suffix')?.textContent).toBe('px')
    })

    it('disabled 时按下不启动拖动', () => {
      const { onValue, input } = setup({ disabled: true })
      fireEvent.pointerDown(input, { button: 0, clientX: 100, pointerId: 1 })
      fireEvent.pointerMove(input, { clientX: 150 })
      expect(onValue).not.toHaveBeenCalled()
    })
  })

  describe('allowEmpty / 可选边界', () => {
    it('清空后失焦调 onEmpty，不夹回、不调 onValue', async () => {
      const user = userEvent.setup()
      const onEmpty = vi.fn()
      const { onValue, input } = setup({ allowEmpty: true, onEmpty })
      await user.clear(input)
      fireEvent.blur(input)
      expect(onEmpty).toHaveBeenCalledTimes(1)
      expect(onValue).not.toHaveBeenCalled()
    })

    it('value=null 时显示为空', () => {
      const { input } = setup({ value: null, allowEmpty: true })
      expect(input.value).toBe('')
    })

    it('没有 min/max 时允许负数并原样提交', async () => {
      const user = userEvent.setup()
      const { onValue, input } = setup({ value: -5, min: undefined, max: undefined })
      await user.clear(input)
      await user.type(input, '-12')
      fireEvent.blur(input)
      expect(onValue).toHaveBeenCalledWith(-12, true)
    })
  })
})
