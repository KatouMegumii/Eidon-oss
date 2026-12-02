// 一次性生成器：把本地 VS Code 的主题按「VS Code 同款方式」导入 Eidon。
//  - 读取各扩展的 package.json 的 contributes.themes（label / uiTheme / path）
//  - 把主题 JSON（colors + tokenColors）原样拷贝到 src/assets/vscode-themes/
//  - 生成 manifest.ts（id / label / type / file）——等价于 VS Code 的 contributes.themes
//
// 用法：node scripts/import-vscode-themes.mjs
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'

const APP = '/Applications/Visual Studio Code.app/Contents/Resources/app/extensions'
const HOME = process.env.HOME
const USER_EXT = join(HOME, '.vscode', 'extensions')
const OUT_DIR = join(process.cwd(), 'src/assets/vscode-themes')

mkdirSync(OUT_DIR, { recursive: true })

function readJson(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null }
}

function slug(label) {
  return label.toLowerCase().replace(/\+/g, 'plus').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function resolveLabel(label, nls) {
  if (typeof label === 'string' && label.startsWith('%') && label.endsWith('%')) {
    return nls[label.slice(1, -1)] || label
  }
  return label
}

/**
 * 解析主题的 include 链并合并 colors / tokenColors —— VS Code 就是这样解析
 * contributes.themes 的：主题的 include（如 2026-dark → dark_modern → dark_plus
 * → dark_vs）逐层继承，base 在前、theme 在后，后者覆盖前者；tokenColors 直接
 * 拼接（TextMate trie 具体优先 + 同层后者优先，与 VS Code 一致）。
 * 不合并会丢掉 base 的默认规则（如 dark_vs 的 constant.numeric→绿、keyword.operator→灰），
 * 导致 SQL 数字/运算符颜色和本地 VS Code 不一致。
 */
function mergeTheme(themePath, cache = new Map()) {
  if (cache.has(themePath)) return cache.get(themePath)
  const json = readJson(themePath)
  if (!json) {
    const empty = { colors: {}, tokenColors: [] }
    cache.set(themePath, empty)
    return empty
  }
  let colors = {}
  let tokenColors = []
  if (json.include) {
    const base = mergeTheme(join(dirname(themePath), json.include), cache)
    colors = { ...base.colors }
    tokenColors = [...base.tokenColors]
  }
  colors = { ...colors, ...(json.colors || {}) }
  tokenColors = [...tokenColors, ...(json.tokenColors || [])]
  const result = { colors, tokenColors }
  cache.set(themePath, result)
  return result
}

function collectFromExt(extDir) {
  const pkg = readJson(join(extDir, 'package.json'))
  if (!pkg?.contributes?.themes) return []
  const nls = readJson(join(extDir, 'package.nls.json')) || readJson(join(extDir, 'package.nls.zh-cn.json')) || {}
  const out = []
  for (const t of pkg.contributes.themes) {
    if (!t.path) continue
    const filePath = join(extDir, t.path)
    const json = readJson(filePath)
    if (!json) continue
    // type：优先主题 JSON 的 type，其次 contributes 的 uiTheme
    const type = json.type === 'light' || t.uiTheme === 'vs' || t.uiTheme === 'hc-light' ? 'light' : 'dark'
    // label：优先主题 JSON 的 name（真实名），否则解析本地化占位符
    const label = resolveLabel(json.name || t.label, nls)
    // 合并 include 链：colors + tokenColors 都是 base 在前、theme 在后
    const merged = mergeTheme(filePath)
    out.push({ label, type, json: { ...json, colors: merged.colors, tokenColors: merged.tokenColors } })
  }
  return out
}

const all = []
for (const d of readdirSync(APP).filter((d) => d.startsWith('theme-'))) {
  all.push(...collectFromExt(join(APP, d)))
}
all.push(...collectFromExt(join(USER_EXT, 'github.github-vscode-theme-6.3.5')))

// 去重（label / id）
const seenLabel = new Set()
const seenId = new Set()
const manifest = []
for (const t of all) {
  const label = String(t.label || '').trim()
  if (!label || seenLabel.has(label)) continue
  seenLabel.add(label)
  let id = slug(label)
  if (seenId.has(id)) id = `${id}-${manifest.length}`
  seenId.add(id)
  const file = `${id}.json`
  writeFileSync(join(OUT_DIR, file), JSON.stringify(t.json))
  manifest.push({ id, label, type: t.type, file })
}

const manifestSrc = `// 由 scripts/import-vscode-themes.mjs 生成（等价于 VS Code 的 contributes.themes）。
// 勿手改；如需更新请重跑脚本。
export interface VscodeThemeManifestEntry {
  id: string
  label: string
  type: 'light' | 'dark'
  file: string
}

export const VSCODE_THEME_MANIFEST: VscodeThemeManifestEntry[] = ${JSON.stringify(manifest, null, 2)}
`

writeFileSync(join(OUT_DIR, 'manifest.ts'), manifestSrc)
console.log(`导入 ${manifest.length} 套主题到 src/assets/vscode-themes/`)
for (const m of manifest) console.log(`  - ${m.label} (${m.type}) [${m.id}]`)
