/**
 * 图表工具（2026-11-20 续 agent 工具面）。
 *
 * 三枚工具补上"图表只能读"那个缺口：
 * - `get_chart`：读**当前页上某一枚图表**的完整配置（含样式）—— 改之前先看清现状；
 * - `create_chart`：在当前页新建一枚绑好数据集的图表；
 * - `update_chart`：改已有图表的画法 / 通道 / Top N / 筛选 / 计算字段 / 样式。
 *
 * 三条口径：
 * 1. **只改当前打开的页面**：写入口是画布桥的 `applyNodes`，于是 AI 的改动跟人的改动
 *    落在同一条撤销栈上（绕过它直接写库既不可撤销，又会跟节流保存打架）。
 * 2. **先校验再落地**：字段名 / 聚合 / Top N 的排序依据都对着这一版数据集的**可见字段**
 *    校验过（`chartSpecOps.normalizeChartSpec`）。模型编出来的字段名在这里就被挡住，
 *    不会变成一张落到画布上就报红的图。
 * 3. **有界**：通道 / 筛选 / 计算字段都有上限，样式只认 `ChartStyle` 里真的有的键。
 */
import { Type } from 'typebox'
import { getPageBridge } from '../bridges'
import { boundNode } from '../pageEditor/canvas'
import { defaultProps, makeNode, nodeLabel } from '../pageEditor/nodes'
import type { AnalysisProps, ChartMark, PageNode } from '../pageLayoutApi'
import type { CanvasChange } from '../../contracts/canvas'
import type { EidonTool, ToolPreview } from './tools'
import { chartFields, findChartNode, patchOf, readChartNode } from './chartTarget'
import type { ChartConfigView } from './chartDescribe'
import { describeChart, describeChartPatch } from './chartDescribe'
import {
  applyChartPatch,
  MAX_CHART_CALC,
  MAX_CHART_COLS,
  MAX_CHART_FILTERS,
  MAX_CHART_ROWS,
  MAX_CHART_VALUES,
  type ChartPatch,
} from './chartSpecOps'
import { normalizeChartSpec } from './chartValidate'

/** 新建图表时画布上那枚节点的默认尺寸（与手工新建同一条口径，见 `pageEditor/nodes`）。 */
const DEFAULT_CHART_SIZE = { w: 600, h: 340 }

const getChartParams = Type.Object({
  node_id: Type.Optional(
    Type.String({
      description:
        '图表组件的 id（从 get_page_layout 拿）。省略 = 当前选中的那枚图表；没有选中就用页面上第一枚图表。',
    }),
  ),
})

const styleParam = Type.Optional(
  Type.Object(
    {},
    {
      additionalProperties: true,
      description:
        '样式补丁：只写要改的键，其余保持原样（用 get_chart 看当前值）。' +
        '常用键：title_text / title / title_align / title_size / palette / legend / legend_position /' +
        'label / label_pos / num_format / digits / prefix / suffix / stack / dir / bar_width / bar_radius /' +
        'line_shape / line_width / points / area_opacity / donut / pie_series / x_title / y_title / right_title /' +
        'x_angle / grid / grid_style / grid_color / y_axis / x_axis / padding / background / border_color /' +
        'border_width / radius / table_density / table_font / table_header / stripes / row_lines / table_format /' +
        'table_metric / table_threshold / table_accent / series / series_order。' +
        '颜色一律写空串表示跟随主题（不是 "auto"）；y_min / y_max / right_min / right_max 用 null 表示不设。',
    },
  ),
)

