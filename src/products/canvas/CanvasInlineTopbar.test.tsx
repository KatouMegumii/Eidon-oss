import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { CanvasInlineTopbar } from './CanvasInlineTopbar'

/**
 * 四栏那一屏的编辑器栏头（用户 2026-11-06）。
 *
 * 钉三件事：**类型图标是 `file-pen`**（与对话栏的 `message-square`、产物栏的 `package`
 * 各不相同）、标题只有页面名（没有「项目 /」二级路径）、右侧仍是那四个页面动作。
 */
const noop = () => {}

const page = {
  id: 'pg1',
  project_id: 'p1',
  name: '测试页面',
  created_at: '2026-10-01 10:00:00',
  updated_at: '2026-10-01 10:00:00',
}

const editor = {
  preview: false,
  setPreview: noop,
  setSelection: noop,
  saveError: null,
  dirty: false,
  saveNow: noop,
  page,
  setConfirmingDelete: noop,
  renaming: false,
  setRenaming: noop,
  setConfirmingRename: noop,
} as unknown as Parameters<typeof CanvasInlineTopbar>[0]['editor']

describe('编辑器栏头（四栏那一屏）', () => {
  it('类型图标 + 页面名；没有「项目 /」二级路径', () => {
    const { container } = render(<CanvasInlineTopbar editor={editor} />)

    const head = container.querySelector('.ws-split-head')!
    expect(head.querySelector('.lucide-file-pen')).not.toBeNull()
    expect(head.querySelector('.lucide-message-square')).toBeNull()
    expect(screen.getByText('测试页面')).toBeInTheDocument()
    expect(head.textContent).not.toContain('/')
  })

  it('右侧只剩三个动作：预览 / 导出（未接）/ 保存（删除搬进「产物」行的 ⋯ 菜单了）', () => {
    render(<CanvasInlineTopbar editor={editor} />)

    expect(screen.getByRole('button', { name: '预览' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导出' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument()
    // 用户 2026-11-09："action bar 的删除不要了，放在三个点的打开的下拉菜单里"
    expect(screen.queryByRole('button', { name: '删除页面' })).toBeNull()
  })

  it('栏头最右端能挂附加动作（四栏里是"显示产物栏"）', () => {
    render(
      <CanvasInlineTopbar editor={editor} trailing={<button type="button">显示产物栏</button>} />,
    )
    expect(screen.getByRole('button', { name: '显示产物栏' })).toBeInTheDocument()
  })
})
