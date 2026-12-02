import { QueryClient } from '@tanstack/react-query'

/**
 * 应用唯一一份查询缓存（TanStack Query，2026-11-02）。
 *
 * 放在 `lib` 而不是 `app`：`store` 在改完数据后要 `invalidateQueries`（例如加了/删了项目关联，
 * 使用情况得重算），而 store 不能拿 hook。对外只暴露这一个实例，别在别处再 new。
 * `retry: 1` —— 桌面应用走本地 IPC，失败基本是真错误，不要像 Web 那样重试三次。
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false },
  },
})
