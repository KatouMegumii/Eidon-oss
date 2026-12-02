/**
 * 图表工具（2026-11-20）的契约。
 *
 * 钉住四件事：
 * ① 补丁解析是**白名单**：不认识的键 / 越界的样式值在进画布之前就被拒；
 * ② 校验对着这一版数据集的**可见字段**：编出来的列名不会变成一张报红的图；
 * ③ 写入口只有画布桥：没开页面就如实失败，开着一律走 `applyNodes`（同一条撤销栈）；
 * ④ 读 / 建 / 改三枚工具都能给出"这句人话"（确认卡与结果都靠它）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { AnalysisProps, PageLayout, PageNode, PageSettings } from '../pageLayoutApi'
import { DEFAULT_CHART_STYLE } from '../chartProps'
import { registerPageBridge } from '../bridges'
import { resetPageBridge } from '../bridges.testkit'
import { queryClient } from '../queryClient'
import { defaultProps } from '../pageEditor/nodes'
import type { DatasetField } from '../datasetApi'
import {
  createChartTool,
  getChartTool,
  updateChartTool,
  type CreateChartResult,
  type UpdateChartResult,
} from './chartTools'
import { applyChartPatch, parseChartPatch } from './chartSpecOps'
import { normalizeChartSpec } from './chartValidate'
import type { ChartConfigView } from './chartDescribe'

vi.mock('../datasetApi', () => ({
  datasetApi: {
    get: vi.fn(),
    listVersions: vi.fn(),
    listVersionFields: vi.fn(),
  },
}))

import { datasetApi } from '../datasetApi'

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

const field = (name: string, dtype: string, visible = true): DatasetField =>
  ({ id: `f-${name}`, version_id: 'v1', name, dtype, visible, ordinal: 0 }) as DatasetField

const chartProps = (over: Partial<AnalysisProps> = {}): AnalysisProps => ({
  ...(defaultProps('analysis', undefined, 'bar') as unknown as AnalysisProps),
  dataset_id: 'ds1',
  version_id: null,
  rows: ['大区'],
  cols: [],
  values: [{ field: '金额', agg: 'sum' }],
  ...over,
})

const chartNode = (over: Partial<PageNode> = {}): PageNode => ({
  id: 'c1',
  kind: 'analysis',
  props: chartProps() as unknown as PageNode['props'],
  name: '图表1',
  x: 40,
  y: 40,
  w: 600,
  h: 340,
  hidden: false,
  locked: false,
  group_id: null,
  fill: null,
  ...over,
})

const layout = (nodes: PageNode[]): PageLayout =>
  ({
    page: {
      ...page,
      id: 'pg1',
      project_id: 'p1',
      name: '月度看板',
      created_at: '',
      updated_at: '',
    },
    nodes,
  }) as PageLayout

function withBridge(over: Partial<Parameters<typeof registerPageBridge>[0]> = {}) {
  const handle = {
    pageId: 'pg1',
    projectId: 'p1',
    getLayout: () => layout([chartNode()]),
    getSelection: () => [] as string[],
    getAlignTarget: (): 'selection' | 'canvas' => 'canvas',
    applyNodes: () => {},
    setPreview: () => {},
    locate: () => {},
    ...over,
  }
  registerPageBridge(handle)
  return handle
}

const execute = <T>(tool: { execute: (...a: never[]) => Promise<unknown> }, args: unknown) =>
  tool.execute('call-1' as never, args as never) as Promise<{
    content: { text: string }[]
    details: T
  }>

beforeEach(() => {
  resetPageBridge()
  queryClient.clear()
  vi.mocked(datasetApi.get).mockResolvedValue({
    id: 'ds1',
    name: '订单',
    source_kind: 'file',
    latest_version_id: 'v1',
    latest_version_num: 1,
    latest_status: 'ready',
    latest_row_count: 100,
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
      row_count: 100,
      file_path: null,
      error_message: null,
      created_at: '',
      ready_at: null,
    },
  ])
  vi.mocked(datasetApi.listVersionFields).mockResolvedValue([
    field('大区', 'string'),
    field('渠道', 'string'),
    field('金额', 'decimal'),
    field('毛利', 'decimal'),
    field('隐藏列', 'string', false),
  ])
})

describe('parseChartPatch —— 白名单，不猜', () => {
  it('不认识的键直接拒（不静默丢掉）', () => {
    expect(() => parseChartPatch({ rows: ['大区'], bogus: 1 })).toThrow(/不认识的图表参数「bogus」/)
  })

  it('样式键必须是 ChartStyle 里真的有的', () => {
    expect(() => parseChartPatch({ style: { nope: 1 } })).toThrow(/不认识的样式项「nope」/)
  })

  it('样式值要过枚举与范围（与后端同一套）', () => {
    expect(() => parseChartPatch({ style: { palette: 'red' } })).toThrow(/blue \/ teal \/ mono/)
    expect(() => parseChartPatch({ style: { bar_width: 500 } })).toThrow(/20–100/)
    expect(() => parseChartPatch({ style: { title_text: 'x'.repeat(81) } })).toThrow(/最多 80 个字/)
    expect(() => parseChartPatch({ style: { y_min: null } })).not.toThrow()
  })

  it('筛选没填完就拒（半条筛选在界面上可以留着，在工具里不行）', () => {
    expect(() => parseChartPatch({ filters: [{ field: '渠道', op: 'eq' }] })).toThrow(/还没填取值/)
    expect(() => parseChartPatch({ filters: [{ field: '大区', op: 'in', values: [] }] })).toThrow(
      /至少一个候选值/,
    )
    expect(() =>
      parseChartPatch({ filters: [{ field: '大区', op: 'in', values: ['华东'] }] }),
    ).not.toThrow()
  })

  it('个位数 / 通道上限也挡住了', () => {
    expect(() => parseChartPatch({ topn_n: 0 })).toThrow(/1–1000/)
    expect(() => parseChartPatch({ rows: Array.from({ length: 7 }, (_, i) => `f${i}`) })).toThrow(
      /最多 6 个/,
    )
  })
})

describe('applyChartPatch —— 通道整份替换、样式补齐', () => {
  it('写了通道就只留数组，并把旧键清空（否则下次读又退回旧值）', () => {
    const current = chartProps({ x: '大区', split: null, limit: 10 })
    const next = applyChartPatch(current, {
      rows: ['渠道'],
      cols: [],
      values: [{ field: '毛利', agg: 'avg' }],
    })
    expect(next.rows).toEqual(['渠道'])
    expect(next.values).toEqual([{ field: '毛利', agg: 'avg' }])
    expect(next.x).toBeNull()
    expect(next.y).toBeNull()
    expect(next.split).toBeNull()
    expect(next.limit).toBeNull()
  })

  it('样式是补丁：没写的键保持原值，写了的键改掉', () => {
    const current = chartProps({ style: { ...DEFAULT_CHART_STYLE, palette: 'teal' } })
    const next = applyChartPatch(current, { style: { legend: true } })
    expect(next.style.palette).toBe('teal')
    expect(next.style.legend).toBe(true)
    expect(Object.keys(next.style).sort()).toEqual(Object.keys(DEFAULT_CHART_STYLE).sort())
  })
})

describe('normalizeChartSpec —— 字段名与聚合都对得上数据', () => {
  const fields = [
    { name: '大区', dtype: 'string' },
    { name: '金额', dtype: 'decimal' },
  ]

  it('缺行维度 / 缺指标就拒（后端算不出来）', () => {
    expect(() => normalizeChartSpec(chartProps({ rows: [] }), fields)).toThrow(/行维度/)
    expect(() => normalizeChartSpec(chartProps({ values: [] }), fields)).toThrow(/指标/)
  })

  it('编出来的字段名被拒，并且说清是哪一个', () => {
    expect(() => normalizeChartSpec(chartProps({ rows: ['不存在的列'] }), fields)).toThrow(
      /「不存在的列」不在这版数据集里/,
    )
  })

  it('文本列不能 sum：拒；缺省聚合按数值 / 非数值补对', () => {
    expect(() =>
      normalizeChartSpec(chartProps({ values: [{ field: '大区', agg: 'sum' }] }), fields),
    ).toThrow(/不能做 sum/)
    const next = normalizeChartSpec(
      chartProps({
        values: [
          { field: '大区', agg: null },
          { field: '金额', agg: null },
        ],
      }),
      fields,
    )
    expect(next.values).toEqual([
      { field: '大区', agg: 'count' },
      { field: '金额', agg: 'sum' },
    ])
  })

  it('Top N 的排序指标必须在 values 里、分组维度必须在行里', () => {
    expect(() =>
      normalizeChartSpec(
        chartProps({
          topn: true,
          topn_by: { field: '金额', agg: 'avg' },
          values: [{ field: '金额', agg: 'sum' }],
        }),
        fields,
      ),
    ).toThrow(/不在指标里/)
    expect(() =>
      normalizeChartSpec(chartProps({ topn: true, topn_group: '渠道' }), fields),
    ).toThrow(/不在行维度里/)
  })

  it('计算字段重名 / 引用了不存在的字段都拒', () => {
    expect(() =>
      normalizeChartSpec(
        chartProps({
          calc: [{ name: '金额', field: '金额', agg: 'sum', partition_by: [] }],
        }),
        fields,
      ),
    ).toThrow(/重名/)
    expect(() =>
      normalizeChartSpec(
        chartProps({ calc: [{ name: '总额', field: '不存在', agg: 'sum', partition_by: [] }] }),
        fields,
      ),
    ).toThrow(/不在这版数据集里/)
  })
})

describe('get_chart —— 读完整配置（含样式）', () => {
  it('没有打开的页面时如实失败', async () => {
    await expect(execute<ChartConfigView>(getChartTool, {})).rejects.toThrow(/没有打开的页面/)
  })

  it('默认读选中的那枚图表，样式给全', async () => {
    withBridge({ getSelection: () => ['c1'] })
    const { details } = await execute<ChartConfigView>(getChartTool, {})
    expect(details.node_id).toBe('c1')
    expect(details.mark).toBe('bar')
    expect(details.rows).toEqual(['大区'])
    expect(details.values).toEqual([{ field: '金额', agg: 'sum' }])
    expect(details.style).toHaveProperty('palette')
    expect(Object.keys(details.style).sort()).toEqual(Object.keys(DEFAULT_CHART_STYLE).sort())
  })

  it('页面上没有图表就如实说', async () => {
    withBridge({ getLayout: () => layout([]) })
    await expect(execute<ChartConfigView>(getChartTool, {})).rejects.toThrow(/没有图表/)
  })
})

describe('create_chart —— 校验过才落到画布上', () => {
  it('正常新建：节点绑好数据集，通道按字段校验', async () => {
    const applyNodes = vi.fn()
    withBridge({ getLayout: () => layout([]), applyNodes })

    const { details, content } = await execute<CreateChartResult>(createChartTool, {
      dataset_id: 'ds1',
      mark: 'line',
      rows: ['大区'],
      cols: ['渠道'],
      values: [{ field: '金额' }],
      name: '月度趋势',
      style: { title_text: '月度趋势', legend: true },
    })

    expect(applyNodes).toHaveBeenCalledTimes(1)
    const written = applyNodes.mock.calls[0][0] as PageNode[]
    expect(written).toHaveLength(1)
    const node = written[0]!
    expect(node.kind).toBe('analysis')
    expect(node.name).toBe('月度趋势')
    const props = node.props as unknown as AnalysisProps
    expect(props.dataset_id).toBe('ds1')
    expect(props.mark).toBe('line')
    expect(props.rows).toEqual(['大区'])
    expect(props.values).toEqual([{ field: '金额', agg: 'sum' }])
    expect(props.style.title_text).toBe('月度趋势')
    expect(props.style.legend).toBe(true)
    expect(details.version_id).toBe('v1')
    expect(details.node_id).toBe(node.id)
    // 文本里带 id：下一句 update_chart / apply_canvas_patch 不用再查一遍
    expect(content[0]!.text).toContain(details.node_id)
  })

  it('字段对不上：整件事被拒，桥一次都不被调用', async () => {
    const applyNodes = vi.fn()
    withBridge({ getLayout: () => layout([]), applyNodes })

    await expect(
      execute<CreateChartResult>(createChartTool, {
        dataset_id: 'ds1',
        rows: ['大区'],
        values: [{ field: '不存在的列' }],
      }),
    ).rejects.toThrow(/不存在的列/)
    expect(applyNodes).not.toHaveBeenCalled()
  })

  it('隐藏字段也不给画（下游看不见的列不能当通道）', async () => {
    withBridge({ getLayout: () => layout([]) })
    await expect(
      execute<CreateChartResult>(createChartTool, {
        dataset_id: 'ds1',
        rows: ['隐藏列'],
        values: [{ field: '金额' }],
      }),
    ).rejects.toThrow(/隐藏列/)
  })

  it('数据集还在导入：如实说，不假装能画', async () => {
    vi.mocked(datasetApi.listVersions).mockResolvedValue([
      {
        id: 'v1',
        dataset_id: 'ds1',
        version_num: 1,
        status: 'creating',
        row_count: null,
        file_path: null,
        error_message: null,
        created_at: '',
        ready_at: null,
      },
    ])
    withBridge({ getLayout: () => layout([]) })
    await expect(
      execute<CreateChartResult>(createChartTool, {
        dataset_id: 'ds1',
        rows: ['大区'],
        values: [{ field: '金额' }],
      }),
    ).rejects.toThrow(/还在 creating/)
  })
})

describe('update_chart —— 只改写出来的那几项', () => {
  it('改画法 + 标题：其余样式与通道保持不动', async () => {
    const applyNodes = vi.fn()
    withBridge({ applyNodes })

    const { details } = await execute<UpdateChartResult>(updateChartTool, {
      node_id: 'c1',
      mark: 'area',
      style: { title_text: '销售走势' },
    })

    const written = applyNodes.mock.calls[0][0] as PageNode[]
    const props = written[0]!.props as unknown as AnalysisProps
    expect(props.mark).toBe('area')
    expect(props.style.title_text).toBe('销售走势')
    expect(props.rows).toEqual(['大区'])
    expect(props.values).toEqual([{ field: '金额', agg: 'sum' }])
    expect(details.node_name).toBe('图表1')
    expect(details.changed).toContain('标题')
  })

  it('换数据集时没钉版本 → 回到跟随最新（旧版本 id 不属于新数据集）', async () => {
    const applyNodes = vi.fn()
    withBridge({ applyNodes })
    vi.mocked(datasetApi.get).mockResolvedValue({
      id: 'ds2',
      name: '新数据',
      source_kind: 'file',
      latest_version_id: 'v2',
      latest_version_num: 1,
      latest_status: 'ready',
      latest_row_count: 10,
      created_at: '',
      updated_at: '',
      archived: false,
    })
    vi.mocked(datasetApi.listVersions).mockResolvedValue([
      {
        id: 'v2',
        dataset_id: 'ds2',
        version_num: 1,
        status: 'ready',
        row_count: 10,
        file_path: null,
        error_message: null,
        created_at: '',
        ready_at: null,
      },
    ])

    await execute<UpdateChartResult>(updateChartTool, {
      node_id: 'c1',
      dataset_id: 'ds2',
      rows: ['大区'],
      values: [{ field: '金额' }],
    })

    const written = applyNodes.mock.calls[0][0] as PageNode[]
    const props = written[0]!.props as unknown as AnalysisProps
    expect(props.dataset_id).toBe('ds2')
    expect(props.version_id).toBeNull()
  })

  it('老页面只有 x / y 单通道：改样式也读得懂（折成数组写回）', async () => {
    const applyNodes = vi.fn()
    const legacy = chartProps({
      rows: null,
      cols: null,
      values: null,
      x: '大区',
      y: { field: '金额', agg: 'sum' },
      split: null,
    })
    withBridge({
      applyNodes,
      getLayout: () => layout([chartNode({ props: legacy as unknown as PageNode['props'] })]),
    })

    await execute<UpdateChartResult>(updateChartTool, { node_id: 'c1', style: { legend: true } })

    const written = applyNodes.mock.calls[0][0] as PageNode[]
    const props = written[0]!.props as unknown as AnalysisProps
    expect(props.rows).toEqual(['大区'])
    expect(props.values).toEqual([{ field: '金额', agg: 'sum' }])
    expect(props.style.legend).toBe(true)
    expect(props.x).toBeNull()
  })

  it('id 不对 / 不是图表：如实报错，桥不动', async () => {
    const applyNodes = vi.fn()
    withBridge({
      applyNodes,
      getLayout: () => layout([chartNode({ id: 't1', kind: 'text' })]),
    })
    await expect(
      execute<UpdateChartResult>(updateChartTool, { node_id: 'nope', mark: 'line' }),
    ).rejects.toThrow(/页面上没有 id 为 nope 的组件/)
    await expect(
      execute<UpdateChartResult>(updateChartTool, { node_id: 't1', mark: 'line' }),
    ).rejects.toThrow(/不是图表组件/)
    expect(applyNodes).not.toHaveBeenCalled()
  })
})
