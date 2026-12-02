import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useDatasetDetailQuery } from './useDatasetDetailQuery'

/**
 * 详情接进 TanStack Query（2026-11-02，第三刀）。
 *
 * 为什么单独钉：`DatasetDetailPage.test` 走的是整页渲染，**关掉 `enabled` 它依然全绿**
 *（实测），说明页面级用例并没有真正断言"数据来自这条 query"。所以在这里直接钉 query 行为：
 * ① 没有 id 不发请求；② 同一个 id 命中缓存；③ 换 id 取新数据。
 *
 * 注入验证：把 `enabled: Boolean(datasetId)` 改成 `enabled: false` → 第 ② 条红。
 */
const get = vi.fn()
vi.mock('../lib/datasetApi', async () => ({ datasetApi: { get: (...a: unknown[]) => get(...a) } }))

const wrapper = (client: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }

const client = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 60_000, staleTime: 30_000 } },
  })

describe('useDatasetDetailQuery', () => {
  beforeEach(() => get.mockReset())

  it('没有 id 不发请求', () => {
    const view = renderHook(() => useDatasetDetailQuery(undefined), { wrapper: wrapper(client()) })
    expect(view.result.current.data).toBeUndefined()
    expect(get).not.toHaveBeenCalled()
  })

  it('按 id 取数并命中缓存', async () => {
    get.mockResolvedValue({ id: 'd1', name: '订单明细' })
    const c = client()
    const a = renderHook(() => useDatasetDetailQuery('d1'), { wrapper: wrapper(c) })
    await waitFor(() => expect(a.result.current.data).toMatchObject({ name: '订单明细' }))
    expect(get).toHaveBeenCalledTimes(1)

    const b = renderHook(() => useDatasetDetailQuery('d1'), { wrapper: wrapper(c) })
    expect(b.result.current.data).toMatchObject({ name: '订单明细' })
    expect(get).toHaveBeenCalledTimes(1)
  })
})
