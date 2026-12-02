import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'

/**
 * 间距 4px 网格（用户 2026-10-22 的 7 项优化之一："页面级间距回到 4px 网格"）。
 *
 * 规则来自 AGENTS：「4px 网格：4/8/12/16/20/24/32/40/48。不许 5/7/9/18/27px 这种手写值」。
 *
 * **只约束"页面级"那几张表**：`pages.css`（各页面）/ `layout.css`（外壳与面板）/
 * `states.css`（空态、骨架）/ `modals.css`（对话框）。它们是"页面的骨架"，
 * 一处 5px 会让相邻两块对不齐。
 *
 * **组件内部豁免**：`import.css` / `ai-chat.css` / `controls.css` 是从 DSH 1:1 抄的
 * 组件几何（菜单行 padding 5·7、DSH 的 gap 6…），改成网格值反而会跟参照物对不上；
 * `dashboardBuilder.css` 更整份是设计稿。这些表不在这条棘轮里。
 *
 * 另外**≤3px 的微缝不算违规**：图标与文字之间、发丝线两侧的 2px，是视觉呼吸，不是版式间距。
 */
const PAGE_FILES = ['pages.css', 'layout.css', 'states.css', 'modals.css']
const OFF_GRID = ['5px', '7px', '9px', '18px', '27px']
const SPACING =
  /(?<![\w-])(margin|margin-[a-z]+|padding|padding-[a-z]+|gap|row-gap|column-gap)\s*:\s*([^;]+);/g

/**
 * 组件内部那几张表**不要求归零**（DSH 1:1 的菜单行 padding 5·7、设计稿的 11/13/15/17），
 * 但也不许当"免检区"：这里钉住当前条数，**只许变少**（跟 `subProductTokens` 同一套棘轮）。
 * 降了就顺手把 cap 调下来 —— 否则下一次又会长回去。
 */
const EXEMPT_CAPS: Record<string, number> = {
  'src/features/import/import.css': 6,
  'src/products/agent/ai-chat.css': 12,
  'src/styles/controls.css': 0,
  'src/products/canvas/dashboardBuilder.css': 49, // 2026-11-10：field-chip 的 gap 7 / 图标 13 换成 --sp-2 / 14，51 → 49
}

function declarationsAt(rel: string): { prop: string; value: string }[] {
  const css = readFileSync(resolve(process.cwd(), rel), 'utf8')
  // 去注释但保留换行（行号不参与断言，这里只为避免注释里的示例值误报）
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
  const out: { prop: string; value: string }[] = []
  for (const m of clean.matchAll(SPACING)) out.push({ prop: m[1], value: m[2] })
  return out
}

function declarations(file: string): { prop: string; value: string }[] {
  return declarationsAt(`src/styles/${file}`)
}

/** 一份表里"越界间距"的条数（同一个声明命中多个坏值才算多条，跟上面那条断言同口径）。 */
function offGridCount(rel: string): number {
  let n = 0
  for (const d of declarationsAt(rel)) {
    for (const bad of OFF_GRID) {
      // 只认独立数值：`0 5px`、`3px 8px 5px` 都算；`15px` 不算
      const re = new RegExp(`(?<![\\d.])${bad.replace('.', '\\.')}(?![\\d.])`)
      if (re.test(d.value)) n += 1
    }
  }
  return n
}

describe('页面级间距：4px 网格', () => {
  it('margin / padding / gap 里不许出现 5 / 7 / 9 / 18 / 27px', () => {
    const offenders: string[] = []
    for (const file of PAGE_FILES) {
      for (const d of declarations(file)) {
        for (const bad of OFF_GRID) {
          // 只认独立数值：`0 5px`、`3px 8px 5px` 都算；`15px` 不算
          const re = new RegExp(`(?<![\\d.])${bad.replace('.', '\\.')}(?![\\d.])`)
          if (re.test(d.value)) offenders.push(`${file} ${d.prop}: ${d.value.trim()}`)
        }
      }
    }
    expect(
      offenders,
      '页面级间距请用 4 的倍数（4/8/12/16/20/24/32/40）；组件内部的 DSH 值留在 import/ai-chat/controls 那几张表里',
    ).toEqual([])
  })

  it('组件内部表的越界间距只许变少（棘轮，不是免检区）', () => {
    const counts = Object.keys(EXEMPT_CAPS).map((file) => `${file}: ${offGridCount(file)}`)
    const expected = Object.entries(EXEMPT_CAPS).map(([file, cap]) => `${file}: ${cap}`)
    expect(
      counts,
      '组件内部表（DSH / 设计稿）的 5/7/9/18/27px 只许变少：清掉一处就同步把 EXEMPT_CAPS 的 cap 调小；' +
        '新写一个 7px 会在这里红',
    ).toEqual(expected)
  })

  it('间距 token 就是 4px 网格本身', () => {
    const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
    const value = (name: string) => {
      const at = tokens.indexOf(`--${name}:`)
      expect(at, `找不到 --${name}`).toBeGreaterThan(-1)
      return tokens.slice(at, tokens.indexOf(';', at))
    }
    // tokens.css 用 rem（根字号固定 16px，所以 0.25rem = 4px）
    expect(value('sp-1')).toContain('0.25rem') // 4
    expect(value('sp-2')).toContain('0.5rem') // 8
    expect(value('sp-3')).toContain('0.75rem') // 12
    expect(value('sp-4')).toContain('1rem') // 16
  })
})
