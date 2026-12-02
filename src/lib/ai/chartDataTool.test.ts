/**
 * 图表取数自检工具（2026-11-20）的契约。
 *
 * 钉住三件事：
 * ① 已有图表：按页面上的配置跑计划，给回行数 / 列 / 前几行；
 * ② 干跑：给数据集与通道就能先看数据（不写画布），字段照样对着可见字段校验；
 * ③ 计划没通过 / 0 行都如实说，不把空结果说成"图能用"。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { AnalysisProps, PageLayout, PageNode, PageSettings } from '../pageLayoutApi'
import { registerPageBridge } from '../bridges'
import { resetPageBridge } from '../bridges.testkit'
import { queryClient } from '../queryClient'
import { defaultProps } from '../pageEditor/nodes'
import type { DatasetField } from '../datasetApi'
import { previewChartDataTool, type ChartDataView } from './chartDataTool'

vi.mock('../datasetApi', () => ({
  datasetApi: { get: vi.fn(), listVersions: vi.fn(), listVersionFields: vi.fn() },
}))
vi.mock('../chartApi', () => ({ chartApi: { run: vi.fn() } }))

import { datasetApi } from '../datasetApi'
import { chartApi } from '../chartApi'

const page = {
  background: 'white',
  width: 1200,
  height: 800,
  layout: 'free',
  gridVisible: true,
  gridStyle: 'dots',
  gridSize: 8,
  snap: true,
  guides: true,
  rulers: false,
  columns: 12,
  margin: 0,
  marginTop: 0,
  marginRight: 0,
  marginBottom: 0,
  marginLeft: 0,
  userGuides: [],
} as unknown as PageSettings

const field = (name: string, dtype: string): DatasetField =>
  ({ id: `f-${name}`, version_id: 'v1', name, dtype, visible: true, ordinal: 0 }) as DatasetField

const chartProps = (over: Partial<AnalysisProps> = {}): AnalysisProps => ({
  ...(defaultProps('analysis', undefined, 'bar') as unknown as AnalysisProps),
  dataset_id: 'ds1',
  version_id: null,
  rows: ['大区'],
  values: [{ field: '金额', agg: 'sum' }],
  ...over,
})

const node = (): PageNode => ({
  id: 'c1',
  kind: 'analysis',
  props: chartProps() as unknown as PageNode['props'],
  name: '图表1',
  x: 0,
  y: 0,
  w: 600,
  h: 340,
  hidden: false,
  locked: false,
  group_id: null,
  fill: null,
})

const layout = (nodes: PageNode[]): PageLayout =>
  ({
    page: { ...page, id: 'pg1', project_id: 'p1', name: '页', created_at: '', updated_at: '' },
    nodes,
  }) as PageLayout

const runData = {
  version_id: 'v1',
  columns: [
    { name: '大区', dtype: 'string', kind: 'dimension' as const },
    { name: 'sum_金额', dtype: 'decimal', kind: { measure: 'sum' as const } },
  ],
  rows: [
    ['华东', 120],
    ['华南', 80],
  ],
  run: { status: 'succeeded' as const, row_count: 2, elapsed_ms: 12, limit: 5000 },
  quality: [],
}

const execute = (args: unknown) =>
  previewChartDataTool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: ChartDataView
  }>

beforeEach(() => {
  resetPageBridge()
  queryClient.clear()
  vi.clearAllMocks()
  vi.mocked(datasetApi.get).mockResolvedValue({
    id: 'ds1',
    name: '订单',
    source_kind: 'file',
    latest_version_id: 'v1',
    latest_version_num: 1,
    latest_status: 'ready',
    latest_row_count: 2,
    created_at: '',
    updated_at: '',
    archived: false,
  })
  vi.mocked(datasetApi.listVersions).mockResolvedValue([
    {
      id: 'v1',
      dataset_id: 'ds1',
      version_num: 1,
      status: 'ready',
      row_count: 2,
      file_path: null,
      error_message: null,
      created_at: '',
      ready_at: null,
    },
  ])
  vi.mocked(datasetApi.listVersionFields).mockResolvedValue([
    field('大区', 'string'),
    field('金额', 'decimal'),
  ])
  vi.mocked(chartApi.run).mockResolvedValue({ data: runData, issues: [] })
})

describe('preview_chart_data', () => {
  it('已有图表：按页面上的配置跑，给回行数 / 列 / 前几行', async () => {
    registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => layout([node()]),
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate: () => {},
    })

    const { details, content } = await execute({ node_id: 'c1' })
    expect(chartApi.run).toHaveBeenCalledTimes(1)
    const plan = vi.mocked(chartApi.run).mock.calls[0]![0]
    expect(plan.version_id).toBe('v1')
    expect(plan.dimensions).toEqual(['大区'])
    expect(plan.measures).toEqual([{ field: '金额', agg: 'sum', alias: null }])
    expect(details.source).toBe('node')
    expect(details.row_count).toBe(2)
    expect(details.rows).toEqual([
      ['华东', '120'],
      ['华南', '80'],
    ])
    expect(details.columns.map((c) => c.kind)).toEqual(['dimension', 'measure:sum'])
    expect(content[0]!.text).toContain('取到 2 行')
  })

  it('干跑：给数据集与通道就能先看数据（不要求页面开着）', async () => {
    const { details } = await execute({
      dataset_id: 'ds1',
      rows: ['大区'],
      values: [{ field: '金额' }],
    })
    expect(details.source).toBe('spec')
    expect(details.node_id).toBeNull()
    expect(chartApi.run).toHaveBeenCalledTimes(1)
    expect(details.row_count).toBe(2)
  })

  it('干跑也对着可见字段校验：编的列名被拒，不跑查询', async () => {
    await expect(
      execute({ dataset_id: 'ds1', rows: ['不存在'], values: [{ field: '金额' }] }),
    ).rejects.toThrow(/不在这版数据集里/)
    expect(chartApi.run).not.toHaveBeenCalled()
  })

  it('计划没通过：把 issues 交回去，不假装有数据', async () => {
    vi.mocked(chartApi.run).mockResolvedValue({
      data: null,
      issues: [{ target: 'measures[0]', code: 'not_aggregatable', message: '文本列不能求和' }],
    })
    const { details, content } = await execute({
      dataset_id: 'ds1',
      rows: ['大区'],
      values: [{ field: '金额' }],
    })
    expect(details.row_count).toBe(0)
    expect(details.issues).toEqual([
      { target: 'measures[0]', code: 'not_aggregatable', message: '文本列不能求和' },
    ])
    expect(content[0]!.text).toContain('计划有问题')
  })

  it('0 行：说出"检查筛选 / 维度 / 版本"，不是一句"成功"', async () => {
    vi.mocked(chartApi.run).mockResolvedValue({
      data: { ...runData, rows: [], run: { ...runData.run, row_count: 0 } },
      issues: [],
    })
    const { details } = await execute({
      dataset_id: 'ds1',
      rows: ['大区'],
      values: [{ field: '金额' }],
    })
    expect(details.row_count).toBe(0)
    expect(details.note).toContain('0 行')
  })

  it('node_id 与干跑参数不能一起给（两件事会打架）', async () => {
    registerPageBridge({
      pageId: 'pg1',
      projectId: 'p1',
      getLayout: () => layout([node()]),
      getSelection: () => [],
      getAlignTarget: () => 'canvas',
      applyNodes: () => {},
      setPreview: () => {},
      locate: () => {},
    })
    await expect(execute({ node_id: 'c1', dataset_id: 'ds1' })).rejects.toThrow(/不要一起给/)
  })
})
