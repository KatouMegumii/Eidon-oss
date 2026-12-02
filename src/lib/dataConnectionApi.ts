/**
 * 数据连接（OS-04b，`docs/ENGINEERING.md` §7）。
 *
 * 内核自带四种连接器：PostgreSQL / MySQL（同协议覆盖 StarRocks、Doris、TiDB）/ SQLite / 通用 MCP。
 * 配置不含密钥；密码 / token / OAuth 凭据在后端的 Keychain 里，前端只知道 `has_secret`。
 * 预览最多 100 行；完整结果在后端写成临时 CSV，再走文件导入流水线（大结果不过 IPC）。
 */
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { invoke } from './invoke'

export type ConnectorKind = 'postgres' | 'mysql' | 'sqlite' | 'mcp'
export type TlsMode = 'disable' | 'prefer' | 'require'
export type McpAuth = 'none' | 'bearer' | 'oauth'

export interface ServerConfig {
  host: string
  port?: number | null
  database: string
  user: string
  tls: TlsMode
}

export interface McpOAuthConfig {
  authorize_url: string
  token_url: string
  register_url?: string | null
  client_id?: string | null
  scope?: string | null
}

export interface McpConfig {
  url: string
  auth: McpAuth
  oauth?: McpOAuthConfig | null
  tool: string
  sql_arg: string
  extra_args?: Record<string, unknown> | null
}

export type ConnectionConfig =
  | ({ kind: 'postgres' } & ServerConfig)
  | ({ kind: 'mysql' } & ServerConfig)
  | { kind: 'sqlite'; path: string }
  | ({ kind: 'mcp' } & McpConfig)

export interface DataConnection {
  id: string
  label: string
  config: ConnectionConfig
  /** 列表里那一行的地址说明（不含密钥）。 */
  summary: string
  has_secret: boolean
  created_at: number
  last_used_at: number | null
}

export interface SaveDataConnectionRequest {
  id?: string | null
  label: string
  config: ConnectionConfig
  /** 省略 / null = 不动已存的；空串 = 清掉；其余 = 换成它。 */
  secret?: string | null
}

export interface ConnectionTestResult {
  ok: boolean
  message: string
}

/** 单元格一律文本，`null` = NULL。 */
export interface QueryTable {
  columns: string[]
  rows: (string | null)[][]
  truncated: boolean
}

export interface FetchedResult {
  temp_path: string
  columns: string[]
  row_count: number
}

export interface FetchProgress {
  fetch_id: string
  rows: number
}

export const CONNECTOR_LABEL: Record<ConnectorKind, string> = {
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  sqlite: 'SQLite',
  mcp: 'MCP',
}

/** 导入后落进 `datasets.source_kind` 的值：三种数据库共用一个，MCP 单独一个（与后端一致）。 */
export function sourceKindOf(kind: ConnectorKind): 'database' | 'mcp' {
  return kind === 'mcp' ? 'mcp' : 'database'
}

/** 这条连接要不要密钥、叫什么（编辑器的标签与占位用）。 */
export function secretLabel(config: ConnectionConfig): string | null {
  switch (config.kind) {
    case 'postgres':
    case 'mysql':
      return '密码'
    case 'sqlite':
      return null
    case 'mcp':
      return config.auth === 'bearer' ? 'Token' : null
  }
}

export const FETCH_PROGRESS_EVENT = 'data-connection://fetch-progress'

export const dataConnectionApi = {
  list: (): Promise<DataConnection[]> => invoke<DataConnection[]>('data_connections_list'),

  save: (request: SaveDataConnectionRequest): Promise<DataConnection> =>
    invoke<DataConnection>('data_connection_save', { request }),

  remove: (id: string): Promise<boolean> => invoke<boolean>('data_connection_delete', { id }),

  test: (id: string): Promise<ConnectionTestResult> =>
    invoke<ConnectionTestResult>('data_connection_test', { id }),

  authorize: (id: string): Promise<DataConnection> =>
    invoke<DataConnection>('data_connection_authorize', { id }),

  preview: (id: string, sql: string): Promise<QueryTable> =>
    invoke<QueryTable>('data_connection_preview', { id, sql }),

  fetch: (id: string, sql: string, fetchId: string): Promise<FetchedResult> =>
    invoke<FetchedResult>('data_connection_fetch', { id, sql, fetch_id: fetchId }),

  cancelFetch: (fetchId: string): Promise<boolean> =>
    invoke<boolean>('data_connection_cancel_fetch', { fetch_id: fetchId }),

  onFetchProgress: (handler: (p: FetchProgress) => void): Promise<UnlistenFn> =>
    listen<FetchProgress>(FETCH_PROGRESS_EVENT, (e) => handler(e.payload)),
}
