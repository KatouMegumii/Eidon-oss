import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 侧栏 / 主视区 / 「新会话」按钮照 DSH（用户 2026-10-20）。
 *
 * 这些值都是从 DSH 安装包里的 `dsh-client-ui-sidebar` 与 theme token 抄下来的：
 *   sidebar fill #f9fafb、bg-base #fff、border-l3 0.5px；
 *   新会话 38px / radius 12 / 14 500 / elevated fill。
 */
const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
const layout = readFileSync(resolve(process.cwd(), 'src/styles/layout.css'), 'utf8')

function block(css: string, selector: string): string {
  const i = css.indexOf(`\n${selector}`)
  expect(i, `找不到规则：${selector}`).toBeGreaterThan(-1)
  return css.slice(i + 1, css.indexOf('}', i) + 1)
}

describe('侧栏照 DSH', () => {
  it('侧栏 / 主视区 / 导航选中态的色值', () => {
    expect(tokens).toContain('--bg-sidebar: #f9fafb')
    expect(tokens).toContain('--bg-content: #ffffff')
    // 侧栏行 hover 与选中同一套：浅蓝渐变底 + 强调蓝字
    // （用户 2026-10-20："其他 hover 上去就是选中的样式，还是蓝底蓝字"）。
    expect(tokens).toContain(
      '--sidebar-item-bg: linear-gradient(90deg, var(--accent-soft-active), var(--accent-soft))',
    )
    expect(tokens).toContain('--sidebar-item-fg: var(--accent-primary)')
    // 新会话按钮的 0.5px 边（DSH 的 border-l3）。
    expect(tokens).toContain('--button-elevated-border: rgba(0, 0, 0, 0.12)')
    expect(tokens).toContain('--button-elevated-border: rgba(255, 255, 255, 0.16)')
    // 新会话 hover 变**深**（DSH 的 button-floating-hover）。
    expect(tokens).toContain('--button-elevated-hover: #f1f3f5')
    expect(tokens).toContain('--button-elevated-hover: #353638')
    // 深色：sidebar #1b1b1c / main #151517
    expect(tokens).toContain('--bg-sidebar: #1b1b1c')
    expect(tokens).toContain('--bg-content: #151517')
  })

  it('品牌字：Eidon 18px / 见微 16px', () => {
    expect(block(layout, '.ws-sidebar__brand-word {')).toContain('font-size: 18px')
    expect(block(layout, '.ws-sidebar__brand-word-cn {')).toContain('font-size: 16px')
  })

  it('新会话到上分割线 / 到主页图标文字各 12px（按视觉内容，不算 hover 框）', () => {
    const nav = block(layout, '.ws-sidebar__nav {')
    // 2026-11-05：分割线去掉，改成"品牌行 → 按钮"与"按钮 → 项目"都是 12px。
    expect(nav).toContain('margin-top: var(--sp-5)')
    expect(nav).toContain('padding-top: 0')
    const btn = block(layout, '.ws-sidebar__new-chat {')
    // 2026-11-05：左右不再各缩 2px —— 它的边要和下面账号行、项目行完全一致（12/268）。
    expect(btn).toContain('margin: 0')
  })

  it('分割线通栏；页脚到分割线 / 应用底各 12px', () => {
    const line = block(layout, '.ws-sidebar__resources::before {')
    expect(line).toContain('left: calc(-1 * var(--sp-3))')
    expect(line).toContain('right: calc(-1 * var(--sp-3))')
    // 2026-11-05：页脚上方那条线去掉，改为「账号框 → 应用底 = 12」作基准。
    expect(block(layout, '.ws-sidebar__footer {')).toContain('padding: 0 0 var(--sp-3)')
    expect(block(layout, '.ws-sidebar__stage {')).toContain('padding: 6px 12px 0')
  })

  it('「新会话」按钮：CTA 档 36（DSH 是 38）/ 12 圆角（--r-md）/ 0.5px 细边 / 浮起底', () => {
    const btn = block(layout, '.ws-sidebar__new-chat {')
    expect(btn).toContain('height: var(--control-h-cta)')
    expect(btn).toContain('border-radius: var(--r-md)')
    // DSH 的 border-l3：浅 12% 黑 / 深 16% 白（之前用 --separator-subtle，深色下看不见）。
    expect(btn).toContain('border: 0.5px solid var(--button-elevated-border)')
    expect(btn).toContain('background: var(--bg-button-elevated)')
    expect(btn).toContain('font-size: var(--text-body)')
  })

  it('导航行：32px / 12px 圆角（DSH 的 panelRow 档）/ 14px / 半透明 tint 选中；与「新会话」同宽', () => {
    const item = block(layout, '.ws-nav-item {')
    expect(item).toContain('height: var(--row-h-md)')
    expect(item).toContain('border-radius: var(--r-md)')
    expect(item).toContain('font-size: var(--text-body)')
    // DSH 的 `.panelRow { margin: 0 2px }`：两边各内缩 2px，才和新会话按钮同宽。
    expect(item).toContain('margin: 0 2px')
    // hover = 中性灰底（可选中项），蓝底蓝字只属于 `--active`
    expect(block(layout, '.ws-nav-item:hover {')).toContain('background: var(--bg-neutral-fill)')
    expect(block(layout, '.ws-nav-item--active {')).toContain('background: var(--sidebar-item-bg)')
    // 选中 = 蓝底 + 蓝字
    expect(block(layout, '.ws-nav-item--active {')).toContain('color: var(--sidebar-item-fg)')
    const btn = block(layout, '.ws-sidebar__new-chat {')
    // 2026-11-05：左右不再各缩 2px —— 它的边要和下面账号行、项目行完全一致（12/268）。
    expect(btn).toContain('margin: 0')
    // 2026-11-05：不再留那 4px —— 与新会话 / 账号行同宽（12/268）。
    expect(btn).toContain('width: 100%')
    // hover 变深，不再是 --bg-hover（那是变浅）。
    expect(block(layout, '.ws-sidebar__new-chat:hover {')).toContain(
      'background: var(--button-elevated-hover)',
    )
  })

  it('项目树 / 导航行：hover 灰底，选中态才是蓝底蓝字', () => {
    // 用户 2026-10-21："有选中态的，hover 灰底，不改色，选中蓝底蓝字"
    for (const sel of ['.ws-tree-page-row:hover {', '.ws-nav-item:hover {']) {
      const body = block(layout, sel)
      expect(body, sel).toContain('background: var(--bg-neutral-fill)')
      expect(body, sel).not.toContain('color:')
    }
    // 图标必须跟着文字一起变强调色（用户 2026-11-06 报过："为啥 icon 没变蓝"）——
    // 文件夹与行内按钮原来写死 tertiary，不继承行的 color。
    const iconRule = block(layout, '.ws-tree-project-row:hover .ws-tree-folder {')
    expect(iconRule).toContain('color: var(--accent-primary)')
    // 行内两个按钮：行 hover 只负责"现身"（宽度/透明度），**不许改颜色**；
    // 变色只发生在按钮自身 hover（用户 2026-11-06）。
    const reveal = block(layout, '.ws-tree-project-row:hover .ws-tree-row-btn {')
    expect(reveal).toContain('opacity: 1')
    expect(reveal).not.toContain('color:')
    expect(block(layout, '.ws-tree-row-btn:hover {')).toContain('color: var(--accent-primary)')
    // 项目行没有选中态（主页迁到工作区），按**动作行**给 hover：浅蓝底 + 强调色
    const projRow = block(layout, '.ws-tree-project-row:hover {')
    expect(projRow).toContain('background: var(--accent-soft-hover)')
    expect(projRow).toContain('color: var(--accent-primary)')
    // 「显示更多」是**动作行**（没有选中态）→ hover 蓝底蓝字
    const more = block(layout, '.ws-tree-more-row:hover {')
    expect(more).toContain('background: var(--sidebar-item-bg)')
    expect(more).toMatch(/color:\s*var\(--sidebar-item-fg\)/)
    // 选中态：蓝底 + 蓝字（只给导航行）
    const active = block(layout, '.ws-nav-item--active {')
    expect(active).toContain('background: var(--sidebar-item-bg)')
    expect(active).toContain('color: var(--sidebar-item-fg)')
    // 2026-11-06：项目主页要迁到工作区，项目行**不再有选中态**，整行点 = 收起/展开；
    // 文件夹图标也不再是独立按钮（没有自己的 hover）。
    expect(layout).not.toContain('.ws-tree-project-row--active')
    expect(layout).not.toContain('.ws-tree-chevron:hover')
    expect(layout).not.toContain('.ws-tree-project-row:hover .ws-tree-chevron')
  })

  it('会话行也有选中态（当前打开的会话 = 蓝底蓝字）', () => {
    const active = block(layout, '.ws-tree-session-row.ws-tree-page-row--active {')
    expect(active).toContain('background: var(--sidebar-item-bg)')
    expect(active).toContain('color: var(--sidebar-item-fg)')
  })
})

