import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { DialogLayer } from './DialogLayer'
import { Select } from '../controls/Select'

/**
 * `DialogLayer` 的关闭口径（2026-11-04 浮层第 6 步，换 Base UI Dialog）。
 *
 * 原来每张卡各写一份 window 上的 Esc 监听、各自判断"上面还开着谁"；现在全在这一层。
 * 钉住四件事：卡里开着的下拉先收自己、嵌套只关最上面那层、点遮罩关点卡不关、`dismissible=false` 两样都停。
 */
function WithSelect({ onClose }: { onClose: () => void }) {
  const [value, setValue] = useState('a')
  return (
    <DialogLayer className="modal" onClose={onClose} ariaLabel="外层">
      <Select
        value={value}
        onChange={setValue}
        ariaLabel="选一个"
        options={[
          { value: 'a', label: '甲' },
          { value: 'b', label: '乙' },
        ]}
      />
    </DialogLayer>
  )
}

function Nested({ onOuter, onInner }: { onOuter: () => void; onInner: () => void }) {
  return (
    <DialogLayer
      className="modal"
      overlayClassName="dlg-overlay"
      onClose={onOuter}
      ariaLabel="外层"
    >
      外层内容
      <DialogLayer
        className="fcard"
        overlayClassName="fcard-overlay"
        onClose={onInner}
        ariaLabel="里层"
      >
        里层内容
      </DialogLayer>
    </DialogLayer>
  )
}

describe('DialogLayer · 关闭只认 Esc 与点遮罩，且只归最上面那层', () => {
  it('卡里开着下拉时 Esc 只收下拉；再按一次才关这一层', async () => {
    const onClose = vi.fn()
    render(<WithSelect onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: '选一个' }))
    expect(await screen.findByRole('listbox')).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(onClose).not.toHaveBeenCalled()

    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('嵌套两层：Esc 只关里层', async () => {
    const onOuter = vi.fn()
    const onInner = vi.fn()
    render(<Nested onOuter={onOuter} onInner={onInner} />)
    await userEvent.keyboard('{Escape}')
    expect(onInner).toHaveBeenCalledTimes(1)
    expect(onOuter).not.toHaveBeenCalled()
  })

  it('嵌套两层：点里层的遮罩只关里层；里层挂在外层的 portal 里、DOM 更靠后（同一个 z-index 下压在上面）', async () => {
    const onOuter = vi.fn()
    const onInner = vi.fn()
    render(<Nested onOuter={onOuter} onInner={onInner} />)
    const outer = document.querySelector('.dlg-overlay') as HTMLElement
    const inner = document.querySelector('.fcard-overlay') as HTMLElement
    expect(outer.compareDocumentPosition(inner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await userEvent.click(inner)
    expect(onInner).toHaveBeenCalledTimes(1)
    expect(onOuter).not.toHaveBeenCalled()
  })

  it('点遮罩关掉；点卡片里面不关', async () => {
    const onClose = vi.fn()
    render(
      <DialogLayer className="modal" onClose={onClose} ariaLabel="一层">
        <p>正文</p>
      </DialogLayer>,
    )
    await userEvent.click(screen.getByText('正文'))
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(document.querySelector('.modal-overlay') as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('dismissible=false：Esc 与点遮罩都不关', async () => {
    const onClose = vi.fn()
    render(
      <DialogLayer className="modal" onClose={onClose} dismissible={false} ariaLabel="一层">
        <p>正文</p>
      </DialogLayer>,
    )
    await userEvent.keyboard('{Escape}')
    await userEvent.click(document.querySelector('.modal-overlay') as HTMLElement)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('portal 到 body（不留在调用方的 DOM 里）；传 container 就挂到那里', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const { container } = render(
      <DialogLayer className="modal" onClose={vi.fn()} container={host} ariaLabel="一层">
        x
      </DialogLayer>,
    )
    expect(container.querySelector('.modal-overlay')).toBeNull()
    expect(host.querySelector('.modal-overlay > .modal[role="dialog"]')).not.toBeNull()
    host.remove()
  })
})
