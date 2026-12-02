import { useEffect, useState } from 'react'

/**
 * useWindowCaption — three window-control handlers (minimize / maximize
 * toggle / close) + live "is maximized" state, so the custom Windows
 * caption bar can swap between the maximize (□) and restore (❐) icons.
 *
 * All dynamic imports so tests / non-Tauri environments no-op silently.
 */
export function useWindowCaption(): {
  minimize: () => void
  toggleMax: () => void
  close: () => void
  maximized: boolean
} {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    let cancelled = false
    let unlisten: (() => void) | undefined
    ;(async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window')
        const win = getCurrentWindow()
        const initial = await win.isMaximized()
        if (!cancelled) setMaximized(initial)
        const off = await win.onResized(async () => {
          const now = await win.isMaximized()
          if (!cancelled) setMaximized(now)
        })
        unlisten = off
      } catch {
        /* not in Tauri — silent */
      }
    })()
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [])

  const call = (fn: 'minimize' | 'toggleMaximize' | 'close') => {
    void (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window')
        await getCurrentWindow()[fn]()
      } catch {
        /* not in Tauri — silent */
      }
    })()
  }

  return {
    minimize: () => call('minimize'),
    toggleMax: () => call('toggleMaximize'),
    close: () => call('close'),
    maximized,
  }
}
