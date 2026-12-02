import { describe, it, expect } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { vi } from 'vitest'
import { Modal } from './Modal'

/**
 * `Modal` 的键盘契约（2026-10-29，交付计划 ③）。
 *
 * 为什么单独一条：焦点陷阱原来是一个单独的 hook，**hook 写对了但没接到 Modal 上**
 * 是完全可能的（建了没接）。2026-11-04 起陷阱由 Base UI Dialog（`DialogLayer`）管，这条照样适用。这条从"用户实际打开的 Modal"出发，验三件事：
 * 焦点进容器、Tab 留在里面、关掉后回到触发按钮。
 */
function Host({ onInside }: { onInside?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        打开弹窗
      </button>
      {open && (
        <Modal title="测试" onClose={() => setOpen(false)}>
          <button type="button" onClick={onInside}>
            里面的按钮
          </button>
        </Modal>
      )}
    </>
  )
}

describe('Modal · 键盘', () => {
  it('打开后焦点进弹窗，Esc 关掉后回到触发按钮', async () => {
    render(<Host />)
    const trigger = screen.getByRole('button', { name: '打开弹窗' })
    await userEvent.click(trigger)
    const dialog = screen.getByRole('dialog')
    // Base UI 在下一帧才把焦点挪进去
    await waitFor(() => expect(dialog).toHaveFocus())

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('Tab 在弹窗内部循环（不会跑到背后的页面）', async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: '打开弹窗' }))
    const dialog = screen.getByRole('dialog')
    const inside = screen.getByRole('button', { name: '里面的按钮' })
    const close = screen.getByRole('button', { name: '关闭' })
    await waitFor(() => expect(dialog).toHaveFocus())

    // 容器 → 第一个控件（✕ 在 DOM 里先出现）
    await userEvent.tab()
    expect(close).toHaveFocus()
    await userEvent.tab()
    expect(inside).toHaveFocus()
    // 最后一个再 Tab → 回到第一个，而不是跑到 dialog 外面（Base UI 先落到卡片尾部的哨兵上，下一帧转回第一个）
    await userEvent.tab()
    await waitFor(() => expect(close).toHaveFocus())
    expect(dialog.contains(document.activeElement)).toBe(true)
  })
})

it('Enter 能激活弹窗里获得焦点的按钮（键盘可达不仅是"能 Tab 到"）', async () => {
  const onInside = vi.fn()
  render(<Host onInside={onInside} />)
  await userEvent.click(screen.getByRole('button', { name: '打开弹窗' }))
  screen.getByRole('button', { name: '里面的按钮' }).focus()
  await userEvent.keyboard('{Enter}')
  expect(onInside).toHaveBeenCalledTimes(1)
})
