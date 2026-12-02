import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useWorkspaceHealth } from './useWorkspaceHealth'
import { workspaceApi, type WorkspaceHealth } from '../../../lib/workspaceApi'

vi.mock('../../../lib/workspaceApi', () => ({
  workspaceApi: { health: vi.fn(), repair: vi.fn() },
}))

/**
 * 自检「不在每次打开页面时重跑」（用户 2026-11-17："为啥一直显示检查于刚刚"）。
 *
 * 后端每次执行都会把 `checked_at` 写成当前时间，所以"挂载就重查"会让那一行永远显示
 * "刚刚"。这里钉住：同一份缓存里已经有结果时，重新进入设置页**不再**发请求。
 */

const health: WorkspaceHealth = {
  root: '/Users/me/Eidon',
  name: '我的工作区',
  schema_version: 1,
  projects: 1,
  pages: 1,
  versions: 1,
  sessions: 1,
  datasets: 1,
  issues: [],
  issues_truncated: false,
  checked_at: Math.floor(Date.now() / 1000) - 3600,
}

function client(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: Infinity } },
  })
}

function wrapper(c: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={c}>{children}</QueryClientProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(workspaceApi.health).mockResolvedValue(health)
})

describe('useWorkspaceHealth', () => {
  it('已经查过就复用缓存：再次挂载不再发请求、时间保持原样', async () => {
    const c = client()
    const first = renderHook(() => useWorkspaceHealth(), { wrapper: wrapper(c) })
    await waitFor(() => expect(first.result.current.health).toBeDefined())
    expect(workspaceApi.health).toHaveBeenCalledTimes(1)

    first.unmount()
    const second = renderHook(() => useWorkspaceHealth(), { wrapper: wrapper(c) })
    await waitFor(() => expect(second.result.current.health).toBeDefined())
    // 关键断言：没有第二次请求 —— 否则 checked_at 会被刷成"刚刚"
    expect(workspaceApi.health).toHaveBeenCalledTimes(1)
    expect(second.result.current.health?.checked_at).toBe(health.checked_at)
  })

  it('点「重新检查」才会重查', async () => {
    const c = client()
    const { result } = renderHook(() => useWorkspaceHealth(), { wrapper: wrapper(c) })
    await waitFor(() => expect(result.current.health).toBeDefined())

    result.current.refresh()
    await waitFor(() => expect(workspaceApi.health).toHaveBeenCalledTimes(2))
  })
})
