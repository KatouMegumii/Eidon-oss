import { Button } from '../controls/Button'
import { writeClipboardText } from '../../lib/clipboardApi'

/**
 * 出错兜底的**展示件**（2026-10-29，交付计划 ③）。
 *
 * 两个入口共用它：
 * - `ErrorBoundary`（class 边界，接组件树里的 render 异常）；
 * - 路由的 `errorElement`（接**外壳自己**的异常 —— 那时 `ErrorBoundary` 还没渲染出来）。
 *
 * 为什么必须两处都有（实测踩到）：`route` 边界包在 `<Outlet/>` 外面，只接页面；
 * 外壳（侧栏/顶栏）抛错时落在 React Router 手里，默认显示的是英文开发者页面
 * （"Unexpected Application Error! / Hey developer 👋"）—— 那不是一个能交付的界面。
 */
export function CrashFallback({
  where,
  message,
  onRetry,
  onReload,
  stack,
  scope,
}: {
  where: string
  message: string
  onRetry?: () => void
  onReload?: () => void
  stack?: string
  scope?: string
}) {
  const copyDiagnostics = async () => {
    const lines = [
      `scope: ${scope ?? 'route'}`,
      `where: ${where}`,
      `time: ${new Date().toISOString()}`,
      `error: ${message}`,
      `ua: ${typeof navigator === 'undefined' ? 'n/a' : navigator.userAgent}`,
      '',
      (stack ?? '（没有 stack）').slice(0, 2000),
    ]
    try {
      await writeClipboardText(lines.join('\n'))
    } catch {
      // 剪贴板不可用时不弹第二个错误（用户仍可截图）。
    }
  }

  return (
    <div className="crash" role="alert">
      <p className="crash__title">{where}出错了</p>
      <p className="crash__reason">{message || '没有错误信息'}</p>
      <div className="crash__actions">
        {onRetry && (
          <Button variant="primary" onClick={onRetry}>
            重试
          </Button>
        )}
        <Button onClick={() => void copyDiagnostics()}>复制诊断信息</Button>
        {onReload && <Button onClick={onReload}>重新加载</Button>}
      </div>
    </div>
  )
}
