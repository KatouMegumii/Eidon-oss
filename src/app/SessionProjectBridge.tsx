import { useEffect } from 'react'
import { useAgentStore } from '../store/agentStore'
import { usePageProject } from '../components/layout/usePageContext'
import { registerSessionProjectSource } from '../lib/bridges'

/**
 * 把"当前这一页属于哪个项目"报给外壳（右侧产物栏要用，用户 2026-11-06）。
 *
 * 为什么放在 app 层：会话 → 项目那层映射在 agent 的 store 里，而 `components/layout`
 * **不许** import 产品/应用状态（外壳不认识具体功能）。路由页又卡在 200 行的预算里
 * （`pageWiring.test.ts`），往里加两行就超。由 app 层组装是最小的一刀：
 * 产品只负责渲染自己，装配的活儿归 app。
 *
 * 本身不渲染任何东西，挂在 `/chat` 路由上即可。
 */
export function SessionProjectBridge() {
  const projectId = useAgentStore((s) => s.sessionProjectId)
  usePageProject(projectId)

  /**
   * 也给 agent 一条只读的「会话 → 项目」源。
   *
   * 对话页的地址只有会话 id，而 AI 的工具（`list_pages` / `create_page`）要项目 id；
   * 没有这条源时它们只会说"当前不在任何项目里"。`lib` 不能直接 import store（会成环），
   * 所以由 app 层登记 —— 与 PageContext 用的是同一份 store 状态。
   */
  useEffect(
    () =>
      registerSessionProjectSource((id) => {
        const state = useAgentStore.getState()
        if (state.sessionId === id) return state.sessionProjectId
        return state.sessions.find((item) => item.id === id)?.project_id ?? null
      }),
    [],
  )
  return null
}
