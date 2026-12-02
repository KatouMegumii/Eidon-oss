import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 顶栏悬浮说明的**层级不变量**。
 *
 * 起因（2026-10-10 用户）："侧边栏三个 button 的悬浮说明，好像层级被挡住了，现在看不到内容了"。
 * 根因：顶栏左侧那三枚固定按钮（收起侧栏 / 后退 / 前进）在 `.ws-topbar__chrome--pinned` 里，
 * 而它是 `position:absolute` + `z-index:5`（2026-10-22 起换成 `var(--z-chrome)` = 40）——
 * **定位元素带 z-index 会建立层叠上下文**，
 * 里面那三枚按钮的 `[data-tooltip]::after`（`var(--z-tooltip)` = 50）被关在这个上下文里，整体只有 5 层；
 * 工作台的左栏 / 工具栏 / 状态栏分别是 15 / 24 / 25 层，于是整块（按钮 + 悬浮说明）被盖住。
 * 侧栏展开时这三枚悬在侧栏上方（那儿没有更高层的东西），所以一直没暴露；侧栏一自动收起，
 * 它们就悬到页面内容上方了。
 *
 * 2026-11-04 起说明不再是按钮自己的 `::after`，而是挂 body 的一层（`controls/TipLayer.tsx`），
 * 不再被关进任何层叠上下文；这里改钉"说明那层压过所有会开着的层、CSS 里不再有 `::after` 那套"。
 * 那三枚按钮自己仍要高于页面内容（不然点不到）。
 *
 * 这个测试用**静态断言**钉住"顶栏的悬浮说明永远在页面内容之上"：jsdom 不做绘制，
 * 这类"谁盖住谁"的问题只能这样守（跟 `pageEditor.test.ts` / `dashboardBuilder.test.ts` 同一套做法）。
 * 页面内容里会压到顶栏那一条的层：左栏 / 右栏 15、工具栏 24、状态栏 25。
 */
const layout = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
const dash = readFileSync(
  resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
  'utf8',
)
const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
const tipLayer = readFileSync(
  resolve(process.cwd(), 'src/components/controls/TipLayer.module.css'),
  'utf8',
)

/** `--z-*` 的数值表（2026-10-22 起层级走 token，测试要把 var() 解析回数字再比）。 */
const zTokens = new Map(
  [...tokens.matchAll(/(--z-[a-z]+):\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]),
)

/** 取一条规则里 `z-index` 的值（数字或 `var(--z-*)`）；没有这条规则 / 没有 z-index 返回 null。 */
function zIndexOf(css: string, selector: string): number | null {
  const i = css.indexOf(`\n${selector}`)
  if (i < 0) return null
  const body = css.slice(i, css.indexOf('}', i))
  const m = /z-index:\s*(var\(--z-[a-z]+\)|-?\d+)/.exec(body)
  if (!m) return null
  if (m[1].startsWith('var(')) {
    const name = m[1].slice(4, -1)
    const value = zTokens.get(name)
    expect(value, `找不到 ${name} 的数值`).toBeTypeOf('number')
    return value ?? null
  }
  return Number(m[1])
}

/** 页面内容里可能压到顶栏那一条的最高层。 */
const CONTENT_LAYERS = ['.dash .left {', '.dash .right {', '.dash .toolbar {', '.dash .status {']

function maxContentLayer(): number {
  return Math.max(...CONTENT_LAYERS.map((sel) => zIndexOf(dash, sel) ?? 0))
}

describe('顶栏悬浮说明的层级', () => {
  it('固定那三枚按钮的容器要高于页面内容（否则按钮和说明一起被盖住）', () => {
    const chrome = zIndexOf(layout, '.ws-topbar__chrome--pinned {')
    expect(chrome, '找不到 .ws-topbar__chrome--pinned 的 z-index').not.toBeNull()
    expect(chrome!).toBeGreaterThan(maxContentLayer())
  })

  it('悬浮说明那层挂 body，压过页面内容与所有会开着的层（菜单 / 模态，嵌套的模态同一层）', () => {
    const tip = zIndexOf(tipLayer, '.positioner {')
    expect(tip, '找不到 TipLayer 定位层的 z-index').not.toBeNull()
    expect(tip!).toBeGreaterThan(maxContentLayer())
    for (const layer of ['--z-chrome-menu', '--z-menu', '--z-modal']) {
      const value = Number(new RegExp(`${layer}:\\s*(\\d+)`).exec(tokens)?.[1])
      expect(value, `找不到 ${layer}`).toBeGreaterThan(0)
      expect(tip!, layer).toBeGreaterThan(value)
    }
  })

  it('CSS 里不再有 `[data-tooltip]` 规则（`::after` 那套已换掉，再写就是两套说明）', () => {
    const files = readdirSync(resolve(process.cwd(), 'src'), {
      recursive: true,
      encoding: 'utf8',
    }).filter((f) => f.endsWith('.css'))
    expect(files.length).toBeGreaterThan(10)
    const hits = files.filter((f) =>
      /\[data-tooltip[\]=]/.test(
        readFileSync(resolve(process.cwd(), 'src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
      ),
    )
    expect(hits).toEqual([])
  })

  it('保存那枚的"未保存"小点以按钮本身为定位容器（原来顺带靠 `[data-tooltip]{position:relative}`）', () => {
    const rule = (sel: string) => {
      const i = layout.indexOf(`\n${sel} {`)
      expect(i, `找不到 ${sel}`).toBeGreaterThan(-1)
      return layout.slice(i, layout.indexOf('}', i))
    }
    expect(rule('.topbar-icon-btn__dot')).toMatch(/position:\s*absolute/)
    // 没有它，小点相对窗口定位，跑到右下角（style:diff 量到 left 21px → 1269px）
    expect(rule('.topbar-icon-btn')).toMatch(/position:\s*relative/)
  })

  it('页面内容那几层确实是有层级的（前提成立，上面的判据才有意义）', () => {
    for (const sel of CONTENT_LAYERS) {
      expect(zIndexOf(dash, sel), sel).not.toBeNull()
    }
  })
})
