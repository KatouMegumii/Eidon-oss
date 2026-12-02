import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Token 语义（2026-10-23 Release 1.4）。
 *
 * 以前只有 `--bg-hover`，它等于蓝色。于是"这一行 hover 到底该蓝还是灰"全靠人记：
 * 选项行该灰、动作行该蓝，但 token 名本身不表达。现在拆成：
 *
 *   --row-hover         灰（选项行：档位 / 模型 / 项目 / 下拉）
 *   --accent-soft-hover 浅蓝（动作行：设置 / 检查更新 / 新建项目）
 *   --bg-hover          兼容别名 → --accent-soft-hover，只给旧代码留过渡
 *   --accent-hover      实心蓝（primary button hover；**不是**浅蓝底）
 *
 * 守卫：两套 hover 各司其职；新代码不许再用 `var(--bg-hover)`；状态配方用新名。
 */

const ROOT = process.cwd()
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')

function walk(dir: string): string[] {
  return readdirSync(resolve(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = join(dir, entry.name)
    if (entry.isDirectory()) return walk(rel)
    return entry.isFile() ? [rel] : []
  })
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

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

describe('token 语义 · row / accent hover', () => {
  const tokens = read('src/styles/tokens.css')
  const controls = read('src/styles/controls.css')
  // 2026-11-03 §10 B 档：`.btn*` 归位到 Button 自己的 module（`.btn__icon` 例外，仍在 controls.css）
  const button = read('src/components/controls/Button.module.css')
  const layout = read('src/styles/layout.css')

  it('两套主题都定义 row-hover / accent-soft-hover / 兼容别名', () => {
    expect(tokens.match(/--row-hover: var\(--bg-neutral-fill\)/g) ?? []).toHaveLength(2)
    expect(tokens.match(/--accent-soft-hover: var\(--accent-soft\)/g) ?? []).toHaveLength(2)
    expect(tokens.match(/--bg-hover: var\(--accent-soft-hover\)/g) ?? []).toHaveLength(2)
    // 实心 primary hover 仍然只属于 --accent-hover（两套主题各一个）
    expect(tokens.match(/--accent-hover: #[0-9a-f]{6}/g) ?? []).toHaveLength(2)
  })

  it('全仓不再消费 var(--bg-hover)，只保留定义别名', () => {
    const stale = walk('src')
      .filter((f) => f.endsWith('.css'))
      .filter((f) => stripComments(read(f)).includes('var(--bg-hover)'))
    expect(stale).toEqual([])
  })

  it('选项行用 row-hover；动作行用 accent-soft-hover；实心 primary 用 accent-hover', () => {
    expect(block(controls, '.sel__opt--active {')).toContain('background: var(--row-hover)')
    expect(
      block(
        controls,
        '.sel__opt:hover:not(:disabled):not(.sel__opt--selected):not(.sel__opt--add) {',
      ),
    ).toContain('background: var(--row-hover)')
    expect(block(controls, '.sel__opt--add:hover,')).toContain(
      'background: var(--accent-soft-hover)',
    )
    expect(block(layout, '.ws-sidebar__user-menu-item:hover {')).toContain(
      'background: var(--accent-soft-hover)',
    )
    expect(block(button, '.btn--primary:hover {')).toContain('background: var(--accent-hover)')
  })
})
