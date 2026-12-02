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
}))
vi.mock('../../../lib/dataConnectionApi', async () => ({
  ...(await vi.importActual<typeof import('../../../lib/dataConnectionApi')>(
    '../../../lib/dataConnectionApi',
  )),
  dataConnectionApi: api,
}))
const notify = vi.fn()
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
})

describe('DataConnectionsSection', () => {
  it('每行：名称 + 类型 · 地址；只提要处理的状态（未授权），只有 OAuth 连接有「授权」', async () => {
    render(<DataConnectionsSection />)
    expect(await screen.findByText('订单库')).toBeInTheDocument()
    expect(screen.getByText('PostgreSQL · ro@db:5432/app')).toBeInTheDocument()
    expect(screen.getByText('MCP · https://m/mcp · q · 未授权')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '授权' })).toHaveLength(1)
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
    fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0])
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

  it('删除要确认', async () => {
    render(<DataConnectionsSection />)
    await screen.findByText('订单库')
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0])
    expect(api.remove).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('conn-1'))
  })
})
