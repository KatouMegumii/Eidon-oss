import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import * as monaco from 'monaco-editor'
import { format as formatSql, type SqlLanguage } from 'sql-formatter'
import { useTheme } from '../../context/useThemeContext'
import {
  useEditorSettings,
  resolveCombo,
  MONACO_FONT_FAMILY,
  type KeybindingCombo,
} from '../../lib/editor/editorSettings'
import type { EditorActionId } from '../../lib/editor/editorKeymap'
import { checkSql } from '../../lib/editor/sqlDiagnostics'
import {
  buildSignatures,
  functionDialectFor,
  listFunctions,
  lookupFunction,
  resolveSignatureContext,
  SQL_KEYWORDS,
  type FunctionDialect,
} from '../../lib/editor/sqlFunctions'
import { DUCKDB_FUNCTIONS, DUCKDB_KEYWORDS } from '../../lib/editor/duckdbHints'
import { isMac } from '../../lib/platform'
import { getThemeData, resolveTheme } from '../../components/editor/themeRegistry'
import { activateVscodeTheme, registerVscodeThemes } from '../../components/editor/themeMonaco'

/**
 * SqlMonacoEditor — SQL 编辑器的 Monaco 内核。
 * 能力：SQL 高亮、查找/替换、小地图、粘性滚动、折叠/缩进参考线、
 * 格式化、运行/保存快捷键，主题与排版跟随全局编辑器设置（VS Code 主题）。
 */

interface Props {
  value: string
  onChange: (value: string) => void
  onRun?: () => void
  className?: string
  onSave?: () => void
  /**
   * 编辑器实例建好了（只会调一次）。
   *
   * 给"延迟加载编辑器"的宿主用：Monaco 是 6MB 级的 chunk，宿主会先渲染界面、后挂编辑器，
   * 需要知道"什么时候才能真正往里插文本"。远端 SQL 工作台与分析两条不传，行为不变。
   */
  onReady?: () => void
  /**
   * 只读（"看一眼生成的 SQL"这类展示场景）：可选中、可复制，但不可编辑。
   * 不传就是原来的可编辑行为（远端 SQL 工作台 / 分析 / 加工定义都不传）。
   */
  readOnly?: boolean
  /** 当前标签的唯一 id（文件路径或 untitled-*），按标签维护独立 model 与视图状态。 */
  tabId?: string | null
  /** 当前选择的引擎（用于方言级 SQL 诊断）。 */
  engine?: string
  /**
   * 本地 SQL 面的方言。**只有分析与复合数据集这两条会传**（它们跑在本机 DuckDB 上）；
   * 远端 SQL 工作台走 `engine` + 远端方言目录，两个新 prop 都不传 —— 不传就是今天的行为。
   */
  dialect?: 'duckdb'
  /**
   * 可引用的来源表（表名 = 别名）+ 它们的列，用于补全。
   * 不传就不注册表/列补全（远端 SQL 工作台永远不传：它连不上本地 schema）。
   */
  tables?: Array<{ name: string; columns: string[] }>
  /**
   * **表达式单元格**（复合数据集 → 新建字段 → 高级档那条表达式输入）。
   *
   * 这一个 prop 收掉两件事，都是"这里填的是一段**表达式**、只有几行"带来的：
   * 关掉小地图/折叠/粘性滚动/行号（几行高的格子里它们只剩噪声），
   * 并且**不做语句级诊断**——`checkSql` 拿 node-sql-parser 按整条语句解析，
   * 一段裸表达式会被整段标红，那是假的。
   */
  compact?: boolean
  /**
   * 要不要跑**语句级诊断**（`checkSql` 按整条语句解析 → 标红）。默认跑。
   *
   * 关它的场景只有一个：这一格里放的是一段**表达式**，按整条语句解析必然整段报错，那是假的。
   * （`compact` 也会关掉诊断，但那只适合"没有小地图/行号"的小格子；「看这一列的 SQL」那个窗口
   * 要和整段 SQL 的窗口长得一模一样，所以它单独用这个 prop 关诊断、编辑器外观照旧。）
   */
  diagnostics?: boolean
}

