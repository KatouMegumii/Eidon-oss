/**
 * 数据集的**编辑类**工具（2026-11-20 续 agent 工具面）。
 *
 * 从 `datasetTools` 拆出来：新建（要等导入任务）与"改已有的东西"是两种节奏，
 * 混在一个文件里会让"什么会等、什么立刻返回"看不出来。
 */
import { Type } from 'typebox'
import { datasetApi } from '../datasetApi'
import { queryClient } from '../queryClient'
import { queryScopes } from '../queryKeys'
import { versionFieldsQuery } from '../versionQueries'
import { currentView } from './currentView'
import type { EidonTool } from './tools'
import { describeDatasetUpdate, parseDatasetUpdate } from './datasetEdit'
import {
  describeFieldUpdate,
  displayConfigOfField,
  mergeDisplayConfig,
  parseFieldUpdate,
} from './datasetFieldEdit'
import { invalidateDataset } from './datasetTools'

/* ── 编辑数据集本身 ───────────────────────────────────────────────────── */

const updateParams = Type.Object({
  dataset_id: Type.String({ description: '数据集 id' }),
  name: Type.Optional(Type.String({ description: '新名字（改名）' })),
  archive: Type.Optional(
    Type.Boolean({ description: 'true = 归档（软删除，数据还在；不支持取消归档）' }),
  ),
  link: Type.Optional(
    Type.String({ description: 'add = 挂到项目 / remove = 从项目移除引用（需同时给 project_id）' }),
  ),
  project_id: Type.Optional(Type.String({ description: 'link 的目标项目 id；省略 = 当前项目' })),
})

export interface DatasetUpdateResult {
  dataset_id: string
  name: string
  /** 这次实际做了哪几件事（人话）。 */
  applied: string[]
}

export const updateDatasetTool: EidonTool<typeof updateParams, DatasetUpdateResult> = {
  name: 'update_dataset',
  label: '编辑数据集',
  description:
    '编辑数据集本身：改名（name）、归档（archive: true，从列表收起、数据还在）、' +
    '挂到项目 / 从项目移除引用（link: add / remove + project_id）。' +
    '**不支持**取消归档、永久删除、改导入配置 —— 这些直说做不到。' +
    '改字段（名字 / 类型 / 显隐 / 角色 / 显示格式）用 update_dataset_field。',
  parameters: updateParams,
  permission: 'ask',
  preview: (args) => {
    try {
      const parsed = parseDatasetUpdate(args ?? {})
      const projectId = parsed.projectId ?? currentView().project?.id ?? null
      return { text: describeDatasetUpdate({ ...parsed, projectId }) }
    } catch (err) {
      return { text: err instanceof Error ? err.message : '（无法预览这次改动）' }
    }
  },
  execute: async (_toolCallId, params) => {
    const raw = (params ?? {}) as Record<string, unknown>
    const parsed = parseDatasetUpdate(raw)
    const projectId = parsed.projectId ?? currentView().project?.id ?? null
    const applied: string[] = []

    if (parsed.name) {
      const renamed = await datasetApi.rename(parsed.datasetId, parsed.name)
      applied.push(`改名为「${renamed.name}」`)
    }
    if (parsed.archive) {
      await datasetApi.archive(parsed.datasetId)
      applied.push('已归档（从列表收起）')
    }
    if (parsed.link) {
      if (!projectId) {
        throw new Error('要挂到项目 / 从项目移除，得先说清是哪个项目（当前不在任何项目里）')
      }
      if (parsed.link === 'add') {
        await datasetApi.addLink(projectId, parsed.datasetId)
        applied.push(`已挂到项目 ${projectId}`)
      } else {
        const removed = await datasetApi.removeLink(projectId, parsed.datasetId)
        applied.push(removed ? `已从项目 ${projectId} 移除` : `项目 ${projectId} 本来就没引用它`)
      }
    }

    const dataset = await datasetApi.get(parsed.datasetId)
    invalidateDataset()
    const result: DatasetUpdateResult = {
      dataset_id: dataset.id,
      name: dataset.name,
      applied,
    }
    return {
      content: [{ type: 'text', text: `「${dataset.name}」：${applied.join('；')}` }],
      details: result,
    }
  },
}

/* ── 编辑字段 ─────────────────────────────────────────────────────────── */

const fieldParams = Type.Object({
  version_id: Type.String({ description: '字段所属的 DatasetVersion id（不是 dataset id）' }),
  field: Type.String({ description: '当前字段名（从 get_dataset_profile 拿）' }),
  name: Type.Optional(Type.String({ description: '改成的新字段名' })),
  dtype: Type.Optional(
    Type.String({
      description:
        '新类型：string / integer / decimal / float / boolean / json / date / time / timestamp',
    }),
  ),
  visible: Type.Optional(Type.Boolean({ description: '是否对下游（预览 / 图表）可见' })),
  role: Type.Optional(Type.String({ description: 'auto（按类型推断）/ dimension / measure' })),
  display: Type.Optional(
    Type.Object(
      {},
      {
        additionalProperties: true,
        description:
          '显示格式补丁（只写要改的键）：format（plain / thousands / percent / scientific）、' +
          'decimals（-1 自动 / 0–6）、thousands、null_display、align（auto / left / center / right）、' +
          'valign（top / center / bottom）、max_len（0–200）、prefix、suffix、wrap、' +
          'unit（none / k / m / b）、negative（minus / parens）、' +
          'date_format（iso / cn / us / short / datetime / time）、' +
          'boolean_style（yesno / check / truefalse / binary / custom）、boolean_true、boolean_false、' +
          'as_text。只改显示，不动数据。',
      },
    ),
  ),
})

