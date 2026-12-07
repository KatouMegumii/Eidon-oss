import { Plus } from 'lucide-react'
import { importSourceOptions, type ImportSource } from '../../lib/importSources'

export interface ImportEntrySource {
  id: string
  label: string
  icon: React.ReactNode
}

/** 菜单 / 来源格子里的一项。 */
export interface ImportEntry {
  value: string
  label: string
  hint?: string
  icon: React.ReactNode
  disabled?: boolean
  /** 这一项开始新的一组（菜单里画分隔线） */
  dividerBefore?: boolean
  action:
    | { kind: 'source'; source: ImportSource }
    /** 一种方式下有多个来源：点进去再选。 */
    | { kind: 'sources'; sources: ImportEntrySource[] }
    | { kind: 'add' }
}

/**
 * 导入菜单与空态来源格子的内容：**按导入方式**列，方式下面再选来源。
 *
 * 菜单只有方式（文件 / 粘贴 / SQL / HTTP / 复合），连接与插件来源都在方式的第二层；
 * 这样菜单长度不随连接或插件增长，也不会把「文件 / 粘贴 / 复合」挤到下面。
 */
export function useImportSourceEntries(): { entries: ImportEntry[] } {
  const { file, paste, methods, plugins, composite } = importSourceOptions()
  const asEntry = (o: {
    id: string
    label: string
    icon: React.ReactNode
    disabled?: boolean
  }): ImportEntry => ({
    value: o.id,
    label: o.label,
    icon: o.icon,
    disabled: o.disabled,
    action: { kind: 'source', source: o.id },
  })

  return {
    entries: [
      asEntry(file),
      asEntry(paste),
      ...methods
        .filter((m) => m.sources.length > 0)
        .map((m): ImportEntry => ({
          value: m.id,
          label: m.label,
          icon: m.icon,
          action:
            m.sources.length === 1
              ? { kind: 'source', source: m.sources[0].id }
              : { kind: 'sources', sources: m.sources },
        })),
      ...plugins.map((p, i) => ({ ...asEntry(p), dividerBefore: i === 0 })),
      { ...asEntry(composite), dividerBefore: true },
      {
        value: 'add-connection',
        label: '添加连接…',
        icon: <Plus size={14} />,
        dividerBefore: true,
        action: { kind: 'add' },
      },
    ],
  }
}
