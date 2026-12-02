/**
 * 输入卡上方那一行「目标」（P1，2026-11-13）。
 *
 * 与任务卡同一张状态条（`.agent-dock`：菜单材质 + 发丝边 + `--r-lg`），
 * 行高也一样（36）—— 两张卡叠在一起时节奏相同，不会一张高一张矮。
 *
 * 只有设了目标、且编辑卡没开着的时候出现：图标 + 「目标」+ 一句可省略的内容 + 编辑键。
 * 不铺说明文字 —— 目标本身是用户写的，界面只负责"还看得见、能改"。
 */
import { SquarePen, Target } from 'lucide-react'
import { IconButton } from '../../components/controls/IconButton'
import { setGoalEditing } from '../../lib/ai/goal'
import { useGoal, useGoalEditing } from './useGoal'

export function GoalDock() {
  const goal = useGoal()
  const editing = useGoalEditing()
  if (!goal || editing) return null

  return (
    <section className="agent-dock agent-dock--goal" aria-label="目标">
      <div className="agent-dock__goal">
        <span className="agent-dock__lead" aria-hidden="true">
          <Target size={14} strokeWidth={1.8} />
        </span>
        <span className="agent-dock__title">目标</span>
        <span className="agent-dock__goal-text">{goal}</span>
        <IconButton label="编辑目标" size="sm" variant="quiet" onClick={() => setGoalEditing(true)}>
          <SquarePen size={12} strokeWidth={1.8} aria-hidden="true" />
        </IconButton>
      </div>
    </section>
  )
}
