import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, act } from '@testing-library/react'
import { renderWithQuery } from '../../test/renderWithQuery.testkit'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'
import { PageActionsProvider, PageActionsSlot } from '../../components/layout/PageActions'
import { PageContextProvider } from '../../components/layout/PageContext'
import { PageContextSlot } from '../../components/layout/PageContext.testkit'
import type { Project } from '../../lib/projectApi'
import type {
  DatasetDetail,
  DatasetField,
  DatasetUsage,
  DatasetVersion,
} from '../../lib/datasetApi'

// 2026-10-29：原来这里 mock 了 6 个 ECharts 模块（`echarts/core` + 5 个按需入口），
// 是 P5 图表分析停用后留下的死桩 —— 源码里已经没有任何地方 import ECharts
// （依赖也一并删了）。测试还在为一个不存在的依赖保活，属于"假覆盖"，故删除。

vi.mock('../../lib/projectApi', () => ({
  projectApi: {
    create: vi.fn(),
    list: vi.fn(),
    open: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
  },
}))

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: {
    list: vi.fn(),
    listAll: vi.fn(),
    get: vi.fn(),
    usage: vi.fn(),
    addLink: vi.fn(),
    removeLink: vi.fn(),
    create: vi.fn(),
    createVersion: vi.fn(),
    archive: vi.fn(),
    remove: vi.fn(),
    rename: vi.fn(),
    listVersions: vi.fn().mockResolvedValue([]),
    listVersionFields: vi.fn().mockResolvedValue([]),
    renameField: vi.fn(),
    setFieldDtype: vi.fn(),
    setFieldVisible: vi.fn(),
    setFieldDisplayFormat: vi.fn(),
    setFieldNullDisplay: vi.fn(),
    setFieldDisplayLayout: vi.fn(),
    setFieldTextDisplay: vi.fn(),
    setFieldDisplayConfig: vi.fn(),
    validateFieldDtype: vi.fn(),
    getSourceDetail: vi.fn().mockResolvedValue(null),
  },
}))

vi.mock('../../lib/fileIngestApi', () => ({
  fileIngestApi: {
    profileVersion: vi.fn().mockResolvedValue({
      version_id: 'v1',
      row_count: 1200,
      field_count: 2,
      fields: [],
      warnings: [],
    }),
    previewVersionData: vi.fn().mockResolvedValue({
      fields: [
        { name: '月份', dtype: 'string', nullable: true },
        { name: '销售额', dtype: 'integer', nullable: true },
      ],
      rows: [{ 月份: '2024-01', 销售额: 12000 }],
    }),
    getImportConfig: vi.fn().mockResolvedValue(null),
    pickFile: vi.fn(),
    xlsxSheets: vi.fn(),
    previewFile: vi.fn(),
    previewPaste: vi.fn(),
    startFileImport: vi.fn(),
    startPasteImport: vi.fn(),
    saveImportConfig: vi.fn(),
  },
  defaultImportConfig: () => ({ header_row: 1, data_start_row: 2, fields: [] }),
}))

import { projectApi } from '../../lib/projectApi'
const mockProjectApi = vi.mocked(projectApi)
import { fileIngestApi } from '../../lib/fileIngestApi'
const mockFileIngestApi = vi.mocked(fileIngestApi)
import { datasetApi } from '../../lib/datasetApi'
const mockDatasetApi = vi.mocked(datasetApi)

import { useDatasetStore } from '../../store/datasetStore'

const p1: Project = {
  id: 'p1',
  name: '暑期经营洞察',
  description: '',
  created_at: '2024-01-01 00:00:00',
  updated_at: '2024-01-01 00:00:00',
  last_opened_at: null,
}
const p2: Project = {
  ...p1,
  id: 'p2',
  name: '另一个项目',
}

const detail: DatasetDetail = {
  id: 'd1',
  name: '经营明细',
  source_kind: 'file',
  latest_version_id: 'v1',
  latest_version_num: 1,
  latest_status: 'ready',
  latest_row_count: 1200,
  created_at: '2024-01-01 00:00:00',
  updated_at: '2024-01-02 00:00:00',
  archived: false,
}

