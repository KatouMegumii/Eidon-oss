/**
 * 清单卡片：`todo_write` 的结果（P7 · 规划原语）。
 *
 * 三件事只在这里定：
 * - 状态用**符号 + 字色**表达（圆圈 / 半实心 / 勾），不写"待办""进行中"这些字 ——
 *   行里已经有内容了，再叠一遍状态词只是噪音；
 * - 进行中的那一项是唯一被强调的一行（它回答"现在在做什么"）；
 * - 已完成的划掉（`text-decoration` 只画在内容那截，不连到勾上）。
 */
import { Circle, CircleCheck, CircleDot } from 'lucide-react'
import { asTodoView } from '../../lib/ai/toolViews'

const ICON = {
  pending: Circle,
  in_progress: CircleDot,
  completed: CircleCheck,
} as const

export function TodoBody({ details }: { details: unknown }) {
  const view = asTodoView(details)
  if (view === null) return null

  return (
    <div className="agent-todo">
      {view.todos.map((todo, index) => {
        const Icon = ICON[todo.status]
        return (
          <div
            key={`${todo.content}-${index}`}
            className={`agent-todo__row agent-todo__row--${todo.status}`}
          >
            <Icon size={14} strokeWidth={1.8} className="agent-todo__icon" />
            <span className="agent-todo__text">{todo.content}</span>
          </div>
        )
      })}
    </div>
  )
}
