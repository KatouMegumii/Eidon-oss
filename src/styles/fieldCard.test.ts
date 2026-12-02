import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 「新建字段」编辑卡那几条 CSS。
 *
 * 这里只钉一件**踩过的事**：编辑卡里要改共享 IconButton 外观的规则，曾经被静静吃掉——
 * `controls.css` 在 `pages.css` 之后加载，同特异性下后者赢（`.iconbtn { border: none }` 就是这么盖掉
 * `.fcard__add { border: 1px dashed … }` 的），当时的解法是写成组合选择器 `.fcard__add.iconbtn`。
 * 症状很隐蔽：类名、DOM 都在，样式就是不生效，用户看到的是"这个看起来还是这样的，没有改诶"。
 *
 * 2026-11-03 起换了机制：IconButton 的类名哈希（组合选择器写不出来了），胜负改由层决定 ——
 * 基类在 `primitives` 层、modeling.css 在 `pages` 层，后者无论特异性都赢。下面钉的就是这套前提。
 *
 * 为什么用 CSS 文本断言而不是组件测试：jsdom 不加载外部样式表，`getComputedStyle` 拿不到这些规则。
 */
const CSS_CACHE = new Map<string, string>()
function readCss(file: string): string {
  const hit = CSS_CACHE.get(file)
  if (hit !== undefined) return hit
  const text = readFileSync(`${resolve(process.cwd(), 'src/styles')}/${file}`, 'utf8')
  CSS_CACHE.set(file, text)
  return text
}

/** `pages.css` + D 档拆到 modeling 的字段卡样式（`.fcard*`）。 */
function readPageStyles(): string {
  return (
    readCss('pages.css') +
    readFileSync(resolve(process.cwd(), 'src/features/modeling/modeling.css'), 'utf8')
  )
}

describe('编辑卡 CSS：改共享 IconButton 的规则靠层赢，不靠特异性', () => {
  it('分组依据那枚 ＋ 的虚线框按调用方自己的类写（`.fcard__add`），基类仍清掉边框', () => {
    const pages = readPageStyles()
    // 基类 2026-11-03 归位到组件旁边（§10 B 档）；前提不变：它清掉了边框
    const iconbtn = readFileSync(
      resolve(process.cwd(), 'src/components/controls/IconButton.module.css'),
      'utf8',
    )

    expect(iconbtn).toContain('.iconbtn {')
    expect(iconbtn).toMatch(/\.iconbtn \{[^}]*border: none/)
    // 归位之后 controls.css 里不许再有第二份（否则"改这个类该打开哪个文件"又说不清了）
    expect(readCss('controls.css')).not.toContain('\n.iconbtn {')

    // 虚线框在调用方的类上；不许再拼模块类名（哈希后那条规则永远匹配不上）
    expect(pages).toMatch(/\n\.fcard__add \{[^}]*border: 1px dashed/)
    expect(pages.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/\.fcard__[\w-]+\.iconbtn\b/)
  })

  it('分组依据那一格 = 一个框：里层那个共享下拉让出自己的边框，且这条必带 `.fcard__part` 前缀', () => {
    const pages = readPageStyles()
    // 外层画框
    expect(pages).toMatch(/\.fcard__part \{[^}]*border: 1px solid var\(--separator-default\)/)
    // 里层让出边框（组合选择器，否则被后加载的 `.sel` / `.sel:hover` 吃掉）
    expect(pages).toMatch(/\.fcard__part \.sel,[\s\S]{0,200}border-color: transparent/)
    // 框里那枚 ✕ 静止就红
    expect(pages).toMatch(/\n\.fcard__part-del \{[^}]*background: var\(--error-soft\)/)
  })

  it('数字输入框没有浏览器那两个上下箭头（它会把卡里"取几个字"的占位文字挤掉）', () => {
    const tokens = readCss('tokens.css')
    expect(tokens).toMatch(/input\[type='number'\]::-webkit-inner-spin-button/)
    expect(tokens).toMatch(/appearance: none/)
  })

  it('前提：基类在 primitives 层、modeling.css 在 pages 层，且层序 pages 在 primitives 之后', () => {
    const index = readCss('index.css')
    expect(index).toContain("@import '../features/modeling/modeling.css' layer(pages);")
    const iconbtn = readFileSync(
      resolve(process.cwd(), 'src/components/controls/IconButton.module.css'),
      'utf8',
    )
    expect(iconbtn).toContain('\n@layer primitives {\n')
    const order = /@layer ([\w, ]+);/.exec(readCss('layers.css'))?.[1]?.split(/,\s*/) ?? []
    expect(order.indexOf('pages')).toBeGreaterThan(order.indexOf('primitives'))
    expect(order.indexOf('primitives')).toBeGreaterThan(-1)
  })
})
