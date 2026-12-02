import { describe, expect, it, vi } from 'vitest'
import {
  formatGoal,
  getGoal,
  isGoalEditing,
  MAX_GOAL_CHARS,
  normalizeGoalInput,
  resetGoal,
  setGoalEditing,
  setGoalValue,
  subscribeGoal,
} from './goal'

describe('normalizeGoalInput —— 一句话，不是需求文档', () => {
  it('去首尾空白', () => {
    expect(normalizeGoalInput('  这周把销售看板搭完  ')).toEqual({ goal: '这周把销售看板搭完' })
  })

  it('空串 = 清掉（null）', () => {
    expect(normalizeGoalInput('   ')).toEqual({ goal: null })
  })

  it('超长如实报错（不静默截断）', () => {
    const long = '目'.repeat(MAX_GOAL_CHARS + 1)
    const out = normalizeGoalInput(long)
    expect('error' in out && out.error).toContain(String(MAX_GOAL_CHARS))
  })

  it('按字符算：300 个汉字是合法的', () => {
    expect(normalizeGoalInput('目'.repeat(MAX_GOAL_CHARS))).toEqual({
      goal: '目'.repeat(MAX_GOAL_CHARS),
    })
  })
})

describe('formatGoal —— 每请求的那一行', () => {
  it('没设就不占 token', () => {
    expect(formatGoal(null)).toBeNull()
    expect(formatGoal('   ')).toBeNull()
  })

  it('原样给，并说明它是跨轮长期目标', () => {
    const line = formatGoal('这周把销售看板搭完') ?? ''
    expect(line).toContain('这周把销售看板搭完')
    expect(line).toContain('跨轮')
  })
})

describe('目标状态（模块级 store）', () => {
  it('改目标会通知订阅者；同值不通知', () => {
    resetGoal()
    const fn = vi.fn()
    const off = subscribeGoal(fn)

    setGoalValue('甲')
    expect(getGoal()).toBe('甲')
    expect(fn).toHaveBeenCalledTimes(1)

    setGoalValue('甲')
    expect(fn).toHaveBeenCalledTimes(1)

    off()
    setGoalValue('乙')
    expect(fn).toHaveBeenCalledTimes(1)
    resetGoal()
  })

  it('reset 把目标与编辑态一起清掉', () => {
    setGoalValue('甲')
    setGoalEditing(true)
    resetGoal()
    expect(getGoal()).toBeNull()
    expect(isGoalEditing()).toBe(false)
  })
})
