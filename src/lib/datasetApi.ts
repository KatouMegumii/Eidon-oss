import { invoke } from './invoke'
import type { DisplayAlign, DisplayValign } from './displayFormat'
import type { SemanticRole } from './semanticRole'

// 角色类型从 `semanticRole` 走（纯逻辑那份），这里只做转出，方便字段 DTO 的调用方一处 import。
export type { SemanticRole } from './semanticRole'

/**
 * 数据集的来源类型。`derived` = **复合**：数据不是从外部导进来的，而是由别的数据集的
 * 版本算出来的（§4A：复合的产物就是一份普通数据集，所以它能在列表里出现、被项目引用、
 * 被分析、上页面）。
 *
 * **开放字符串**（OS-01）：内核只认 `file` / `manual` / `derived`，其余是连接器注册的
 * `kind`（`lib/connectorRegistry` 的 `registerSourceRenderer`），查不到就按通用兜底显示。
 */
export type SourceKind = 'file' | 'manual' | 'derived' | (string & {})
export type VersionStatus = 'creating' | 'ready' | 'failed'

export interface DatasetVersion {
  id: string
  dataset_id: string
  version_num: number
  status: VersionStatus
  row_count: number | null
  file_path: string | null
  error_message: string | null
  created_at: string
  ready_at: string | null
}

/** Numeric display format inferred at import. */
export type DisplayFormat = 'plain' | 'thousands' | 'percent' | 'scientific'

/** The complete set of field-level DISPLAY metadata — the single shared
 *  shape between the dataset-detail editor (`setFieldDisplayConfig`) and the
 *  import wizard's per-column `FieldOverride`. Never affects stored data. */
export interface FieldDisplayConfig {
  display_format: DisplayFormat
  /** >=0 fixed, -1 auto. */
  display_decimals: number
  display_thousands: boolean
  /** Custom NULL placeholder (free text; "dash"/"blank" legacy). */
  null_display: string
  display_align: DisplayAlign
  display_valign: DisplayValign
  /** 0 = no limit. */
  display_max_len: number
  display_prefix: string
  display_suffix: string
  display_wrap: boolean
  /** Numeric unit abbreviation: none/k/m/b. */
  display_unit: string
  /** Negative style: minus/parens. */
  display_negative: string
  /** Date display preset: iso/cn/us/short/datetime/time. */
  display_date_format: string
  /** Boolean display style: yesno/check/truefalse/binary/custom. */
  display_boolean_style: string
  display_boolean_true: string
  display_boolean_false: string
  /** Render the value as plain text regardless of dtype. */
  display_as_text: boolean
}

/** A persisted schema field (from `dataset_fields`) — editable metadata. */
export interface DatasetField {
  id: string
  version_id: string
  name: string
  dtype: string
  nullable: boolean
  ordinal: number
  /** Whether the field is exposed to downstream consumers (preview/analytics). */
  visible: boolean
  /** Display format inferred with the dtype. */
  display_format?: DisplayFormat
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
  /**
   * 角色：维度 / 度量 / 自动（Rust `SemanticRole`）。
   *
   * `auto` = 没设过，按 dtype 推断（数值 → 度量，其余 → 维度）。
   * 界面要区分「我设的」和「它猜的」，所以保留三态；生效值用 `effectiveRole`。
   */
  semantic_role?: SemanticRole
}

export interface DatasetSummary {
  id: string
  name: string
  source_kind: SourceKind
  latest_version_id: string | null
  latest_version_num: number | null
  latest_status: VersionStatus | null
  /**
   * Latest version's import-job status (pending/running/completed/failed/
   * cancelled/interrupted) — the source of truth for the 导入状态 column.
   * null when no version/job exists; the UI falls back to `latest_status`.
   */
  import_status: string | null
  latest_row_count: number | null
  /** Number of schema fields on the latest version (null/0 when not ready). */
  field_count: number | null
  updated_at: string
  /** Number of projects referencing this dataset (workspace model). */
  reference_count: number
  /** Names of the referencing projects (display only). */
  referenced_by_project_names: string[]
}

