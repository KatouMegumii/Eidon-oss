import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 层级的守卫（2026-10-22）。
 *
 * 背景：z-index 原来散着 26 种值（999 / 9999 / 2000 / 1100……），谁压住谁靠运气。
 * 现在分两类，这条测试就是那道线：
 *
 *   1. **局部叠层**：组件内部同样几个兄弟谁先谁后（吸顶表头、拖拽把手、选中框）。
 *      只许 1–8，不用全局表 —— 并进全局表会把"显式顺序"退化成"DOM 顺序"，反而更脆。
 *   2. **跨容器浮层**：菜单、弹窗、toast、拖动幽灵。必须走 `var(--z-*)` 九层表。
 *
 * `PENDING` 是还没收口的浮层（值 > 8 且仍是裸数字）。它**只许变短**：
 * 收掉一处就把它从表里删掉，测试会盯着"表里列的必须还在"，删早了也会红。
 */

const DIR = 'src/styles'
/** D 档拆出去的模块样式表也要在同一张层级表里检查（否则它们是盲区）。 */
const FILES = [
  'src/styles/layout.css',
  'src/styles/pages.css',
  'src/styles/import.css',
  'src/styles/modals.css',
  'src/styles/controls.css',
  'src/products/agent/ai-chat.css',
  'src/styles/states.css',
  'src/features/settings/settings.css',
  'src/features/datasets/datasets.css',
  'src/features/import/import.css',
  'src/features/modeling/modeling.css',
  'src/features/tasks/tasks.module.css',
  /* 2026-10-29：画布岛纳入（此前是盲区 —— `.dash` 里 150/160/170/10002… 全裸）。
     它的值是**岛内局部叠层**，不是跨容器浮层，所以按"登记待收口"处理而不是改 token。 */
  'src/products/canvas/dashboardBuilder.css',
  /* §10 B 档：原语样式搬进 module 后仍在同一张层级表里检查（否则"搬走 = 少扫 = 假绿"）。 */
  'src/components/controls/Popover.module.css',
  'src/components/controls/Splitter.module.css',
]

/** 待收口的浮层：选择器 → 当前裸值。只许减少。 */
const PENDING = new Map<string, number>([])

/**
 * 子产品岛内的**局部层表**（2026-10-29）。
 *
 * `.dash` 是从设计稿移植的子产品，它的层序是**岛内局部**的（工具栏 24 / 左栏 15 /
 * 状态栏 25 / 菜单 150 / 画布矢量层 10002+），不是跨容器浮层，所以不适合硬塞进
 * `--z-*` 全局表（并进去会把这些层的相对顺序交给全局语义，反而更脆）。
 *
 * 处理方式跟 `PENDING` 同一套精神：**登记 + 只许变少**。
 * 新增一个未登记的裸值会红；登记了但已经不存在也会红（逼着收表）。
 */
const LOCAL_ALLOW: Record<string, number[]> = {
  'src/products/canvas/dashboardBuilder.css': [
    15, 20, 24, 25, 40, 60, 150, 160, 170, 200, 300, 10002, 10005, 10006, 10010, 10020,
  ],
}

const LOCAL_MAX = 8

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

function zDeclarations(file: string): { selector: string; value: string }[] {
  const css = stripComments(readFileSync(resolve(process.cwd(), file), 'utf8'))
  const out: { selector: string; value: string }[] = []
  for (const m of css.matchAll(/^([ \t]*[^{}\n][^{}]*?)\{([^{}]*)\}/gm)) {
    const selector = m[1]
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
    const z = /z-index:\s*([^;]+);/.exec(m[2])
    if (z) out.push({ selector, value: z[1].trim() })
  }
  return out
}

const declared = FILES.flatMap((f) => zDeclarations(f).map((d) => ({ ...d, file: f })))

const tokensCss = stripComments(readFileSync(resolve(process.cwd(), DIR, 'tokens.css'), 'utf8'))
const zTokens = new Set([...tokensCss.matchAll(/(--z-[a-z]+):/g)].map((m) => m[1]))

