import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { KeyboardShortcutPanel } from './KeyboardShortcutPanel'
import { useEditorSettings } from '../../../lib/editor/editorSettings'
import { scopeSpec } from '../../../lib/shortcuts/registry'
import { isMac } from '../../../lib/platform'

/**
 * 设置里「快捷键」按**作用域**分页（用户 2026-10-10："独立一个大项……下面有子项……
 * 每个都可以搜索，改键，然后能够在 ide / 编辑界面反显修改后的快捷键"）。
 *
 * 面板本身只管一个作用域；这一组用例钉的是：清单来自注册表、能搜索、能改键并落进 store、
 * 手势类（不可改）没有改键按钮、"还没有快捷键"的作用域留位置。
 */
describe('快捷键面板 · 按作用域', () => {
  beforeEach(() => {
    localStorage.clear()
    useEditorSettings.setState({ keybindings: {} })
  })

  it('代码编辑器：清单来自注册表，每一条都能改键', () => {
    render(<KeyboardShortcutPanel scope="editor" />)
    const spec = scopeSpec('editor')
    const list = document.querySelector('.kb-list') as HTMLElement
    expect(list.querySelectorAll('.kb-row').length).toBe(spec.actions.length)
    expect(screen.getAllByRole('button', { name: /^改键 / }).length).toBe(spec.actions.length)
  })

  it('页面编辑器：手势（平移 / 缩放 / 微调）只列出来、不给改', () => {
    render(<KeyboardShortcutPanel scope="canvas" />)
    for (const label of ['平移画布', '缩放画布', '微调位置']) {
      const row = screen.getByText(label).closest('.kb-row') as HTMLElement
      expect(within(row).queryByRole('button', { name: /^改键 / })).toBeNull()
    }
    // 可改的那些仍然有铅笔
    const dup = screen.getByText('复制组件').closest('.kb-row') as HTMLElement
    expect(within(dup).getByRole('button', { name: '改键 复制组件' })).toBeInTheDocument()
  })

  it('改键写进 store（`作用域:动作`），并且当场反显出来', async () => {
    render(<KeyboardShortcutPanel scope="canvas" />)
    await userEvent.click(screen.getByRole('button', { name: '改键 复制组件' }))
    // 录制记的是**平台主修饰键**（mac 的 ⌘ / win 的 Ctrl），所以测试里按平台来
    const mod = isMac ? 'Meta' : 'Control'
    await userEvent.keyboard(`{${mod}>}j{/${mod}}`)
    expect(useEditorSettings.getState().keybindings['canvas:duplicate']).toMatchObject({
      key: 'j',
      mod: true,
    })
    // 显示跟着变（不是只写了 store）
    const row = screen.getByText('复制组件').closest('.kb-row') as HTMLElement
    expect(row.textContent).toContain('J')
  })

  it('Eidon 本体：有第一条真的应用级快捷键（⌘I 开关 AI 助手），且能改键', () => {
    render(<KeyboardShortcutPanel scope="app" />)
    // 空态已经不在了 —— 这一档从 2026-10-15 起有真条目
    expect(screen.queryByText('暂时没有可设置的快捷键。')).toBeNull()

    const row = screen.getByText('AI 助手').closest('.kb-row') as HTMLElement
    expect(within(row).getByRole('button', { name: '改键 AI 助手' })).toBeInTheDocument()
    // 默认键位按平台显示：mac 是 ⌘I，win 是 Ctrl+I
    expect(row.textContent).toContain('I')
  })

  it('搜索只在当前作用域里过滤', async () => {
    render(<KeyboardShortcutPanel scope="canvas" />)
    await userEvent.type(screen.getByPlaceholderText('搜索页面编辑器快捷键'), '滚轮')
    expect(screen.getByText('缩放画布')).toBeInTheDocument()
    expect(screen.queryByText('复制组件')).toBeNull()
  })
})
