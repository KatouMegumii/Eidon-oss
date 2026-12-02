/**
 * `todo_write` —— 多步任务的那张清单（P7 · 规划原语）。
 *
 * 为什么是"整份重发"而不是增量打勾：清单只有一份，模型每次给**当前全貌**，
 * 界面上那张卡片就永远是权威版本 —— 不需要猜"这次是第几条的什么操作"，
 * 也不会因为漏了一条增量而显示成旧计划。DSH 的 `todo_write` 也是这个口径。
 *
 * 落库不另建表：清单是**一次工具调用**，跟着 transcript 存（迁移 042 的整份
 * 会话 JSON）。所以"刷新后还在"是白拿的 —— 卡片本来就画在对话里，重开还在原位。
 *
 * 界面在 `products/agent/TodoCard.tsx`；这里只管形状、边界与工具本身。
 */
import { Type, type Static } from 'typebox'
import type { EidonTool } from './tools'
import type { ChatItem } from './transcript'

export const TODO_STATUSES = ['pending', 'in_progress', 'completed'] as const
export type TodoStatus = (typeof TODO_STATUSES)[number]

/** 一张清单最多几项。再多就不是清单，是需求文档。 */
export const MAX_TODOS = 20
export const MAX_TODO_CHARS = 200

export interface TodoItem {
  content: string
  status: TodoStatus
}

export interface TodoResult {
  todos: TodoItem[]
  counts: Record<TodoStatus, number>
}

const countStatuses = (todos: readonly TodoItem[]): Record<TodoStatus, number> => ({
  pending: todos.filter((todo) => todo.status === 'pending').length,
  in_progress: todos.filter((todo) => todo.status === 'in_progress').length,
  completed: todos.filter((todo) => todo.status === 'completed').length,
})

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

const isStatus = (value: unknown): value is TodoStatus =>
  typeof value === 'string' && (TODO_STATUSES as readonly string[]).includes(value)

/**
 * 收一份清单：丢掉空行、认不出的状态按 `pending` 算、超出上限截断。
 *
 * 与 `askUser.normalizeQuestions` 同一套理由：不是校验 schema，是"离奇输入也不炸"。
 */
export function normalizeTodos(raw: unknown): TodoItem[] {
  if (!Array.isArray(raw)) return []
  const out: TodoItem[] = []
  for (const item of raw.slice(0, MAX_TODOS)) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    const content = typeof record.content === 'string' ? record.content.trim() : ''
    if (content === '') continue
    out.push({
      content: clip(content, MAX_TODO_CHARS),
      status: isStatus(record.status) ? record.status : 'pending',
    })
  }
  return out
}

const todoParams = Type.Object({
  todos: Type.Array(
    Type.Object({
      content: Type.String({ description: '这一项要做什么（短语，一句）' }),
      status: Type.String({
        description: 'pending（没开始）/ in_progress（正在做）/ completed（做完了）',
      }),
    }),
    {
      description:
        `当前清单的**全貌**（≤${MAX_TODOS} 项）。每次更新都整份重发，不是增量；` +
        '同一时刻最多一项 in_progress。全部做完后再发一次全为 completed 的版本。',
    },
  ),
})

type TodoParams = Static<typeof todoParams>

export const todoWriteTool: EidonTool<typeof todoParams, TodoResult> = {
  name: 'todo_write',
  label: '更新计划',
  description:
    '维护这次任务的清单：用户交代了一件需要多步的事，就先把步骤写下来，之后每推进一步' +
    '都**整份重发**最新状态（pending / in_progress / completed）。清单显示在对话里，' +
    '是给用户看的进度，不是给自己的备注。一步就能做完的事不要用。',
  parameters: todoParams,
  // 清单是过程记录，不改用户的数据。
  permission: 'auto',
  execute: async (_toolCallId, params) => {
    const todos = normalizeTodos((params as TodoParams | undefined)?.todos)
    if (todos.length === 0) throw new Error('清单是空的（todos 里没有有效条目）')
    const result: TodoResult = { todos, counts: countStatuses(todos) }
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      details: result,
    }
  },
}

/** 界面上那一行摘要："完成 1/3 · 正在做 读取数据集"。 */
export function summarizeTodos(todos: readonly TodoItem[]): string {
  const counts = countStatuses(todos)
  const current = todos.find((todo) => todo.status === 'in_progress')
  const parts = [`完成 ${counts.completed}/${todos.length}`]
  if (current !== undefined) parts.push(`正在做 ${current.content}`)
  else if (counts.completed === todos.length) parts.push('全部完成')
  return parts.join(' · ')
}

/**
 * 这一段对话**最后一轮**里的那份清单（输入卡上方那张浮窗读它）。
 *
 * 为什么要限定"最后一轮"而不是"最后一条 todo_write"：会话可以长达几十轮，
 * 三天前那张计划一直浮在输入框上方是噪音。新一轮没有写清单，浮窗就自然消失 ——
 * 历史记录仍然在对话里那条工具行上（点开能看）。
 *
 * 只认**已经有结果**的调用（`details` 到了）：还在跑的那次没有清单可画。
 */
export function planForLatestTurn(items: readonly ChatItem[]): TodoItem[] | null {
  let start = 0
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (items[index]?.role === 'user') {
      start = index
      break
    }
  }

  for (let index = items.length - 1; index >= start; index -= 1) {
    const tools = items[index]?.tools ?? []
    for (let tool = tools.length - 1; tool >= 0; tool -= 1) {
      const card = tools[tool]
      if (card === undefined || card.name !== 'todo_write') continue
      const details = card.details
      if (typeof details !== 'object' || details === null) continue
      const todos = normalizeTodos((details as { todos?: unknown }).todos)
      if (todos.length > 0) return todos
    }
  }

  return null
}
