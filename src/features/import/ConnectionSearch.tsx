import { useState } from 'react'
import { MenuRows } from '../../components/controls/MenuRows'
import type { DataConnection } from '../../lib/dataConnectionApi'
import type { ImportSource } from '../../lib/importSources'
import { connectionEntry, filterConnections } from './useImportSourceEntries'

/**
 * 「更多连接…」（S5）：一个搜索框 + 全部已存连接的列表，按名字、类型、主机过滤。
 * 导入菜单里是同一个面板换页，空态来源格子里放在弹窗里。
 */
export function ConnectionSearch({
  connections,
  onPick,
}: {
  connections: DataConnection[]
  onPick: (source: ImportSource) => void
}) {
  const [query, setQuery] = useState('')
  const matches = filterConnections(connections, query).map((c) => connectionEntry(c))

  return (
    <div className="connection-search">
      {/* 与 `Select` 可搜索时的搜索框同一套样式（`.sel__search`） */}
      <input
        className="sel__search"
        role="searchbox"
        aria-label="搜索连接"
        placeholder="名字、类型或主机"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <MenuRows
        role="menu"
        ariaLabel="连接"
        itemRole="menuitem"
        className="sel__list--menu connection-search__list"
        options={matches.map(({ value, label, hint, icon }) => ({ value, label, hint, icon }))}
        empty={<div className="sel__empty">没有匹配的连接</div>}
        onPick={(o) => {
          const entry = matches.find((m) => m.value === o.value)
          if (entry?.action.kind === 'source') onPick(entry.action.source)
        }}
      />
    </div>
  )
}