export interface FieldUpdateResult {
  version_id: string
  field_id: string
  /** 改完之后的字段（名字 / 类型 / 显隐 / 角色）。 */
  field: {
    id: string
    name: string
    dtype: string
    visible: boolean
    role: string
  }
  applied: string[]
}

export const updateDatasetFieldTool: EidonTool<typeof fieldParams, FieldUpdateResult> = {
  name: 'update_dataset_field',
  label: '编辑数据集字段',
  description:
    '改一个 DatasetVersion 里**某个字段**的元数据：改名、换类型、显隐、角色（维度 / 度量），' +
    '以及显示格式（千分位 / 百分比 / 小数位 / 空值占位 / 对齐 / 前后缀 / 日期与布尔样式……）。' +
    '只改元数据，**不动 parquet 里的数据**。换类型前会拿真实数据试一遍，有转不过的行就拒绝并说多少行。' +
    '字段名要先从 get_dataset_profile（或「当前界面」的字段摘要）确认，别猜。',
  parameters: fieldParams,
  permission: 'ask',
  preview: (args) => {
    try {
      return { text: describeFieldUpdate(parseFieldUpdate(args ?? {})) }
    } catch (err) {
      return { text: err instanceof Error ? err.message : '（无法预览这次改动）' }
    }
  },
  execute: async (_toolCallId, params) => {
    const input = parseFieldUpdate(params ?? {})
    const all = await queryClient.fetchQuery(versionFieldsQuery(input.versionId))
    const exact = all.find((f) => f.name === input.field)
    const loose = all.filter((f) => f.name.toLowerCase() === input.field.toLowerCase())
    const target = exact ?? (loose.length === 1 ? loose[0] : undefined)
    if (!target) {
      throw new Error(
        `版本 ${input.versionId} 里没有字段「${input.field}」（字段名以 get_dataset_profile 为准）`,
      )
    }

    const applied: string[] = []
    // 换类型先拿数据试一遍：有转不过的行就整件事作废（不动任何字段）。
    if (input.dtype && input.dtype !== target.dtype) {
      const check = await datasetApi.validateFieldDtype(
        input.versionId,
        target.ordinal,
        input.dtype,
      )
      if (check.invalid_rows > 0) {
        throw new Error(
          `字段「${target.name}」有 ${check.invalid_rows} 行转不成 ${input.dtype}，已取消（先修数据或换类型）`,
        )
      }
    }
    if (input.name && input.name !== target.name) {
      await datasetApi.renameField(target.id, input.name)
      applied.push(`改名为「${input.name}」`)
    }
    if (input.dtype && input.dtype !== target.dtype) {
      await datasetApi.setFieldDtype(target.id, input.dtype)
      applied.push(`类型 ${target.dtype} → ${input.dtype}`)
    }
    if (input.visible !== null && input.visible !== target.visible) {
      await datasetApi.setFieldVisible(target.id, input.visible)
      applied.push(input.visible ? '已显示' : '已隐藏')
    }
    if (input.role && input.role !== (target.semantic_role ?? 'auto')) {
      await datasetApi.setFieldRole(target.id, input.role)
      applied.push(`角色 ${input.role}`)
    }
    if (input.display) {
      const merged = mergeDisplayConfig(displayConfigOfField(target), input.display)
      await datasetApi.setFieldDisplayConfig(target.id, merged)
      applied.push(`显示格式（${Object.keys(input.display).length} 项）`)
    }

    // 字段变了：字段摘要 / 样例 / 数据集详情都可能过期。
    void queryClient.invalidateQueries({ queryKey: queryScopes.versionFields })
    void queryClient.invalidateQueries({ queryKey: queryScopes.versionSample })
    void queryClient.invalidateQueries({ queryKey: queryScopes.datasetDetail })
    void queryClient.invalidateQueries({ queryKey: queryScopes.datasetUsage })
    void queryClient.invalidateQueries({ queryKey: queryScopes.chartQuery })

    const fields = await queryClient.fetchQuery({
      ...versionFieldsQuery(input.versionId),
      staleTime: 0,
    })
    const after = fields.find((f) => f.id === target.id) ?? target
    const result: FieldUpdateResult = {
      version_id: input.versionId,
      field_id: after.id,
      field: {
        id: after.id,
        name: after.name,
        dtype: after.dtype,
        visible: after.visible,
        role: after.semantic_role ?? 'auto',
      },
      applied,
    }
    return {
      content: [
        {
          type: 'text',
          text: `字段「${after.name}」：${applied.join('；') || '没有变化'}`,
        },
      ],
      details: result,
    }
  },
}

export const datasetEditTools = [updateDatasetTool, updateDatasetFieldTool]
