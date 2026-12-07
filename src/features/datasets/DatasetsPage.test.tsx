import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, act, waitFor } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'
import { PageActionsProvider, PageActionsSlot } from '../../components/layout/PageActions'
import type { DatasetSummary } from '../../lib/datasetApi'

vi.mock('../../lib/projectApi', () => ({
  projectApi: {
    create: vi.fn(),
    list: vi.fn().mockResolvedValue([]),
    open: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
  },
}))

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: {
    list: vi.fn().mockResolvedValue([]),
    listAll: vi.fn(),
    get: vi.fn(),
    usage: vi.fn(),
    addLink: vi.fn(),
    removeLink: vi.fn(),
    create: vi.fn(),
    createVersion: vi.fn(),
    rename: vi.fn(),
    archive: vi.fn(),
    remove: vi.fn(),
  },
}))

import { datasetApi } from '../../lib/datasetApi'
const mockDatasetApi = vi.mocked(datasetApi)

import { useDatasetStore } from '../../store/datasetStore'
import { registerImportSource } from '../../lib/connectorRegistry'

// 插件来源由 `app/main.tsx` 启动时注册；内核测试注册一个假的，钉住"插件来源会出现在选择器里"。
registerImportSource({ id: 'probe_source', label: '示例插件来源', icon: null, Wizard: () => null })

const ds1: DatasetSummary = {
  id: 'd1',
  name: '经营明细',
  source_kind: 'file',
  latest_version_id: 'v1',
  latest_version_num: 1,
  latest_status: 'ready',
  import_status: 'completed',
  latest_row_count: 1200,
  field_count: 8,
  updated_at: '2024-01-02 00:00:00',
  reference_count: 2,
  referenced_by_project_names: ['暑期经营洞察', '另一个项目'],
}

const ds2: DatasetSummary = {
  id: 'd2',
  name: '待导入',
  source_kind: 'manual',
  latest_version_id: null,
  latest_version_num: null,
  latest_status: null,
  import_status: 'running',
  latest_row_count: null,
  field_count: null,
  updated_at: '2024-01-03 00:00:00',
  reference_count: 0,
  referenced_by_project_names: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  useDatasetStore.setState({})
})

async function renderList(path = '/datasets') {
  const DatasetsPage = (await import('./DatasetsPage')).default
  const view = renderWithQuery(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <PageActionsProvider>
          <div data-testid="topbar-actions">
            <PageActionsSlot />
          </div>
          <Routes>
            <Route path="/datasets" element={<DatasetsPage />} />
            <Route path="/datasets/:datasetId" element={<div data-testid="detail-page" />} />
          </Routes>
        </PageActionsProvider>
      </MemoryRouter>
    </ThemeProvider>,
  )
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return view
}

