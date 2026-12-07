import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, act, waitFor, fireEvent, within } from '@testing-library/react'
import { renderWithQuery as render } from '../../test/renderWithQuery.testkit'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '../../context/ThemeContext'
import type { ImportJob } from '../../lib/importJobApi'

vi.mock('../../lib/datasetApi', () => ({
  datasetApi: {
    list: vi.fn(),
    listAll: vi.fn(),
    get: vi.fn(),
    usage: vi.fn(),
    addLink: vi.fn().mockResolvedValue(undefined),
    removeLink: vi.fn(),
    create: vi.fn(),
    createWorkspace: vi.fn(),
    createVersion: vi.fn(),
    deleteCreatingVersion: vi.fn().mockResolvedValue(undefined),
    deleteDatasetWithoutVersions: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('../../lib/fileIngestApi', () => ({
  fileIngestApi: {
    pickFile: vi.fn(),
    xlsxSheets: vi.fn(),
    previewFile: vi.fn(),
    previewPaste: vi.fn(),
    startFileImport: vi.fn(),
    startPasteImport: vi.fn(),
  },
  defaultImportConfig: () => ({ header_row: 1, data_start_row: 2, fields: [] }),
}))

import { datasetApi } from '../../lib/datasetApi'
import { fileIngestApi } from '../../lib/fileIngestApi'
const mockDatasetApi = vi.mocked(datasetApi)
const mockFileApi = vi.mocked(fileIngestApi)

import { useDatasetStore } from '../../store/datasetStore'

const job: ImportJob = {
  id: 'job1',
  dataset_id: 'd1',
  version_id: 'v1',
  source_kind: 'file',
  status: 'running',
  progress: 10,
  current_step: '解析中',
  rows_processed: 0,
  total_rows: null,
  error_code: null,
  error_message: null,
  created_at: '2024-01-02 00:00:00',
  started_at: null,
  finished_at: null,
  cancelled_at: null,
  warnings: [],
}

const preview = {
  source_name: 'sales.csv',
  sheet: null,
  total_rows: 1200,
  schema: [
    { name: '月份', dtype: 'string' as const, nullable: true },
    { name: '销售额', dtype: 'integer' as const, nullable: true },
  ],
  rows: [{ 月份: '2024-01', 销售额: 12000 }],
  warnings: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  useDatasetStore.setState({})
})

async function renderWizard(
  projectId?: string | null,
  initialSource?: 'file' | 'paste',
  withCreated = false,
) {
  const { CreateDatasetWizard } = await import('./CreateDatasetWizard')
  const onImportStarted = vi.fn()
  const onClose = vi.fn()
  const onCreated = vi.fn()
  const view = render(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/datasets']}>
        <CreateDatasetWizard
          projectId={projectId ?? null}
          initialSource={initialSource}
          onClose={onClose}
          onImportStarted={onImportStarted}
          onCreated={withCreated ? onCreated : undefined}
        />
      </MemoryRouter>
    </ThemeProvider>,
  )
  await act(async () => {
    await Promise.resolve()
  })
  return { view, onImportStarted, onClose, onCreated }
}

describe('CreateDatasetWizard — source selection', () => {
  it('respects the initial source (file vs paste)', async () => {
    await renderWizard(null, 'file')
    expect(screen.getByRole('button', { name: '选择文件' })).toBeTruthy()
    const { view } = await renderWizard(null, 'paste')
    expect(screen.getByPlaceholderText(/示例：/)).toBeTruthy()
    view.unmount()
  })
})

describe('CreateDatasetWizard — paste flow (project entry)', () => {
  it('previews pasted text then starts a background job and auto-links', async () => {
    mockFileApi.previewPaste.mockResolvedValue(preview)
    mockDatasetApi.create.mockResolvedValue({
      id: 'd1',
      name: '粘贴数据',
      source_kind: 'manual',
      latest_version_id: null,
      latest_version_num: null,
      latest_status: null,
      import_status: null,
      latest_row_count: null,
      field_count: null,
      updated_at: '2024-01-02 00:00:00',
      reference_count: 0,
      referenced_by_project_names: [],
    })
    mockDatasetApi.createVersion.mockResolvedValue({
      id: 'v1',
      dataset_id: 'd1',
      version_num: 1,
      status: 'creating',
      row_count: null,
      file_path: null,
      error_message: null,
      created_at: '2024-01-02 00:00:00',
      ready_at: null,
    })
    mockFileApi.startPasteImport.mockResolvedValue(job)
    const { onImportStarted, onCreated } = await renderWizard('p1', 'paste', true)

    // Paste text and go to preview.
    const ta = screen.getByPlaceholderText(/示例：/)
    await userEvent.type(ta, '月份\t销售额\n2024-01\t12000')
    await userEvent.click(screen.getByRole('button', { name: '下一步' }))

    // The preview effect is debounced (350ms) — wait for it to complete.
    await waitFor(() => expect(mockFileApi.previewPaste).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText(/1,200 行/)).toBeTruthy())
    expect(mockFileApi.previewPaste).toHaveBeenCalled()

    // Confirm → lazily creates dataset + version, starts import, links.
    await userEvent.click(screen.getByText('下一步'))
    await userEvent.type(screen.getByPlaceholderText('例：销售明细'), '销售数据')
    await userEvent.click(screen.getByRole('button', { name: '导入' }))
    await userEvent.click(screen.getByRole('button', { name: '确认' }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mockDatasetApi.create).toHaveBeenCalledWith('p1', '销售数据', 'manual')
    expect(mockDatasetApi.createVersion).toHaveBeenCalledWith('d1', 'p1')
    expect(mockFileApi.startPasteImport).toHaveBeenCalled()
    expect(onImportStarted).toHaveBeenCalledWith(job)
    // 有宿主时把数据集 id 交出去（宿主关窗 + 去详情），不自己关。
    expect(onCreated).toHaveBeenCalledWith('d1')
    expect(screen.getByText(/任务已提交/)).toBeTruthy()
  })

  it('最后一页点「导入」先弹核对卡：取消不提交，确认才提交并自动关掉导入页', async () => {
    mockDatasetApi.create.mockResolvedValue({ id: 'd1' } as never)
    mockDatasetApi.createVersion.mockResolvedValue({
      id: 'v1',
      dataset_id: 'd1',
      version_num: 1,
      status: 'creating',
      row_count: null,
      file_path: null,
      error_message: null,
      created_at: '2024-01-02 00:00:00',
      ready_at: null,
    })
    mockFileApi.startPasteImport.mockResolvedValue(job)
    const { onImportStarted, onClose } = await renderWizard('p1', 'paste')

    const ta = screen.getByPlaceholderText(/示例：/)
    await userEvent.type(ta, '月份\t销售额\n2024-01\t12000')
    await userEvent.click(screen.getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(screen.getByText(/1,200 行/)).toBeTruthy())
    await userEvent.click(screen.getByRole('button', { name: '下一步' }))
    await userEvent.type(screen.getByPlaceholderText('例：销售明细'), '销售数据')

    // 「导入」不直接提交：先把名称 / 来源 / 规模摊出来核对一遍
    await userEvent.click(screen.getByRole('button', { name: '导入' }))
    const card = screen.getByRole('dialog', { name: '确认导入' })
    expect(within(card).getByText('销售数据')).toBeTruthy()
    expect(within(card).getByText('粘贴数据')).toBeTruthy()
    expect(within(card).getByText('1,200 行 · 2 列')).toBeTruthy()
    expect(mockFileApi.startPasteImport).not.toHaveBeenCalled()

    // 取消：回最后一页，数据集和版本都还没影
    await userEvent.click(within(card).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '确认导入' })).toBeNull()
    expect(mockDatasetApi.create).not.toHaveBeenCalled()
    expect(mockDatasetApi.createVersion).not.toHaveBeenCalled()

    // 再来一次，这次确认：起后台任务，并且**自己关掉导入页**（用户："点击确认后，自动关闭"）
    await userEvent.click(screen.getByRole('button', { name: '导入' }))
    await userEvent.click(
      within(screen.getByRole('dialog', { name: '确认导入' })).getByRole('button', {
        name: '确认',
      }),
    )
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mockDatasetApi.create).toHaveBeenCalledWith('p1', '销售数据', 'manual')
    expect(mockFileApi.startPasteImport).toHaveBeenCalled()
    expect(onImportStarted).toHaveBeenCalledWith(job)
    expect(onClose).toHaveBeenCalled()
  })

  it('cancel before submit leaves no creating version or empty dataset', async () => {
    const { view } = await renderWizard('p1')
    // Close from the header (数据集还没创建，无版本可清理).
    await userEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(mockDatasetApi.deleteCreatingVersion).not.toHaveBeenCalled()
    expect(mockDatasetApi.deleteDatasetWithoutVersions).not.toHaveBeenCalled()
    view.unmount()
  })

  it('applies field display edits to the preview immediately (no re-preview wait)', async () => {
    mockFileApi.previewPaste.mockResolvedValue(preview)
    await renderWizard('p1', 'paste')

    const ta = screen.getByPlaceholderText(/示例：/)
    await userEvent.type(ta, '月份\t销售额\n2024-01\t12000')
    await userEvent.click(screen.getByRole('button', { name: '下一步' }))
    await waitFor(() => expect(screen.getByText(/1,200 行/)).toBeTruthy())

    // Open the unified field editor for the first column (月份).
    await userEvent.click(screen.getByRole('button', { name: '月份' }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: '前缀' })).toBeTruthy())
    fireEvent.change(screen.getByRole('textbox', { name: '前缀' }), { target: { value: '[' } })
    fireEvent.change(screen.getByRole('textbox', { name: '后缀' }), { target: { value: ']' } })
    await userEvent.click(screen.getByRole('button', { name: '保存' }))

    // The data preview reflects the affixes right away (locally merged schema),
    // without waiting for the debounced re-preview round trip.
    expect(screen.getByText('[2024-01]')).toBeTruthy()
  })
})

