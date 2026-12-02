/**
 * 数据集的**只读检查**工具（2026-11-20 续 agent 工具面）。
 *
 * 补的两件事：
 * - `get_dataset_fields`：这一版**可见字段**的名字 / 类型 / 角色（维度还是度量）。
 *   图表通道、SQL、筛选都要按它来；`get_dataset_profile` 太重（逐列画像），
 *   这里只给"能选哪些列、该放哪一路"；
 * - `get_dataset_usage`：这个数据集被哪些项目引用、有几个版本 / 导入任务。
 *   删之前、或者回答"这张表还能不能删"时用。
 */
import { Type } from 'typebox'
import { datasetApi } from '../datasetApi'
import { queryClient } from '../queryClient'
import { effectiveRole } from '../semanticRole'
import { versionFieldsQuery } from '../versionQueries'
import type { EidonTool } from './tools'

/** 一次列多少字段（版本 schema 一般几十个；超了如实说）。 */
export const MAX_FIELDS = 300

const fieldsParams = Type.Object({
  version_id: Type.String({ description: 'DatasetVersion 的 id（不是 dataset id）' }),
  include_hidden: Type.Optional(
    Type.Boolean({ description: '是否连隐藏字段一起给（默认 false：只给能用的可见字段）' }),
  ),
})

export interface DatasetFieldsView {
  version_id: string
  total: number
  omitted: number
  fields: Array<{
    name: string
    dtype: string
    /** 生效角色（auto 已按 dtype 推断过）。 */
    role: 'dimension' | 'measure'
    /** 用户显式设过的角色（`auto` = 没设过）。 */
    role_setting: string
    visible: boolean
    display_format: string
  }>
}

export const getDatasetFieldsTool: EidonTool<typeof fieldsParams, DatasetFieldsView> = {
  name: 'get_dataset_fields',
  label: '查看数据集字段',
  description:
    '读一版数据集的字段清单：名字、类型、角色（维度 / 度量）、是否可见、数值显示格式。' +
    '画图表、写 SQL、设筛选之前用它确认"有哪些列、该放行还是放值"；' +
    '要空值率 / 均值 / 样例这类画像素描用 get_dataset_profile，要看几行真实数据用 preview_dataset_rows。' +
    `一次最多 ${MAX_FIELDS} 个字段，超了用 omitted 如实说。`,
  parameters: fieldsParams,
  permission: 'auto',
  execute: async (_toolCallId, { version_id, include_hidden }) => {
    const all = await queryClient.fetchQuery(versionFieldsQuery(version_id))
    const kept = all
      .filter((f) => include_hidden === true || f.visible !== false)
      .slice(0, MAX_FIELDS)
    const view: DatasetFieldsView = {
      version_id,
      total: all.length,
      omitted: Math.max(
        0,
        all.filter((f) => include_hidden === true || f.visible !== false).length - kept.length,
      ),
      fields: kept.map((f) => ({
        name: f.name,
        dtype: f.dtype,
        role: effectiveRole(f),
        role_setting: f.semantic_role ?? 'auto',
        visible: f.visible !== false,
        display_format: f.display_format ?? 'plain',
      })),
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

const usageParams = Type.Object({
  dataset_id: Type.String({ description: '数据集 id' }),
})

export interface DatasetUsageView {
  dataset_id: string
  reference_count: number
  projects: string[]
  version_count: number
  ready_version_count: number
  import_job_count: number
}

export const getDatasetUsageTool: EidonTool<typeof usageParams, DatasetUsageView> = {
  name: 'get_dataset_usage',
  label: '查看数据集引用',
  description:
    '看一个数据集被哪些项目引用、有几个版本 / 就绪版本 / 导入任务。' +
    '回答"这个数据集能不能删 / 谁在用"之前先查它；真要删用 delete_dataset（会二次确认）。',
  parameters: usageParams,
  permission: 'auto',
  execute: async (_toolCallId, { dataset_id }) => {
    const usage = await datasetApi.usage(dataset_id)
    const view: DatasetUsageView = {
      dataset_id: usage.dataset_id,
      reference_count: usage.reference_count,
      projects: usage.referenced_by_project_names,
      version_count: usage.version_count,
      ready_version_count: usage.ready_version_count,
      import_job_count: usage.import_job_count,
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

export const datasetInspectTools = [getDatasetFieldsTool, getDatasetUsageTool]