describe('DatasetsPage (global list)', () => {
  it('shows real source/import-status/version/field-count/row-count/reference/update-time', async () => {
    mockDatasetApi.listAll.mockResolvedValue([ds1, ds2])
    await renderList()

    expect(await screen.findByText('经营明细')).toBeInTheDocument()
    expect(screen.getByText('文件')).toBeInTheDocument()
    // 导入状态 = 粗圆点（绿色=已导入，蓝色=导入中），版本 = Ver.1。
    expect(document.querySelectorAll('.dataset-status-dot--green').length).toBeGreaterThanOrEqual(1)
    expect(document.querySelectorAll('.dataset-status-dot--blue').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('v1')).toBeInTheDocument()
    // 新增字段数列。
    expect(screen.getByText('8 个字段')).toBeInTheDocument()
    expect(screen.getByText('1.2K 行')).toBeInTheDocument()
    expect(screen.getByText('2 个项目引用')).toBeInTheDocument()

    expect(screen.getByText('待导入')).toBeInTheDocument()
    expect(screen.getByText('未引用')).toBeInTheDocument()
  })

  it('搜索按名称过滤，清空恢复', async () => {
    mockDatasetApi.listAll.mockResolvedValue([ds1, ds2])
    await renderList()
    const search = await screen.findByRole('textbox', { name: '搜索数据集' })
    await userEvent.type(search, '待导入')
    expect(screen.getByText('待导入')).toBeInTheDocument()
    expect(screen.queryByText('经营明细')).toBeNull()
    await userEvent.clear(search)
    expect(await screen.findByText('经营明细')).toBeInTheDocument()
  })

  it('行菜单：重命名调用 API', async () => {
    mockDatasetApi.listAll.mockResolvedValue([ds1])
    mockDatasetApi.rename.mockResolvedValue(undefined as never)
    await renderList()
    await userEvent.click(await screen.findByRole('button', { name: '经营明细 的操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const input = await screen.findByRole('textbox', { name: '数据集名称' })
    await userEvent.clear(input)
    await userEvent.type(input, '新名字')
    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mockDatasetApi.rename).toHaveBeenCalledWith('d1', '新名字'))
  })

  it('行菜单：归档走单条确认', async () => {
    mockDatasetApi.listAll.mockResolvedValue([ds1])
    mockDatasetApi.archive.mockResolvedValue(undefined as never)
    await renderList()
    await userEvent.click(await screen.findByRole('button', { name: '经营明细 的操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '归档' }))
    expect(await screen.findByText(/归档 1 个数据集/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '归档' }))
    await waitFor(() => expect(mockDatasetApi.archive).toHaveBeenCalledWith('d1'))
  })

  it('navigates to the shared detail on row click', async () => {
    mockDatasetApi.listAll.mockResolvedValue([ds1, ds2])
    await renderList()

    const user = userEvent.setup()
    await user.click(await screen.findByText('经营明细'))
    expect(screen.getByTestId('detail-page')).toBeInTheDocument()
  })

  it('shows empty + error states with retry', async () => {
    mockDatasetApi.listAll.mockResolvedValue([])
    const { unmount } = await renderList()
    expect(await screen.findByText('还没有数据集')).toBeInTheDocument()
    unmount()

    // Error path (fresh render).
    vi.clearAllMocks()
    mockDatasetApi.listAll.mockRejectedValue(new Error('network'))
    const DatasetsPage = (await import('./DatasetsPage')).default
    renderWithQuery(
      <ThemeProvider>
        <MemoryRouter initialEntries={['/datasets']}>
          <Routes>
            <Route path="/datasets" element={<DatasetsPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>,
    )
    expect((await screen.findAllByText('加载数据集失败')).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByRole('button', { name: /重试/ })).toBeInTheDocument()
  })

  it('opens the global create wizard automatically from ?create=1', async () => {
    mockDatasetApi.listAll.mockResolvedValue([ds1, ds2])
    await renderList('/datasets?create=1')

    // The deep-link param auto-opens the unified create-dataset wizard (config step, file source).
    expect(await screen.findByRole('button', { name: '选择文件' })).toBeInTheDocument()
  })

  it('swaps topbar action to selection mode with 归档/删除/取消选择 (icon-only)', async () => {
    mockDatasetApi.listAll.mockResolvedValue([ds1, ds2])
    await renderList()

    // 默认：新建数据集按钮存在，且为 icon-only。
    expect(screen.getByRole('button', { name: '新建数据集' })).toBeInTheDocument()

    // 选中一行后，进入 selection mode：新建按钮消失，出现 已选中 n 项 + 归档/删除/取消选择。
    const checkboxes = await screen.findAllByRole('checkbox')
    await userEvent.click(checkboxes.find((c) => c.getAttribute('aria-label') === '选择 经营明细')!)
    expect(screen.queryByRole('button', { name: '新建数据集' })).not.toBeInTheDocument()
    expect(screen.getByText('已选中 1 项')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '归档' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '取消选择' })).toBeInTheDocument()

    // 取消选择后回到默认态。
    await userEvent.click(screen.getByRole('button', { name: '取消选择' }))
    expect(screen.getByRole('button', { name: '新建数据集' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '归档' })).not.toBeInTheDocument()
  })
})

describe('DatasetsPage — empty-state source picker', () => {
  it('empty CTA opens a source picker; choosing paste opens the wizard with paste', async () => {
    mockDatasetApi.listAll.mockResolvedValue([])
    const { unmount } = await renderList()

    // Both the topbar action and the empty-state CTA share the label — the
    // empty-state CTA is the primary one in the page body (last in DOM).
    // 先等空态真的渲染出来（数据是异步 query，骨架屏会先顶一会儿）
    expect(await screen.findByText('还没有数据集')).toBeInTheDocument()
    const ctas = await screen.findAllByRole('button', { name: '新建数据集' })
    await userEvent.click(ctas[ctas.length - 1])
    // The modal source picker appears with all four sources.
    expect(await screen.findByText('选择数据来源')).toBeInTheDocument()
    expect(screen.getByText('本地文件')).toBeInTheDocument()
    // 注册进来的插件来源与内核来源排在同一张选择器里。
    expect(screen.getByText('示例插件来源')).toBeInTheDocument()

    // Picking 粘贴数据 opens the unified wizard with the paste source.
    await userEvent.click(screen.getByText('粘贴数据'))
    expect(await screen.findByPlaceholderText(/示例：/)).toBeInTheDocument()
    unmount()
  })
})

/**
 * 热缓存重挂（2026-11-03 回归）。
 *
 * 用户报："刚启动能看到数据集，切走再切回来就不是了。" 根因是骨架屏的判据写成了
 * "见过 loading 吗"（`seenLoading` + `hasLoaded`）—— 而生产是 `staleTime: 30s`，
 * 30 秒内回到列表页缓存是热的，`isPending` 从第一帧就是 false，那个"loading 阶段"
 * 永远不出现，于是骨架屏**永久卡住**。
 *
 * 现有用例复现不出来：`renderWithQuery` 默认 `staleTime: 0` + `gcTime: 0`，每次都是冷缓存，
 * 一定会经历一次 loading。所以这里自己造一个"生产档"的 client，并且必须是**同一个** client
 * 做 挂载 → 卸载 → 再挂载。
 */
describe('DatasetsPage · 切走再切回来', () => {
  it('缓存是热的（不再进 loading）也要立刻看到列表，不能卡在骨架屏', async () => {
    mockDatasetApi.listAll.mockResolvedValue([ds1, ds2])
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000, gcTime: 300_000 } },
    })
    const DatasetsPage = (await import('./DatasetsPage')).default
    const ui = (
      <ThemeProvider>
        <MemoryRouter initialEntries={['/datasets']}>
          <PageActionsProvider>
            <Routes>
              <Route path="/datasets" element={<DatasetsPage />} />
            </Routes>
          </PageActionsProvider>
        </MemoryRouter>
      </ThemeProvider>
    )

    const first = renderWithQuery(ui, { client })
    expect(await screen.findByText('经营明细')).toBeInTheDocument()
    first.unmount()

    // 第二次挂载命中的是热缓存：同步断言（不给它一次 refetch 的机会），
    // 修复前这里会一直是骨架屏。
    renderWithQuery(ui, { client })
    expect(screen.getByText('经营明细')).toBeInTheDocument()
  })
})
