import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef, useState } from 'react'
import { Popover } from './Popover'

/**
 * 锚定浮层的**跟随**：浮层是 `position: fixed` 的（要跨出滚动容器的裁剪），
 * 所以锚点滚动时必须重新定位 —— 否则按钮滚走了、浮层还钉在屏幕原处
 * （用户 2026-10-21 截图：对话里滚了一下，"本轮用量"留在半空）。
 */

function Harness() {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  // 锚点在一个滚动容器里（对话列表那样）：滚的是它，不是整页
  return (
    <>
      <div data-testid="scroller" style={{ overflow: 'auto', height: 200 }}>
        <button ref={triggerRef} type="button" onClick={() => setOpen((value) => !value)}>
          用量
        </button>
      </div>
      <Popover
        anchorRef={triggerRef}
        open={open}
        onClose={() => setOpen(false)}
        side="above"
        className="probe-pop"
        ariaLabel="本轮用量"
      >
        <div>明细</div>
      </Popover>
    </>
  )
}

/** jsdom 没有布局：手动给锚点一份 rect，模拟"它滚动了多少"。 */
function stubRect(element: HTMLElement, top: number) {
  element.getBoundingClientRect = () =>
    ({
      left: 100,
      top,
      right: 220,
      bottom: top + 24,
      width: 120,
      height: 24,
      x: 100,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect
}

/** 位置写在 Base UI 的定位层（`.probe-pop` 外面那层）上：`transform: translate(x, y)` 的 y */
function popTop() {
  const layer = document.querySelector('.probe-pop')!.parentElement!
  const m = /translate\(\s*[-\d.]+px,\s*([-\d.]+)px\)/.exec(layer.style.transform)
  return m ? Number.parseFloat(m[1]) : Number.NaN
}

describe('Popover 跟随锚点', () => {
  it('滚动后浮层跟着锚点移动（位移与滚动量一致）', async () => {
    render(<Harness />)
    const trigger = screen.getByRole('button', { name: '用量' })
    stubRect(trigger, 700)

    fireEvent.click(trigger)
    await waitFor(() => expect(document.querySelector('.probe-pop')).not.toBeNull())
    const before = popTop()

    // 往下滚 120px：锚点在视口里往上走同样的距离
    stubRect(trigger, 580)
    fireEvent.scroll(screen.getByTestId('scroller'))

    await waitFor(() => expect(popTop()).toBeLessThan(before))
    expect(before - popTop()).toBeCloseTo(120, 0)
  })

  it('关闭后不再跟着动（监听器已摘掉）', async () => {
    render(<Harness />)
    const trigger = screen.getByRole('button', { name: '用量' })
    stubRect(trigger, 700)

    fireEvent.click(trigger)
    await waitFor(() => expect(document.querySelector('.probe-pop')).not.toBeNull())
    fireEvent.click(trigger) // 收起
    await waitFor(() => expect(document.querySelector('.probe-pop')).toBeNull())

    // 再滚一次不该抛错，也不该凭空冒出浮层
    stubRect(trigger, 400)
    fireEvent.scroll(screen.getByTestId('scroller'))
    expect(document.querySelector('.probe-pop')).toBeNull()
  })
})

/**
 * 非模态浮层不设陷阱，但**关掉要还焦点**（2026-11-03 起由 Base UI 的 `finalFocus` 负责，
 * 以前是 `useRestoreFocusOnClose`）：焦点进了浮层里的控件，Esc / 点外面关掉后要回到触发器，
 * 否则键盘用户的焦点掉到 body 上，得从页面开头重新 Tab。
 */
function FocusHarness() {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => setOpen((value) => !value)}>
        打开
      </button>
      <button type="button">别处</button>
      <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} ariaLabel="面板">
        <input aria-label="里面的输入框" />
      </Popover>
    </>
  )
}

describe('Popover 关闭时归还焦点', () => {
  it('焦点在浮层里时按 Esc 关掉 → 回到触发器', async () => {
    render(<FocusHarness />)
    const trigger = screen.getByRole('button', { name: '打开' })
    trigger.focus()
    fireEvent.click(trigger)
    const input = await screen.findByLabelText('里面的输入框')
    input.focus()
    expect(document.activeElement).toBe(input)

    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '面板' })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })
})
