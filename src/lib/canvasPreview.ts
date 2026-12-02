import { useSyncExternalStore } from 'react'

/**
 * 「页面编辑器是不是在预览」—— 外壳要知道的一件事（用户 2026-11-09）。
 *
 * 预览的口径：**占满右侧整个视区**。四栏那一屏里的对话竖栏、右侧「产物」栏在预览期间都让位，
 * 退出预览回到进去时的样子（两栏的宽度 / 展开状态 / 页签全都**没动过**，只是不画）。
 *
 * 为什么是一个模块级小 store：状态在**画布产品**里（`useCanvasEditor` 的 `preview`，顶栏那枚开关），
 * 而要让位的是**外壳**（`ChatCanvasSplit` 的对话栏、`useArtifactsPanel` 的产物栏）——
 * 一边是产品、一边是外壳，产品不许被外壳 import（`productBoundary.test.ts`）。
 * 与 `lib/artifactsNav` 同一条老路：模块级状态 + `useSyncExternalStore`，不含 JSX。
 */
let previewing = false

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
  return previewing
}

/** 画布进 / 出预览时调（`CanvasWorkbench` 的 effect）。离开编辑器时会被复位。 */
export function setCanvasPreview(on: boolean): void {
  if (previewing === on) return
  previewing = on
  emit()
}

/** 用例之间的复位（模块级状态，不清会串到下一条）。 */
export function resetCanvasPreview(): void {
  setCanvasPreview(false)
}

/** 外壳看这个：现在是不是"预览占满右侧"。 */
export function useCanvasPreview(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot)
}