describe('CreateDatasetWizard — file flow (global entry)', () => {
  it('picks a file, previews, creates a workspace dataset without any link', async () => {
    mockFileApi.pickFile.mockResolvedValue('/tmp/sales.csv')
    mockFileApi.previewFile.mockResolvedValue(preview)
    mockDatasetApi.createWorkspace.mockResolvedValue({
      id: 'd9',
      name: '销售明细',
      source_kind: 'file',
      latest_version_id: null,
      latest_version_num: null,
      latest_status: null,
      import_status: null,
      latest_row_count: null,
      field_count: null,
      updated_at: '2024-01-02 00:00:00',
      reference_count: 0,
      referenced_by_project_names: [],
    })
    mockDatasetApi.createVersion.mockResolvedValue({
      id: 'v9',
      dataset_id: 'd9',
      version_num: 1,
      status: 'creating',
      row_count: null,
      file_path: null,
      error_message: null,
      created_at: '2024-01-02 00:00:00',
      ready_at: null,
    })
    mockFileApi.startFileImport.mockResolvedValue(job)
    const { onImportStarted } = await renderWizard(null)

    // Default source is 本地文件 — pick a file directly.
    await userEvent.click(screen.getByRole('button', { name: '选择文件' }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    // Config step → preview step.
    await userEvent.click(screen.getByRole('button', { name: '下一步' }))
    // The preview effect is debounced — wait for it.
    await waitFor(() => expect(mockFileApi.previewFile).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByText(/1,200 行/)).toBeTruthy())

    // Submit: workspace create only — no project link involved.
    await userEvent.click(screen.getByText('下一步'))
    await userEvent.type(screen.getByPlaceholderText('例：销售明细'), '销售明细')
    await userEvent.click(screen.getByRole('button', { name: '导入' }))
    await userEvent.click(screen.getByRole('button', { name: '确认' }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mockDatasetApi.createWorkspace).toHaveBeenCalledWith('销售明细', 'file')
    expect(mockDatasetApi.create).not.toHaveBeenCalled()
    expect(mockDatasetApi.addLink).not.toHaveBeenCalled()
    expect(mockFileApi.startFileImport).toHaveBeenCalled()
    expect(onImportStarted).toHaveBeenCalledWith(job)
  })
})

describe('CreateDatasetWizard — re-import prefill', () => {
  it('prefills the last saved config on re-import', async () => {
    mockFileApi.previewPaste.mockResolvedValue(preview)
    const { CreateDatasetWizard } = await import('./CreateDatasetWizard')
    render(
      <ThemeProvider>
        <MemoryRouter initialEntries={['/datasets']}>
          <CreateDatasetWizard
            projectId="p1"
            existingDatasetId="d1"
            initialName="销售数据"
            initialSource="paste"
            initialConfig={{
              header_row: 1,
              data_start_row: 2,
              delimiter: '\t',
              paste_text: '月份\t销售额\n2024-01\t12000',
              fields: [],
            }}
            onClose={() => {}}
            onImportStarted={() => {}}
          />
        </MemoryRouter>
      </ThemeProvider>,
    )

    // 标题说清楚是往哪个已有数据集里再加一个版本，不假装「新建」。
    expect(screen.getByText('重新导入到「销售数据」')).toBeInTheDocument()
    // The pasted payload is prefilled so the user can re-run or tweak it.
    expect(screen.getByPlaceholderText(/示例：/)).toHaveValue('月份\t销售额\n2024-01\t12000')
  })
})

describe('CreateDatasetWizard — per-source config controls', () => {
  it('paste shows delimiter (no encoding); file shows encoding (no delimiter)', async () => {
    mockFileApi.previewPaste.mockResolvedValue(preview)
    const { view: v1 } = await renderWizard('p1', 'paste')
    expect(screen.getByText('分隔符')).toBeTruthy()
    expect(screen.queryByText('编码')).toBeNull()
    v1.unmount()

    mockFileApi.pickFile.mockResolvedValue('/tmp/sales.csv')
    mockFileApi.previewFile.mockResolvedValue(preview)
    const { view: v2 } = await renderWizard(null, 'file')
    await userEvent.click(await screen.findByRole('button', { name: '选择文件' }))
    await waitFor(() => expect(screen.queryByText('编码')).toBeTruthy())
    expect(screen.queryByText('分隔符')).toBeNull()
    v2.unmount()
  })

  it('JSON 文件没有编码 / 表头行控件', async () => {
    mockFileApi.pickFile.mockResolvedValue('/tmp/orders.json')
    mockFileApi.previewFile.mockResolvedValue(preview)
    const { view } = await renderWizard(null, 'file')
    await userEvent.click(await screen.findByRole('button', { name: '选择文件' }))
    expect(await screen.findByText('JSON 数据')).toBeInTheDocument()
    expect(screen.queryByText('编码')).toBeNull()
    expect(screen.queryByText('表头行')).toBeNull()
    view.unmount()
  })

  it('custom delimiter input appears', async () => {
    mockFileApi.previewPaste.mockResolvedValue(preview)
    const { view } = await renderWizard('p1', 'paste')

    // 分隔符现在是共享 `Select`：点开 → 选「自定义…」
    await userEvent.click(screen.getByLabelText('分隔符'))
    await userEvent.click(await screen.findByRole('option', { name: '自定义…' }))
    const customInput = screen.getByRole('textbox', { name: '自定义分隔符' })
    fireEvent.change(customInput, { target: { value: ';' } })
    expect(customInput).toHaveValue(';')
    view.unmount()
  })
})