describe('「更多」菜单与全仓下拉同一档（用户 2026-11-06）', () => {
  it('面板与行指标照 `.topbar-menu` 那一档，别自成小一号', () => {
    const panel = block(layout, '.ws-proj-menu {')
    expect(panel).toContain('min-width: 200px')
    expect(panel).toContain('padding: var(--sp-1)')
    expect(panel).toContain('border-radius: var(--r-md)')
    expect(panel).toContain('box-shadow: var(--shadow-md)')
    // 位置与层级归 Menu 的定位层，面板自己不许写 fixed
    expect(panel).not.toContain('position: fixed')

    const item = block(layout, '.ws-proj-menu__item {')
    expect(item).toContain('font-size: var(--text-body)')
    expect(item).toContain('padding: var(--sp-2) var(--sp-3)')
    expect(item).toContain('border-radius: var(--r-sm)')
  })
})

describe('侧栏行的文字色（用户 2026-11-06）', () => {
  it('项目行 / 对话行都是主文字色，只有**归档的对话**灰一档', () => {
    // 用户："所有侧边栏的项目、会话字体都改成黑色，但是归档用灰色"
    expect(block(layout, '.ws-tree-project-row {')).toContain('color: var(--text-primary)')
    expect(block(layout, '.ws-tree-session-row {')).toContain('color: var(--text-primary)')
    expect(block(layout, ".ws-tree-session-row[data-archived='true'] {")).toContain(
      'color: var(--text-secondary)',
    )
    // 当前打开的那一段仍然是蓝底蓝字：归档那条规则必须写在 --active **之前**
    const archivedAt = layout.indexOf(".ws-tree-session-row[data-archived='true'] {")
    const activeAt = layout.indexOf('.ws-tree-session-row.ws-tree-page-row--active {')
    expect(archivedAt).toBeGreaterThan(-1)
    expect(activeAt).toBeGreaterThan(archivedAt)
  })
})

