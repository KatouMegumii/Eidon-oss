/**
 * 数据连接（OS-04b，`docs/ENGINEERING.md` §7）。
 *
 * 内核自带五种连接器：PostgreSQL / MySQL（同协议覆盖 StarRocks、Doris、TiDB）/ SQLite / 通用 MCP /
 * HTTP API（REST 接口的 JSON → 表，2026-12-04）。
 * 配置不含密钥；密码 / token / OAuth 凭据在后端的 Keychain 里，前端只知道 `has_secret`。
 * 预览最多 100 行；完整结果在后端写成临时 CSV，再走文件导入流水线（大结果不过 IPC）。
 */
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { IconView } from './iconApi'
import { invoke } from './invoke'

export type ConnectorKind = 'postgres' | 'mysql' | 'sqlite' | 'mcp' | 'http'
export type TlsMode = 'disable' | 'prefer' | 'require'
export type McpAuth = 'none' | 'bearer' | 'oauth'
export type HttpAuth = 'none' | 'bearer' | 'header' | 'basic' | 'oauth' | 'browser'

/**
 * 浏览器登录的会话状态（S6）。会话本身（Cookie）只在后端内存里，前端只知道状态。
 * `restoring` = 启动时正在静默恢复。
 */
export type BrowserSessionState = 'logged_in' | 'needs_login' | 'expired' | 'restoring'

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

export interface HttpConfig {
  /** 接口的根地址；每次取数的路径只能接在它后面 */
  base_url: string
  auth: HttpAuth
  /** `auth = header` 时的请求头名（值是密钥） */
  header_name?: string | null
  /** `auth = basic` 时的用户名（密码是密钥） */
  basic_user?: string | null
  oauth?: McpOAuthConfig | null
  /** `auth = browser`：登录窗口打开的地址（缺省 = 根地址） */
  login_url?: string | null
  /** `auth = browser`：检测路径（接在根地址后面，2xx 且是 JSON 才算登录了） */
  check_path?: string | null
  /** `auth = browser`，可选：从这个 Cookie 取值放进 `csrf_header` 那个请求头 */
  csrf_cookie?: string | null
  csrf_header?: string | null
}

/**
 * HTTP API 的一次取数（导入向导里填，存进来源快照；刷新照着再跑）。与后端 `http::HttpRequest` 同形。
 * 分页参数一律放在查询串里。
 */
export type HttpPagination =
  | { type: 'none' }
  | { type: 'page'; page_param: string; size_param: string; size: number; start: number }
  | { type: 'offset'; offset_param: string; limit_param: string; limit: number }
  | { type: 'cursor'; cursor_path: string; cursor_param: string }

export interface HttpRequestSpec {
  method: 'GET' | 'POST'
  path: string
  params: { name: string; value: string }[]
  body?: unknown
  records_path: string
  pagination: HttpPagination
  max_pages?: number | null
  max_rows?: number | null
}

export type ConnectionConfig =
  | ({ kind: 'postgres' } & ServerConfig)
  | ({ kind: 'mysql' } & ServerConfig)
  | { kind: 'sqlite'; path: string }
  | ({ kind: 'mcp' } & McpConfig)
  | ({ kind: 'http' } & HttpConfig)

export interface DataConnection {
  id: string
  label: string
  config: ConnectionConfig
  /** 列表里那一行的地址说明（不含密钥）。 */
  summary: string
  has_secret: boolean
  created_at: number
  last_used_at: number | null
  /** 用户选的图标；没有 = 自动（S3） */
  icon?: IconView | null
  /** 浏览器登录的会话状态；别的认证方式没有（S6） */
  session?: BrowserSessionState | null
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
  http: 'HTTP API',
}

export type QuerySourceKind = 'database' | 'mcp' | 'http'

/** 导入后落进 `datasets.source_kind` 的值：三种数据库共用一个，MCP、HTTP 各一个（与后端一致）。 */
export function sourceKindOf(kind: ConnectorKind): QuerySourceKind {
  return kind === 'mcp' ? 'mcp' : kind === 'http' ? 'http' : 'database'
}

/** 一行说明里的「主机」：数据库是 host:port，SQLite 是文件名，MCP / HTTP 是地址的主机。 */
export function connectionHost(config: ConnectionConfig): string {
  const hostOf = (url: string) => {
    try {
      return new URL(url).host || url
    } catch {
      return url
    }
  }
  switch (config.kind) {
    case 'postgres':
    case 'mysql':
      return config.port ? `${config.host}:${config.port}` : config.host
    case 'sqlite':
      return config.path.split(/[\\/]/).pop() || config.path
    case 'mcp':
      return hostOf(config.url)
    case 'http':
      return hostOf(config.base_url)
  }
}

/** 这条连接要不要走浏览器授权（OAuth）。 */
export function usesOAuth(config: ConnectionConfig): boolean {
  return (config.kind === 'mcp' || config.kind === 'http') && config.auth === 'oauth'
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
    case 'http':
      return config.auth === 'bearer'
        ? 'Token'
        : config.auth === 'header'
          ? '请求头的值'
          : config.auth === 'basic'
            ? '密码'
            : null
  }
}

export const FETCH_PROGRESS_EVENT = 'data-connection://fetch-progress'
/** 浏览器登录的会话状态变了（登录成功、失效、断开、恢复完）；载荷是连接 id。 */
export const SESSION_CHANGED_EVENT = 'browser-session://changed'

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

  /** 浏览器登录：开登录窗口，等用户登完（关窗 = 取消，5 分钟超时）。 */
  login: (id: string): Promise<DataConnection> =>
    invoke<DataConnection>('data_connection_login', { id }),

  /** 取消正在进行的登录（关掉登录窗口）。 */
  cancelLogin: (id: string): Promise<boolean> =>
    invoke<boolean>('data_connection_login_cancel', { id }),

  /** 断开浏览器登录：丢掉会话，清掉这条连接的 Cookie 存储。 */
  logout: (id: string): Promise<DataConnection> =>
    invoke<DataConnection>('data_connection_logout', { id }),

  onSessionChanged: (handler: (id: string) => void): Promise<UnlistenFn> =>
    listen<string>(SESSION_CHANGED_EVENT, (e) => handler(e.payload)),
}
