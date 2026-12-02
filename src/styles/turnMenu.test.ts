import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 「会话导航」下拉的**度量与选中配方**必须跟左侧栏下拉（`.ws-proj-menu`）一致
 * （用户 2026-11-11："边距，选中样式，行之间的间隔都不一样啊"）。
 *
 * 这条守卫跨两个文件比**同一组 token**（jsdom 里没有样式表，所以直接读 CSS 文本）。
 * 量出来的基准（2026-11-11，Chrome 实测）：
 *   · 面板：padding 4（`--sp-1`）、圆角 12（`--r-md`）、`--shadow-md`
 *   · 行：高 36 = 8 + 20 + 8（`--sp-2` / `--lh-control` / `--sp-2`）、左右 `--sp-3`、
 *     14px（`--text-body`）、行间不留缝
 *   · 生效项：**只有行尾那枚勾是蓝的**，字保持主文字色、不铺底；hover 才是浅蓝底 + 蓝字
 */
const layout = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
const chat = readFileSync(resolve(process.cwd(), 'src/products/agent/ai-chat.css'), 'utf8')

function block(css: string, selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

describe('会话导航下拉（对齐左侧栏下拉）', () => {
  it('面板：同一份内边距 / 圆角 / 投影', () => {
    const sidebar = block(layout, '.ws-proj-menu {')
    const menu = block(chat, '.ai-turn-menu {')
    for (const token of [
      'padding: var(--sp-1)',
      'border-radius: var(--r-md)',
      'box-shadow: var(--shadow-md)',
    ]) {
      expect(sidebar).toContain(token)
      expect(menu, `面板少了 ${token}`).toContain(token)
    }
  })

  it('行：8 / 12 内边距、14px 正文、行间不留缝（36 高的那一组）', () => {
    const sidebarRow = block(layout, '.ws-proj-menu__item {')
    const row = block(chat, '.ai-turn-menu .sel__opt {')
    for (const token of ['padding: var(--sp-2) var(--sp-3)', 'font-size: var(--text-body)']) {
      expect(sidebarRow).toContain(token)
      expect(row, `行少了 ${token}`).toContain(token)
    }
    // 侧栏行没写行高（normal ≈ 20）；我们显式给 `--lh-control` 那 20 —— 两边行高都是 36。
    expect(row).toContain('line-height: var(--lh-control)')
    expect(row).toContain('height: auto')
    const list = block(chat, '.ai-turn-menu .sel__list {')
    expect(list).toContain('gap: 0')
    expect(list).toContain('padding: 0')
  })

  it('生效项：不铺底、字不动，只有勾是强调色；hover 才是浅蓝底 + 蓝字', () => {
    const current = block(chat, '.ai-turn-menu .sel__opt.sel__opt--selected {')
    expect(current).toContain('background: transparent')
    expect(current).toContain('color: var(--text-primary)')
    const hover = block(chat, '.ai-turn-menu .sel__opt:hover:not(:disabled) {')
    expect(hover).toContain('background: var(--accent-soft)')
    expect(hover).toContain('color: var(--accent-primary)')
    // 侧栏那条 hover 配方是同一个（同一组 token）
    const sidebarHover = block(layout, '.ws-proj-menu__item:hover {')
    expect(sidebarHover).toContain('background: var(--accent-soft)')
    expect(sidebarHover).toContain('color: var(--accent-primary)')
  })

  it('高度上限 = 整 9 行；多出来的在列表里滚（那一层必须能缩，否则永远滚不动）', () => {
    const menu = block(chat, '.ai-turn-menu {')
    // 行高 = --sp-2 + --lh-control + --sp-2；9 行 + 面板上下各 --sp-1
    expect(menu).toContain(
      'max-height: min(calc(2 * var(--sp-1) + 9 * (2 * var(--sp-2) + var(--lh-control))), calc(100vh - 96px))',
    )
    // 面板是 overflow hidden 的 flex 列：包着列表那层不收，列表就会被裁掉而不是滚。
    const body = block(chat, '.ai-turn-menu__body {')
    expect(body).toContain('flex: 1 1 auto')
    expect(body).toContain('min-height: 0')
    expect(body).toContain('overflow: hidden')
    // 列表自己滚
    expect(block(chat, '.ai-turn-menu .sel__list {')).toContain('padding: 0')
  })

  it('滚动条常驻（样式只在 tokens.css 那一份）+ 未加载的行画灰', () => {
    // 用户 2026-11-11："不行你就改成常驻" —— 类挂在列表上（组件里有断言），样式在这儿。
    expect(tokens).toContain('.is-scrollbar-visible::-webkit-scrollbar-thumb')
    expect(tokens).toContain('background: var(--scrollbar-thumb)')
    // 未加载：灰一档（已选中那行不受影响）
    expect(
      block(
        chat,
        '.ai-turn-menu .sel__opt.ai-turn-menu__item--unloaded:not(.sel__opt--selected) {',
      ),
    ).toContain('color: var(--text-tertiary)')
  })
})
