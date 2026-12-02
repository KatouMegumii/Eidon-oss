import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 行的状态配方（2026-10-23，用户两张截图直接点出来的两条）。
 *
 * 背景：
 * ① 设置弹出菜单的图标自己写了 `svg { color: var(--text-secondary) }`，hover 时行变蓝、
 *    图标留在灰档 —— 颜色的 owner 有两个。
 * ② 自主档位（只读 / 需批准 / 完全权限）只有键盘高亮用的 `--active`，没有鼠标 `:hover`，
 *    所以三档菜单移上去没有灰底；文件末尾那条 `--active:hover` 还会把选中行的蓝底压成灰。
 *
 * 配方（唯一口径）：
 * - **选项行** hover = 灰底（`--row-hover`）；选中 = 蓝底蓝字（`--accent-soft` + 行色），
 *   选中不被 hover 吃掉；
 * - **动作行**（`.sel__opt--add` / 用户菜单）hover = 浅蓝底 + 强调色；
 * - **图标不拥有颜色**：行拥有颜色，图标继承 `currentColor`；行内不许再写死一个灰档。
 *
 * 这类错误 token 守卫抓不到：`svg { color: var(--text-secondary) }` 完全合规，
 * 错的是"谁拥有颜色"；所以单独钉一条。
 */

const ROOT = process.cwd()
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')

function block(css: string, selector: string): string {
  const at = css.indexOf(selector)
  expect(at, `找不到规则：${selector}`).toBeGreaterThan(-1)
  const open = css.indexOf('{', at)
  let depth = 1
  let i = open + 1
  while (i < css.length && depth > 0) {
    if (css[i] === '{') depth++
    else if (css[i] === '}') depth--
    i++
  }
  return css.slice(open + 1, i - 1)
}

describe('状态配方 · 行与图标', () => {
  const controls = read('src/styles/controls.css')
  const layout = read('src/styles/layout.css')

  it('选项行 hover 灰底；选中蓝底蓝字，且不被 hover 吃掉', () => {
    expect(
      block(
        controls,
        '.sel__opt:hover:not(:disabled):not(.sel__opt--selected):not(.sel__opt--add) {',
      ),
    ).toContain('background: var(--row-hover)')
    expect(block(controls, '.sel__opt--selected {')).toContain('background: var(--accent-soft)')
    expect(block(controls, '.sel__opt--selected {')).toContain('color: var(--sidebar-item-fg)')
    // 列表基准色 `.sel__list--menu .sel__opt` 是 2 个类，必须让选中行覆盖写在它后面，
    // 否则浅蓝底 + 蓝勾，字却是主文字灰（模型 / 推理等级菜单就是这样露出来的）。
    const baseAt = controls.indexOf('.sel__list--menu .sel__opt {')
    const selectedAt = controls.indexOf('.sel__list--menu .sel__opt--selected {')
    expect(selectedAt).toBeGreaterThan(baseAt)
    expect(block(controls, '.sel__list--menu .sel__opt--selected {')).toContain(
      'color: var(--sidebar-item-fg)',
    )
    expect(block(controls, '.sel__opt--selected:hover {')).toContain(
      'background: var(--accent-soft)',
    )
    // 旧的「末尾 --active:hover 灰底」会压掉选中蓝；删掉后不该再回来
    expect(controls).not.toContain('.sel__opt--active:hover {')
  })

  it('动作行 hover 仍是浅蓝底 + 强调色（不是灰）', () => {
    expect(block(controls, '.sel__opt--add:hover,')).toContain(
      'background: var(--accent-soft-hover)',
    )
    expect(block(layout, '.ws-sidebar__user-menu-item:hover {')).toContain(
      'background: var(--accent-soft-hover)',
    )
  })

  it('颜色由行拥有：动作行 hover 时图标必须继承，不能留在灰档', () => {
    expect(block(layout, '.ws-sidebar__user-menu-item:hover svg {')).toContain('color: inherit')
  })

  it('自检：block 能取到规则体', () => {
    expect(block('.a { color: red }', '.a {')).toContain('color: red')
  })
})