/** SqlMonacoEditor 暴露给父组件的命令式方法。 */
export interface SqlMonacoEditorHandle {
  /** 触发内置 formatDocument（走 sql-formatter provider）。 */
  format: () => void
  /**
   * 在光标处插入一段文本（并保持焦点）。
   *
   * 给"点左侧字段就往 SQL 里插引用"用：让用户不必记住表名/列名，也避免手打错。
   * 新增方法，**不影响任何既有调用方**（远端 SQL 工作台不调它）。
   */
  insertText: (text: string) => void
}

// SQL 格式化 provider：挂到 Monaco 内置的 Shift+Alt+F（formatDocument）上。
// 按引擎用对应方言格式化（StarRocks 的 split()[1] 等语法 generic 'sql' 会报错）。
let formatProviderRegistered = false
const FORMAT_DIALECT: Record<string, SqlLanguage> = {
  STARROCKS_HIVE: 'hive',
  SPARK3: 'spark',
  STARROCKS: 'mysql',
  STARROCKS_CLUSTER: 'mysql',
  HIVE: 'hive',
  TRINO: 'trino',
  CLICKHOUSE: 'clickhouse',
}
// 单编辑器场景，用模块级变量记录当前格式化方言（provider 注册一次、运行时分发）。
let currentFormatDialect: SqlLanguage = 'sql'
function ensureSqlFormatProvider(): void {
  if (formatProviderRegistered) return
  formatProviderRegistered = true
  monaco.languages.registerDocumentFormattingEditProvider('sql', {
    provideDocumentFormattingEdits(model) {
      try {
        const fmt = formatSql(model.getValue(), {
          language: currentFormatDialect,
          keywordCase: 'upper',
        })
        return [{ range: model.getFullModelRange(), text: fmt }]
      } catch {
        return []
      }
    },
  })
}

// SQL 签名提示 provider：复用 Monaco 原生签名悬浮框（参数高亮/↑↓ 切重载/手动
// Ctrl+Shift+Space）。按引擎查对应方言的内置函数目录，纯文本反向扫描定位函数名与当前参数。
let signatureProviderRegistered = false
let currentFunctionDialect: FunctionDialect | null = null

/**
 * 本地 SQL 面（分析 / 复合数据集）的补全上下文。
 *
 * 为什么用模块级变量而不是闭包：补全 provider 是**全局注册一次**的（Monaco 的 provider
 * 按语言注册，不按编辑器实例），所以和 `currentFunctionDialect` 一样，让"当前可见的那个
 * 编辑器"把自己的上下文放进来。远端 SQL 工作台不会设置它 → 行为与今天完全一致。
 */
let localDuckdbContext: {
  tables: Array<{ name: string; columns: string[] }>
} | null = null
// IME 组合期间（拼音/五笔尚未上屏）标记：此时禁止补全弹窗，也禁止把 value
// 反向 setValue 回 model，否则中文输入会出现重影/重复上屏。
let imeComposing = false
/**
 * IME 刚提交完的时间戳。补全在**组合期**与**刚提交完的一小段**内都不弹：
 * 组合文本落进 model 的那一瞬间如果正好弹着候选，回车/空格会把候选也插进去，
 * 用户看到的就是"代码重影"。
 */
let imeCommittedAt = 0
const IME_SUGGEST_GRACE_MS = 150
function ensureSqlSignatureProvider(): void {
  if (signatureProviderRegistered) return
  signatureProviderRegistered = true
  monaco.languages.registerSignatureHelpProvider('sql', {
    signatureHelpTriggerCharacters: ['(', ','],
    provideSignatureHelp(model, position) {
      const dialect = currentFunctionDialect
      if (!dialect) return null
      const textBefore = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      })
      const ctx = resolveSignatureContext(textBefore)
      if (!ctx) return null
      const bare = ctx.name.includes('.') ? (ctx.name.split('.').pop() ?? ctx.name) : ctx.name
      const info = lookupFunction(dialect, bare)
      if (!info) return null
      const built = buildSignatures(info, ctx.name)
      const first = built[0]
      return {
        value: {
          signatures: built.map((b) => ({
            label: b.label,
            parameters: b.paramRanges.map((r) => ({ label: r as [number, number] })),
            documentation: b.doc,
          })),
          activeSignature: 0,
          activeParameter: first
            ? Math.min(ctx.activeParam, Math.max(0, first.paramRanges.length - 1))
            : 0,
        },
        dispose: () => {},
      }
    },
  })
}

