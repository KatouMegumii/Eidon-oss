import { describe, expect, it, vi, beforeEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { DataConnection } from '../../lib/dataConnectionApi'

/**
 * 导入菜单（S5）：本地文件、粘贴 → 已存的连接（最多 6 条，多的进「更多连接…」）→「添加连接…」→
 * 插件来源 → 复合。选一条连接 = 进它那一类向导并预选它。连接读 TanStack Query 的
 * `dataConnections` 缓存，与设置页同一份。
 */
const list = vi.hoisted(() => vi.fn())
vi.mock('../../lib/dataConnectionApi', async () => ({
  ...(await vi.importActual<typeof import('../../lib/dataConnectionApi')>(
    '../../lib/dataConnectionApi',
  )),
  dataConnectionApi: { list },
}))

import { queryKeys } from '../../lib/queryKeys'
import { createTestQueryClient, renderWithQuery } from '../../test/renderWithQuery.testkit'
import { ImportSourceMenu } from './ImportSourceMenu'

function pg(n: number): DataConnection {
  return {
    id: `conn-${n}`,
    label: `库 ${n}`,
    config: {
      kind: 'postgres',
      host: `db${n}.example.com`,
      port: 5432,
      database: 'app',
      user: 'ro',
      tls: 'prefer',
    },
    summary: `ro@db${n}.example.com:5432/app`,
    has_secret: true,
    created_at: n,
    last_used_at: null,
  }
}
const HTTP: DataConnection = {
  id: 'conn-h',
  label: '订单接口',
  config: { kind: 'http', base_url: 'https://api.example.com/v1', auth: 'none' },
  summary: 'https://api.example.com/v1',
  has_secret: false,
  created_at: 9,
  last_used_at: null,
}

async function openMenu(onSelect = vi.fn(), client = createTestQueryClient()) {
  renderWithQuery(<ImportSourceMenu onSelect={onSelect} />, { client })
  await userEvent.click(screen.getByRole('button', { name: '新建数据集' }))
  return { menu: await screen.findByRole('menu', { name: '新建数据集' }), onSelect, client }
}

const itemNames = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((el) => el.querySelector('.sel__label')?.textContent)

beforeEach(() => list.mockReset())

describe('导入菜单 · 已存的连接', () => {
  it('顺序：文件、粘贴、连接（说明是「类型 · 主机」）、添加连接、复合；不再有泛泛的「数据库 / MCP / HTTP API」', async () => {
    list.mockResolvedValue([pg(1), HTTP])
    const { menu } = await openMenu()
    await waitFor(() => expect(itemNames(menu)).toContain('订单接口'))
    expect(itemNames(menu)).toEqual([
      '本地文件',
      '粘贴数据',
      '库 1',
      '订单接口',
      '添加连接…',
      '复合数据集',
    ])
    expect(within(menu).getByRole('menuitem', { name: /库 1/ })).toHaveTextContent(
      'PostgreSQL · db1.example.com:5432',
    )
    expect(within(menu).getByRole('menuitem', { name: /订单接口/ })).toHaveTextContent(
      'HTTP API · api.example.com',
    )
  })

  it('选一条连接：进它那一类向导，并带上这条连接', async () => {
    list.mockResolvedValue([pg(1), HTTP])
    const { menu, onSelect } = await openMenu()
    await userEvent.click(await within(menu).findByRole('menuitem', { name: /订单接口/ }))
    expect(onSelect).toHaveBeenCalledWith('http@conn-h')
  })

  it('没有连接：只剩一项「添加连接…」', async () => {
    list.mockResolvedValue([])
    const { menu } = await openMenu()
    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(itemNames(menu)).toEqual(['本地文件', '粘贴数据', '添加连接…', '复合数据集'])
  })

  it('多于 6 条：只列 6 条，其余进「更多连接…」；搜索按名字 / 类型 / 主机过滤，没结果有空状态', async () => {
    list.mockResolvedValue([...Array.from({ length: 7 }, (_, i) => pg(i + 1)), HTTP])
    const { menu, onSelect } = await openMenu()
    await waitFor(() => expect(itemNames(menu)).toContain('更多连接…'))
    expect(itemNames(menu).filter((n) => n?.startsWith('库 '))).toHaveLength(6)
    expect(itemNames(menu)).not.toContain('订单接口')

    await userEvent.click(within(menu).getByRole('menuitem', { name: /更多连接/ }))
    const panel = await screen.findByRole('group', { name: '更多连接' })
    const search = within(panel).getByRole('searchbox', { name: '搜索连接' })
    const results = () => within(panel).queryAllByRole('menuitem')
    expect(results()).toHaveLength(8)

    await userEvent.type(search, 'HTTP')
    expect(results().map((r) => r.querySelector('.sel__label')?.textContent)).toEqual(['订单接口'])
    await userEvent.clear(search)
    await userEvent.type(search, 'db7.example')
    expect(results().map((r) => r.querySelector('.sel__label')?.textContent)).toEqual(['库 7'])
    await userEvent.clear(search)
    await userEvent.type(search, '没有这个')
    expect(results()).toHaveLength(0)
    expect(within(panel).getByText('没有匹配的连接')).toBeInTheDocument()

    await userEvent.clear(search)
    await userEvent.type(search, '订单')
    await userEvent.click(within(panel).getByRole('menuitem', { name: /订单接口/ }))
    expect(onSelect).toHaveBeenCalledWith('http@conn-h')
  })

  it('和设置页读同一份缓存：设置里加了连接（缓存失效）后，菜单马上多出这一条', async () => {
    list.mockResolvedValue([pg(1)])
    const { menu, client } = await openMenu()
    await waitFor(() => expect(itemNames(menu)).toContain('库 1'))
    list.mockResolvedValue([pg(1), HTTP])
    await client.invalidateQueries({ queryKey: queryKeys.dataConnections() })
    await waitFor(() => expect(itemNames(menu)).toContain('订单接口'))
  })
})
