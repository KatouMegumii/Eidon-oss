/**
 * 图表规格的**字段校验**（2026-11-20 续 agent 工具面）。
 *
 * 从 `chartSpecOps` 拆出来：解析补丁是"模型给的东西能不能读"，这一层是
 * "读懂了之后，这些字段 / 聚合 / Top N 对不对得上这一版数据集的可见字段"。
 * 只有校验过、规范化过的 spec 才允许写进画布。
 */
import { isNumericDtype } from '../displayFormat'
import type { AnalysisProps, ChartYChannel } from '../pageLayoutApi'
import { chartStyleOf } from '../chartProps'
import { specCols, specRows, specValues } from '../chartSpec'
import type { PlanFilter } from '../queryPlan'
import {
  CHART_AGGS,
  CHART_FILTER_OPS,
  MAX_CHART_CALC,
  MAX_CHART_COLS,
  MAX_CHART_FILTERS,
  MAX_CHART_ROWS,
  MAX_CHART_VALUES,
  type ChartAgg,
  type ChartFieldMeta,
} from './chartSpecOps'

/** 不能当分组维度的 dtype（后端 `query_plan` 也不接受）。 */
const UNGROUPABLE = new Set(['json', 'unknown'])
const NO_VALUE_OPS = new Set<string>(['is_null', 'is_not_null'])
const MULTI_OPS = new Set<string>(['in', 'not_in'])

function fail(message: string): never {
  throw new Error(message)
}

const isFilterOp = (v: unknown): v is PlanFilter['op'] =>
  typeof v === 'string' && (CHART_FILTER_OPS as readonly string[]).includes(v)

/** 这一列能不能做这个聚合（与后端 `aggregation_allowed` 同一套）。 */
function aggAllowed(dtype: string, agg: string): boolean {
  if (agg === 'sum' || agg === 'avg') return isNumericDtype(dtype)
  return (CHART_AGGS as readonly string[]).includes(agg)
}

/**
 * 对着**这一版数据集的可见字段**校验并规范化图表规格。
 *
 * 返回的是一份可以安全写进画布的 spec：名字都 trim 过、缺省的聚合按 dtype 补好
 * （数值 `sum`、其余 `count`）、Top N 的默认值也落定。校验不过就抛错 —— 中文、
 * 指明是哪一项，模型能据此改道。
 */
