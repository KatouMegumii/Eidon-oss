import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 「组件」页签（右栏设置面板）的**排版口径**：字号 / 字色 / 标题与内容的间距 / 数字框前缀的对齐。
 *
 * 为什么不渲染：这几条钉的是 CSS 里的值，跟 DOM 结构无关，比渲染更快也更稳；
 * 结构类断言仍在 `PageEditorPage.inspector.test.tsx`（共用 `.group-title` / `.group-subtitle` 那些）。
 *
 * 全部来自用户 2026-11-10 那几轮："把组件本身的字体都改成跟其他侧边栏一样大的" →
 * "这个的大小没改啊" → "这四个字色改黑" → "标题和下面内容的间距太窄了" →
 * "上面的 X 0 / Y 312 这样的，数字和字母没对齐"。
 */
const CSS = readFileSync(resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'), 'utf8')

/** 取一条规则（从选择器到它的右花括号）。 */
function rule(sel: string): string {
  const at = CSS.indexOf(`\n${sel}`)
  expect(at, `找不到规则：${sel}`).toBeGreaterThan(-1)
  return CSS.slice(at, CSS.indexOf('}', at) + 1)
}

describe('右栏「组件」面板的排版口径（用户 2026-11-10）', () => {
  it('组件面板的字号与侧栏同一档（用户 2026-11-10："把组件本身的字体都改成跟其他侧边栏一样大的"）', () => {
    // 判据不用渲染：直接比 CSS —— 侧栏那一档是 `--text-body`（「项目」标题 / 「N 个图层」/
    // 产物行都是它）。组件面板原来整片 11px，比同一栏另两个页签小一号。
    // 分区主标题（组合 / 位置与尺寸 / 对齐参考）
    expect(rule('.dash .property-title {')).toContain('font-size: var(--text-body)')
    // 六个二级行标签
    expect(rule('.dash .group-subtitle {')).toContain('font-size: var(--text-body)')
    // "标签 + 控件" 那一行
    expect(rule('.dash .field-row-label {')).toContain('font-size: var(--text-body)')
    // 栏内自己那行头（组件名 + 计数）与「整个画布」那枚下拉
    expect(rule('.dash .inspector-head {')).toContain('font-size: var(--text-body)')
    expect(rule('.dash .small-select {')).toContain('font-size: var(--text-body)')
    // 「所选组件」那枚触发器：高 30 = 「水平 / 垂直」那几枚圆角矩形按钮同高；
    // 最小宽 116 = 浮层一行正好装下「文字 + 行尾勾」，浮层宽度取它 → 左右缘逐像素对齐
    //（用户 2026-11-10："高度改成跟下面水平那些的圆角矩形一样" / "跟上面的框宽度对齐"）
    const trigger = rule('.dash .small-select {')
    expect(trigger).toContain('height:30px')
    expect(trigger).toContain('min-width:116px')
    // 左右 16：浮层那一行的文字落在「1 边框 + 4 浮层内边距 + 12 行内边距 = 17」，
    // 触发器「1 边框 + 16」= 17 —— 两边文字同一条竖线；行尾 chevron 与勾也落在同一列（实测 1247/1247）
    expect(trigger).toContain('padding:0 var(--sp-4)')
    expect(rule('.dash .icon-button {')).toContain('height:30px')
    expect(rule('.dash .inspector-name {')).toContain('font-size: var(--text-body)')
    // 两个大类的主标题（位置与尺寸 / 对齐参考）也是这一档 —— 它们是"最上面那层"，
    // 一度是 15（callout），比同一栏里所有东西都大半号（用户 2026-11-10："这个的大小没改啊"）。
    expect(rule('.dash .group-title {')).toContain('font-size: var(--text-body)')
  })

  it('行标签是**主文字色**（黑），层级只靠字重分（用户 2026-11-10："这四个字色改黑"）', () => {
    // 六个行标签（位置 / 尺寸 / 水平 / 垂直 / 分散 / 统一尺寸）与那一行的行色都走主文字色
    expect(rule('.dash .group-subtitle {')).toContain('color:var(--ink)')
    expect(rule('.dash .field-row-label {')).toContain('color:var(--ink)')
    // 两级层次只剩字重：主标题 550 > 行标签 400（不再靠缩字号或压灰）
    expect(rule('.dash .property-title {')).toContain('font-weight:550')
    expect(rule('.dash .group-subtitle {')).toContain('font-weight:400')
  })

  it('标题与下面内容留一档 12；数字框里的字母与数字**同档同基线**（用户 2026-11-10）', () => {
    // "标题和下面内容的间距太窄了" → 标题下边距 --sp-3（12），组内行距仍是 --sp-2（8）
    expect(rule('.dash .property-section > .group-head {')).toContain('margin:0 0 var(--sp-3)')
    expect(rule('.dash .group-body > .field-row-label:first-child {')).toContain('margin-top:0')
    // "X 0 / Y 312 这样的，数字和字母没对齐"：前缀不能再是小一号 + 硬定位，
    // 要与框里的数字同档（--text-control）、垂直居中（translateY），后缀同理
    const label = rule('.dash .number-field label {')
    expect(label).toContain('font-size: var(--text-control)')
    expect(label).toContain('top:50%')
    expect(label).toContain('transform:translateY(-50%)')
    const suffix = rule('.dash .number-field .suffix {')
    expect(suffix).toContain('font-size: var(--text-control)')
    expect(suffix).toContain('transform:translateY(-50%)')
  })

  it('「数据」页签的两个框：多行输入默认三行、与图片来源那枚圆角矩形同档（用户 2026-11-10）', () => {
    // "这个是不是现在默认的太窄了？要不要调整一下，包括图片的那个圆角矩形？"
    // 原来是 30 高的"多行框"（一行半）+ 12px 字；图片那枚 chip 更小（12 / 内边距 8·9 / 图标 13）。
    const ta = rule('.dash .field-textarea {')
    expect(ta).toContain('min-height:84px') // 三行 × 22 + 上下 8 + 边框 2
    expect(ta).toContain('font-size: var(--text-body)')
    expect(ta).toContain('padding:var(--sp-2) var(--sp-3)')
    expect(ta).toContain('line-height:var(--lh-body)')
    expect(ta).toContain('border-radius:var(--r-sm)')

    const chip = rule('.dash .field-chip {')
    expect(chip).toContain('font-size: var(--text-body)')
    expect(chip).toContain('padding:var(--sp-2) var(--sp-3)')
    expect(chip).toContain('border-radius:var(--r-sm)')
    expect(rule('.dash .field-chip .icon {')).toContain('width:14px')
  })

  it('右栏三枚页签与全站同一套：14 / 500 / 次级灰 → 悬停主色 → 选中强调色 + 同色 2px（用户 2026-11-10）', () => {
    // "这个现在感觉也跟整体设计不一样……从布局、样式、大小、颜色等等都要考虑，视觉上要统一"。
    // 原来是设计稿那套：12px 三级灰、选中 550 字重、近黑底条、43 高 + 13/16/11 的魔法内边距、
    // 没有 hover。判据直接比 CSS，省得渲染一个假 DOM。
    const strip = rule('.dash .inspector-tabs {')
    expect(strip).toContain('height:var(--control-h-cta)')
    expect(strip).toContain('gap:var(--sp-3)')
    // 文字要跟下面 `.property-section` 的标题（16）同一条竖线，所以左内边距得**扣掉按钮
    // 自己那 4px 内边距**：16 − 4 = 12，加按钮的 4 正好落回 16。
    // 原来写的是 `0 var(--sp-4)`，那时只对齐了"容器"，文字实际在 20 —— 用户 2026-11-19 截图
    // 圈出来："navigator 这里看起来跟下面的标题比，像是缩进去了"。
    expect(strip).toContain('padding:0 calc(var(--sp-4) - var(--sp-1))')
    expect(rule('.dash .inspector-tabs button {')).toContain('padding:0 var(--sp-1)')

    const tab = rule('.dash .inspector-tabs button {')
    expect(tab).toContain('font-size: var(--text-body)')
    expect(tab).toContain('font-weight:var(--font-weight-medium)')
    expect(tab).toContain('color:var(--text-secondary)')
    expect(tab).not.toContain('font-size: var(--text-caption)')

    expect(rule('.dash .inspector-tabs button:hover {')).toContain('color:var(--text-primary)')
    expect(rule('.dash .inspector-tabs button.active {')).toContain('color:var(--accent-primary)')
    // 底条与文字**同一个**强调色（原来蓝字配 `--canvas-dark` 近黑条 = 两个强调色）
    const bar = rule('.dash .inspector-tabs button.active::after {')
    expect(bar).toContain('height:2px')
    expect(bar).toContain('background:var(--accent-primary)')
    expect(bar).not.toContain('--canvas-dark')
  })

  it('从分隔线到第一行的间距与「图层」页签同一条（用户 2026-11-10："这俩能不能 sync 一下"）', () => {
    // 图层那份的 12 来自 `.layer-head` 的 `margin-bottom: var(--sp-3)`；组件面板里那两块清单
    // 的 12 来自这一条 padding。两栏并排看，同一件事不能两个间距。
    const css = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    )
    const headAt = css.indexOf('.dash .layer-head {')
    expect(headAt).toBeGreaterThan(-1)
    expect(css.slice(headAt, css.indexOf('}', headAt) + 1)).toContain(
      'margin: 0 calc(-1 * var(--sp-3)) var(--sp-3)',
    )
    const at = css.indexOf('.dash .inspector-list-section {')
    expect(at).toBeGreaterThan(-1)
    expect(css.slice(at, css.indexOf('}', at) + 1)).toContain('padding:var(--sp-3)')
  })

  it('拖动插入位横线的**定位上下文**：两块清单容器都是 `position:relative`（用户 2026-11-10）', () => {
    // 用户："组合的拖动，怎么没有一个那种横条显示位置了，从图层那里 sync 一个过来" ——
    // `.layer-drop` 是绝对定位、`top` 按列表容器的 top 算；元素一直在，缺的是容器的定位上下文。
    // 结构那一条（横线必须是容器的直接子节点）在 `PageEditorPage.layers.test.tsx` 的拖动用例里。
    const css = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'),
      'utf8',
    )
    for (const sel of ['.dash .layers-list {', '.dash .group-layers .list-rows,']) {
      const at = css.indexOf(sel)
      expect(at, `找不到规则：${sel}`).toBeGreaterThan(-1)
      expect(css.slice(at, css.indexOf('}', at) + 1), `${sel} 要有定位上下文`).toContain(
        'position:relative',
      )
    }
  })

  it('「对齐参考」下拉的**浮层**按菜单基准档（与侧栏 `.ws-proj-menu` 同一套度量）', () => {
    // 浮层 portal 到 body → 外观不能写在 `.dash` 作用域里（写了也不命中），
    // 所以这一档在**原语自己的** `controls.css`（`.sel__pop--menu`），这里跨三个文件对：
    // 侧栏菜单（基准）/ 原语（实现）/ 画布（只传 `variant="menu"`）。
    const shell = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const controls = readFileSync(resolve(process.cwd(), 'src/styles/controls.css'), 'utf8')
    const pick = (css: string, sel: string) => {
      const at = css.indexOf(`\n${sel}`)
      expect(at, `找不到规则：${sel}`).toBeGreaterThan(-1)
      return css.slice(at, css.indexOf('}', at) + 1)
    }

    // 面板：同一个框（底色 / 圆角）—— 侧栏 `--bg-elevated` + `--r-md`
    const panel = pick(shell, '.ws-proj-menu {')
    const pop = pick(controls, '.sel__pop--menu {')
    expect(panel).toContain('background: var(--bg-elevated)')
    expect(panel).toContain('border-radius: var(--r-md)')
    expect(pop).toContain('background: var(--bg-elevated)')
    expect(pop).toContain('border-radius: var(--r-md)')
    // **宽度不钉死**：两行短标签配侧栏那个 200 下限，会在行尾的勾后面留一大片空白
    // （用户 2026-11-10："为什么这右边有这么多留空"）。宽度跟内容走，不在这儿写死。
    expect(pop).not.toContain('width')

    // 行：同一档内边距 / 字号；行贴行（侧栏那份菜单没有行间距）；
    // **不写死高**（靠 padding + line-height 撑）
    const item = pick(shell, '.ws-proj-menu__item {')
    const opt = pick(controls, '.sel__pop--menu .sel__opt {')
    expect(item).toContain('padding: var(--sp-2) var(--sp-3)')
    expect(item).toContain('font-size: var(--text-body)')
    expect(opt).toContain('padding: var(--sp-2) var(--sp-3)')
    expect(opt).toContain('font-size: var(--text-body)')
    expect(opt).toContain('height: auto')
    expect(opt).toContain('min-height: 0')
    const dense = pick(controls, '.sel__list--menu-dense {')
    expect(dense).toContain('gap: 0')
    // 滚动条槽现在**基类**就不预留了（2026-11-10：短列表右边那条空列的根因，见 `Select.test.tsx`），
    // 这一档不用再单独覆盖一次 —— 一个机制只留一处。
    expect(pick(controls, '.sel__list {')).toContain('scrollbar-gutter: auto')

    // hover / 键盘高亮 = 浅蓝底 + 蓝字。**选择器必须是 5 个类**：基类那条 hover 就是 5 个，
    // 少一个就会被压成灰底（实测：灰底 + 蓝字，一半一半）
    expect(pick(controls, '.sel__pop--menu .sel__list .sel__opt:hover:not(:disabled),')).toContain(
      'background: var(--accent-soft)',
    )

    // 选中：不铺底、不改字色，只有行尾那枚蓝勾（与侧栏 `.ws-proj-menu__check` 同一条）
    const sel = pick(controls, '.sel__pop--menu .sel__opt--selected {')
    expect(sel).toContain('background: transparent')
    expect(sel).toContain('color: var(--text-primary)')
    expect(pick(controls, '.sel__pop--menu .sel__opt-check {')).toContain('margin-left: auto')
    expect(pick(shell, '.ws-proj-menu__check {')).toContain('margin-left: auto')

    // **纯文字**：这一档不画行首图标（用户 2026-11-10："然后 icon 不要纯文字就行"）。
    // 行里只允许 label + 勾，图标那一格整条不许出现在菜单档里。
    expect(controls.slice(controls.indexOf('.sel__pop--menu {'))).not.toContain(
      '.sel__pop--menu .sel__opt-icon',
    )
  })
})