// SQL 补全：关键字 + 当前引擎方言的内置函数（不做表/列 schema 补全）。
let completionProviderRegistered = false
function ensureSqlCompletionProvider(): void {
  if (completionProviderRegistered) return
  completionProviderRegistered = true
  monaco.languages.registerCompletionItemProvider('sql', {
    provideCompletionItems(model, position) {
      // IME 组合期间不弹补全（否则会打断中文输入法，出现重影/重复上屏）。
      if (imeComposing || Date.now() - imeCommittedAt < IME_SUGGEST_GRACE_MS) {
        return { suggestions: [] }
      }
      const word = model.getWordUntilPosition(position)
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      }
      const suggestions: monaco.languages.CompletionItem[] = []

      for (const kw of SQL_KEYWORDS) {
        suggestions.push({
          label: kw.label,
          kind: monaco.languages.CompletionItemKind.Keyword,
          insertText: kw.insertText,
          range,
          sortText: `0-${kw.label}`,
          documentation: kw.doc,
        })
      }

      const dialect = currentFunctionDialect
      if (dialect) {
        for (const [name, info] of listFunctions(dialect)) {
          const sig = info.signatures[0]
          const insertText =
            sig && sig.params.length > 0
              ? `${name}(${sig.params.map((p, i) => `\${${i + 1}:${p.name}}`).join(', ')})`
              : `${name}()`
          const insertTextRules =
            sig && sig.params.length > 0
              ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
              : undefined
          suggestions.push({
            label: name,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText,
            insertTextRules,
            range,
            sortText: `1-${name}`,
            detail: buildSignatures(info, name)[0]?.label,
            documentation: info.doc,
          })
        }
      }

      // 本地 DuckDB 面：DuckDB 关键字 + 函数 + 来源表名与列名。
      if (localDuckdbContext) {
        for (const kw of DUCKDB_KEYWORDS) {
          suggestions.push({
            label: kw.label,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw.insertText,
            insertTextRules: kw.insertText.includes('${')
              ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
              : undefined,
            range,
            sortText: `2-${kw.label}`,
            documentation: kw.doc,
          })
        }
        for (const fn of DUCKDB_FUNCTIONS) {
          const [head, ...args] = fn.signature.split('(')
          const params = (args.join('(').replace(/\)$/, '') ?? '').split(',').filter(Boolean)
          const hasParams = params.length > 0 && params[0] !== ''
          suggestions.push({
            label: fn.name,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText: hasParams
              ? `${head}(${params.map((p: string, i: number) => `\${${i + 1}:${p.trim()}}`).join(', ')})`
              : `${head}()`,
            insertTextRules: hasParams
              ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
              : undefined,
            range,
            sortText: `3-${fn.name}`,
            detail: fn.signature,
            documentation: fn.doc,
          })
        }
        const tables = localDuckdbContext.tables
        for (const t of tables) {
          suggestions.push({
            label: t.name,
            kind: monaco.languages.CompletionItemKind.Struct,
            // 表名要加双引号：别名允许中文（`FROM "订单明细"`）
            insertText: `"${t.name}"`,
            range,
            sortText: `1-${t.name}`, // 表名排在关键字/函数前面：最常用
            detail: `${t.columns.length} 列`,
          })
        }
        // 列名按"表名.列名"给，避免多表 join 时同名列分不清；
        // 同时给裸列名（单表查询最顺手）。
        const seen = new Set<string>()
        for (const t of tables) {
          for (const col of t.columns) {
            if (!seen.has(col)) {
              seen.add(col)
              suggestions.push({
                label: col,
                kind: monaco.languages.CompletionItemKind.Field,
                insertText: `"${col}"`,
                range,
                sortText: `1-${col}`,
                detail: `${t.name} 的列`,
              })
            }
            suggestions.push({
              label: `${t.name}.${col}`,
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: `"${t.name}"."${col}"`,
              range,
              sortText: `1-${t.name}.${col}`,
              detail: `${t.name} 的列`,
            })
          }
        }
      }

      return { suggestions }
    },
  })
}

