import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * 改完数据后把结果写回一份**列表**缓存（建完 / 改名 / 删除立刻可见，不重拉整个列表）。
 *
 * 列表还没拉到时没有可改的那份：作废正在飞的那次（它发出时后端还没有这次改动，回来会把改动
 * 盖掉），再重拉。只 `invalidate` 不够：首次加载还没有数据时，它会并进那次请求而不是重发。
 * 也不能直接塞一份只含这一条的列表 —— 那会让人以为"这个项目只有这一条"。
 */
export function updateCachedList<T>(
  client: QueryClient,
  queryKey: QueryKey,
  fn: (rows: T[]) => T[],
): void {
  if (client.getQueryData<T[]>(queryKey) === undefined) {
    void client.cancelQueries({ queryKey }).then(() => client.invalidateQueries({ queryKey }))
    return
  }
  client.setQueryData<T[]>(queryKey, (old) => (old ? fn(old) : old))
}
