import { beforeEach, describe, expect, it } from 'vitest'
import { getGoal, resetGoal, setGoalValue } from './goal'
import { clearGoalTool, setGoalTool } from './goalTools'

const run = <T>(
  tool: { execute: (...a: never[]) => Promise<unknown> },
  args: unknown,
): Promise<{ content: { text: string }[]; details: T }> =>
  tool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: T
  }>

beforeEach(() => resetGoal())

describe('set_goal —— 模型可以把方向写下来', () => {
  it('去空白、写进目标状态，并回一句确认', async () => {
    const result = await run<{ goal: string | null }>(setGoalTool, {
      text: '  这周把销售看板搭完  ',
    })
    expect(result.details.goal).toBe('这周把销售看板搭完')
    expect(getGoal()).toBe('这周把销售看板搭完')
    expect(result.content[0].text).toContain('这周把销售看板搭完')
  })

  it('覆盖旧目标（同一段对话换方向）', async () => {
    setGoalValue('旧目标')
    await run(setGoalTool, { text: '新目标' })
    expect(getGoal()).toBe('新目标')
  })

  it('空 / 超长都如实报错，不改现状', async () => {
    setGoalValue('保持原样')
    await expect(run(setGoalTool, { text: '   ' })).rejects.toThrow(/不能为空|clear_goal/)
    await expect(run(setGoalTool, { text: '目'.repeat(301) })).rejects.toThrow(/300/)
    expect(getGoal()).toBe('保持原样')
  })

  it('会话状态，不需要确认卡', () => {
    expect(setGoalTool.permission).toBe('auto')
    expect(clearGoalTool.permission).toBe('auto')
  })
})

describe('clear_goal —— 没有目标时如实说没有', () => {
  it('清掉已有目标', async () => {
    setGoalValue('甲')
    const result = await run<{ goal: string | null }>(clearGoalTool, {})
    expect(getGoal()).toBeNull()
    expect(result.details.goal).toBeNull()
    expect(result.content[0].text).toContain('已清掉')
  })

  it('本来就没有 → 说本来就没有，不假装清掉', async () => {
    const result = await run(clearGoalTool, {})
    expect(result.content[0].text).toContain('本来就没有')
  })
})
