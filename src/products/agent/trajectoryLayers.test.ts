import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 轨迹账本的**层叠顺序**与**几何口径**（2026-10-29）。
 *
 * ① 层叠：用户截图"盖住行头了" —— 轮次小牌把整轮那条 2px 竖轨盖住了。
 *    DSH 的口径相反：竖轨 `z-index:4` **压在**小牌 `z-index:3` 之上，选中轨再高一档，
 *    请求圆点最高。值可以调，顺序不能反。
 *
 * ② 几何：这份样式表是轨迹设计稿的 1:1 移植，
 *    **别再随手按 Eidon 的档位往上加一档**：上一版就是这么走形的（按钮 20→24、标签 10→11、
 *    事件列 84→104 —— 每一处都"符合规范"，合起来就不是那张图了）。
 *
 *    但 2026-11-16 用户**点名**改了三处（这不是"顺手加一档"，是需求）：
 *    ① 工具栏三枚是独立开关、不是页签 —— 高度改 `--control-h-lg`、按下用浅蓝底 + 强调色；
 *    ② 三枚与搜索那一行跟产物栏的「1 个页面」等高（46），搜索与那一栏那枚同一套；
 *    ③ 账本正文 12 → 主文字档 14（"感觉现在是有点小了"），行高 30 → 32。
 *    下面钉的就是**这几个新值**——再改就要有新的用户口径。
 */
const CSS = readFileSync(resolve(process.cwd(), 'src/products/agent/trajectory.css'), 'utf8')

/** 取某个选择器第一条规则的某个声明值（没有就返回 null）。 */
function declarationOf(selector: string, prop: string): string | null {
  const at = CSS.indexOf(`${selector} {`)
  if (at < 0) return null
  const body = CSS.slice(at, CSS.indexOf('}', at))
  const hit = body.match(new RegExp(`(?<![-\\w])${prop}:\\s*([^;]+);`))
  return hit ? hit[1].trim() : null
}

function zIndexOf(selector: string): number | null {
  const value = declarationOf(selector, 'z-index')
  return value === null ? null : Number(value)
}

describe('轨迹账本 · 层叠顺序', () => {
  const chip = zIndexOf('.agent-traj__turn')
  const rail = zIndexOf('.agent-traj__rail')
  const selection = zIndexOf('.agent-traj__sel')
  const dot = zIndexOf('.agent-traj__dot')

  it('四层都在', () => {
    expect([chip, rail, selection, dot].every((value) => value !== null)).toBe(true)
  })

  it('竖轨压在轮次小牌之上（不能反过来，否则"盖住行头"）', () => {
    expect(rail).toBeGreaterThan(chip as number)
  })

  it('选中轨在竖轨之上、请求圆点最高', () => {
    expect(selection).toBeGreaterThan(rail as number)
    expect(dot).toBeGreaterThan(selection as number)
  })

  it('单元格是 border-box：行高 32 要真的是 32（2026-11-16 正文放大后从 30 上来的）', () => {
    expect(declarationOf('.agent-traj__table td', 'box-sizing')).toBe('border-box')
    expect(declarationOf('.agent-traj__table td', 'height')).toBe('32px')
  })
})

describe('轨迹账本 · 几何（设计稿 + 2026-11-16 的三处用户口径）', () => {
  it('工具栏三枚是开关：32 高（`--control-h-lg`）、按下浅蓝底 + 强调色，不做页签下划线', () => {
    expect(declarationOf('.agent-traj__action', 'height')).toBe('var(--control-h-lg)')
    expect(declarationOf('.agent-traj__toggle', 'height')).toBe('var(--control-h-lg)')
    expect(CSS).toContain(".agent-traj__toggle[aria-pressed='true'] {")
    expect(CSS).toMatch(
      /\.agent-traj__toggle\[aria-pressed='true'\] \{\s*background: var\(--accent-soft\);\s*color: var\(--accent-primary\);/,
    )
    // 页签那套（底部 2px）是"三选一"的语义，这三枚是独立开关 —— 不许再挂回来
    expect(CSS).not.toContain(".agent-traj__toggle[aria-pressed='true']::after")
    expect(CSS).not.toContain(".agent-traj__action[aria-pressed='true']::after")
  })

  it('那一行与产物栏「1 个页面」等高（46）、搜索 36 与那一栏那枚同档', () => {
    expect(declarationOf('.agent-traj__bar', 'height')).toBe('46px')
    expect(declarationOf('.agent-traj__search', 'height')).toBe('var(--control-h-cta)')
    expect(declarationOf('.agent-traj__search', 'border-radius')).toBe('var(--r-md)')
  })

  it('账本正文走主文字档（14），kind 标签与轮次小牌是标签档', () => {
    expect(declarationOf('.agent-traj__table', 'font-size')).toBe('var(--text-body)')
    expect(declarationOf('.agent-traj__kind', 'font-size')).toBe('var(--text-caption)')
    expect(declarationOf('.agent-traj__turn', 'font')).toBe(
      'var(--text-2xs) / 12px var(--font-mono)',
    )
    // 轮次小牌与时间概览那列标签**同宽**（44）：右缘压在同一个 x 上
    expect(declarationOf('.agent-traj__turn', 'width')).toBe('44px')
  })

  it('事件列 88（44 的角标 + 44 的 kind 槽位）、折叠行 22', () => {
    expect(declarationOf('.agent-traj__col-event', 'width')).toBe('88px')
    expect(declarationOf('.agent-traj__row[data-collapsed-summary] td', 'height')).toBe('22px')
  })

  it('行 32 / 页签 34 / 工具行结果是一栏 grid（36cqw 那套）', () => {
    expect(declarationOf('.agent-traj__row', 'height')).toBe('32px')
    expect(declarationOf('.agent-traj__tabs', 'height')).toBe('34px')
    expect(declarationOf('.agent-traj__result', 'grid-template-columns')).toContain('36cqw')
  })
})

describe('轨迹账本 · 样式表没有漏类（搬迁时漏掉一条 = 那块没样式）', () => {
  const FILES = [
    'TrajectoryPanel.tsx',
    'TrajectoryRow.tsx',
    'TrajectoryTimeline.tsx',
    'TrajectorySpan.tsx',
    'TrajectoryInspector.tsx',
    'TrajectoryTip.tsx',
  ]

  it('组件里用到的 `agent-traj__*` 类，样式表里都写了', () => {
    const used = new Set<string>()
    for (const file of FILES) {
      const src = readFileSync(resolve(process.cwd(), 'src/products/agent', file), 'utf8')
      for (const hit of src.matchAll(/agent-traj__[a-z0-9]+(?:--[a-z0-9-]+)?/g)) used.add(hit[0])
    }
    expect(used.size).toBeGreaterThan(20)
    expect([...used].filter((name) => !CSS.includes(`.${name}`))).toEqual([])
  })
})
