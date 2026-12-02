import { useEffect, useSyncExternalStore } from 'react'

/**
 * 四栏那一屏里「对话栏」收起没有（用户 2026-11-19："再点一下会话就把会话栏关掉"）。
 *
 * 口径（用户给的图）：
 * - 图一，只有对话（`/chat/:sid`，没有打开页面）：再点同一个会话 = **什么都不发生**；
 * - 图二，四栏（`/chat/:sid/canvas/:pid/:pageId`）：再点同一个会话 = **对话那栏收起来**，
 *   屏幕上只剩「侧栏 | 画板 | 产物栏」；再点一次原地恢复；
 * - 换一段会话 = 按原来的窄布局打开（收起**不跟着带到新会话**）。
 *
 * 为什么是一个模块级小 store：点的那一下在**侧栏**（`components/layout`），要收的是**四栏**
 * （`app/ChatCanvasSplit`）—— 与 `lib/artifactsNav` / `lib/canvasPreview` 同一条老路：
 * 模块级状态 + `useSyncExternalStore`，不含 JSX。真正的开合判据（在不在四栏、是不是
 * 「对话整屏」/ 预览）由 `ChatCanvasSplit` 自己拿，这里只存一个布尔。
 */
let closed = false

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

function getSnapshot(): boolean {
  return closed
}

/** 侧栏点会话、四栏自己复位时调。同值不通知（免得白渲染一圈）。 */
export function setChatColumnClosed(next: boolean): void {
  if (closed === next) return
  closed = next
  emit()
}

/**
 * "再点一下当前这段会话"：按下那一刻还开着 = 收起，收着 = 恢复。
 * 谁来点、点了算不算（只有四栏常态算）由 `ChatCanvasSplit` 决定。
 */
export function toggleChatColumn(): void {
  setChatColumnClosed(!closed)
}

/** 四栏看这个：现在是不是把对话栏收起来了。 */
export function useChatColumnClosed(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot)
}

/**
 * 四栏那一屏自己接的：**收起只属于当下这次"看画板"** —— 换一段会话、进出这一屏都按原来的
 * 窄布局回来；「对话整屏」/ 预览时也不留这个状态（展开键画在对话栏头里，收起来会成死结 ——
 * 页面里那条 `if (columnClosed && (expanded || previewing))` 复位就是这一条）。
 *
 * 放在这里而不是页面文件：`pageWiring.test.ts` 压着路由页 ≤200 行，页面只该接线。
 */
export function useChatColumnClosedInSplit(
  /** 地址里的会话 id（换一段就复位）。 */
  sessionId: string | undefined,
): boolean {
  const closed = useChatColumnClosed()
  useEffect(() => {
    setChatColumnClosed(false)
    return () => setChatColumnClosed(false)
  }, [sessionId])
  return closed
}
