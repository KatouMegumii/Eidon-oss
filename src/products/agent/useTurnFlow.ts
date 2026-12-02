import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  buildFlow,
  buildTurnProcess,
  type FlowTurn,
  type StepGrouping,
} from '../../lib/ai/transcriptFlow'
import type { ChatItem } from '../../lib/ai/transcript'
import type { CollapseTiming } from '../../lib/ai/stepDisplay'

/**
 * 对话的"轮次视图"（2026-10-22 G8：从 `AgentWindow` 那个 927 行的函数里抽出）。
 *
 * 它把扁平的 `items` 装配成渲染序列（`flow`：组 / 正文 / 轮级组头交错），
 * 并维护"整轮过程收起"的**用户覆盖表**：
 * - 用户点过就以他的选择为准（`processCollapsedByTurn`）；
 * - 没点过才按档位（`foldCompletedTurns` / `collapseTiming`）；
 * - 换会话清空覆盖表 —— 同一会话里刷新不重置（那是同一段对话）。
 *
 * 为什么值得单独成文件：这三件事合起来是"一轮怎么读"的**唯一口径**，
 * 而 `flow` 的装配顺序最容易在改动里被悄悄换掉（比如把窗口外的轮次也装配进来，
 * 分页就白做了 —— 见下面对 `visibleItems` 的注释）。
 */
export interface TurnFlowOptions {
  /** **可见窗口**内的条目（不是全部 items）：窗口外的不装配，否则分页白做。 */
  visibleItems: ChatItem[]
  streaming: boolean
  /** 展示档位里的「整轮过程怎么收」。 */
  stepGrouping: StepGrouping
  foldCompletedTurns: boolean
  collapseTiming: CollapseTiming
  /** 换会话时清空"用户手动收起"的覆盖表。 */
  sessionId: string | null
}

export function useTurnFlow({
  visibleItems,
  streaming,
  stepGrouping,
  foldCompletedTurns,
  collapseTiming,
  sessionId,
}: TurnFlowOptions) {
  // 窗口永远是尾巴，所以"最后一轮是否完成"仍然对。
  const turnProcess = useMemo(
    () => buildTurnProcess(visibleItems, streaming),
    [visibleItems, streaming],
  )
  const flow = useMemo(
    () => buildFlow(visibleItems, turnProcess, { stepGrouping }),
    [visibleItems, turnProcess, stepGrouping],
  )
  const latestTurnId = flow.length > 0 ? flow[flow.length - 1].id : null
  const lastItemId = visibleItems.length > 0 ? visibleItems[visibleItems.length - 1].id : null

  const [collapsedByTurn, setCollapsedByTurn] = useState<Map<string, boolean>>(() => new Map())

  const isTurnCollapsed = useCallback(
    (turn: FlowTurn) =>
      shouldCollapseTurn({
        turnId: turn.id,
        complete: turn.info.complete,
        override: collapsedByTurn.get(turn.id),
        foldCompletedTurns,
        collapseTiming,
        latestTurnId,
      }),
    [collapsedByTurn, foldCompletedTurns, collapseTiming, latestTurnId],
  )

  const setTurnCollapsed = useCallback((id: string, collapsed: boolean) => {
    setCollapsedByTurn((prev) => new Map(prev).set(id, collapsed))
  }, [])

  // 换会话时把收起状态清掉；同一段会话里刷新不重置。
  useEffect(() => {
    setCollapsedByTurn((prev) => (prev.size === 0 ? prev : new Map()))
  }, [sessionId])

  return { turnProcess, flow, latestTurnId, lastItemId, isTurnCollapsed, setTurnCollapsed }
}

/**
 * "这一轮的过程要不要收起来"——**纯判定**（从 hook 里抽出来，见 2026-10-22 的取舍：
 * 为了一条判定去引入 `renderHook` 不划算，判定本身才是容易错的地方）。
 *
 * 优先级：用户手动点过 > 档位（不收 / 未完成不收 / `next-input` 档留最新一轮） > 收。
 */
export function shouldCollapseTurn({
  turnId,
  complete,
  override,
  foldCompletedTurns,
  collapseTiming,
  latestTurnId,
}: {
  turnId: string
  complete: boolean
  override: boolean | undefined
  foldCompletedTurns: boolean
  collapseTiming: CollapseTiming
  latestTurnId: string | null
}): boolean {
  if (override !== undefined) return override
  if (!foldCompletedTurns) return false
  if (!complete) return false
  if (collapseTiming === 'next-input' && turnId === latestTurnId) return false
  return true
}
