/**
 * 数据面工具的**纯投影**（P7 · 工具面第一刀）。
 *
 * 与 `tools.ts` 的 `summarizeProfile` / `summarizeLayout` 同一条口径：
 * API 返回的是完整形状，模型需要的是有界摘要。把这些压平/截断的规则放在纯函数里，
 * "上限是多少、超了怎么说"才是可单测的属性，而不是调用方的自觉。
 *
 * 工具本身在 `dataTools.ts`；这里不 import 任何工具，也不碰 React。
 */
import type { DatasetDetail, DatasetSummary, DatasetVersion } from '../datasetApi'
import type { DataPreview } from '../fileIngestApi'
import type { AnalysisRun } from '../queryPlan'

/** 一次列多少数据集 / 版本。 */
export const MAX_LISTED_DATASETS = 50
export const MAX_LISTED_VERSIONS = 20

/** 预览：行、列、每格字符数。 */
export const MAX_PREVIEW_ROWS = 20
export const MAX_PREVIEW_COLUMNS = 40
export const MAX_CELL_CHARS = 120

/** SQL：声明几个来源、最多跑多少行、给模型看多少行。 */
export const MAX_SQL_SOURCES = 3
export const MAX_SQL_LIMIT = 200
export const MAX_SQL_ROWS = 50

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

/** 单元格 → 一行文字：null 留空、字符串折叠空白、对象转 JSON，统一截断。 */
export function formatCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return clipCell(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return clipCell(JSON.stringify(value))
  } catch {
    return clipCell(String(value))
  }
}

const clipCell = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > MAX_CELL_CHARS ? `${flat.slice(0, MAX_CELL_CHARS)}…` : flat
}

/* ── 列表 ─────────────────────────────────────────────────────────────── */

export interface DatasetListItem {
  id: string
  name: string
  source_kind: string
  latest_version_id: string | null
  latest_version_num: number | null
  latest_status: string | null
  row_count: number | null
  field_count: number | null
  updated_at: string
  projects: string[]
}

export interface DatasetListView {
  /** 过滤后一共多少个（不是整个工作区）。 */
  total: number
  omitted: number
  datasets: DatasetListItem[]
}

/** 工作区数据集 → 模型能用的清单。过滤在截断**之前**做，否则"搜到了但被截掉"。 */
export function summarizeDatasets(all: readonly DatasetSummary[], query?: string): DatasetListView {
  const needle = (query ?? '').trim().toLowerCase()
  const matched = needle
    ? all.filter(
        (dataset) =>
          dataset.name.toLowerCase().includes(needle) ||
          dataset.source_kind.toLowerCase().includes(needle),
      )
    : all
  const kept = matched.slice(0, MAX_LISTED_DATASETS)
  return {
    total: matched.length,
    omitted: Math.max(0, matched.length - kept.length),
    datasets: kept.map((dataset) => ({
      id: dataset.id,
      name: dataset.name,
      source_kind: dataset.source_kind,
      latest_version_id: dataset.latest_version_id,
      latest_version_num: dataset.latest_version_num,
      latest_status: dataset.latest_status,
      row_count: dataset.latest_row_count,
      field_count: dataset.field_count,
      updated_at: dataset.updated_at,
      projects: dataset.referenced_by_project_names,
    })),
  }
}

/* ── 详情与版本 ───────────────────────────────────────────────────────── */

export interface DatasetVersionView {
  id: string
  version_num: number
  status: string
  row_count: number | null
  created_at: string
  ready_at: string | null
}

export interface DatasetDetailView {
  dataset: {
    id: string
    name: string
    source_kind: string
    archived: boolean
    latest_version_id: string | null
    latest_version_num: number | null
    latest_status: string | null
    latest_row_count: number | null
    updated_at: string
  }
  version_count: number
  omitted: number
  versions: DatasetVersionView[]
}

/** 详情 + 版本清单（新版本在前）。版本可能很多，只给最近的一批。 */
export function summarizeDataset(
  dataset: DatasetDetail,
  versions: readonly DatasetVersion[],
): DatasetDetailView {
  const kept = versions.slice(0, MAX_LISTED_VERSIONS)
  return {
    dataset: {
      id: dataset.id,
      name: dataset.name,
      source_kind: dataset.source_kind,
      archived: dataset.archived,
      latest_version_id: dataset.latest_version_id,
      latest_version_num: dataset.latest_version_num,
      latest_status: dataset.latest_status,
      latest_row_count: dataset.latest_row_count,
      updated_at: dataset.updated_at,
    },
    version_count: versions.length,
    omitted: Math.max(0, versions.length - kept.length),
    versions: kept.map((version) => ({
      id: version.id,
      version_num: version.version_num,
      status: version.status,
      row_count: version.row_count,
      created_at: version.created_at,
      ready_at: version.ready_at,
    })),
  }
}

