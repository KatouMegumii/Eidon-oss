import type { AnalysisProps, ChartCalcField, ChartStyle, ChartYChannel } from './pageLayoutApi'
import type { PlanFilter, PlanRank, QueryPlan } from './queryPlan'

/**
 * 图表组件（`NodeKind::analysis`）的取数与纯换算。
 *
 * 这里**只有纯换算**（`toQueryPlan` / `formatValue` / `chartTitle`）：好测、不碰网络。
 * 取数在 `lib/chartApi.ts` —— 业务代码不拼 Tauri 命令名（`ipcBoundary` 钉住）。
 *
 * 与 Rust `domain::chart_node` 一一对应：通道怎么翻成 `QueryPlan` 的维度 / 指标，
 * 两边必须是同一套规则（那边有 `plan_puts_x_first_then_split_then_measure` 等单测）。
 */

/** 改成"这个画法需要哪些通道"—— 饼图不画多系列，所以它忽略拆分。 */
export function markUsesSplit(mark: AnalysisProps['mark']): boolean {
  return mark === 'bar' || mark === 'line' || mark === 'area'
}

/** 去空 + 去首尾空白，保持顺序。 */
function cleanChannel(list: (string | null | undefined)[] | null | undefined): string[] {
  return (list ?? []).map((v) => (v ?? '').trim()).filter(Boolean)
}

/**
 * 有效的行维度：新的 `rows` 优先，空则退回旧页面的单个 `x`。
 *
 * 前后端**同一套规则**（Rust `ChartNodeSpec::row_dims`）：界面看着对、取数出来的列对不上，
 * 就是这里跑偏了。
 */
export function specRows(spec: AnalysisProps): string[] {
  const rows = cleanChannel(spec.rows)
  if (rows.length) return rows
  return cleanChannel([spec.x])
}

/** 有效的列维度：`cols` 优先，空则退回旧的 `split`。 */
export function specCols(spec: AnalysisProps): string[] {
  const cols = cleanChannel(spec.cols)
  if (cols.length) return cols
  return cleanChannel([spec.split])
}

/** 有效的指标：`values` 优先，空则退回旧的单个 `y`。 */
export function specValues(spec: AnalysisProps): ChartYChannel[] {
  const values = (spec.values ?? [])
    .map((v) => ({ field: (v.field ?? '').trim(), agg: v.agg ?? null }))
    .filter((v) => Boolean(v.field))
  if (values.length) return values
  const legacy = (spec.y?.field ?? '').trim()
  return legacy ? [{ field: legacy, agg: spec.y?.agg ?? null }] : []
}

/** 不需要取值的操作符（`is null` / `in` 系列）。 */
const NO_VALUE_OPS = new Set(['is_null', 'is_not_null', 'in', 'not_in'])
const MULTI_OPS = new Set(['in', 'not_in'])

/**
 * 一条筛选填完了没有。
 *
 * 界面允许"半条"存在（选了字段还没填值）—— 那种**不进查询**，也不报错：
 * 正在打字的条件不该把图打成红色错误。空值 / 空候选值就是没填完。
 */
export function filterComplete(filter: PlanFilter): boolean {
  if (!filter.field?.trim()) return false
  if (MULTI_OPS.has(filter.op)) {
    return (filter.values ?? []).some((v) => (v ?? '').trim() !== '')
  }
  if (NO_VALUE_OPS.has(filter.op)) return true
  return (filter.value ?? '').trim() !== ''
}

/**
 * 有效的计算字段：名字 / 来源字段都必须有（trim 过），分组依据去空。
 *
 * 漏配的那条**不进查询**（跟"半条筛选"同一套：正在编辑的东西不该把图打成红的），
 * 后端仍会再校验一遍（重名、聚合与 dtype、分组维度能不能分组）。
 */
export function specCalc(spec: AnalysisProps): ChartCalcField[] {
  return (spec.calc ?? [])
    .map((c) => ({
      name: (c.name ?? '').trim(),
      field: (c.field ?? '').trim(),
      agg: c.agg,
      partition_by: (c.partition_by ?? []).map((p) => String(p ?? '').trim()).filter(Boolean),
    }))
    .filter((c) => c.name !== '' && c.field !== '')
}

