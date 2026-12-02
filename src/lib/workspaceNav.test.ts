import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { QueryClient } from '@tanstack/react-query'
import type { AgentSession } from './agentSessionApi'
import type { CanvasPage } from './pageApi'

vi.mock('./pageApi', () => ({
  pageApi: { create: vi.fn(), list: vi.fn(), rename: vi.fn(), remove: vi.fn() },
}))
vi.mock('./agentSessionApi', () => ({
  agentSessionApi: { list: vi.fn() },
}))

import { pageApi } from './pageApi'
import { agentSessionApi } from './agentSessionApi'
import { queryKeys } from './queryKeys'
import {
  findCachedPage,
  projectPagesQuery,
  projectSessionsQuery,
  workspaceNav,
} from './workspaceNav'
import { createTestQueryClient } from '../test/renderWithQuery.testkit'

/**
 * 工作台导航的写回动作（服务端数据第 3 步，2026-11-04；原 `pageStore.test` + `workspaceStore.test`）。
 *
 * 原来钉的"过期响应不写进桶"（store 的请求序号）挪到了 `hooks/useWorkspaceNav.test`：
 * 现在是 query 自己作废旧请求，那条用例在 hook 那一层钉。
 */
const api = vi.mocked(pageApi)
const sessionList = vi.mocked(agentSessionApi.list)

const page = (id: string, projectId = 'p1', name = `页面 ${id}`): CanvasPage => ({
  id,
  project_id: projectId,
  name,
  created_at: '2024-01-01 00:00:00',
  updated_at: '2024-01-01 00:00:00',
})

function session(id: string, projectId: string | null = 'p1', title = id): AgentSession {
  return {
    id,
    project_id: projectId,
    title,
    created_at: 1,
    updated_at: 1,
    message_count: 1,
    status: 'done',
    last_run_at: 1,
    last_duration_ms: 1000,
    last_tokens: 10,
    model: null,
    thinking_level: null,
    pinned: false,
    archived: false,
  }
}

let client: QueryClient
/** 跟页面上一样经过 query 拉一次（gcTime 拉长：测试 client 默认 0，没有读者时会被立刻回收）。 */
const loadPages = (projectId: string) =>
  client.fetchQuery({ ...projectPagesQuery(projectId), gcTime: Infinity })
const loadSessions = (projectId: string) =>
  client.fetchQuery({ ...projectSessionsQuery(projectId), gcTime: Infinity })
const pagesIn = (projectId: string) =>
  client.getQueryData<CanvasPage[]>(queryKeys.projectPages(projectId))
const sessionsIn = (projectId: string) =>
  client.getQueryData<AgentSession[]>(queryKeys.projectSessions(projectId))

beforeEach(() => {
  vi.clearAllMocks()
  client = createTestQueryClient()
})

describe('workspaceNav · 页面', () => {
  it('新建：列表已拉到就追加（建完立刻可见）', async () => {
    api.list.mockResolvedValue([page('a')])
    api.create.mockResolvedValue(page('new'))
    await loadPages('p1')

    await workspaceNav(client).createPage('p1')

    expect(pagesIn('p1')?.map((p) => p.id)).toEqual(['a', 'new'])
  })

  it('新建：列表还没拉到就不塞一条（免得看起来"这个项目只有一页"）', async () => {
    api.create.mockResolvedValue(page('new'))

    await workspaceNav(client).createPage('p1')

    expect(pagesIn('p1')).toBeUndefined()
  })

  it('改名：用后端返回的那一行就地替换', async () => {
    api.list.mockResolvedValue([page('a'), page('b')])
    api.rename.mockResolvedValue({ ...page('a'), name: '经营看板' })
    await loadPages('p1')

    await workspaceNav(client).renamePage('a', '经营看板')

    expect(pagesIn('p1')?.map((p) => p.name)).toEqual(['经营看板', '页面 b'])
  })

  it('删除：从所有项目的列表里摘掉（前端不需要事先知道它在哪个项目）', async () => {
    api.list
      .mockResolvedValueOnce([page('a'), page('b')])
      .mockResolvedValueOnce([page('a', 'p2', '跨项目同名 id 不会出现')])
    api.remove.mockResolvedValue(undefined)
    await loadPages('p1')
    await loadPages('p2')

    await workspaceNav(client).removePage('a')

    expect(pagesIn('p1')?.map((p) => p.id)).toEqual(['b'])
    expect(pagesIn('p2')).toEqual([])
  })

  it('findCachedPage 跨项目找得到（AI 上下文取页面名），不为此发请求', async () => {
    api.list.mockResolvedValueOnce([page('a')]).mockResolvedValueOnce([page('b', 'p2', '月报')])
    await loadPages('p1')
    await loadPages('p2')

    expect(findCachedPage('b', client)?.name).toBe('月报')
    expect(findCachedPage('missing', client)).toBeUndefined()
    expect(api.list).toHaveBeenCalledTimes(2)
  })
})

describe('workspaceNav · 会话', () => {
  it('upsert 把会话放到所属项目列表的最前；同 id 更新而不是重复', async () => {
    sessionList.mockResolvedValue([])
    await loadSessions('p1')
    const nav = workspaceNav(client)
    const s1 = session('s1', 'p1', '旧标题')
    nav.upsertSession(s1)
    nav.upsertSession(session('s2', 'p1'))
    nav.upsertSession({ ...s1, title: '新标题' })

    const rows = sessionsIn('p1')
    expect(rows?.map((x) => x.id)).toEqual(['s1', 's2'])
    expect(rows?.[0].title).toBe('新标题')
  })

  it('project_id 为 null 的全局会话不进任何项目', async () => {
    sessionList.mockResolvedValue([])
    await loadSessions('p1')
    workspaceNav(client).upsertSession(session('global', null))
    expect(sessionsIn('p1')).toEqual([])
  })

  it('remove 从所有项目的列表里摘掉（删会话后侧栏不再显示）', async () => {
    sessionList
      .mockResolvedValueOnce([session('s1', 'p1')])
      .mockResolvedValueOnce([session('s2', 'p2')])
    await loadSessions('p1')
    await loadSessions('p2')

    workspaceNav(client).removeSession('s1')

    expect(sessionsIn('p1')).toEqual([])
    expect(sessionsIn('p2')?.map((x) => x.id)).toEqual(['s2'])
  })

  it('findSession 跨项目找得到（切会话时补标题 / 归属）', async () => {
    sessionList
      .mockResolvedValueOnce([session('s1', 'p1')])
      .mockResolvedValueOnce([session('s2', 'p2')])
    await loadSessions('p1')
    await loadSessions('p2')

    const nav = workspaceNav(client)
    expect(nav.findSession('s2')?.project_id).toBe('p2')
    expect(nav.findSession('missing')).toBeUndefined()
  })
})
