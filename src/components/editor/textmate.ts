import { Registry, parseRawGrammar, INITIAL } from 'vscode-textmate'
import type { IGrammar, IRawTheme, StateStack } from 'vscode-textmate'
import { loadWASM, createOnigScanner, createOnigString } from 'vscode-oniguruma'
import wasmUrl from 'vscode-oniguruma/release/onig.wasm?url'
import sqlGrammarRaw from '../../assets/grammars/sql.tmLanguage.json?raw'
import type { VscodeThemeData } from '../../assets/vscode-themes/index'

/**
 * TextMate 引擎封装（vscode-textmate + vscode-oniguruma），不依赖 monaco：
 * 用 VS Code 自带的 SQL TextMate 语法（source.sql）做分词，把二进制 token
 * （colorIdx / fontStyle / 标准 token 类型）解出颜色与字形。这样 SQL 高亮与
 * 本地 VS Code 完全一致——不再是 Monarch 的粗粒度 keyword/string/operator，
 * 而是 keyword.other.DML.sql、string.quoted.single.sql、support.function.* 等
 * 真实作用域。monaco 相关（tokenizer / 主题规则）在 themeMonaco.ts。
 */

const SQL_SCOPE = 'source.sql'

// vscode-textmate EncodedTokenAttributes 位布局（与 Monaco MetadataConsts 同源）
const FG_MASK = 0xff8000
const FS_MASK = 0x7800
const STD_MASK = 0x300

let registry: Registry | null = null
let grammar: IGrammar | null = null
let initPromise: Promise<void> | null = null

/** 加载 oniguruma WASM 并注册 SQL grammar（一次性）。 */
export function ensureTextmateReady(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      // 直接用 ArrayBuffer 实例化，避免依赖响应 MIME 为 application/wasm
      // （instantiateStreaming 在 MIME 不符时会 reject）。
      const buf = await (await fetch(wasmUrl)).arrayBuffer()
      await loadWASM(buf)
      const r = new Registry({
        onigLib: Promise.resolve({ createOnigScanner, createOnigString }),
        loadGrammar: async () => parseRawGrammar(sqlGrammarRaw, 'sql.tmLanguage.json'),
      })
      const g = await r.loadGrammar(SQL_SCOPE)
      if (!g) throw new Error(`TextMate: failed to load grammar ${SQL_SCOPE}`)
      registry = r
      grammar = g
    })()
  }
  return initPromise
}

function requireEngine(): { registry: Registry; grammar: IGrammar } {
  if (!registry || !grammar) throw new Error('TextMate engine not initialized')
  return { registry, grammar }
}

/** 返回已加载的 SQL grammar（未初始化会抛错）。 */
export function getGrammar(): IGrammar {
  return requireEngine().grammar
}

/** 切到某主题的 tokenColors，返回 colorMap（colorIdx → 颜色）。 */
export function setTextmateTheme(tokenColors: VscodeThemeData['tokenColors']): string[] {
  const { registry: r } = requireEngine()
  r.setTheme({ name: 'eidon', settings: tokenColors as IRawTheme['settings'] })
  return r.getColorMap()
}

export interface SqlSpan {
  text: string
  color?: string
  italic: boolean
  bold: boolean
  underline: boolean
  strikethrough: boolean
}

function decodeFontStyle(fs: number) {
  return {
    italic: !!(fs & 1),
    bold: !!(fs & 2),
    underline: !!(fs & 4),
    strikethrough: !!(fs & 8),
  }
}

/**
 * 对一段 SQL 做 TextMate 分词并直接返回已着色 span（供静态「烘焙」预览）。
 * 会先把 registry 主题切到目标 tokenColors，因此颜色与 VS Code 一致。
 */
