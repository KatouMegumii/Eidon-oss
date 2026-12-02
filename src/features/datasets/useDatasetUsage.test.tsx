import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useDatasetUsage } from './useDatasetUsage'

/**
 * 使用情况接进 TanStack Query（2026-11-02）—— 第一刀。
 *
 * 钉住三件事：① 按 id 缓存（切回来不重取）；② `enabled`：没有 id 不发请求；
 * ③ 换 id 会取新数据。原来的 `seq` 竞态守卫由 query 自己保证（同 key 合并、只留最新）。
 * 注入验证：把 `enabled: Boolean(datasetId)` 去掉 → 第 ② 条红。
 */
const usage = vi.fn()
vi.mock('../../lib/datasetApi', async () => ({
  datasetApi: { usage: (...args: unknown[]) => usage(...args) },
}))

const wrapper = (client: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }

const client = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 60_000, staleTime: 30_000 } },
  })

describe('useDatasetUsage', () => {
  beforeEach(() => usage.mockReset())

  it('没有 datasetId 不发请求（enabled）', async () => {
    const c = client()
    const view = renderHook(() => useDatasetUsage(undefined), { wrapper: wrapper(c) })
    expect(view.result.current.data).toBeUndefined()
    expect(usage).not.toHaveBeenCalled()
  })

  it('同一个 id 第二次挂载命中缓存（不重取）', async () => {
    usage.mockResolvedValue({ referenced_by_projects: ['p1'] })
    const c = client()
    const a = renderHook(() => useDatasetUsage('d1'), { wrapper: wrapper(c) })
    await waitFor(() => expect(a.result.current.data).toEqual({ referenced_by_projects: ['p1'] }))
    expect(usage).toHaveBeenCalledTimes(1)

    const b = renderHook(() => useDatasetUsage('d1'), { wrapper: wrapper(c) })
    expect(b.result.current.data).toEqual({ referenced_by_projects: ['p1'] })
    expect(usage).toHaveBeenCalledTimes(1)
  })

  it('换 id 取新数据；切回来仍是缓存里的那份', async () => {
    usage.mockImplementation(async (id: string) => ({ referenced_by_projects: [id] }))
    const c = client()
    const view = renderHook(({ id }: { id: string }) => useDatasetUsage(id), {
      wrapper: wrapper(c),
      initialProps: { id: 'd1' },
    })
    await waitFor(() =>
      expect(view.result.current.data).toEqual({ referenced_by_projects: ['d1'] }),
    )

    view.rerender({ id: 'd2' })
    await waitFor(() =>
      expect(view.result.current.data).toEqual({ referenced_by_projects: ['d2'] }),
    )

    view.rerender({ id: 'd1' })
    expect(view.result.current.data).toEqual({ referenced_by_projects: ['d1'] })
    expect(usage).toHaveBeenCalledTimes(2)
  })
})
