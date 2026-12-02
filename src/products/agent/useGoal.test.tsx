import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAgentStore } from '../../store/agentStore'
import { getGoal, resetGoal, setGoalValue } from '../../lib/ai/goal'

vi.mock('../../lib/agentSessionApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/agentSessionApi')>()
  return {
    ...actual,
    agentSessionApi: { ...actual.agentSessionApi, setGoal: vi.fn().mockResolvedValue(true) },
  }
})

import { agentSessionApi } from '../../lib/agentSessionApi'
import { useGoalSync } from './useGoal'

const setGoal = vi.mocked(agentSessionApi.setGoal)

beforeEach(() => {
  vi.clearAllMocks()
  resetGoal()
  useAgentStore.setState({ sessionId: null })
})

describe('useGoalSync —— 目标跟着会话走', () => {
  it('新对话不写库；第一条消息之前设的目标不会被清掉', () => {
    renderHook(() => useGoalSync())
    act(() => setGoalValue('发送前设的目标'))
    expect(getGoal()).toBe('发送前设的目标')
    expect(setGoal).not.toHaveBeenCalled()
  })

  it('会话建出来时把发送前设的目标补存一次', async () => {
    renderHook(() => useGoalSync())
    act(() => setGoalValue('这周把看板搭完'))
    act(() => useAgentStore.setState({ sessionId: 's1' }))

    await waitFor(() => expect(setGoal).toHaveBeenCalledWith('s1', '这周把看板搭完'))
  })

  it('目标一变就落库（工具 / 编辑卡只改进程内状态）', async () => {
    useAgentStore.setState({ sessionId: 's1' })
    renderHook(() => useGoalSync())
    act(() => setGoalValue('新方向'))

    await waitFor(() => expect(setGoal).toHaveBeenCalledWith('s1', '新方向'))
  })

  it('清掉目标 = 落库 NULL；回到新对话时目标不残留', async () => {
    useAgentStore.setState({ sessionId: 's1' })
    renderHook(() => useGoalSync())
    act(() => setGoalValue('甲'))
    await waitFor(() => expect(setGoal).toHaveBeenCalledWith('s1', '甲'))

    act(() => useAgentStore.setState({ sessionId: null }))
    await waitFor(() => expect(getGoal()).toBeNull())
  })
})
