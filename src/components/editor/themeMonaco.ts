import * as monaco from 'monaco-editor'
import type { StateStack } from 'vscode-textmate'
import { INITIAL } from 'vscode-textmate'
import type { VscodeThemeData } from '../../assets/vscode-themes/index'
import { listThemes, themeName } from './themeRegistry'
import {
  decodeBinaryTokens,
  ensureTextmateReady,
  getGrammar,
  setTextmateTheme,
  textmateRules,
  tokenTypeFor,
} from './textmate'

/**
 * 把导入的 VS Code 主题注册进 Monaco（依赖 monaco + textmate，仅编辑器侧引用）。
 * tokenColors 交给 vscode-textmate 解析作用域（VS Code 同款），再用 colorMap
 * 生成 Monaco 主题规则；不再用 Monarch 的粗粒度 token 近似。
 */

function normalizeColors(colors: Record<string, string>): Record<string, string> {
  const out = { ...colors }
  // 旧键 → 新键：很多主题用 editorIndentGuide.background / activeBackground（旧），
  // 而 Monaco 只读 background1 / activeBackground1（新）。不映射会回退到 base 默认色，
  // 导致缩进参考线与「当前行高亮」颜色和 VS Code 不一致。
  if (out['editorIndentGuide.background'] && !out['editorIndentGuide.background1']) {
    out['editorIndentGuide.background1'] = out['editorIndentGuide.background']
  }
  if (out['editorIndentGuide.activeBackground'] && !out['editorIndentGuide.activeBackground1']) {
    out['editorIndentGuide.activeBackground1'] = out['editorIndentGuide.activeBackground']
  }
  return out
}

function toMonacoTheme(t: VscodeThemeData, colorMap: string[]): monaco.editor.IStandaloneThemeData {
  return {
    base: t.type === 'dark' ? 'vs-dark' : 'vs',
    inherit: true,
    rules: textmateRules(colorMap),
    colors: normalizeColors(t.colors),
  }
}

let registerPromise: Promise<void> | null = null

/** 注册全部导入主题（TextMate tokenColors → Monaco rules），惰性仅一次。 */
export function registerVscodeThemes(): Promise<void> {
  if (!registerPromise) {
    registerPromise = (async () => {
      await ensureTextmateReady()
      for (const t of listThemes()) {
        const colorMap = setTextmateTheme(t.tokenColors)
        monaco.editor.defineTheme(themeName(t.id), toMonacoTheme(t, colorMap))
      }
    })()
  }
  return registerPromise
}

class SqlTokensProvider implements monaco.languages.TokensProvider {
  getInitialState(): monaco.languages.IState {
    return INITIAL as unknown as monaco.languages.IState
  }

  tokenize(line: string, state: monaco.languages.IState): monaco.languages.ILineTokens {
    const grammar = getGrammar()
    const res = grammar.tokenizeLine2(line, state as unknown as StateStack)
    const tokens: monaco.languages.IToken[] = decodeBinaryTokens(res.tokens, line.length).map(
      (t) => ({
        startIndex: t.start,
        scopes: tokenTypeFor(t.std, t.colorIdx, t.fs),
      }),
    )
    return { tokens, endState: res.ruleStack as unknown as monaco.languages.IState }
  }
}

let providerDisposable: monaco.IDisposable | null = null

/** 注册（或重注册）SQL TextMate tokenizer；重注册会触发模型重新分词。 */
export function registerSqlTokensProvider(): void {
  providerDisposable?.dispose()
  providerDisposable = monaco.languages.setTokensProvider('sql', new SqlTokensProvider())
}

/** 激活某主题：切 registry 主题 + 重注册 SQL tokenizer（触发重新分词）。 */
export function activateVscodeTheme(t: VscodeThemeData): void {
  setTextmateTheme(t.tokenColors)
  registerSqlTokensProvider()
}
