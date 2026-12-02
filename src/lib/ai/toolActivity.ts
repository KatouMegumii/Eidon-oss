/**
 * 内置工具 → 过程组类目（2026-11-20 从 `processGroups` 拆出）。
 *
 * 工具面在长（数据 / 画布 / 图表 / 工作区），这张表也跟着长；单独一层是为了让
 * `processGroups` 只留"分组怎么折"，加工具不用再动那个文件。
 * 类目名沿用 DSH 的 `StepActivity`：read / query / write / edit / search …
 */
import type { StepActivity } from './processGroups'

/** 本仓工具（按语义归到 DSH 的类目上）。 */
const BUILTIN: Record<string, StepActivity> = {
  // 数据读
  get_dataset_profile: 'read',
  list_datasets: 'read',
  get_dataset: 'read',
  preview_dataset_rows: 'read',
  get_dataset_fields: 'read',
  get_dataset_usage: 'read',
  get_dataset_model: 'read',
  // 查询
  run_readonly_sql: 'query',
  preview_chart_data: 'query',
  // 数据集写
  create_dataset: 'write',
  update_dataset: 'edit',
  update_dataset_field: 'edit',
  update_dataset_model: 'edit',
  refresh_dataset: 'write',
  delete_dataset: 'edit',
  import_file_dataset: 'write',
  inspect_import_file: 'read',
  // 画布读 / 写
  get_page_layout: 'read',
  read_page: 'read',
  apply_canvas_patch: 'edit',
  get_chart: 'read',
  create_chart: 'edit',
  update_chart: 'edit',
  update_page_settings: 'edit',
  // 工作区
  list_pages: 'search',
  create_page: 'write',
  list_projects: 'read',
  open_page: 'search',
  rename_page: 'edit',
  delete_page: 'edit',
}

/** 认出来就返回类目；认不出返回 `undefined`（交给 DSH 同名表 / 兜底）。 */
export function builtinActivity(name: string): StepActivity | undefined {
  return BUILTIN[name]
}
