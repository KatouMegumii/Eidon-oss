import { useSyncExternalStore } from 'react'

/**
 * 「正在跑一条**改布局**的动画」的全局信号（2026-11-10）。
 *
 * 为什么需要它：侧栏 / 产物栏 / 对话↔编辑区那几次展开收起，动的都是 **width**（或网格轨道），
 * 也就是每帧都要重排。而那些面板里恰好挂着两个**由 ResizeObserver 驱动的 React 更新**：
 *   - `AgentWindow` 量列宽 → `setColumnWidth`（一段长 markdown 整段重排 + 重渲染）；
 *   - `PageCanvas` 量视口 → `setScale`（fit 缩放变了 → 整颗画布重渲染）。
 * 180ms 里它们各跑十来次，叠在"本来就要重排"的动画上 —— 表现就是**所有展开/收起都卡卡的**
 * （用户 2026-11-10）。
 *
 * 所以动画期间**不让 observer 驱动 React**：
 *   - 画布自己用命令式写法连续改 `transform` / `--inv-scale`（不进 React，见 `PageCanvas`）；
 *   - 列宽干脆等动画结束再量一次（文字在动画期间被裁切而不是每帧重排，反而更耐看）。
 *
 * 计数而不是布尔：两条动画叠在一起时（比如预览 ↔ 对话整屏），先结束的那条不能把信号关掉。
 * 与 `lib/splitterDrag.ts` 的整窗锁同一套思路（那边是"拖动期间"，这边是"动画期间"）。
 */
let depth = 0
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

/** 一条改布局的动画开始。 */
export function beginLayoutAnim(): void {
  depth += 1
  emit()
}

/** 一条改布局的动画结束（走完 / 被取消都要调，取消不调就会永远冻结那几个观察者）。 */
export function endLayoutAnim(): void {
  if (depth === 0) return
  depth -= 1
  emit()
}

/** 同步读一眼（observer 回调里用，不必进 React）。 */
export function isLayoutAnimating(): boolean {
  return depth > 0
}

/** 组件里订阅：动画结束那一刻要"结算一次"的地方用它。 */
export function useLayoutAnimating(): boolean {
  return useSyncExternalStore(subscribe, isLayoutAnimating, isLayoutAnimating)
}

/** 测试用：把计数复位（用例之间不清会串）。 */
export function resetLayoutAnim(): void {
  depth = 0
  emit()
}
