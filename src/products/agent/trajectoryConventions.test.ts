import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 轨迹的**共享原语**约定（2026-10-30，用户问"都符合前端规范吗"）。
 *
 * 做 1:1 移植时踩过三个坑：为了跟设计稿一模一样，把三处已经收口到原语的东西又手写了一遍 ——
 * ① 关闭键自写 `.agent-traj__close` + 自己的红色 hover（规范：一律 `IconButton --danger`，
 *    **不许每个模块写一份 hover**）；
 * ② 检查器拖宽自写 8px 热区（规范：可拖边界一律 `.splitbar` 原语 + `useSplitter`，
 *    它是边界本身、键盘可达、拖动走整窗锁）；
 * ③ 请求圆点自写 9px 气泡（规范：tooltip 走共享 `[data-tooltip]`，11px / 500ms）。
 *
 * 这三条不是审美偏好，是"一件事只有一份实现"——所以钉死，别再为了像设计稿而写回来。
 * 另外钉住"圆角/字号不写字面量"（子产品可以有自己的密度档，但圆角梯与字号梯必须走 token）。
 */
const CSS = readFileSync(resolve(process.cwd(), 'src/products/agent/trajectory.css'), 'utf8')
const inspector = readFileSync(
  resolve(process.cwd(), 'src/products/agent/TrajectoryInspector.tsx'),
  'utf8',
)
const row = readFileSync(resolve(process.cwd(), 'src/products/agent/TrajectoryRow.tsx'), 'utf8')

describe('轨迹 · 共享原语', () => {
  it('关闭键走 IconButton（danger），不自己写按钮与 hover', () => {
    expect(inspector).toContain('<IconButton label="关闭详情" variant="danger"')
    expect(CSS).not.toContain('.agent-traj__close')
  })

  it('检查器的可拖边界走 `<Splitter/>`，不是自写热区', () => {
    // 2026-11-03：从"`.splitbar` + useSplitter 的四个 handler 摊在 div 上"收成组件。
    // 判据跟着换实现：不再盯着类名字符串，而是"用了原语、且没绕过它自己拼标记"。
    expect(inspector).toContain('<Splitter')
    expect(inspector).toContain('axis="col"')
    expect(inspector).not.toMatch(/className=\{?`?[^}]*splitbar/)
    expect(CSS).not.toContain('.agent-traj__ins-handle')
  })

  it('请求圆点的提示走共享 [data-tooltip]，不自写气泡', () => {
    expect(row).toContain('data-tooltip={`请求 #${record.request}`}')
    expect(row).not.toContain('data-label')
    // 自写气泡的两个特征：::after 内容接 data-label、字号写死 9px
    expect(CSS).not.toContain('attr(data-label)')
    expect(CSS).not.toMatch(/font:\s*9px/)
  })
})

describe('轨迹 · 圆角与字号走 token', () => {
  it('没有字面量圆角（2px 这类用 calc 从 --r-xs 派生）', () => {
    const literals = [...CSS.matchAll(/border-radius:[^;]*;/g)]
      .map((hit) => hit[0])
      .filter((value) => /\b\d+px\b/.test(value) && !value.includes('var('))
    expect(literals).toEqual([])
  })

  it('没有字面量字号', () => {
    const literals = [...CSS.matchAll(/(?:font-size|font):[^;]*;/g)]
      .map((hit) => hit[0])
      .filter((value) => /\b\d+px\b/.test(value.split('var(')[0]))
    expect(literals).toEqual([])
  })
})
