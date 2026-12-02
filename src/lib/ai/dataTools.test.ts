/**
 * 数据面工具（P7 · 工具面第一刀）的契约。
 *
 * 钉住的是"读得对、压得住、说得清"：
 * ① 列表/版本先过滤再截断，超了用 omitted 如实说；
 * ② 预览的单元格一定被折叠/截断，null 不变成 "null"，对象不炸；
 * ③ SQL 结果只给模型看上限以内的行，invalid（没通过校验）不是"0 行"；
 * ④ 来源与别名在本地就校验完，不把半截 SQL 送到后端。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { TSchema } from 'typebox'
import {
  MAX_LISTED_DATASETS,
  MAX_LISTED_VERSIONS,
  MAX_PREVIEW_ROWS,
  MAX_SQL_LIMIT,
  MAX_SQL_ROWS,
  formatCell,
  summarizeDatasets,
  summarizePreview,
  summarizeSqlRun,
  validateSources,
  type RowsPreviewView,
  type SqlResultView,
} from './dataSummaries'
import {
  listDatasetsTool,
  getDatasetTool,
  previewDatasetRowsTool,
  runReadonlySqlTool,
} from './dataTools'
import type { EidonTool } from './tools'
import type { DatasetDetail, DatasetSummary, DatasetVersion } from '../datasetApi'
import type { DataPreview } from '../fileIngestApi'
import type { AnalysisRun } from '../queryPlan'

vi.mock('../datasetApi', () => ({
  datasetApi: { listAll: vi.fn(), get: vi.fn(), listVersions: vi.fn() },
}))
vi.mock('../fileIngestApi', () => ({
  fileIngestApi: { previewVersionData: vi.fn() },
}))
vi.mock('../sqlApi', () => ({ sqlApi: { run: vi.fn() } }))

import { datasetApi } from '../datasetApi'
import { fileIngestApi } from '../fileIngestApi'
import { sqlApi } from '../sqlApi'

const summary = (over: Partial<DatasetSummary> = {}): DatasetSummary => ({
  id: 'ds1',
  name: '订单',
  source_kind: 'file',
  latest_version_id: 'v1',
  latest_version_num: 1,
  latest_status: 'ready',
  import_status: 'completed',
  latest_row_count: 1200,
  field_count: 8,
  updated_at: '2026-11-01',
  reference_count: 1,
  referenced_by_project_names: ['销售项目'],
  ...over,
})

const detail = (over: Partial<DatasetDetail> = {}): DatasetDetail => ({
  id: 'ds1',
  name: '订单',
  source_kind: 'file',
  latest_version_id: 'v1',
  latest_version_num: 1,
  latest_status: 'ready',
  latest_row_count: 1200,
  created_at: '2026-10-01',
  updated_at: '2026-11-01',
  archived: false,
  ...over,
})

const version = (n: number, over: Partial<DatasetVersion> = {}): DatasetVersion => ({
  id: `v${n}`,
  dataset_id: 'ds1',
  version_num: n,
  status: 'ready',
  row_count: 100 * n,
  file_path: null,
  error_message: null,
  created_at: `2026-11-0${n}`,
  ready_at: null,
  ...over,
})

async function run<T>(tool: EidonTool<TSchema, T>, args: unknown): Promise<T> {
  const result = (await (
    tool.execute as unknown as (id: string, p: unknown) => Promise<{ details: T }>
  )('call_1', args)) as { details: T }
  return result.details
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('summarizeDatasets', () => {
  it('按名字过滤，并且**先过滤后截断**（搜到的不会被 omitted 吃掉）', () => {
    const all = [
      ...Array.from({ length: MAX_LISTED_DATASETS + 5 }, (_, i) =>
        summary({ id: `x${i}`, name: `表 ${i}` }),
      ),
      summary({ id: 'hit', name: '订单明细' }),
    ]
    const view = summarizeDatasets(all, '订单')
    expect(view.total).toBe(1)
    expect(view.omitted).toBe(0)
    expect(view.datasets[0].name).toBe('订单明细')
  })

  it('超上限时如实说略过了多少', () => {
    const all = Array.from({ length: MAX_LISTED_DATASETS + 3 }, (_, i) =>
      summary({ id: `x${i}`, name: `表 ${i}` }),
    )
    const view = summarizeDatasets(all)
    expect(view.datasets).toHaveLength(MAX_LISTED_DATASETS)
    expect(view.total).toBe(MAX_LISTED_DATASETS + 3)
    expect(view.omitted).toBe(3)
  })
})

describe('list_datasets', () => {
  it('只读：拉工作区数据集（不含归档）并给出摘要', async () => {
    vi.mocked(datasetApi.listAll).mockResolvedValue([summary()])
    const view = await run(listDatasetsTool, { query: '订单' })
    expect(datasetApi.listAll).toHaveBeenCalledWith(false)
    expect(view).toMatchObject({ total: 1, omitted: 0 })
    expect(view.datasets[0]).toMatchObject({ id: 'ds1', row_count: 1200, projects: ['销售项目'] })
  })
})

describe('get_dataset', () => {
  it('详情 + 版本清单一起给，版本多了截断并标 omitted', async () => {
    vi.mocked(datasetApi.get).mockResolvedValue(detail())
    vi.mocked(datasetApi.listVersions).mockResolvedValue(
      Array.from({ length: MAX_LISTED_VERSIONS + 2 }, (_, i) => version(i + 1)),
    )
    const view = await run(getDatasetTool, { dataset_id: 'ds1' })
    expect(view.version_count).toBe(MAX_LISTED_VERSIONS + 2)
    expect(view.versions).toHaveLength(MAX_LISTED_VERSIONS)
    expect(view.omitted).toBe(2)
  })
})

describe('preview_dataset_rows', () => {
  it('单元格：null 留空、超长截断、对象转 JSON', () => {
    expect(formatCell(null)).toBe('')
    expect(formatCell('a\n b')).toBe('a b')
    expect(formatCell('x'.repeat(300))).toHaveLength(121)
    expect(formatCell({ a: 1 })).toBe('{"a":1}')
  })

  it('只取上限行数，单元格按列名对齐', async () => {
    const preview: DataPreview = {
      fields: [
        { name: 'id', dtype: 'integer' },
        { name: 'note', dtype: 'string' },
      ] as never,
      rows: [
        { id: 1, note: 'x'.repeat(300) },
        { id: 2, note: null },
      ],
      total_rows: 10,
    }
    vi.mocked(fileIngestApi.previewVersionData).mockResolvedValue(preview)

    const view = await run<RowsPreviewView>(previewDatasetRowsTool, {
      version_id: 'v1',
      limit: 999,
      offset: 0,
    })
    expect(fileIngestApi.previewVersionData).toHaveBeenCalledWith('v1', {
      limit: MAX_PREVIEW_ROWS,
      offset: 0,
    })
    expect(view.rows).toEqual([
      ['1', `${'x'.repeat(300).slice(0, 120)}…`],
      ['2', ''],
    ])
    expect(view.truncated).toBe(true)
  })

  it('正好取到末尾时不算截断', () => {
    const view = summarizePreview(
      'v1',
      {
        fields: [{ name: 'id', dtype: 'integer' }] as never,
        rows: [{ id: 1 }, { id: 2 }],
        total_rows: 2,
      },
      0,
    )
    expect(view.truncated).toBe(false)
  })
})

describe('run_readonly_sql', () => {
  it('别名：全给或全不给；不许重复、不许非法字符', () => {
    expect(validateSources([{ version_id: 'v1' }]).aliases).toBeUndefined()
    expect(() => validateSources([{ version_id: 'v1', alias: 'a' }, { version_id: 'v2' }])).toThrow(
      /要么每个来源都给别名/,
    )
    expect(() =>
      validateSources([
        { version_id: 'v1', alias: 'a' },
        { version_id: 'v2', alias: 'a' },
      ]),
    ).toThrow(/不能重复/)
    expect(() => validateSources([{ version_id: 'v1', alias: '1bad' }])).toThrow(/不合法/)
    expect(() => validateSources([{ version_id: 'v1' }, { version_id: 'v1' }])).toThrow(/重复/)
  })

  it('把版本、别名与上限交给后端，并压到工具上限', async () => {
    vi.mocked(sqlApi.run).mockResolvedValue({
      data: {
        version_id: 'v1',
        columns: [{ name: 'n', dtype: 'integer', kind: 'dimension' }],
        rows: [[1]],
        run: { status: 'succeeded', row_count: 1, elapsed_ms: 12, limit: MAX_SQL_LIMIT },
        quality: [],
      },
      issues: [],
    })

    const view = await run<SqlResultView>(runReadonlySqlTool, {
      sources: [{ version_id: 'v1', alias: 'orders' }],
      sql: 'select count(*) as n from orders',
      limit: 9999,
    })

    expect(sqlApi.run).toHaveBeenCalledWith(
      ['v1'],
      'select count(*) as n from orders',
      MAX_SQL_LIMIT,
      ['orders'],
    )
    expect(view.status).toBe('succeeded')
    expect(view.row_count).toBe(1)
  })

  it('校验没过（data 为空）时 status=invalid，而不是"查到 0 行"', async () => {
    vi.mocked(sqlApi.run).mockResolvedValue({
      data: null,
      issues: [{ target: 'sql', code: 'not_defined', message: '表不存在：orders' }],
    })
    const view = await run<SqlResultView>(runReadonlySqlTool, {
      sources: [{ version_id: 'v1' }],
      sql: 'select * from orders',
    })
    expect(view.status).toBe('invalid')
    expect(view.issues[0].message).toContain('表不存在')
    expect(view.rows).toEqual([])
  })

  it('结果行数超过给模型的上限时只留前 N 行并标 truncated', () => {
    const data: AnalysisRun = {
      data: {
        version_id: 'v1',
        columns: [{ name: 'n', dtype: 'integer', kind: 'dimension' }],
        rows: Array.from({ length: MAX_SQL_ROWS + 20 }, (_, i) => [i]),
        run: { status: 'succeeded', row_count: MAX_SQL_ROWS + 20, elapsed_ms: 5, limit: 500 },
        quality: [{ code: 'row_limit', message: '结果已截断' }],
      },
      issues: [],
    }
    const view = summarizeSqlRun(data)
    expect(view.returned_rows).toBe(MAX_SQL_ROWS)
    expect(view.truncated).toBe(true)
    expect(view.quality).toEqual(['结果已截断'])
  })
})

describe('工具表', () => {
  it('四个工具都声明为只读（auto），不会进确认通道', () => {
    for (const tool of [
      listDatasetsTool,
      getDatasetTool,
      previewDatasetRowsTool,
      runReadonlySqlTool,
    ]) {
      expect(tool.permission, tool.name).toBe('auto')
      expect(tool.parameters, tool.name).toBeDefined()
    }
  })
})
