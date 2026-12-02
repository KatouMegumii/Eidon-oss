/**
 * 图表**取数校验**工具（2026-11-20 续 agent 工具面）。
 *
 * 在这之前 agent 只能改图表配置，看不到这张图跑出来是什么 —— 通道选错、筛选把数据
 * 全过滤掉、聚合口径不对，都要等用户看到一张空图才发现。`preview_chart_data` 把
 * **取数结果**有界地给回模型：行数、前几行、列、质量问题与计划问题。
 *
 * 两种用法：
 * - `node_id`：跑页面上**已有**那枚图表的计划（改完图表后自检）；
 * - 直接给图表参数（dataset_id + rows + values…）：**不落库**的干跑，先看数据再决定要不要建。
 *
 * 只读（`auto`）：它复用 `run_chart_query`（只读 SQL、超时、行数上限都在后端）。
 */
import { Type } from 'typebox'
import { chartApi } from '../chartApi'
import { getPageBridge } from '../bridges'
import type { AnalysisProps, ChartMark } from '../pageLayoutApi'
import { toQueryPlan } from '../chartSpec'
import type { QueryColumn, QueryData } from '../queryPlan'
import type { EidonTool } from './tools'
import { formatCell } from './dataSummaries'
import { chartFields, findChartNode, patchOf } from './chartTarget'
import {
  applyChartPatch,
  MAX_CHART_CALC,
  MAX_CHART_COLS,
  MAX_CHART_FILTERS,
  MAX_CHART_ROWS,
  MAX_CHART_VALUES,
} from './chartSpecOps'
import { describeChart } from './chartDescribe'
import { normalizeChartSpec } from './chartValidate'
import { defaultProps, nodeLabel } from '../pageEditor/nodes'

/** 给模型看几行（图表是聚合结果，前 20 行足够判断形状对不对）。 */
export const MAX_CHART_DATA_ROWS = 20
export const MAX_CHART_DATA_COLUMNS = 40

const chartSpecFields = {
  dataset_id: Type.Optional(Type.String({ description: '数据集 id（干跑时必给）' })),
  version_id: Type.Optional(Type.String({ description: '钉住的版本 id；省略 = 跟随最新版本。' })),
  mark: Type.Optional(Type.String({ description: '画法：bar / line / area / pie / table' })),
  rows: Type.Optional(
    Type.Array(Type.String(), { description: `行维度（最多 ${MAX_CHART_ROWS} 个）` }),
  ),
  cols: Type.Optional(
    Type.Array(Type.String(), { description: `列维度（最多 ${MAX_CHART_COLS} 个）` }),
  ),
  values: Type.Optional(
    Type.Array(
      Type.Object({
        field: Type.String({ description: '字段名' }),
        agg: Type.Optional(
          Type.String({ description: '聚合：sum / avg / min / max / count / count_distinct' }),
        ),
      }),
      { description: `指标（最多 ${MAX_CHART_VALUES} 个）` },
    ),
  ),
  topn: Type.Optional(Type.Boolean({ description: '是否只取前 N 行' })),
  topn_n: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000, description: '取前几行' })),
  topn_by: Type.Optional(
    Type.Object(
      { field: Type.String(), agg: Type.Optional(Type.String()) },
      { description: '按哪个指标排序' },
    ),
  ),
  topn_group: Type.Optional(Type.String({ description: '按哪个行维度分组取前 N' })),
  topn_dir: Type.Optional(Type.String({ description: 'desc / asc' })),
  filters: Type.Optional(
    Type.Array(Type.Object({}, { additionalProperties: true }), {
      description: `筛选条件（最多 ${MAX_CHART_FILTERS} 条）`,
    }),
  ),
  calc: Type.Optional(
    Type.Array(Type.Object({}, { additionalProperties: true }), {
      description: `计算字段（最多 ${MAX_CHART_CALC} 个）`,
    }),
  ),
}

const params = Type.Object({
  node_id: Type.Optional(
    Type.String({ description: '页面上已有的图表 id；省略则按下面的参数干跑一份还没落库的配置。' }),
  ),
  ...chartSpecFields,
})

export interface ChartDataView {
  source: 'node' | 'spec'
  node_id: string | null
  summary: string
  dataset_id: string
  version_id: string
  /** 计划问题（空数组 = 计划通过）。 */
  issues: { target: string; code: string; message: string }[]
  row_count: number
  truncated: boolean
  elapsed_ms: number
  quality: string[]
  columns: { name: string; dtype: string; kind: string }[]
  /** 前 `MAX_CHART_DATA_ROWS` 行（按列顺序的字符串，每格截断）。 */
  rows: string[][]
  /** 给人看的一句结论（0 行 / 被截断 / 质量问题）。 */
  note: string
}

const columnKind = (c: QueryColumn): string =>
  c.kind === 'dimension' ? 'dimension' : `measure:${c.kind.measure}`

