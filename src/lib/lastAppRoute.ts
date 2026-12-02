/**
 * 「返回应用」该回哪一页。
 *
 * 设置页的返回按钮原来**写死**跳 `/`（首页），而首页是故意留空的 ——
 * 于是"从对话进设置，再返回"得到的是白屏：地址在 `/`、侧栏「会话」还亮着，
 * 看着像对话没加载（2026-10-21 用户报的就是这个）。
 *
 * 这里只记**最近一个非设置路由**：进设置前在哪，返回就回哪。
 * 故意不进 React state —— 它不参与渲染，换页时被动写入即可。
 *
 * 两条口径（都是踩出来的）：
 *   ① **判据用 `isSettingsRoute()`**（唯一那份）：凭证页是 `/credentials`、
 *      **不在** `/settings` 下面却属于设置页族，早先自己写前缀 → 它被当成"应用页"记住，
 *      点返回等于原地跳转（2026-10-22 用户："点击没反应了"）。
 *   ② **记到 `sessionStorage`**：早先只放模块变量，页面一刷新（dev 的 HMR、
 *      用户手按刷新）记忆就没了 → 返回落到 fallback（当时的 `/` = 空白首页，
 *      用户："返回之后…不加载，白屏"）。刷新是同一次会话，记忆本该还在。
 */
import { isSettingsRoute } from './routeUtils'
import { lastAppRouteState } from './lastAppRouteStore'

const STORAGE_KEY = 'eidon-last-app-route'

/**
 * 没记过时回哪：`/chat`（一张能直接发起的对话面），**不是**首页 ——
 * 首页是故意留空的（`HomePage` 只有一只空容器），拿它当兜底等于白屏。
 */
const FALLBACK_APP_ROUTE = '/chat'

function readStored(): string | null {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY)
  } catch {
    // 隐私模式 / 无 window：记不住就记不住，别把返回按钮搞崩。
    return null
  }
}

function hydrate(): void {
  if (lastAppRouteState.hydrated) return
  lastAppRouteState.hydrated = true
  lastAppRouteState.last = readStored()
}

/**
 * 记下当前应用路由（路径 + 查询串）。
 *
 * 设置页自己不算：否则连点两个设置子页之后，"返回应用"会退回上一个设置页。
 */
export function rememberAppRoute(path: string): void {
  hydrate()
  // 只取 pathname 部分做判定：设置页可能带查询串
  const pathname = path.split(/[?#]/)[0] ?? path
  if (isSettingsRoute(pathname)) return
  if (lastAppRouteState.last === path) return
  lastAppRouteState.last = path
  try {
    window.sessionStorage.setItem(STORAGE_KEY, path)
  } catch {
    /* 存不了就算了，内存里那份仍然有效 */
  }
}

/** 最近一个非设置路由；没记过就用 `fallback`（默认 `/chat`）。 */
export function lastAppRoute(fallback = FALLBACK_APP_ROUTE): string {
  hydrate()
  return lastAppRouteState.last ?? fallback
}