describe('侧栏文字统一一档（用户 2026-11-06）', () => {
  /**
   * 用户原话："下面的账号用黑色字体，不用灰色，然后所有的字体，跟图 2 的这个项目一样大"。
   *
   * 「项目」标题是 `--text-body`。侧栏里其它文字（项目名、会话名、时间、分组标题、空态、
   * 「展开其余」、三块快捷卡的标签）都收到同一档 —— 层级靠**颜色**表达，不靠字号忽大忽小。
   * 有意保留小一号的只有两处**记号**，不是文字：头像里的首字母、品牌 lockup。
   */
  it('「项目」标题与侧栏内容文字同为 --text-body', () => {
    const reference = block(layout, '.ws-sidebar__project-title {')
    expect(reference).toContain('font-size: var(--text-body)')

    for (const sel of [
      '.ws-tree-group {',
      '.ws-sidebar__empty {',
      '.ws-tree-more-row {',
      '.ws-sidebar__resource {',
      '.ws-sidebar__user {',
    ]) {
      expect(block(layout, sel), `${sel} 应与「项目」同档`).toContain('font-size: var(--text-body)')
    }

    // 时间保持小一号：标题是内容、时间是附注（用户 2026-11-06 点名"突然变这么大"）
    expect(block(layout, '.ws-tree-session-time {')).toContain('font-size: var(--text-caption)')

    // 这两条**继承**行上的字号，不许自己写成更小的一档
    for (const sel of ['.ws-project-name {', '.ws-tree-page-label {']) {
      const rule = block(layout, sel)
      expect(rule, `${sel} 不该自己缩一号`).not.toContain('font-size: var(--text-caption)')
      expect(rule).not.toContain('font-size: var(--text-2xs)')
    }
  })

  it('项目行与会话行**右侧都不留内边距**：行末 ⋯ 要和标题行的 ⋯ 同一条竖线', () => {
    // 项目行 2026-11-05 定的规矩；会话行 2026-11-06 才跟上（用户："这俩地方的 icon
    // 布局不一样、没垂直对齐；按项目那个来"）。会话行原来继承页面行的 12px，整组图标左移一格。
    expect(block(layout, '.ws-tree-project-row {')).toContain('padding: 0 0 0 var(--sp-1)')
    const session = block(layout, '.ws-tree-session-row {')
    expect(session).toContain('padding-right: 0')
  })

  it('产物栏的头**复用顶栏**：不许自己写高度 / 底线 / 字号', () => {
    // 用户 2026-11-06："对歪了，字体、icon 大小也不一样……有没有更 sync 的方式"。
    // 手写一套必然漂：那一版头高 49（顶栏 48）、标题 13px（顶栏 16px）、图标钮 24（顶栏 32）。
    // 现在头就是 `.ws-topbar`，这里钉住"别再长出自己的度量"。
    const head = block(layout, '.ws-artifacts__head {')
    expect(head, '高度归 .ws-topbar').not.toContain('height:')
    expect(head, '那条 context 线归 .ws-topbar').not.toContain('border-bottom')
    expect(head, '底色归 .ws-topbar').not.toContain('background')
    // 标题与 `.ws-topbar__context` 同一档
    expect(block(layout, '.ws-artifacts__title {')).toContain('font-size: var(--text-card)')
  })

  it('行文字上提 1px：中文墨迹中心比 line-box 低 ~0.75px，不提就"偏下"', () => {
    // 用户 2026-11-06："怎么感觉这个字不是居中的？感觉有点偏下了"。
    // 量过（2x 截图取字形墨迹）：14px 的 PingFang 墨迹中心比行中心低 0.75px，
    // 而图标是几何居中 —— 同一行里字就看着比图标低。这两处行文字整体上提 1px 拉平。
    const rule = block(
      layout,
      '.ws-tree-session-row .ws-tree-page-label,\n.ws-tree-project-row .ws-project-name {',
    )
    expect(rule).toContain('position: relative')
    expect(rule).toContain('top: -1px')
  })

  it('账号行是主文字色（不是次级灰）', () => {
    const user = block(layout, '.ws-sidebar__user {')
    expect(user).toContain('color: var(--text-primary)')
    expect(user).not.toContain('color: var(--text-secondary)')
  })
})