const usage: DatasetUsage = {
  dataset_id: 'd1',
  reference_count: 1,
  referenced_by_projects: ['p1'],
  referenced_by_project_names: ['暑期经营洞察'],
  has_versions: true,
  version_count: 1,
  ready_version_count: 1,
  has_import_jobs: false,
  import_job_count: 0,
}

const versions: DatasetVersion[] = [
  {
    id: 'v1',
    dataset_id: 'd1',
    version_num: 1,
    status: 'ready',
    row_count: 1200,
    file_path: 'd1/v1/data_v1.parquet',
    error_message: null,
    created_at: '2024-01-01 00:00:00',
    ready_at: '2024-01-02 00:00:00',
  },
]

beforeEach(() => {
  vi.clearAllMocks()
  useDatasetStore.setState({})
})

async function renderDetail(path: string) {
  const DatasetDetailPage = (await import('./DatasetDetailPage')).default
  const view = renderWithQuery(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        <PageActionsProvider>
          <PageContextProvider>
            <div data-testid="topbar-actions">
              <PageActionsSlot />
            </div>
            <div data-testid="topbar-context">
              <PageContextSlot />
            </div>
            <Routes>
              <Route path="/datasets/:datasetId" element={<DatasetDetailPage />} />
              <Route path="/datasets" element={<div data-testid="datasets-page" />} />
            </Routes>
          </PageContextProvider>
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

describe('DatasetDetailPage — compact header & preview', () => {
  it('renders name + version tag + updated time, and no tabs', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    await renderDetail('/datasets/d1')

    // The page identity line keeps the version switcher badge (v1) + updated
    // time (no h1, no back link, no import status).
    expect(screen.getByText(/v1/)).toBeInTheDocument()
    expect(screen.getByText(/更新于/)).toBeInTheDocument()
    // No import status badge anymore.
    expect(screen.queryByText(/可用/)).toBeNull()
    // Tabs are gone.
    expect(screen.queryByRole('tab')).toBeNull()
    // No back link — navigation is handled by the sidebar back/forward.
    expect(screen.queryByRole('link', { name: /返回/ })).toBeNull()
    // Topbar actions: 重新导入 / 使用情况 / 删除.
    expect(screen.getByRole('button', { name: '重新导入' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '来源与引用' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除' })).toBeInTheDocument()
    // Split preview panes are rendered（三个 pane 各有标题，没有视图切换）。
    expect(screen.getByText('字段与类型')).toBeInTheDocument()
    expect(screen.getByText('数据工具')).toBeInTheDocument()
    // 中栏标题「数据预览」要和其他两个标题同规格地渲染在标题行里（曾经连同分段控件被删掉）。
    const midTitle = screen.getByText('数据预览')
    expect(midTitle).toHaveClass('preview-header__title')
    expect(midTitle.closest('.pane-title-row')).not.toBeNull()
    // 数据集详情 = 贴边三栏：pane 外壳去掉，两条边界走共享 splitbar（可拖 1px）。
    expect(document.querySelector('.pane-root')).toHaveClass('pane-root--flush')
    expect(document.querySelector('.pane-split')).toHaveClass('pane-split--flush')
    expect(document.querySelectorAll('.splitbar--col')).toHaveLength(2)
    expect(document.querySelector('.pane-splitter')).toBeNull()
  })

  it('数据集页只管数据：没有「分析」入口，中栏就是数据预览', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    await renderDetail('/datasets/d1')

    // 链路是 数据集 → 分析 → 页面：分析在项目里做，数据集页不再挂分析编辑器。
    expect(screen.queryByRole('button', { name: '分析' })).toBeNull()
    expect(screen.queryByRole('button', { name: '运行' })).toBeNull()
    expect(screen.getByText('字段 Profile')).toBeInTheDocument()
    expect(screen.getByText('数据工具')).toBeInTheDocument()
  })

  it('来源被源端截断时，数据集页显示统一的质量角标（P5）', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.getSourceDetail.mockResolvedValue({
      id: 'sd1',
      dataset_id: 'd1',
      source_kind: 'report_plugin',
      file_path: null,
      file_name: null,
      file_size_bytes: null,
      file_modified_at: null,
      encoding: null,
      sheet_name: null,
      delimiter: null,
      paste_preview: null,
      mcp_query: null,
      mcp_connection: null,
      origin: { report_name: '月度销售' },
      source_truncated: true,
      created_at: '2026-01-01 00:00:00',
      updated_at: '2026-01-01 00:00:00',
    })
    await renderDetail('/datasets/d1')

    // 进页面即显示（不需要点开"使用情况"）：事实来自落库的来源快照。
    const badge = await screen.findByRole('note')
    expect(badge).toHaveTextContent('数据源已截断')
    expect(badge).toHaveAttribute('title', expect.stringContaining('不是全量数据'))
  })

  it('老的 ?view=analysis&chart= 深链不再通往分析（分析已搬到项目里）', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    await renderDetail('/datasets/d1?view=analysis&chart=c9')

    // 参数被忽略：页面照常渲染数据预览，不报错、也不假装还在分析视图里
    expect(await screen.findByText('字段 Profile')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '分析' })).toBeNull()
  })

  it('usage action opens the lineage modal with real references', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.getSourceDetail.mockResolvedValue({
      id: 'sd1',
      dataset_id: 'd1',
      source_kind: 'file',
      file_path: '/data/经营明细.csv',
      file_name: '经营明细.csv',
      file_size_bytes: 2048,
      file_modified_at: '1734652800',
      encoding: 'utf-8',
      sheet_name: null,
      delimiter: null,
      paste_preview: null,
      mcp_query: null,
      mcp_connection: null,
      created_at: '2026-01-01 00:00:00',
      updated_at: '2026-01-01 00:00:00',
    })
    await renderDetail('/datasets/d1')

    await userEvent.click(screen.getByRole('button', { name: '来源与引用' }))
    // The lineage graph is an ECharts canvas (mocked in jsdom) — the modal
    // opens, the chart container mounts, and the source snapshot is fetched
    // so the source node can show the real file info.
    expect(await screen.findByText('来源与引用')).toBeInTheDocument()
    expect(document.querySelector('.lineage__viewport')).not.toBeNull()
    // Toolbar: view switcher + graph controls.
    expect(screen.getByRole('tab', { name: /血缘图/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /列表视图/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '放大' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '缩小' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /适应窗口/ })).toBeInTheDocument()
    // Footer summary counts real data: 1 source + 1 dataset + 1 project.
    expect(screen.getByText(/共 3 个节点 · 2 条引用关系/)).toBeInTheDocument()
    expect(mockDatasetApi.getSourceDetail).toHaveBeenCalledWith('d1')

    // List view: switching to the structured table shows the same graph model.
    await userEvent.click(screen.getByRole('tab', { name: /列表视图/ }))
    expect(await screen.findAllByText('经营明细.csv').then((els) => els.length)).toBeGreaterThan(0)
    expect(screen.getByText('当前数据集')).toBeInTheDocument()
    expect(screen.getAllByText('引用').length).toBe(1)
  })

  it('shows 尚未导入 and a preview placeholder when no version exists', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue({
      ...detail,
      latest_version_id: null,
      latest_version_num: null,
      latest_status: null,
    })
    mockDatasetApi.usage.mockResolvedValue({ ...usage, has_versions: false, version_count: 0 })
    mockDatasetApi.listVersions.mockResolvedValue([])
    await renderDetail('/datasets/d1')

    expect(await screen.findByText('尚未导入', { exact: true })).toBeInTheDocument()
    expect(screen.getByText('数据集尚未导入版本，无法预览。')).toBeInTheDocument()
  })
})

