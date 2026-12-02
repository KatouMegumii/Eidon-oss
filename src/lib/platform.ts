/**
 * Platform detection (desktop shell refactor, Phase 2 gap — design doc §14:
 * same context model, platform-specific placement).
 *
 * In the Tauri desktop shell the webview reports the host OS via
 * navigator.userAgent (e.g. "Macintosh", "Windows"). The result is cached —
 * the platform never changes during a session.
 *
 * `isMac` drives the macOS unified toolbar (traffic-light padding + nav
 * chrome); non-mac (Windows/Linux) keeps the simple context row until the
 * Windows app chrome lands (Phase 5).
 */

/** True when the host OS is macOS (userAgent match, default-safe). */
export function detectMac(userAgent: string = ''): boolean {
  return /macintosh|mac os x/i.test(userAgent)
}

/** Whether the app is running on macOS — cached at module load. */
export const isMac: boolean = (() => {
  try {
    return detectMac(navigator.userAgent)
  } catch {
    return false
  }
})()
