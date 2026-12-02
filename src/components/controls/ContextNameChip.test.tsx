import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ContextNameChip } from './ContextNameChip'

const layout = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')

function rule(selector: string): string {
  const at = layout.indexOf(`\n${selector}`)
  expect(at, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return layout.slice(at, layout.indexOf('}', at) + 1)
}

describe('上下文改名那一枚（页面 / 数据集共用）', () => {
  it('输入框跟侧栏搜索框同一套度量（用户 2026-11-09："跟前面定的样式拉齐，类似搜索框那个"）', () => {
    const input = rule('.ws-context-name-edit__input {')
    const search = rule('.ws-sidebar__search {')
    for (const prop of [
      'border: 1px solid var(--separator-default)',
      'border-radius: var(--r-md)',
      'padding: 0 var(--sp-3)',
    ]) {
      expect(input).toContain(prop)
      expect(search).toContain(prop)
    }
    // 焦点只留光标，不画蓝框 / 焦点环（用户 2026-11-05）
    expect(rule('.ws-context-name-edit__input:focus,')).toContain('box-shadow: none')
  })

  it('取消键走危险档（红字 + hover 红底红字）；保存键仍是中性', async () => {
    // 用户 2026-11-09："这个取消也改成红色的那个设计语言"
    const onSubmit = vi.fn()
    render(
      <ContextNameChip
        name="测试页面"
        renaming
        ariaLabel="页面名称"
        onStartRename={() => {}}
        onCancelRename={() => {}}
        onSubmitRename={onSubmit}
      />,
    )
    const cancel = screen.getByRole('button', { name: '取消' })
    expect(cancel.className).toContain('topbar-icon-btn--danger')
    // 危险档那条（顶栏里删除页面的同一枚）
    expect(rule('.topbar-icon-btn--danger:hover {')).toContain('var(--status-error)')
    const save = screen.getByRole('button', { name: '保存' })
    expect(save.className).not.toContain('--danger')
    await userEvent.click(save)
    expect(onSubmit).toHaveBeenCalled()
  })
})
