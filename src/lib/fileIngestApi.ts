import type { SemanticRole } from './datasetApi'
import { invoke } from './invoke'
import type { DisplayAlign, DisplayValign } from './displayFormat'
import type { QualityNote } from './quality'

export type FieldDtype =
  | 'string'
  | 'integer'
  | 'decimal'
  | 'float'
  | 'boolean'
  | 'json'
  | 'date'
  | 'time'
  | 'timestamp'
  | 'unknown'

export interface SchemaField {
  name: string
  dtype: FieldDtype
  nullable: boolean
  /** Display format inferred with the dtype. */
  display_format?: 'plain' | 'thousands' | 'percent' | 'scientific'
  /** Display decimals: >=0 fixed, -1 auto. */
  display_decimals?: number
  /** Thousands separator toggle for display. */
  display_thousands?: boolean
  /** Custom NULL placeholder (free text, e.g. "-", "空白", "NULL"). */
  null_display?: string
  /** Display alignment: auto/left/center/right. */
  display_align?: DisplayAlign
  /** Display vertical alignment: top/center/bottom. */
  display_valign?: DisplayValign
  /** Max display length (0 = no limit). */
  display_max_len?: number
  /** Text prefix (display layer only). */
  display_prefix?: string
  /** Text suffix (display layer only). */
  display_suffix?: string
  /** Text wrap: true = multi-line, false = single line with … truncation. */
  display_wrap?: boolean
  /** Numeric unit abbreviation: none/k/m/b. */
  display_unit?: string
  /** Negative style: minus/parens. */
  display_negative?: string
  /** Date display preset: iso/cn/us/short/datetime/time. */
  display_date_format?: string
  /** Boolean display style: yesno/check/truefalse/binary/custom. */
  display_boolean_style?: string
  display_boolean_true?: string
  display_boolean_false?: string
  /** Render the value as plain text regardless of dtype. */
  display_as_text?: boolean
  /** 角色：auto（按 dtype 推断）/ dimension / measure。 */
  semantic_role?: SemanticRole
}

export interface FieldOverride {
  /** Zero-based column index in the source table. */
  ordinal: number
  name?: string | null
  dtype?: FieldDtype | null
  /** Display format override (style/decimals/thousands). */
  display_format?: 'plain' | 'thousands' | 'percent' | 'scientific' | null
  display_decimals?: number | null
  display_thousands?: boolean | null
  null_display?: string | null
  display_align?: DisplayAlign | null
  display_valign?: DisplayValign | null
  display_max_len?: number | null
  display_prefix?: string | null
  display_suffix?: string | null
  display_wrap?: boolean | null
  display_unit?: string | null
  display_negative?: string | null
  display_date_format?: string | null
  display_boolean_style?: string | null
  display_boolean_true?: string | null
  display_boolean_false?: string | null
  display_as_text?: boolean | null
  /** 角色覆盖。**只有用户真的选过才发**，`null`/缺省 = 让后端推断。 */
  semantic_role?: SemanticRole | null
}

export interface ImportConfig {
  /** XLSX sheet to read; None = first sheet (ignored for non-xlsx). */
  sheet_name?: string | null
  /** 1-based header row (default 1). */
  header_row?: number
  /** 1-based first data row (default header_row + 1). */
  data_start_row?: number
  fields?: FieldOverride[]
  /** For pasted text: "\t" or ",". */
  delimiter?: string | null
  /** Text encoding of a CSV/TSV source file ("utf-8"/"gbk"/"gb18030"). */
  encoding?: string | null
  /** For pasted text: raw payload. */
  paste_text?: string | null
  /** For file sources: absolute path. */
  file_path?: string | null
}

export function defaultImportConfig(): ImportConfig {
  return { header_row: 1, data_start_row: 2, fields: [] }
}

/**
 * 插件来源的来源事实（随 `start_file_import` 带下去）：哪个来源 + 它自己那份结构。
 * 内核不解析 `detail`，由 Rust 侧对应的插件验；插件没装 → 命令直接报错。
 */
