import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 样式归属守卫（2026-10-22，审计 D 档）。
 *
 * 规则：**一个 BEM 块只许出现在一个 CSS 文件里**。块的归属 = 它属于哪个模块，
 * 不是"它长什么样"；同一个块散在两个文件里，就永远说不清"改这个块该打开哪个文件"，
 * 而级联又是"后 import 的赢"，于是同一处样式会有两种互相静默覆盖的写法
 * （本仓踩过：`.fmt-editor__select` 的高度被 `controls.css` 的 `.sel` 吃掉）。
 *
 * 白名单是**只许变短**的：某个块收口到一个文件后，必须把条目删掉（第二条用例会红）。
 * `.dash` 岛（`products/canvas/dashboardBuilder.css`）**不再整份豁免**（2026-10-22）：
 * 实测纳入后零冲突 —— 它的类名是设计稿自带的一套（`.menu-item` / `.field-row-label` / `.switch`…），
 * 与其它文件的 BEM 块不重名。之前那条豁免是"搬设计稿时先让它过去"的临时口子，现在收掉。
 */

const ROOTS = ['src/styles', 'src/features']

function cssFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...cssFiles(full))
    else if (entry.name.endsWith('.css')) out.push(full)
  }
  return out
}

/**
 * 已知的跨文件块：**精确到文件集合**。
 *
 * 为什么不是只记块名：只记名字的话，往一个已经在白名单里的块再加一个文件不会红
 * （2026-10-22 反向验证时发现的）。这里要求"块 → 文件集合"完全一致 —— 多一个文件、
 * 少一个文件都要显式改白名单；少了就等于已经收口，必须删条目（第二条用例）。
 */
const ALLOW: Record<string, { files: string[]; why: string }> = {
  sel: {
    files: ['src/styles/controls.css', 'src/styles/pages.css'],
    why: '下拉已组件化；CompositeSourcePicker 的密度变体（24px 行高）仍写在 pages.css，等 Select 支持 size 档后并入',
  },
  modal: {
    files: ['src/styles/import.css', 'src/styles/modals.css'],
    why: '`modals.css` 是基类；`import.css` 有一段 import 弹窗尺寸（`.modal:has(...)`），等 Modal 支持 size 后并入',
  },
  'composite-import': {
    files: ['src/features/modeling/modeling.css', 'src/styles/import.css'],
    why: '复合导入两种入口各写一版版式（向导在 modeling、导入页在 import），等组件合并',
  },
  cwork: {
    files: ['src/styles/import.css', 'src/styles/pages.css'],
    why: '复合工作台主体在 pages；预览表复用 import.css 的共享表格组，等表格原语收口',
  },
}

describe('样式归属 · 一个块只许出现在一个文件', () => {
  const files = ROOTS.flatMap((r) => cssFiles(resolve(process.cwd(), r)))

  /**
   * 逻辑归属：`styles/import.css` 与 `features/import/import.css` 是同一条级联槽位
   * （后者紧跟在后者之后导入），D 档只是把"跨功能共用"与"import 专用"分成两半。
   * 它们对"一个块属于谁"来说是**一个文件**，所以这里折叠成一个名字。
   */
  const logical = (p: string) =>
    p.endsWith('features/import/import.css') ? 'src/styles/import.css' : p

  /** block -> 出现它的文件（相对路径） */
  const owners = new Map<string, Set<string>>()
  /**
   * 共享关闭按钮的危险态**故意跨文件**：`.modal__close` / `.fmt-editor__close` /
   * `.sqlw-tab__close` 的 ✕ hover 只在 `controls.css` 写一次，模块文件不再各写一份
   * （AGENTS「Every close/remove ✕ hovers red-on-red」）。它不是"块被拆散"，
   * 所以计算归属时跳过 `controls.css` 里这三条；别处再写同名块仍会被抓。
   */
  const SHARED_CLOSE = /\.(?:modal__close|fmt-editor__close|sqlw-tab__close)(?=[:\s,{]|$)/
  for (const file of files) {
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const relFile = logical(relative(process.cwd(), file).split('\\').join('/'))
    for (const raw of css.matchAll(/([^{}]+)\{/g)) {
      const selector = raw[1].trim()
      if (!selector || selector.startsWith('@')) continue
      for (const part of selector.split(',')) {
        if (relFile === 'src/styles/controls.css' && SHARED_CLOSE.test(part)) continue
        const m = /\.([A-Za-z_][\w-]*)/.exec(part)
        if (!m) continue
        const block = m[1].split('__')[0].split('--')[0]
        if (!owners.has(block)) owners.set(block, new Set())
        owners.get(block)!.add(relFile)
      }
    }
  }
  const crossFile = [...owners.entries()]
    .filter(([, set]) => set.size > 1)
    .map(([block, set]) => ({ block, files: [...set].sort() }))
    .sort((a, b) => a.block.localeCompare(b.block))

  it('跨文件的块必须与白名单**文件集合完全一致**（多一个、少一个都红）', () => {
    const problems: string[] = []
    for (const { block, files } of crossFile) {
      const allow = ALLOW[block]
      if (!allow) {
        problems.push(`${block}: 不在白名单（${files.join(', ')}）`)
        continue
      }
      const now = [...files].sort().join(' | ')
      const want = [...allow.files].sort().join(' | ')
      if (now !== want) problems.push(`${block}: 现在 ${now}，白名单 ${want}`)
    }
    expect(problems, '一个 BEM 块只该属于一个 CSS 文件：收口它，或把白名单改成当前事实').toEqual([])
  })

  it('白名单只许变短：已经收口成一个文件的块必须删掉条目', () => {
    const stale = Object.keys(ALLOW).filter((block) => !crossFile.some((b) => b.block === block))
    expect(stale.sort(), '这些块已经只在一个文件里了：删掉白名单条目，让棘轮收一格').toEqual([])
  })
})