/** Full workspace dataset DTO (from `get_dataset`). */
export interface DatasetDetail {
  id: string
  name: string
  source_kind: SourceKind
  latest_version_id: string | null
  latest_version_num: number | null
  latest_status: VersionStatus | null
  latest_row_count: number | null
  created_at: string
  updated_at: string
  archived: boolean
}

/** Typed usage/dependency summary (from `dataset_usage`). */
export interface DatasetUsage {
  dataset_id: string
  reference_count: number
  referenced_by_projects: string[]
  referenced_by_project_names: string[]
  has_versions: boolean
  version_count: number
  ready_version_count: number
  has_import_jobs: boolean
  import_job_count: number
}

/** Import-time source snapshot (from `get_dataset_source_detail`) — the
 *  lineage graph renders this instead of reading the source live. */
export interface DatasetSourceDetail {
  id: string
  dataset_id: string
  source_kind: SourceKind
  file_path: string | null
  file_name: string | null
  file_size_bytes: number | null
  /** Unix-epoch seconds (string) captured at import time. */
  file_modified_at: string | null
  encoding: string | null
  sheet_name: string | null
  delimiter: string | null
  paste_preview: string | null
  mcp_query: string | null
  mcp_connection: string | null
  /**
   * 插件来源自己记的那份快照（报表、筛选…），由插件在后端读出、插件注册的渲染器解读。
   * 内核不认识里面是什么；插件没装或内核来源时是 `null`。
   */
  origin?: Record<string, unknown> | null
  /** 源端按自身上限截断过：数据集不是全量（插件给出）。 */
  source_truncated?: boolean
  created_at: string
  updated_at: string
}

