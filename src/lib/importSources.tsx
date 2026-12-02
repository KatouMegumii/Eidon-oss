import { ClipboardPaste, FileText, Layers } from 'lucide-react'
import { listImportSources } from './connectorRegistry'

/** 内核认的三种来源 + 连接器注册进来的 id（`lib/connectorRegistry`）。 */
export type ImportSource = 'file' | 'paste' | 'composite' | (string & {})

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

/** Shared import-method options used by the topbar actions dropdown
 *  (ImportSourceMenu) and the empty-state source picker (ImportSourcePicker).
 *  顺序：文件、粘贴、连接器（按注册顺序）、复合。 */
export function importSourceOptions(): ImportSourceOption[] {
  const connectors = listImportSources().map(({ id, label, icon }) => ({ id, label, icon }))
  return [FILE, PASTE, ...connectors, COMPOSITE]
}
