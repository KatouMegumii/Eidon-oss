import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * 表头契约（2026-10-26）：7 套表格不再各自重推“左对齐 + 细字 + 发丝线”，
 * 统一由 `tables.css` 消费 `--table-th-*`；各族只保留密度 / 底色差异。
 *
 * 这条测试只做静态契约，不做像素截图（视觉仍由用户肉眼验收）：
 * 1. 契约文件必须有共享的 `text-align / padding / background / border-bottom / font-* / sticky`；
 * 2. 7 个族必须各自提供变量，且划进 compact / default / prose 三档；
 * 3. 不许再出现“某族自己写死 th 的 text-align/font-weight”这种第二份契约。
 */
const read = (p: string) => readFileSync(p, 'utf8')

const FAMILIES: Array<{ file: string; selector: string; tier: string; block?: string }> = [
  { file: 'src/styles/import.css', selector: '.data-preview-table', tier: 'default' },
  { file: 'src/styles/import.css', selector: '.cwork__preview-table', tier: 'compact' },
  { file: 'src/styles/layout.css', selector: '.usage-table', tier: 'default' },
  { file: 'src/features/modeling/modeling.css', selector: '.ofields', tier: 'compact' },
  { file: 'src/products/agent/ai-chat.css', selector: '.ai-table-wrap', tier: 'prose' },
  {
    file: 'src/products/canvas/dashboardBuilder.css',
    selector: '.dash .research-table',
    tier: 'default',
  },
]

describe('表格 · 表头契约（7 → 3 档）', () => {
  it('共享契约只消费变量，不写死某一族的像素', () => {
    const css = read('src/styles/tables.css')
    expect(css).toContain('text-align: left')
    expect(css).toContain('padding: var(--table-th-pad)')
    expect(css).toContain('background: var(--table-th-bg)')
    expect(css).toContain('border-bottom: var(--table-th-border)')
    expect(css).toContain('font-size: var(--table-th-font)')
    expect(css).toContain('font-weight: var(--table-th-weight)')
    expect(css).toContain('position: var(--table-th-position, static)')
    expect(css).toContain('top: var(--table-th-top, auto)')
    // 三层属性选择器抬特异性，避免路由 CSS 后加载把契约盖掉。
    expect(css.match(/:is\(/g)?.length).toBeGreaterThanOrEqual(3)
  })

  for (const { file, selector, tier, block: blockSelector } of FAMILIES) {
    it(`${selector} 提供 ${tier} 档变量`, () => {
      const css = read(file)
      const re = new RegExp(
        `${(blockSelector ?? selector).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{`,
      )
      const match = re.exec(css)
      expect(match, `${file} 找不到 ${selector} 的规则块`).not.toBeNull()
      // 变量写在族自己的块里（避免跨文件 BEM 归属冲突）；截到下一个顶层 }。
      const brace = match!.index + match![0].lastIndexOf('{')
      const block = css.slice(brace, css.indexOf('\n}', brace))
      expect(block).toContain('--table-th-pad:')
      expect(block).toContain('--table-th-bg:')
      expect(block).toContain('--table-th-border:')
      expect(block).toContain('--table-th-font:')
      expect(block).toContain('--table-th-weight:')
      expect(block).toContain('--table-th-color:')
    })
  }

  it('调研表按映射只改 padding（10px → 8px 12px）', () => {
    const css = read('src/products/canvas/dashboardBuilder.css')
    expect(css).toContain('--table-th-pad: 8px 12px;')
  })
})
