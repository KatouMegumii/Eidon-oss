/**
 * 本地文件导入工具（2026-11-20）的契约。
 *
 * ① 先看清再导：inspect 给大小 / sheet / 列 / 前几行，不建任何东西；
 * ② 导入走既有流水线：建数据集 → 开版本 → 起任务 → 等终态；
 * ③ 起任务失败要清理掉刚建的空壳（不留"有数据集没数据"）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { DatasetDetail } from '../datasetApi'
import { queryClient } from '../queryClient'
import {
  datasetNameFromPath,
  importFileDatasetTool,
  inspectImportFileTool,
  type ImportFileResult,
  type ImportFileView,
} from './importTools'

vi.mock('../datasetApi', () => ({
  datasetApi: {
    create: vi.fn(),
    createWorkspace: vi.fn(),
    createVersion: vi.fn(),
    get: vi.fn(),
    deleteCreatingVersion: vi.fn(),
    deleteDatasetWithoutVersions: vi.fn(),
  },
}))
vi.mock('../fileIngestApi', () => ({
  fileIngestApi: {
    fileMetadata: vi.fn(),
    xlsxSheets: vi.fn(),
    previewFile: vi.fn(),
    startFileImport: vi.fn(),
    getImportConfig: vi.fn(),
  },
}))
vi.mock('../importJobApi', () => ({ importJobApi: { get: vi.fn() } }))
vi.mock('../importJobs', () => ({ importJobs: () => ({ upsert: () => {} }) }))
vi.mock('./currentView', () => ({ currentView: () => ({ project: { id: 'p1', name: 'P' } }) }))

import { datasetApi } from '../datasetApi'
import { fileIngestApi } from '../fileIngestApi'
import { importJobApi } from '../importJobApi'

const meta = { size_bytes: 2048, modified_secs: 1_700_000_000 }
const preview = {
  source_name: 'orders.xlsx',
  sheet: 'Sheet1',
  total_rows: 17,
  schema: [
    { name: 'order_date', dtype: 'date' },
    { name: 'order_price', dtype: 'decimal' },
  ],
  rows: [
    { order_date: '2026-05-21', order_price: 10 },
    { order_date: '2026-05-22', order_price: 12 },
  ],
  warnings: ['空表头已重命名'],
}
const job = (status: string) =>
  ({
    id: 'job1',
    dataset_id: 'ds1',
    version_id: 'v1',
    source_kind: 'file',
    status,
    progress: 100,
    current_step: null,
    rows_processed: 17,
    total_rows: null,
    error_code: null,
    error_message: null,
    created_at: '',
    started_at: null,
    finished_at: null,
    cancelled_at: null,
  }) as never

const detail = (): DatasetDetail =>
  ({
    id: 'ds1',
    name: 'orders',
    source_kind: 'file',
    latest_version_id: 'v1',
    latest_version_num: 1,
    latest_status: 'ready',
    latest_row_count: 17,
    created_at: '',
    updated_at: '',
    archived: false,
  }) as DatasetDetail

const execute = <T>(tool: { execute: (...a: never[]) => Promise<unknown> }, args: unknown) =>
  tool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: T
  }>

beforeEach(() => {
  vi.clearAllMocks()
  queryClient.clear()
  vi.mocked(fileIngestApi.fileMetadata).mockResolvedValue(meta)
  vi.mocked(fileIngestApi.xlsxSheets).mockResolvedValue([
    { name: 'Sheet1', row_count: 17, col_count: 2, sample: [], merged_cells: 0 },
  ])
  vi.mocked(fileIngestApi.previewFile).mockResolvedValue(preview as never)
  vi.mocked(datasetApi.deleteCreatingVersion).mockResolvedValue(undefined)
  vi.mocked(datasetApi.deleteDatasetWithoutVersions).mockResolvedValue(undefined)
})

describe('inspect_import_file', () => {
  it('给大小 / sheet / 列 / 前几行，不建任何东西', async () => {
    const { details } = await execute<ImportFileView>(inspectImportFileTool, {
      path: '/tmp/orders.xlsx',
    })
    expect(details).toMatchObject({
      size_bytes: 2048,
      sheet: 'Sheet1',
      total_rows: 17,
      warnings: ['空表头已重命名'],
    })
    expect(details.columns.map((c) => c.name)).toEqual(['order_date', 'order_price'])
    expect(details.rows[0]).toEqual(['2026-05-21', '10'])
    expect(datasetApi.create).not.toHaveBeenCalled()
  })

  it('读不到文件就如实失败', async () => {
    vi.mocked(fileIngestApi.fileMetadata).mockResolvedValue(null)
    await expect(
      execute<ImportFileView>(inspectImportFileTool, { path: '/tmp/nope.xlsx' }),
    ).rejects.toThrow(/读不到这个文件/)
  })
})

describe('import_file_dataset', () => {
  it('默认用文件名当数据集名；建完等终态再回报', async () => {
    vi.mocked(datasetApi.create).mockResolvedValue({ id: 'ds1' } as never)
    vi.mocked(datasetApi.createVersion).mockResolvedValue({ id: 'v1' } as never)
    vi.mocked(fileIngestApi.startFileImport).mockResolvedValue(job('running'))
    vi.mocked(importJobApi.get).mockResolvedValue(job('completed'))
    vi.mocked(datasetApi.get).mockResolvedValue(detail())

    const { details, content } = await execute<ImportFileResult>(importFileDatasetTool, {
      path: '/tmp/orders.xlsx',
    })
    expect(datasetApi.create).toHaveBeenCalledWith('p1', 'orders', 'file')
    expect(fileIngestApi.startFileImport).toHaveBeenCalledWith(
      'ds1',
      'v1',
      '/tmp/orders.xlsx',
      expect.objectContaining({ file_path: '/tmp/orders.xlsx' }),
    )
    expect(details).toMatchObject({ dataset_id: 'ds1', ready: true, sheet: null })
    expect(content[0]!.text).toContain('ds1')
  })

  it('指定 sheet / 表头行，配置要带上', async () => {
    vi.mocked(datasetApi.create).mockResolvedValue({ id: 'ds1' } as never)
    vi.mocked(datasetApi.createVersion).mockResolvedValue({ id: 'v1' } as never)
    vi.mocked(fileIngestApi.startFileImport).mockResolvedValue(job('running'))
    vi.mocked(importJobApi.get).mockResolvedValue(job('completed'))
    vi.mocked(datasetApi.get).mockResolvedValue(detail())

    await execute<ImportFileResult>(importFileDatasetTool, {
      path: '/tmp/orders.xlsx',
      sheet_name: 'Sheet1',
      header_row: 3,
    })
    const config = vi.mocked(fileIngestApi.startFileImport).mock.calls[0]![3] as Record<
      string,
      unknown
    >
    expect(config['sheet_name']).toBe('Sheet1')
    expect(config['header_row']).toBe(3)
    expect(config['data_start_row']).toBe(4)
  })

  it('起任务失败：撤掉刚建的版本与空数据集', async () => {
    vi.mocked(datasetApi.create).mockResolvedValue({ id: 'ds1' } as never)
    vi.mocked(datasetApi.createVersion).mockResolvedValue({ id: 'v1' } as never)
    vi.mocked(fileIngestApi.startFileImport).mockRejectedValue(new Error('磁盘满了'))

    await expect(
      execute<ImportFileResult>(importFileDatasetTool, { path: '/tmp/orders.xlsx' }),
    ).rejects.toThrow(/磁盘满了/)
    expect(datasetApi.deleteCreatingVersion).toHaveBeenCalledWith('v1')
    expect(datasetApi.deleteDatasetWithoutVersions).toHaveBeenCalledWith('ds1')
  })
})

describe('datasetNameFromPath', () => {
  it('去目录、去扩展名；没有名字时给一个兜底', () => {
    expect(datasetNameFromPath('/a/b/订单 明细.xlsx')).toBe('订单 明细')
    expect(datasetNameFromPath('C:\\tmp\\sales.csv')).toBe('sales')
    expect(datasetNameFromPath('/a/b/.csv')).toBe('导入的数据')
  })
})
