/**
 * 页面布局的**有界摘要**（2026-11-20 从 `tools.ts` 拆出）。
 *
 * 同一条口径：画布是用户的文档，不是模型的上下文。ids 与矩形是工具要用的，
 * 文本只给一小段预览、图表只给绑定关系（要看/改样式细节用 `get_chart`）。
 */
import type { AnalysisProps, PageLayout } from '../pageLayoutApi'
import { nodeLabel } from '../pageEditor/nodes'
import { clampTopN, specCols, specRows, specValues } from '../chartSpec'

/** 图表节点的读侧摘要：给模型看清"这枚图在讲什么"，不暴露整份样式。 */
export interface LayoutChartSummary {
  mark: string
  dataset_id: string
  rows: string[]
  cols: string[]
  values: { field: string; agg: string }[]
  topn: {
    on: boolean
    n: number
    /** 按哪个指标排；空 = 第一个指标。 */
    by?: { field: string; agg: string }
    /** 按哪个行维度分组取前 N；空 = 全局。 */
    group?: string
    dir: 'desc' | 'asc'
  }
  /** 自定义字段名（定义本身不进摘要）。 */
  calc: string[]
  filters: number
}

/** 一页的**整页设置**摘要（`update_page_settings` 的读侧：改之前先看清现状）。 */
export interface LayoutPageSummary {
  id: string
  name: string
  width: number
  height: number
  background: string
  layout: string
  grid_visible: boolean
  grid_style: string
  grid_size: number
  columns: number
  gutter: number
  row_height: number
  margin_top: number
  margin_right: number
  margin_bottom: number
  margin_left: number
  snap: boolean
  guides: boolean
  rulers: boolean
  /** 用户参考线条数（不是设置开关，是页面内容；这里只报个数）。 */
  user_guides: number
}

/** 一页的组件清单（有界）。 */
export interface LayoutSummary {
  page: LayoutPageSummary
  node_count: number
  /** 组件数超过上限、只发了前 `MAX_LAYOUT_NODES` 个。 */
  truncated: boolean
  nodes: Array<{
    id: string
    kind: string
    name: string
    x: number
    y: number
    w: number
    h: number
    hidden: boolean
    locked: boolean
    /** 文本组件的内容预览（截断）。 */
    text?: string
    /** 图表组件（kind=analysis）的只读配置摘要。 */
    chart?: LayoutChartSummary
  }>
}

export const MAX_LAYOUT_NODES = 100
const MAX_TEXT_PREVIEW = 40

/**
 * 图表的读侧摘要。只给**绑定关系**，不把整份 ChartStyle 塞进上下文 ——
 * 模型要知道"这枚图画的是什么"才不至于把图表当空盒子；要看/改样式细节用 `get_chart`。
 */
function summarizeChart(spec: AnalysisProps): LayoutChartSummary {
  const by = spec.topn_by
  return {
    mark: spec.mark,
    dataset_id: spec.dataset_id,
    rows: specRows(spec),
    cols: specCols(spec),
    values: specValues(spec).map((v) => ({ field: v.field, agg: v.agg ?? 'sum' })),
    topn: {
      on: Boolean(spec.topn),
      n: clampTopN(spec.topn_n ?? spec.limit ?? 10),
      ...(by?.field ? { by: { field: by.field, agg: by.agg ?? 'sum' } } : {}),
      ...(spec.topn_group ? { group: spec.topn_group } : {}),
      dir: spec.topn_dir === 'asc' ? 'asc' : 'desc',
    },
    calc: (spec.calc ?? []).map((c) => c.name),
    filters: (spec.filters ?? []).length,
  }
}

/**
 * Project a page layout down to what a model can use.
 *
 * Same rule as `summarizeProfile`: the canvas is the user's document, not the
 * model's context. Ids and rects are what tools need; `props` beyond a text
 * preview are noise.
 */
export function summarizeLayout(layout: PageLayout): LayoutSummary {
  const nodes = layout.nodes.slice(0, MAX_LAYOUT_NODES).map((n) => {
    const text = (n.props as { text?: unknown }).text
    const chart = n.kind === 'analysis' ? summarizeChart(n.props as unknown as AnalysisProps) : null
    return {
      id: n.id,
      kind: n.kind,
      name: nodeLabel(n),
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
      hidden: n.hidden,
      locked: n.locked,
      ...(typeof text === 'string' && text.trim() !== ''
        ? { text: text.slice(0, MAX_TEXT_PREVIEW) }
        : {}),
      ...(chart ? { chart } : {}),
    }
  })
  return {
    page: {
      id: layout.page.id,
      name: layout.page.name,
      width: layout.page.width,
      height: layout.page.height,
      background: String(layout.page.background),
      layout: layout.page.layout,
      grid_visible: layout.page.gridVisible,
      grid_style: layout.page.gridStyle,
      grid_size: layout.page.gridSize,
      columns: layout.page.columns,
      gutter: layout.page.gutter,
      row_height: layout.page.rowHeight,
      margin_top: layout.page.marginTop,
      margin_right: layout.page.marginRight,
      margin_bottom: layout.page.marginBottom,
      margin_left: layout.page.marginLeft,
      snap: layout.page.snap,
      guides: layout.page.guides,
      rulers: layout.page.rulers,
      user_guides: layout.page.userGuides.length,
    },
    node_count: layout.nodes.length,
    truncated: layout.nodes.length > MAX_LAYOUT_NODES,
    nodes,
  }
}
