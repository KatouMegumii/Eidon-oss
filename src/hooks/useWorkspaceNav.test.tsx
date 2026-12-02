import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { AgentSession } from '../lib/agentSessionApi'
import type { CanvasPage } from '../lib/pageApi'

vi.mock('../lib/pageApi', () => ({
  pageApi: { create: vi.fn(), list: vi.fn(), rename: vi.fn(), remove: vi.fn() },
}))
vi.mock('../lib/agentSessionApi', () => ({
  agentSessionApi: { list: vi.fn() },
}))

import { pageApi } from '../lib/pageApi'
import { agentSessionApi } from '../lib/agentSessionApi'
import { createTestQueryClient, queryWrapper } from '../test/renderWithQuery.testkit'
import { useProjectChildren, useProjectPages } from './useWorkspaceNav'

/**
 * 工作台导航的读取（服务端数据第 3 步，2026-11-04）。写回动作在 `lib/workspaceNav.test`。
 */
const pageList = vi.mocked(pageApi.list)
const sessionList = vi.mocked(agentSessionApi.list)

const page = (id: string, projectId = 'p1'): CanvasPage => ({
  id,
  project_id: projectId,
  name: `页面 ${id}`,
  created_at: '2024-01-01 00:00:00',
  updated_at: '2024-01-01 00:00:00',
})

const session = (id: string, projectId = 'p1') =>
  ({ id, project_id: projectId, title: id }) as AgentSession

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useProjectPages', () => {
  it('没有项目 id 不发请求', () => {
    const view = renderHook(() => useProjectPages(undefined), {
      wrapper: queryWrapper(createTestQueryClient()),
    })
    expect(view.result.current.pages).toBeUndefined()
    expect(pageList).not.toHaveBeenCalled()
  })

  it('读到列表；没读到之前是 undefined（"这一页是不是没了"要等列表拉到）', async () => {
    pageList.mockResolvedValue([page('a')])
    const view = renderHook(() => useProjectPages('p1'), {
      wrapper: queryWrapper(createTestQueryClient()),
    })
    expect(view.result.current.pages).toBeUndefined()
    await waitFor(() => expect(view.result.current.pages?.map((p) => p.id)).toEqual(['a']))
    expect(pageList).toHaveBeenCalledWith('p1')
  })

  it('读失败：落后端给的原因', async () => {
    pageList.mockRejectedValue(new Error('boom'))
    const view = renderHook(() => useProjectPages('p1'), {
      wrapper: queryWrapper(createTestQueryClient()),
    })
    await waitFor(() => expect(view.result.current.error).toBe('boom'))
    expect(view.result.current.pages).toBeUndefined()
  })

  it('过期响应不落地：重拉时先发的慢请求后回来，作废', async () => {
    // 原来 store 里靠"请求序号"保证；现在是 query 重拉时作废旧请求
    const slow = deferred<CanvasPage[]>()
    pageList
      .mockResolvedValueOnce([page('a')])
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce([page('fresh')])
    const view = renderHook(() => useProjectPages('p1'), {
      wrapper: queryWrapper(createTestQueryClient()),
    })
    await waitFor(() => expect(view.result.current.pages).toHaveLength(1))

    act(() => view.result.current.reload()) // 慢的那个
    act(() => view.result.current.reload()) // 后来的覆盖它
    await waitFor(() => expect(view.result.current.pages?.map((p) => p.id)).toEqual(['fresh']))
    await act(async () => slow.resolve([page('stale')]))

    expect(view.result.current.pages?.map((p) => p.id)).toEqual(['fresh'])
  })
})

describe('useProjectChildren', () => {
  it('只拉展开的项目；收起的照样读得到之前拉过的那份', async () => {
    pageList.mockImplementation(async (id) => [page(`${id}-page`, id)])
    sessionList.mockImplementation(async (id) => [session(`${id}-chat`, id)])
    const client = createTestQueryClient()
    const view = renderHook(
      ({ open }: { open: { p1: boolean; p2: boolean } }) => ({
        p1: useProjectChildren('p1', open.p1),
        p2: useProjectChildren('p2', open.p2),
      }),
      { wrapper: queryWrapper(client), initialProps: { open: { p1: true, p2: false } } },
    )
    await waitFor(() => expect(view.result.current.p1.pages).toHaveLength(1))
    expect(view.result.current.p1.sessions.map((s) => s.id)).toEqual(['p1-chat'])
    expect(view.result.current.p2.pages).toEqual([])
    expect(pageList).not.toHaveBeenCalledWith('p2')
    expect(sessionList).not.toHaveBeenCalledWith('p2')

    // 收起 p1：不再请求，但子项不能先空掉（收起动画还要画它们）
    pageList.mockClear()
    view.rerender({ open: { p1: false, p2: false } })
    expect(view.result.current.p1.pages.map((p) => p.id)).toEqual(['p1-page'])
    expect(pageList).not.toHaveBeenCalled()
  })

  it('对话读不到就当没有对话：页面照常显示，不空掉整棵树', async () => {
    pageList.mockResolvedValue([page('a')])
    sessionList.mockRejectedValue(new Error('boom'))
    const view = renderHook(() => useProjectChildren('p1', true), {
      wrapper: queryWrapper(createTestQueryClient()),
    })
    await waitFor(() => expect(view.result.current.pages).toHaveLength(1))
    await waitFor(() => expect(sessionList).toHaveBeenCalled())
    expect(view.result.current.sessions).toEqual([])
  })
})
