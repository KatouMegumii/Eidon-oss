import { describe, expect, it, vi } from 'vitest'
import { centerScrollTop, JUMP_TOP_INSET, scrollTurnIntoView } from './turnNav'

/** 造一个"正文滚动容器"：锚点顶边（内容坐标）是 `top`。 */
function containerWith(anchors: Array<{ id: string; top: number }>): HTMLElement {
  const container = document.createElement('div')
  const zero = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0 }
  container.getBoundingClientRect = () => ({ ...zero, toJSON: () => ({}) }) as DOMRect
  Object.defineProperty(container, 'scrollTop', { configurable: true, writable: true, value: 0 })
  for (const anchor of anchors) {
    const el = document.createElement('div')
    el.dataset.turnAnchor = anchor.id
    el.getBoundingClientRect = () =>
      ({ ...zero, top: anchor.top - container.scrollTop, toJSON: () => ({}) }) as DOMRect
    container.appendChild(el)
  }
  return container
}

/**
 * 窄栏那枚「轮次」菜单的跳转（用户 2026-11-11）。
 *
 * 发布 / 复位那一侧的订阅行为由 `TurnMenuButton.test.tsx` 从组件入口验（渲染出什么），
 * 这里只管这条纯函数：滚到哪、找不到时怎么说。
 */
describe('轮次导航的跳转（窄栏菜单用）', () => {
  it('把锚点滚到正文上沿，并留 12px 呼吸', () => {
    const container = containerWith([
      { id: 'u-0', top: 0 },
      { id: 'u-2', top: 600 },
    ])
    const scrollTo = vi.fn()
    container.scrollTo = scrollTo

    expect(scrollTurnIntoView(container, 'u-2')).toBe(true)
    expect(scrollTo).toHaveBeenCalledWith({ top: 600 - JUMP_TOP_INSET, behavior: 'smooth' })
  })

  it('已经滚过一段：按内容坐标算，不按视口坐标', () => {
    const container = containerWith([{ id: 'u-2', top: 1200 }])
    const scrollTo = vi.fn()
    container.scrollTo = scrollTo
    container.scrollTop = 500

    expect(scrollTurnIntoView(container, 'u-2')).toBe(true)
    expect(scrollTo).toHaveBeenCalledWith({ top: 1200 - JUMP_TOP_INSET, behavior: 'smooth' })
  })

  it('锚点还没挂进正文：返回 false（调用方去补页再重试）', () => {
    const container = containerWith([{ id: 'u-0', top: 0 }])
    expect(scrollTurnIntoView(container, 'u-9')).toBe(false)
  })

  it('id 里有引号 / 特殊字符也能命中（逐个比 dataset，不拼选择器）', () => {
    const container = containerWith([{ id: 'a"b]c', top: 40 }])
    container.scrollTo = vi.fn()
    expect(scrollTurnIntoView(container, 'a"b]c')).toBe(true)
  })
})

/**
 * 打开菜单时"当前轮摆正中"（用户 2026-11-11）：9 行可见、行高 36。
 */
describe('轮次菜单打开时把当前轮摆正中', () => {
  const LIST = 324 // 9 行 × 36
  const ROW = 36

  it('中间那几轮：行的中心对准可视区中心', () => {
    // 第 7 轮（下标 6）：内容坐标 216，正中要滚 216 − (324 − 36) / 2 = 72
    expect(
      centerScrollTop({ rowOffset: 6 * ROW, listHeight: LIST, rowHeight: ROW, maxScroll: 180 }),
    ).toBe(72)
  })

  it('下方不够：贴底（最后一个可见位置），不留空白', () => {
    // 14 行内容 504，最大滚 504 − 324 = 180；下标 13 想滚 468 − 144 = 324 → 夹到 180
    expect(
      centerScrollTop({ rowOffset: 13 * ROW, listHeight: LIST, rowHeight: ROW, maxScroll: 180 }),
    ).toBe(180)
  })

  it('最上面那几轮：夹到 0（不许滚成负数）', () => {
    expect(
      centerScrollTop({ rowOffset: 0, listHeight: LIST, rowHeight: ROW, maxScroll: 180 }),
    ).toBe(0)
  })

  it('不够一屏（滚不动）：0', () => {
    expect(
      centerScrollTop({ rowOffset: 2 * ROW, listHeight: LIST, rowHeight: ROW, maxScroll: 0 }),
    ).toBe(0)
  })
})
