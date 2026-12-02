import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 「新建数据集」弹窗的分区约束（用户实测反馈落地）。
 *
 * 为什么用 CSS 断言而不是组件测试：jsdom 不加载外部样式表，`getComputedStyle` 拿不到
 * 这些规则——"工作区是不是被一层留白+描边+圆角包着"在组件测试里看不见。而这些恰恰是
 * 用户明确提过的要求，容易在后续改动里被顺手改回去。
 *
 * 要求（原文）：
 *  - 去掉上半部分「SQL 文件＋编辑器」外围那一整套"留白＋描边＋圆角"的包装，让它成为弹窗
 *    本身的一部分；
 *  - 取消的是"面板外围的空隙"，不是"内容的内边距"；
 *  - 1px 中性浅灰分隔线，相邻面板只共享一条边界（不两边都描）；
 *  - 可拖动的分隔线扩大透明交互区域，而不是把可见线条加粗；
 *  - 不要顺手把按钮、搜索框、下拉菜单也改成直角。
 */
/**
 * 读一份样式文件（**同一份只读一次**）。
 *
 * 这个文件里的断言是"CSS 文本"层面的，不是组件层：jsdom 不加载外部样式表，`getComputedStyle`
 * 拿不到这些规则——"工作区是不是被一层留白+描边+圆角包着"在组件测试里看不见。
 * 它们钉的是**用户明确提过、又容易被顺手改回去**的那些性质，所以留着；
 * 但"每写一个用例就 `readFileSync` 一遍"是白花钱（原来 29 处），改成模块级缓存。
 */
const CSS_CACHE = new Map<string, string>()
function readCss(file: string): string {
  const hit = CSS_CACHE.get(file)
  if (hit !== undefined) return hit
  // 这里必须直接读盘（不能调自己）——上面那个正则批量替换一度把这行也换成了 readCss，
  // 结果是无限递归（测试直接收集失败）。留个注释免得再犯。
  const text = readFileSync(resolve(process.cwd(), 'src/styles') + '/' + file, 'utf8')
  CSS_CACHE.set(file, text)
  return text
}

/**
 * `import.css` **拆成两份**（D 档）：`styles/import.css` 留跨功能共用块，
 * `features/import/import.css` 是导入功能自己的块。断言按语义读"合并视图"。
 */
const importCssAll = () =>
  readCss('import.css') +
  readFileSync(resolve(process.cwd(), 'src/features/import/import.css'), 'utf8')
const css = importCssAll()

/** 取一个选择器的规则块（从 selector 起到下一个 `}`）。 */
function block(selector: string): string {
  const i = css.indexOf(selector)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i, css.indexOf('}', i) + 1)
}

describe('新建数据集弹窗 · 工作区贴齐弹窗边界', () => {
  it('工作区不再有外围空隙（padding 归零），内容内边距各自保留', () => {
    const content = block('.query-import__content,')
    expect(content).toContain('padding: 0')

    // 内容的内边距没有被顺手删掉：预览说明行还有内边距（文件树那份随插件走，见插件的样式测试）。
    expect(block('.query-import__preview-head {')).toContain('padding:')
  })

  it('上半部分的「文件＋编辑器」不再是一张卡片（无描边/圆角/底色）', () => {
    const queryPanel = css.slice(css.indexOf('.query-import__mainpanel {'))
    const panel = queryPanel.slice(0, queryPanel.indexOf('}') + 1)
    expect(panel).toContain('border: none')
    expect(panel).toContain('border-radius: 0')
    expect(panel).toContain('background: transparent')

    // 底色落到真正的面板上（右列与预览各自是工作区表面）
    expect(block('.query-import__editorside {')).toContain('background: var(--bg-surface)')
    expect(block('.query-import__preview {')).toContain('background: var(--bg-surface)')
  })

  it('相邻面板只共享一条边界：那条线由拖动条自己画，面板不再描边', () => {
    // 线在拖动条身上（`.splitbar--col` 常态就有 1px 中性线；2026-11-03 归位到组件模块）
    const splitter = readFileSync(
      resolve(process.cwd(), 'src/components/controls/Splitter.module.css'),
      'utf8',
    )
    const col = splitter.slice(splitter.indexOf('\n.splitbar--col {'))
    expect(col.slice(0, col.indexOf('}'))).toContain('background: var(--separator-default)')
  })
})