function keyNameToKeyCode(key: string): number {
  switch (key) {
    case 'Enter':
      return monaco.KeyCode.Enter
    case 'ArrowUp':
      return monaco.KeyCode.UpArrow
    case 'ArrowDown':
      return monaco.KeyCode.DownArrow
    case 'ArrowLeft':
      return monaco.KeyCode.LeftArrow
    case 'ArrowRight':
      return monaco.KeyCode.RightArrow
    case '[':
      return monaco.KeyCode.BracketLeft
    case ']':
      return monaco.KeyCode.BracketRight
    case '/':
      return monaco.KeyCode.Slash
    case ',':
      return monaco.KeyCode.Comma
    case '.':
      return monaco.KeyCode.Period
    default:
      if (/^[a-zA-Z0-9]$/.test(key)) {
        const code = (monaco.KeyCode as unknown as Record<string, number>)[
          `Key${key.toUpperCase()}`
        ]
        return code ?? monaco.KeyCode.Unknown
      }
      return monaco.KeyCode.Unknown
  }
}

function comboToBinding(c: KeybindingCombo): number {
  let k = 0
  if (c.mod) k |= monaco.KeyMod.CtrlCmd
  if (c.shift) k |= monaco.KeyMod.Shift
  if (c.alt) k |= monaco.KeyMod.Alt
  // 大写单字母键（如 toggleMinimap 的 'M'）语义为 Shift+该字母，
  // Monaco 的 KeyCode.KeyM 不带 Shift 会匹配裸 'm'，故需显式补 Shift。
  if (c.key.length === 1 && c.key >= 'A' && c.key <= 'Z' && !c.shift) k |= monaco.KeyMod.Shift
  return k | keyNameToKeyCode(c.key)
}

