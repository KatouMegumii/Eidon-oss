import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ThemeProvider } from './ThemeContext'
import { useTheme } from './useThemeContext'
import { syncNativeTheme } from '../lib/nativeTheme'

vi.mock('../lib/nativeTheme', () => ({ syncNativeTheme: vi.fn(async () => {}) }))

function Probe() {
  const { theme, mode, setThemeMode } = useTheme()
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <span data-testid="mode">{mode}</span>
      <button onClick={() => setThemeMode('light')}>浅色</button>
      <button onClick={() => setThemeMode('dark')}>深色</button>
      <button onClick={() => setThemeMode('system')}>跟随系统</button>
    </div>
  )
}

/**
 * 页面主题 + **原生窗口外观**要一起动（2026-11-17）。
 *
 * 只改 `data-theme` 不够：macOS 的窗口描边由 NSWindow 的 appearance 决定，系统深色
 * 而应用浅色时窗口就是"白内容 + 黑描边"。这里钉住 provider 每次解析出主题都会同步过去。
 */
beforeEach(() => {
  localStorage.clear()
  vi.mocked(syncNativeTheme).mockClear()
})

describe('ThemeProvider', () => {
  it('切浅色 / 深色时同步原生窗口外观', async () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    await userEvent.click(screen.getByText('浅色'))
    expect(screen.getByTestId('theme')).toHaveTextContent('light')
    expect(syncNativeTheme).toHaveBeenCalledWith('light')

    await userEvent.click(screen.getByText('深色'))
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')
    expect(syncNativeTheme).toHaveBeenLastCalledWith('dark')
  })

  it('刷到 data-theme 上的仍是解析后的主题', async () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    await userEvent.click(screen.getByText('深色'))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(localStorage.getItem('eidon-theme-mode')).toBe('dark')
  })
})

describe('跟随系统', () => {
  /**
   * 忠实复现 Tauri 的行为：我们调 `setTheme(x)` 会改掉 WebView 的
   * `prefers-color-scheme`（覆盖系统值），`setTheme(null)` 才交还给系统。
   * 跟随系统坏掉正是因为这个覆盖 —— 所以测试必须模拟覆盖。
   */
  function stubAppearance(trueSystem: 'light' | 'dark') {
    let override: 'light' | 'dark' | null = null
    const listeners = new Set<(e: MediaQueryListEvent) => void>()
    const matches = () => (override ?? trueSystem) === 'dark'
    const emit = () => {
      for (const cb of listeners) cb({ matches: matches() } as MediaQueryListEvent)
    }
    window.matchMedia = ((q: string) => ({
      media: q,
      get matches() {
        return matches()
      },
      addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.add(cb),
      removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) =>
        listeners.delete(cb),
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
    vi.mocked(syncNativeTheme).mockImplementation(async (theme) => {
      override = theme
      emit()
    })
    return { setSystem: (next: 'light' | 'dark') => ((trueSystem = next), emit()) }
  }

  it('系统是深色时：先选浅色再选跟随系统 → 回到深色（不沿用上一次的强制值）', async () => {
    stubAppearance('dark')
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    await userEvent.click(screen.getByText('浅色'))
    expect(screen.getByTestId('theme')).toHaveTextContent('light')

    await userEvent.click(screen.getByText('跟随系统'))
    // 交还外观后媒体查询回到真实系统值（深色）—— 必须重新跟着它
    await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('dark'))
    expect(syncNativeTheme).toHaveBeenLastCalledWith(null)
  })

  it('系统是浅色时：先选深色再选跟随系统 → 回到浅色', async () => {
    stubAppearance('light')
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    await userEvent.click(screen.getByText('深色'))
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')

    await userEvent.click(screen.getByText('跟随系统'))
    await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('light'))
  })

  it('跟随系统时系统翻转会跟着变', async () => {
    const app = stubAppearance('dark')
    localStorage.setItem('eidon-theme-mode', 'system')
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    )
    expect(screen.getByTestId('theme')).toHaveTextContent('dark')
    act(() => app.setSystem('light'))
    await waitFor(() => expect(screen.getByTestId('theme')).toHaveTextContent('light'))
  })
})
