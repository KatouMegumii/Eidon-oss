import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { syncNativeTheme } from '../lib/nativeTheme'
import { ThemeContext, type ResolvedTheme, type ThemeMode } from './useThemeContext'

const STORAGE_KEY = 'eidon-theme-mode'

function getInitialMode(): ThemeMode {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved
  return 'system'
}

function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(getInitialMode)
  /**
   * **系统的**明暗，单独存一份（2026-11-17）。
   *
   * 不能每次现读 `matchMedia`：我们为了去掉窗口黑描边会强制 NSWindow 的 appearance，
   * 而 appearance 一被强制，WebView 的 `prefers-color-scheme` 也跟着变成那个强制值 ——
   * 于是"选浅色 → 再选跟随系统"会读出 light、"选深色 → 跟随系统"会读出 dark，
   * 跟随系统就坏成了"沿用上一次的选择"。所以系统值走这条独立的 state：
   * 只由媒体查询事件更新，并在交还外观（`setTheme(null)`）之后重新读一次真实值。
   */
  const [systemDark, setSystemDark] = useState(systemPrefersDark)

  // 系统外观变化时更新（选「跟随系统」才真正影响配色）。
  useEffect(() => {
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  const theme = useMemo<ResolvedTheme>(
    () => (mode === 'system' ? (systemDark ? 'dark' : 'light') : mode),
    [mode, systemDark],
  )

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem(STORAGE_KEY, mode)
    // 原生窗口外观跟着走：浅/深强制成同一档，「跟随系统」交还给系统（null）。
    void syncNativeTheme(mode === 'system' ? null : mode)
      .then(() => {
        // 交还外观之后媒体查询才回到"真实系统值"，再读一次把跟随系统修正到位
        // （否则刚从"强制浅色"切过来会先显示上一次的强制值）。
        if (mode === 'system') setSystemDark(systemPrefersDark())
      })
      .catch(() => null)
  }, [theme, mode])

  const setThemeMode = useCallback((next: ThemeMode) => setMode(next), [])
  const toggle = useCallback(() => setMode((m) => (m === 'dark' ? 'light' : 'dark')), [])

  return (
    <ThemeContext.Provider value={{ theme, mode, setThemeMode, toggle }}>
      {children}
    </ThemeContext.Provider>
  )
}
