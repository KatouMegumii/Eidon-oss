import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'

vi.mock('../../lib/workspaceApi', () => ({
  workspaceApi: { current: vi.fn() },
}))
vi.mock('../../lib/projectApi', () => ({
  projectApi: { list: vi.fn() },
}))
vi.mock('../../lib/datasetApi', () => ({
  datasetApi: { listAll: vi.fn() },
}))
vi.mock('../../lib/agentSessionApi', () => ({
  agentSessionApi: { list: vi.fn() },
}))
vi.mock('../../lib/importJobApi', () => ({
  importJobApi: { listAll: vi.fn() },
}))

import { workspaceApi } from '../../lib/workspaceApi'
import { projectApi } from '../../lib/projectApi'
import { datasetApi } from '../../lib/datasetApi'
import { agentSessionApi } from '../../lib/agentSessionApi'
import { importJobApi } from '../../lib/importJobApi'
import HomePage from './HomePage'

const workspace = { name: '测试工作区' }
const project = { id: 'p1', name: '华东门店经营' }
const dataset = {
  id: 'd1',
  name: '订单明细',
  source_kind: 'file',
  latest_version_id: 'v3',
  latest_version_num: 3,
  latest_status: 'ready',
  import_status: 'completed',
  latest_row_count: 12_480,
  field_count: 8,
  updated_at: '2026-12-01 10:00:00',
  reference_count: 1,
  referenced_by_project_names: ['华东门店经营'],
}
const session = {
  id: 's1',
  project_id: 'p1',
  title: '华东区复购率分析',
  created_at: 1_790_000_000,
  updated_at: 1_790_000_060,
  message_count: 2,
  status: 'done',
  last_run_at: 1_790_000_060,
  last_duration_ms: 1200,
  last_tokens: 380,
  model: null,
  thinking_level: null,
  pinned: false,
  archived: false,
}
const runningJob = { id: 'j1', status: 'running', dataset_name: '订单明细' }

function render() {
  return renderWithQuery(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(workspaceApi.current).mockResolvedValue(workspace as never)
  vi.mocked(projectApi.list).mockResolvedValue([project] as never)
  vi.mocked(datasetApi.listAll).mockResolvedValue([dataset] as never)
  vi.mocked(agentSessionApi.list).mockResolvedValue([session] as never)
  vi.mocked(importJobApi.listAll).mockResolvedValue([] as never)
})

describe('首页工作台', () => {
  it('显示工作区、计数、最近会话与最近数据集', async () => {
    render()
    expect(await screen.findByRole('heading', { name: '测试工作区' })).toBeInTheDocument()
    expect(await screen.findByText('1 个项目 · 1 个数据集 · 1 个会话')).toBeInTheDocument()
    expect(await screen.findByText('华东区复购率分析')).toBeInTheDocument()
    expect(await screen.findByText('华东门店经营 · 已完成')).toBeInTheDocument()
    expect(await screen.findByText('订单明细')).toBeInTheDocument()
    expect(await screen.findByText('文件 · v3 · 12.5K 行')).toBeInTheDocument()
  })

  it('有进行中的导入时给任务横幅', async () => {
    vi.mocked(importJobApi.listAll).mockResolvedValue([runningJob] as never)
    render()
    expect(await screen.findByText('1 个导入任务进行中')).toBeInTheDocument()
  })

  it('空工作区显示引导与两个主行动', async () => {
    vi.mocked(projectApi.list).mockResolvedValue([] as never)
    vi.mocked(datasetApi.listAll).mockResolvedValue([] as never)
    vi.mocked(agentSessionApi.list).mockResolvedValue([] as never)
    render()
    expect(await screen.findByText('还没有数据')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入数据' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建会话' })).toBeInTheDocument()
  })

  it('数据集加载失败时给错误与重试，不影响会话区块', async () => {
    vi.mocked(datasetApi.listAll).mockRejectedValueOnce(new Error('数据集加载失败'))
    render()
    expect(await screen.findByText('数据集加载失败')).toBeInTheDocument()
    expect(await screen.findByText('华东区复购率分析')).toBeInTheDocument()

    vi.mocked(datasetApi.listAll).mockResolvedValue([dataset] as never)
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => expect(screen.getByText('订单明细')).toBeInTheDocument())
  })
})