export interface ImportOrigin {
  source_kind: string
  detail: unknown
}

export interface SheetInfo {
  name: string
  row_count: number
  col_count: number
  sample: string[][]
  merged_cells: number
}

export interface TablePreview {
  source_name: string
  sheet: string | null
  total_rows: number
  schema: SchemaField[]
  rows: Record<string, unknown>[]
  warnings: string[]
}

/** Filesystem stats for the file-info card (no parsing). */
export interface ImportFileMetadata {
  size_bytes: number
  modified_secs: number | null
}

export interface DataPreview {
  fields: SchemaField[]
  rows: Record<string, unknown>[]
  /** Rows matching the current filter (for pagination). */
  total_rows: number
}

/** P1: bounded quality profile for a ready version (computed in DuckDB). */
export interface TopValue {
  value: string
  count: number
}

export interface FieldProfile {
  name: string
  dtype: string
  null_count: number
  null_ratio: number
  unique_count: number
  min: string | null
  max: string | null
  top_values: TopValue[]
  /** 文本/JSON：最长字符串长度（字符数）。 */
  max_len: number | null
  /** 文本/JSON：最短 / 平均字符串长度。 */
  min_len: number | null
  avg_len: number | null
  /** 数值：均值 / 中位数 / 总体标准差 / 四分位数 Q1、Q3 / 总和。 */
  mean: number | null
  median: number | null
  stddev: number | null
  q1: number | null
  q3: number | null
  sum: number | null
  /** 数值：动态分桶直方图（Data Wrangler 算法，每桶含区间与频数）。 */
  histogram: HistBin[] | null
  /** 布尔：TRUE / FALSE 计数。 */
  bool_true_count: number | null
  bool_false_count: number | null
}

/** 直方图单桶：左闭右开区间 [from, to)（最大桶含端点）。 */
export interface HistBin {
  from: string
  to: string
  count: number
}

export interface VersionProfile {
  version_id: string
  row_count: number
  field_count: number
  fields: FieldProfile[]
  /** 一等的"结果不完整"标记（P5 统一形状）：profile 没覆盖全部字段时非空。 */
  quality: QualityNote[]
}

/** 筛选操作符（对齐 Data Wrangler；后端白名单，逐类参数绑定）。 */
export type FilterOp =
  | 'equals'
  | 'notequals'
  | 'greater'
  | 'greaterorequal'
  | 'less'
  | 'lessorequal'
  | 'between'
  | 'contains'
  | 'notcontains'
  | 'startswith'
  | 'endswith'
  | 'empty'
  | 'nonempty'
  | 'missing'
  | 'nonmissing'

export interface PreviewSort {
  column: string
  dir?: 'asc' | 'desc'
  nulls_first?: boolean
}

/** 组内条件：一个「条件」= 操作符 + 值（共享所属筛选器的列），第 2 条起可带 and/or。 */
export interface PreviewFilterCondition {
  op?: FilterOp
  value?: string
  /** 组内连接词（第 2 条条件起）：and（默认）/ or。 */
  logic?: 'and' | 'or'
  /** 区分大小写（字符串匹配）：默认 false（不区分 = ILIKE）。 */
  case_sensitive?: boolean
}

/** 一个「筛选器」= 一个字段(组) + 其若干条件（组内 and/or 组合）。
 *  多个筛选器之间用组连接词 logic 组合（每组一个括号、组间以该组连接词连接），等价格式：G1 ∧/∨ G2 ∧/∨ … */
export interface PreviewFilter {
  column: string
  /** 组间连接词（第 2 个筛选器起）：and（默认）/ or，连接本组与上一个筛选器。 */
  logic?: 'and' | 'or'
  /** 该字段下的条件列表（第 1 条无连接词，后续按各自 logic 连接）。 */
  conditions: PreviewFilterCondition[]
}