export function colorizeSql(
  code: string,
  tokenColors: VscodeThemeData['tokenColors'],
  defaultForeground?: string,
): SqlSpan[] {
  const { registry: r, grammar: g } = requireEngine()
  r.setTheme({ name: 'eidon', settings: tokenColors as IRawTheme['settings'] })
  const colorMap = r.getColorMap()

  const spans: SqlSpan[] = []
  const lines = code.split('\n')
  let state: StateStack | null = INITIAL
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]
    const res = g.tokenizeLine2(line, state)
    state = res.ruleStack
    const raw = res.tokens
    for (let i = 0; i < raw.length; i += 2) {
      const start = raw[i]
      const attr = raw[i + 1]
      const end = i + 2 < raw.length ? raw[i + 2] : line.length
      const colorIdx = (attr & FG_MASK) >>> 15
      const fs = (attr & FS_MASK) >>> 11
      // colorIdx 0=None、1=DefaultForeground、2=DefaultBackground（Monaco ColorId 语义），
      // 这些都应按主题默认前景色渲染；>=3 才是 tokenColors 里的真实颜色。
      const color = colorIdx <= 2 ? defaultForeground : colorMap[colorIdx] || defaultForeground
      spans.push({ text: line.slice(start, end), color, ...decodeFontStyle(fs) })
    }
    if (li < lines.length - 1) {
      spans.push({ text: '\n', italic: false, bold: false, underline: false, strikethrough: false })
    }
  }
  return spans
}

/** 解码一行二进制 token（供 themeMonaco 的 TokensProvider 使用）。 */
export function decodeBinaryTokens(
  raw: Uint32Array,
  lineLength: number,
): { start: number; end: number; std: number; colorIdx: number; fs: number }[] {
  const out: { start: number; end: number; std: number; colorIdx: number; fs: number }[] = []
  for (let i = 0; i < raw.length; i += 2) {
    const start = raw[i]
    const attr = raw[i + 1]
    const end = i + 2 < raw.length ? raw[i + 2] : lineLength
    out.push({
      start,
      end,
      std: (attr & STD_MASK) >>> 8,
      colorIdx: (attr & FG_MASK) >>> 15,
      fs: (attr & FS_MASK) >>> 11,
    })
  }
  return out
}

const STANDARD_NAMES = ['other', 'comment', 'string', 'regex'] as const

function fontStyleFlags(fs: number): string {
  const parts: string[] = []
  if (fs & 1) parts.push('italic')
  if (fs & 2) parts.push('bold')
  if (fs & 4) parts.push('underline')
  if (fs & 8) parts.push('strikethrough')
  return parts.join(' ') // Monaco 主题规则的 fontStyle 是空格分隔
}

function fontStyleKey(fs: number): string {
  return ['i', 'b', 'u', 's'].map((c, bit) => (fs & (1 << bit) ? c : '')).join('')
}

/**
 * 把 (标准 token 类型, colorIdx, fontStyle) 编码成 Monaco token 串。
 * 前缀 other/comment/string/regex 让 Monaco 的 toStandardTokenType 识别出
 * comment/string/regex（用于括号匹配等），tm-<idx>-<style> 决定颜色与字形。
 */
export function tokenTypeFor(stdType: number, colorIdx: number, fs: number): string {
  const std = STANDARD_NAMES[stdType] ?? 'other'
  const key = fontStyleKey(fs)
  return key ? `${std}.tm-${colorIdx}-${key}` : `${std}.tm-${colorIdx}`
}

export interface TextmateThemeRule {
  token: string
  foreground?: string
  background?: string
  fontStyle?: string
}

/** 由 colorMap 生成 Monaco 主题 token 规则（colorIdx → 颜色/字形）。 */
export function textmateRules(colorMap: string[]): TextmateThemeRule[] {
  const rules: TextmateThemeRule[] = []
  // colorIdx 0/1/2 = None / DefaultForeground / DefaultBackground（Monaco ColorId 语义），
  // 由编辑器默认前景（editor.foreground）决定，无需规则；从 3 起才是 tokenColors 里的颜色。
  for (let colorIdx = 3; colorIdx < colorMap.length; colorIdx++) {
    for (let fs = 0; fs < 16; fs++) {
      const fontStyle = fontStyleFlags(fs)
      for (let std = 0; std < 4; std++) {
        const rule: TextmateThemeRule = { token: tokenTypeFor(std, colorIdx, fs) }
        rule.foreground = colorMap[colorIdx]
        if (fontStyle) rule.fontStyle = fontStyle
        rules.push(rule)
      }
    }
  }
  return rules
}
