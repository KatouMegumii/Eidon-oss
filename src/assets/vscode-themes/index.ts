import { VSCODE_THEME_MANIFEST } from './manifest'

/**
 * 加载导入的 VS Code 主题（原样 JSON：colors + tokenColors）。
 * 数据由 scripts/import-vscode-themes.mjs 生成，加载方式对齐 VS Code 的
 * contributes.themes（manifest = label/uiTheme/path 的等价物）。
 */
export interface VscodeThemeData {
  id: string
  label: string
  type: 'light' | 'dark'
  colors: Record<string, string>
  tokenColors: {
    scope?: string | string[]
    settings?: { foreground?: string; fontStyle?: string }
  }[]
}

const raws = import.meta.glob('./*.json', { as: 'raw', eager: true }) as Record<string, string>

export function loadVscodeThemes(): VscodeThemeData[] {
  const out: VscodeThemeData[] = []
  for (const m of VSCODE_THEME_MANIFEST) {
    const raw = raws[`./${m.file}`]
    if (!raw) continue
    try {
      const j = JSON.parse(raw)
      out.push({
        id: m.id,
        label: m.label,
        type: m.type,
        colors: j.colors ?? {},
        tokenColors: j.tokenColors ?? [],
      })
    } catch {
      // 跳过损坏的主题文件
    }
  }
  return out
}
