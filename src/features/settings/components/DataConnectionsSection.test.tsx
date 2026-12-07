import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'

/**
 * 设置 → 数据接入（OS-04b）：列表只显示脱敏信息；OAuth 连接多一个「授权」；
 * 删除走确认框；编辑器保存时密钥「留空 = 不动」。
 */

const api = vi.hoisted(() => ({
  list: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  test: vi.fn(),
  authorize: vi.fn(),
  login: vi.fn(),
  cancelLogin: vi.fn(),
  logout: vi.fn(),
  onSessionChanged: vi.fn(),
}))
vi.mock('../../../lib/dataConnectionApi', async () => ({
  ...(await vi.importActual<typeof import('../../../lib/dataConnectionApi')>(
    '../../../lib/dataConnectionApi',
  )),
  dataConnectionApi: api,
}))
const notify = vi.fn()
const iconSet = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/iconApi', async () => ({
  ...(await vi.importActual<typeof import('../../../lib/iconApi')>('../../../lib/iconApi')),
  iconApi: { set: iconSet, pickImage: vi.fn() },
}))
vi.mock('../../../components/notifications/useToast', () => ({ useToast: () => ({ notify }) }))

import { renderWithQuery as render } from '../../../test/renderWithQuery.testkit'
import type { DataConnection } from '../../../lib/dataConnectionApi'
import { DataConnectionsSection } from './DataConnectionsSection'

const PG: DataConnection = {
  id: 'conn-1',
  label: '订单库',
  config: { kind: 'postgres', host: 'db', port: 5432, database: 'app', user: 'ro', tls: 'prefer' },
  summary: 'ro@db:5432/app',
  has_secret: true,
  created_at: 0,
  last_used_at: null,
}
const MCP: DataConnection = {
  id: 'conn-2',
  label: '数仓 MCP',
  config: {
    kind: 'mcp',
    url: 'https://m/mcp',
    auth: 'oauth',
    tool: 'q',
    sql_arg: 'sql',
    oauth: { authorize_url: 'https://a', token_url: 'https://t', client_id: 'c' },
  },
  summary: 'https://m/mcp · q',
  has_secret: false,
  created_at: 0,
  last_used_at: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  api.list.mockResolvedValue([PG, MCP])
  api.test.mockResolvedValue({ ok: false, message: '连接 PostgreSQL 失败：refused' })
  api.save.mockResolvedValue(PG)
  api.remove.mockResolvedValue(true)
  api.onSessionChanged.mockResolvedValue(() => {})
  api.cancelLogin.mockResolvedValue(true)
})

const browserConn = (
  id: string,
  label: string,
  session: DataConnection['session'],
): DataConnection => ({
  id,
  label,
  config: {
    kind: 'http',
    base_url: 'https://api.example.com/v1',
    auth: 'browser',
    login_url: 'https://api.example.com/v1',
    check_path: 'me',
  },
  summary: 'https://api.example.com/v1',
  has_secret: false,
  created_at: 0,
  last_used_at: null,
  session,
})

const rowOf = (name: string) => screen.getByText(name).closest('[data-row-key]') as HTMLElement

