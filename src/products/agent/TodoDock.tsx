/**
 * 任务浮窗：`todo_write` 那张清单长在**输入卡上方**（P7 · 规划原语）。
 *
 * 照 DSH 的 `TodoPanel`（`conversation.input.dock`）：一张小卡片 —— 标题「任务」+
 * 进度 + 展开箭头，列表在里面滚。**默认收起**：常态只占一行（36px），
 * 想知道细节再点开；它回答的是"现在做到哪一步"，不该抢走正文的注意力。
 *
 * 数据从**这一段对话的最后一轮**里取（`planForLatestTurn`），不是另存一份状态：
 * 清单本来就已经在 transcript 里（跟着那次工具调用落库），浮窗只是同一份数据的
 * 另一个视角 —— 不需要"两边同步"，也不会出现"刷新后浮窗空了、对话里还在"。
 *
 * 新一轮没有写清单，浮窗就自然消失。历史那几条工具行仍然留在对话里（点开能看），
 * 所以浮窗收掉不等于记录丢了。
 */
import { useState } from 'react'
import { ChevronDown, ChevronUp, ListChecks } from 'lucide-react'
import { useAgentStore } from '../../store/agentStore'
import { planForLatestTurn, summarizeTodos, type TodoStatus } from '../../lib/ai/todo'
import { StateDot, type DotState } from './transcriptPrimitives'

const DOT: Record<TodoStatus, DotState> = {
  completed: 'done',
  in_progress: 'ongoing',
  pending: 'idle',
}

const STATUS_LABEL: Record<TodoStatus, string> = {
  completed: '已完成',
  in_progress: '进行中',
  pending: '待处理',
}

export function TodoDock() {
  const items = useAgentStore((state) => state.items)
  const [collapsed, setCollapsed] = useState(true)
  const todos = planForLatestTurn(items)
  if (todos === null) return null

  const bodyId = 'agent-todo-dock-list'

  return (
    <section className="agent-dock agent-dock--todo" aria-label="任务">
      <button
        type="button"
        className="agent-dock__header"
        aria-expanded={!collapsed}
        aria-controls={collapsed ? undefined : bodyId}
        onClick={() => setCollapsed((value) => !value)}
      >
        <span className="agent-dock__lead" aria-hidden="true">
          <ListChecks size={14} strokeWidth={1.8} />
        </span>
        <span className="agent-dock__title">任务</span>
        <span className="agent-dock__progress">{summarizeTodos(todos)}</span>
        <span className="agent-dock__chevron" aria-hidden="true">
          {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </span>
      </button>
      {!collapsed && (
        <ul className="agent-dock__list" id={bodyId}>
          {todos.map((todo, index) => (
            <li
              key={`${todo.content}-${index}`}
              className="agent-dock__row"
              data-status={todo.status}
            >
              <span className="agent-dock__glyph" role="img" aria-label={STATUS_LABEL[todo.status]}>
                <StateDot state={DOT[todo.status]} />
              </span>
              <span className="agent-dock__content">{todo.content}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