export function normalizeChartSpec(
  spec: AnalysisProps,
  fields: readonly ChartFieldMeta[],
): AnalysisProps {
  if (!spec.dataset_id) fail('图表必须绑定一个数据集（dataset_id 为空）')
  const byName = new Map(fields.map((f) => [f.name, f]))
  const calc = spec.calc ?? []
  if (calc.length > MAX_CHART_CALC) fail(`计算字段最多 ${MAX_CHART_CALC} 个`)

  const calcNames = new Set<string>()
  for (const [i, c] of calc.entries()) {
    const name = (c.name ?? '').trim()
    if (!name) fail(`第 ${i + 1} 个计算字段还没有名字`)
    // 字段名按大小写不敏感比（DuckDB 的标识符就不区分大小写）
    const lower = name.toLowerCase()
    const collide =
      [...byName.keys()].some((n) => n.toLowerCase() === lower) ||
      [...calcNames].some((n) => n.toLowerCase() === lower)
    if (collide) {
      fail(`计算字段名「${name}」与已有字段重名`)
    }
    const source = byName.get((c.field ?? '').trim())
    if (!source) fail(`计算字段「${name}」引用的字段「${c.field}」不在这版数据集里`)
    if (!aggAllowed(source.dtype, c.agg)) {
      fail(`计算字段「${name}」不能对 ${source.dtype} 列用 ${c.agg}`)
    }
    for (const p of c.partition_by ?? []) {
      const dim = byName.get(p)
      if (!dim) fail(`计算字段「${name}」的分组维度「${p}」不在这版数据集里`)
      if (UNGROUPABLE.has(dim.dtype)) fail(`「${p}」不能当分组维度（类型 ${dim.dtype}）`)
    }
    calcNames.add(name)
  }

  const known = (name: string): ChartFieldMeta | undefined => {
    const real = byName.get(name)
    if (real) return real
    // 计算字段是一列派生出来的数值：能当维度也能当指标（聚合已在校验时确认过）。
    if (calcNames.has(name)) return { name, dtype: 'decimal' }
    return undefined
  }

  const checkDimension = (name: string, where: string): void => {
    const meta = known(name)
    if (!meta) fail(`${where}「${name}」不在这版数据集里（字段名要对得上，别自己造）`)
    if (UNGROUPABLE.has(meta.dtype)) fail(`${where}「${name}」不能当维度（类型 ${meta.dtype}）`)
  }

  // 老页面存的是单通道（`x` / `y` / `split`）：读的时候经 `chartSpec` 折成数组，
  // 一旦在这里改过就只写数组（与右栏面板同一条口径）。
  const rows = specRows(spec)
  const cols = specCols(spec)
  if (rows.length > MAX_CHART_ROWS) fail(`行维度最多 ${MAX_CHART_ROWS} 个`)
  if (cols.length > MAX_CHART_COLS) fail(`列维度最多 ${MAX_CHART_COLS} 个`)
  for (const [i, name] of rows.entries()) checkDimension(name, `第 ${i + 1} 个行维度`)
  for (const [i, name] of cols.entries()) checkDimension(name, `第 ${i + 1} 个列维度`)
  const dup = cols.find((c) => rows.includes(c))
  if (dup) fail(`「${dup}」同时出现在行与列里（同一个字段只能当一个维度）`)
  if (rows.length === 0) fail('图表至少要有一个行维度（分类轴）')

  const values = specValues(spec).map((v) => ({
    field: (v.field ?? '').trim(),
    agg: v.agg ?? null,
  }))
  if (values.length === 0) fail('图表至少要有一个指标（values）')
  if (values.length > MAX_CHART_VALUES) fail(`指标最多 ${MAX_CHART_VALUES} 个`)
  const normalizedValues = values.map((v) => {
    const meta = known(v.field)
    if (!meta) fail(`指标「${v.field}」不在这版数据集里（字段名要对得上，别自己造）`)
    const agg = (v.agg ?? (isNumericDtype(meta.dtype) ? 'sum' : 'count')) as ChartAgg
    if (!aggAllowed(meta.dtype, agg)) fail(`指标「${v.field}」不能做 ${agg}（${meta.dtype} 列）`)
    return { field: v.field, agg }
  })
  const seenValue = new Set<string>()
  for (const v of normalizedValues) {
    const key = `${v.field}|${v.agg}`
    if (seenValue.has(key)) fail(`指标「${v.field}（${v.agg}）」重复了`)
    seenValue.add(key)
  }

  const topn = Boolean(spec.topn)
  const topnN = topn ? (spec.topn_n ?? spec.limit ?? 10) : null
  if (topn && (topnN === null || topnN < 1 || topnN > 1000)) {
    fail('Top N 的行数必须在 1–1000 之间')
  }
  let topnBy: ChartYChannel | null = null
  if (topn) {
    const by = spec.topn_by?.field
      ? { field: spec.topn_by.field.trim(), agg: spec.topn_by.agg ?? null }
      : normalizedValues[0]!
    const meta = known(by.field)
    if (!meta) fail(`Top N 的排序指标「${by.field}」不在这版数据集里`)
    const agg = (by.agg ?? (isNumericDtype(meta.dtype) ? 'sum' : 'count')) as ChartAgg
    if (!normalizedValues.some((v) => v.field === by.field && v.agg === agg)) {
      fail(`Top N 的排序指标「${by.field}（${agg}）」不在指标里`)
    }
    topnBy = { field: by.field, agg }
  }
  const topnGroup = topn && spec.topn_group ? spec.topn_group.trim() : null
  if (topnGroup && !rows.includes(topnGroup)) {
    fail(`Top N 的分组维度「${topnGroup}」不在行维度里`)
  }

  const filters = (spec.filters ?? []).map((f) => {
    const field = (f.field ?? '').trim()
    if (!field) fail('有一条筛选还没选字段')
    const meta = known(field)
    if (!meta) fail(`筛选字段「${field}」不在这版数据集里`)
    if (!isFilterOp(f.op)) fail(`筛选字段「${field}」的操作符不认识：${String(f.op)}`)
    const value = f.value == null ? null : String(f.value).trim()
    const values = (f.values ?? []).map((v) => String(v).trim()).filter(Boolean)
    if (NO_VALUE_OPS.has(f.op)) return { ...f, field, value: null, values: [] }
    if (MULTI_OPS.has(f.op)) {
      if (values.length === 0) fail(`筛选「${field}（${f.op}）」需要至少一个候选值`)
      return { ...f, field, value: null, values }
    }
    if (!value) fail(`筛选「${field}」还没填取值`)
    return { ...f, field, value, values: [] }
  })
  if (filters.length > MAX_CHART_FILTERS) fail(`筛选最多 ${MAX_CHART_FILTERS} 条`)

  return {
    ...spec,
    rows,
    cols,
    values: normalizedValues,
    calc: calc.map((c) => ({
      name: (c.name ?? '').trim(),
      field: (c.field ?? '').trim(),
      agg: c.agg,
      partition_by: (c.partition_by ?? []).map((p) => p.trim()).filter(Boolean),
    })),
    filters,
    topn,
    topn_n: topnN,
    topn_by: topnBy,
    topn_group: topnGroup,
    topn_dir: spec.topn_dir === 'asc' ? 'asc' : 'desc',
    x: null,
    y: null,
    split: null,
    limit: null,
    style: chartStyleOf(spec),
  }
}
