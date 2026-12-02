import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useSidebarAnimWindow } from './useSidebarAnimWindow'
import { SIDEBAR_ANIM_MS } from '../lib/anim'

/**
 * 「侧栏正在收起 / 展开」那个窗口的开关（2026-11-06）。
 *
 * 它存在的唯一理由：顶栏 context 的内边距要在**这段窗口**里才做补间，而且必须跟着
 * 真实动画结束 —— 早一帧/晚一帧都会被看成"末尾又跳一下"。所以两个入口都要钉住：
 * 动画结束 → 立刻关；没人来收尾（动画没跑 / 被取消）→ 兜底计时器关。
 */
describe('侧栏动画窗口', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('开窗口后不自己关（等动画结束）', () => {
    const { result } = renderHook(() => useSidebarAnimWindow())

    act(() => result.current.begin())
    expect(result.current.animating).toBe(true)

    // 动画还没结束，不能提前关（提前关 = 补间被切断，末尾跳一下）
    act(() => void vi.advanceTimersByTime(SIDEBAR_ANIM_MS - 40))
    expect(result.current.animating).toBe(true)
  })

  it('动画结束 → 立刻关', () => {
    const { result } = renderHook(() => useSidebarAnimWindow())
    act(() => result.current.begin())
    act(() => result.current.finish())
    expect(result.current.animating).toBe(false)
  })

  it('兜底：动画没跑起来（收不到 finish）也会关，不会一直开着', () => {
    const { result } = renderHook(() => useSidebarAnimWindow())
    act(() => result.current.begin())
    act(() => void vi.advanceTimersByTime(SIDEBAR_ANIM_MS + 200))
    expect(result.current.animating).toBe(false)
  })

  it('卸载后不会再有计时器往组件里写状态', () => {
    const { result, unmount } = renderHook(() => useSidebarAnimWindow())
    act(() => result.current.begin())
    unmount()
    expect(() => vi.advanceTimersByTime(SIDEBAR_ANIM_MS + 500)).not.toThrow()
  })
})
