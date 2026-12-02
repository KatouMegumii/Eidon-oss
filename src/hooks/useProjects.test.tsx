import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { AppInvokeError } from '../lib/invoke'
import { type Project } from '../lib/projectApi'
import { queryKeys } from '../lib/queryKeys'
import { createTestQueryClient, queryWrapper } from '../test/renderWithQuery.testkit'
import { useProjectActions, useProjects } from './useProjects'

/**
 * 项目列表走 TanStack Query（服务端数据第 2 步，2026-11-04；原 `projectStore.test`）。
 *
 * 钉三件事：① 读取与报错文案；② 新建 / 改名 / 删除直接写回同一份缓存（不重拉）；
 * ③ 同时挂着的几个读者只发一次请求（原来外壳与 `WorkspaceShell` 各拉一遍）。
 * 原来的 `openProject` 用例删了：那个 action 没有调用方，随 store 一起去掉。
 */
vi.mock('../lib/projectApi', () => ({
  projectApi: {
    create: vi.fn(),
    list: vi.fn(),
    open: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
  },
}))

import { projectApi } from '../lib/projectApi'
const mockApi = vi.mocked(projectApi)

const p1: Project = {
  id: '1',
  name: 'Alpha',
  description: '',
  created_at: '2024-01-01 00:00:00',
  updated_at: '2024-01-01 00:00:00',
  last_opened_at: null,
}

const p2: Project = {
  ...p1,
  id: '2',
  name: 'Beta',
  last_opened_at: '2024-06-01 00:00:00',
}

/** 读者和动作挂在同一个 client 上，跟真实页面一样。 */
async function mountLoaded(projects: Project[]) {
  mockApi.list.mockResolvedValue(projects)
  const client = createTestQueryClient()
  const view = renderHook(() => ({ list: useProjects(), actions: useProjectActions() }), {
    wrapper: queryWrapper(client),
  })
  await waitFor(() => expect(view.result.current.list.projects).toHaveLength(projects.length))
  return { client, view }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useProjects', () => {
  it('读到列表', async () => {
    const { view } = await mountLoaded([p1, p2])
    expect(view.result.current.list.projects.map((p) => p.id)).toEqual(['1', '2'])
    expect(view.result.current.list.error).toBeNull()
  })

  it('失败：后端给的文案原样透出，其它错误给兜底文案', async () => {
    mockApi.list.mockRejectedValue(new AppInvokeError({ code: 'DATABASE', message: '库坏了' }))
    const a = renderHook(() => useProjects(), { wrapper: queryWrapper(createTestQueryClient()) })
    await waitFor(() => expect(a.result.current.error).toBe('库坏了'))

    mockApi.list.mockRejectedValue(new Error('network'))
    const b = renderHook(() => useProjects(), { wrapper: queryWrapper(createTestQueryClient()) })
    await waitFor(() => expect(b.result.current.error).toBe('加载项目失败'))
    expect(b.result.current.projects).toEqual([])
  })

  it('同时挂着的几个读者只发一次请求', async () => {
    mockApi.list.mockResolvedValue([p1])
    const wrapper = queryWrapper(createTestQueryClient())
    const a = renderHook(() => useProjects(), { wrapper })
    const b = renderHook(() => useProjects(), { wrapper })
    await waitFor(() => expect(a.result.current.projects).toHaveLength(1))
    expect(b.result.current.projects).toHaveLength(1)
    expect(mockApi.list).toHaveBeenCalledTimes(1)
  })
})

describe('useProjectActions：改完写回缓存，不重拉', () => {
  it('新建的项目排在最前', async () => {
    mockApi.create.mockResolvedValue(p1)
    const { view } = await mountLoaded([p2])
    await act(() => view.result.current.actions.createProject('Alpha', ''))
    // 缓存的变更通知是批量、异步派发的：等它渲染到读者那边
    await waitFor(() =>
      expect(view.result.current.list.projects.map((p) => p.id)).toEqual(['1', '2']),
    )
    expect(mockApi.list).toHaveBeenCalledTimes(1)
  })

  it('改名原地替换', async () => {
    mockApi.rename.mockResolvedValue({ ...p1, name: 'Alpha Renamed' })
    const { view } = await mountLoaded([p1, p2])
    await act(() => view.result.current.actions.renameProject('1', 'Alpha Renamed'))
    await waitFor(() =>
      expect(view.result.current.list.projects.map((p) => p.name)).toEqual([
        'Alpha Renamed',
        'Beta',
      ]),
    )
    expect(mockApi.list).toHaveBeenCalledTimes(1)
  })

  it('删除从列表里拿掉', async () => {
    mockApi.delete.mockResolvedValue(undefined)
    const { client, view } = await mountLoaded([p1, p2])
    await act(() => view.result.current.actions.deleteProject('1'))
    await waitFor(() => expect(view.result.current.list.projects.map((p) => p.id)).toEqual(['2']))
    // 非 React 的读者（currentView / agentStore）读的就是这一份
    expect(client.getQueryData<Project[]>(queryKeys.projects())?.map((p) => p.id)).toEqual(['2'])
    expect(mockApi.list).toHaveBeenCalledTimes(1)
  })

  it('列表第一次还在拉的时候就新建了：作废那次，拉一份带新项目的', async () => {
    // 那次请求发出时后端还没有新项目；不作废的话它回来就把新项目盖掉了
    let finishFirst: (projects: Project[]) => void = () => {}
    mockApi.list.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))
    mockApi.list.mockResolvedValueOnce([p1, p2])
    mockApi.create.mockResolvedValue(p1)
    const client = createTestQueryClient()
    const view = renderHook(() => ({ list: useProjects(), actions: useProjectActions() }), {
      wrapper: queryWrapper(client),
    })
    await waitFor(() => expect(mockApi.list).toHaveBeenCalledTimes(1))

    await act(() => view.result.current.actions.createProject('Alpha', ''))
    finishFirst([p2])
    await waitFor(() =>
      expect(view.result.current.list.projects.map((p) => p.id)).toEqual(['1', '2']),
    )
    expect(mockApi.list).toHaveBeenCalledTimes(2)
  })
})
