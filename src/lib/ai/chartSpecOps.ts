/**
 * 图表工具的**纯逻辑**（2026-11-20 续 agent 工具面：图表能读也能改了）。
 *
 * 这个文件只回答三件事，且都不碰桥、不碰网络（好测、也让工具层保持很薄）：
 *
 * 1. **解析**模型给的补丁：认得的键、对得上的类型，其余一律拒绝 —— 这是
 *    "一段语言模型生成的 JSON" 与 "用户画布上的图表" 之间的那道边界；
 * 2. **合并**到现有的 `AnalysisProps`：通道整份替换；样式只覆盖给出的那几项；
 * 3. **校验**：字段名、聚合、Top N 的排序依据必须对得上这一版数据集的 schema。
 *    错在这里说清（中文、指明是哪一项），别等图落到画布上跑红了才发现。
 *
 * 值域口径与后端 `domain::chart_node::ChartNodeSpec::validate` 同一套：这里多挡一道
 * 是为了让模型拿到**能改的原因**，后端仍然是最终裁判。
 * 样式补丁在 `chartStyleEdit`，人话摘要在 `chartDescribe`。
 */
import type {
  AnalysisProps,
  ChartCalcField,
  ChartMark,
  ChartStyle,
  ChartYChannel,
} from '../pageLayoutApi'
import { chartStyleOf } from '../chartProps'
import type { PlanFilter } from '../queryPlan'
import { parseStylePatch } from './chartStyleEdit'

/** 画法白名单（与 `ChartMark` 一一对应）。 */
export const CHART_MARKS: readonly ChartMark[] = ['bar', 'line', 'area', 'pie', 'table']
/** 聚合白名单（与 Rust `Aggregation` 一一对应）。 */
export const CHART_AGGS = ['sum', 'avg', 'min', 'max', 'count', 'count_distinct'] as const
/** 筛选操作符白名单（与 Rust `FilterOp` 一一对应）。 */
export const CHART_FILTER_OPS = [
  'eq',
  'ne',
  'gt',
  'ge',
  'lt',
  'le',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'is_null',
  'is_not_null',
  'in',
  'not_in',
] as const

/** 通道上限（与 Rust `MAX_DIMS` / `MAX_VALUES` / `MAX_FILTERS` / `MAX_CALC` 同数）。 */
export const MAX_CHART_ROWS = 6
export const MAX_CHART_COLS = 6
export const MAX_CHART_VALUES = 8
export const MAX_CHART_FILTERS = 8
export const MAX_CHART_CALC = 4

const MAX_FILTER_VALUE_CHARS = 200
const MAX_FILTER_VALUES = 50
const NO_VALUE_OPS = new Set<string>(['is_null', 'is_not_null'])
const MULTI_OPS = new Set<string>(['in', 'not_in'])

export type ChartAgg = (typeof CHART_AGGS)[number]

/**
 * 模型能写的图表补丁。
 *
 * `create_chart` 是"在空图表上打补丁"，`update_chart` 是"在现有图表上打补丁" ——
 * 两者共用这一份形状，所以模型的写法在两种场景里一致。
 */
export interface ChartPatch {
  dataset_id?: string
  version_id?: string | null
  mark?: ChartMark
  rows?: string[]
  cols?: string[]
  values?: ChartYChannel[]
  topn?: boolean
  topn_n?: number | null
  topn_by?: ChartYChannel | null
  topn_group?: string | null
  topn_dir?: 'desc' | 'asc'
  filters?: PlanFilter[]
  calc?: ChartCalcField[]
  style?: Partial<ChartStyle>
}

/** 校验要用到的字段元信息（可见字段才进得来）。 */
export interface ChartFieldMeta {
  name: string
  dtype: string
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(message: string): never {
  throw new Error(message)
}

const isAgg = (v: unknown): v is ChartAgg =>
  typeof v === 'string' && (CHART_AGGS as readonly string[]).includes(v)

const isMark = (v: unknown): v is ChartMark =>
  typeof v === 'string' && (CHART_MARKS as readonly string[]).includes(v)

const isFilterOp = (v: unknown): v is PlanFilter['op'] =>
  typeof v === 'string' && (CHART_FILTER_OPS as readonly string[]).includes(v)

/** 文本通道：去空、去重、报重复（同一字段出现两次没有意义）。 */
function parseFieldList(raw: unknown, where: string, max: number): string[] {
  if (!Array.isArray(raw)) fail(`${where}必须是字符串数组`)
  if (raw.length > max) fail(`${where}最多 ${max} 个`)
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') fail(`${where}里有一项不是字符串`)
    const name = item.trim()
    if (!name) fail(`${where}里有空字段名`)
    if (out.includes(name)) fail(`${where}里「${name}」重复了`)
    out.push(name)
  }
  return out
}

