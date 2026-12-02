import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 样式层的两条"踩过才知道"的约束。
 *
 * 原来这里是两组：一组盯分析结果区的滚动（`.analysis__result` / `.analysis-table-scroll`），
 * 2026-09-22 分析功能整体停用后那些规则没了，整组删掉；剩下的这组仍然有效。
 */
describe('layout.css · 标题行不覆盖控件样式', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')

  it('标题行不再用通配选择器统一字号字重（它会覆盖按钮白字与分段控件选中态）', () => {
    for (const bad of ['.pane-title-row * {', '.pane-title-row > *', '.pane-title-row > :not(']) {
      expect(css.includes(bad), `标题行不应再出现 ${bad}`).toBe(false)
    }
    // 只保留对标题文字本身的规范
    expect(css.includes('.pane-title-row > .pane-title')).toBe(true)
  })
})
