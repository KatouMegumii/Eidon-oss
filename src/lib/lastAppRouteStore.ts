/**
 * 「最近应用路由」的唯一状态槽（生产/测试共享）。
 * 生产 `lastAppRoute.ts` 负责读写；测试清理在 `lastAppRoute.testkit.ts`。
 */
export interface LastAppRouteState {
  last: string | null
  hydrated: boolean
}

export const lastAppRouteState: LastAppRouteState = {
  last: null,
  hydrated: false,
}
