import { useEffect, useState } from 'react'
import { isMac } from './platform'

/**
 * useIsFullscreen — true when the Tauri window is in native fullscreen
 * (macOS: 交通灯消失、Windows: 最大化不算全屏，只在 F11 触发的沉浸模式返回 true).
 *
 * macOS 全屏后原生红绿灯会消失，webview 的 topbar chrome 需要自动左移
 * 补上腾出的空间。Windows 无红绿灯 → hook 直接返回 false（noop），不影响
 * Windows 的布局。
 *
 * 实现细节：
 *   - 通过 dynamic import 拿 @tauri-apps/api/window（避免在测试环境导入
 *     真实模块导致 vitest 抱怨）。
 *   - 监听 tauri://resize 事件（全屏/退出全屏都会触发 resize）。
 *   - 首次挂载查一次 isFullscreen()。
 */
export function useIsFullscreen(): boolean {
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    // 非 macOS 直接跳过 —— 全屏对 Windows/Linux chrome 布局无影响。
    if (!isMac) return
    let cancelled = false
    let unlisten: (() => void) | undefined

    ;(async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window')
        const win = getCurrentWindow()
        const initial = await win.isFullscreen()
        if (!cancelled) setFullscreen(initial)
        // Tauri v2: resize 事件在全屏/退出全屏时都会触发。
        const off = await win.onResized(async () => {
          const now = await win.isFullscreen()
          if (!cancelled) setFullscreen(now)
        })
        unlisten = off
      } catch {
        // 非 Tauri 环境（如 vitest）—— 忽略。
      }
    })()

    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [])

  return fullscreen
}
