import { describe, it, expect, beforeEach, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WorkspacePanel } from './WorkspacePanel'
import { workspaceApi } from '../../../lib/workspaceApi'
import { projectTransferApi } from '../../../lib/projectTransferApi'

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
}))

vi.mock('../../../lib/projectTransferApi', () => ({
  projectTransferApi: { importProject: vi.fn() },
}))

vi.mock('../../../lib/trashApi', () => ({
  trashApi: {
    list: vi.fn().mockResolvedValue([]),
    restore: vi.fn(),
    purge: vi.fn(),
    empty: vi.fn(),
  },
}))

vi.mock('../../../lib/workspaceApi', () => ({
  workspaceApi: {
    current: vi.fn(),
    recent: vi.fn(),
    open: vi.fn(),
    create: vi.fn(),
    reveal: vi.fn(),
    rename: vi.fn(),
    forget: vi.fn(),
    health: vi.fn(),
    preflight: vi.fn(),
  },
}))

const current = {
  schema_version: 1,
  id: 'ws-1',
  name: '销售工作区',
  created_at: 1,
  root: '/Users/me/Eidon',
  db_path: '/Users/me/Eidon/.eidon/workspace.db',
  projects_dir: '/Users/me/Eidon/projects',
  datasets_dir: '/Users/me/Eidon/datasets',
  sql_dir: '/Users/me/Eidon/sql',
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <WorkspacePanel />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(workspaceApi.current).mockResolvedValue(current)
  vi.mocked(workspaceApi.recent).mockResolvedValue([
    { root: current.root, name: current.name, last_opened_at: 2, exists: true },
    { root: '/Users/me/Other', name: '另一个分析', last_opened_at: 1, exists: true },
  ])
  vi.mocked(workspaceApi.open).mockResolvedValue({ workspace: current, restart_scheduled: true })
  vi.mocked(workspaceApi.create).mockResolvedValue({ workspace: current, restart_scheduled: true })
  vi.mocked(workspaceApi.reveal).mockResolvedValue(true)
  vi.mocked(workspaceApi.rename).mockResolvedValue({ ...current, name: '新名字' })
  vi.mocked(projectTransferApi.importProject).mockResolvedValue({
    project: {
      id: 'p-new',
      name: '导入的项目',
      description: '',
      created_at: '2026-01-01 00:00:00',
      updated_at: '2026-01-01 00:00:00',
      last_opened_at: null,
    },
    pages: 2,
    sessions: 1,
    datasets_imported: 1,
    missing_dataset_ids: [],
  })
  vi.mocked(workspaceApi.forget).mockResolvedValue(true)
  vi.mocked(workspaceApi.preflight).mockResolvedValue({
    import_jobs: 0,
    downloads: 0,
    agent_streams: 0,
  })
  vi.mocked(workspaceApi.health).mockResolvedValue({
    root: current.root,
    name: current.name,
    schema_version: 1,
    projects: 2,
    pages: 3,
    versions: 4,
    sessions: 5,
    datasets: 6,
    issues: [],
    issues_truncated: false,
    checked_at: 1_700_000_000,
  })
})

describe('WorkspacePanel', () => {
  it('显示当前工作区的名字与路径，最近列表不重复当前那条', async () => {
    renderPanel()
    expect(await screen.findByText('销售工作区')).toBeInTheDocument()
    expect(await screen.findByText('/Users/me/Eidon')).toBeInTheDocument()
    expect(screen.getByText('生效工作区')).toBeInTheDocument()
    expect(screen.getByText('工作区管理')).toBeInTheDocument()
    expect(screen.getByText('另一个分析')).toBeInTheDocument()
  })

  it('从最近列表切换会先确认，再调用打开', async () => {
    renderPanel()
    fireEvent.click(await screen.findByText('另一个分析'))
    expect(await screen.findByText('打开工作区')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '打开并重启' }))
    await waitFor(() => expect(workspaceApi.open).toHaveBeenCalledWith('/Users/me/Other'))
  })

  it('从项目包导入：选文件后调导入并刷新项目列表', async () => {
    const { open } = await import('@tauri-apps/plugin-dialog')
    vi.mocked(open).mockResolvedValue('/tmp/导入的项目.eidon-project')
    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: /导入项目…/ }))
    await waitFor(() =>
      expect(projectTransferApi.importProject).toHaveBeenCalledWith(
        '/tmp/导入的项目.eidon-project',
      ),
    )
  })

  it('有任务在跑时，确认框说清"切换会中断它们"', async () => {
    vi.mocked(workspaceApi.preflight).mockResolvedValue({
      import_jobs: 2,
      downloads: 1,
      agent_streams: 1,
    })
    renderPanel()
    fireEvent.click(await screen.findByText('另一个分析'))
    expect(await screen.findByText(/2 个导入任务、1 个下载、1 个对话流/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '仍要切换' }))
    await waitFor(() => expect(workspaceApi.open).toHaveBeenCalledWith('/Users/me/Other'))
  })

  it('重命名工作区：卡片上的铅笔打开同一张改名卡', async () => {
    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: '重命名工作区' }))
    const dialog = await screen.findByRole('dialog', { name: '重命名工作区' })
    const input = within(dialog).getByRole('textbox')
    fireEvent.change(input, { target: { value: '新名字' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(workspaceApi.rename).toHaveBeenCalledWith('新名字'))
  })

  it('失效的最近工作区标灰、可移除记录', async () => {
    vi.mocked(workspaceApi.recent).mockResolvedValue([
      { root: '/Users/me/Gone', name: '搬走的', last_opened_at: 1, exists: false },
    ])
    renderPanel()
    expect(await screen.findByText('已移动或不可用')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '移除这条记录' }))
    await waitFor(() => expect(workspaceApi.forget).toHaveBeenCalledWith('/Users/me/Gone'))
  })

  it('新建工作区用文件夹名做默认名，并调用 create', async () => {
    const { open } = await import('@tauri-apps/plugin-dialog')
    vi.mocked(open).mockResolvedValue('/Users/me/新的分析')
    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: /新建工作区…/ }))
    expect(await screen.findByText('新建工作区')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '新建并重启' }))
    await waitFor(() =>
      expect(workspaceApi.create).toHaveBeenCalledWith('/Users/me/新的分析', '新的分析'),
    )
  })

  it('选中的就是当前工作区时不假装重启', async () => {
    const { open } = await import('@tauri-apps/plugin-dialog')
    vi.mocked(open).mockResolvedValue(current.root)
    vi.mocked(workspaceApi.open).mockResolvedValue({
      workspace: current,
      restart_scheduled: false,
    })
    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: /打开工作区…/ }))
    fireEvent.click(await screen.findByRole('button', { name: '打开并重启' }))
    await waitFor(() => expect(workspaceApi.open).toHaveBeenCalledWith(current.root))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: /打开工作区…/ })).toBeInTheDocument()
  })

  it('切换期间显示"正在重启"，不再给动作', async () => {
    renderPanel()
    fireEvent.click(await screen.findByText('另一个分析'))
    fireEvent.click(await screen.findByRole('button', { name: '打开并重启' }))
    expect(await screen.findByRole('status')).toHaveTextContent('正在重启')
    expect(screen.queryByRole('button', { name: /打开工作区…/ })).toBeNull()
  })
})
