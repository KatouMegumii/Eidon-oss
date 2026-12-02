import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { syncNativeTheme } from './nativeTheme'

/**
 * 原生窗口外观跟随应用主题（2026-11-17）。
 *
 * 背景：macOS 的窗口描边颜色由 NSWindow 的 appearance 决定，不由页面的 `data-theme`
 * 决定。系统深色 + 应用浅色时，用户看到"白窗口 + 黑边"。这里钉住：主题变化时要真的
 * 调到 setTheme，浏览器里（没有 Tauri 注入）则安静跳过。
 */

const setTheme = vi.fn(async () => {})

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ setTheme }),
}))

beforeEach(() => {
  setTheme.mockClear()
})

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
})

describe('syncNativeTheme', () => {
  it('在 Tauri 里把窗口外观设成同一档', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    await syncNativeTheme('light')
    expect(setTheme).toHaveBeenCalledWith('light')
    await syncNativeTheme('dark')
    expect(setTheme).toHaveBeenLastCalledWith('dark')
    // 「跟随系统」= 交还给系统（null）。传具体值会把 WebView 的 prefers-color-scheme
    // 也锁成那个值，跟随系统就退化成"沿用上一次的选择"。
    await syncNativeTheme(null)
    expect(setTheme).toHaveBeenLastCalledWith(null)
  })

  it('浏览器（e2e / dev 预览）里什么都不做', async () => {
    await syncNativeTheme('dark')
    expect(setTheme).not.toHaveBeenCalled()
  })
})