function registerActions(
  ed: monaco.editor.IStandaloneCodeEditor,
  keybindings: Partial<Record<EditorActionId, KeybindingCombo>>,
  onSaveRef: { current: (() => void) | undefined },
  onRunRef: { current: (() => void) | undefined },
): monaco.IDisposable[] {
  // 委托到 Monaco 内置动作/命令；自定义动作（保存/运行/格式化/换行/小地图）就地处理。
  // 动态键位（addAction）会优先于内置键位解析，故用户自定义键位可覆盖内置默认键位。
  // 注意：必须用 ed.trigger 而不是 ed.getAction(id)?.run() —— undo/redo 是全局命令
  // （CommandsRegistry）而非编辑器动作，getAction('undo') 返回 null；trigger 会回退到
  // commandService.executeCommand，两者都能触发。
  const trigger = (id: string) => ed.trigger('keyboard', id, null)
  const defs: { actionId: EditorActionId; id: string; label: string; run: () => void }[] = [
    { actionId: 'save', id: 'eidon.save', label: '保存', run: () => onSaveRef.current?.() },
    { actionId: 'run', id: 'eidon.run', label: '运行 SQL', run: () => onRunRef.current?.() },
    { actionId: 'undo', id: 'eidon.undo', label: '撤销', run: () => trigger('undo') },
    { actionId: 'redo', id: 'eidon.redo', label: '重做', run: () => trigger('redo') },
    { actionId: 'find', id: 'eidon.find', label: '查找', run: () => trigger('actions.find') },
    {
      actionId: 'replace',
      id: 'eidon.replace',
      label: '替换',
      run: () => trigger('editor.action.startFindReplaceAction'),
    },
    {
      actionId: 'comment',
      id: 'eidon.comment',
      label: '切换注释',
      run: () => trigger('editor.action.commentLine'),
    },
    {
      actionId: 'format',
      id: 'eidon.formatSql',
      label: '格式化 SQL',
      run: () => trigger('editor.action.formatDocument'),
    },
    {
      actionId: 'toggleWordWrap',
      id: 'eidon.toggleWordWrap',
      label: '切换自动换行',
      run: () => {
        const s = useEditorSettings.getState()
        s.set('wordWrap', !s.wordWrap)
      },
    },
    {
      actionId: 'toggleMinimap',
      id: 'eidon.toggleMinimap',
      label: '切换小地图',
      run: () => {
        const s = useEditorSettings.getState()
        s.set('showMinimap', !s.showMinimap)
      },
    },
    {
      actionId: 'moveLineUp',
      id: 'eidon.moveLineUp',
      label: '上移行',
      run: () => trigger('editor.action.moveLinesUpAction'),
    },
    {
      actionId: 'moveLineDown',
      id: 'eidon.moveLineDown',
      label: '下移行',
      run: () => trigger('editor.action.moveLinesDownAction'),
    },
    {
      actionId: 'duplicateLine',
      id: 'eidon.duplicateLine',
      label: '复制行',
      run: () => trigger('editor.action.copyLinesUpAction'),
    },
    {
      actionId: 'deleteLine',
      id: 'eidon.deleteLine',
      label: '删除行',
      run: () => trigger('editor.action.deleteLines'),
    },
    {
      actionId: 'selectAllOccurrences',
      id: 'eidon.selectAll',
      label: '选择全部匹配',
      run: () => trigger('editor.action.selectHighlights'),
    },
    { actionId: 'fold', id: 'eidon.fold', label: '折叠全部', run: () => trigger('editor.foldAll') },
    {
      actionId: 'unfold',
      id: 'eidon.unfold',
      label: '展开全部',
      run: () => trigger('editor.unfoldAll'),
    },
    {
      actionId: 'gotoLine',
      id: 'eidon.gotoLine',
      label: '跳转到行',
      run: () => trigger('editor.action.gotoLine'),
    },
  ]
  return defs.map((d) =>
    ed.addAction({
      id: d.id,
      label: d.label,
      keybindings: [comboToBinding(resolveCombo(d.actionId, keybindings, isMac))],
      run: () => d.run(),
    }),
  )
}

function modelKeyOf(id?: string | null): string {
  return id ?? '__single__'
}

