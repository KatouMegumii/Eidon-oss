import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react'

/**
 * Page Context Node bridge — lets a route page replace the topbar's `current`
 * segment with a custom node (e.g. a clickable dataset name for rename), while
 * the shell keeps rendering the parent ("数据集 / ") and separator.
 *
 * This file is JSX-free (hooks/context only) so the fast-refresh rule stays
 * satisfied; the provider/slot components live in `PageContext.tsx`.
 */

export const PageContextNodeContext = createContext<ReactNode>(null)
export const PageContextSetContext = createContext<(node: ReactNode) => void>(() => {})

/** Inject a node that replaces the topbar's current-title segment. */
export function usePageContextNode(node: ReactNode) {
  const set = useContext(PageContextSetContext)
  useLayoutEffect(() => {
    set(node)
    return () => set(null)
  }, [set, node])
}

/** Read the current override node (used by the shell's context slot). */
export function usePageContextNodeValue(): ReactNode {
  return useContext(PageContextNodeContext)
}

/**
 * 顶栏显隐 bridge —— 新建对话是一张"发起面"，顶上那句「新建对话」没有动作、
 * 也没有上下文（用户 2026-10-19："这个 topbar 就不要再显示了"）。
 *
 * 只是**不画标题栏**：外壳仍留一条透明的拖拽带，窗口还得能拖。
 */
export const TopbarHiddenContext = createContext(false)
export const TopbarHiddenSetContext = createContext<(hidden: boolean) => void>(() => {})

/** 让当前页隐藏顶栏；卸载时自动恢复。 */
export function useHideTopbar(hidden = true) {
  const set = useContext(TopbarHiddenSetContext)
  useLayoutEffect(() => {
    set(hidden)
    return () => set(false)
  }, [set, hidden])
}

/** 读当前页是否要隐藏顶栏（外壳用）。 */
export function useTopbarHidden(): boolean {
  return useContext(TopbarHiddenContext)
}

/**
 * 当前项目 bridge —— 让"外壳右侧产物栏"知道这一页属于哪个项目。
 *
 * 为什么要页面自己报：`/chat/:id` 只有会话 id，会话 → 项目那层映射在 agent 产品里
 * （`agentStore.sessionProjectId`），外壳不认识产品，也不该为了一个栏去 import 它。
 * 页面本来就知道自己要显示在哪个项目下，报一次最省事，也天然是响应式的（走 context）。
 *
 * 路由里就带项目的页面（`/projects/:id`）不用报 —— 外壳直接从 pathname 取。
 */
export const PageProjectContext = createContext<string | null>(null)
export const PageProjectSetContext = createContext<(id: string | null) => void>(() => {})

/** 页面声明"我在哪个项目里"；卸载时清掉。 */
export function usePageProject(projectId: string | null) {
  const set = useContext(PageProjectSetContext)
  useLayoutEffect(() => {
    set(projectId)
    return () => set(null)
  }, [set, projectId])
}

/** 读当前页声明的项目（外壳用）。 */
export function usePageProjectValue(): string | null {
  return useContext(PageProjectContext)
}
