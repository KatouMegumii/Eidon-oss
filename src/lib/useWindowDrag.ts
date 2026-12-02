import { useCallback } from 'react'

/**
 * useWindowDrag — mouse-down handler that starts a native Tauri window
 * drag. Replaces the built-in `data-tauri-drag-region` attribute, which
 * on Tauri 2 has a known focus-related quirk: when the window is already
 * focused, the FIRST mousedown gets consumed by focus/click handling and
 * drag is skipped. The user has to defocus and re-click to drag, which
 * feels like "drag works only after tabbing away and back".
 *
 * Manual startDragging() bypasses that path entirely — every mousedown
 * on the drag region reliably initiates a window drag, regardless of the
 * focus state.
 *
 * The hook returns an onMouseDown handler; attach it to any element you
 * want to be a drag surface. The handler is safe to place on containers
 * that hold interactive children: it fires the drag ONLY when the
 * mousedown target is the container itself (or a marked-draggable child),
 * so buttons and text nodes inside pass through unharmed.
 *
 * Left-mouse only — other buttons pass through so context menus /
 * middle-click still work.
 */
export function useWindowDragHandler(): (e: React.MouseEvent) => void {
  return useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    const current = e.currentTarget as HTMLElement
    // Fire only when the mousedown originated on the drag container
    // itself (or a passive wrapper like a plain <span>/<div> that has no
    // interactive role). Anything that is or lives inside an interactive
    // element (button / a / input / [role=button]) is skipped.
    if (target !== current) {
      const closest = target.closest('button, a, input, textarea, select, [role="button"]')
      if (closest && current.contains(closest)) return
    }
    void (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window')
        await getCurrentWindow().startDragging()
      } catch {
        /* not in Tauri — silent */
      }
    })()
  }, [])
}