function parseChannel(raw: unknown, where: string): ChartYChannel {
  if (!isRecord(raw)) fail(`${where}必须形如 {"field":"金额","agg":"sum"}`)
  const field = typeof raw['field'] === 'string' ? raw['field'].trim() : ''
  if (!field) fail(`${where}缺少 field`)
  const agg = raw['agg']
  if (agg !== undefined && agg !== null && !isAgg(agg)) {
    fail(`${where}的聚合方式不认识：${String(agg)}（可用：${CHART_AGGS.join(' / ')}）`)
  }
  return { field, agg: agg == null ? null : agg }
}

function parseChannelList(raw: unknown, where: string, max: number): ChartYChannel[] {
  if (!Array.isArray(raw)) fail(`${where}必须是数组`)
  if (raw.length > max) fail(`${where}最多 ${max} 个`)
  return raw.map((item, i) => parseChannel(item, `${where}第 ${i + 1} 项`))
}

function parseFilter(raw: unknown, i: number): PlanFilter {
  const where = `第 ${i + 1} 条筛选`
  if (!isRecord(raw)) fail(`${where}不是对象`)
  const field = typeof raw['field'] === 'string' ? raw['field'].trim() : ''
  if (!field) fail(`${where}还没选字段`)
  const op = raw['op']
  if (!isFilterOp(op)) {
    fail(`${where}的操作符不认识：${String(op)}（可用：${CHART_FILTER_OPS.join(' / ')}）`)
  }
  const rawValue = raw['value']
  if (rawValue !== undefined && rawValue !== null && typeof rawValue === 'object') {
    fail(`${where}的取值必须是文本或数字`)
  }
  const value = rawValue === undefined || rawValue === null ? null : String(rawValue)
  if (value !== null && value.length > MAX_FILTER_VALUE_CHARS) {
    fail(`${where}的取值最多 ${MAX_FILTER_VALUE_CHARS} 个字`)
  }
  const rawValues = raw['values']
  if (rawValues !== undefined && rawValues !== null && !Array.isArray(rawValues)) {
    fail(`${where}的候选值必须是数组`)
  }
  const values = (Array.isArray(rawValues) ? rawValues : [])
    .filter((v) => (typeof v === 'string' || typeof v === 'number') && String(v).trim() !== '')
    .map((v) => String(v).trim())
  if (values.length > MAX_FILTER_VALUES) fail(`${where}最多 ${MAX_FILTER_VALUES} 个候选值`)
  const caseSensitive = raw['case_sensitive']
  if (caseSensitive !== undefined && typeof caseSensitive !== 'boolean') {
    fail(`${where}的 case_sensitive 必须是布尔`)
  }
  const logic = raw['logic']
  if (logic !== undefined && logic !== 'and' && logic !== 'or') {
    fail(`${where}的 logic 只能是 and / or`)
  }

  // 没填完的条件**不能进图**：界面允许半条（还在打字），工具不允许 ——
  // 模型给的条件必须现在就能执行，否则就成了"看起来成功、图上是红的"。
  if (NO_VALUE_OPS.has(op)) {
    return { field, op, value: null, values: [], logic: logic ?? 'and' }
  }
  if (MULTI_OPS.has(op)) {
    if (values.length === 0) fail(`${where}（${op}）需要至少一个候选值`)
    return { field, op, value: null, values, logic: logic ?? 'and' }
  }
  if (value === null || value.trim() === '') fail(`${where}还没填取值`)
  return {
    field,
    op,
    value,
    values: [],
    case_sensitive: Boolean(caseSensitive),
    logic: logic ?? 'and',
  }
}

function parseCalc(raw: unknown, i: number): ChartCalcField {
  const where = `第 ${i + 1} 个计算字段`
  if (!isRecord(raw)) fail(`${where}不是对象`)
  const name = typeof raw['name'] === 'string' ? raw['name'].trim() : ''
  if (!name) fail(`${where}缺少名字`)
  const field = typeof raw['field'] === 'string' ? raw['field'].trim() : ''
  if (!field) fail(`${where}还没选字段`)
  const agg = raw['agg']
  if (!isAgg(agg)) fail(`${where}的聚合方式不认识：${String(agg)}`)
  const rawPartition = raw['partition_by']
  if (rawPartition !== undefined && rawPartition !== null && !Array.isArray(rawPartition)) {
    fail(`${where}的 partition_by 必须是字符串数组`)
  }
  const partitionBy = (Array.isArray(rawPartition) ? rawPartition : [])
    .filter((p): p is string => typeof p === 'string')
    .map((p) => p.trim())
    .filter(Boolean)
  return { name, field, agg, partition_by: partitionBy }
}