const chartInputFields = {
  mark: Type.Optional(
    Type.String({ description: '画法：bar / line / area / pie / table（默认 bar）' }),
  ),
  rows: Type.Optional(
    Type.Array(Type.String(), {
      description: `行维度（分类轴，最多 ${MAX_CHART_ROWS} 个，按顺序嵌套）。字段名必须是这一版数据集的可见字段（或 calc 里的计算字段名）。`,
    }),
  ),
  cols: Type.Optional(
    Type.Array(Type.String(), {
      description: `列维度（系列，最多 ${MAX_CHART_COLS} 个；饼图忽略它）。`,
    }),
  ),
  values: Type.Optional(
    Type.Array(
      Type.Object({
        field: Type.String({ description: '字段名（可见字段或 calc 里的计算字段名）' }),
        agg: Type.Optional(
          Type.String({
            description:
              '聚合：sum / avg / min / max / count / count_distinct。省略 = 数值列 sum、其余 count。',
          }),
        ),
      }),
      { description: `指标（最多 ${MAX_CHART_VALUES} 个）。` },
    ),
  ),
  topn: Type.Optional(Type.Boolean({ description: '是否只取前 N 行（默认关）。' })),
  topn_n: Type.Optional(
    Type.Integer({ minimum: 1, maximum: 1000, description: '取前几行（默认 10）。' }),
  ),
  topn_by: Type.Optional(
    Type.Object(
      { field: Type.String(), agg: Type.Optional(Type.String()) },
      { description: '按哪个指标排序（必须是 values 里的一个）；省略 = 第一个指标。' },
    ),
  ),
  topn_group: Type.Optional(
    Type.String({ description: '按哪个行维度分组取前 N；省略 = 全局前 N。' }),
  ),
  topn_dir: Type.Optional(Type.String({ description: 'desc（取最大，默认）/ asc（取最小）。' })),
  filters: Type.Optional(
    Type.Array(Type.Object({}, { additionalProperties: true }), {
      description:
        `筛选条件（最多 ${MAX_CHART_FILTERS} 条，整份替换），形如 ` +
        '{"field":"渠道","op":"eq","value":"线上"}、{"field":"大区","op":"in","values":["华东","华南"]}。' +
        'op：eq / ne / gt / ge / lt / le / contains / not_contains / starts_with / ends_with / is_null / is_not_null / in / not_in。',
    }),
  ),
  calc: Type.Optional(
    Type.Array(Type.Object({}, { additionalProperties: true }), {
      description:
        `计算字段（最多 ${MAX_CHART_CALC} 个，整份替换），形如 ` +
        '{"name":"区域总额","agg":"sum","field":"金额","partition_by":["大区"]}。' +
        '它是一层派生列，之后可以在 rows / cols / values / filters 里按名字引用。',
    }),
  ),
  style: styleParam,
}

const createChartParams = Type.Object({
  dataset_id: Type.String({ description: '数据集 id（不是版本 id）' }),
  version_id: Type.Optional(Type.String({ description: '钉住的版本 id；省略 = 跟随最新版本。' })),
  ...chartInputFields,
  name: Type.Optional(Type.String({ description: '图表名字（图层里那一行）；省略自动编号。' })),
  x: Type.Optional(Type.Number({ description: '左上角 x（px）；省略自动找空位。' })),
  y: Type.Optional(Type.Number({ description: '左上角 y（px）；省略自动找空位。' })),
  w: Type.Optional(Type.Number({ description: `宽（px，默认 ${DEFAULT_CHART_SIZE.w}）。` })),
  h: Type.Optional(Type.Number({ description: `高（px，默认 ${DEFAULT_CHART_SIZE.h}）。` })),
})

const updateChartParams = Type.Object({
  node_id: Type.String({ description: '要改的图表组件 id（从 get_page_layout / get_chart 拿）' }),
  dataset_id: Type.Optional(
    Type.String({ description: '换数据源（换数据集时版本跟着回到最新）。' }),
  ),
  version_id: Type.Optional(
    Type.String({ description: '钉住 / 换成某个版本；空字符串 = 跟随最新版本。' }),
  ),
  ...chartInputFields,
})

