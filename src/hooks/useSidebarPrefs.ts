/**
 * 侧栏偏好（手动排序 / 折叠 / 置顶）的读取与写回（用户 2026-11-06）。
 *
 * 服务端数据走 TanStack Query（本仓口径）：`save()` 先**乐观写缓存**（点一下立刻生效，
 * 不等一次 IPC 往返），再把后端归一化后的结果盖回来；失败就失效重拉，并说出来 ——
 * 静默失败会让"折叠没记住"变成一个查不出来的 bug。
 */
import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { EMPTY_SIDEBAR_PREFS, sidebarPrefsApi, type SidebarPrefs } from '../lib/sidebarPrefsApi'
import { queryKeys } from '../lib/queryKeys'

/**
 * `onError` 由调用方给（hooks 层不许 import UI，`pnpm arch` 的 hooks-not-to-ui）：
 * 外壳把 toast 递进来，这里只负责"失败要**说出来**"这件事。
 */
export function useSidebarPrefs(onError?: (title: string, detail?: string) => void): {
  prefs: SidebarPrefs
  /** 读回来之前不要拿空偏好去覆盖界面（避免"先展开再收起"的闪一下）。 */
  ready: boolean
  save: (next: SidebarPrefs) => void
} {
  const client = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.sidebarPrefs(),
    queryFn: sidebarPrefsApi.get,
    // 这份东西只有本端会改，没必要每次挂载都重拉。
    staleTime: Infinity,
    retry: false,
  })

  const save = useCallback(
    (next: SidebarPrefs) => {
      client.setQueryData(queryKeys.sidebarPrefs(), next)
      void sidebarPrefsApi
        .set(next)
        .then((saved) => client.setQueryData(queryKeys.sidebarPrefs(), saved))
        .catch((err: unknown) => {
          onError?.('侧栏设置没存上', err instanceof Error ? err.message : undefined)
          void client.invalidateQueries({ queryKey: queryKeys.sidebarPrefs() })
        })
    },
    [client, onError],
  )

  /**
   * 读失败也要 `ready`：否则项目树永远等在一份"没读回来"的偏好上 —— 一个坏设置键
   * 会让整个侧栏一个项目都不显示。失败时按默认值（全展开、不置顶）渲染就对了。
   */
  return {
    prefs: query.data ?? EMPTY_SIDEBAR_PREFS,
    ready: query.data !== undefined || query.isError,
    save,
  }
}
