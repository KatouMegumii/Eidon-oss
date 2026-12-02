import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * 「最近用过的颜色」——取色盘共用一份，跨页面 / 跨模块都记得。
 *
 * 用户 2026-10-10："能不能给一个历史颜色的记录？"
 *
 * 两条口径：
 * - **只在"落定"时记**（取色盘松手 / 点预设 / 输入完成），拖动过程中的中间色不记 ——
 *   否则拖一次就塞满 8 个渐变里的中间值，历史就没用了；
 * - 同一个颜色再选一次会**提到最前**，并且去重；只留最近 `MAX` 个。
 */
export const RECENT_COLORS_MAX = 8

interface RecentColorsStore {
  recent: string[]
  push: (color: string) => void
  clear: () => void
}

export const useRecentColors = create<RecentColorsStore>()(
  persist(
    (set) => ({
      recent: [],
      push: (color) =>
        set((s) => {
          const c = color.trim().toLowerCase()
          if (!c) return s
          const next = [c, ...s.recent.filter((x) => x !== c)].slice(0, RECENT_COLORS_MAX)
          return { recent: next }
        }),
      clear: () => set({ recent: [] }),
    }),
    { name: 'eidon-recent-colors' },
  ),
)

/** 取色盘里那排**预设常用色**（调用方可以覆盖）。 */
export const DEFAULT_COLOR_PRESETS = [
  '#ffffff',
  '#f5f7fa',
  '#e8ecf2',
  '#c3ccd9',
  '#687385',
  '#26354d',
  '#000000',
  '#3965e9',
]

/**
 * 「**项目色板**」—— 用户自己攒的颜色，**按项目分开**（项目 A 的色板与项目 B 互不影响）。
 *
 * 用户 2026-10-14 先要求"添加当前颜色要生效"，随后点名："改成每个项目一份"。
 * 落 localStorage（`eidon-color-palette`），结构是 `{ [projectId]: string[] }`。
 *
 * 三条口径：
 * - **按 projectId 存**：`paletteFor(id)` 没存过就回落到默认那排色（不写库，纯读）；
 * - `add(id, color)` 去重、上限 `PALETTE_MAX`，只动这一个项目那一格；
 * - 取色盘拿不到 projectId 时（例如单测里单独渲染）走 `GLOBAL_KEY` 那一格，
 *   组件本身仍能独立工作。
 */
export const PALETTE_MAX = 20

/** 拿不到项目时的兜底格子。 */
export const PALETTE_GLOBAL_KEY = '__global__'

interface PaletteStore {
  /** `{ projectId: string[] }` */
  byProject: Record<string, string[]>
  add: (key: string, color: string) => void
  /** 从某个项目的色板里删掉一个颜色（用户 2026-10-14："可以删掉一些，避免越加越多"） */
  remove: (key: string, color: string) => void
  /** 只给测试 / 重置用 */
  reset: (key: string, seed?: string[]) => void
}

export const usePalette = create<PaletteStore>()(
  persist(
    (set) => ({
      byProject: {},
      add: (key, color) =>
        set((s) => {
          const c = color.trim().toLowerCase()
          if (!c) return s
          const cur = s.byProject[key] ?? [...DEFAULT_COLOR_PRESETS]
          // 已经在色板里 = 什么都不做（同一个颜色加两次没有意义）
          if (cur.includes(c)) return s
          return { byProject: { ...s.byProject, [key]: [...cur, c].slice(-PALETTE_MAX) } }
        }),
      remove: (key, color) =>
        set((s) => {
          const cur = s.byProject[key]
          if (!cur) return s
          const c = color.trim().toLowerCase()
          return { byProject: { ...s.byProject, [key]: cur.filter((x) => x !== c) } }
        }),
      reset: (key, seed) =>
        set((s) => ({
          byProject: { ...s.byProject, [key]: [...(seed ?? DEFAULT_COLOR_PRESETS)] },
        })),
    }),
    { name: 'eidon-color-palette' },
  ),
)

/** 读某个项目的色板（没存过 → 默认那排色，**不落库**）。 */
export function paletteFor(byProject: Record<string, string[]>, key: string): string[] {
  return byProject[key] ?? DEFAULT_COLOR_PRESETS
}