describe('DataConnectionsSection', () => {
  it('每行：名称 + 类型 · 地址；状态只给 OAuth 连接（需授权），它的主要动作是「授权」', async () => {
    render(<DataConnectionsSection />)
    expect(await screen.findByText('订单库')).toBeInTheDocument()
    expect(screen.getByText('PostgreSQL · ro@db:5432/app')).toBeInTheDocument()
    expect(screen.getByText('MCP · https://m/mcp · q')).toBeInTheDocument()
    expect(screen.getAllByText('需授权')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: '授权' })).toHaveLength(1)
    // 其余连接测了才知道通不通：主要动作是「测试」，不先写「已连接」
    expect(screen.queryByText('已连接')).not.toBeInTheDocument()
  })

  it('点行原地展开连接的配置（不含密钥）', async () => {
    render(<DataConnectionsSection />)
    const row = await screen.findByRole('button', { name: '订单库' })
    expect(row).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(row)
    const detail = screen.getByRole('region', { name: '订单库' })
    expect(within(detail).getByText('db:5432')).toBeInTheDocument()
  })

  it('测试失败按失败提示，原因原样带出', async () => {
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getAllByRole('button', { name: '测试' })[0])
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith('error', '订单库', '连接 PostgreSQL 失败：refused'),
    )
  })

  it('编辑后保存：没输入密码就不动已存的（secret = null）', async () => {
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getByRole('button', { name: '订单库 的更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '编辑' }))
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '订单库（只读）' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(api.save).toHaveBeenCalled())
    expect(api.save.mock.calls[0][0]).toMatchObject({
      id: 'conn-1',
      label: '订单库（只读）',
      secret: null,
      config: { kind: 'postgres', host: 'db', port: 5432 },
    })
  })

  it('空表时整行就是「添加连接」', async () => {
    api.list.mockResolvedValue([])
    render(<DataConnectionsSection />)
    expect(await screen.findAllByRole('button', { name: '添加连接' })).toHaveLength(1)
  })

  it('添加先选类型：四种内核类型；选了进表单，类型已定、不再有类型下拉，「返回」回到格子', async () => {
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getByRole('button', { name: '添加连接' }))
    const picker = await screen.findByRole('dialog', { name: '添加连接' })
    for (const name of ['PostgreSQL', 'MySQL', 'SQLite', 'MCP', 'HTTP API']) {
      expect(
        within(picker).getByRole('button', { name: new RegExp(`^${name}`) }),
      ).toBeInTheDocument()
    }
    fireEvent.click(within(picker).getByRole('button', { name: 'SQLite' }))
    const form = await screen.findByRole('dialog', { name: '添加 SQLite 连接' })
    expect(within(form).queryByRole('button', { name: '连接类型' })).not.toBeInTheDocument()
    fireEvent.click(within(form).getByRole('button', { name: '返回' }))
    expect(await screen.findByRole('dialog', { name: '添加连接' })).toBeInTheDocument()
  })

  it('HTTP API：根地址 + 认证；自定义请求头要填名字，值当密钥存', async () => {
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getByRole('button', { name: '添加连接' }))
    fireEvent.click(await screen.findByRole('button', { name: 'HTTP API' }))
    const form = await screen.findByRole('dialog', { name: '添加 HTTP API 连接' })
    fireEvent.change(within(form).getByLabelText('名称'), { target: { value: '订单接口' } })
    fireEvent.change(within(form).getByLabelText('根地址'), {
      target: { value: 'https://api.example.com/v1' },
    })
    fireEvent.click(within(form).getByRole('button', { name: '认证' }))
    fireEvent.click(await screen.findByRole('option', { name: '自定义请求头' }))
    expect(within(form).getByRole('button', { name: '保存' })).toBeDisabled()
    fireEvent.change(within(form).getByLabelText('请求头名'), { target: { value: 'X-Api-Key' } })
    fireEvent.change(within(form).getByLabelText('请求头的值'), { target: { value: 'k-123' } })
    fireEvent.click(within(form).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(api.save).toHaveBeenCalled())
    expect(api.save.mock.calls[0][0]).toMatchObject({
      label: '订单接口',
      secret: 'k-123',
      config: {
        kind: 'http',
        base_url: 'https://api.example.com/v1',
        auth: 'header',
        header_name: 'X-Api-Key',
        basic_user: null,
        oauth: null,
      },
    })
  })

  it('HTTP API · 浏览器登录：要填检测路径，登录地址留空 = 根地址，CSRF 在折叠区里；不存密钥', async () => {
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getByRole('button', { name: '添加连接' }))
    fireEvent.click(await screen.findByRole('button', { name: 'HTTP API' }))
    const form = await screen.findByRole('dialog', { name: '添加 HTTP API 连接' })
    fireEvent.change(within(form).getByLabelText('名称'), { target: { value: '报表' } })
    fireEvent.change(within(form).getByLabelText('根地址'), {
      target: { value: 'https://bi.example.com/api' },
    })
    fireEvent.click(within(form).getByRole('button', { name: '认证' }))
    fireEvent.click(await screen.findByRole('option', { name: '浏览器登录' }))
    // 没有密钥框；登录地址的占位就是根地址
    expect(within(form).queryByLabelText('请求头的值')).not.toBeInTheDocument()
    expect(within(form).getByLabelText('登录地址')).toHaveAttribute(
      'placeholder',
      'https://bi.example.com/api',
    )
    expect(within(form).getByRole('button', { name: '保存' })).toBeDisabled()
    fireEvent.change(within(form).getByLabelText('检测路径'), { target: { value: 'user/current' } })
    // CSRF 默认收起
    const csrf = within(form).getByRole('button', { name: 'CSRF' })
    expect(csrf).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(csrf)
    fireEvent.change(within(form).getByLabelText('Cookie 名'), { target: { value: 'XSRF-TOKEN' } })
    fireEvent.change(within(form).getByLabelText('请求头名'), { target: { value: 'X-XSRF-TOKEN' } })
    fireEvent.click(within(form).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(api.save).toHaveBeenCalled())
    const req = api.save.mock.calls[0][0]
    expect(req.config).toMatchObject({
      kind: 'http',
      auth: 'browser',
      login_url: null,
      check_path: 'user/current',
      csrf_cookie: 'XSRF-TOKEN',
      csrf_header: 'X-XSRF-TOKEN',
      header_name: null,
    })
    expect(req.secret ?? null).toBeNull()
  })

  it('自定义请求头不许叫 Cookie：表单当场提示改用浏览器登录', async () => {
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getByRole('button', { name: '添加连接' }))
    fireEvent.click(await screen.findByRole('button', { name: 'HTTP API' }))
    const form = await screen.findByRole('dialog', { name: '添加 HTTP API 连接' })
    fireEvent.click(within(form).getByRole('button', { name: '认证' }))
    fireEvent.click(await screen.findByRole('option', { name: '自定义请求头' }))
    fireEvent.change(within(form).getByLabelText('请求头名'), { target: { value: 'cookie' } })
    expect(within(form).getByRole('alert')).toHaveTextContent('浏览器登录')
  })

  it('已经存成「请求头 = Cookie」的旧连接：行上是「需重新配置」，主要动作是编辑', async () => {
    api.list.mockResolvedValue([
      {
        ...PG,
        id: 'conn-old',
        label: '旧接口',
        config: {
          kind: 'http',
          base_url: 'https://a.example.com',
          auth: 'header',
          header_name: 'Cookie',
        },
        summary: 'https://a.example.com',
      },
    ])
    render(<DataConnectionsSection />)
    await screen.findByText('旧接口')
    const row = rowOf('旧接口')
    expect(within(row).getByText('需重新配置')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '编辑' })).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: '测试' })).not.toBeInTheDocument()
  })

  it('浏览器登录的行：已登录 / 需登录 / 需重新登录，主要动作是测试 / 登录 / 重新登录', async () => {
    api.list.mockResolvedValue([
      browserConn('conn-a', '甲', 'logged_in'),
      browserConn('conn-b', '乙', 'needs_login'),
      browserConn('conn-c', '丙', 'expired'),
    ])
    render(<DataConnectionsSection />)
    await screen.findByText('甲')
    expect(within(rowOf('甲')).getByText('已登录')).toBeInTheDocument()
    expect(within(rowOf('甲')).getByRole('button', { name: '测试' })).toBeInTheDocument()
    expect(within(rowOf('乙')).getByText('需登录')).toBeInTheDocument()
    expect(within(rowOf('乙')).getByRole('button', { name: '登录' })).toBeInTheDocument()
    expect(within(rowOf('丙')).getByText('需重新登录')).toBeInTheDocument()
    expect(within(rowOf('丙')).getByRole('button', { name: '重新登录' })).toBeInTheDocument()
  })

  it('登录窗口开着时行上是「等待登录」，可以取消；取消了不弹错', async () => {
    api.list.mockResolvedValue([browserConn('conn-b', '乙', 'needs_login')])
    let reject: (e: Error) => void = () => {}
    api.login.mockImplementation(
      () =>
        new Promise((_, r) => {
          reject = r
        }),
    )
    render(<DataConnectionsSection />)
    await screen.findByText('乙')
    fireEvent.click(within(rowOf('乙')).getByRole('button', { name: '登录' }))
    expect(await within(rowOf('乙')).findByText('等待登录')).toBeInTheDocument()
    fireEvent.click(within(rowOf('乙')).getByRole('button', { name: '取消' }))
    expect(api.cancelLogin).toHaveBeenCalledWith('conn-b')
    reject(new Error('登录已取消'))
    expect(await within(rowOf('乙')).findByText('需登录')).toBeInTheDocument()
    expect(notify).not.toHaveBeenCalledWith('error', expect.anything(), '登录已取消')
  })

  it('会话在后端变了（事件）就刷新列表', async () => {
    let fire: (id: string) => void = () => {}
    api.onSessionChanged.mockImplementation(async (h: (id: string) => void) => {
      fire = h
      return () => {}
    })
    api.list.mockResolvedValue([browserConn('conn-c', '丙', 'expired')])
    render(<DataConnectionsSection />)
    await screen.findByText('需重新登录')
    api.list.mockResolvedValue([browserConn('conn-c', '丙', 'logged_in')])
    await waitFor(() => expect(api.onSessionChanged).toHaveBeenCalled())
    fire('conn-c')
    expect(await screen.findByText('已登录')).toBeInTheDocument()
  })

  it('空表时那一行「添加连接」也先选类型', async () => {
    api.list.mockResolvedValue([])
    render(<DataConnectionsSection />)
    fireEvent.click(await screen.findByRole('button', { name: '添加连接' }))
    expect(await screen.findByRole('dialog', { name: '添加连接' })).toBeInTheDocument()
  })

  it('图标：编辑时选一个内置图标，保存后按存好的 id 设上；没动过就不设', async () => {
    api.save.mockImplementation(async (r: { id: string }) => ({ ...PG, id: r.id ?? 'conn-1' }))
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getByRole('button', { name: '订单库 的更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '编辑' }))
    let form = await screen.findByRole('dialog', { name: '编辑 PostgreSQL 连接' })
    const icons = within(form).getByRole('group', { name: '图标' })
    expect(within(icons).getByRole('button', { name: '自动' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(icons).getByRole('button', { name: 'MySQL' }))
    expect(within(icons).getByRole('button', { name: 'MySQL' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(within(form).getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(iconSet).toHaveBeenCalledWith('connection', 'conn-1', {
        kind: 'builtin',
        key: 'mysql',
      }),
    )

    iconSet.mockClear()
    fireEvent.click(screen.getByRole('button', { name: '订单库 的更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '编辑' }))
    form = await screen.findByRole('dialog', { name: '编辑 PostgreSQL 连接' })
    fireEvent.click(within(form).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2))
    expect(iconSet).not.toHaveBeenCalled()
  })

  it('删除要确认', async () => {
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getByRole('button', { name: '订单库 的更多操作' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    expect(api.remove).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('conn-1'))
  })
})
