/**
 * 「目标」的两枚工具（P1，2026-11-13）：`set_goal` / `clear_goal`。
 *
 * 为什么要有：目标原来只能用户从「+ → 目标」自己填，模型顶多**读**到它 ——
 * 用户说"这周把销售看板搭完"时，它只能回一句"好的"，目标卡还是空的。
 * 这两枚工具让对话本身能把方向定下来，跟 `todo_write` 一样属于**会话状态**，
 * 不是用户的数据资产：改了立刻显示在输入卡上方，用户能直接改回去。
 *
 * 所以是 `auto`（不需要确认卡），但工具说明里写死了"别自己编目标、拿不准先问"。
 */
import { Type, type Static } from 'typebox'
import { getGoal, normalizeGoalInput, setGoalValue } from './goal'
import type { EidonTool } from './tools'

export interface GoalToolResult {
  goal: string | null
}

const setGoalParams = Type.Object({
  text: Type.String({
    description: '这段对话的长期目标（一句话，≤300 字；用户原话或它的压缩版）',
  }),
})

export const setGoalTool: EidonTool<typeof setGoalParams, GoalToolResult> = {
  name: 'set_goal',
  label: '设定目标',
  description:
    '把用户**长期的方向**写成这段对话的「目标」（跨轮有效、重开还在）。' +
    '用户说"这周把…做完 / 接下来都按… / 帮我记住这次的目标"时用；' +
    '目标变了直接再调用一次覆盖。它显示在输入卡上方、用户能直接改，' +
    '所以不要自己编一个目标 —— 拿不准先问。不再需要时用 clear_goal。',
  parameters: setGoalParams,
  permission: 'auto',
  execute: async (_toolCallId, params) => {
    const normalized = normalizeGoalInput((params as Static<typeof setGoalParams>).text)
    if ('error' in normalized) throw new Error(normalized.error)
    if (normalized.goal === null) {
      throw new Error('目标不能为空（要清掉请用 clear_goal）')
    }
    setGoalValue(normalized.goal)
    return {
      content: [{ type: 'text', text: `已设为目标：${normalized.goal}` }],
      details: { goal: normalized.goal },
    }
  },
}

const clearGoalParams = Type.Object({})

export const clearGoalTool: EidonTool<typeof clearGoalParams, GoalToolResult> = {
  name: 'clear_goal',
  label: '清掉目标',
  description:
    '用户说"这个目标不用了 / 换个方向"时，把这段对话的目标清掉。' +
    '本来就没设目标就如实说，不要假装清掉了什么。',
  parameters: clearGoalParams,
  permission: 'auto',
  execute: async () => {
    if (getGoal() === null) {
      return {
        content: [{ type: 'text', text: '本来就没有设目标' }],
        details: { goal: null },
      }
    }
    setGoalValue(null)
    return {
      content: [{ type: 'text', text: '已清掉目标' }],
      details: { goal: null },
    }
  },
}