export interface PreviewOptions {
  offset?: number
  limit?: number
  /** 多列排序（一组排序键，按顺序应用）。 */
  sorts?: PreviewSort[]
  /** 多条件筛选（Data Wrangler：多个「筛选器」= 字段组，组内 and/or，组间和/或组合）。 */
  filters?: PreviewFilter[]
  /** true 保留匹配行，false 取反（移除匹配行）。默认 true。 */
  keep_matching?: boolean
}

export const fileIngestApi = {
  pickFile: (): Promise<string | null> => invoke<string | null>('pick_import_file'),

  fileMetadata: (filePath: string): Promise<ImportFileMetadata | null> =>
    invoke<ImportFileMetadata | null>('import_file_metadata', { file_path: filePath }),

  xlsxSheets: (filePath: string): Promise<SheetInfo[]> =>
    invoke<SheetInfo[]>('xlsx_sheets', { file_path: filePath }),

  previewFile: (filePath: string, config?: ImportConfig | null): Promise<TablePreview> =>
    invoke<TablePreview>('preview_import_file', {
      file_path: filePath,
      config: config ?? null,
    }),

  previewPaste: (
    text: string,
    delimiter?: string | null,
    config?: ImportConfig | null,
  ): Promise<TablePreview> =>
    invoke<TablePreview>('preview_paste_text', {
      text,
      delimiter: delimiter ?? null,
      config: config ?? null,
    }),

  /**
   * 给一组「还是文本」的行列推字段（dtype + 显示格式），**与导入落库时同一份推断**。
   *
   * 查询结果与报表导出这类来源的预览走它：以前这两条路是前端自己推的，
   * 只推 dtype、显示格式等导入时才由后端再推一遍 —— 第二步看到的与存下来的因此不一致。
   * 拿到的字段又会作为 overrides 一起提交，所以「看到的 = 存下的」。
   */
  previewFields: (columns: string[], rows: (string | null)[][]): Promise<SchemaField[]> =>
    invoke<SchemaField[]>('preview_fields', {
      columns,
      // 后端要的是纯文本：与导入时的 TSV/CSV 单元格一模一样（null → 空串）
      rows: rows.map((r) => r.map((v) => (v == null ? '' : String(v)))),
    }),

  /**
   * Start a file import job.
   *
   * `origin` is present only when the file is a temporary export of a plugin
   * source: the job then records that source's own origin (validated by the
   * plugin on the Rust side) instead of the throwaway file path.
   */
  startFileImport: (
    datasetId: string,
    versionId: string,
    filePath: string,
    config?: ImportConfig | null,
    origin?: ImportOrigin | null,
  ) =>
    invoke<import('./importJobApi').ImportJob>('start_file_import', {
      args: {
        dataset_id: datasetId,
        version_id: versionId,
        file_path: filePath,
        config: config ?? null,
        origin: origin ?? null,
      },
    }),

  startPasteImport: (
    datasetId: string,
    versionId: string,
    text: string,
    delimiter: string,
    config?: ImportConfig | null,
  ) =>
    invoke<import('./importJobApi').ImportJob>('start_paste_import', {
      args: {
        dataset_id: datasetId,
        version_id: versionId,
        text,
        delimiter,
        config: config ?? null,
      },
    }),

  saveImportConfig: (datasetId: string, config: ImportConfig): Promise<void> =>
    invoke<void>('save_import_config', { dataset_id: datasetId, config }),

  getImportConfig: (datasetId: string): Promise<ImportConfig | null> =>
    invoke<ImportConfig | null>('get_import_config', { dataset_id: datasetId }),

  previewVersionData: (versionId: string, opts: PreviewOptions = {}): Promise<DataPreview> =>
    invoke<DataPreview>('preview_version_data', {
      version_id: versionId,
      query: {
        offset: opts.offset,
        limit: opts.limit,
        sorts: opts.sorts,
        filters: opts.filters,
        keep_matching: opts.keep_matching,
      },
    }),

  /** P1: bounded quality profile (null ratio / unique / range / top values). */
  profileVersion: (versionId: string): Promise<VersionProfile> =>
    invoke<VersionProfile>('profile_version', { version_id: versionId }),
}