describe('DatasetDetailPage — errors', () => {
  it('shows error + retry when dataset does not exist', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockRejectedValue(new Error('not found'))
    await renderDetail('/datasets/nope')

    expect(await screen.findByText('加载数据集失败')).toBeInTheDocument()

    // Retry recovers.
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    await act(async () => {
      screen.getByRole('button', { name: /重试/ }).click()
      await Promise.resolve()
    })
    expect(await screen.findByText(/v1/)).toBeInTheDocument()
  })

  it('shows archived badge without faking data', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue({ ...detail, archived: true })
    mockDatasetApi.usage.mockResolvedValue(usage)
    await renderDetail('/datasets/d1')

    await act(async () => {
      await Promise.resolve()
    })
    const matches = screen.getAllByText((_, el) => el?.textContent?.includes('已归档') ?? false)
    expect(matches.length).toBeGreaterThanOrEqual(1)
  })
})

describe('DatasetDetailPage — re-import & delete', () => {
  it('re-import opens the unified wizard (source selection, reuse create flow)', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    await renderDetail('/datasets/d1')

    // The 重新导入 action is a source dropdown — pick 本地文件 first.
    await userEvent.click(await screen.findByRole('button', { name: '重新导入' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '本地文件' }))
    // The unified create wizard opens at the config step (file source).
    expect(await screen.findByRole('button', { name: '选择文件' })).toBeInTheDocument()
    expect(mockDatasetApi.createVersion).not.toHaveBeenCalled()
  })

  it('field editor renames, retypes and toggles field visibility', async () => {
    const fields: DatasetField[] = [
      {
        id: 'f1',
        version_id: 'v1',
        name: '月份',
        dtype: 'string',
        nullable: true,
        ordinal: 0,
        visible: true,
      },
      {
        id: 'f2',
        version_id: 'v1',
        name: '销售额',
        dtype: 'integer',
        nullable: true,
        ordinal: 1,
        visible: true,
      },
    ]
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.listVersionFields.mockResolvedValue(fields)
    mockDatasetApi.validateFieldDtype.mockResolvedValue({ invalid_rows: 0 })
    await renderDetail('/datasets/d1')

    // Rename + retype via the unified field-format modal (double-click field row → modal;
    // single-click selects the column in the preview).
    const nameBtn = await screen.findByRole('button', { name: /^月份/ })
    await userEvent.dblClick(nameBtn)

    // Edit the field name via the header ✎ toggle.
    await userEvent.click(screen.getByRole('button', { name: '编辑字段名称与类型' }))
    const nameInput = screen.getByRole('textbox', { name: /字段名称/ })
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, '月份2')

    // Explicitly retype string → decimal in the edit strip. The category
    // sidebar is FORMAT navigation only and must not change the dtype.
    await userEvent.click(screen.getByRole('button', { name: '字段类型' }))
    await userEvent.click(screen.getByRole('option', { name: /小数 Decimal/ }))

    await userEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(mockDatasetApi.validateFieldDtype).toHaveBeenCalledWith('v1', 0, 'decimal')
    expect(mockDatasetApi.renameField).toHaveBeenCalledWith('f1', '月份2')
    expect(mockDatasetApi.setFieldDtype).toHaveBeenCalledWith('f1', 'decimal')
    // All display metadata goes through the single shared config command.
    expect(mockDatasetApi.setFieldDisplayConfig).toHaveBeenCalledWith('f1', {
      display_format: 'plain',
      display_decimals: 2,
      display_thousands: false,
      null_display: '-',
      display_align: 'auto',
      display_valign: 'top',
      display_max_len: 0,
      display_prefix: '',
      display_suffix: '',
      display_wrap: false,
      display_unit: 'none',
      display_negative: 'minus',
      display_date_format: 'iso',
      display_boolean_style: 'yesno',
      display_boolean_true: '',
      display_boolean_false: '',
      display_as_text: false,
    })
    expect(mockDatasetApi.setFieldDisplayFormat).not.toHaveBeenCalled()
    expect(mockDatasetApi.setFieldTextDisplay).not.toHaveBeenCalled()

    // Hide a field (visibility toggle, not delete).
    await userEvent.click(screen.getByRole('button', { name: '隐藏字段 销售额' }))
    expect(mockDatasetApi.setFieldVisible).toHaveBeenCalledWith('f2', false)
  })
})

