import { describe, expect, it } from 'vitest'
import { configFromDraft, draftComplete, draftFromConfig, emptyDraft } from './connectionDraft'

describe('connectionDraft（连接编辑器的草稿 ↔ 后端配置）', () => {
  it('数据库：端口可空，填了必须是 1–65535 的整数', () => {
    const d = { ...emptyDraft('mysql'), host: ' db ', database: 'app', user: 'ro' }
    expect(configFromDraft(d)).toEqual({
      kind: 'mysql',
      host: 'db',
      port: null,
      database: 'app',
      user: 'ro',
      tls: 'prefer',
    })
    expect(() => configFromDraft({ ...d, port: '70000' })).toThrow(/端口/)
    expect(() => configFromDraft({ ...d, port: '33.5' })).toThrow(/端口/)
    expect((configFromDraft({ ...d, port: '9030' }) as { port: number }).port).toBe(9030)
  })

  it('MCP：固定参数必须是 JSON 对象；OAuth 字段只在选了 OAuth 时发', () => {
    const d = { ...emptyDraft('mcp'), url: 'https://m/mcp', tool: 'q', extraArgs: '{"env":"sha"}' }
    const cfg = configFromDraft(d)
    expect(cfg).toMatchObject({
      kind: 'mcp',
      sql_arg: 'sql',
      extra_args: { env: 'sha' },
      oauth: null,
    })
    expect(() => configFromDraft({ ...d, extraArgs: '[1]' })).toThrow(/JSON 对象/)
    expect(() => configFromDraft({ ...d, extraArgs: '{oops' })).toThrow(/JSON 对象/)

    const oauth = configFromDraft({
      ...d,
      auth: 'oauth',
      authorizeUrl: 'https://idp/a',
      tokenUrl: 'https://idp/t',
      clientId: '  ',
    })
    expect(oauth).toMatchObject({
      oauth: { authorize_url: 'https://idp/a', token_url: 'https://idp/t', client_id: null },
    })
  })

  it('往返：后端配置 → 草稿 → 配置不丢字段', () => {
    const cfg = {
      kind: 'postgres' as const,
      host: 'db',
      port: 6543,
      database: 'app',
      user: 'ro',
      tls: 'require' as const,
    }
    expect(configFromDraft(draftFromConfig(cfg))).toEqual(cfg)
  })

  it('必填项：数据库要主机 / 库 / 用户；OAuth 要两个地址', () => {
    expect(draftComplete(emptyDraft('postgres'))).toBe(false)
    expect(draftComplete({ ...emptyDraft('sqlite'), path: '/x.db' })).toBe(true)
    const mcp = { ...emptyDraft('mcp'), url: 'https://m', tool: 'q', auth: 'oauth' as const }
    expect(draftComplete(mcp)).toBe(false)
    expect(draftComplete({ ...mcp, authorizeUrl: 'https://a', tokenUrl: 'https://t' })).toBe(true)
  })

  it('HTTP API：只发选中的认证方式要的字段；往返不丢', () => {
    const d = {
      ...emptyDraft('http'),
      baseUrl: ' https://api.example.com/v1 ',
      httpAuth: 'basic' as const,
      basicUser: 'reader',
      headerName: 'X-Left-Over',
    }
    expect(draftComplete({ ...d, basicUser: '' })).toBe(false)
    const cfg = configFromDraft(d)
    expect(cfg).toEqual({
      kind: 'http',
      base_url: 'https://api.example.com/v1',
      auth: 'basic',
      header_name: null,
      basic_user: 'reader',
      oauth: null,
      login_url: null,
      check_path: null,
      csrf_cookie: null,
      csrf_header: null,
    })
    expect(configFromDraft(draftFromConfig(cfg))).toEqual(cfg)
    expect(draftComplete({ ...emptyDraft('http'), baseUrl: 'x', httpAuth: 'header' })).toBe(false)
  })

  it('HTTP API · 浏览器登录：检测路径必填；CSRF 要两栏都填；登录地址等于根地址时往返成留空', () => {
    const d = {
      ...emptyDraft('http'),
      baseUrl: 'https://bi.example.com/api',
      httpAuth: 'browser' as const,
      checkPath: ' me ',
    }
    expect(draftComplete({ ...d, checkPath: '' })).toBe(false)
    expect(draftComplete(d)).toBe(true)
    expect(configFromDraft(d)).toMatchObject({
      auth: 'browser',
      login_url: null,
      check_path: 'me',
      csrf_cookie: null,
      csrf_header: null,
    })
    expect(() => configFromDraft({ ...d, csrfCookie: 'XSRF-TOKEN' })).toThrow('CSRF')
    // 后端把空的登录地址补成根地址：编辑时显示成留空（占位就是根地址）
    const back = draftFromConfig({
      kind: 'http',
      base_url: 'https://bi.example.com/api',
      auth: 'browser',
      login_url: 'https://bi.example.com/api',
      check_path: 'me',
    })
    expect(back.loginUrl).toBe('')
    expect(back.checkPath).toBe('me')
  })

  it('自定义请求头不许是 Cookie（不分大小写）', () => {
    for (const name of ['Cookie', 'cookie', ' COOKIE ', 'Set-Cookie']) {
      expect(() =>
        configFromDraft({
          ...emptyDraft('http'),
          baseUrl: 'https://a.example.com',
          httpAuth: 'header',
          headerName: name,
        }),
      ).toThrow('浏览器登录')
    }
  })
})
