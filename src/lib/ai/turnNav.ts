import { useSyncExternalStore } from 'react'
import { prefersReducedMotion } from '../anim'
import type { TurnMark } from './turnRail'

/**
 * 窄栏里的**轮次导航**（顶栏那枚按钮 + 下拉）。
 *
 * 为什么是一个模块级小 store：数据在**对话产品**里（轮次梯子、正文滚动容器、
 * 按需补页），而按钮画在**外壳**（整屏对话页的顶栏 action 区、四栏里对话栏头）——
 * 一边是产品、一边是外壳，产品不许被外壳 import（`productBoundary.test.ts`）。
 * 与 `lib/canvasPreview` / `lib/artifactsNav` 同一条老路：模块级状态 +
 * `useSyncExternalStore`，不含 JSX。
 *
 * 口径：**只有轨道收起时才发布轮次**（正文窄于 `TURN_RAIL_MIN_WIDTH`）——
 * 宽栏里导航是右侧那条轨道，按钮不出现，也就不必白算一遍梯子。
 */
export interface TurnNavState {
  /** 轮次梯子（轨道收起时才有；宽栏是空数组）。 */
  marks: readonly TurnMark[]
  /** 轨道收起了 —— 按钮只在这时候出现。 */
  collapsed: boolean
  /**
   * 现在读到第几轮（阅读线口径，与右侧轨道那枚蓝色长条同一个读数）。
   * 下拉里据此把那一行标出来（用户 2026-11-11："不知道目前 locate 在哪个"）。
   */
  active: number
  /**
   * 正文窗口的起点下标（`AgentWindow` 的 `from`）。
   *
   * `mark.at < loadedFrom` = 这一轮还没挂进正文（按需加载的老轮次），下拉里画成灰的
   * —— 与右侧轨道那截短刻度同一个意思（用户 2026-11-11："未加载的字体变成灰色吧"）。
   */
  loadedFrom: number
  /** 跳到某一轮（正文里还没有这一轮时先补页，再滚过去）。 */
  jump: ((id: string) => void) | null
}

const EMPTY: TurnNavState = { marks: [], collapsed: false, active: -1, loadedFrom: 0, jump: null }

let state: TurnNavState = EMPTY

const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): TurnNavState {
  return state
}

/** 对话那边（`AgentWindow`）发布一次；同一份引用/同一个函数就不惊动订阅者。 */
export function publishTurnNav(next: TurnNavState): void {
  const same =
    state.marks === next.marks &&
    state.collapsed === next.collapsed &&
    state.active === next.active &&
    state.loadedFrom === next.loadedFrom &&
    state.jump === next.jump
  if (same) return
  state = next
  emit()
}

/** 用例之间 / 离开对话时复位（模块级状态，不清会串到下一条）。 */
export function resetTurnNav(): void {
  if (state === EMPTY) return
  state = EMPTY
  emit()
}

/** 外壳看这个：现在有没有可用的轮次导航。 */
export function useTurnNav(): TurnNavState {
  return useSyncExternalStore(subscribe, getSnapshot)
}

/**
 * 打开菜单时"把当前轮摆在可见区正中"要的 scrollTop（用户 2026-11-11）。
 *
 * `scrollTop = 当前行顶 − (可视高 − 行高) / 2`，再夹到 `[0, scrollHeight − 可视高]` ——
 * **下方不够时自然落到贴底**（也就是最靠近中间的位置），不会留一段空白。
 *
 * 入参都是量出来的（矩形相对列表顶的偏移、滚动量、可视高、行高、最大滚动），
 * 所以这是纯函数，可以脱离浏览器测。
 */
export function centerScrollTop(input: {
  /** 当前行顶边相对列表顶边的偏移（不含滚动量）。 */
  rowOffset: number
  listHeight: number
  rowHeight: number
  /** 列表最大可滚距离（`scrollHeight − clientHeight`）。 */
  maxScroll: number
}): number {
  const { rowOffset, listHeight, rowHeight, maxScroll } = input
  if (!(maxScroll > 0)) return 0
  const target = rowOffset - (listHeight - rowHeight) / 2
  return Math.max(0, Math.min(target, maxScroll))
}

/**
 * 跳过去之后给顶栏留的呼吸（与右侧轨道那边同一个口径：`TurnRail` 的 12）。
 */
export const JUMP_TOP_INSET = 12

/**
 * 把某一轮的锚点滚到正文上沿；**还没挂进 DOM 时返回 `false`**，由调用方决定补页与重试。
 *
 * 按 `data-turn-anchor` 逐个比 id，**不拼选择器**：id 是外部生成的字符串，
 * 直接写进 `[data-turn-anchor="…"]` 遇到引号 / 特殊字符会炸。
 */
export function scrollTurnIntoView(
  container: HTMLElement,
  id: string,
  inset: number = JUMP_TOP_INSET,
): boolean {
  const target = Array.from(container.querySelectorAll<HTMLElement>('[data-turn-anchor]')).find(
    (el) => el.dataset.turnAnchor === id,
  )
  if (!target) return false
  const top =
    target.getBoundingClientRect().top -
    container.getBoundingClientRect().top +
    container.scrollTop -
    inset
  const next = Math.max(0, top)
  if (typeof container.scrollTo === 'function') {
    container.scrollTo({ top: next, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  } else {
    container.scrollTop = next
  }
  return true
}