describe('DatasetDetailPage — version switcher & rename', () => {
  it('shows the version switcher and switches preview to another version', async () => {
    const v2: DatasetVersion = {
      id: 'v2',
      dataset_id: 'd1',
      version_num: 2,
      status: 'ready',
      row_count: 2400,
      file_path: 'd1/v2/data_v2.parquet',
      error_message: null,
      created_at: '2024-01-03 00:00:00',
      ready_at: '2024-01-04 00:00:00',
    }
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue({ ...detail, latest_version_num: 2 })
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue([v2, versions[0]])
    await renderDetail('/datasets/d1')

    // Version badge shows v2 (latest ready), and is clickable (multi versions).
    const trigger = await screen.findByRole('button', { name: /v2/ })
    await userEvent.click(trigger)
    // Menu lists both versions.
    expect(await screen.findByText('v1')).toBeInTheDocument()
    // Click v1 to switch.
    await userEvent.click(screen.getByRole('option', { name: /v1/ }))
    // Preview now bound to v1 (FieldsPane re-fetches previewVersionData for v1).
    expect(await screen.findByText(/v1/)).toBeInTheDocument()
  })

  it('hides in-flight (creating) versions from the switcher', async () => {
    const creatingV2: DatasetVersion = {
      id: 'v2',
      dataset_id: 'd1',
      version_num: 2,
      status: 'creating',
      row_count: null,
      file_path: null,
      error_message: null,
      created_at: '2024-01-03 00:00:00',
      ready_at: null,
    }
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue({ ...detail, latest_version_num: 1 })
    mockDatasetApi.usage.mockResolvedValue(usage)
    // Backend returns [creating v2, ready v1] — the phantom "v2 处理中" case.
    mockDatasetApi.listVersions.mockResolvedValue([creatingV2, versions[0]])
    await renderDetail('/datasets/d1')

    // Switcher shows the ready v1, not the creating v2.
    expect(await screen.findByRole('button', { name: /v1/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /v2/ })).toBeNull()
    expect(screen.queryByText('处理中')).toBeNull()
    // 但它要在页顶说明后台还在跑，不能只让用户看到旧版本。
    expect(await screen.findByText('正在导入 v2…')).toBeInTheDocument()
  })

  it('clicking the dataset name in context starts inline rename (second confirm)', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.rename.mockResolvedValue({ id: 'd1', name: '测试数据2' })
    await renderDetail('/datasets/d1')

    // The name is rendered as a clickable chip in the topbar context.
    const nameBtn = await screen.findByRole('button', { name: /经营明细/ })
    await userEvent.click(nameBtn)
    // Inline input appears.
    const input = screen.getByRole('textbox', { name: '数据集名称' })
    await userEvent.clear(input)
    await userEvent.type(input, '测试数据2{Enter}')
    // Second confirmation dialog.
    expect(await screen.findByText(/确认重命名/)).toBeInTheDocument()
    expect(screen.getByText(/测试数据2/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '确定' }))
    expect(mockDatasetApi.rename).toHaveBeenCalledWith('d1', '测试数据2')
  })

  it('submitting an unchanged name exits edit mode without a second confirm', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    await renderDetail('/datasets/d1')

    const nameBtn = await screen.findByRole('button', { name: /经营明细/ })
    await userEvent.click(nameBtn)
    const input = screen.getByRole('textbox', { name: '数据集名称' })
    // Press Enter with the name unchanged.
    await userEvent.type(input, '{Enter}')

    // 未修改 → 无二次确认、不发重命名请求、直接退出编辑回到芯片按钮。
    expect(screen.queryByText(/确认重命名/)).not.toBeInTheDocument()
    expect(mockDatasetApi.rename).not.toHaveBeenCalled()
    const chip = await screen.findByRole('button', { name: /经营明细/ })
    expect(chip.className).toContain('ws-context-name')
  })
})

