import { useQuery } from '@tanstack/react-query'
import { MoreHorizontal, Plus } from 'lucide-react'
import { CONNECTOR_BRAND } from '../../components/icons/autoIcon'
import { RowIcon } from '../../components/icons/RowIcon'
import {
  CONNECTOR_LABEL,
  connectionHost,
  dataConnectionApi,
  sourceKindOf,
  type DataConnection,
} from '../../lib/dataConnectionApi'
import { connectionSource, importSourceOptions, type ImportSource } from '../../lib/importSources'
import { queryKeys } from '../../lib/queryKeys'

/** 菜单里最多直接列几条已存的连接；多的进「更多连接…」。 */
export const MAX_LISTED_CONNECTIONS = 6

/** 菜单 / 来源格子里的一项。 */
export interface ImportEntry {
  value: string
  label: string
  hint?: string
  icon: React.ReactNode
  disabled?: boolean
  /** 这一项开始新的一组（菜单里画分隔线） */
  dividerBefore?: boolean
  action: { kind: 'source'; source: ImportSource } | { kind: 'more' } | { kind: 'add' }
}

/** 一条连接 → 一项：自己的图标、名字，说明是「类型 · 主机」。 */
export function connectionEntry(c: DataConnection, dividerBefore = false): ImportEntry {
  return {
    value: `conn:${c.id}`,
    label: c.label,
    hint: `${CONNECTOR_LABEL[c.config.kind]} · ${connectionHost(c.config)}`,
    icon: <RowIcon icon={c.icon} auto={CONNECTOR_BRAND[c.config.kind]} name={c.label} />,
    dividerBefore,
    action: { kind: 'source', source: connectionSource(sourceKindOf(c.config.kind), c.id) },
  }
}

/**
 * 导入菜单与空态来源格子的内容（S5）：本地文件、粘贴数据 → 已存的连接（最近用过的在前，最多
 * [`MAX_LISTED_CONNECTIONS`] 条，多的进「更多连接…」）→「添加连接…」→ 插件来源 → 复合数据集。
 *
 * 连接读 `queryKeys.dataConnections()`：与设置页同一份缓存，设置里增删改之后这里马上跟着变。
 * 内核的「数据库 / MCP / HTTP API」三个泛泛的入口不再单列：它们由具体的连接和「添加连接…」取代。
 */
export function useImportSourceEntries(): {
  entries: ImportEntry[]
  connections: DataConnection[]
} {
  const query = useQuery({ queryKey: queryKeys.dataConnections(), queryFn: dataConnectionApi.list })
  // 后端已按「最近使用 → 创建时间」排好
  const connections = query.data ?? []
  const { file, paste, plugins, composite } = importSourceOptions()
  const asEntry = (o: {
    id: string
    label: string
    icon: React.ReactNode
    disabled?: boolean
  }) => ({
    value: o.id,
    label: o.label,
    icon: o.icon,
    disabled: o.disabled,
    action: { kind: 'source' as const, source: o.id },
  })

  const listed = connections.slice(0, MAX_LISTED_CONNECTIONS)
  const entries: ImportEntry[] = [
    asEntry(file),
    asEntry(paste),
    ...listed.map((c, i) => connectionEntry(c, i === 0)),
    ...(connections.length > MAX_LISTED_CONNECTIONS
      ? [
          {
            value: 'more-connections',
            label: '更多连接…',
            hint: `共 ${connections.length} 条`,
            icon: <MoreHorizontal size={14} />,
            action: { kind: 'more' as const },
          },
        ]
      : []),
    {
      value: 'add-connection',
      label: '添加连接…',
      icon: <Plus size={14} />,
      dividerBefore: listed.length === 0,
      action: { kind: 'add' },
    },
    ...plugins.map((p, i) => ({ ...asEntry(p), dividerBefore: i === 0 })),
    { ...asEntry(composite), dividerBefore: true },
  ]
  return { entries, connections }
}

/** 「更多连接…」里的搜索：按名字、类型、主机过滤（不区分大小写）。 */
export function filterConnections(connections: DataConnection[], query: string): DataConnection[] {
  const q = query.trim().toLowerCase()
  if (!q) return connections
  return connections.filter((c) =>
    [c.label, CONNECTOR_LABEL[c.config.kind], connectionHost(c.config), c.summary].some((s) =>
      s.toLowerCase().includes(q),
    ),
  )
}
