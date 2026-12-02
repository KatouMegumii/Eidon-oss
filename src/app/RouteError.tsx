import { useRouteError } from 'react-router-dom'
import { CrashFallback } from '../components/states/CrashFallback'

/**
 * 路由级错误页（2026-10-29）。
 *
 * 接的是 **React Router 自己捕获的**渲染异常 —— 主要是外壳（侧栏/顶栏）那一层：
 * 它渲染在 `<Outlet/>` 之外，所以 `ErrorBoundary` 的 `route` 档进不来。
 *
 * 没有这个文件时的实际表现（e2e 冒烟当场抓到）：一片英文开发者页面
 * （"Unexpected Application Error! / Hey developer 👋"），用户不知道发生了什么、
 * 也不知道该复制什么给你。这里换成同一套中文兜底 + 诊断复制。
 */
export function RouteError() {
  const error = useRouteError()
  const e = error instanceof Error ? error : new Error(String(error))
  return (
    <CrashFallback
      scope="shell"
      where="界面"
      message={e.message}
      stack={e.stack}
      onRetry={() => window.location.reload()}
      onReload={() => window.location.reload()}
    />
  )
}
