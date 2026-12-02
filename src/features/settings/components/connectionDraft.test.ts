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
})
