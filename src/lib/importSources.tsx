import { ClipboardPaste, Database, FileText, Globe, Layers, Plug } from 'lucide-react'
import { listImportSources, type ImportMethod } from './connectorRegistry'

/**
 * 内核认的三种来源 + 连接器注册进来的 id（`lib/connectorRegistry`）。
 * 从菜单里选了一条已存的连接（S5）时是 `<来源 id>@<连接 id>`（见 [`connectionSource`]），
 * 向导按它预选那条连接。
 */
export type ImportSource = 'file' | 'paste' | 'composite' | (string & {})

/** 内核的三种查询来源（向导是同一个，按连接类型分）。 */
const QUERY_SOURCE_IDS = ['database', 'mcp', 'http'] as const

/** 「用这条已存的连接导入」：来源 id + 连接 id。 */
export function connectionSource(sourceId: string, connectionId: string): ImportSource {
  return `${sourceId}@${connectionId}`
}

/** 拆开 [`connectionSource`]；普通来源 `connectionId` 为空。 */
export function parseImportSource(source: ImportSource): {
  id: string
  connectionId?: string
} {
  const at = source.indexOf('@')
  return at < 0 ? { id: source } : { id: source.slice(0, at), connectionId: source.slice(at + 1) }
}

export type ImportSourceOption = {
  id: string
  label: string
  icon: React.ReactNode
  disabled?: boolean
}

/** 一种导入方式 + 它下面可选的来源。菜单只列方式，点进去再选来源。 */
export interface ImportMethodOption {
  id: ImportMethod
  label: string
  icon: React.ReactNode
  sources: ImportSourceOption[]
}

const FILE: ImportSourceOption = { id: 'file', label: '本地文件', icon: <FileText size={14} /> }
const PASTE: ImportSourceOption = {
  id: 'paste',
  label: '粘贴数据',
  icon: <ClipboardPaste size={14} />,
}
/* 复合：数据不是从外部导进来的，而是由**已有数据集的版本**算出来的（join/派生）。
   放在同一份清单里是因为它和文件 / 粘贴 / 连接器回答的是同一个问题 ——
   "这份数据的来源是什么"。 */
const COMPOSITE: ImportSourceOption = {
  id: 'composite',
  label: '复合数据集',
  icon: <Layers size={14} />,
}

/**
 * 导入菜单（`ImportSourceMenu`）与空态来源格子（`ImportSourcePicker`）共用的固定来源。
 *
 * **按方式列**：文件 / 粘贴 / SQL 查询 / HTTP 接口 / 复合。
 * SQL 下面挂数据库、MCP 与注册为 `method: 'sql'` 的插件；HTTP 下面挂 HTTP API
 * 与注册为 `method: 'http'` 的插件。具体连接仍在向导里选。
 */
export function importSourceOptions(): {
  file: ImportSourceOption
  paste: ImportSourceOption
  methods: ImportMethodOption[]
  /** 没声明 method 的插件来源：自己占一行。 */
  plugins: ImportSourceOption[]
  composite: ImportSourceOption
} {
  const registered = listImportSources()
  const core = (id: string, label: string, icon: React.ReactNode): ImportSourceOption => {
    const hit = registered.find((s) => s.id === id)
    return { id, label: hit?.label ?? label, icon: hit?.icon ?? icon }
  }
  const withCore = (method: ImportMethod, base: ImportSourceOption[]): ImportSourceOption[] => {
    const reg = registered
      .filter((s) => s.method === method)
      .map(({ id, label, icon }) => ({ id, label, icon }))
    const seen = new Set(reg.map((s) => s.id))
    return [...base.filter((s) => !seen.has(s.id)), ...reg]
  }

  return {
    file: FILE,
    paste: PASTE,
    methods: [
      {
        id: 'sql',
        label: 'SQL 查询',
        icon: <Database size={14} />,
        sources: withCore('sql', [
          core('database', '数据库', <Database size={14} />),
          core('mcp', 'MCP', <Plug size={14} />),
        ]),
      },
      {
        id: 'http',
        label: 'HTTP 接口',
        icon: <Globe size={14} />,
        sources: withCore('http', [core('http', 'HTTP API', <Globe size={14} />)]),
      },
    ],
    plugins: registered
      .filter((s) => !s.method && !(QUERY_SOURCE_IDS as readonly string[]).includes(s.id))
      .map(({ id, label, icon }) => ({ id, label, icon })),
    composite: COMPOSITE,
  }
}
