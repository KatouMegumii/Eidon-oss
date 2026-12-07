import { describe, it, expect, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import { ImportSourcePicker } from './ImportSourcePicker'

/**
 * 数据来源选择弹窗：结构换成了共享的 `<Modal>`（原来自己搭 overlay/header/close）。
 * 换它的收益就是这里钉的第一条——**Esc 现在能关**（原来没有）。
 */
describe('ImportSourcePicker · 换成共享 Modal 之后', () => {
  it('Esc 关掉它（原来手写壳没有 Esc）', async () => {
    const onClose = vi.fn()
    render(<ImportSourcePicker onSelect={vi.fn()} onClose={onClose} />)
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })

  it('点遮罩关掉，点卡片不关（先关再选中）', async () => {
    const onClose = vi.fn()
    const onSelect = vi.fn()
    render(<ImportSourcePicker onSelect={onSelect} onClose={onClose} />)
    await userEvent.click(document.querySelector('.modal-overlay') as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: /本地文件/ }))
    expect(onSelect).toHaveBeenCalledWith('file')
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('标题与关闭按钮还是原来那套（观感不变）', () => {
    render(<ImportSourcePicker onSelect={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('选择数据来源')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument()
  })
})
