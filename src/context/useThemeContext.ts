import { createContext, useContext } from 'react'

export type ResolvedTheme = 'dark' | 'light'
export type ThemeMode = 'system' | 'light' | 'dark'

export interface ThemeContextValue {
  /** Resolved theme actually applied (system mode resolves to dark/light). */
  theme: ResolvedTheme
  /** User-selected mode; 'system' follows the OS and reacts to its changes. */
  mode: ThemeMode
  setThemeMode: (mode: ThemeMode) => void
  toggle: () => void
}

export const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  mode: 'system',
  setThemeMode: () => {},
  toggle: () => {},
})

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext)
}
