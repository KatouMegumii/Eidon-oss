import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 仪表盘工作台样式表（从设计稿 1:1 移植）的几条**不变量**。
 *
 * 为什么用 CSS 断言：这份表是一整块外部设计稿的搬运，最容易出的两类问题是
 * ① 漏加作用域 → 污染全站（设计稿里也有 .button / .status / .left 这种大众类名）；
 * ② 搬运时把设计稿整页 grid / 响应式断点也带进来 → 我们的 WorkspaceShell 被打乱。
 */
const css = readFileSync(resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'), 'utf8')
/** 去掉注释再扫选择器（注释里会出现 "@media"、选择器示例这类字眼）。 */
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')

/** 取一条规则的整块；只认**行首**的选择器。 */
function block(selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

describe('仪表盘工作台样式 · 作用域与搬运纪律', () => {
  it('全部规则都限定在 .dash 之下（不污染其它页面）', () => {
    /* `@keyframes` 里面的 `from` / `to` / `40%` 不是选择器（它们只给那一帧声明属性），
       先整段抠掉再扫 —— 否则新增一条 keyframe 就会误报"没加作用域"（2026-11-09）。 */
    const withoutKeyframes = bare.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    const selectors = Array.from(withoutKeyframes.matchAll(/(?:^|\n)([^\n{}][^{}]*)\{/g)).map((m) =>
      m[1].trim(),
    )
    for (const sel of selectors) {
      if (sel.startsWith('@')) continue
      for (const one of sel.split(',')) {
        const s = one.trim()
        expect(
          s.startsWith('.dash') || s.startsWith("[data-theme='dark'] .dash"),
          `选择器没加作用域：${s}`,
        ).toBe(true)
      }
    }
  })

  it('没把设计稿的整页 grid 与响应式断点搬进来（外壳是 WorkspaceShell 的）', () => {
    expect(bare).not.toContain('@media')
    for (const gone of [
      '.dash .app',
      '.dash .rail',
      '.dash .header',
      '.dash :root',
      '.dash body',
    ]) {
      expect(bare, `${gone} 不该出现`).not.toContain(gone)
    }
  })

  it('字体走全局 token；设计稿的图标规格原样保留', () => {
    expect(block('.dash {')).toContain('font-family: var(--font-sans)')
    expect(block('.dash {')).not.toContain('Inter, -apple-system')
    const icon = block('.dash .icon {')
    expect(icon).toContain('stroke-width: 1.65')
    expect(icon).toContain('stroke: currentColor')
  })

  it('设计稿的调色板落在 .dash 的变量里，并可被深色主题映射', () => {
    const root = block('.dash {')
    for (const v of ['--ink:', '--muted:', '--line:', '--soft:', '--blue:', '--blue-soft:']) {
      expect(root).toContain(v)
    }
    // 设计稿只有浅色：深色主题给一份语义映射（不是逐像素）
    expect(css).toContain("[data-theme='dark'] .dash {")
  })

  it('三条横带与三栏的骨架是我们自己的（设计稿那份是整页 grid）', () => {
    const page = block('.dash-page {')
    expect(page).toContain('grid-template-rows: 46px')
    // 2026-09-24 用户圈掉页面条 → 四条变三条（工具栏 / 三栏 / 状态栏）
    expect(page).toContain("grid-template-areas: 'toolbar' 'body' 'status'")
    expect(page).not.toContain('pages')
    expect(block('.dash-page__body {')).toContain('grid-area: body')
    // 左栏那块图层搬进「产物」栏了（用户 2026-11-09："把图一这个去掉"）：
    // 那一栏吃满整栏宽度（`width:100%`），画布左边不再有 230 的定宽面板。
    expect(block('.dash .left {')).toContain('flex: 1')
    expect(block('.dash .left--pane {')).toContain('width: 100%')
    expect(css).not.toContain('width: 230px')
    // 右栏那份组件设置也搬走了（用户 2026-11-09："这个也可以去掉了"）：
    // 它现在只画在「产物」栏那一格里，宽度归那一栏 —— 264 的定宽也跟着删了。
    expect(css).not.toContain('width: 264px')
  })

  it('被用户圈掉的那几块不再回来（左栏搜索框 / 快速搭建 / 搭建操作 / 页面条 / 左栏三 tab 与组件格子）', () => {
    for (const dead of [
      '.dash .search-box {',
      '.dash .template {',
      '.dash .left-foot {',
      '.dash .pages {',
      '.dash .page-tab {',
      // 缩放控件 2026-10-10 改成"滑块 + 向上弹的档位菜单"（用户点名），设计稿那枚下拉不再回来
      '.dash .status .zoom-select {',
      // 2026-10-13 用户："这个左边，其实只需要一个图层，其他的不要了"——
      // 三 tab（组件 / 图层 / 数据）与组件格子整个收掉：加组件搬到工具栏「新增」，
      // 「数据」那块的样式（数据集行）随之作废。
      '.dash .panel-tabs {',
      '.dash .component-grid {',
      '.dash .component-tile {',
      '.dash .dataset-label {',
      '.dash .dataset-meta {',
    ]) {
      expect(css, dead).not.toContain(dead)
    }
  })

  it('工具栏「新增」下拉：跟另两个下拉同一套壳，挂在最左所以从左缘展开；触发器走主行动那一档（2026-10-13）', () => {
    // 面板本身沿用 `.dropdown` + `.tool-pop__panel`（跟「网格与视图 / 画布尺寸」一模一样），
    // 只是它在工具栏**最左**：右缘对齐会伸到窗口左边去 → 从左缘往右展开。
    // 对齐现在由 AnchoredLayer 的 `align="start"` 算（运行时断言在 PageEditorPage.test.tsx
    // 「工具栏下拉的对齐」）；原来那条 `--start {left:0;right:auto}` 规则已是死规则，不许回来。
    expect(css).not.toContain('.tool-pop__panel--start')
    // 「新增组件」= 侧栏「新会话」同一套外壳（用户 2026-10-21："改成和侧边栏新会话那个样式
    // 一样（里面的字体、icon 大小不变）"）：浮起底 + **0.5px 真边框**。
    // 真边框是必须的 —— `inset 0 0 0 .5px` 在 1x 屏会缺边（用户："浅色下上面的线不见了"）。
    const accent = block('.dash .toolbar .tool-menu__btn--accent {')
    expect(accent).toContain('background:var(--bg-button-elevated)')
    expect(accent).toContain('border:0.5px solid var(--button-elevated-border)')
    // 字色**不在这里写**：三条触发器同一档灰（用户 2026-11-10："不行，感觉还是这些字的颜色
    // 都改成灰色吧"）。主行动地位靠浮起底 + 描边表达，不靠字色。
    expect(accent).not.toContain('color:')
    // 30px 高取 --r-sm，才和 38px 的「新会话」（--r-md）同比例（用 12 会成药丸）
    expect(accent).toContain('border-radius:var(--r-sm)')
    // 字号跟侧栏同一档（用户 2026-11-10："先改这个 top bar 的字号，字号也跟侧边栏的拉齐，
    // 必要的时候可以拓宽组件"）：设计稿那档是 13（`--text-callout`），侧栏导航行 /「新会话」
    // 都是 `--text-body`(14)。按钮是 inline-flex + nowrap，字号一变自己就横向长出去。
    expect(block('.dash .toolbar .tool-menu__btn {')).toContain('font-size: var(--text-body)')
    // 字与图标都是次级灰（用户 2026-11-10 先要黑色、看过之后："不行，感觉还是这些字的颜色
    // 都改成灰色吧"）：图标继承 `currentColor`，不单独给色；深色也不再单独补 ——
    // 都吃主题变量，三条触发器（含 accent 那枚）同一档。
    expect(block('.dash .toolbar .tool-menu__btn {')).toContain('color:var(--text-secondary)')
    // accent 那枚同样不再单独声明字色 / 图标色（否则又会把它抬成主色）
    expect(css).not.toContain('.dash .toolbar .tool-menu__btn--accent .icon,')
    expect(css).not.toContain('.dash .toolbar .tool-menu__btn--accent .tool-menu__text')
    expect(block('.dash .toolbar .tool-menu__btn .icon {')).not.toContain('color:')
    expect(css).not.toContain("[data-theme='dark'] .dash .toolbar .tool-menu__btn {")
    expect(css).not.toContain("[data-theme='dark'] .dash .toolbar .tool-menu__btn .icon {")
    // hover 变深（跟「新会话」同向），不是变蓝
    expect(block('.dash .toolbar .tool-menu__btn--accent:hover {')).toContain(
      'background:var(--button-elevated-hover)',
    )
    // 深色下必须再压一次：基类那条是「属性 + 3 类 + 伪类」，比 accent 的 3 类 + 伪类高
    expect(css).toContain("[data-theme='dark'] .dash .toolbar .tool-menu__btn--accent:hover {")
    // **展开中**：底色照旧 + 叠一圈蓝框（用户 2026-10-13 定的展开态）
    // 展开 = 选中：蓝底蓝字，**不叠蓝框**（用户 2026-10-21："这个怎么有个边框？不符合我定下的逻辑"）
    const accentOpen = block('.dash .toolbar .tool-menu__btn--accent.tool-menu__btn--open,')
    expect(accentOpen).toContain('background:var(--blue-soft)')
    expect(accentOpen).not.toContain('box-shadow')
    // "没实现的条目灰着"这条是**两个下拉共用**的一条规则（画布右键菜单 + 新增），别各写一份
    expect(block('.dash .menu-item:disabled {')).toContain('color:var(--text-disabled)')
    expect(block('.dash .menu-item:disabled:hover {')).toContain('background:transparent')
    expect(css).not.toContain('.dash .canvas-menu .menu-item:disabled')
    // 行右侧的"待接入"沿用菜单里那枚 `.shortcut`（灰 10px、推到右缘）
    expect(block('.dash .menu-item .shortcut {')).toContain('margin-left:auto')
    // 工具栏下拉里的行只剩「新增组件」那份，走菜单基准档：`width:100%`、**没有**旧版那套
    // `margin:0 -9px` 的负外边距（2026-11-10 面板四边收成 --sp-1、行 12，负外边距那套已删）
    expect(bare).not.toContain('.dash .tool-pop__panel .menu-item {')
    expect(block('.dash .tool-pop__panel--menu .menu-item {')).toContain('width:100%')
    // hover 与选中态一律**浅蓝底 + 蓝字**（用户："选中的 hover、选中态，用浅蓝色底吧，
    // 跟整个设计能统一" + "选中的样式跟现在不带边框的新增组件一致"）—— 所有 `.menu-item` 共用
    const hover = block('.dash .menu-item:hover {')
    expect(hover).toContain('background:var(--blue-soft)')
    expect(hover).toContain('color:var(--blue)')
    // 缩放档位那份**也并进来了**（2026-11-10：原来它 hover 灰底，是唯一一处例外）
    const zoomStates = block('.dash .zoom-dropdown .menu-item:hover,')
    expect(zoomStates).toContain('background:var(--accent-soft)')
    expect(zoomStates).toContain('color:var(--accent-primary)')
  })

  it('右键菜单与左侧栏下拉菜单是**同一档**（用户 2026-11-10："完全一致"）', () => {
    // 用户原话："右键菜单的样式，和左侧边栏下拉菜单的样式完全拉齐一致，包括字号、边距，
    // 垂直间距，hover样式、字体、字体颜色这些，可能我还有遗漏的，总之就是完全一致哈"。
    // 两条菜单分住两张表（`.dash` 岛 / 外壳），所以这里**跨文件**逐条比对：
    // 面板（底 / 线 / 圆角 / 投影 / 内边距 / 起宽）、行（字号 / 字色 / 内边距 / 圆角 / 图文间距）、
    // 分隔线、hover。岛内的 `--blue*` / `--dash-*` 先按 `.dash {` 里的别名表归一成全局 token 再比
    // —— 别名表不在这里另抄一份，改了那边这张表自动跟着变。
    const layout = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')
    const ruleOf = (source: string, selector: string) => {
      const at = source.indexOf(selector)
      expect(at, `找不到规则：${selector}`).toBeGreaterThan(-1)
      return source.slice(source.indexOf('{', at) + 1, source.indexOf('}', at))
    }
    const decls = (body: string) => {
      const map = new Map<string, string>()
      // 去掉注释（`block()` 会把选择器一起切进来，这里再切掉 `{` 之前那截）
      const clean = body.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[^{]*\{/, '')
      for (const part of clean.split(';')) {
        const at = part.indexOf(':')
        if (at < 0) continue
        map.set(
          part.slice(0, at).trim(),
          part
            .slice(at + 1)
            .trim()
            .replace(/\s+/g, ' '),
        )
      }
      return map
    }
    /** 基准 + 覆盖（后面的赢）：右键菜单的行是"设计稿那行"再被 `.canvas-menu` 那条盖住。 */
    const merged = (...bodies: string[]) => new Map(bodies.flatMap((b) => [...decls(b)]))
    const alias = new Map<string, string>()
    for (const m of block('.dash {').matchAll(/--([\w-]+):\s*var\((--[\w-]+)\)/g)) {
      alias.set(m[1]!, m[2]!.slice(2))
    }
    const norm = (value = '') =>
      value.replace(/var\(--([\w-]+)\)/g, (_, name: string) => `var(--${alias.get(name) ?? name})`)
    const same = (
      a: Map<string, string>,
      b: Map<string, string>,
      keys: string[],
      where: string,
    ) => {
      for (const key of keys) expect(norm(a.get(key)), `${where} · ${key}`).toBe(norm(b.get(key)))
    }

    const sidebarPanel = decls(ruleOf(layout, '\n.ws-proj-menu {'))
    const sidebarItem = decls(ruleOf(layout, '\n.ws-proj-menu__item {'))
    const panel = decls(block('.dash .canvas-menu.context-menu {'))
    const item = merged(block('.dash .menu-item {'), block('.dash .canvas-menu .menu-item,'))

    // 面板：浮起底 + 1px 发丝线 + `--r-md` + `--shadow-md`，四边 `--sp-1`、200 起宽
    same(
      panel,
      sidebarPanel,
      ['background', 'border', 'border-radius', 'box-shadow', 'padding', 'min-width'],
      '面板',
    )
    // 子菜单就是**同一张面板**（只是从某一行向右长出来）
    same(
      decls(block('.dash .dropdown.context-submenu {')),
      panel,
      ['background', 'border', 'border-radius', 'box-shadow', 'padding', 'min-width'],
      '子菜单面板',
    )
    // 行：14px 正文 + 主文字色 + 8·12 内边距 + `--r-sm` + 8px 图文间距
    same(
      item,
      sidebarItem,
      [
        'display',
        'align-items',
        'width',
        'gap',
        'padding',
        'border-radius',
        'color',
        'font-size',
        'text-align',
      ],
      '菜单行',
    )
    // 字体：侧栏那行是 `inherit`（落到 body 的 --font-sans），岛里由 `.dash { font-family: var(--font-sans) }`
    // 给到每一行 —— 行自己不再写第二份。行高两边都没写，都是 body 的 1.5，行高才一样高。
    expect(sidebarItem.get('font-family')).toBe('inherit')
    expect(block('.dash {')).toContain('font-family: var(--font-sans)')
    expect(item.has('font-family')).toBe(false)
    expect(block('.dash {')).not.toContain('line-height')
    // hover：浅蓝底 + 强调色字（`.dash` 里 --blue-soft / --blue 就是 --accent-soft / --accent-primary）
    same(
      decls(block('.dash .menu-item:hover {')),
      decls(ruleOf(layout, '\n.ws-proj-menu__item:hover {')),
      ['background', 'color'],
      'hover',
    )
    // 分隔线：发丝线 + 通栏（面板四边 --sp-1 的那圈用等量负外边距吃掉）
    same(
      decls(block('.dash .canvas-menu .menu-divider {')),
      decls(ruleOf(layout, '\n.ws-proj-menu__sep {')),
      ['height', 'background', 'margin'],
      '分隔线',
    )

    // ── 工具栏「新增组件」那个下拉（`variant="menu"`）是**同一个基准档**（用户 2026-11-10：
    //    "小标题样式，分割线，边距（四边）字号、icon大小、hover样式，下拉菜单的宽度视觉效果，
    //    都要拉齐"）。它挂在 `.dash` 岛里，但外观逐条照 `.ws-proj-menu` 来。
    const menuPanel = decls(block('.dash .dropdown.tool-pop__panel--menu {'))
    same(
      menuPanel,
      sidebarPanel,
      ['background', 'border', 'border-radius', 'box-shadow', 'padding', 'min-width'],
      '工具栏菜单面板',
    )
    // 行：`width:100%` + 不留负外边距（表单型面板那套 `-9` 只属于那两个设置面板）
    const menuItem = merged(
      block('.dash .menu-item {'),
      block('.dash .tool-pop__panel--menu .menu-item {'),
    )
    same(
      menuItem,
      sidebarItem,
      [
        'display',
        'align-items',
        'width',
        'gap',
        'padding',
        'border-radius',
        'color',
        'font-size',
        'text-align',
      ],
      '工具栏菜单行',
    )
    expect(block('.dash .tool-pop__panel--menu .menu-item {')).toContain('margin:0')
    // 小标题 = 侧栏的分组标签（`.ws-proj-menu__group`）
    same(
      decls(block('.dash .tool-pop__panel--menu .menu-field-label {')),
      decls(ruleOf(layout, '\n.ws-proj-menu__group {')),
      ['padding', 'color', 'font-size'],
      '工具栏菜单小标题',
    )
    // 分隔线（这条是 **4 个类**：表单面板那条也是 4 类，靠写在后面赢）
    same(
      decls(block('.dash .dropdown.tool-pop__panel--menu .menu-divider {')),
      decls(ruleOf(layout, '\n.ws-proj-menu__sep {')),
      ['height', 'background', 'margin'],
      '工具栏菜单分隔线',
    )

    // ── 两个**表单型**下拉（网格与视图 / 画布尺寸）用**同一个框**（用户 2026-11-10：
    //    "分割线，字体颜色、小标题样式、视觉宽度、行与行之间的间距，这些的拉齐"）：
    //    面板四边也是 `--sp-1`，控件再各吃 8 → 落在 12（2026-10-13 那条口径不变）。
    // 同一条选择器在表里出现两次（一次给 position/外观、一次给盒模型），合并后再比
    const everyRule = (selector: string) => {
      const found: string[] = []
      let at = css.indexOf(`\n${selector}`)
      while (at > -1) {
        found.push(css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at) + 1))
        at = css.indexOf(`\n${selector}`, at + 1)
      }
      return found
    }
    const formPanel = merged(...everyRule('.dash .dropdown.tool-pop__panel {'))
    expect(formPanel.size, '表单面板应该有两条规则（外观 + 盒模型）').toBeGreaterThan(5)
    same(
      formPanel,
      sidebarPanel,
      ['background', 'border', 'border-radius', 'box-shadow', 'padding', 'min-width'],
      '工具栏表单面板',
    )
    // 分组与菜单那份同一条：行贴行（`gap:0`、分组不要内外边距），呼吸全在行自己的内边距里
    // （用户 2026-11-10："你新增组件那个就做的很好啊，为什么这里反而不会了呢？"）
    const group = block('.dash .tool-pop__panel .menu-group {')
    expect(group).toContain('gap:0')
    expect(group).toContain('padding:0')
    // 行度量 = 菜单行（`--sp-2 --sp-3` + `--r-sm`，自然高 37），不再是 28 高的表单行
    const fieldRow = block('.dash .tool-pop__panel .field-row-label {')
    expect(fieldRow).toContain('padding:var(--sp-2) var(--sp-3)')
    expect(fieldRow).toContain('border-radius:var(--r-sm)')
    expect(fieldRow).toContain('color:var(--text-primary)')
    // 字号也跟菜单行同一档（用户 2026-11-10："字号也改，然后这个也做一样的对齐"），
    // 于是标签列不能再固定 68（14px 的「吸附到网格」比 68 宽），在这些面板里放开
    expect(fieldRow).toContain('font-size:var(--text-body)')
    expect(block('.dash .tool-pop__panel .field-row-label > span:first-child {')).toContain(
      'width:auto',
    )
    // 分组小标题同档字号 + 主文字色（用户 2026-11-10："尺寸预设、边距设置，都变成黑色字"），
    // 组内控件网格也归到 8
    const groupLabel = block('.dash .tool-pop__panel .menu-field-label {')
    expect(groupLabel).toContain('font-size: var(--text-body)')
    expect(groupLabel).toContain('color:var(--text-primary)')
    expect(block('.dash .tool-pop__panel .field-grid--inline {')).toContain('gap:var(--sp-2)')
    // 控件网格那一行**自己带上下内边距**（`--sp-2 --sp-3`）：分组的内边距收掉之后，
    // 宽/高、上右下左那两排控件原本贴着面板左缘，而标签内缩 12（2026-11-10）。
    // 因此"最后一行补 4"那条特例不再需要 —— 现在每类行自带边距。
    expect(block('.dash .tool-pop__panel .field-grid--inline {')).toContain(
      'padding:var(--sp-2) var(--sp-3)',
    )
    // 小标题：左右与行同一条 12（原来写 0，比下面的行靠左 8），上下沿用 4 / 2 的呼吸；
    // 分隔线 = 发丝线 + 通栏
    expect(block('.dash .tool-pop__panel .menu-field-label {')).toContain(
      'padding:var(--sp-1) var(--sp-3) 2px',
    )
    const formDivider = decls(block('.dash .dropdown.tool-pop__panel .menu-divider {'))
    expect(formDivider.get('background')).toBe('var(--separator-subtle)')
    expect(formDivider.get('margin')).toBe('var(--sp-2) calc(-1 * var(--sp-1))')
  })

  it('两栏都搬进「产物」栏：画布主体没有分割条，`.right` 吃满那一格（2026-11-09）', () => {
    // 用户看过可拖动那版之后："这俩侧边栏，不要做成可拖动的了吧，感觉没必要"
    const left = block('.dash .left {')
    // 图层那一份搬进「产物」栏后宽度归那一栏（`width:100%`），这一层只剩结构
    expect(left).not.toContain('var(--left-w')
    expect(left).not.toContain('border-right')
    expect(block('.dash .left--pane {')).toContain('width: 100%')
    const right = block('.dash .right {')
    // 这一份只画在「产物」栏「组件」页签里：吃满那一格（对齐参考才贴底 —— 用户 2026-11-09），
    // 宽度归那一栏，不再有 264 的定宽。
    expect(right).toContain('width: 100%')
    expect(right).toContain('flex: 1')
    expect(right).toContain('min-height: 0')
    expect(right).not.toContain('var(--right-w')
    expect(right).not.toContain('border-left')
    // 缝还在（`.splitbar--col` 自己画那条 `--separator-default`），但不再是拖拽把手。
    // 2026-11-03：静态缝只有画布在用，这两条收回原语的 `variant="static"`（类名哈希后这里写不出来）
    const splitter = readFileSync(
      resolve(process.cwd(), 'src/components/controls/Splitter.module.css'),
      'utf8',
    )
    const rule = (sel: string) => {
      const i = splitter.indexOf(`\n${sel}`)
      expect(i, `Splitter.module.css 里找不到 ${sel}`).toBeGreaterThan(-1)
      return splitter.slice(i, splitter.indexOf('}', i))
    }
    const seam = rule('.splitbar--static {')
    expect(seam).toContain('cursor: default')
    expect(seam).toContain('pointer-events: none')
    expect(rule('.splitbar--static::before {')).toContain('display: none')
    // 画布主体**一条缝都不剩**了（左栏 2026-11-09 上午走、右栏同日下午走）：
    // 两块面板都在「产物」栏里，舞台自己占满。这一档仍留给别处用，别删原语。
    const workbench = readFileSync(
      resolve(process.cwd(), 'src/products/canvas/CanvasWorkbench.tsx'),
      'utf8',
    )
    expect(workbench.match(/<Splitter/g)).toBeNull()
  })

  it('页面根必须**撑满内容列**，不许相对窗口定位（2026-09-24 踩过的塌版）', () => {
    const page = block('.dash-page {')
    // 挂载它的 .page-frame 不是定位元素：absolute + inset:0 会相对更高层祖先（窗口）定位，
    // 结果整块工作台被侧栏宽度顶偏、1fr 塌成内容高、画布被挤没。
    expect(page).not.toContain('position: absolute')
    expect(page).toContain('flex: 1')
    expect(page).toContain('min-height: 0')
    // 三栏容器让左右栏自己成为 flex 列（inspector 的内容区要能内滚）
    expect(block('.dash .right {')).toContain('flex-direction:column')
    expect(block('.dash .right {')).toContain('min-height: 0')
    // 左栏是移植过来的（紧凑写法），同样是 flex 列
    expect(block('.dash .left {')).toContain('flex-direction:column')
  })

  it('工具栏下拉面板的盒模型声明必须 ≥3 个类（否则被 `.dash .dropdown` 压住）', () => {
    // 2026-10-13 踩过：`.dash .dropdown`（设计稿那条，含 `padding:6px`）与
    // `.dash .tool-pop__panel` **权重相同**，而它写在文件后面 → 后写的赢。
    // 于是面板的 padding 改成 8px / 12px 都**不生效**（用户连续两轮报"四边边距还是没改"）。
    // `position/background/border/shadow` 当初写在 3 类里，所以那几条一直是好的。
    const decls = ['padding', 'min-width', 'display', 'flex-direction', 'gap']
    const offenders: string[] = []
    for (const rule of bare.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      const sel = (rule[1] ?? '').trim().replace(/\s+/g, ' ')
      const body = rule[2] ?? ''
      if (!sel.includes('.tool-pop__panel')) continue
      // 只看"面板自己"的那些声明（子元素选择器不在这个坑里）
      if (sel.includes(' ') && !sel.endsWith('.tool-pop__panel')) continue
      const hits = decls.filter((d) => new RegExp(`(^|;)\\s*${d}\\s*:`).test(body))
      if (hits.length === 0) continue
      const classes = (sel.match(/\.[\w-]+/g) ?? []).length
      if (classes < 3) offenders.push(`${sel} → ${hits.join('/')}`)
    }
    expect(offenders).toEqual([])
  })

  it('主标题只有一处规格；工具栏下拉**不再画大标题**（2026-11-10）', () => {
    // 用户 2026-10-13："位置和尺寸这样的标题，用画布尺寸这个标题字体样式" —— 值只写一遍。
    // 2026-11-10 用户连着两轮："首先把新增组件的大主标题删掉" / "然后这个也一样，主标题不要了" ——
    // 三个工具栏下拉都不画了，于是那条合并选择器收成 `.dash .group-title` 一条（右栏专用）。
    const rule = block('.dash .group-title {')
    // 2026-11-10：字号从 `--text-callout`（15）收到主文字档 14 —— 与同一栏的行标签 / 侧栏同一档，
    // 层级只靠字重（600）。用户原话："这个的大小没改啊"（指着这两枚主标题）。
    expect(rule).toContain('font-size: var(--text-body)')
    expect(rule).toContain('font-weight:600')
    expect(rule).toContain('color:var(--ink)')
    expect(rule).toContain('padding:0')
    expect(bare).not.toContain('.dash .dropdown.tool-pop__panel .menu-title')
    // 右栏里的排布：**标题行**与下方内容 12px（`--sp-3`）、组与组 8px（第一条不留上边距）。
    // 2026-11-10 用户："标题和下面内容的间距太窄了" —— 原来是 4（标题）+ 8（首行上边距）两段
    // 差不多高的留白，读起来标题贴在控件上；现在标题独占 12，首行 margin-top 仍归零。
    expect(block('.dash .property-section > .group-head {')).toContain('margin:0 0 var(--sp-3)')
    expect(block('.dash .property-section > .group-head:not(:first-child) {')).toContain(
      'margin-top:8px',
    )
  })

  it('右栏纵向节奏：每一段都落在 4px 栅格上（2026-10-13 收紧 → 2026-11-10 随字号放开一档）', () => {
    // 2026-10-13 两轮要的是"更紧凑"：留白 17 → 12 → 8，行距 12 → 8 → 4（当时行标签还是 11px）。
    // 2026-11-10 行标签的字号涨到 14（"跟其他侧边栏一样大"）之后，同一档 4px 挤成一团 ——
    // 用户："间距改一下，更美观易读一点" → 行距 **8**（`--sp-2`）；再说"标题和下面内容的间距太窄了"
    // → 标题行下边距 **12**（`--sp-3`，首行 margin-top 归零，不叠加）。
    // 不是推翻旧决定：旧判据是"11px 字 + 4px 行距"，字号变了间距跟着变；全部仍在 4px 栅格上。
    // 不变的三件：分区内边距 8/16、标题列 68、控件 30。
    expect(block('.dash .property-section {')).toContain('padding:8px 16px')
    expect(block('.dash .property-section > .group-head {')).toContain('margin:0 0 var(--sp-3)')
    expect(block('.dash .field-row-label {')).toContain('margin:var(--sp-2) 0')
    // 横向那两列不动：标签列固定 68px、控件从同一条竖线开始（紧凑不等于把列挤歪）
    expect(block('.dash .field-row-label > span:first-child {')).toContain('width:68px')
    // 折叠壳里第一/最后一行不留外边距（4px 由标题行给、底部由分区内边距给）——
    // 壳是为动画加的（展开时 overflow:visible，不切 focus 环）
    expect(block('.dash .group-body > .field-row-label:first-child {')).toContain('margin-top:0')
    expect(block('.dash .group-body > .field-row-label:last-child {')).toContain('margin-bottom:0')
  })

  it('右栏两条分隔线：下块顶边 + 两个分区之间；内容区不画线；底边留两档：都收起 8px（同标题上方的节奏）、有展开 18px（2026-10-13）', () => {
    // 用户："这个线应该是在位置和尺寸上面的呀"（内容区那条不要）+ "中间这根线咋丢了?"（分区之间要）。
    // 数一遍：内容区 / 下缘组 / 分区 / 分区之间的那条 —— 带 border 的**正好两条**，位置也对。
    const rules: Record<string, string> = {
      内容区: block('.dash .inspector-content {'),
      下缘组: block('.dash .inspector-bottom {'),
      分区: block('.dash .property-section {'),
      分区之间: block('.dash .inspector-bottom > .property-section:not(:last-child) {'),
    }
    const withBorder = Object.entries(rules).filter(([, body]) => body.includes('border'))
    expect(withBorder.map(([k]) => k)).toEqual(['下缘组', '分区之间'])
    expect(rules['下缘组']).toContain('border-top:1px solid var(--line)')
    expect(rules['分区之间']).toContain('border-bottom:1px solid var(--line)')

    // 底不贴边：两档都在**面板**上（不是下块的 padding-bottom —— 下块自己滚的时候会被滚出视野）
    expect(block('.dash .right {')).toContain('padding-bottom: 18px')
    expect(block(`.dash .right[data-all-collapsed='true'] {`)).toContain('padding-bottom: 8px')

    // 高度预算（2026-10-13 修）：**下块自己不滚、也不设 max-height** ——
    // 原来那条 `max-height:calc(100% - 46px - 48px)` 漏算了面板的 24px 内缩（把下块顶上去、底下留空），
    // 而 `overflow-y:auto` 让下块自己长出滑动条（用户："怎么这里就有个滑动条了呢？"）。
    // 现在的口径：下块按内容高（`flex:0 0 auto`）且**贴底**（`justify-content:flex-end`）；
    // 有分区展开时它才吸收空间（`:has()`），展开的那个分区自己撑满、内容壳在里面滚；
    // 上块（唯一允许滚的地方）用 `min-height:0` 以便被压到 0。
    expect(rules['下缘组']).not.toContain('max-height')
    expect(rules['下缘组']).not.toContain('overflow-y:auto')
    expect(rules['下缘组']).toContain('flex:0 0 auto')
    expect(rules['下缘组']).toContain('justify-content:flex-end')
    // 下块**不许**吸收空间（曾经用 :has() 让它撑满 → 分区之间被拉开大空档、底部间距变 40/91px）
    expect(css).not.toContain(':has(> .property-section')
    expect(rules['内容区']).toContain('min-height:0')
    // 2026-11-20 起内容区固定占着滚动条（`scroll`，见下面那条宽度判据）
    expect(rules['内容区']).toContain('overflow-y:scroll')
    expect(rules['内容区']).toContain('flex:1 1 auto')
    expect(block('.dash .inspector-head {')).toContain('height:46px')
  })

  it('下缘那一组：最后一个分区不留底边距、收起的标题行不留底边距（"离栏底 24px"量得准）', () => {
    // 24px 是**面板**的 padding-bottom（唯一的留白）。分区若再留 8px 底边距，
    // 从"最后一个可见元素"（末行 / 标题行）量就成了 32px（用户 2026-10-13 报的"跟24px不沾边"）。
    expect(block('.dash .inspector-bottom > .property-section:last-child {')).toContain(
      'padding-bottom:0',
    )
    // 收起时内容高为 0，标题行那 4px 下边距只会把最后一个标题行往上顶（24 → 28）
    expect(
      block(".dash .inspector-bottom > .property-section[data-collapsed='true'] > .group-head {"),
    ).toContain('margin-bottom:0')
  })

  it('右栏内容区：滚动条的位置**永远**占着（有没有滚动条都同一个宽度）', () => {
    // 用户 2026-11-20 贴了两张图："为什么反而出现了滑动条 vs 没有，这个的宽度反而更长？
    // 就直接两个都一样不行吗，以有滑动条为准"。
    // 真因：`scrollbar-gutter` 只在部分引擎上有效（Safari 18.2+ 才有），老 WKWebView /
    // 「始终显示滚动条」的系统里它被忽略，于是有没有滚动条差一条滚动条的宽度。
    // 解法两条一起用：`scrollbar-gutter: stable` 给支持的引擎预留，`overflow-y: scroll`
    // 在不支持的引擎里把滚动条一直挂着 —— 无论哪边，卡片宽度都是「有滚动条」那一档。
    const rule = block('.dash .inspector-content {')
    expect(rule).toContain('overflow-y:scroll')
    expect(rule).toContain('scrollbar-gutter:stable')
  })

  it('两个大类可折叠：标题行右侧槽靠右、chevron 走设计稿规格（2026-10-13）', () => {
    // 用户："这个所选组件放到和主标题同一行靠右" + "这俩我希望可以收起来"。
    // 开合手势/aria-expanded/收起逻辑在共享原语 CollapsibleSection（与数据洞察同一份），
    // 这里钉住工作台那两处的口径：右槽（select）在标题行里靠右、chevron 是 12px 那档。
    // 右槽被推到右缘靠的是原语里 `.collapse-toggle{flex:1 1 auto}`（原语 module 里的共享骨架）。
    // 2026-11-03 §10 B 档：折叠骨架搬进原语自己的 module（类名哈希；这边按 chevron 的全局类写）
    const collapsible = readFileSync(
      resolve(process.cwd(), 'src/components/controls/CollapsibleSection.module.css'),
      'utf8',
    )
    const toggle = collapsible.slice(
      collapsible.indexOf('\n.collapse-toggle {'),
      collapsible.indexOf('}', collapsible.indexOf('\n.collapse-toggle {')),
    )
    expect(toggle).toContain('flex: 1 1 auto')
    // 标题行右侧的 select 不被压窄
    expect(block('.dash .group-head > .small-select {')).toContain('flex-shrink:0')
    // chevron 跟着 12px 的主标题走（4 个类压过 `.dash .icon` 那档 17px）
    const chev = block('.dash .group-head .icon.collapse-chevron {')
    expect(chev).toContain('width:12px')
    expect(chev).toContain('height:12px')
  })

  it('用户参考线：颜色走变量、选中态跟 hover 分得开；拖动标签**跟光标**（2026-10-13）', () => {
    // 每条线可以有自己的颜色（老数据没设 → 变量兜底回强调蓝，长相不变）
    expect(block('.dash .user-guide.vertical {')).toContain('var(--guide-color,var(--blue))')
    expect(block('.dash .user-guide.horizontal {')).toContain('var(--guide-color,var(--blue))')
    // 删除只有"选中 + 右键"一条路 → 选中必须一眼看得出来（虚线变实线 + 强调色浅底外圈）
    const selected = block('.dash .user-guide.is-selected,')
    expect(selected).toContain('background: var(--guide-color,var(--blue))')
    expect(selected).toContain('box-shadow')
    // 位置标签跟着光标：fixed + 视口坐标（不是钉在线上那个角）
    const label = block('.dash .user-guide-label {')
    expect(label).toContain('position:fixed')
    expect(label).toContain('pointer-events:none')
    // 色板那排的盒模型声明必须 ≥3 个类（同 `.dash .dropdown` 那个坑）
    const swatches = block('.dash .context-submenu .guide-swatches {')
    expect(swatches).toContain('display:flex')
    expect(swatches).toContain('gap:6px')
  })

  it('深色覆盖是**穷举**的：每条浅色底的界面规则都得有一条 [data-theme=dark] 覆盖', () => {
    // 用户 2026-10-13："搜索栏也还是纯白的，下拉框的线也是纯白的……你有认真打磨吗"
    // —— 教训：**挑着写**的覆盖一定会漏。这条把"漏没漏"变成机器判据：
    // 把文件里所有 `background` 是浅色（min(r,g,b) > 0xd8）的界面规则列出来，
    // 逐条要求存在同选择器的 `[data-theme='dark'] <sel> {`。
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const rules = [...stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
      (m) => [m[1]!.trim().replace(/\s+/g, ' '), m[2]!] as const,
    )
    /** 纸那一族 + 有意保持浅色的小件：本来就不该被深色覆盖 */
    const KEEP = [
      '.dash .canvas',
      '.dash .node-content',
      '.dash .minimap__paper',
      '.dash .resize-handle',
      '.dash .tool-swatch--white',
      '.dash .switch',
      '.dash.preview-mode .canvas',
      '.dash .size-label',
      '.dash .node-label',
      '.dash .node-empty',
      '::-webkit-slider-thumb',
    ]
    const light = (v: string) => {
      const h = v.trim().toLowerCase()
      if (!/^#[0-9a-f]{6}$/.test(h)) return false
      const r = parseInt(h.slice(1, 3), 16)
      const g = parseInt(h.slice(3, 5), 16)
      const b = parseInt(h.slice(5, 7), 16)
      return Math.min(r, g, b) > 0xd8
    }
    const missing: string[] = []
    for (const [sel, body] of rules) {
      if (sel.startsWith('[data-theme') || KEEP.some((k) => sel.includes(k))) continue
      const bg = body.match(/background(?:-color)?\s*:\s*(#[0-9a-fA-F]{6})/)
      if (!bg || !light(bg[1]!)) continue
      if (!css.includes(`[data-theme='dark'] ${sel} {`)) missing.push(sel)
    }
    expect(missing).toEqual([])
  })

  it('图标按钮：hover 只染灰底、不改色；蓝底蓝字属于选中态；危险档仍是红底红字', () => {
    // 用户 2026-10-21："有选中态的，hover 灰底，不改色，选中蓝底蓝字"
    const hover = block('.dash .icon-button:hover {')
    expect(hover).toContain('var(--soft)')
    expect(hover).not.toContain('color:')
    // 重命名是**动作**（无选中态）→ 蓝底蓝字；删除仍红（`:not` 排除危险档）
    const headHover = block(
      '.dash .inspector-head__actions .icon-button:not(.icon-button--danger):hover {',
    )
    expect(headHover).toContain('var(--blue-soft)')
    expect(headHover).toContain('color:var(--blue)')
    const active = block('.dash .icon-button.active {')
    expect(active).toContain('var(--blue-soft)')
    expect(active).toContain('color:var(--blue)')
    // **危险档（删除）不许被这套吃掉**：仍然红底红字
    const danger = block('.dash .icon-button--danger:hover {')
    expect(danger).toContain('var(--error-soft-active)')
    expect(danger).toContain('var(--status-error)')
    expect(css.indexOf('.dash .icon-button--danger:hover')).toBeGreaterThan(
      css.indexOf('.dash .icon-button:hover'),
    )
  })

  it('「位置与尺寸」两行：标签列 28px + 右侧同宽一列，两排输入框才对得齐', () => {
    // 用户 2026-10-14："贴的有点紧，那这个输入框就往左再移点试试？然后两个输入框长度，位置对齐吧"
    expect(block('.dash .field-row-label--tight > span:first-child {')).toContain('width:28px')
    expect(block('.dash .field-row-label--tight {')).toContain('gap:6px')
    // 锁与占位**同宽**（同一组选择器里），否则两排框宽度不一致
    const both = block('.dash .size-lock,')
    expect(both).toContain('width:28px')
    expect(both).toContain('flex-shrink:0')
  })

  it('「标题 + 右侧动作」那一行是 flex（锁定比例与「尺寸预设」同行，不是整宽按钮）', () => {
    // 用户 2026-10-14："尺寸预设这个锁定比例按钮，为什么没放到跟尺寸预设同行？"
    // —— `.menu-field-head` 当时**只有 TSX 用了、CSS 根本没写**，于是标签与按钮各占一行。
    const head = block('.dash .tool-pop__panel .menu-field-head {')
    expect(head).toContain('display:flex')
    expect(block('.dash .tool-pop__panel .menu-field-head .menu-field-label {')).toContain('flex:1')
    // 那个整宽按钮的样式必须已经删掉（留着就会把锁挤到下一行）
    expect(css).not.toContain('.dash .lock-aspect')
  })

  it('工作台的 button reset 不许吃掉共享按钮的底色（确认弹窗的「取消」）', () => {
    // 用户 2026-10-14："然后取消按钮的颜色也不对"
    // 真因：`.dash button { background:none }` 权重 (0,1,1) 高于共享件 `.btn--secondary`
    // 的 (0,1,0) —— 工作台里所有通用按钮的底色都被吃掉了（取消变成一块没有底的文字）。
    // 上 `@layer` 后 products 整层压过 primitives，逐条补回（`.dash .btn*` / `.switch`）补不全：
    // 未勾选的开关轨道就一直是透明的。现在 reset 挪到 `tokens.css` 的 base 层，这份表里
    // **不许再有按元素选 button 的规则**改底色 / 边框 / 字 / 透明度 / 焦点框，也不许再按类名补原语。
    const ELEMENT_PROPS = /(?:^|[;\s{])(?:background|border|font|color|opacity|outline)[\w-]*\s*:/
    const offenders = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, sel, body]) =>
      sel!
        .split(',')
        .map((s) => s.trim())
        .filter(
          (s) => /^(?:\S+ )?\.dash button(?=$|[:[])/.test(s) && ELEMENT_PROPS.test(`{${body}`),
        ),
    )
    expect(offenders, '岛内 button reset 写在 products 层会压过共享件：放 tokens.css').toEqual([])
    expect(bare, '共享件不该在岛内按类名补回').not.toMatch(/\.dash \.(?:btn|switch)\b/)
    const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
    expect(tokens).toMatch(/\n\.dash button \{[^}]*background: none;/)
  })

  it('面板档输入框 / 下拉的外观在原语里，岛里不按类名盖', () => {
    // 以前 `.dash .field-input` / `.field-select` 从岛里把外观盖到 Input / Select 上（还写了两份），
    // 盖住了 Select 的 hover / pressed，只好再写 `.dash .field-input.sel:hover` 补回。
    // 现在走 `variant="panel"`：岛里只许留上下文里的布局微调（`.unit-field .field-input` 这类）。
    const look = [...bare.matchAll(/([^{}]+)\{/g)].flatMap(([, sel]) =>
      sel!
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^(?:\[data-theme='dark'\] )?\.dash \.field-(?:input|select)\b/.test(s)),
    )
    expect(look, '面板档的外观写在 Input.module.css / controls.css 的 --panel 档').toEqual([])
    expect(bare, 'Select 的状态归原语，岛里不许再补').not.toMatch(/\.sel\b/)
    const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')
    expect(read('src/components/controls/Input.module.css')).toContain('.field-input--panel {')
    expect(read('src/styles/controls.css')).toContain('\n.sel--panel {')
    // 字段面板那一档（图表「数据源」32/13，2026-11-19）：外观同样只许在原语里
    expect(read('src/styles/controls.css')).toContain('\n.sel--panel-lg {')
  })

  it('调色盘面板自己禁选、输入框能选（拖动不许把文字选蓝的第③件）', () => {
    // 用户 2026-10-14 第三次报："这个调色版里，拖动行为能触发选中"
    // —— 只给 SV 区 / 色标把手 preventDefault 不够，整块面板必须 user-select:none
    const picker = block('.dash .picker {')
    expect(picker).toContain('user-select:none')
    // 输入框里的字要能选（打字 / 全选重打是正当操作）
    const inputs = block('.dash .picker input,')
    expect(inputs).toContain('user-select:text')
  })

  it('数字框可拖动调值（Scrubby Slider）：手柄光标 ew-resize，打字时还给文本光标', () => {
    // 用户 2026-10-13："数字输入框都给我做成 Scrubbable Number Input"
    // 去掉注释再判：这条规则的注释里正好提到了 `pointer-events:none`（说明为什么删它）
    const handle = block('.dash .number-field label {').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(handle).toContain('ew-resize')
    expect(handle).toContain('user-select:none')
    // 手柄要收得到指针事件 —— 这枚标签原来是 `pointer-events:none`（纯装饰），
    // 留着它就**根本拖不动**（这次就是这么踩到的）
    expect(handle).not.toContain('pointer-events:none')
    expect(block('.dash .number-field input {')).toContain('ew-resize')
    // 焦点落进框里（正在打字 / 选数字）→ 拖动是选文字，不是调值，光标要还回去
    expect(block('.dash .number-field input:focus {')).toContain('text')
  })

  it('深色主题：工作台的面板/浮层/控件跟着主题走，但**画布里的纸不跟着变**（2026-10-13）', () => {
    // 用户："这个页面编辑，在暗色模式下，感觉已经拉完了，帮我系统性优化一下吧"
    // —— 这份表是从**浅色**设计稿 1:1 移植的，必须单独给一层深色覆盖。
    // ① 局部变量重新指向全局语义 token（文字/线/强调色自动跟上）
    const dark = block("[data-theme='dark'] .dash {")
    expect(dark).toContain('--ink: var(--text-primary)')
    expect(dark).toContain('--line: var(--separator-subtle)')
    expect(dark).toContain('--blue: var(--accent-primary)')
    // ② 白底的面板 / 浮层 / 控件逐个覆盖（浅色时它们都是写死的 #fff）
    expect(block("[data-theme='dark'] .dash .left,")).toContain('var(--bg-surface-secondary)')
    expect(block("[data-theme='dark'] .dash .dropdown,")).toContain('var(--bg-elevated)')
    expect(block("[data-theme='dark'] .dash .button,")).toContain('var(--bg-surface)')
    // ③ **纸不跟着变**：`.canvas` / 节点内容 / 缩略图里的纸都不许出现在深色覆盖里
    //（那是用户正在编辑的页面本身，底色由页面设置决定，与编辑器主题无关）
    for (const keep of ['.dash .canvas', '.dash .node-content', '.dash .minimap__paper']) {
      expect(css).not.toContain(`[data-theme='dark'] ${keep}`)
    }
  })

  it('图层树：组合计数 / 行头 / 缩进 / 子层容器的动画（2026-10-13 第二轮 · 2026-11-09 改）', () => {
    // 搜索框与「全部展开 / 收起」现在长在面板自己那一行头里（与左侧栏「项目」同一套，
    // 用户 2026-11-09），所以这里不再断言 `.layer-search` / `.layer-tools` 那套散件。
    expect(block('.dash .layer-head {')).toContain('height: 46px')
    // 编辑器左栏那一套已经删了（用户 2026-11-09："把图一这个去掉"），不许回来：
    // 常驻搜索框 / 计数那一行 / 两枚 icon-only 的散件，一个都不许留下（连深色覆盖一起删）
    expect(css).not.toContain('.layer-search')
    expect(css).not.toContain('.layer-tools')
    expect(css).not.toContain('.section-label')
    // 组合那一枚图标**自己就是开关**（用户 2026-11-09："前面的箭头不要了，直接改成点 icon 收起、展开"）：
    // 收起画 `layout-grid`、展开画 `layout-list` —— 图标是换的，不再靠旋转，所以也没有 `.layer-caret`
    expect(block('.dash .layer-glyph,')).toContain('width: var(--control-h-sm)')
    expect(css).not.toContain('.layer-caret')
    expect(block('.dash .layer-toggle:disabled {')).toContain('opacity: 0.35')
    // 层级靠缩进（一档一个图标槽）：`padding-left: 4 + depth × 24` 由行内联给
    // （`PageEditorPage.layers.test.tsx` 与 `DashLeftPanel.test.tsx` 钉住那两个数）
    // 组合的「N 个组件」靠右（`margin-left:auto`），样式跟侧栏那句「18 天前」同一档；
    // hover 时让位给右缘那两枚（用户 2026-11-09）
    expect(block('.dash .layer-count {')).toContain('margin-left:auto')
    expect(block('.dash .layer-count {')).toContain('font-size: var(--text-caption)')
    expect(block('.dash .layer-row:hover .layer-count {')).toContain('display:none')
    // 展开 / 收起走**侧栏那一套**（用户 2026-11-09："能不能直接把左边的搬过来"）：
    // 子层容器的静止态只有"裁剪"，高度 / 透明度由 `useCollapseAnim` 写在 inline style 上；
    // 那套自己写的 CSS keyframe 已经拆掉（一个机制只留一份）。
    expect(block('.dash .layer-children {')).toContain('overflow: hidden')
    expect(block('.dash .layer-children__inner {')).toContain('gap: 3px')
    expect(css).not.toContain('@keyframes layer-enter')
    expect(css).not.toContain('.is-entering')
    // **矢量**：选中框 / 把手都按 `1/scale` 反着放大（屏幕上恒定粗细与大小）——
    // 用户 2026-10-13："这玩意应该是矢量的，在电脑上是固定粗细，然后上面的正方形应该也是
    // 固定大小才对"。跟网格那条 `gridStrokeForZoom` 同一个口径。
    expect(block('.dash .node.selected:after {')).toContain('var(--inv-scale, 1)')
    expect(block('.dash .resize-handle {')).toContain('var(--inv-scale, 1)')
    expect(block('.dash .group-frame {')).toContain('var(--inv-scale, 1)')
    // 组合的选中框跟普通选中框**同一套长相**（实线强调色），不是另一套淡虚线
    expect(block('.dash .group-frame.is-active {')).toContain('solid var(--blue)')
    // 右栏标题行的名字是**纯文本**（改名的唯一入口是右边那枚 square-pen 功能键，
    // 用户 2026-10-13："点击标题进重命名这个，你没删掉，两个入口重复了"）→ 没有 hover 那档
    expect(block('.dash .inspector-name {')).toContain('font-weight:600')
    expect(css).not.toContain('.dash .inspector-name:hover')
  })

  it('图层面板：锁定 = 蓝字 + 蓝边框、隐藏 = 整行置灰；拖动虚影与插入位横线在（2026-10-13）', () => {
    // 锁定 / 可见在左栏**只反显**（唯一入口在右栏 inspector）：
    // 用户原话"不可见就是置灰，锁定就是蓝色 + 蓝边框"。
    const locked = block('.dash .layer-row.is-locked {')
    expect(locked).toContain('color:var(--blue)')
    // 蓝框走 inset 阴影：`border` 会占掉行内 1px，锁上之后内容看着被缩小（用户 2026-11-09）
    expect(locked).toContain('box-shadow:inset 0 0 0 1px var(--blue)')
    // 隐藏整行置灰（不是只划掉名字：图标也要跟着淡）
    expect(block('.dash .layer-row.hidden-node {')).toContain('color:var(--text-tertiary)')
    // **选中那一行**跟工具栏「新增组件」那枚 / `.icon-button.active` 同一套：浅蓝底 + 蓝字
    // （用户 2026-10-13："图层的这个选中，没改浅蓝色……选中的样式跟现在不带边框的新增组件一致"）
    const selected = block('.dash .layer-row.selected {')
    expect(selected).toContain('background:var(--blue-soft)')
    expect(selected).toContain('color:var(--blue)')
    // 拖动：插入位横线在画布样式里；**虚影已收编**成共享的 `.drag-ghost`
    // （`styles/controls.css`，见 `styles/dragGhost.test.ts`）
    expect(block('.dash .layer-drop {')).toContain('background:var(--blue)')
    expect(block('.dash .layers-list {')).toContain('position:relative')
  })

  describe('工作台样式 · 路由级加载', () => {
    /**
     * `dashboardBuilder.css` 有 60KB（gzip 10.7KB），**不该进首屏**。
     *
     * 它整份限定在 `.dash` 下、只有画布路由用得上，所以必须由**画布页那个模块**引入一次 ——
     * 这样 Vite 会把它塞进画布路由的 chunk；一旦有人把它写进 `styles/index.css`（或者
     * 在别的模块里再 import 一次），首屏就白背这 60KB，而且**看不出任何症状**。
     *
     * 2026-10-22 抓到过：搬家时 import 被一起带到了 `useCanvasGroups` / `useCanvasNodeActions` /
     * `useCanvasEditor` 三个文件里 —— 运行时无害（打包器会去重），但它暗示有三个入口，是误导。
     */
    const ROOT = process.cwd()

    it('只有一个模块引入它（画布路由页）', () => {
      const importers: string[] = []
      for (const file of walkTs(resolve(ROOT, 'src'))) {
        if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) continue
        const text = readFileSync(file, 'utf8')
        if (/import\s+'\.\/dashboardBuilder\.css'/.test(text)) {
          importers.push(relative(ROOT, file).split('\\').join('/'))
        }
      }
      expect(importers, '这份 CSS 只该由画布路由页引入一次').toEqual([
        'src/products/canvas/PageEditorPage.tsx',
      ])
    })

    it('不许出现在全局样式入口里', () => {
      const index = readFileSync(resolve(ROOT, 'src/styles/index.css'), 'utf8')
      expect(index).not.toContain('dashboardBuilder')
    })
  })

  /** 递归收集 .ts/.tsx（不含 d.ts）。 */
  function walkTs(dir: string): string[] {
    const out: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walkTs(full))
      else if (/\.tsx?$/.test(entry.name)) out.push(full)
    }
    return out
  }

  it('字段列表：条目一多也不许被压扁、被滚动条挤窄（2026-11-20）', () => {
    // 用户先问"值和列的下拉菜单，字段的样式还是不一样的？"，自己量出结论："度量一多，就会变窄，
    // 但是其实不需要这个"。真因（无头 Chrome 探针实测）：`.chart-pick__item` 是纵向 flex 的子项，
    // 浮层高度被视口一夹，12 条时每行从 30 一路压到文字高（行高 20、排距 24），再叠上滚动条那条宽度 ——
    // 于是"值"那列跟"行 / 列"不是一套东西了。
    const item = block('.dash .chart-pick__item {')
    expect(item).toContain('height: var(--row-h-sm)')
    expect(item, '行高必须不参与收缩').toContain('flex: 0 0 auto')
    // 滚动条不占排版：条目多少不该改变每一行的宽度（否则长字段名的省略位置会跳）
    const list = block('.dash .chart-pick__list {')
    expect(list).toContain('overflow-y: auto')
    expect(list).toContain('scrollbar-width: none')
    expect(css, '滚动条还得在 webkit 那边也藏掉').toContain(
      '.dash .chart-pick__list::-webkit-scrollbar',
    )
    // 外壳的三块里只有列表能让出高度：标题与搜索框固定
    expect(block('.dash .chart-pick__head {')).toContain('flex: none')
    expect(block('.dash .chart-pick__search {')).toContain('flex: none')
  })

  describe('工作台样式 · 岛内 token 棘轮（新色先问能不能用已有那一档）', () => {
    /**
     * `.dash` 按设计稿自带一套视觉语言，但**不该是几百个散落的字面量**。
     * 2026-10-22 把浅色段按语义收成 `--dash-*`（surface / on-accent / line×3 / ink×3 / fill /
     * surface-2 / shadow），裸色从 189 降到 116 处。
     *
     * 这条棘轮钉住"只许变少"：新加一处颜色时，先问自己能不能用已有那一档 ——
     * 能就别加第十个。
     *
     * **深色段也已收完（0 处）**：那批是"反白高亮"（下拉 / 取色盘 / 激活页签 / 色块按钮在深色下
     * 用白底），语义跟浅色段不是一回事，起错名字比留裸色更糟（会让后来的人照着错名字用）。
     * 等有人肉眼确认那批的意图再收。
     */
    const CAP = { occurrences: 0, distinct: 0 }

    it('浅色段的裸色只许变少', () => {
      const cut = css.indexOf("[data-theme='dark'] .dash {")
      expect(cut, '找不到深色段起点 —— 文件结构变了').toBeGreaterThan(0)
      // 定义行本身不算裸色（那 6 行就是 token 的家）
      const lightBody = css
        .slice(0, cut)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .filter((line) => !/^\s*--dash-[\w-]+:/.test(line))
        .join('\n')
      const all = [...lightBody.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0])
      // 自检：扫不到说明正则坏了，否则"0 处"也会通过
      expect(lightBody.length, '浅色段没扫到内容 —— 切片大概坏了').toBeGreaterThan(1000)
      expect(all.length, '浅色段不应再有裸色').toBe(0)
      const distinct = new Set(all).size
      expect(
        all.length,
        `浅色裸色涨了（上限 ${CAP.occurrences}）：新颜色先看能不能用 --dash-*`,
      ).toBeLessThanOrEqual(CAP.occurrences)
      expect(distinct, `不同色值涨了（上限 ${CAP.distinct}）`).toBeLessThanOrEqual(CAP.distinct)
    })

    it('岛上那几个 token 都还在（不然上面那条会变成空转）', () => {
      const root = block('.dash {')
      for (const v of [
        '--dash-surface:',
        '--dash-on-accent:',
        '--dash-line:',
        '--dash-line-soft:',
        '--dash-line-strong:',
        '--dash-ink-2:',
        '--dash-ink-3:',
        '--dash-fill:',
        '--dash-surface-2:',
        '--dash-shadow:',
      ]) {
        expect(root, `岛上少了 ${v}`).toContain(v)
      }
    })
  })
})
