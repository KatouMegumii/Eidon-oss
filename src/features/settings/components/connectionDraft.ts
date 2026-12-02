import type {
  ConnectionConfig,
  ConnectorKind,
  McpAuth,
  TlsMode,
} from '../../../lib/dataConnectionApi'

/**
 * 连接编辑器的草稿（OS-04b）：四种连接器的字段都放在一份平铺的表里，切类型时已填的不丢。
 * 提交时按类型收成后端要的 `ConnectionConfig`；格式问题在这里先说清，其余以后端校验为准。
 */
export interface ConnectionDraft {
  kind: ConnectorKind
  host: string
  port: string
  database: string
  user: string
  tls: TlsMode
  path: string
  url: string
  auth: McpAuth
  tool: string
  sqlArg: string
  extraArgs: string
  authorizeUrl: string
  tokenUrl: string
  registerUrl: string
  clientId: string
  scope: string
}

export const DEFAULT_PORT: Record<'postgres' | 'mysql', number> = { postgres: 5432, mysql: 3306 }

export function emptyDraft(kind: ConnectorKind = 'postgres'): ConnectionDraft {
  return {
    kind,
    host: '',
    port: '',
    database: '',
    user: '',
    tls: 'prefer',
    path: '',
    url: '',
    auth: 'none',
    tool: '',
    sqlArg: 'sql',
    extraArgs: '',
    authorizeUrl: '',
    tokenUrl: '',
    registerUrl: '',
    clientId: '',
    scope: '',
  }
}

export function draftFromConfig(config: ConnectionConfig): ConnectionDraft {
  const d = emptyDraft(config.kind)
  switch (config.kind) {
    case 'postgres':
    case 'mysql':
      return {
        ...d,
        host: config.host,
        port: config.port ? String(config.port) : '',
        database: config.database,
        user: config.user,
        tls: config.tls,
      }
    case 'sqlite':
      return { ...d, path: config.path }
    case 'mcp':
      return {
        ...d,
        url: config.url,
        auth: config.auth,
        tool: config.tool,
        sqlArg: config.sql_arg,
        extraArgs: config.extra_args ? JSON.stringify(config.extra_args) : '',
        authorizeUrl: config.oauth?.authorize_url ?? '',
        tokenUrl: config.oauth?.token_url ?? '',
        registerUrl: config.oauth?.register_url ?? '',
        clientId: config.oauth?.client_id ?? '',
        scope: config.oauth?.scope ?? '',
      }
  }
}

const orNull = (s: string) => (s.trim() ? s.trim() : null)

/** 草稿 → 后端配置。格式不对（端口不是数字、固定参数不是 JSON 对象）就抛出可直接显示的原因。 */
export function configFromDraft(d: ConnectionDraft): ConnectionConfig {
  switch (d.kind) {
    case 'postgres':
    case 'mysql': {
      let port: number | null = null
      if (d.port.trim()) {
        port = Number(d.port.trim())
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          throw new Error('端口要是 1–65535 之间的整数')
        }
      }
      return {
        kind: d.kind,
        host: d.host.trim(),
        port,
        database: d.database.trim(),
        user: d.user.trim(),
        tls: d.tls,
      }
    }
    case 'sqlite':
      return { kind: 'sqlite', path: d.path.trim() }
    case 'mcp': {
      let extra: Record<string, unknown> | null = null
      if (d.extraArgs.trim()) {
        let parsed: unknown
        try {
          parsed = JSON.parse(d.extraArgs)
        } catch {
          throw new Error('固定参数要是 JSON 对象，例如 {"engine": "trino"}')
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('固定参数要是 JSON 对象，例如 {"engine": "trino"}')
        }
        extra = parsed as Record<string, unknown>
      }
      return {
        kind: 'mcp',
        url: d.url.trim(),
        auth: d.auth,
        tool: d.tool.trim(),
        sql_arg: d.sqlArg.trim() || 'sql',
        extra_args: extra,
        oauth:
          d.auth === 'oauth'
            ? {
                authorize_url: d.authorizeUrl.trim(),
                token_url: d.tokenUrl.trim(),
                register_url: orNull(d.registerUrl),
                client_id: orNull(d.clientId),
                scope: orNull(d.scope),
              }
            : null,
      }
    }
  }
}

/** 必填项都有了没有（保存按钮的可用性；细的校验交给后端）。 */
export function draftComplete(d: ConnectionDraft): boolean {
  switch (d.kind) {
    case 'postgres':
    case 'mysql':
      return !!(d.host.trim() && d.database.trim() && d.user.trim())
    case 'sqlite':
      return !!d.path.trim()
    case 'mcp':
      return (
        !!(d.url.trim() && d.tool.trim()) &&
        (d.auth !== 'oauth' || !!(d.authorizeUrl.trim() && d.tokenUrl.trim()))
      )
  }
}