/**
 * 有效的筛选条件：修边（trim）+ 丢掉没填完的。
 *
 * 与 Rust 侧 `ChartNodeSpec.filters → QueryPlan.filters` 同一套口径：
 * 生效的条件必须是"字段 + 操作符 + 取值"都齐的，半条留在 spec 里给人继续填。
 */
export function specFilters(spec: AnalysisProps): PlanFilter[] {
  return (spec.filters ?? [])
    .map((f) => ({
      field: (f.field ?? '').trim(),
      op: f.op,
      value: f.value == null ? null : String(f.value).trim(),
      values: (f.values ?? []).map((v) => String(v ?? '').trim()).filter(Boolean),
      case_sensitive: Boolean(f.case_sensitive),
      logic: f.logic ?? 'and',
    }))
    .filter(filterComplete)
}

/** 聚合的中文名（图例 / 标题 / 下拉共用一套字）。 */
export const AGG_LABELS: Record<string, string> = {
  sum: '合计',
  avg: '均值',
  min: '最小',
  max: '最大',
  count: '计数',
  count_distinct: '去重',
}

export function aggLabelOf(agg?: string | null): string {
  return AGG_LABELS[agg ?? 'sum'] ?? '合计'
}

/**
 * 指标的显示名。同一字段挂了两种聚合（SUM / AVG）时把聚合缀上，否则只写字段名 ——
 * 图例上出现两个"GMV"等于没写。
 */
export function measureLabels(values: ChartYChannel[]): string[] {
  const counts = new Map<string, number>()
  for (const v of values) counts.set(v.field, (counts.get(v.field) ?? 0) + 1)
  return values.map((v) => {
    const agg = v.agg ?? 'sum'
    // 非 sum 必须缀聚合名（`GMV · 均值`），否则图例/表头看不出这是哪个口径；
    // 同一字段挂了两种聚合时，连 sum 也要缀（两个同名图例等于没写）。
    if (agg !== 'sum' || (counts.get(v.field) ?? 0) > 1) {
      return `${v.field} · ${aggLabelOf(agg)}`
    }
    return v.field
  })
}

/**
 * 通道 → `QueryPlan`。
 *
 * 维度顺序 = `行... + 列...`（**行在前**）：输出列就是"行维度 + 列维度 + 指标"，
 * 前端按这个顺序切片画分类 / 系列。同一列既当行又当列没有意义，去重（后端也这么判）。
 */
export function toQueryPlan(spec: AnalysisProps, versionId: string): QueryPlan {
  const rows = specRows(spec)
  const dimensions = [...rows]
  for (const col of specCols(spec)) if (!dimensions.includes(col)) dimensions.push(col)
  const values = specValues(spec)
  const measures = values.map((v) => ({ field: v.field, agg: v.agg ?? 'sum', alias: null }))

  // ── Top N（2026-11-20）──
  // 关着：不排序、不截取（`limit` 只留给老页面）。
  // 开着：按 `topn_by`（缺省第一个指标）排；`topn_group` 有值 = 每组前 N。
  let order_by: QueryPlan['order_by'] = []
  let rank: PlanRank | null = null
  if (spec.topn) {
    const by = spec.topn_by?.field?.trim() ? spec.topn_by : values[0]
    const agg = by?.agg ?? 'sum'
    const output = defaultMeasureOutput(by?.field ?? '', agg)
    const dir: 'desc' | 'asc' = spec.topn_dir === 'asc' ? 'asc' : 'desc'
    const sort = { field: output, dir, nulls_first: false }
    order_by = [sort]
    const group = (spec.topn_group ?? '').trim()
    rank = {
      partition_by: group && rows.includes(group) ? [group] : [],
      order: sort,
      limit: clampTopN(spec.topn_n ?? spec.limit ?? 10),
    }
  }

  return {
    version_id: versionId,
    dimensions,
    measures,
    filters: specFilters(spec),
    calc: specCalc(spec),
    order_by,
    // 开了 Top N：行数由 rank 管，外层上限走默认（后端默认 5000）；没开就不截取
    limit: spec.topn ? null : (spec.limit ?? null),
    rank,
  } as QueryPlan
}

