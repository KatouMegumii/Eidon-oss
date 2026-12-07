import { Database, Globe, Plug } from 'lucide-react'
import { registerImportSource, registerSourceRenderer } from '../../../lib/connectorRegistry'
import { CONNECTOR_LABEL, type ConnectorKind } from '../../../lib/dataConnectionApi'
import type { DatasetSourceDetail } from '../../../lib/datasetApi'
import { lazyComponent } from '../../../lib/lazyComponent'

/** 向导在打开时才加载：静态引入会把 Select / 弹窗层（Base UI）拖进首屏包。 */
const DatabaseWizard = lazyComponent(() => import('./wizards').then((m) => m.DatabaseWizard))
const McpWizard = lazyComponent(() => import('./wizards').then((m) => m.McpWizard))
const HttpWizard = lazyComponent(() => import('./wizards').then((m) => m.HttpWizard))

/**
 * 内核自己的三种查询来源（OS-04b）：数据库（PostgreSQL / MySQL / SQLite）、MCP 与 HTTP API（2026-12-04）。
 *
 * 和插件走同一张注册表（`lib/connectorRegistry`），只是住在内核里、公开版也有。
 * 来源快照：`mcp_query` = 查询原文（HTTP 是请求的 JSON），`mcp_connection` = `{id, label, connector}`（见后端 `origin.rs`）。
 */

/** Tooltip 是 HTML 字符串，业务值（连接名、SQL）必须先转义。 */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

interface ConnectionRef {
  label: string
  connector: ConnectorKind | null
}

function connectionRef(d: DatasetSourceDetail | null, fallback: string): ConnectionRef {
  try {
    const ref = JSON.parse(d?.mcp_connection ?? '') as { label?: unknown; connector?: unknown }
    return {
      label: typeof ref.label === 'string' && ref.label ? ref.label : fallback,
      connector:
        typeof ref.connector === 'string' && ref.connector in CONNECTOR_LABEL
          ? (ref.connector as ConnectorKind)
          : null,
    }
  } catch {
    return { label: fallback, connector: null }
  }
}

/** 血缘里那一行查询摘要：SQL 取第一行；HTTP 取「方法 路径」（快照里是 JSON，原样显示没法读）。 */
function querySummary(query: string, http: boolean): string {
  if (!http) return query
  try {
    const spec = JSON.parse(query) as { method?: unknown; path?: unknown }
    const method = typeof spec.method === 'string' ? spec.method : 'GET'
    const path = typeof spec.path === 'string' && spec.path.trim() ? spec.path.trim() : '/'
    return `${method} ${path}`
  } catch {
    return ''
  }
}

function lineage(fallback: string, http = false) {
  return (d: DatasetSourceDetail | null) => {
    const ref = connectionRef(d, fallback)
    const query = querySummary(d?.mcp_query ?? '', http)
    const kind = ref.connector ? CONNECTOR_LABEL[ref.connector] : fallback
    const firstLine = query.split('\n').find((l) => l.trim()) ?? ''
    return {
      name: ref.label,
      meta: firstLine.length > 28 ? `${firstLine.slice(0, 28)}…` : firstLine || kind,
      tooltip: [
        `<b>${esc(ref.label)}</b>`,
        esc(kind),
        query
          ? `<span style="font-family:var(--font-mono,monospace)">${esc(query.slice(0, 400))}</span>`
          : null,
      ]
        .filter((x): x is string => !!x)
        .join('<br/>'),
    }
  }
}

export function registerQueryConnectors(): void {
  registerImportSource({
    id: 'database',
    label: '数据库',
    icon: <Database size={14} />,
    Wizard: DatabaseWizard,
    wide: true,
    method: 'sql',
  })
  registerImportSource({
    id: 'mcp',
    label: 'MCP',
    icon: <Plug size={14} />,
    Wizard: McpWizard,
    wide: true,
    method: 'sql',
  })
  registerSourceRenderer({
    kind: 'database',
    label: '数据库',
    icon: <Database size={13} />,
    lineage: lineage('数据库'),
    usageLabel: (d) => connectionRef(d, '数据库').label,
  })
  registerSourceRenderer({
    kind: 'mcp',
    label: 'MCP',
    icon: <Plug size={13} />,
    lineage: lineage('MCP'),
    usageLabel: (d) => connectionRef(d, 'MCP').label,
  })
  registerImportSource({
    id: 'http',
    label: 'HTTP API',
    icon: <Globe size={14} />,
    Wizard: HttpWizard,
    wide: true,
    method: 'http',
  })
  registerSourceRenderer({
    kind: 'http',
    label: 'HTTP API',
    icon: <Globe size={13} />,
    lineage: lineage('HTTP API', true),
    usageLabel: (d) => connectionRef(d, 'HTTP API').label,
  })
}