describe('DatasetDetailPage — delete with references', () => {
  it('confirm dialog shows the auto-unbind notice when the dataset is referenced', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    await renderDetail('/datasets/d1')

    await userEvent.click(await screen.findByRole('button', { name: '删除' }))
    expect(await screen.findByText(/1 个项目引用/)).toBeTruthy()
    expect(screen.getByText(/删除后将自动解除引用/)).toBeTruthy()
  })
})

describe('DatasetDetailPage — 字段数据摘要卡（Data Wrangler Summary 对齐）', () => {
  const fields: DatasetField[] = [
    {
      id: 'f1',
      version_id: 'v1',
      name: '销售额',
      dtype: 'integer',
      nullable: true,
      ordinal: 0,
      visible: true,
    },
    {
      id: 'f2',
      version_id: 'v1',
      name: '类别',
      dtype: 'string',
      nullable: true,
      ordinal: 1,
      visible: true,
    },
  ]
  const profile = {
    version_id: 'v1',
    row_count: 1000,
    field_count: 2,
    warnings: [],
    fields: [
      {
        name: '销售额',
        dtype: 'integer',
        null_count: 10,
        null_ratio: 0.01,
        unique_count: 500,
        min: '1',
        max: '987654',
        top_values: [],
        max_len: null,
        min_len: null,
        avg_len: null,
        mean: 1234.5,
        median: 1000,
        stddev: 42.5,
        q1: 500,
        q3: 2000,
        sum: 12345,
        histogram: [
          { from: '1', to: '49383', count: 5 },
          { from: '49383', to: '98765', count: 2 },
        ],
        bool_true_count: null,
        bool_false_count: null,
      },
      {
        name: '类别',
        dtype: 'string',
        null_count: 0,
        null_ratio: 0,
        unique_count: 3,
        min: null,
        max: null,
        top_values: [
          { value: '食品', count: 600 },
          { value: '服饰', count: 300 },
          { value: '电子', count: 100 },
        ],
        max_len: 8,
        min_len: 2,
        avg_len: 4,
        mean: null,
        median: null,
        stddev: null,
        q1: null,
        q3: null,
        sum: null,
        histogram: null,
        bool_true_count: null,
        bool_false_count: null,
      },
    ],
  }

  /** 字段列表行按钮（排除右侧预览列头里同名按钮）。 */
  async function clickFieldRow(name: string) {
    const btns = await screen.findAllByRole('button', { name: new RegExp(name) })
    const row = btns.find((b) => b.className.includes('dataset-detail-field__row'))
    expect(row).toBeTruthy()
    await userEvent.click(row!)
  }

  it('选中数值字段 → 右侧面板数据摘要 + 统计信息', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.listVersionFields.mockResolvedValue(fields)
    mockFileIngestApi.profileVersion.mockResolvedValue(profile as never)
    await renderDetail('/datasets/d1')

    await clickFieldRow('销售额')

    expect(screen.getByText('数据摘要')).toBeInTheDocument()
    expect(screen.getByText('数据类型')).toBeInTheDocument()
    expect(screen.getByText('integer')).toBeInTheDocument()
    expect(screen.getAllByText('行').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('非重复值')).toBeInTheDocument()
    expect(screen.getByText('缺少值')).toBeInTheDocument()
    // 统计信息
    expect(screen.getByText('统计信息')).toBeInTheDocument()
    expect(screen.getByText('平均值')).toBeInTheDocument()
    expect(screen.getByText('1234.50')).toBeInTheDocument()
    expect(screen.getByText('标准偏差')).toBeInTheDocument()
    expect(screen.getByText('最小值')).toBeInTheDocument()
    expect(screen.getByText('最大值')).toBeInTheDocument()
    expect(screen.getByText('987654.00')).toBeInTheDocument()
    expect(screen.getByText('总和')).toBeInTheDocument()
    expect(screen.getByText('12345.00')).toBeInTheDocument()
    expect(screen.queryByText('偏度')).not.toBeInTheDocument()
    expect(screen.queryByText('峰度')).not.toBeInTheDocument()
  })

  it('选中文本字段 → 最常见值/频率，无字符长度/占比', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.listVersionFields.mockResolvedValue(fields)
    mockFileIngestApi.profileVersion.mockResolvedValue(profile as never)
    await renderDetail('/datasets/d1')

    await clickFieldRow('类别')

    expect(screen.getByText('数据类型')).toBeInTheDocument()
    expect(screen.getByText('str')).toBeInTheDocument()
    expect(screen.getByText('最常见值')).toBeInTheDocument()
    expect(screen.getByText('食品')).toBeInTheDocument()
    expect(screen.getByText('频率')).toBeInTheDocument()
    expect(screen.getByText('600')).toBeInTheDocument()
    expect(screen.queryByText('字符长度')).not.toBeInTheDocument()
    expect(screen.queryByText('服饰')).not.toBeInTheDocument()
    expect(screen.queryByText('60%')).not.toBeInTheDocument()
  })

  it('点击字段行后右侧面板显示数据摘要；点空白取消后回到空态', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.listVersionFields.mockResolvedValue(fields)
    mockFileIngestApi.profileVersion.mockResolvedValue(profile as never)
    await renderDetail('/datasets/d1')

    await clickFieldRow('销售额')
    expect(screen.getByText('数据摘要')).toBeInTheDocument()
    expect(screen.getByText('平均值')).toBeInTheDocument()

    // 点页面空白 → 取消选中 → 右侧面板数据摘要回到空态（无平均值）
    await userEvent.click(screen.getByText('字段与类型'))
    expect(screen.queryByText('平均值')).not.toBeInTheDocument()
    expect(screen.getByText('数据类型')).toBeInTheDocument()
  })

  it('点击右侧面板内部不取消选中', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.listVersionFields.mockResolvedValue(fields)
    mockFileIngestApi.profileVersion.mockResolvedValue(profile as never)
    await renderDetail('/datasets/d1')

    await clickFieldRow('销售额')
    // 点右侧面板内「平均值」→ 保持选中
    await userEvent.click(screen.getByText('平均值'))
    expect(screen.getByText('统计信息')).toBeInTheDocument()
    expect(screen.getByText('平均值')).toBeInTheDocument()
  })

  it('数据洞察三个块头走**共用折叠原语**（.collapse-toggle + aria-expanded）；收起只藏自己的内容', async () => {
    // 2026-10-13：折叠开合抽成共享件 `components/controls/CollapsibleSection.tsx`，
    // 画布右栏 inspector 的「位置与尺寸 / 对齐参考」用的是**同一个件**（PageEditorPage.test.tsx
    // 那边也钉了 `.collapse-toggle` + aria-expanded）。这里钉住数据洞察这半边没被写第二份。
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.listVersionFields.mockResolvedValue(fields)
    mockFileIngestApi.profileVersion.mockResolvedValue(profile as never)
    await renderDetail('/datasets/d1')

    await clickFieldRow('销售额')
    const heads = Array.from(document.querySelectorAll<HTMLElement>('.dw-blk > .dw-blk-head'))
    expect(heads).toHaveLength(3)
    for (const h of heads) {
      const toggle = h.querySelector('.collapse-toggle')
      expect(toggle).not.toBeNull()
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
    }

    // 点「排序」块头：它自己收起（aria-expanded=false + 内容 inert）、别的块不动。
    // 内容**不卸载**（收起动画要它），靠 CSS 的 `max-height:0` 落位。
    const sortsBlk = heads[2].closest('.dw-blk') as HTMLElement
    const sortsToggle = heads[2].querySelector('.collapse-toggle') as HTMLElement
    await userEvent.click(sortsToggle)
    expect(sortsToggle).toHaveAttribute('aria-expanded', 'false')
    expect(sortsBlk).toHaveAttribute('data-collapsed', 'true')
    expect(sortsBlk.querySelector('.dw-blk-body')).toHaveAttribute('inert')
    expect(heads[2].textContent).toContain('排序')
    expect(heads[0].querySelector('.collapse-toggle')).toHaveAttribute('aria-expanded', 'true')
    expect(heads[1].querySelector('.collapse-toggle')).toHaveAttribute('aria-expanded', 'true')
  })

  it('未选中字段时右侧面板数据摘要为空态', async () => {
    mockProjectApi.list.mockResolvedValue([p1, p2])
    mockDatasetApi.get.mockResolvedValue(detail)
    mockDatasetApi.usage.mockResolvedValue(usage)
    mockDatasetApi.listVersions.mockResolvedValue(versions)
    mockDatasetApi.listVersionFields.mockResolvedValue(fields)
    mockFileIngestApi.profileVersion.mockResolvedValue(profile as never)
    await renderDetail('/datasets/d1')

    // 未选中：字段列表常驻 + 右侧面板数据摘要空态（数据类型=—）
    expect(screen.getByPlaceholderText('搜索字段')).toBeInTheDocument()
    expect(screen.getByText('数据类型')).toBeInTheDocument()
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(4)
  })
})
