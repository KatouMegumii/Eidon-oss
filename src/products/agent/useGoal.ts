/**
 * 「目标」的订阅与生命周期（P1，2026-11-13）。
 *
 * 目标是这一段对话的跨轮方向：存在会话上（迁移 051），界面上是输入卡上方的一行。
 * 状态本身在 `lib/ai/goal.ts` 的模块级 store（请求路径要同步读），这里只做订阅与同步。
 */
import { useEffect, useSyncExternalStore } from 'react'
import { agentSessionApi } from '../../lib/agentSessionApi'
import { useAgentStore } from '../../store/agentStore'
import { getGoal, isGoalEditing, resetGoal, subscribeGoal } from '../../lib/ai/goal'

/** 当前目标（`null` = 没设）。 */
export function useGoal(): string | null {
  return useSyncExternalStore(subscribeGoal, getGoal)
}

/** 目标编辑卡是否开着。 */
export function useGoalEditing(): boolean {
  return useSyncExternalStore(subscribeGoal, isGoalEditing)
}

/**
 * 让模块里的目标跟着会话走。
 *
 * 两条 effect 分工，**不能合成一条**：
 * 1. 只在 `sessionId` 变化时跑：切到"新对话"就清掉（不把上一段的方向带进新话题）。
 *    如果它也跟着 goal 跑，用户在**第一条消息之前**设的目标会被自己清掉。
 * 2. `sessionId` 或 `goal` 变了就落库：编辑卡与 `set_goal` 工具都只改进程内状态，
 *    持久化只有这一条路；第一段会话建出来时也靠它把"发送前设的目标"补存。
 *
 * 会话加载由 `agentSessionApi.load` 把目标灌回来，这里会再把同一个值写一次 ——
 * 幂等的一条 UPDATE，换"不用维护'这个值是不是已经存过'的第二份状态"。
 */
export function useGoalSync(): void {
  const sessionId = useAgentStore((s) => s.sessionId)
  const goal = useGoal()

  useEffect(() => {
    if (!sessionId) resetGoal()
  }, [sessionId])

  useEffect(() => {
    if (!sessionId) return
    void agentSessionApi.setGoal(sessionId, goal).catch(() => {})
  }, [sessionId, goal])
}