export const datasetApi = {
  create: (projectId: string, name: string, sourceKind: SourceKind) =>
    invoke<DatasetSummary>('create_dataset', {
      args: { project_id: projectId, name, source_kind: sourceKind },
    }),

  /** Create a workspace dataset without any project link (global entry). */
  createWorkspace: (name: string, sourceKind: SourceKind) =>
    invoke<DatasetSummary>('create_workspace_dataset', {
      args: { name, source_kind: sourceKind },
    }),

  /** Discard a `creating` version that never received data (wizard cancel). */
  deleteCreatingVersion: (versionId: string) =>
    invoke<void>('delete_creating_version', { version_id: versionId }),

  /** Rename a workspace dataset. */
  rename: (datasetId: string, name: string) =>
    invoke<{ id: string; name: string }>('rename_dataset', { dataset_id: datasetId, name }),

  /** Archive (soft delete) a workspace dataset. */
  archive: (datasetId: string) => invoke<void>('archive_dataset', { dataset_id: datasetId }),

  /** Permanently delete a dataset — rejected while any project references it. */
  remove: (datasetId: string) => invoke<DatasetUsage>('delete_dataset', { dataset_id: datasetId }),

  /** Delete a dataset that has no versions yet (wizard cancel before import). */
  deleteDatasetWithoutVersions: (datasetId: string) =>
    invoke<void>('delete_dataset_without_versions', { dataset_id: datasetId }),

  list: (projectId: string) => invoke<DatasetSummary[]>('list_datasets', { project_id: projectId }),

  /** Workspace-wide dataset list (global datasets page). */
  listAll: (includeArchived = false) =>
    invoke<DatasetSummary[]>('list_all_datasets', { include_archived: includeArchived }),

  /** Import-time source snapshot for the lineage graph. */
  getSourceDetail: (datasetId: string): Promise<DatasetSourceDetail | null> =>
    invoke<DatasetSourceDetail | null>('get_dataset_source_detail', { dataset_id: datasetId }),

  /** Single dataset detail (workspace DTO). */
  get: (datasetId: string) => invoke<DatasetDetail>('get_dataset', { dataset_id: datasetId }),

  /** All versions of a dataset, newest first (for the version switcher). */
  listVersions: (datasetId: string) =>
    invoke<DatasetVersion[]>('list_dataset_versions', { dataset_id: datasetId }),

  /** A version's schema fields (with ids/ordinals) for the field editor. */
  listVersionFields: (versionId: string) =>
    invoke<DatasetField[]>('list_version_fields', { version_id: versionId }),

  /** Rename a schema field (metadata only). */
  renameField: (fieldId: string, name: string) =>
    invoke<DatasetField>('rename_dataset_field', { field_id: fieldId, name }),

  /** Change a schema field's dtype (metadata only). */
  setFieldDtype: (fieldId: string, dtype: string) =>
    invoke<DatasetField>('set_dataset_field_dtype', { field_id: fieldId, dtype }),

  /** Show/hide a schema field (metadata only — keeps the row for re-show). */
  setFieldVisible: (fieldId: string, visible: boolean) =>
    invoke<DatasetField>('set_dataset_field_visible', { field_id: fieldId, visible }),

  /**
   * 设字段角色（维度 / 度量 / 自动）。只改元数据，物理列不动。
   *
   * 角色决定它在选择器里排哪一组、默认聚合怎么给；**不是查询约束** ——
   * 能不能 GROUP BY / SUM 由 dtype 决定（见 Rust `query_plan::validate`）。
   */
  setFieldRole: (fieldId: string, role: SemanticRole) =>
    invoke<DatasetField>('set_dataset_field_semantic_role', { field_id: fieldId, role }),

  /** Update a field's display format (style/decimals/thousands). */
  setFieldDisplayFormat: (fieldId: string, format: string, decimals: number, thousands: boolean) =>
    invoke<DatasetField>('set_dataset_field_display_format', {
      field_id: fieldId,
      format,
      decimals,
      thousands,
    }),

  /** Update the field's custom NULL placeholder (free text). */
  setFieldNullDisplay: (fieldId: string, nullDisplay: string) =>
    invoke<DatasetField>('set_dataset_field_null_display', {
      field_id: fieldId,
      null_display: nullDisplay,
    }),

  /** Update the field's display alignment + max display length. */
  setFieldDisplayLayout: (fieldId: string, align: DisplayAlign, maxLen: number) =>
    invoke<DatasetField>('set_dataset_field_display_layout', {
      field_id: fieldId,
      align,
      max_len: maxLen,
    }),

  /** Update the field's text display metadata (prefix/suffix/wrap). */
  setFieldTextDisplay: (fieldId: string, prefix: string, suffix: string, wrap: boolean) =>
    invoke<DatasetField>('set_dataset_field_text_display', {
      field_id: fieldId,
      prefix,
      suffix,
      wrap,
    }),

  /** Update ALL of a field's display metadata in one call (the single entry
   *  point used by the unified field editor). */
  setFieldDisplayConfig: (fieldId: string, config: FieldDisplayConfig) =>
    invoke<DatasetField>('set_dataset_field_display_config', {
      field_id: fieldId,
      config,
    }),

  /** Validate a dtype change against real data; returns { invalid_rows }. */
  validateFieldDtype: (versionId: string, ordinal: number, dtype: string) =>
    invoke<{ invalid_rows: number }>('validate_field_dtype', {
      version_id: versionId,
      ordinal,
      dtype,
    }),

  /** Typed usage/dependency summary for a dataset. */
  usage: (datasetId: string) => invoke<DatasetUsage>('dataset_usage', { dataset_id: datasetId }),

  /** Add an existing workspace dataset to a project (only creates the link). */
  addLink: (projectId: string, datasetId: string, alias?: string | null) =>
    invoke<void>('add_project_dataset_link', {
      args: { project_id: projectId, dataset_id: datasetId, alias: alias ?? null },
    }),

  /** Remove a project's reference (other projects unaffected). */
  removeLink: (projectId: string, datasetId: string) =>
    invoke<boolean>('remove_project_dataset_link', {
      args: { project_id: projectId, dataset_id: datasetId },
    }),

  createVersion: (datasetId: string, projectId: string) =>
    invoke<DatasetVersion>('create_dataset_version', {
      dataset_id: datasetId,
      project_id: projectId,
    }),
}
