import type {
  ConnectionConfig,
  ConnectorKind,
  HttpAuth,
  McpAuth,
  TlsMode,
} from '../../../lib/dataConnectionApi'

/** 自定义请求头不许是 Cookie（与后端 `http::check_header_name` 同一条，S6）。 */
export const COOKIE_HEADER_REFUSED =
  '请求头不能是 Cookie：要用网站的登录会话，请把认证改成「浏览器登录」'

export function isCookieHeaderName(name: string | null | undefined): boolean {
  return ['cookie', 'cookie2', 'set-cookie'].includes((name ?? '').trim().toLowerCase())
}

/** 已经存成「自定义请求头 = Cookie」的连接（S6 之前允许）：不再使用，要重新配置。 */
export function refusesCookieHeader(config: ConnectionConfig): boolean {
  return (
    config.kind === 'http' && config.auth === 'header' && isCookieHeaderName(config.header_name)
  )
}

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
  /** HTTP API */
  baseUrl: string
  httpAuth: HttpAuth
  headerName: string
  basicUser: string
  /** HTTP API · 浏览器登录（S6） */
  loginUrl: string
  checkPath: string
  csrfCookie: string
  csrfHeader: string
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
    baseUrl: '',
    httpAuth: 'none',
    headerName: '',
    basicUser: '',
    loginUrl: '',
    checkPath: '',
    csrfCookie: '',
    csrfHeader: '',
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
    case 'http':
      return {
        ...d,
        baseUrl: config.base_url,
        httpAuth: config.auth,
        headerName: config.header_name ?? '',
        basicUser: config.basic_user ?? '',
        // 登录地址与根地址一样时留空（表单里显示成占位）
        loginUrl: config.login_url && config.login_url !== config.base_url ? config.login_url : '',
        checkPath: config.check_path ?? '',
        csrfCookie: config.csrf_cookie ?? '',
        csrfHeader: config.csrf_header ?? '',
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
    case 'http': {
      if (d.httpAuth === 'header' && isCookieHeaderName(d.headerName)) {
        throw new Error(COOKIE_HEADER_REFUSED)
      }
      const browser = d.httpAuth === 'browser'
      if (browser && !d.csrfCookie.trim() !== !d.csrfHeader.trim()) {
        throw new Error('CSRF 要同时填 Cookie 名和请求头名')
      }
      return {
        kind: 'http',
        base_url: d.baseUrl.trim(),
        auth: d.httpAuth,
        header_name: d.httpAuth === 'header' ? d.headerName.trim() : null,
        basic_user: d.httpAuth === 'basic' ? d.basicUser.trim() : null,
        oauth:
          d.httpAuth === 'oauth'
            ? {
                authorize_url: d.authorizeUrl.trim(),
                token_url: d.tokenUrl.trim(),
                register_url: orNull(d.registerUrl),
                client_id: orNull(d.clientId),
                scope: orNull(d.scope),
              }
            : null,
        login_url: browser ? orNull(d.loginUrl) : null,
        check_path: browser ? d.checkPath.trim() : null,
        csrf_cookie: browser ? orNull(d.csrfCookie) : null,
        csrf_header: browser ? orNull(d.csrfHeader) : null,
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
    case 'http':
      return (
        !!d.baseUrl.trim() &&
        (d.httpAuth !== 'header' || !!d.headerName.trim()) &&
        (d.httpAuth !== 'basic' || !!d.basicUser.trim()) &&
        (d.httpAuth !== 'browser' || !!d.checkPath.trim()) &&
        (d.httpAuth !== 'oauth' || !!(d.authorizeUrl.trim() && d.tokenUrl.trim()))
      )
  }
}