describe('共享件 · 下拉浮层（.sel__pop）', () => {
  const controls = readCss('controls.css')
  const controlsBlock = (sel: string) => {
    const i = controls.indexOf(`\n${sel}`)
    expect(i, `找不到规则：${sel}`).toBeGreaterThan(-1)
    return controls.slice(i + 1, controls.indexOf('}', i) + 1)
  }

  it('搜索框与每一行都不许被 flex 压缩（行数一多会从 24px 变 18px）', () => {
    // 弹层是"定高 flex 列 + 列表自己滚"，但 flex 子项默认 `flex-shrink: 1`：
    // 12 行时 24px 的行会被一起压成 18px、搜索框也变 18px——用户报的"还是 18px"就是这个，
    // 而行数少的时候量不出来（骨架探针只放 3 行，永远看到"正好 24px"）。
    // 真判据要在真浏览器里量（喂 14 行 + 量列表 scrollH > clientH），这里是便宜的绊线。
    expect(controlsBlock('.sel__search {')).toContain('flex: 0 0 auto')
    expect(controlsBlock('.sel__opt {')).toContain('flex: 0 0 auto')
    expect(controlsBlock('.sel__list {')).toContain('flex: 1 1 auto')
    expect(controlsBlock('.sel__list {')).toContain('overflow-y: auto')

    // 复合数据源那两处点名要 24px 的规则还在
    const pages = readCss('pages.css')
    expect(pages).toContain('.sel__pop--adder .sel__opt {')
    expect(pages).toContain('.sel__pop--adder .sel__search {')
  })
})

describe('共享件 · Monaco 输入法（IME）', () => {
  const importCss = importCssAll()

  it('组合期把"原生输入区"藏起来（重影就是它和编辑器各画一遍）', () => {
    const i = importCss.indexOf('\n.monaco-editor .inputarea.ime-input {')
    expect(i, '找不到 IME 输入区那条规则').toBeGreaterThan(-1)
    const rule = importCss.slice(i + 1, importCss.indexOf('}', i) + 1)
    // Monaco 会把原生输入区变成"不透明的有色方块"盖住编辑器画的那份组合文本；
    // 在 WKWebView（Tauri 的 macOS 壳）里盖不住 → 组合字被画两遍 = 用户说的"重影"。
    // 我们反过来：原生那层全透明，只让 Monaco 画（组合文本本来就在 model 里）。
    expect(rule).toContain('color: transparent !important')
    expect(rule).toContain('-webkit-text-fill-color: transparent !important')
    expect(rule).toContain('background-color: transparent !important')
  })
})

describe('共享件 · 工具栏动作按钮（.btn--tool）', () => {
  // D 档收口：`.btn*` 基础规则归 Button 原语；2026-11-03 §10 B 档起在它自己的 module 里
  const layout = readFileSync(
    resolve(process.cwd(), 'src/components/controls/Button.module.css'),
    'utf8',
  )
  const layoutBlock = (sel: string) => {
    const i = layout.indexOf(`\n${sel}`)
    expect(i, `找不到规则：${sel}`).toBeGreaterThan(-1)
    return layout.slice(i + 1, layout.indexOf('}', i) + 1)
  }

  it('hover 浅蓝底蓝字、禁用半透明且不再上色（与查询导入的「运行」一致）', () => {
    const hover = layoutBlock('.btn--tool:hover:not(:disabled) {')
    expect(hover).toContain('background: var(--accent-soft)')
    expect(hover).toContain('color: var(--accent-primary)')
    const disabled = layoutBlock('.btn--tool:disabled {')
    expect(disabled).toContain('opacity: 0.5')
    expect(disabled).toContain('cursor: default')

    // 使用方：复合配置页右上角那几个（插件的查询工具栏也用它，约束在插件的测试里）
    const wizard = readFileSync(
      resolve(process.cwd(), 'src/features/modeling/CompositeDatasetWizard.tsx'),
      'utf8',
    )
    // 可视化那档 5 个（新建筛选 / 新建字段 / **去重** / 查看 SQL / 运行预览）、
    // SQL 那档 2 个（格式化 / 运行预览）→ 一共 7 枚 `variant="tool"`
    // （「运行预览」两个模式共用一枚；去重那枚是"按下态"按钮，也走工具档）
    expect(wizard.match(/variant="tool"/g)).toHaveLength(7)
    // 全走 Button 原语：文件里不该再手写 `className="btn …"`
    expect(wizard).not.toContain('className="btn ')
    // 查询工具栏那份重复的"整个工具栏 .btn"覆写已经删掉（颜色只留共享件一处）
    const importCss = importCssAll()
    expect(importCss).not.toContain('.query-import__toolbar .btn:hover')
    expect(importCss).not.toContain('.query-import__toolbar .btn:disabled')
  })
})

