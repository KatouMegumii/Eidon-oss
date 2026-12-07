import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 控件高度契约（用户 2026-10-22："控件高度 9 档 → 4 档（24/28/32/36）"）。
 *
 * 取值来源：2026-10 token 收口时的决定 —— 边缘档并档：
 * 20→24、22→24、26→28、30→32、34→36。四档落在 `tokens.css`：
 * `--control-h-sm/md/lg/cta`。
 *
 * 这个文件钉两件事：
 * 1. 基座控件（按钮 / 图标钮 / 下拉）真的引用 token，而不是各自又写回裸数字；
 * 2. 全仓（`.dash` 设计稿除外）的 `height` 只剩下面那份**具名例外**。
 *    例外不是"忘了改"，是**行高 / 装饰件**：列表行、树行、导航行、徽章、开关轨道、
 *    图标底块、骨架屏 —— 它们的尺寸由各自那套几何决定（列表行 32–40、导航 30–34），
 *    不归控件梯子管。`.dash` 是设计稿 1:1 移植，整份豁免。
 */
/** [标签, 路径]：标签用于 ALLOWED 与错误信息；路径含 D 档拆出去的 feature 样式表。 */
const FILES: [string, string[]][] = [
  ['layout.css', ['src/styles/layout.css']],
  ['controls.css', ['src/styles/controls.css']],
  ['modals.css', ['src/styles/modals.css']],
  ['pages.css', ['src/styles/pages.css']],
  // D 档：`import.css` 拆成"共用部分 + 功能部分"，label 仍叫 import.css（断言按语义写）
  ['import.css', ['src/styles/import.css', 'src/features/import/import.css']],
  ['ai-chat.css', ['src/products/agent/ai-chat.css']],
  // 轨迹整份是设计稿 `trajectory-c.html` 的 1:1 移植，行高/按钮高照 DSH 的档位（20/22）。
  ['trajectory.css', ['src/products/agent/trajectory.css']],
  ['states.css', ['src/styles/states.css']],
  ['settings.css', ['src/features/settings/settings.css']],
  ['datasets.css', ['src/features/datasets/datasets.css']],
  ['modeling.css', ['src/features/modeling/modeling.css']],
  ['tasks.css', ['src/features/tasks/tasks.module.css']],
  // §10 B 档：原语样式跟着组件走（module 文件同样要被扫到，否则"搬走 = 少扫 = 假绿"）。
  ['badge.module.css', ['src/components/controls/Badge.module.css']],
  ['collapsible.module.css', ['src/components/controls/CollapsibleSection.module.css']],
  ['switch.module.css', ['src/components/controls/Switch.module.css']],
  ['iconbutton.module.css', ['src/components/controls/IconButton.module.css']],
  ['button.module.css', ['src/components/controls/Button.module.css']],
  ['input.module.css', ['src/components/controls/Input.module.css']],
]
const EDGE = new Set(['20', '22', '26', '30', '34'])

/** 允许保留的边缘档：`文件 选择器 值`。新增行/装饰件请加在这里并写清为什么。 */
const ALLOWED = [
  // 菜单行：`ChoiceMenu` 的「行」变体（34，DSH 的 `.cell`）。菜单原语收口那一步会并掉。
  'ai-chat.css .agent__picker-row 34',
  // 提问卡的选项序号牌：40 高的行里那枚 20 见方的**装饰牌**（单选写序号、多选画勾），
  // 与 `badge 20` / `switch:after 20` 同类 —— 它不承载命中，命中的是整行。
  'ai-chat.css .agent-ask__marker 20',
  // 产物栏底部导航条（34 = 编辑器状态栏那一行的高度，用户 2026-11-09 要求两栏底缘对齐）。
  // 它是**条**不是控件：里面三枚页签的命中高度由这条给，不归控件梯子管。
  'layout.css .ws-artifacts__nav 34',
  // 轨迹账本：整份照 DSH 的 Trajectory 1:1 搬。
  // 行 / 折叠行 / 页签条是**行**与**页签条**，按具名例外登记。
  // 2026-11-16 用户点名把三枚开关抬到控件档（`--control-h-lg`）、搜索抬到 `--control-h-cta`、
  // 行高 30 → 32 —— 它们因此不再落在这份例外里（已按 token 写）。
  'trajectory.css .agent-traj__row[data-collapsed-summary] 22',
  'trajectory.css .agent-traj__row[data-collapsed-summary] td 22',
  'trajectory.css .agent-traj__tabs 34',
  // 搜索框里那枚"清除"是行内小件（20），跟着输入框的 36 走，不占控件档。
  'trajectory.css .agent-traj__search-clear 20',
  // 装饰件：品牌图标 / 图标底块 / 徽章 / 开关轨道与滑块 / 键帽 / 只读胶囊 / 静态 chip / 骨架屏
  'layout.css .ws-sidebar__brand-icon 26',
  'switch.module.css .switch:after 20',
  'badge.module.css .badge 20',
  'badge.module.css .badge--lg 22',
  'datasets.css .dataset-detail-field__dtype-icon 22',
  'layout.css .kb-keycap--recording 26',
  'import.css .wizard__step-num 20',
  'import.css .schema-table__dtype-icon 22',
  'import.css .fmt-editor__null-chip 20',
  // 字段角色那三档（自动 / 维度 / 度量）：与上面那排「空值预设」同高同圆角，
  // 同一屏里的两组小选择器不该长得不一样。它们是**行内标签**，不是主控件。
  'import.css .fmt-editor__role-btn 20',
  // 导入菜单 / 「更多连接」里每行前面的图标格（品牌标 / 首字母 / 用户图片）：装饰件，不是控件（S5）。
  'import.css .import-source-menu__panel .sel__opt-icon, .connection-search .sel__opt-icon 20',
  'modeling.css .cjoin__pill 26',
  'states.css .skel-title 26',
  'states.css .skel-chip 22',
  // 第三方（Monaco 自己的查找浮层），不改
  'import.css .monaco-editor .find-widget .find-actions .button, .monaco-editor .find-widget .replace-actions .button, .monaco-editor .find-widget .codicon-find-selection 22',
]