/** 后端 `default_alias` 的同一套规则：`sum_gmv`。 */
export function defaultMeasureOutput(field: string, agg: string): string {
  return `${agg}_${field}`.slice(0, 64)
}

/** Top N 的行数：1–1000（与后端 `MAX_LIMIT` 的夹取方向一致，这里只挡明显越界）。 */
export function clampTopN(n: number): number {
  // `0` 是用户真的打了 0（不是"没填"），按 1 处理；NaN / 空串才回落到 10。
  const num = Number(n)
  const v = Number.isFinite(num) ? Math.trunc(num) : 10
  return Math.max(1, Math.min(1000, v))
}

/**
 * 这个组件现在能不能取数（缺数据集 / 缺行维度 / 缺指标都不行）。
 *
 * **不要求 `version_id`**：`null` 的语义是"跟随最新版本"，具体版本在取数那一刻由
 * 数据集列表解析（见 `ChartNodeBody`）。要求它会让"刚绑上数据集、还没跑过"的图
 * 一直停在空态 —— 那不是数据没选好，是我们没去查。
 */
export function specReady(spec: AnalysisProps): boolean {
  return Boolean(spec.dataset_id?.trim() && specRows(spec).length && specValues(spec).length)
}

/**
 * 图表标题（没开标题时不画在画布上，但 tooltip / 无障碍标签还是要一句话）。
 *
 * 只拼"分类 × 数值"，不含数据集名 —— 名字属于组件（可改名），标题属于这张图在说什么。
 */
export function chartTitle(xLabel: string, yLabel: string): string {
  return `${xLabel} × ${yLabel}`
}

/**
 * 数值格式化 —— 与样式面板「数值格式」那一节一一对应。
 *
 * 为什么放在纯函数里：坐标轴刻度、数据标签、表格单元格三处都要用同一套口径，
 * 三份各写一遍必然跑偏（"轴上 23.4万、标签却是 234,567"）。
 */
export function formatValue(v: number, style: ChartStyle, digits?: number): string {
  // `digits` 是这一列实际值数出来的自动小数位（`ChartSeries.digits`）：
  // 自动档优先用它，手动档仍然听用户选的固定位数。
  const d = style.digits_auto && digits != null ? digits : style.digits
  const out = formatNumber(v, style.num_format, d, style.digits_auto)
  return `${style.prefix}${out}${style.suffix}`
}

/** 数字本体（不带前后缀）：轴刻度 / 标签 / 表格共用同一套。 */
function formatNumber(
  v: number,
  format: ChartStyle['num_format'],
  digits: number,
  auto: boolean,
): string {
  const fixed = (n: number, d: number) => (auto ? trimZeros(n.toFixed(d)) : n.toFixed(d))
  /** 原值 / 万 / 亿都带千分位：`1,234.5` 比 `1234.5` 好读（与原型同一条口径）。 */
  const grouped = (n: number, d: number) =>
    auto
      ? Number(n.toFixed(d)).toLocaleString('en-US', { maximumFractionDigits: d })
      : n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
  switch (format) {
    case 'raw':
      return grouped(v, digits)
    case 'full':
      return Math.round(v).toLocaleString('en-US')
    case 'wan':
      return `${grouped(v / 1e4, digits)}万`
    case 'yi':
      return `${grouped(v / 1e8, digits)}亿`
    case 'pct':
      return `${fixed(v * 100, digits)}%`
    case 'fix0':
      return v.toFixed(0)
    case 'fix1':
      return v.toFixed(1)
    case 'fix2':
      return v.toFixed(2)
    default: {
      const a = Math.abs(v)
      if (a >= 1e8) return `${fixed(v / 1e8, digits)}亿`
      if (a >= 1e4) return `${fixed(v / 1e4, digits)}万`
      return fixed(v, Math.min(2, digits))
    }
  }
}

/** `1.50` → `1.5`、`2.00` → `2`（带单位时小数尾零是噪音）。 */
function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s
}