describe('三块快捷卡（数据集 / 任务中心 / 模板）', () => {
  /**
   * 用户 2026-11-06："这仨 button 能改成这样的吗？文字也改成黑色，icon 就灰色，
   * 然后选中的 hover 样式一样，都是蓝的"。
   */
  it('常态：文字主文字色、图标自己一档灰（图标有自己的颜色槽，不靠 `svg {}`）', () => {
    const tile = block(layout, '.ws-sidebar__resource {')
    expect(tile).toContain('color: var(--text-primary)')
    expect(tile).not.toContain('color: var(--text-secondary)')

    const icon = block(layout, '.ws-sidebar__resource-icon {')
    expect(icon).toContain('color: var(--text-tertiary)')
  })

  it('三块卡的字重 = 项目名的字重（用户 2026-11-10："都加粗，跟侧边栏具体项目名的那个一样"）', () => {
    // 基准是侧栏里具体项目名那一行（`.ws-project-name`），不是这里另挑一个数
    const name = block(layout, '.ws-project-name {')
    expect(name).toContain('font-weight: var(--font-weight-medium)')
    expect(block(layout, '.ws-sidebar__resource {')).toContain(
      'font-weight: var(--font-weight-medium)',
    )
  })

  /**
   * 用户 2026-11-18："这里的 hover，应该是灰色那个才对啊，因为有选中态，然后选中态的
   * 蓝色边框，去掉"。所以 hover 必须**不含蓝**（灰底、不换字色、不换图标色），
   * 蓝只属于 `--active`，而且选中态也不再描蓝边。
   */
  it('hover 是灰底，不是蓝的（蓝留给选中态）', () => {
    const hover = block(layout, '.ws-sidebar__resource:hover {')
    expect(hover).toContain('background: var(--row-hover)')
    expect(hover).not.toContain('accent')
    expect(hover).not.toContain('color:')

    // hover 不该顺带把图标染蓝
    expect(layout).not.toContain('.ws-sidebar__resource:hover .ws-sidebar__resource-icon')
  })

  it('选中态：浅蓝底 + 蓝字 + 蓝图标，但**没有**蓝色边框', () => {
    const active = block(
      layout,
      `.ws-sidebar__resource--active,
.ws-sidebar__resource--active:hover {`,
    )
    expect(active).toContain('background: var(--accent-soft)')
    expect(active).toContain('color: var(--accent-primary)')
    expect(active).not.toContain('border-color')

    expect(block(layout, '.ws-sidebar__resource--active .ws-sidebar__resource-icon {')).toContain(
      'color: var(--accent-primary)',
    )
  })
})

describe('项目树空态对齐', () => {
  it('「暂无对话」的左缘与会话标题同一条线（同一个 calc）', () => {
    // 用户 2026-11-17："为什么这个不跟前面一样对齐到文字嘞" ——
    // 会话行靠 padding-left 把标题推到图标那一列之后，空态必须用同一个算式。
    const row = block(layout, '.ws-tree-page-row {')
    expect(row).toContain(
      'padding: 0 var(--sp-3) 0 calc(var(--sp-1) + var(--control-h-sm) + var(--sp-2))',
    )
    const empty = block(layout, '.ws-tree-pages .ws-sidebar__empty {')
    expect(empty).toContain('padding-left: calc(var(--sp-1) + var(--control-h-sm) + var(--sp-2))')
  })
})