function maskComments(s: string): string {
  const out = [...s]
  let i = 0
  for (;;) {
    const a = s.indexOf('/*', i)
    if (a < 0) break
    const b0 = s.indexOf('*/', a + 2)
    const b = b0 < 0 ? s.length : b0 + 2
    for (let k = a; k < b; k += 1) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '
    i = b
  }
  return out.join('')
}

type Rule = { file: string; selector: string; body: string }

function rulesOf([file, paths]: [string, string[]]): Rule[] {
  return paths.flatMap((path) => rulesOfOne(file, path))
}

function rulesOfOne(file: string, path: string): Rule[] {
  const raw = readFileSync(resolve(process.cwd(), path), 'utf8')
  const masked = maskComments(raw)
  const out: Rule[] = []
  let i = 0
  // `@layer x { … }` 是整文件的外壳（styles/layers.css），不是规则：跳过它的 `{`，
  // 否则块里第一条规则会被当成它的 body 吞掉（`.btn` 就是这么"找不到"的）。
  let layerOpen = -1
  for (;;) {
    const open = masked.indexOf('{', i)
    if (open < 0) break
    const from = Math.max(masked.lastIndexOf('}', open), masked.lastIndexOf(';', open), layerOpen)
    const selector = masked
      .slice(from + 1, open)
      .replace(/\s+/g, ' ')
      .trim()
    if (/^@layer\b/.test(selector)) {
      layerOpen = open
      i = open + 1
      continue
    }
    const close = masked.indexOf('}', open + 1)
    out.push({ file, selector, body: masked.slice(open + 1, close) })
    i = close + 1
  }
  return out
}

const ALL_RULES = FILES.flatMap(rulesOf)

function rule(file: string, selector: string): Rule {
  const hit = ALL_RULES.filter((r) => r.file === file && r.selector === selector)
  expect(hit.length, `找不到规则 ${file} ${selector}`).toBe(1)
  return hit[0]
}

function token(name: string): string {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
  const at = css.indexOf(`--${name}:`)
  expect(at, `找不到 --${name}`).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf(';', at))
}

describe('控件高度 4 档（24 / 28 / 32 / 36）', () => {
  it('四档 token 就在 tokens.css 里，值不许漂', () => {
    expect(token('control-h-sm')).toContain('24px')
    expect(token('control-h-md')).toContain('28px')
    expect(token('control-h-lg')).toContain('32px')
    expect(token('control-h-cta')).toContain('36px')
  })

  it('基座控件引用 token：按钮 / 小按钮 / 图标钮 / 下拉 / 选项行', () => {
    expect(rule('button.module.css', '.btn').body).toContain('height: var(--control-h-md)')
    expect(rule('button.module.css', '.btn--sm').body).toContain('height: var(--control-h-sm)')
    expect(rule('iconbutton.module.css', '.iconbtn').body).toContain('height: var(--control-h-sm)')
    // 方形控件宽高同档，否则会长成 24×22 的歪方块
    expect(rule('iconbutton.module.css', '.iconbtn').body).toContain('width: var(--control-h-sm)')
    expect(rule('controls.css', '.sel--sm').body).toContain('height: var(--control-h-sm)')
    expect(rule('controls.css', '.sel--md').body).toContain('height: var(--control-h-md)')
    expect(rule('controls.css', '.sel__opt').body).toContain('height: var(--control-h-md)')
    expect(rule('controls.css', '.sel__search').body).toContain('height: var(--control-h-md)')
    // 菜单行 2px 缝：选中蓝底与 hover 底相邻时不许连成一块（用户 2026-10-22 的菜单截图）
    expect(rule('controls.css', '.sel__list').body).toContain('gap: 2px')
  })

  it('行高档位：sm 30 / md 32 / lg 34（行不跟控件一起缩放）', () => {
    expect(token('row-h-sm')).toContain('30px')
    expect(token('row-h-md')).toContain('32px')
    expect(token('row-h-lg')).toContain('34px')
    // 三条轴各钉一处代表：密集树行 / 导航行 / 列表行
    expect(rule('layout.css', '.ws-tree-page-row').body).toContain('min-height: var(--row-h-sm)')
    expect(rule('layout.css', '.ws-nav-item').body).toContain('height: var(--row-h-md)')
    expect(rule('modeling.css', '.flist__row-main').body).toContain('height: var(--row-h-lg)')
  })

  it('边缘档只在具名例外里出现（行 / 装饰件 / DSH 圆形按钮）', () => {
    const leftovers = ALL_RULES.flatMap((r) => {
      const m = /(?<![-\w])height:\s*(\d+)px/.exec(r.body)
      if (!m || !EDGE.has(m[1])) return []
      return [`${r.file} ${r.selector} ${m[1]}`]
    }).sort()
    expect(
      leftovers,
      '控件高度只走 24/28/32/36。若是行高或装饰件，把它加进 ALLOWED 并写明理由；' +
        '若是控件，改成对应的 var(--control-h-*)。',
    ).toEqual([...ALLOWED].sort())
  })
})
