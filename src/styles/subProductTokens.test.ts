import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 子产品 · 只许消费一套 token（2026-10-23，用户："子产品不要有自己的设计风格"）。
 *
 * 契约见 `docs/ENGINEERING.md` §4.4。这里只量四类**可被眼睛直接看见的自造值**：
 * 裸 hex、数字字号、字面量圆角、非 token 字体。密度档与 `--canvas-*` 材质是允许的，
 * 但它们最终也必须落在这四类"零"的边界内（画布纸白是唯一命名例外）。
 *
 * 口径：
 * - 先剥注释（注释里的 `#fff` 不算）；
 * - `font-size: var(--text-body)` 不算；`font-size: 12px` 算；
 * - `border-radius: var(--r-sm)` / `50%` / `0` / `inherit` 不算，`5px` 算；
 * - `font-family: var(--font-sans)` / `inherit` 不算，`Inter, …` 算；
 * - cap **只许调小**：降了不调 cap 也会红（跟 cssSyntax / blockOwnership 同一套棘轮）。
 *
 * 当前欠账（2026-10-23 实测）：
 *   画布 0 hex / 0 字号 / 0 圆角 / 0 字体；AI 0 / 0 / 0 / 0；导入 0 / 0 / 0 / 0。
 * 目标：画布 hex → 1（`--canvas-paper`），其余全部 → 0。
 */

type Counts = {
  hex: number
  fontSize: number
  radius: number
  fontFamily: number
}

type Area = {
  name: string
  files: string[]
  cap: Counts
}

const ROOT = process.cwd()

const AREAS: Area[] = [
  {
    name: '画布编辑器',
    files: ['src/products/canvas/dashboardBuilder.css'],
    cap: { hex: 0, fontSize: 0, radius: 0, fontFamily: 0 },
  },
  {
    name: 'AI 对话',
    files: ['src/products/agent/ai-chat.css'],
    cap: { hex: 0, fontSize: 0, radius: 0, fontFamily: 0 },
  },
  {
    name: '数据导入',
    files: ['src/features/import/import.css', 'src/styles/import.css'],
    cap: { hex: 0, fontSize: 0, radius: 0, fontFamily: 0 },
  },
]

const NON_LITERAL = new Set(['0', 'inherit', 'initial', 'unset', 'revert'])

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '')
}

function countText(text: string): Counts {
  const clean = stripComments(text)
  let radius = 0
  let fontFamily = 0
  for (const m of clean.matchAll(/border-radius:\s*([^;}]+)/g)) {
    const value = m[1].trim()
    if (!value.includes('var(') && !value.includes('%') && !NON_LITERAL.has(value)) radius++
  }
  for (const m of clean.matchAll(/font-family:\s*([^;}]+)/g)) {
    const value = m[1].trim()
    if (!value.startsWith('var(--font-') && !NON_LITERAL.has(value)) fontFamily++
  }
  return {
    hex: (clean.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).length,
    fontSize: (clean.match(/font-size:\s*[\d.]+px/g) ?? []).length,
    radius,
    fontFamily,
  }
}

function countArea(area: Area): Counts {
  const text = area.files.map((file) => readFileSync(resolve(ROOT, file), 'utf8')).join('\n')
  return countText(text)
}

describe('子产品 · 只许消费一套 token', () => {
  it('字面量只许变少（涨了先走 token / 原语）', () => {
    const problems: string[] = []
    for (const area of AREAS) {
      const now = countArea(area)
      for (const key of Object.keys(area.cap) as Array<keyof Counts>) {
        if (now[key] > area.cap[key]) {
          problems.push(`${area.name} ${key}: ${now[key]} > ${area.cap[key]}`)
        }
      }
    }
    expect(
      problems,
      '子产品新增了自造值：颜色/字号/圆角/字体必须走全局 token；密度只许用已有档',
    ).toEqual([])
  })

  it('降了就调小 cap（别留余量）', () => {
    const stale: string[] = []
    for (const area of AREAS) {
      const now = countArea(area)
      for (const key of Object.keys(area.cap) as Array<keyof Counts>) {
        if (now[key] < area.cap[key]) {
          stale.push(`${area.name} ${key}: ${now[key]} < ${area.cap[key]}`)
        }
      }
    }
    expect(stale, '已经收掉的值，把 CAP 改小，让棘轮收一格').toEqual([])
  })

  it('自检：注释 / var() / inherit / 50% 都不误算', () => {
    const sample = `
      /* #fff 在注释里不算 */
      .a { color: #123456; font-size: 12px; border-radius: 5px; font-family: Inter; }
      .b { font-size: var(--text-body); border-radius: var(--r-sm); font-family: var(--font-sans); }
      .c { border-radius: 50%; font-family: inherit; }
    `
    expect(countText(sample)).toEqual({ hex: 1, fontSize: 1, radius: 1, fontFamily: 1 })
  })
})