export const getChartTool: EidonTool<typeof getChartParams, ChartConfigView> = {
  name: 'get_chart',
  label: '读取图表配置',
  description:
    '读**当前页面上某一枚图表**的完整配置：画法、数据集 / 版本、行 / 列 / 值、Top N、筛选、' +
    '计算字段，以及**全部样式**（标题、配色、图例、数值格式、坐标轴、表格样式……）。' +
    '要改图表之前先用它看清现状：update_chart 是"在现有配置上打补丁"，' +
    '不看现状就改容易把用户调好的样式覆盖掉。省略 node_id = 当前选中的图表（没有就用第一枚）。',
  parameters: getChartParams,
  permission: 'auto',
  execute: async (_toolCallId, { node_id }) => {
    const bridge = getPageBridge()
    if (!bridge) throw new Error('当前没有打开的页面（请先打开要看的页面）')
    const node = findChartNode(bridge.getLayout().nodes, node_id)
    if (!node) throw new Error(node_id ? `页面上没有 id 为 ${node_id} 的图表` : '这一页上没有图表')
    if (node.kind !== 'analysis') throw new Error(`「${nodeLabel(node)}」不是图表组件`)
    const view = readChartNode(node)
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

export interface CreateChartResult {
  page_id: string
  node_id: string
  node_name: string
  version_id: string
  /** 一句人话（画法 / 通道 / Top N）。 */
  summary: string
}

export const createChartTool: EidonTool<typeof createChartParams, CreateChartResult> = {
  name: 'create_chart',
  label: '新建图表',
  description:
    '在**当前打开的页面**上新建一枚图表并绑定数据集：给 dataset_id + values（指标）+' +
    'rows（分类轴）就能出图；还可以带 cols（系列）、Top N、筛选、计算字段与样式。' +
    '字段名必须是这一版数据集的**可见字段**（先用 get_dataset_profile 或「当前界面」的字段摘要确认）。' +
    '位置 / 尺寸可省略（自动找空位）；改已有图表用 update_chart，别重复新建。',
  parameters: createChartParams,
  permission: 'ask',
  preview: (args) => {
    try {
      const raw = (args ?? {}) as Record<string, unknown>
      const patch = patchOf(raw, ['name', 'x', 'y', 'w', 'h'])
      const base = {
        ...(defaultProps(
          'analysis',
          undefined,
          (patch.mark ?? 'bar') as ChartMark,
        ) as unknown as AnalysisProps),
        dataset_id: String(raw['dataset_id'] ?? ''),
      }
      const spec = applyChartPatch(base, patch)
      const name =
        typeof raw['name'] === 'string' && raw['name'].trim() ? raw['name'].trim() : '新图表'
      return { text: `新建「${name}」：${describeChart(spec)}` }
    } catch (err) {
      return { text: err instanceof Error ? err.message : '（无法预览这次改动）' }
    }
  },
  execute: async (_toolCallId, params) => {
    const bridge = getPageBridge()
    if (!bridge) throw new Error('当前没有打开的页面（请先打开要往哪一页加图表）')
    const layout = bridge.getLayout()

    const patch = patchOf(params as unknown as Record<string, unknown>, [
      'name',
      'x',
      'y',
      'w',
      'h',
    ])
    if (!params.dataset_id) throw new Error('新建图表必须给 dataset_id')
    const { versionId, fields } = await chartFields(params.dataset_id, params.version_id ?? null)

    const base = {
      ...(defaultProps('analysis', undefined, patch.mark ?? 'bar') as unknown as AnalysisProps),
      dataset_id: params.dataset_id,
      version_id: params.version_id ?? null,
    }
    const spec = normalizeChartSpec(applyChartPatch(base, patch), fields)

    // `makeNode` 自己找空位、按画布夹取；这里只覆盖 props 与可选的名字 / 尺寸 / 坐标。
    const made = makeNode('analysis', layout.page, layout.nodes, { mark: spec.mark })
    let node: PageNode = {
      ...made.node,
      props: spec as unknown as PageNode['props'],
      ...(typeof params.name === 'string' && params.name.trim()
        ? { name: params.name.trim().slice(0, 60) }
        : {}),
    }
    const box = {
      x: params.x ?? node.x,
      y: params.y ?? node.y,
      w: params.w ?? node.w,
      h: params.h ?? node.h,
    }
    node = boundNode(layout.page, { ...node, ...box })
    const next = [...made.nodes.slice(0, -1), node]
    bridge.applyNodes(next)

    const summary = describeChart(spec)
    const result: CreateChartResult = {
      page_id: layout.page.id,
      node_id: node.id,
      node_name: nodeLabel(node),
      version_id: versionId,
      summary,
    }
    return {
      content: [
        {
          type: 'text',
          text: `已新建「${result.node_name}」（id ${result.node_id}）：${summary}（版本 ${versionId}）`,
        },
      ],
      details: result,
    }
  },
}

export interface UpdateChartResult {
  page_id: string
  node_id: string
  node_name: string
  version_id: string
  summary: string
  /** 这次到底改了什么（确认卡上是预览，这里是实际结果）。 */
  changed: string
}

export const updateChartTool: EidonTool<typeof updateChartParams, UpdateChartResult> = {
  name: 'update_chart',
  label: '修改图表',
  description:
    '改**当前页面上已有的一枚图表**：画法、行 / 列 / 值（整份替换）、Top N、筛选、计算字段、样式。' +
    '只改你写出来的那几项，其余保持不动（样式是补丁，不是整份覆盖）。' +
    '换数据集时版本自动回到最新，通道要一起给（旧字段名在新数据集里对不上会被拒绝）。' +
    '改动落到画布撤销栈上，用户可以一次撤销。改位置 / 尺寸 / 名字用 apply_canvas_patch。',
  parameters: updateChartParams,
  permission: 'ask',
  preview: (args) => {
    try {
      const raw = (args ?? {}) as Record<string, unknown>
      const nodeId = typeof raw['node_id'] === 'string' ? raw['node_id'] : ''
      const patch = patchOf(raw, ['node_id'])
      if (Object.keys(patch).length === 0) return { text: '没有要改的项' }
      const bridge = getPageBridge()
      const node = bridge ? findChartNode(bridge.getLayout().nodes, nodeId) : undefined
      const name = node ? nodeLabel(node) : nodeId || '图表'
      const preview: ToolPreview = { text: `改「${name}」：${describeChartPatch(patch)}` }
      if (bridge && node) {
        const changes: CanvasChange[] = [
          {
            id: node.id,
            kind: 'update',
            rect: { x: node.x, y: node.y, w: node.w, h: node.h },
            label: name,
          },
        ]
        preview.canvas = { pageId: bridge.getLayout().page.id, changes }
      }
      return preview
    } catch (err) {
      return { text: err instanceof Error ? err.message : '（无法预览这次改动）' }
    }
  },
  execute: async (_toolCallId, params) => {
    const bridge = getPageBridge()
    if (!bridge) throw new Error('当前没有打开的页面（请先打开要改的页面）')
    const layout = bridge.getLayout()
    const node = layout.nodes.find((n) => n.id === params.node_id)
    if (!node) throw new Error(`页面上没有 id 为 ${params.node_id} 的组件`)
    if (node.kind !== 'analysis')
      throw new Error(`「${nodeLabel(node)}」不是图表组件，改不了图表配置`)

    const current = node.props as unknown as AnalysisProps
    const rawPatch = patchOf(params as unknown as Record<string, unknown>, ['node_id'])
    if (Object.keys(rawPatch).length === 0) throw new Error('没有要改的项')
    // 换数据集时，旧版本 id 不再成立：除非模型自己钉了新版本，否则回到"跟随最新"。
    const patch: ChartPatch =
      rawPatch.dataset_id &&
      rawPatch.dataset_id !== current.dataset_id &&
      rawPatch.version_id === undefined
        ? { ...rawPatch, version_id: null }
        : rawPatch

    const merged = applyChartPatch(current, patch)
    const { versionId, fields } = await chartFields(merged.dataset_id, merged.version_id ?? null)
    const spec = normalizeChartSpec({ ...merged, version_id: merged.version_id ?? null }, fields)

    const updated: PageNode = {
      ...node,
      props: spec as unknown as PageNode['props'],
    }
    bridge.applyNodes(layout.nodes.map((n) => (n.id === node.id ? updated : n)))

    const summary = describeChart(spec)
    const changed = describeChartPatch(patch)
    const result: UpdateChartResult = {
      page_id: layout.page.id,
      node_id: node.id,
      node_name: nodeLabel(updated),
      version_id: versionId,
      summary,
      changed,
    }
    return {
      content: [
        { type: 'text', text: `已修改「${result.node_name}」（id ${result.node_id}）：${changed}` },
      ],
      details: result,
    }
  },
}

export const chartTools = [getChartTool, createChartTool, updateChartTool]
