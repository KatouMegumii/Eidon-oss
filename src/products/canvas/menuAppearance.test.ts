import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 画布**菜单与浮层的外观口径**（2026-11-10 那一批，从 `dashboardBuilder.test.ts` 拆出来）：
 * 菜单基准档、状态栏缩放档位、取色盘、"网格步长"那一行、二级菜单、输入框焦点环。
 *
 * 为什么单开一个文件：那边是"作用域与搬运纪律"（设计稿整表的不变量），
 * 这一份是"外观逐条对齐"的细账，量不同、改的频率也不同；而且那边已经贴着
 * `testFileSize` 的 1000 行上限，按行为拆开才是正解。
 */
const css = readFileSync(resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'), 'utf8')

/** 取一条规则的整块；只认**行首**的选择器。 */
function block(selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

describe('画布 · 菜单与浮层的外观口径（2026-11-10）', () => {
  it('状态栏缩放档位菜单与全站菜单同一档（用户 2026-11-10："这个菜单漏了……都拉齐"）', () => {
    // 面板 / 行 / 分组标签 / 分隔线逐条对齐菜单基准档
    // （它是状态栏弹出的菜单，不属于 `.tool-pop__panel` 那一族，所以单独钉一条）。
    const panel = block('.dash .dropdown.zoom-dropdown {')
    expect(panel).toContain('min-width:200px')
    expect(panel).toContain('padding:var(--sp-1)')
    expect(panel).toContain('background:var(--bg-elevated)')
    expect(panel).toContain('border:1px solid var(--separator-default)')
    expect(panel).toContain('border-radius:var(--r-md)')
    expect(panel).toContain('box-shadow:var(--shadow-md)')

    const title = block('.dash .zoom-dropdown .menu-title {')
    expect(title).toContain('padding:var(--sp-1) var(--sp-2) 2px')
    expect(title).toContain('color:var(--text-tertiary)')
    expect(title).toContain('font-size:var(--text-caption)')

    const row = block('.dash .zoom-dropdown .menu-item {')
    expect(row).toContain('padding:var(--sp-2) var(--sp-3)')
    expect(row).toContain('border-radius:var(--r-sm)')
    expect(row).toContain('font-size:var(--text-body)')
    expect(row).toContain('color:var(--text-primary)')

    const divider = block('.dash .zoom-dropdown .menu-divider {')
    expect(divider).toContain('background:var(--separator-subtle)')
    expect(divider).toContain('margin:var(--sp-1) calc(-1 * var(--sp-1))')

    // 选中 = **不铺底、不改字色，只在行尾落一枚强调色勾**（用户 2026-11-10："选中用这个样式吧。
    // 你在组件里做过一次，sync 来"—— 与「对齐参考」那枚下拉同一条配方；原来这里是浅蓝底 + 蓝字，
    // 等于把"选中"画成了"hover"）
    const checked = block(`.dash .zoom-dropdown .menu-item[aria-checked='true'] {`)
    expect(checked).toContain('background:transparent')
    expect(checked).toContain('color:var(--text-primary)')
    expect(block('.dash .zoom-dropdown .menu-item .icon {')).toContain(
      'color:var(--accent-primary)',
    )
    // 悬停被选中的那一行仍给 hover 那套（浅蓝底 + 蓝字）
    expect(block(`.dash .zoom-dropdown .menu-item[aria-checked='true']:hover {`)).toContain(
      'background:var(--accent-soft)',
    )
  })

  it('「尺寸预设」那枚图标触发器不自己造外观（用户 2026-11-11："hover 怎么是自己造的"）', () => {
    const controls = readFileSync(resolve(process.cwd(), 'src/styles/controls.css'), 'utf8')
    const i = controls.indexOf('\n.sel--icon {')
    expect(i).toBeGreaterThan(-1)
    const rule = controls.slice(i, controls.indexOf('}', i) + 1)
    // 原语这一层**只做几何与 reset**：不许出现自己那套 hover 颜色
    expect(rule).not.toContain('--accent-soft')
    expect(rule).not.toContain('--row-hover')
    // 展开态（Select 自己的状态）留在原语里
    expect(controls).toContain(".sel--icon[aria-expanded='true']")
    // （"岛里不许给 Select 补状态"另有专门的守卫 —— `styles/pageEditor.test.ts` 那条
    //   "Select 的状态归原语，岛里不许再补"，这里不重复实现一遍正则。）

    // 几何借画布那枚密度类 `.icon-button`（30 见方、与同一行的锁同档 → 尺寸 / 间隔才协调）
    const toolbar = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/DashToolbar.tsx'),
      'utf8',
    )
    expect(toolbar).toMatch(/triggerIcon=\{[^}]*\}/)
    expect(toolbar).toContain('className="icon-button"')
  })

  it('取色盘：模式切换是下划线 navigator，标签走主文字档（用户 2026-11-10）', () => {
    // 用户："这个字号是不是也没改，然后图二这个，这个也改成下划线 navigator 的样式吧"
    const tabs = block('.dash .mode-tabs {')
    expect(tabs).toContain('border-bottom:1px solid var(--separator-default)')
    expect(tabs).toContain('background:none')
    const tab = block('.dash .mode-tabs button {')
    expect(tab).toContain('font-size:var(--text-body)')
    expect(tab).toContain('color:var(--text-primary)')
    expect(tab).toContain('font-weight:var(--font-weight-medium)')
    // 选中 = 强调色 + 底部 2px（**不铺底、不投影** —— 那是原分段控件那套）
    const active = block('.dash .mode-tabs button.active {')
    expect(active).toContain('color:var(--accent-primary)')
    expect(active).toContain('background:none')
    expect(active).toContain('box-shadow:none')
    expect(block('.dash .mode-tabs button.active::after {')).toContain(
      'height:2px;background:var(--accent-primary)',
    )
    // 标签 / 输入框字号：caption + 灰 → body + 主文字色
    for (const sel of [
      '.dash .picker-head {',
      '.dash .field-label {',
      '.dash .palette-head {',
      '.dash .recent-label {',
      '.dash .sub-head {',
    ]) {
      const rule = block(sel)
      expect(rule, sel).toContain('font-size:var(--text-body)')
      expect(rule, sel).toContain('color:var(--text-primary)')
    }
  })

  it('「网格步长」那一行按左侧栏菜单行的度量（用户 2026-11-10："尤其是边距高度"）', () => {
    // 用户把这一行和侧栏那个「排序方式」菜单并排看，说"跟图2不一样，尤其是边距高度"。
    // 参照物 = `.ws-proj-menu__item`（8/12 内边距 + `--r-sm`，自然高 37），这里**跨文件**比一次。
    const row = block('.dash .grid-step {')
    expect(row).toContain('padding:var(--sp-2) var(--sp-3)')
    expect(row).toContain('border-radius:var(--r-sm)')
    expect(row).toContain('font-size:var(--text-body)')
    // 底色落在内边距里、不外扩（原来靠负外边距外扩，比侧栏那行多伸出去一截）
    expect(row).not.toContain('min-height')
    expect(block('.dash .grid-step:hover,')).not.toContain('margin:0 calc(')

    const layoutCss = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const at = layoutCss.indexOf('\n.ws-proj-menu__item {')
    expect(at).toBeGreaterThan(-1)
    const side = layoutCss.slice(at, layoutCss.indexOf('}', at) + 1)
    expect(side).toContain('padding: var(--sp-2) var(--sp-3)')
    expect(side).toContain('border-radius: var(--r-sm)')
  })

  it('子菜单里的行与输入框也走规范（用户 2026-11-10："字体字号没改""输入框也没按规范走"）', () => {
    // 行：与右键菜单同一份声明（14px / 主文字色 / `--sp-2 --sp-3` / `--r-sm`），
    // 不是设计稿那档 11px + 8·9 + `--r-xs`
    const rows = block('.dash .canvas-menu .menu-item,')
    expect(rows).toContain('font-size:var(--text-body)')
    expect(rows).toContain('padding:var(--sp-2) var(--sp-3)')
    expect(rows).toContain('border-radius:var(--r-sm)')
    expect(rows).toContain('.dash .context-submenu .menu-item {')

    // 输入框：主文字档 + `--sp-2` 内边距 + `--r-sm` + 数字右对齐等宽
    const input = block('.dash .context-submenu .field-input {')
    expect(input).toContain('font-size:var(--text-body)')
    expect(input).toContain('padding:0 var(--sp-2)')
    expect(input).toContain('border-radius:var(--r-sm)')
    expect(input).toContain('text-align:right')
    expect(input).toContain('font-variant-numeric:tabular-nums')
  })

  it('输入框不画焦点环（用户 2026-11-10："不应该有这个聚焦蓝框的"）', () => {
    // 光标本身就是提示；Chrome 对文本输入恒匹配 `:focus-visible`，蓝环在点击进入时也照样出现。
    // `select` 是值选择器，键盘焦点仍留一条。
    expect(css).toContain('.dash select:focus-visible {')
    expect(css).not.toContain('.dash input:focus-visible')
    expect(css).not.toContain('.dash textarea:focus-visible')
  })
})
