import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 画布的几条**视觉不变量**（设计稿那套），用 CSS 断言钉住。
 *
 * 为什么用 CSS 断言：jsdom 不加载样式表，"有没有那条线 / 8 个把手的位置规则在不在"
 * 在组件测试里看不见。工作台外壳的样式不变量在 `dashboardBuilder.test.ts` 里。
 */
const css = readFileSync(resolve(process.cwd(), 'src/products/canvas/dashboardBuilder.css'), 'utf8')
const legacy = readFileSync(resolve(process.cwd(), 'src/styles/pages.css'), 'utf8')

/** 取一条规则的整块；只认**行首**的选择器。注释去掉 —— 规则块的注释会解释被删掉的声明。 */
function block(selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1).replace(/\/\*[\s\S]*?\*\//g, '')
}

describe('画布（设计稿那套）', () => {
  it('两段式的落位：`data-settle` 那一程让 `.canvas` 与 `.paper-frame` 的 transform 一起过渡', () => {
    /* 2026-11-16 用户："画布还是向内缩一下"。根因之一就是这里：`useViewportScale`
       会挂 `data-settle`，但 CSS 里根本没有这条规则 —— 属性没人读，最后一帧仍是硬跳。 */
    const rule = block(".dash .stage-viewport[data-settle='true'] .canvas,")
    expect(rule).toContain(".dash .stage-viewport[data-settle='true'] .paper-frame")
    expect(rule).toContain('transition: transform var(--dur-160)')
  })

  it('画布是固定尺寸的一页：scale 缩放 + 轻投影；视口是**一层变换**（不滚动）', () => {
    const canvas = block('.dash .canvas {')
    expect(canvas).toContain('transform-origin:top left')
    expect(canvas).toContain('box-shadow')
    // J（2026-10-13）：视口不再是滚动容器 —— 平移是 `.paper-frame` 的内联 translate，
    // 所以这里 `overflow:hidden`（没有滚动条、也没有滚动范围）。
    expect(block('.dash .stage-viewport {')).toContain('overflow:hidden')
    // `.paper-host` 只是盖住编辑视图的一层：320px 余量 / min-width / flex 居中那一套都不留
    // （滚动模型才需要"先给容器留出可滚的余地"）。
    const host = block('.dash .paper-host {')
    expect(host).not.toContain('min-width')
    expect(host).not.toContain('min-height')
    expect(host).not.toContain('display:flex')
    expect(host).not.toContain('padding')
    // 页面本体由 translate 摆放，不再靠 `margin:auto` 居中
    const frame = block('.dash .paper-frame {')
    expect(frame).toContain('position:absolute')
    expect(frame).not.toContain('margin:auto')
    // 320px 余量那条 calc 一条都不留（注释里提到它不算 —— 先去掉注释再查）
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toContain('calc(100% + 640px)')
  })

  it('视口与 host 各自只有一处规则，且视口从 0 起（副本会静默吃掉前面的同权重规则）', () => {
    // 画布上沿那条 meta 条 2026-10-13 整条去掉了 → 视口从 0 起。
    // 原来文件后半段还留着一份 `inset:35px 0 0` 的副本（同权重、后写）把这次改动整个吃掉了：
    // 画布顶上白留 35px，用户参考线也就够不到编辑视图的上沿。
    expect(block('.dash .stage-viewport {')).toContain('inset:0')
    for (const sel of ['.dash .stage-viewport {', '.dash .paper-host {']) {
      const count = css.split(`\n${sel}`).length - 1
      expect(count, `${sel} 同一份规则只留一处`).toBe(1)
    }
  })

  it('网格：点阵 / 线阵两套，尺寸走 --grid-size；网格布局改成列带 + 行线', () => {
    expect(block('.dash .canvas.free-grid .grid-overlay {')).toContain('radial-gradient')
    expect(block('.dash .canvas.line-grid .grid-overlay {')).toContain('linear-gradient')
    expect(block('.dash .canvas.free-grid .grid-overlay {')).toContain('var(--grid-size')
    expect(block('.dash .column {')).toContain('border-left')
    expect(block('.dash .row-lines {')).toContain('linear-gradient')
  })

  it('预览模式：工具栏那一行收成 0（不能只 display:none 留着 46px 空带）', () => {
    // 用户 2026-10-10："这个预览界面，怎么上面空这么多嘞？" —— 根因是网格轨道还写着 46px
    const page = block('.dash-page {')
    expect(page).toContain('grid-template-rows: 46px minmax(0, 1fr) 34px')
    const preview = block('.dash-page.preview-mode {')
    expect(preview).toContain('grid-template-rows: 0 minmax(0, 1fr) 34px')
    // 预览时画布上留白收窄那条断言删了：J（2026-10-13）起页面位置由 `pan` 精确算出来，
    // `.paper-host` 不再有内边距（那条 `padding-top:19px` 已成死规则，一并删掉）。
  })

  it('标尺、参考线、框选、多选外框都在', () => {
    expect(block('.dash .ruler-x {')).toContain('--ruler-step')
    expect(block('.dash .ruler-y span {')).toContain('writing-mode')
    expect(block('.dash .guide {')).toContain('var(--canvas-guide)') // 设计稿的粉色参考线
    expect(block('.dash .marquee {')).toContain('var(--blue)')
    expect(block('.dash .multi-bounds {')).toContain('dashed')
  })

  it('用户参考线：**虚线**、画在 paper-host 这一层（横跨整个编辑视图），与智能参考线是两套', () => {
    // 智能参考线：拖组件时闪一下的对齐提示，不可点
    expect(block('.dash .guide {')).toContain('pointer-events:none')
    // 用户参考线：强调色**虚线**（不是实线）——用户 2026-10-13 要的就是这种
    expect(block('.dash .user-guide.vertical {')).toContain('var(--blue)')
    expect(block('.dash .user-guide.vertical {')).toContain('repeating-linear-gradient')
    expect(block('.dash .user-guide.horizontal {')).toContain('var(--blue)')
    expect(block('.dash .user-guide.horizontal {')).toContain('repeating-linear-gradient')
    // 横跨**整个编辑视图**（不是止步于画布矩形）：纵线撑满 host 的上下、横线撑满左右；
    // 线画在缩放层外面，所以它不跟缩放缩（任何档位都是 1px）
    expect(block('.dash .user-guide.vertical {')).toContain('top:0;bottom:0')
    expect(block('.dash .user-guide.vertical {')).toContain('cursor:col-resize')
    expect(block('.dash .user-guide.horizontal {')).toContain('left:0;right:0')
    expect(block('.dash .user-guide.horizontal {')).toContain('cursor:row-resize')
    // 1px 的线不好抓：命中区是伪元素（不占布局、不改画出来的粗细）
    expect(block('.dash .user-guide.vertical::before {')).toContain('left:-4px')
    expect(block('.dash .user-guide.horizontal::before {')).toContain('top:-4px')
    // 位置标签只在拖动时出现（少写文字），常驻样式里没有它
    expect(block('.dash .user-guide-label {')).toContain('pointer-events:none')
  })

  it('画布右键菜单：面板的盒模型声明在 ≥3 个类里（否则被设计稿那条 `.dash .dropdown` 压住）', () => {
    // 2026-10-13 的坑：`.dash .dropdown`（2 个类，含 padding:6px;min-width:195px）写在文件后面，
    // 同权重时后写的赢 —— 面板自己的 padding/min-width 必须用 3 个类才生效。
    const panel = block('.dash .canvas-menu.context-menu {')
    for (const d of ['padding', 'min-width', 'display', 'gap']) expect(panel).toContain(d)
    // 子菜单悬停向右展开；右边放不下翻到左边。
    // 2026-11-10 起这套规则**两个落点共用**（右键菜单 + 工具栏「网格步长」），所以从 `.canvas-menu`
    // 解绑成 `.dash .dropdown.context-submenu`（三个类：少了就被文件后面那份 `.dash .dropdown` 压掉，
    // 实测圆角 8、内边距 6）。
    const sub = block('.dash .dropdown.context-submenu {')
    expect(sub).toContain('position:absolute')
    expect(sub).toContain('left:100%')
    expect(block('.dash .dropdown.context-submenu--left {')).toContain('right:100%')
    // 没实现的条目**画出来但是灰的**（不是隐藏）—— 这条规则是**两个下拉共用**的
    // （画布右键菜单 + 工具栏「新增」），所以它不再挂在 `.canvas-menu` 之下（2026-10-13）
    expect(block('.dash .menu-item:disabled {')).toContain('color:var(--text-disabled)')
    expect(block('.dash .menu-item:disabled:hover {')).toContain('background:transparent')
  })

  it('组件 = 卡片 + 选中描边 + 名称牌 + 尺寸牌；8 个方向的把手各有一条规定', () => {
    expect(block('.dash .node-content {')).toContain('border-radius:var(--r-sm)')
    expect(block('.dash .node.selected:after {')).toContain('var(--blue)')
    expect(block('.dash .node.selected .node-label {')).toContain('display:flex')
    expect(block('.dash .node.selected:not(.locked) .size-label {')).toContain('display:block')
    for (const dir of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
      expect(css).toContain(`.dash .resize-handle[data-dir=${dir}]`)
    }
  })

  it('旧的槽位画布（.pcanvas*）整套退场了', () => {
    for (const gone of ['.pcanvas', 'pcanvas__', 'peditor__']) {
      expect(legacy, `pages.css 里不该再有 ${gone}`).not.toContain(gone)
    }
  })
})
