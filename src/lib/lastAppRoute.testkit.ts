/** `lastAppRoute` 的测试口：清内存 + sessionStorage，不动生产 API。 */
import { lastAppRouteState } from './lastAppRouteStore'

const STORAGE_KEY = 'eidon-last-app-route'

export function resetLastAppRoute(): void {
  lastAppRouteState.last = null
  lastAppRouteState.hydrated = true
  try {
    window.sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}
