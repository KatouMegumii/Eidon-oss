import type { ReactElement, ReactNode } from 'react'
import { render, type RenderOptions } from '@testing-library/react'
import { QueryClient, QueryClientProvider, type QueryKey } from '@tanstack/react-query'

/**
 * 带 TanStack Query 的测试渲染器（2026-11-02）。
 *
 * 页面一旦读了 query（`useDatasetUsage` 这种），测试就必须有 provider，否则报
 * "No QueryClient set"。收成一处，别让每个测试文件各搭一遍。
 * 默认 `retry:false`（失败立刻可见）+ `gcTime:0`（用例之间不串缓存）。
 */
export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false },
    },
  })
}

/**
 * 往缓存里预先放一份数据（相当于原来的 `useXxxStore.setState(...)`）。
 * 这一份设成永不过期、不回收：否则测试 client 的 `staleTime:0` 会让组件一挂载就重拉，把种子盖掉。
 */
export function seedQuery<T>(client: QueryClient, queryKey: QueryKey, data: T): QueryClient {
  client.setQueryDefaults(queryKey, { staleTime: Infinity, gcTime: Infinity })
  client.setQueryData(queryKey, data)
  return client
}

/** `renderHook` 用的 wrapper：传同一个 client，多个 hook 就共用一份缓存。 */
export function queryWrapper(client: QueryClient) {
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

export function renderWithQuery(
  ui: ReactElement,
  options?: Omit<RenderOptions, 'wrapper'> & { client?: QueryClient },
) {
  const client = options?.client ?? createTestQueryClient()
  const wrapper = queryWrapper(client)
  return { client, ...render(ui, { ...options, wrapper }) }
}
