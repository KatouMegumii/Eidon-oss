import { describe, expect, it, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

/**
 * 查询导入向导的连接预选（S5）：从导入菜单里选了一条连接 → 预选它；重新导入 → 按来源快照预选；
 * 两者都有时以这次选的为准。向导里的连接下拉照常可以换。
 */
const connections = vi.hoisted(() => [
  {
    id: 'conn-1',
    label: '订单库',
    config: {
      kind: 'postgres',
      host: 'db',
      port: 5432,
      database: 'app',
      user: 'ro',
      tls: 'prefer',
    },
    summary: 'ro@db:5432/app',
    has_secret: true,
    created_at: 1,
    last_used_at: null,
  },
  {
    id: 'conn-2',
    label: '会员库',
    config: { kind: 'mysql', host: 'crm', port: 3306, database: 'crm', user: 'ro', tls: 'prefer' },
    summary: 'ro@crm:3306/crm',
    has_secret: true,
    created_at: 2,
    last_used_at: null,
  },
])
const getSourceDetail = vi.hoisted(() => vi.fn())

vi.mock('../../../lib/dataConnectionApi', async () => ({
  ...(await vi.importActual<typeof import('../../../lib/dataConnectionApi')>(
    '../../../lib/dataConnectionApi',
  )),
  dataConnectionApi: { list: vi.fn().mockResolvedValue(connections) },
}))
vi.mock('../../../lib/datasetApi', async () => ({
  ...(await vi.importActual<typeof import('../../../lib/datasetApi')>('../../../lib/datasetApi')),
  datasetApi: { getSourceDetail },
}))
vi.mock('../lazySqlMonacoEditor', () => ({ LazySqlMonacoEditor: () => null }))

import { renderWithQuery } from '../../../test/renderWithQuery.testkit'
import { QueryImport } from './QueryImport'

function renderWizard(props: { initialConnectionId?: string; existingDatasetId?: string }) {
  return renderWithQuery(
    <MemoryRouter>
      <QueryImport
        family="database"
        onClose={() => {}}
        onImported={() => {}}
        onCreated={() => {}}
        {...props}
      />
    </MemoryRouter>,
  )
}

const connectionSelect = () => screen.findByRole('button', { name: /^连接$/ })

beforeEach(() => {
  getSourceDetail.mockReset()
})

describe('QueryImport · 连接预选', () => {
  it('没有指定：选第一条', async () => {
    renderWizard({})
    await waitFor(async () => expect(await connectionSelect()).toHaveTextContent('订单库'))
  })

  it('从导入菜单选了一条：预选它', async () => {
    renderWizard({ initialConnectionId: 'conn-2' })
    await waitFor(async () => expect(await connectionSelect()).toHaveTextContent('会员库'))
  })

  it('重新导入：按来源快照里记的连接预选', async () => {
    getSourceDetail.mockResolvedValue({
      mcp_query: 'SELECT 1',
      mcp_connection: JSON.stringify({ id: 'conn-2', label: '会员库', connector: 'mysql' }),
    })
    renderWizard({ existingDatasetId: 'ds-1' })
    await waitFor(async () => expect(await connectionSelect()).toHaveTextContent('会员库'))
    expect(getSourceDetail).toHaveBeenCalledWith('ds-1')
  })

  it('重新导入时又在菜单里明确选了别的连接：以这次选的为准', async () => {
    getSourceDetail.mockResolvedValue({
      mcp_query: 'SELECT 1',
      mcp_connection: JSON.stringify({ id: 'conn-2', label: '会员库', connector: 'mysql' }),
    })
    renderWizard({ existingDatasetId: 'ds-1', initialConnectionId: 'conn-1' })
    await waitFor(() => expect(getSourceDetail).toHaveBeenCalled())
    await waitFor(async () => expect(await connectionSelect()).toHaveTextContent('订单库'))
    // 快照读回来之后也不改回去
    await new Promise((r) => setTimeout(r, 20))
    expect(await connectionSelect()).toHaveTextContent('订单库')
  })
})
