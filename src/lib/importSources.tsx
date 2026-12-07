import { ClipboardPaste, FileText, Layers } from 'lucide-react'
import { listImportSources } from './connectorRegistry'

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
 * 已存的连接由 `features/import/useImportSourceEntries` 插在粘贴之后（S5）；内核的三种查询来源
 * （数据库 / MCP / HTTP API）不在这里单列，由具体的连接与「添加连接…」取代。
 */
export function importSourceOptions(): {
  file: ImportSourceOption
  paste: ImportSourceOption
  plugins: ImportSourceOption[]
  composite: ImportSourceOption
} {
  const plugins = listImportSources()
    .filter(({ id }) => !(QUERY_SOURCE_IDS as readonly string[]).includes(id))
    .map(({ id, label, icon }) => ({ id, label, icon }))
  return { file: FILE, paste: PASTE, plugins, composite: COMPOSITE }
}