describe('层级守卫', () => {
  it('裸数字只许是局部叠层（≤ 8），浮层必须走 --z-*', () => {
    const violations = declared
      .filter((d) => /^-?\d+$/.test(d.value))
      .filter((d) => {
        const n = Number(d.value)
        if (n <= LOCAL_MAX) return false
        if (PENDING.get(d.selector) === n) return false
        return !(LOCAL_ALLOW[d.file] ?? []).includes(n)
      })
      .map((d) => `${d.file} ${d.selector} -> z-index: ${d.value}`)
    expect(violations, '跨容器浮层请改用 var(--z-*)').toEqual([])
  })

  it('待收口清单只许变短：列进去的必须还在（收掉了就删掉这行）', () => {
    const seen = new Map(declared.map((d) => [d.selector, d.value]))
    const stale = [...PENDING.entries()]
      .filter(([selector, value]) => seen.get(selector) !== String(value))
      .map(
        ([selector, value]) =>
          `${selector}（表里写 ${value}，实际 ${seen.get(selector) ?? '没有这条'}）`,
      )
    expect(stale, '已经收口或值变了，请从 PENDING 删除/更新').toEqual([])
  })

  it('子产品局部层表只许变少：登记的值必须还在用', () => {
    const stale: string[] = []
    for (const [file, values] of Object.entries(LOCAL_ALLOW)) {
      const live = new Set(
        declared
          .filter((d) => d.file === file && /^-?\d+$/.test(d.value))
          .map((d) => Number(d.value)),
      )
      for (const value of values) if (!live.has(value)) stale.push(`${file} → ${value}`)
    }
    expect(stale.sort(), '这些层值已经不用了，从 LOCAL_ALLOW 删掉（只许变少）').toEqual([])
  })

  it('用到的 --z-* 都必须在 tokens.css 里有定义（防手滑）', () => {
    const unknown = declared
      .map((d) => /^var\((--z-[a-z]+)\)$/.exec(d.value)?.[1])
      .filter((name): name is string => !!name && !zTokens.has(name))
    expect(unknown).toEqual([])
  })

  it('层级表本身是有序的：content < panel < float < chrome < chrome-menu < menu < modal < tooltip < toast < drag', () => {
    // tooltip 2026-11-04 从 chrome 与 chrome-menu 之间挪到模态之上：说明挂 body 了，要压过开着的菜单与模态。
    // modal-top 2026-11-04 去掉：模态全走 DialogLayer，嵌套的按 DOM 先后叠放（见下一条）
    const num = (name: string) => {
      const m = new RegExp(`${name}:\\s*(\\d+)`).exec(tokensCss)
      expect(m, `找不到 ${name}`).not.toBeNull()
      return Number(m![1])
    }
    const order = [
      '--z-content',
      '--z-panel',
      '--z-float',
      '--z-chrome',
      '--z-chrome-menu',
      '--z-menu',
      '--z-modal',
      '--z-tooltip',
      '--z-toast',
      '--z-drag',
    ].map(num)
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i], `${i} 层必须大于前一层`).toBeGreaterThan(order[i - 1])
    }
  })

  it('模态只有一层：所有模态遮罩都写 var(--z-modal)，不许再往上垫一档', () => {
    // 嵌套的弹窗（编辑卡 / 确认卡 / 看 SQL）由 Base UI 挂进上一层的 portal 里、DOM 更靠后；
    // 同一层 z-index 下后来的压在上面。再垫一档 = 又回到"谁压谁靠数字"，而且会盖住挂 body 的下拉
    const OVERLAYS = ['.modal-overlay', '.dlg-overlay', '.fcard-overlay']
    for (const sel of OVERLAYS) {
      const hits = declared.filter((d) => d.selector.split(',').some((s) => s.trim() === sel))
      expect(hits.length, `找不到 ${sel} 的 z-index`).toBeGreaterThan(0)
      for (const hit of hits) expect(hit.value, `${hit.file} ${sel}`).toBe('var(--z-modal)')
    }
    expect(zTokens.has('--z-modal-top'), '--z-modal-top 已去掉，不许加回来').toBe(false)
  })
})