describe('样式文件 · 基本完整性', () => {
  // 这条是踩出来的：`/* ── 右列：输出字段 ──` 漏了结尾的 `*/`，于是紧跟着的 `.cof { … }`
  // 整条被当成注释吞掉——右列失去 flex/限高，字段多了不滚动、还把整页撑破。
  // 肉眼在几千行 CSS 里看不到这种错，构建也不会报错（压缩器只是安静地丢掉那条规则）。
  for (const file of ['pages.css', 'import.css', 'layout.css', 'modals.css', 'controls.css']) {
    it(`${file} 的注释是配平的`, () => {
      const css = readCss(file)
      const opens = (css.match(/\/\*/g) ?? []).length
      const closes = (css.match(/\*\//g) ?? []).length
      expect({ file, opens, closes }).toEqual({ file, opens, closes: opens })
    })
  }
})

describe('新建数据集弹窗 · 复合数据集（与查询导入同尺寸）', () => {
  const importCss = css
  // `pages.css` + 从它拆出去的模块样式（D 档：`jcanvas` 已归 `features/modeling/modeling.css`）
  const pagesCss =
    readCss('pages.css') +
    readFileSync(resolve(process.cwd(), 'src/features/modeling/modeling.css'), 'utf8')
  const pagesBlock = (selector: string): string => {
    // 从**行首**匹配：否则 `.csrc__group-name {` 会先命中 `.csrc__group--active .csrc__group-name {`
    const i = pagesCss.indexOf(`\n${selector}`)
    expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
    return pagesCss.slice(i + 1, pagesCss.indexOf('}', i) + 1)
  }

  /** 页样式里所有提到它的规则拼起来（`.sqlpeek` 既在共享几何里、又有自己那条定位规则）。 */
  const pagesRules = (selector: string): string =>
    pagesCss
      .split('}')
      .filter((rule) => rule.includes(selector))
      .join('}')

  it('拖动条只有一份样式：所有边界都用 .splitbar（复合 + 插件的查询导入）', () => {
    // 2026-11-03 §10 B 档：缝与命中带归位到 `Splitter.module.css`；整窗锁仍在 controls.css。
    const splitter = readFileSync(
      resolve(process.cwd(), 'src/components/controls/Splitter.module.css'),
      'utf8',
    )
    const controls = readCss('controls.css')
    const block = (sel: string) => {
      const i = splitter.indexOf(`\n${sel}`)
      expect(i, `找不到规则：${sel}`).toBeGreaterThan(-1)
      return splitter.slice(i + 1, splitter.indexOf('}', i) + 1)
    }
    const globalBlock = (sel: string) => {
      const i = controls.indexOf(`\n${sel}`)
      expect(i, `找不到规则：${sel}`).toBeGreaterThan(-1)
      return controls.slice(i + 1, controls.indexOf('}', i) + 1)
    }
    // 线就是元素本身：只占 1px（紧贴、不留空），命中区由伪元素撑到 11px、不占布局。
    // 之前是"10px 带子中间画根线"，线周围留出一圈空白，跟左右那两条紧贴的线不是一套。
    expect(block('.splitbar--row {')).toContain('height: 1px')
    // 结构性分界用 default（subtle 在浅色主题里几乎看不见）
    expect(block('.splitbar--row {')).toContain('var(--separator-default)')
    const hitRow = block('.splitbar--row::before {')
    expect(hitRow).toContain('top: -5px')
    expect(hitRow).toContain('height: 11px')
    expect(block('.splitbar--col {')).toContain('width: 1px')
    const hitCol = block('.splitbar--col::before {')
    expect(hitCol).toContain('left: -5px')
    expect(hitCol).toContain('width: 11px')
    // 提示只换颜色，不变粗
    expect(block('.splitbar:hover,')).toContain('var(--accent-primary)')
    expect(block('.splitbar--row {')).not.toContain('height: 2px')
    // 拖动中整窗禁选 + 锁光标（仍在全局：那些页面不一定渲染 Splitter）
    expect(globalBlock('body.is-dragging-row,')).toContain('user-select: none')
    expect(globalBlock('body.is-dragging-col,')).toContain('cursor: col-resize')

    // 基类必须是 0 权重（`:where()`）：controls.css 在 pages.css 之后加载，同权重时
    // 它会把模块自己的定位静默盖掉——复合配置页那两条竖线就是这么从绝对定位变成
    // "在流的相对定位"、然后飞到工作区中间的。
    expect(splitter).toContain(':where(.splitbar) {')
    expect(splitter).not.toMatch(/\n\.splitbar \{/)
    // 归位后 controls.css 里不许再有第二份缝
    expect(controls).not.toContain('.splitbar--col {')

    // 使用方都走原语（2026-11-03 起标记也在 `<Splitter/>` 里，别处不许再写类名；插件那份在插件的测试里）
    const pages = readCss('pages.css')
    expect(pages).not.toContain('.cwork__splitter::before') // 复合那份也改成共享的了
    expect(importCssAll()).not.toContain('.query-import__rowsplit')
  })

  it('那条竖分割线在流里：位置由布局给，不靠绝对定位 + 手算偏移', () => {
    // 绝对定位 + `left: panelWidth - 1` 的写法有两个雷：共享件权重把它盖掉、以及
    // 状态宽度与实际渲染宽度不一致时偏移跟着错。在流里（flex 子项 1px）两条雷都没有。
    expect(pagesCss).not.toMatch(/\.cwork__colsplit \{[^}]*position: absolute/)
    expect(pagesCss).not.toMatch(/\n\.cwork__colsplit \{/)
    const wizard = readFileSync(
      resolve(process.cwd(), 'src/features/modeling/CompositeDatasetWizard.tsx'),
      'utf8',
    )
    expect(wizard).not.toContain('left: panelWidth')
    expect(wizard).not.toContain('right: fieldsWidth')
    // 竖分割线在流里 → 走 `<Splitter axis="col">`（共享件给了宽度、光标、命中区）。
    // 左栏删掉之后只剩**一条**：右列「输出字段」那条（左栏那条随栏一起删了）
    // 注释里也会出现 `<Splitter/>`，所以只数真的开始标签（后面跟 axis）
    expect(wizard.match(/<Splitter\s+axis=/g)).toHaveLength(2) // 上下 + 左右
    expect(wizard).not.toMatch(/className=\{?`?[^}]*splitbar/)
  })

  it('「查看 SQL」弹窗：上下各离边界 60px、标题行 40px', () => {
    const box = pagesRules('.sqlpeek')
    expect(box).toContain('top: var(--overlay-panel-inset-y)')
    expect(box).toContain('bottom: var(--overlay-panel-inset-y)')
    expect(box).toContain('border-radius: var(--r-2xl)')
    expect(box).toContain('var(--shadow-lg)')
    const head = pagesBlock('.sqlpeek__head {')
    expect(head).toContain('height: 40px')
    // 代码区自己撑满，Monaco 需要有确定高度的宿主
    const body = pagesBlock('.sqlpeek__body {')
    expect(body).toContain('flex: 1')
    expect(body).toContain('min-height: 0')
  })

  it('列表弹窗与「查看 SQL」**同一个框**：同宽、同一档最长高度（同一个 token，不是各抄一遍）', () => {
    const tokens = readCss('tokens.css')
    const tokenBlock = tokens.slice(tokens.indexOf('--overlay-panel-w'))
    expect(tokenBlock).toContain('--overlay-panel-w: 640px;')
    expect(tokenBlock).toContain('--overlay-panel-inset-y: 60px;')

    // 宽度：写在一条把两个选择器列在一起的规则里（"同宽"是**结构**保证的）
    const shared = pagesRules('.sqlpeek')
    expect(shared).toContain('.flist')
    expect(shared).toContain('width: var(--overlay-panel-w)')

    // 列表弹窗：高度随内容 + 最长高度 = 父容器留白那一档（与代码弹窗同一档）。
    // 取**最后**一条 `.flist {`：共享几何那条规则里也写着 `.flist`（同宽是那么保证的）
    const tail = pagesCss.slice(pagesCss.lastIndexOf('\n.flist {'))
    const list = tail.slice(1, tail.indexOf('}') + 1)
    expect(list).toContain('height: auto')
    expect(list).toContain('max-height: 100%')
    const overlay = pagesBlock('.dlg-overlay {')
    expect(overlay).toContain('padding: var(--overlay-panel-inset-y) 0')
    // 居中靠**布局**（flex），不用 transform：transform 会把卡片提成合成层，
    // 非整数位移下文字不再对齐设备像素 → 糊（用户实测："这个弹窗很模糊啊"）
    expect(overlay).toContain('align-items: center')
    expect(overlay).toContain('justify-content: center')
    expect(list).not.toContain('transform')
  })

  it('列表弹窗的正文：提前留出滚动条的位置（内容变多时行宽不跳）', () => {
    const body = pagesBlock('.flist__body {')
    expect(body).toContain('overflow-y: auto')
    expect(body).toContain('scrollbar-gutter: stable')
  })

  it('浅色主题下也分得出层次：两侧是侧栏底色、工作区是白的、结构线用 default', () => {
    // 三块都白、分界线又是 12% 黑的时候，整页会糊成一片（用户实测反馈）
    expect(pagesBlock('.csrc {')).toContain('background: var(--bg-surface-secondary)')
    expect(pagesBlock('.cof {')).toContain('background: var(--bg-surface-secondary)')
    expect(pagesBlock('.cwork__mid {')).toContain('background: var(--bg-surface)')
    expect(pagesBlock('.cwork__output {')).toContain('background: var(--bg-surface)')
    // 结构性分界（页头、顶行、预览表格框）不用 subtle
    expect(pagesBlock('.phead {')).toContain('border-bottom: 1px solid var(--separator-default)')
    // 顶行已去掉：模式切换与动作收进中间那格的页头（同一套 .phead，`cwork__midhead` 只是它的别名）
    expect(pagesCss).not.toContain('.cwork__namebar {')
    // 配置页预览表与查询导入是**同一条规则**（用户要求"格式统一掉"；插件的报表预览表在插件样式里跟着同一套）
    const importAll = importCssAll()
    const rules = importAll.split('}')
    const shared = (needle: string) => rules.find((r) => r.includes(needle)) ?? ''
    for (const needle of [
      '.cwork__preview-table {',
      '.cwork__preview-table th,',
      '.cwork__preview-table th:last-child',
      '.cwork__preview-table tbody tr:nth-child(even)',
    ]) {
      const rule = shared(needle)
      expect(rule, `找不到 ${needle}`).not.toBe('')
      // 同一条规则里必须同时出现查询导入那张表的选择器
      expect(rule).toContain('.query-import__table')
    }
    // 旧的那张自成一体的包装不许再回来（它自己带边框，和另外两个弹窗不一样）
    // 只认规则本身，不认注释里的提及
    expect(pagesCss).not.toMatch(/\.composite-preview__table\s*[,{]/)
    // 右列表头贴在灰色面板上，sticky 底就该是同一个颜色（否则滚起来切出一条白带）
    expect(pagesBlock('.ofields th {')).toContain('background: var(--bg-surface-secondary)')
  })

  it('icon-only 按钮是方的；右列只读，字段名与来源都单行截断', () => {
    const controlsCss = readFileSync(
      resolve(process.cwd(), 'src/components/controls/Button.module.css'),
      'utf8',
    )
    const at = controlsCss.indexOf('\n.btn--icon {')
    expect(at, '找不到 .btn--icon').toBeGreaterThan(-1)
    const iconBtn = controlsCss.slice(at + 1, controlsCss.indexOf('}', at) + 1)
    expect(iconBtn).toContain('width: 28px') // 常规按钮那一档，不是小号
    expect(iconBtn).toContain('padding: 0')
    // 右列「输出字段」转只读：**没有勾选列**（勾选与改名都在卡片的字段列表上）
    expect(pagesCss).not.toContain('.ofields__check-col')
    const name = pagesBlock('.ofields__name {')
    expect(name).toContain('text-overflow: ellipsis')
  })

  it('模式的选中态是浅蓝底 + 蓝字（单一强调色）', () => {
    const on = pagesBlock('.cwork__mode--on {')
    expect(on).toContain('background: var(--accent-soft)')
    expect(on).toContain('color: var(--accent-primary)')
  })

  it('拖窄只截断不换行 + 拖拽期间禁选文字', () => {
    // 左列（数据源）最容易被拖窄：数据集名与别名都单行截断
    const name = pagesBlock('.csrc__group-name {')
    expect(name).toContain('white-space: nowrap')
    expect(name).toContain('text-overflow: ellipsis')
    // 右列（输出字段）同理
    const origin = pagesBlock('.ofields__origin {')
    expect(origin).toContain('overflow: hidden')
    expect(origin).toContain('text-overflow: ellipsis')

    // 拖拽中：整窗禁选 + 光标锁住（拖到边界后继续拖不会选中文案）
    const row = pagesBlock('.composite-import--drag-row,')
    expect(row).toContain('user-select: none')
    expect(row).toContain('cursor: row-resize')
    const col = pagesBlock('.composite-import--drag-col,')
    expect(col).toContain('user-select: none')
    expect(col).toContain('cursor: col-resize')
  })

  it('关闭 / 移除的 ✕ 一律红底红字（共享件 .iconbtn--danger，`docs/ENGINEERING.md` §5.3）', () => {
    // 2026-11-03 §10 B 档：`.iconbtn--danger` 归位到组件模块；三枚 legacy 关闭键留在全局
    // （它们的宿主不一定 import IconButton）。两处必须是同一配方。
    const danger = readFileSync(
      resolve(process.cwd(), 'src/components/controls/IconButton.module.css'),
      'utf8',
    )
    const i = danger.indexOf('.iconbtn--danger:hover:not(:disabled)')
    expect(i, '找不到"危险档"那条规则').toBeGreaterThan(-1)
    const rule = danger.slice(i, danger.indexOf('}', i) + 1)
    expect(rule).toContain('var(--error-soft-active)')
    expect(rule).toContain('var(--status-error)')

    // legacy 那几枚：留在 controls.css，且与上面同一套值（SQL 页签那枚随插件走）
    const controls = readCss('controls.css')
    for (const legacy of ['.modal__close:hover', '.fmt-editor__close:hover']) {
      expect(controls, `${legacy} 没留在控件的全局样式里`).toContain(legacy)
    }
    const legacyRule = controls.slice(controls.indexOf('.modal__close:hover'))
    expect(legacyRule.slice(0, legacyRule.indexOf('}'))).toContain('var(--error-soft-active)')

    // 模块里不再自己写一套红色 hover
    expect(readCss('pages.css')).not.toContain('.csrc__iconbtn')

    // 两档红色是 token 里的定义（不再散落硬编码 rgba）
    const tokens = readCss('tokens.css')
    expect(tokens).toContain('--error-soft:')
    expect(tokens).toContain('--error-soft-active:')
  })

  it('数据源下拉：行与搜索框都走 sm 档（24px，一屏能多看几个版本）', () => {
    const row = pagesBlock('.sel__pop--adder .sel__opt')
    expect(row).toContain('height: var(--control-h-sm)')
    const search = pagesBlock('.sel__pop--adder .sel__search')
    expect(search).toContain('height: var(--control-h-sm)')
  })

  it('Monaco 宿主（编辑器容器的直接子元素）自己有高度，不会缩成一条细缝', () => {
    // 用户实测："monaco editor 就只有这么小一条"。
    // 关键有两半，缺一不可：外层**必须是 flex 容器**，子元素那条 flex:1 才有意义。
    // （第一次只加了子元素那半条 → 没有任何效果，用户第二次实测仍然是一条缝。）
    const box = pagesBlock('.cwork__editor {')
    expect(box).toContain('display: flex')
    expect(box).toContain('flex-direction: column')
    const host = pagesBlock('.cwork__editor > *')
    expect(host).toContain('flex: 1')
    expect(host).toContain('min-height: 0')
  })

  it('弹窗贴齐窗口（30px 边距），不再是 1080×680 的小框', () => {
    // 用户实测反馈：复合数据集这个弹窗明显比查询导入小一圈，"啥也看不见"。
    // 三者必须共用同一条规则，否则以后改一处又会漂。
    //
    // 另外：这类弹窗的内容是**懒加载**的，`:has()` 在内容出现前匹配不到 —— 所以页面显式挂
    // `.modal--wizard`。少了它，打开时会先闪一个 1080×680 的空灰条再"跳"成全屏
    // （用户实测："先出现一个灰色的长缝，卡一会"）。
    const explicit = block('.modal--wizard,')
    expect(explicit).toContain('inset: 30px')
    expect(explicit).toContain('position: fixed')
    const rule = block('.modal:has(.query-import),')
    expect(rule).toContain('.modal:has(.composite-import)')
    expect(rule).toContain('position: fixed')
    expect(rule).toContain('inset: 30px')
    expect(rule).toContain('max-width: none')
    expect(rule).toContain('max-height: none')
  })

  it('工作区容器贴齐边界（不留白），与另外两个导入页同一组规则', () => {
    const content = block('.query-import__content,')
    expect(content).toContain('.composite-import__content')
    expect(content).toContain('padding: 0')
    expect(content).toContain('overflow: hidden')
    expect(importCss).toContain('.composite-import__content {')
  })
})

describe('新建数据集弹窗 · 分隔线', () => {
  it('标题/步骤条与工作区、工作区与底部操作栏各有一条细线', () => {
    expect(block('.wizard__steps {')).toContain('border-bottom: 1px solid')
    expect(block('.file-import-dialog__footer {')).toContain('border-top: 1px solid')
  })
})

describe('新建数据集弹窗 · 小控件保持原有圆角', () => {
  it('引擎/环境这类小控件仍是圆角，没有被一起改成直角', () => {
    expect(block('.query-import__field {')).toContain('border-radius: var(--r-md)')
  })

  it('没有针对按钮/输入框/下拉的"直角化"规则', () => {
    // 只允许"大面积布局容器"去掉圆角，控件层不该出现 border-radius: 0。
    for (const selector of ['.btn', '.modal-form__input', '.sel']) {
      const re = new RegExp(`${selector.replace('.', '\\.')}[^{]*\\{[^}]*border-radius:\\s*0`)
      expect(re.test(css), `${selector} 被改成直角了`).toBe(false)
    }
  })
})

/**
 * 关联画布 + 空态说明（同一轮用户实测反馈落地）。
 *
 * 同样是 CSS 断言：jsdom 不加载样式表，"画布有没有套一圈圆角卡片"、"空态说明是不是同一套"
 * 在组件测试里看不出来。
 */
// `pages.css` + 从它拆出去的模块样式（D 档：`jcanvas` 已归 `features/modeling/modeling.css`）
const pagesCss =
  readCss('pages.css') +
  readFileSync(resolve(process.cwd(), 'src/features/modeling/modeling.css'), 'utf8')
const controlsCss = readCss('controls.css')

describe('空态说明 · 用全站规范的那一条（.empty-hint）', () => {
  it('.empty-hint 与 .empty-state 同一套规范：水平居中 + 纵向落在可见区上三分之一', () => {
    const statesCss = readCss('states.css')
    const i = statesCss.indexOf('.empty-hint {')
    expect(i, '找不到 .empty-hint').toBeGreaterThan(-1)
    const rule = statesCss.slice(i, statesCss.indexOf('}', i) + 1)
    expect(rule).toContain('text-align: center')
    expect(rule).toContain('font-size: var(--text-body)')
    expect(rule).toContain('color: var(--text-tertiary)')
    // 位置：上三分之一（不是 50% 绝对居中，也不贴顶）——与 .empty-state 同一套规范；
    // 值按**最矮的那一块**（数据预览 ~170px）校准，8vh 在那么矮的块里会把句子压到中线以下
    expect(rule).toContain('padding: clamp(16px, 6vh, 72px)')
    expect(statesCss).toContain('padding: clamp(56px, 14vh, 160px)')
  })

  it('聚合页四处空态都用它，不再各写一份字号/颜色/位置', () => {
    for (const selector of ['.cof__empty', '.cjoin__hint', '.csrc__empty']) {
      expect(pagesCss, `${selector} 又被单独写了一份`).not.toContain(selector)
    }
    const sources = [
      'src/features/modeling/CompositeDatasetWizard.tsx',
      'src/features/modeling/CompositeJoinPanel.tsx',
      'src/features/modeling/CompositeOutputFieldsPanel.tsx',
    ]
    for (const file of sources) {
      const text = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(text, `${file} 里还有 preview-empty/cof__empty/csrc__empty/cjoin__hint`).not.toMatch(
        /className="(preview-empty|cof__empty|csrc__empty|cjoin__hint)"/,
      )
    }
    expect(
      readFileSync(resolve(process.cwd(), 'src/features/modeling/CompositeJoinPanel.tsx'), 'utf8'),
    ).toContain('className="empty-hint"')
  })
})

describe('关联画布 · 铺在分割区里、拖动不选中文字', () => {
  it('画布自己不套卡片：没有描边、没有圆角', () => {
    const rest = pagesCss.slice(pagesCss.indexOf('.jcanvas {'))
    const rule = rest.slice(0, rest.indexOf('}') + 1)
    expect(rule).not.toContain('border-radius')
    expect(rule).not.toContain('border:')
  })

  it('去重开关的按下态是浅蓝底 + 蓝字（单一强调色，不加边框不加粗）', () => {
    const at = pagesCss.indexOf('.cwork__distinct--on,')
    expect(at, '找不到去重开关的按下态').toBeGreaterThan(-1)
    const on = pagesCss.slice(at, pagesCss.indexOf('}', at) + 1)
    expect(on).toContain('background: var(--accent-soft)')
    expect(on).toContain('color: var(--accent-primary)')
    // 它与左上角那三枚是同一套共享按钮（自己不发明一套），所以不需要额外的尺寸/间距规则
    expect(pagesCss).not.toContain('.cwork__distinct {')
  })

  it('画布上禁选文字；拖动时整窗禁选（复用拖动条那套锁）', () => {
    const rest = pagesCss.slice(pagesCss.indexOf('.jcanvas {'))
    expect(rest.slice(0, rest.indexOf('}') + 1)).toContain('user-select: none')
    expect(controlsCss).toContain('body.is-dragging-canvas')
    expect(controlsCss.slice(controlsCss.indexOf('body.is-dragging-canvas'))).toContain(
      'user-select: none',
    )
  })

  it('卡片分层：每张同一层，**最近动过的那张**抬到最上层（用户："操作谁、点击谁、哪个卡片就该在顶层"）', () => {
    const pagesBlock = (selector: string) => {
      const i = pagesCss.indexOf(selector)
      expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
      return pagesCss.slice(i, pagesCss.indexOf('}', i) + 1)
    }
    const node = pagesBlock('.jcanvas__node {')
    expect(node).toContain('position: absolute')
    expect(node).toContain('z-index: 1')

    const active = pagesBlock('.jcanvas__node--active {')
    expect(Number(active.replace(/[^0-9]/g, ''))).toBeGreaterThan(1)
    // **不认 hover**（用户："hover 上去就到顶层有点变的太频繁了"）：只有真的动了它才抬层
    expect(pagesCss).not.toContain('.jcanvas__node:hover')
    // 线上那枚胶囊在卡片之上、被抬起的卡片之下
    expect(pagesBlock('.jcanvas__pill {')).toContain('z-index: 2')
  })

  it('滚动的区域**看得见滚动条**：全站那条是"光标进可滚区域就显拇指"，模块不再各写一份', () => {
    // 卡片展开后的字段列表：有高度上限 + 自己滚（列多的时候就是它在滚）
    const at = pagesCss.indexOf('.cjoin__cols-list {')
    expect(at, '找不到字段列表').toBeGreaterThan(-1)
    const list = pagesCss.slice(at, pagesCss.indexOf('}', at) + 1)
    expect(list).toContain('max-height')
    expect(list).toContain('overflow: auto')
    // 用户："卡片展开字段后怎么没有展示滚动条，不知道滚到哪了啊"——全站那条原来是
    // "只有光标压在 5px 宽的拇指上才显色"，等于看不见；现在光标进到可滚区域就显拇指。
    const tokens = readCss('tokens.css')
    const hoverAt = tokens.indexOf('*:hover::-webkit-scrollbar-thumb {')
    expect(hoverAt, '找不到"光标进可滚区域就显拇指"那条').toBeGreaterThan(-1)
    expect(tokens.slice(hoverAt, tokens.indexOf('}', hoverAt) + 1)).toContain(
      'background: var(--scrollbar-thumb)',
    )
    // 静止时仍然是透明的（不许留一条常驻轨道）
    const rest = tokens.slice(tokens.indexOf('::-webkit-scrollbar-thumb {'))
    expect(rest.slice(0, rest.indexOf('}') + 1)).toContain('background: transparent')
    // 画布那枚提示框原来自己补过一条模块级的，已经删掉（全站那条现在够了）
    expect(pagesCss).not.toContain('.jcanvas__alert-tip::-webkit-scrollbar-thumb')
  })

  it('缩放是布局期的 zoom（transform 拉伸会把文字糊掉），平移留在没被 zoom 的外层', () => {
    expect(pagesCss).toContain('.jcanvas__pan {')
    // 缩放那层不再写 transform-origin/will-change（那是 transform 拉伸那条路的补丁）
    const rest = pagesCss.slice(pagesCss.indexOf('.jcanvas__layer {'))
    const rule = rest.slice(0, rest.indexOf('}') + 1)
    expect(rule).not.toContain('transform-origin')
    expect(rule).not.toContain('will-change')
  })
})

describe('输出字段表 · 只读那一列（用户："去掉勾选与改名"）', () => {
  it('「字段名」就是一格文字：表头不再为输入框让位（两边都是 td 自己的 8px）', () => {
    const i = pagesCss.indexOf('.ofields th.ofields__name-col {')
    expect(i, '找不到字段名表头').toBeGreaterThan(-1)
    const rule = pagesCss.slice(i, pagesCss.indexOf('}', i) + 1)
    // 原来这里有个 `padding-left: calc(--sp-2 * 2 + 1px)`：那是为了对齐**输入框里的文字**，
    // 现在这一列没有输入框了，多缩进 9px 反而与下面的文字错开。
    expect(rule).not.toContain('padding-left')
  })

  it('没有勾选列、也没有输入框：勾选与改名只在卡片的字段列表上', () => {
    expect(pagesCss).not.toContain('.ofields__check-col')
    expect(pagesCss).not.toContain('.ofields__row--off')
    // 输入框那几档（hover / focus 描边）也不该留着
    expect(pagesCss).not.toContain('.ofields__name:focus')
  })
})
