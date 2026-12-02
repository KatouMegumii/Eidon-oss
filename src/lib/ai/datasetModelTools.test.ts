/**
 * 数据集加工定义 / 刷新 / 删除工具（2026-11-20）的契约。
 *
 * 钉住"维护生命周期"的三条：
 * ① 读定义时普通导入的数据集如实说"没有定义"，不编一段 SQL；
 * ② 改定义只保存、不自动刷新（用户/模型要自己决定什么时候产出新版本）；
 * ③ 刷新：派生重跑定义、文件重放来源文件、粘贴/MCP/插件 明确拒绝；删除先查引用。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { DatasetDetail, DatasetUsage } from '../datasetApi'
import { queryClient } from '../queryClient'
import {
  deleteDatasetTool,
  getDatasetModelTool,
  refreshDatasetTool,
  updateDatasetModelTool,
  type DatasetDeleteResult,
  type DatasetModelUpdateResult,
  type DatasetModelView,
  type DatasetRefreshResult,
} from './datasetModelTools'

vi.mock('../datasetApi', () => ({
  datasetApi: {
    get: vi.fn(),
    usage: vi.fn(),
    remove: vi.fn(),
    getSourceDetail: vi.fn(),
    createVersion: vi.fn(),
    deleteCreatingVersion: vi.fn(),
    deleteDatasetWithoutVersions: vi.fn(),
  },
}))
vi.mock('../fileIngestApi', () => ({
  fileIngestApi: { getImportConfig: vi.fn(), startFileImport: vi.fn() },
}))
vi.mock('../modelApi', () => ({
  modelApi: { listForDataset: vi.fn(), save: vi.fn(), run: vi.fn() },
}))
vi.mock('../importJobApi', () => ({ importJobApi: { get: vi.fn() } }))
vi.mock('../importJobs', () => ({ importJobs: () => ({ upsert: () => {} }) }))
vi.mock('./currentView', () => ({ currentView: () => ({ project: { id: 'p1', name: 'P' } }) }))

import { datasetApi } from '../datasetApi'
import { fileIngestApi } from '../fileIngestApi'
import { modelApi } from '../modelApi'
import { importJobApi } from '../importJobApi'

const detail = (over: Partial<DatasetDetail> = {}): DatasetDetail =>
  ({
    id: 'ds1',
    name: '宽表',
    source_kind: 'derived',
    latest_version_id: 'v2',
    latest_version_num: 2,
    latest_status: 'ready',
    latest_row_count: 42,
    created_at: '',
    updated_at: '',
    archived: false,
    ...over,
  }) as DatasetDetail

const usage = (over: Partial<DatasetUsage> = {}): DatasetUsage =>
  ({
    dataset_id: 'ds1',
    reference_count: 1,
    referenced_by_projects: ['p1'],
    referenced_by_project_names: ['销售项目'],
    has_versions: true,
    version_count: 2,
    ready_version_count: 2,
    has_import_jobs: true,
    import_job_count: 2,
    ...over,
  }) as DatasetUsage

const model = (over: Record<string, unknown> = {}) =>
  ({
    id: 'm1',
    dataset_id: 'ds1',
    name: '宽表',
    definition: { kind: 'sql', sql: 'select * from v1', output: null },
    source_version_ids: ['v1'],
    source_aliases: ['orders'],
    produced_version_id: 'v1',
    last_run: { status: 'succeeded', error: null, at: '2026-11-20 10:00:00' },
    created_at: '',
    updated_at: '',
    ...over,
  }) as never

const job = (status: string) =>
  ({
    id: 'job1',
    dataset_id: 'ds1',
    version_id: 'v2',
    source_kind: 'derived',
    status,
    progress: 100,
    current_step: null,
    rows_processed: 42,
    total_rows: null,
    error_code: null,
    error_message: null,
    created_at: '',
    started_at: null,
    finished_at: null,
    cancelled_at: null,
  }) as never

const execute = <T>(tool: { execute: (...a: never[]) => Promise<unknown> }, args: unknown) =>
  tool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: T
  }>

beforeEach(() => {
  vi.clearAllMocks()
  queryClient.clear()
})

describe('get_dataset_model', () => {
  it('普通导入的数据集：如实说没有定义', async () => {
    vi.mocked(modelApi.listForDataset).mockResolvedValue([])
    const { details, content } = await execute<DatasetModelView>(getDatasetModelTool, {
      dataset_id: 'ds1',
    })
    expect(details.current).toBeNull()
    expect(content[0]!.text).toContain('没有加工定义')
  })

  it('派生数据集：SQL / 来源别名 / 上次运行一起给', async () => {
    vi.mocked(modelApi.listForDataset).mockResolvedValue([model()])
    const { details } = await execute<DatasetModelView>(getDatasetModelTool, { dataset_id: 'ds1' })
    expect(details.current).toMatchObject({
      id: 'm1',
      sql: 'select * from v1',
      sources: [{ version_id: 'v1', alias: 'orders' }],
      last_run: { status: 'succeeded' },
    })
  })
})

describe('update_dataset_model', () => {
  it('只保存定义，不自动刷新（提示还要 refresh）', async () => {
    vi.mocked(modelApi.listForDataset).mockResolvedValue([model()])
    vi.mocked(modelApi.save).mockResolvedValue(model({ name: '新定义' }))
    const { details, content } = await execute<DatasetModelUpdateResult>(updateDatasetModelTool, {
      dataset_id: 'ds1',
      sql: 'select 1 as a',
      name: '新定义',
    })
    expect(modelApi.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'm1',
        dataset_id: 'ds1',
        name: '新定义',
        definition: expect.objectContaining({ kind: 'sql', sql: 'select 1 as a' }),
        source_version_ids: ['v1'],
        source_aliases: ['orders'],
      }),
    )
    expect(details.model_id).toBe('m1')
    expect(content[0]!.text).toContain('refresh_dataset')
  })

  it('没有定义的数据集拒绝改（普通导入）', async () => {
    vi.mocked(modelApi.listForDataset).mockResolvedValue([])
    await expect(
      execute<DatasetModelUpdateResult>(updateDatasetModelTool, {
        dataset_id: 'ds1',
        sql: 'select 1',
      }),
    ).rejects.toThrow(/没有加工定义/)
    expect(modelApi.save).not.toHaveBeenCalled()
  })
})

describe('refresh_dataset', () => {
  it('派生数据集：重跑定义 → 等终态 → 新版本 ready', async () => {
    vi.mocked(datasetApi.get).mockResolvedValue(detail())
    vi.mocked(modelApi.listForDataset).mockResolvedValue([model()])
    vi.mocked(modelApi.run).mockResolvedValue({ job: job('running'), version_id: 'v2' } as never)
    vi.mocked(importJobApi.get).mockResolvedValue(job('completed'))

    const { details } = await execute<DatasetRefreshResult>(refreshDatasetTool, {
      dataset_id: 'ds1',
    })
    expect(modelApi.run).toHaveBeenCalledWith('m1')
    expect(details).toMatchObject({ kind: 'derived', version_id: 'v2', ready: true })
    expect(details.note).toContain('已刷新')
  })

  it('文件数据集：按来源文件 + 导入配置重新导入', async () => {
    vi.mocked(datasetApi.get).mockResolvedValue(detail({ source_kind: 'file' }))
    vi.mocked(datasetApi.getSourceDetail).mockResolvedValue({
      file_path: '/tmp/orders.xlsx',
    } as never)
    vi.mocked(fileIngestApi.getImportConfig).mockResolvedValue({
      sheet_name: 'Sheet1',
      header_row: 1,
      data_start_row: 2,
      fields: [],
    })
    vi.mocked(datasetApi.createVersion).mockResolvedValue({ id: 'v2' } as never)
    vi.mocked(fileIngestApi.startFileImport).mockResolvedValue(job('running'))
    vi.mocked(importJobApi.get).mockResolvedValue(job('completed'))

    const { details } = await execute<DatasetRefreshResult>(refreshDatasetTool, {
      dataset_id: 'ds1',
    })
    expect(fileIngestApi.startFileImport).toHaveBeenCalledWith(
      'ds1',
      'v2',
      '/tmp/orders.xlsx',
      expect.objectContaining({ sheet_name: 'Sheet1' }),
    )
    expect(details.kind).toBe('file')
    expect(details.ready).toBe(true)
  })

  it('粘贴 / MCP 来源没有可重放的东西：明确拒绝', async () => {
    vi.mocked(datasetApi.get).mockResolvedValue(detail({ source_kind: 'manual' }))
    await expect(
      execute<DatasetRefreshResult>(refreshDatasetTool, { dataset_id: 'ds1' }),
    ).rejects.toThrow(/没有可重放的来源/)
  })

  it('文件来源的路径找不到：如实说，不硬导', async () => {
    vi.mocked(datasetApi.get).mockResolvedValue(detail({ source_kind: 'file' }))
    vi.mocked(datasetApi.getSourceDetail).mockResolvedValue({ file_path: null } as never)
    await expect(
      execute<DatasetRefreshResult>(refreshDatasetTool, { dataset_id: 'ds1' }),
    ).rejects.toThrow(/找不到.*文件路径/)
  })
})

describe('delete_dataset', () => {
  it('删除前查引用，结果里带版本数与项目数', async () => {
    vi.mocked(datasetApi.get).mockResolvedValue(detail())
    vi.mocked(datasetApi.usage).mockResolvedValue(usage())
    vi.mocked(datasetApi.remove).mockResolvedValue(usage())

    const { details } = await execute<DatasetDeleteResult>(deleteDatasetTool, { dataset_id: 'ds1' })
    expect(datasetApi.remove).toHaveBeenCalledWith('ds1')
    expect(details).toMatchObject({ deleted: true, references: 1, versions: 2 })
  })
})
