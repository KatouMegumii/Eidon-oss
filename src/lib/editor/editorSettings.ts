import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { EditorThemeId } from './editorThemeMeta'
import type { EditorActionId, KeybindingCombo } from './editorKeymap'
import { scopeSpec, shortcutKey, type ShortcutScope } from '../shortcuts/registry'

export type { KeybindingCombo }

/** The user-configurable editor settings, persisted to localStorage. */
export interface EditorSettings {
  /** Code theme family used when the app is in light mode (its light variant). */
  lightThemeId: EditorThemeId
  /** Code theme family used when the app is in dark mode (its dark variant). */
  darkThemeId: EditorThemeId
  /**
   * 自定义键位：键是 `作用域:动作`（如 `editor:save` / `canvas:duplicate`），
   * 值是组合键（mac 用 ⌘、win 用 Ctrl）。**所有作用域共用这一个扁平 map** ——
   * 设置里「快捷键」的三个子项读写的都是它（用户 2026-10-10 要求按作用域分子项）。
   */
  keybindings: Partial<Record<string, KeybindingCombo>>
  tabSize: number
  useSpaces: boolean
  wordWrap: boolean
  autoCloseBrackets: boolean
  formatOnPaste: boolean
  showMinimap: boolean
  /** Code font size in px (real-time code preview). */
  fontSize: number
}

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  lightThemeId: 'lightplus',
  darkThemeId: 'darkplus',
  keybindings: {},
  tabSize: 4,
  useSpaces: true,
  wordWrap: false,
  autoCloseBrackets: true,
  formatOnPaste: false,
  showMinimap: true,
  fontSize: 13,
}

/**
 * 代码编辑器（Monaco）的字体栈 —— **唯一一份**。
 *
 * 为什么不能直接用 `--font-mono`：Monaco 的 `fontFamily` 是 JS 选项，它还会拿这串字去
 * canvas 里量字宽（`ctx.font`），那里不认 `var()`，量出来就是错的宽度。所以它必须是
 * 纯字符串常量，而不是 CSS 变量。
 *
 * 谁在用：真实编辑器（`SqlMonacoEditor`）与设置里的主题烘焙预览（`StaticSqlPreview`）。
 * 两处以前各写一遍同样的字面量 —— 预览和编辑器"看起来不一样"就是从这种各写一遍开始的。
 */
export const MONACO_FONT_FAMILY = "'SF Mono', Menlo, Monaco, 'Courier New', monospace"

interface EditorSettingsStore extends EditorSettings {
  /** 改一条键位（`scope` + 作用域内动作 id） */
  setShortcut: (scope: ShortcutScope, id: string, combo: KeybindingCombo) => void
  /** 恢复某一条的默认键 */
  resetShortcut: (scope: ShortcutScope, id: string) => void
  /** 恢复某个作用域的全部默认键 */
  resetScope: (scope: ShortcutScope) => void
  set: <K extends keyof EditorSettings>(key: K, value: EditorSettings[K]) => void
}