export const SqlMonacoEditor = forwardRef<SqlMonacoEditorHandle, Props>(function SqlMonacoEditor(
  {
    value,
    onChange,
    onRun,
    className,
    onSave,
    onReady,
    readOnly,
    tabId,
    engine,
    dialect,
    tables,
    compact,
    diagnostics,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  // 每个标签一个 ITextModel：undo/redo、内容都独立；视图状态（光标/滚动）单独存。
  const modelMapRef = useRef<Map<string, monaco.editor.ITextModel>>(new Map())
  const viewStateMapRef = useRef<Map<string, monaco.editor.ICodeEditorViewState | null>>(new Map())
  const changeSubRef = useRef<monaco.IDisposable | null>(null)
  const currentTabIdRef = useRef<string | null>(null)
  const actionsRef = useRef<monaco.IDisposable[]>([])
  const onChangeRef = useRef(onChange)
  const onRunRef = useRef(onRun)
  const onSaveRef = useRef(onSave)
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  const diagTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const engineRef = useRef(engine)
  // 最近一次从编辑器发往父组件的内容；仅当父组件的 value 与它不同（外部改动）
  // 时才把 value 写回 model，避免 IME 组合期间 setValue 造成中文重影。
  const lastEmittedRef = useRef(value)
  const { theme } = useTheme()
  const settings = useEditorSettings()
  const [ready, setReady] = useState(false)

  // 暴露 format()：跑 Monaco 内置 formatDocument（已挂 sql-formatter provider）。
  useImperativeHandle(ref, () => ({
    format: () => {
      editorRef.current?.getAction('editor.action.formatDocument')?.run()
    },
    insertText: (text: string) => {
      const ed = editorRef.current
      const selection = ed?.getSelection()
      if (!ed || !selection) return
      // 走 executeEdits（不是 setValue）：保留撤销栈与光标语义。
      ed.executeEdits('eidon-insert', [{ range: selection, text, forceMoveMarkers: true }])
      ed.focus()
    },
  }))

  const getOrCreateModel = useCallback((id: string | null | undefined, content: string) => {
    const key = modelKeyOf(id)
    let m = modelMapRef.current.get(key)
    if (!m) {
      m = monaco.editor.createModel(
        content,
        'sql',
        monaco.Uri.parse(`inmemory://sql/${encodeURIComponent(key)}`),
      )
      modelMapRef.current.set(key, m)
    }
    return m
  }, [])

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])
  useEffect(() => {
    onRunRef.current = onRun
  }, [onRun])
  useEffect(() => {
    onSaveRef.current = onSave
  }, [onSave])
  useEffect(() => {
    engineRef.current = engine
    currentFormatDialect = FORMAT_DIALECT[engine ?? ''] ?? 'sql'
    currentFunctionDialect = functionDialectFor(engine ?? '')
  }, [engine])

  // 本地 DuckDB 面：把"当前编辑器的来源表"交给补全 provider（离开时清掉，
  // 免得远端编辑器或另一个编辑器拿到过期的表名）。
  useEffect(() => {
    if (dialect !== 'duckdb') return
    localDuckdbContext = { tables: tables ?? [] }
    return () => {
      localDuckdbContext = null
    }
  }, [dialect, tables])

  // 方言级 SQL 诊断：内容变更后防抖 400ms，把 node-sql-parser 的语法错误标到 model 上。
  const scheduleDiagnostics = useCallback(
    (model: monaco.editor.ITextModel) => {
      // 表达式单元格不做语句级诊断（见 Props.compact / Props.diagnostics）
      if (compact || diagnostics === false) return
      if (diagTimerRef.current) clearTimeout(diagTimerRef.current)
      // 中文输入组合期间不排诊断：Markers 在组合提交前抖动，和"重影"是同一类视觉问题。
      if (imeComposing) return
      diagTimerRef.current = setTimeout(() => {
        const markers: monaco.editor.IMarkerData[] = checkSql(
          model.getValue(),
          engineRef.current ?? '',
        ).map((d) => ({
          startLineNumber: d.line,
          startColumn: d.column,
          endLineNumber: d.endLine,
          endColumn: d.endColumn,
          message: d.message,
          severity: monaco.MarkerSeverity.Error,
        }))
        monaco.editor.setModelMarkers(model, 'eidon-sql', markers)
      }, 400)
    },
    [compact, diagnostics],
  )

  const effectiveDark = theme === 'dark'
  const themeId = effectiveDark ? settings.darkThemeId : settings.lightThemeId
  const monacoThemeName = resolveTheme(themeId)
  const themeData = getThemeData(themeId)

  // 创建模型 + 编辑器（StrictMode 双挂载安全：清理时连同模型一起 dispose）。
  // 先异步加载 TextMate 引擎 + 注册主题，再激活当前主题并建编辑器。
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    host.textContent = ''
    // 捕获稳定的 Map 引用，供 cleanup 里 dispose（ref 对象本身不变，只增删条目）。
    const models = modelMapRef.current
    const viewStates = viewStateMapRef.current
    let disposed = false
    let ed: monaco.editor.IStandaloneCodeEditor | null = null
    let actions: monaco.IDisposable[] = []
    let findObserver: MutationObserver | null = null
    let compStart: monaco.IDisposable | null = null
    let compEnd: monaco.IDisposable | null = null

    ensureSqlFormatProvider()
    ensureSqlSignatureProvider()
    ensureSqlCompletionProvider()

    void (async () => {
      try {
        await registerVscodeThemes()
        if (disposed || !hostRef.current) return
        if (themeData) activateVscodeTheme(themeData)
      } catch (err) {
        // TextMate/WASM 加载失败时仍渲染编辑器（无 SQL 高亮），不阻断输入。
        console.error('[SqlMonacoEditor] TextMate init failed', err)
      }
      if (disposed || !hostRef.current) return

      const firstModel = getOrCreateModel(tabId, value)
      currentTabIdRef.current = modelKeyOf(tabId)

      ed = monaco.editor.create(host, {
        model: firstModel,
        theme: monacoThemeName,
        fontSize: settings.fontSize,
        tabSize: settings.tabSize,
        insertSpaces: settings.useSpaces,
        wordWrap: settings.wordWrap ? 'on' : 'off',
        minimap: {
          enabled: compact ? false : settings.showMinimap,
          renderCharacters: false,
          maxColumn: 120,
        },
        // 表达式单元格：行号/折叠/粘性滚动在几行高的格子里只是噪声
        lineNumbers: compact ? 'off' : 'on',
        lineDecorationsWidth: compact ? 8 : 10,
        autoClosingBrackets: settings.autoCloseBrackets ? 'always' : 'never',
        formatOnPaste: settings.formatOnPaste,
        folding: !compact,
        foldingHighlight: true,
        showFoldingControls: compact ? 'never' : 'mouseover',
        bracketPairColorization: { enabled: true },
        // 缩进线对齐本地 VS Code：只留垂直灰色缩进参考线 + 激活缩进块高亮；
        // 关掉括号对参考线（会成彩虹色/横向），只保留灰色的缩进线。
        guides: {
          bracketPairs: false,
          bracketPairsHorizontal: false,
          highlightActiveBracketPair: false,
          indentation: true,
          highlightActiveIndentation: true,
        },
        // 关闭查找面板出现在顶部时额外加的空白行（否则首行可被往下滚）。
        find: { addExtraSpaceOnTop: false },
        // 悬浮控件（签名提示/hover）按 viewport 固定定位，避免在编辑器首尾被 overflow 裁剪。
        fixedOverflowWidgets: true,
        renderLineHighlight: 'all',
        automaticLayout: true,
        stickyScroll: { enabled: compact !== true, maxLineCount: 5 },
        cursorBlinking: 'smooth',
        // 只读展示：仍然可选中复制（Monaco 的 readOnly 不禁选择），只是不给改
        readOnly: readOnly === true,
        renderWhitespace: 'selection',
        roundedSelection: true,
        selectOnLineNumbers: true,
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        fontFamily: MONACO_FONT_FAMILY,
        fontLigatures: true,
      })
      editorRef.current = ed
      // 通知宿主"可以往里插文本了"（延迟加载的宿主靠它把待插入的字段补上）
      onReadyRef.current?.()
      compStart = ed.onDidCompositionStart(() => {
        imeComposing = true
      })
      compEnd = ed.onDidCompositionEnd(() => {
        imeComposing = false
        imeCommittedAt = Date.now()
      })

      // 查找悬浮窗：把「关闭」按钮并入 .find-actions，使与「上一处/下一处/选区」同尺寸同间距。
      // Monaco 的 find widget 是懒创建（首次 Ctrl+F 才生成），故用 MutationObserver 监听；
      // 移动完成后断开，避免后续每次输入都重扫。
      const moveFindCloseBtn = () => {
        const widget = host.querySelector<HTMLElement>('.monaco-editor .find-widget')
        if (!widget) return
        // 宽度兜底：Monaco 默认 FIND_WIDGET_INITIAL_WIDTH=419，运行时改为 309。
        // build 已由 scripts/patch-monaco-find-width.js 改到 309，但 dev 预打包缓存
        // 可能仍是 419——这里在首次创建时直接设一次，让当前 dev 会话也立即生效。
        if (!widget.style.width || parseFloat(widget.style.width) > 330) {
          widget.style.width = '309px'
        }
        const actions = widget.querySelector('.find-actions')
        const close = widget.querySelector('.button.codicon-widget-close')
        if (actions && close && close.parentElement !== actions) {
          actions.appendChild(close)
          findObserver?.disconnect()
        }
      }
      moveFindCloseBtn()
      findObserver = new MutationObserver(() => moveFindCloseBtn())
      findObserver.observe(host, { childList: true, subtree: true })

      changeSubRef.current = firstModel.onDidChangeContent(() => {
        lastEmittedRef.current = firstModel.getValue()
        onChangeRef.current?.(firstModel.getValue())
        scheduleDiagnostics(firstModel)
      })
      actions = registerActions(ed, settings.keybindings, onSaveRef, onRunRef)
      actionsRef.current = actions
      scheduleDiagnostics(firstModel)
      setReady(true)
    })()

    return () => {
      disposed = true
      findObserver?.disconnect()
      compStart?.dispose()
      compEnd?.dispose()
      imeComposing = false
      if (diagTimerRef.current) clearTimeout(diagTimerRef.current)
      changeSubRef.current?.dispose()
      changeSubRef.current = null
      actions.forEach((d) => d.dispose())
      actionsRef.current = []
      ed?.dispose()
      // 释放所有按标签创建的 model。
      models.forEach((m) => m.dispose())
      models.clear()
      viewStates.clear()
      currentTabIdRef.current = null
      editorRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 主题变化 → 切 registry 主题 + 重注册 tokenizer（重新分词）+ 切 Monaco 主题。
  useEffect(() => {
    const ed = editorRef.current
    if (!ed) return
    if (themeData) activateVscodeTheme(themeData)
    monaco.editor.setTheme(monacoThemeName)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monacoThemeName])

  // 排版设置变化 → 重新应用到编辑器。
  useEffect(() => {
    const ed = editorRef.current
    if (!ed) return
    ed.updateOptions({
      fontSize: settings.fontSize,
      tabSize: settings.tabSize,
      insertSpaces: settings.useSpaces,
      wordWrap: settings.wordWrap ? 'on' : 'off',
      minimap: {
        enabled: compact ? false : settings.showMinimap,
        renderCharacters: false,
        maxColumn: 120,
      },
      autoClosingBrackets: settings.autoCloseBrackets ? 'always' : 'never',
      formatOnPaste: settings.formatOnPaste,
    })
  }, [
    compact,
    settings.fontSize,
    settings.tabSize,
    settings.useSpaces,
    settings.wordWrap,
    settings.showMinimap,
    settings.autoCloseBrackets,
    settings.formatOnPaste,
  ])

  // 快捷键变化 → 才重建动作（可配置快捷键）。避免与上面对设置变化的处理耦合。
  useEffect(() => {
    const ed = editorRef.current
    if (!ed) return
    actionsRef.current.forEach((d) => d.dispose())
    actionsRef.current = registerActions(ed, settings.keybindings, onSaveRef, onRunRef)
  }, [settings.keybindings])

  // 切换标签 / 内容变化 → 切换对应 model 并恢复视图状态（每标签独立 undo/cursor/scroll）。
  useEffect(() => {
    const ed = editorRef.current
    if (!ed || !ready) return
    const key = modelKeyOf(tabId)
    const model = getOrCreateModel(tabId, value)
    if (ed.getModel() !== model) {
      // 保存旧标签的视图状态（光标/滚动）。
      if (currentTabIdRef.current) {
        viewStateMapRef.current.set(currentTabIdRef.current, ed.saveViewState())
      }
      ed.setModel(model)
      currentTabIdRef.current = key
      lastEmittedRef.current = model.getValue()
      const vs = viewStateMapRef.current.get(key)
      if (vs) ed.restoreViewState(vs)
      // 重新把内容变更回调绑定到新 model。
      changeSubRef.current?.dispose()
      changeSubRef.current = model.onDidChangeContent(() => {
        lastEmittedRef.current = model.getValue()
        onChangeRef.current?.(model.getValue())
        scheduleDiagnostics(model)
      })
      scheduleDiagnostics(model)
    } else if (!imeComposing && value !== lastEmittedRef.current) {
      // 外部内容变化（非编辑器输入）才写回；IME 组合期间绝不 setValue。
      lastEmittedRef.current = value
      model.setValue(value)
    }
  }, [tabId, value, ready, getOrCreateModel, scheduleDiagnostics])

  // 引擎切换 → 用新方言重跑当前 model 的诊断。
  useEffect(() => {
    const model = editorRef.current?.getModel()
    if (model) scheduleDiagnostics(model)
  }, [engine, scheduleDiagnostics])

  return <div ref={hostRef} className={className} />
})
