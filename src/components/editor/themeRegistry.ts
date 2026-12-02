import { loadVscodeThemes, type VscodeThemeData } from '../../assets/vscode-themes/index'

/**
 * 导入的 VS Code 主题的纯数据（不依赖 monaco，避免把 monaco 拖进主包）。
 *  - colors（editor.* 等键名与 Monaco 一致）由 monaco 侧直接透传。
 *  - tokenColors（TextMate 作用域）由 textmate.ts 交给 vscode-textmate 解析。
 */

let themes: VscodeThemeData[] | null = null

function getThemes(): VscodeThemeData[] {
  if (!themes) themes = loadVscodeThemes()
  return themes
}

/** 主题 id → Monaco 主题名（'vscode-<id>'）。 */
export function themeName(id: string): string {
  return `vscode-${id}`
}

/** 解析主题 id → Monaco 主题名（未知 id 回退 vs-dark）。 */
export function resolveTheme(id: string): string {
  return getThemes().some((t) => t.id === id) ? themeName(id) : 'vs-dark'
}

/** 主题列表（供设置 UI）。 */
export function listThemes(): VscodeThemeData[] {
  return getThemes()
}

export function getThemeData(id: string): VscodeThemeData | undefined {
  return getThemes().find((t) => t.id === id)
}
