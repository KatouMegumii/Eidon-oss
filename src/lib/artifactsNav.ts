import { useSyncExternalStore } from 'react'

/**
 * 右侧「产物」栏的 navigator（用户 2026-11-09）。
 *
 * 这一栏在**页面打开时**多一条底部导航（与编辑器状态栏同高 34px）：`产物 / 图层 / 组件`。
 * - 产物 = 本项目的页面列表（这一栏本来的内容）；
 * - 图层 = 画布左栏那棵图层树（同一份 `DashLeftPanel`）；
 * - 组件 = 画布右栏那块设置（同一份 `DashInspector`），选中组件时**自动切过来**。
 *
 * 为什么是一个模块级小 store、而不是 context：这一栏挂在**外壳**里（`components/layout`），
 * 面板却在**画布产品**里（`products/canvas`）—— 外壳不许 import 产品（`productBoundary.test.ts`），
 * 而且那一栏与路由页是兄弟节点、不在同一棵 provider 下面。`lib/bridges` 早就是这条跨边界的
 * 老路（非组件代码 / 跨产品拿不到 React 树），这里沿用它：状态 + 两个 DOM 槽位，都不含 JSX。
 *
 * 面板本身走 **portal**（画布那边 `createPortal`）：不重写第二份，样式也还在 `.dash` 作用域里
 * （槽位容器带 `dash` 类）。
 */
export type ArtifactsTab = 'artifacts' | 'layers' | 'component'

/** 画布往这一栏里塞内容的两处：图层树 / 组件设置（计数与「全部展开·收起」在面板自己那一行里，不再走栏头）。 */
export type ArtifactsPanelName = 'layers' | 'component'

interface ArtifactsNavState {
  tab: ArtifactsTab
  /** 画布里有页面**正显示着**：navigator 才出现（对话整屏、没有编辑器时都不算）。 */
  pageOpen: boolean
}

let state: ArtifactsNavState = { tab: 'artifacts', pageOpen: false }

const listeners = new Set<() => void>()
const slots = new Map<ArtifactsPanelName, HTMLElement>()
const slotListeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): ArtifactsNavState {
  return state
}

/** 这一栏现在该显示哪一块、有没有页面打开。 */
export function useArtifactsNav(): ArtifactsNavState {
  return useSyncExternalStore(subscribe, getSnapshot)
}

export function setArtifactsTab(tab: ArtifactsTab): void {
  if (state.tab === tab) return
  state = { ...state, tab }
  emit()
}

/** 页面（画布）**显示 / 让位**时调用；关掉时把页签收回「产物」。 */
export function setCanvasPageOpen(pageOpen: boolean): void {
  if (state.pageOpen === pageOpen) return
  state = { ...state, pageOpen, tab: pageOpen ? state.tab : 'artifacts' }
  emit()
}

/**
 * 「关闭页面」这一趟的**收起动画**（用户 2026-11-10："点击产物取消选中的时候也没有动画"）。
 *
 * 关掉 = 离开 `/chat/:sid/canvas/...` 这条路由，四栏那一屏**整个卸载** —— 组件自己没机会播动画。
 * 所以由 `ChatCanvasSplit` 把"播一趟收起"的句柄登记到这里，`ArtifactsPane`（在壳里，拿不到
 * 那个组件）在 `navigate` 之前 `await` 它：动画走完再跳，任何入口触发都有同一段收起。
 * 没有挂载（比如整屏编辑器那条路由）时 resolve 立即返回，调用方照常跳转。
 */
let collapseChatSplit: (() => Promise<void>) | null = null

export function registerChatSplitCollapse(fn: (() => Promise<void>) | null): void {
  collapseChatSplit = fn
}

/** 播一趟"编辑区收起来"；没登记就是空跑。 */
export function playChatSplitCollapse(): Promise<void> {
  return collapseChatSplit ? collapseChatSplit() : Promise.resolve()
}

/** 槽位登记（画布 portal 的落点）。传 null 注销。 */
export function registerArtifactsSlot(panel: ArtifactsPanelName, el: HTMLElement | null): void {
  if (el === null) slots.delete(panel)
  else slots.set(panel, el)
  for (const listener of [...slotListeners]) listener()
}

function subscribeSlots(listener: () => void): () => void {
  slotListeners.add(listener)
  return () => {
    slotListeners.delete(listener)
  }
}

/** 画布侧：拿到这一块的落点（还没有就是 null，别 portal）。 */
export function useArtifactsSlot(panel: ArtifactsPanelName): HTMLElement | null {
  return useSyncExternalStore(subscribeSlots, () => slots.get(panel) ?? null)
}

/**
 * 选中之后页签该不该自动切（用户 2026-11-09："我在编辑器里选中了组件，自动切组件栏"）。
 *
 * 只认**画布上的点选**：在图层树里点一行也是一次选中，但那时把页签抢走会让「图层」
 * 那一栏点一下就跳走 —— 没法用。返回 `null` = 不动。
 */
export function tabAfterSelection(source: 'stage' | 'layers', count: number): 'component' | null {
  if (count === 0) return null
  return source === 'stage' ? 'component' : null
}

/** 读一眼当前状态（非 React 代码 / 用例用；组件里请用 `useArtifactsNav`）。 */
export function readArtifactsNav(): ArtifactsNavState {
  return state
}

/** 测试用：把这一栏的状态复位（每个用例之间）。 */
export function resetArtifactsNav(): void {
  state = { tab: 'artifacts', pageOpen: false }
  collapseChatSplit = null
  slots.clear()
  emit()
  for (const listener of [...slotListeners]) listener()
}