/**
 * 解析模型给的补丁。键白名单 + 类型校验，全部通过才返回。
 *
 * 通道（rows / cols / values）与筛选 / 计算字段都是**整份替换**语义：
 * 增量改一条筛选会让"第 3 条"这种指代变得不可靠，而整份替换在确认卡上也看得清。
 */
export function parseChartPatch(raw: unknown): ChartPatch {
  if (!isRecord(raw)) fail('图表补丁必须是一个对象')
  const out: ChartPatch = {}

  for (const [key, value] of Object.entries(raw)) {
    switch (key) {
      case 'dataset_id':
        if (typeof value !== 'string' || !value.trim()) fail('dataset_id 不能为空')
        out.dataset_id = value.trim()
        break
      case 'version_id':
        if (value !== null && typeof value !== 'string') fail('version_id 必须是字符串或 null')
        out.version_id = value === null ? null : value.trim() || null
        break
      case 'mark':
        if (!isMark(value)) fail(`画法只能是 ${CHART_MARKS.join(' / ')}`)
        out.mark = value
        break
      case 'rows':
        out.rows = parseFieldList(value, 'rows（行维度）', MAX_CHART_ROWS)
        break
      case 'cols':
        out.cols = parseFieldList(value, 'cols（列维度）', MAX_CHART_COLS)
        break
      case 'values':
        out.values = parseChannelList(value, 'values（指标）', MAX_CHART_VALUES)
        break
      case 'topn':
        if (typeof value !== 'boolean') fail('topn 必须是布尔')
        out.topn = value
        break
      case 'topn_n':
        if (value === null) out.topn_n = null
        else {
          if (typeof value !== 'number' || !Number.isInteger(value)) fail('topn_n 必须是整数')
          if (value < 1 || value > 1000) fail('topn_n 必须在 1–1000 之间')
          out.topn_n = value
        }
        break
      case 'topn_by':
        out.topn_by = value === null ? null : parseChannel(value, 'topn_by')
        break
      case 'topn_group':
        if (value !== null && typeof value !== 'string') fail('topn_group 必须是字符串或 null')
        out.topn_group = value === null ? null : value.trim() || null
        break
      case 'topn_dir':
        if (value !== 'desc' && value !== 'asc') fail('topn_dir 只能是 desc / asc')
        out.topn_dir = value
        break
      case 'filters': {
        if (!Array.isArray(value)) fail('filters 必须是数组')
        if (value.length > MAX_CHART_FILTERS) fail(`筛选最多 ${MAX_CHART_FILTERS} 条`)
        out.filters = value.map(parseFilter)
        break
      }
      case 'calc': {
        if (!Array.isArray(value)) fail('calc 必须是数组')
        if (value.length > MAX_CHART_CALC) fail(`计算字段最多 ${MAX_CHART_CALC} 个`)
        out.calc = value.map(parseCalc)
        break
      }
      case 'style':
        out.style = parseStylePatch(value)
        break
      default:
        fail(`不认识的图表参数「${key}」`)
    }
  }
  return out
}

/** 把这个补丁盖到现有图表上。通道整份替换，样式补齐后写回。 */
export function applyChartPatch(current: AnalysisProps, patch: ChartPatch): AnalysisProps {
  const next: AnalysisProps = {
    ...current,
    style: patch.style ? { ...chartStyleOf(current), ...patch.style } : chartStyleOf(current),
  }
  if (patch.dataset_id !== undefined) next.dataset_id = patch.dataset_id
  if (patch.version_id !== undefined) next.version_id = patch.version_id
  if (patch.mark !== undefined) next.mark = patch.mark

  // 新通道只写数组，并把旧键清空 —— 否则下次读又退回旧值（与右栏面板同一条口径）。
  if (patch.rows !== undefined || patch.cols !== undefined || patch.values !== undefined) {
    next.rows = patch.rows ?? []
    next.cols = patch.cols ?? []
    next.values = (patch.values ?? []).map((v) => ({ field: v.field, agg: v.agg ?? null }))
    next.x = null
    next.y = null
    next.split = null
    next.limit = null
  }
  if (patch.topn !== undefined) next.topn = patch.topn
  if (patch.topn_n !== undefined) next.topn_n = patch.topn_n
  if (patch.topn_by !== undefined) next.topn_by = patch.topn_by
  if (patch.topn_group !== undefined) next.topn_group = patch.topn_group
  if (patch.topn_dir !== undefined) next.topn_dir = patch.topn_dir
  if (patch.filters !== undefined) next.filters = patch.filters
  if (patch.calc !== undefined) next.calc = patch.calc
  return next
}