/* ── 看几行真实值 ─────────────────────────────────────────────────────── */

export interface RowsPreviewView {
  version_id: string
  columns: Array<{ name: string; dtype: string }>
  rows: string[][]
  total_rows: number
  /** 这次之后还有没有别的行（按 offset + 返回行数判断）。 */
  truncated: boolean
  /** 列太多、只给了前 N 列。 */
  omitted_columns: number
}

export function summarizePreview(
  versionId: string,
  preview: DataPreview,
  offset: number,
): RowsPreviewView {
  const columns = preview.fields
    .slice(0, MAX_PREVIEW_COLUMNS)
    .map((field) => ({ name: field.name, dtype: field.dtype }))
  const rows = preview.rows.map((row) => columns.map((column) => formatCell(row[column.name])))
  return {
    version_id: versionId,
    columns,
    rows,
    total_rows: preview.total_rows,
    truncated: offset + rows.length < preview.total_rows,
    omitted_columns: Math.max(0, preview.fields.length - columns.length),
  }
}

/* ── 只读 SQL 的结果 ──────────────────────────────────────────────────── */

export interface SqlResultView {
  /** `invalid` = SQL 没通过后端校验（issues 里是原因），不是"查到 0 行"。 */
  status: 'succeeded' | 'invalid'
  columns: Array<{ name: string; dtype: string }>
  rows: string[][]
  /** 查询实际命中多少行（可能大于给模型看的行数）。 */
  row_count: number
  returned_rows: number
  truncated: boolean
  elapsed_ms: number
  quality: string[]
  issues: Array<{ target: string; code: string; message: string }>
}

export function summarizeSqlRun(run: AnalysisRun): SqlResultView {
  if (!run.data) {
    return {
      status: 'invalid',
      columns: [],
      rows: [],
      row_count: 0,
      returned_rows: 0,
      truncated: false,
      elapsed_ms: 0,
      quality: [],
      issues: run.issues.map((issue) => ({
        target: issue.target,
        code: issue.code,
        message: issue.message,
      })),
    }
  }

  const { data } = run
  const columns = data.columns.map((column) => ({ name: column.name, dtype: column.dtype }))
  const rows = data.rows.slice(0, MAX_SQL_ROWS).map((row) => row.map(formatCell))
  const failed = data.run.status === 'failed'
  return {
    status: failed ? 'invalid' : 'succeeded',
    columns,
    rows,
    row_count: data.run.row_count,
    returned_rows: rows.length,
    truncated: data.run.status === 'truncated' || rows.length < data.run.row_count,
    elapsed_ms: data.run.elapsed_ms,
    quality: data.quality.map((note) => note.message),
    issues: failed
      ? [{ target: 'sql', code: 'query_failed', message: data.run.error ?? '查询失败' }]
      : [],
  }
}

/* ── SQL 来源校验 ─────────────────────────────────────────────────────── */

const ALIAS_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

/** 校验来源与别名：宁可在这里报错，也不要把半截 SQL 送到后端。 */
export function validateSources(sources: ReadonlyArray<{ version_id: string; alias?: string }>): {
  ids: string[]
  aliases: string[] | undefined
} {
  if (sources.length < 1 || sources.length > MAX_SQL_SOURCES) {
    throw new Error(`sources 需要 1–${MAX_SQL_SOURCES} 个版本`)
  }
  const ids = sources.map((source) => source.version_id.trim()).filter((id) => id.length > 0)
  if (ids.length !== sources.length) throw new Error('sources 里有空的 version_id')
  if (new Set(ids).size !== ids.length) throw new Error('sources 里有重复的 version_id')

  const aliases = sources.map((source) => source.alias?.trim() ?? '')
  const given = aliases.filter((alias) => alias.length > 0)
  if (given.length === 0) return { ids, aliases: undefined }
  if (given.length !== sources.length) throw new Error('要么每个来源都给别名，要么都不给')
  if (new Set(given).size !== given.length) throw new Error('别名不能重复')
  for (const alias of given) {
    if (!ALIAS_RE.test(alias)) {
      throw new Error(`别名不合法：${alias}（字母/下划线开头，仅字母数字下划线）`)
    }
  }
  return { ids, aliases: given }
}