function summarizeRun(data: QueryData): {
  columns: ChartDataView['columns']
  rows: string[][]
  truncated: boolean
  quality: string[]
  note: string
} {
  const columns = data.columns.slice(0, MAX_CHART_DATA_COLUMNS).map((c) => ({
    name: c.name,
    dtype: c.dtype,
    kind: columnKind(c),
  }))
  const rows = data.rows
    .slice(0, MAX_CHART_DATA_ROWS)
    .map((row) => row.slice(0, MAX_CHART_DATA_COLUMNS).map(formatCell))
  const quality = data.quality.map((q) => q.message)
  const truncated = data.run.status === 'truncated' || data.rows.length > MAX_CHART_DATA_ROWS
  const notes: string[] = []
  if (data.run.status === 'truncated') notes.push('后端按行数上限截断过')
  if (data.rows.length > MAX_CHART_DATA_ROWS) notes.push(`只给前 ${MAX_CHART_DATA_ROWS} 行`)
  if (data.columns.length > MAX_CHART_DATA_COLUMNS) {
    notes.push(`列太多，只给前 ${MAX_CHART_DATA_COLUMNS} 列`)
  }
  if (data.run.status !== 'failed' && data.run.row_count === 0) {
    notes.push('0 行 —— 检查筛选条件、维度与数据集版本')
  }
  if (quality.length > 0) notes.push(`质量问题：${quality.join('；')}`)
  return { columns, rows, truncated, quality, note: notes.join(' · ') }
}

/** 干跑用：把参数当一次"还没落库的图表"来解析与校验。 */
function specFromArgs(args: Record<string, unknown>): AnalysisProps {
  const patch = patchOf(args, ['node_id'])
  if (!args['dataset_id']) throw new Error('干跑图表需要 dataset_id（或者给 node_id 跑已有的图）')
  const base = {
    ...(defaultProps(
      'analysis',
      undefined,
      (patch.mark ?? 'bar') as ChartMark,
    ) as unknown as AnalysisProps),
    dataset_id: String(args['dataset_id']),
    version_id: typeof args['version_id'] === 'string' ? args['version_id'] : null,
  }
  return applyChartPatch(base, patch)
}

export const previewChartDataTool: EidonTool<typeof params, ChartDataView> = {
  name: 'preview_chart_data',
  label: '预览图表数据',
  description:
    '跑一次图表的取数，把**结果**有界地给回来（行数 / 前 20 行 / 列 / 质量问题 / 计划问题）。' +
    '两种用法：给 `node_id` 跑页面上已有那枚图（改完图表后自检）；或者直接给 dataset_id + rows + values' +
    ' **干跑**一份还没建的配置（先看数据形状对不对，再决定要不要 create_chart）。' +
    '只读，不写画布。看结构用 get_dataset_profile，算数用 run_readonly_sql。',
  parameters: params,
  permission: 'auto',
  execute: async (_toolCallId, args) => {
    const raw = (args ?? {}) as Record<string, unknown>
    const hasSpec = ['dataset_id', 'rows', 'cols', 'values'].some((k) => raw[k] !== undefined)
    const nodeId = typeof raw['node_id'] === 'string' ? raw['node_id'] : ''

    let spec: AnalysisProps
    let source: 'node' | 'spec'
    let nodeName = ''
    if (nodeId) {
      if (hasSpec) throw new Error('要么给 node_id 跑已有的图，要么给图表参数干跑，不要一起给')
      const bridge = getPageBridge()
      if (!bridge) throw new Error('当前没有打开的页面（读页面上的图表需要它开着）')
      const node = findChartNode(bridge.getLayout().nodes, nodeId)
      if (!node) throw new Error(`页面上没有 id 为 ${nodeId} 的图表`)
      if (node.kind !== 'analysis') throw new Error(`「${nodeLabel(node)}」不是图表组件`)
      spec = node.props as unknown as AnalysisProps
      source = 'node'
      nodeName = nodeLabel(node)
    } else {
      spec = specFromArgs(raw)
      source = 'spec'
    }

    const { versionId, fields } = await chartFields(spec.dataset_id, spec.version_id ?? null)
    const normalized = normalizeChartSpec(spec, fields)
    const plan = toQueryPlan(normalized, versionId)
    const run = await chartApi.run(plan)

    if (!run.data) {
      const view: ChartDataView = {
        source,
        node_id: source === 'node' ? nodeId : null,
        summary: describeChart(normalized),
        dataset_id: normalized.dataset_id,
        version_id: versionId,
        issues: run.issues.map((i) => ({ target: i.target, code: i.code, message: i.message })),
        row_count: 0,
        truncated: false,
        elapsed_ms: 0,
        quality: [],
        columns: [],
        rows: [],
        note: '计划没通过，先按 issues 改通道 / 聚合',
      }
      return {
        content: [
          {
            type: 'text',
            text: `图表计划有问题：${run.issues.map((i) => `${i.target} ${i.message}`).join('；')}`,
          },
        ],
        details: view,
      }
    }

    const s = summarizeRun(run.data)
    const view: ChartDataView = {
      source,
      node_id: source === 'node' ? nodeId : null,
      summary: describeChart(normalized),
      dataset_id: normalized.dataset_id,
      version_id: versionId,
      issues: [],
      row_count: run.data.run.row_count,
      truncated: s.truncated,
      elapsed_ms: run.data.run.elapsed_ms,
      quality: s.quality,
      columns: s.columns,
      rows: s.rows,
      note: s.note,
    }
    const head = nodeName ? `「${nodeName}」` : '这张图'
    return {
      content: [
        {
          type: 'text',
          text:
            `${head}（${view.summary}）取到 ${view.row_count} 行` +
            (s.note ? `；${s.note}` : '') +
            (s.rows.length > 0
              ? `；前 ${Math.min(5, s.rows.length)} 行：${JSON.stringify(s.rows.slice(0, 5))}`
              : ''),
        },
      ],
      details: view,
    }
  },
}

export const chartDataTools = [previewChartDataTool]