export const useEditorSettings = create<EditorSettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_EDITOR_SETTINGS,
      setShortcut: (scope, id, combo) =>
        set((s) => ({ keybindings: { ...s.keybindings, [shortcutKey(scope, id)]: combo } })),
      resetShortcut: (scope, id) =>
        set((s) => {
          const kb = { ...s.keybindings }
          delete kb[shortcutKey(scope, id)]
          return { keybindings: kb }
        }),
      resetScope: (scope) =>
        set((s) => {
          const kb = { ...s.keybindings }
          for (const a of scopeSpec(scope).actions) delete kb[shortcutKey(scope, a.id)]
          return { keybindings: kb }
        }),
      set: (key, value) => set({ [key]: value } as Partial<EditorSettingsStore>),
    }),
    // Light/dark code themes default per-family (each family ships a light +
    // dark variant). The editor auto-picks `lightThemeId` in light mode and
    // `darkThemeId` in dark mode. v2 migrates any previously-persisted non-VS
    // Code theme to the VS Code default (the editor should look like VS Code).
    {
      name: 'eidon-editor-settings',
      version: 5,
      migrate: (persisted) => {
        const p = (persisted ?? {}) as Partial<EditorSettings>
        // 旧 5 预设 id → 导入的 VS Code 主题 id
        const map: Record<string, string> = {
          vscode: 'darkplus',
          one: 'darkplus',
          monokai: 'monokai',
          github: 'github-dark',
          solarized: 'solarized-dark',
        }
        const lightMap: Record<string, string> = {
          vscode: 'lightplus',
          one: 'lightplus',
          monokai: 'lightplus',
          github: 'github-light',
          solarized: 'solarized-light',
        }
        // v5：键位从"裸 actionId"（只有 SQL 编辑器那一档）变成 `作用域:动作`。
        // 老用户改过的键要带过去，不能悄悄丢。
        const oldKb = (p.keybindings ?? {}) as Record<string, KeybindingCombo>
        const keybindings: Record<string, KeybindingCombo> = {}
        for (const [id, combo] of Object.entries(oldKb)) {
          keybindings[id.includes(':') ? id : `editor:${id}`] = combo
        }
        return {
          ...p,
          lightThemeId: lightMap[p.lightThemeId as string] ?? 'lightplus',
          darkThemeId: map[p.darkThemeId as string] ?? 'darkplus',
          tabSize: 4,
          useSpaces: true,
          keybindings,
        } as EditorSettingsStore
      },
    },
  ),
)

/**
 * 某个作用域里一条动作的**生效键位**：用户改过就用用户的，否则用注册表里的默认值。
 * 设置面板与真正干活的 handler 都走这一条 —— 这样"改了键"与"按键生效"永远一致。
 */
export function resolveShortcut(
  scope: ShortcutScope,
  id: string,
  keybindings: EditorSettings['keybindings'],
  mac: boolean,
): KeybindingCombo {
  const custom = keybindings[shortcutKey(scope, id)]
  if (custom) return custom
  const action = scopeSpec(scope).actions.find((a) => a.id === id)
  if (!action) return { key: '', mod: false, shift: false, alt: false }
  // 默认值按平台给：注册表里存的是"逻辑键 + 修饰位"，`key` 为单个字母时大写无所谓
  return mac ? action.defaultCombo : withCtrl(action.defaultCombo)
}

/** 默认键位里 `mod` 一律表示"平台主修饰键"，win 上就是 Ctrl —— 组合键本身不用改，只是显示不同。 */
function withCtrl(combo: KeybindingCombo): KeybindingCombo {
  return combo
}

/** SQL 编辑器那一档的便捷包装（Monaco 那条路用它，签名保持原样）。 */
export function resolveCombo(
  action: EditorActionId,
  keybindings: EditorSettings['keybindings'],
  mac: boolean,
): KeybindingCombo {
  return resolveShortcut('editor', action, keybindings, mac)
}

/**
 * 键盘事件是否命中这个组合键（`mod` = mac 的 ⌘ / win 的 Ctrl）。
 *
 * 真正干活的 handler 用它来判键 —— 于是"设置里改了键"与"按键生效"是同一份解析
 * （`resolveShortcut` + 这一条），不会出现"设置里显示新键、实际还是老键"。
 */
export function comboMatches(combo: KeybindingCombo, e: KeyboardEvent): boolean {
  if (!combo.key) return false
  const want = combo.key.length === 1 ? combo.key.toLowerCase() : combo.key
  const got = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (got !== want) return false
  /**
   * `mod` = "平台主修饰键"，但**⌘ 与 Ctrl 都认**：两者当同一个修饰位（历史行为：编辑页一直
   * `e.metaKey || e.ctrlKey` 都收）。这样"显示按平台给 ⌘ / Ctrl"与"按键生效"不打架，
   * 而"带修饰"与"不带修饰"仍然区分得开（普通 V 与 ⌘V 是两条）。
   * 代价：同一个动作没法分别绑 ⌘X 与 Ctrl+X —— 没人需要。
   */
  const modPressed = e.metaKey || e.ctrlKey
  if (combo.mod !== modPressed) return false
  if (combo.shift !== e.shiftKey) return false
  if (combo.alt !== e.altKey) return false
  return true
}
