/**
 * 数据面工具（P7 · 工具面第一刀）。
 *
 * 这四个工具补的是"能查数"这条闭环：**列数据集 → 看版本 → 看几行值 → 跑只读 SQL**。
 * 在此之前 agent 只有 `get_dataset_profile`，它能说清"有哪些字段"，但回答不了
 * "上个月卖了多少" —— 那需要真的读数据。
 *
 * 四条口径与 `tools.ts` 一致，不另起一套：
 * 1. **只包已有命令**（`datasetApi` / `fileIngestApi` / `sqlApi`），不发明新能力；
 * 2. **有界且如实**：上限与截断规则在 `dataSummaries.ts` 的纯函数里，可单测；
 * 3. **只读 = `auto`**：这四个都不改用户的东西，所以不进确认通道；
 * 4. **SQL 只读**由后端强制（单条语句、表名限定为声明版本、超时、行数上限），
 *    这一层只再压一道"给模型看多少行"。
 *
 * SQL 文本会随工具调用进会话记录（用户可见、可审计）——这是有意的；但不写进应用日志。
 */
import { Type } from 'typebox'
import { datasetApi } from '../datasetApi'
import { fileIngestApi } from '../fileIngestApi'
import { sqlApi } from '../sqlApi'
import type { EidonTool } from './tools'
import {
  clamp,
  summarizeDataset,
  summarizeDatasets,
  summarizePreview,
  summarizeSqlRun,
  validateSources,
  MAX_CELL_CHARS,
  MAX_LISTED_DATASETS,
  MAX_LISTED_VERSIONS,
  MAX_PREVIEW_COLUMNS,
  MAX_PREVIEW_ROWS,
  MAX_SQL_LIMIT,
  MAX_SQL_ROWS,
  MAX_SQL_SOURCES,
  type DatasetDetailView,
  type DatasetListView,
  type RowsPreviewView,
  type SqlResultView,
} from './dataSummaries'

const listParams = Type.Object({
  query: Type.Optional(
    Type.String({
      description: '按名字或来源类型过滤（子串，不区分大小写）。省略 = 全部。',
    }),
  ),
})

export const listDatasetsTool: EidonTool<typeof listParams, DatasetListView> = {
  name: 'list_datasets',
  label: '查看数据集',
  description:
    '列出工作区里的数据集（不含已归档）：id、名字、来源、最新版本、行数、字段数、所属项目。' +
    `最多返回 ${MAX_LISTED_DATASETS} 个，超出部分用 omitted 表示"还有多少没列"。` +
    '需要**字段结构与质量**时用 get_dataset_profile；需要**看几行值**时用 preview_dataset_rows。',
  parameters: listParams,
  permission: 'auto',
  execute: async (_toolCallId, { query }) => {
    const all = await datasetApi.listAll(false)
    const view = summarizeDatasets(all, query)
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

const detailParams = Type.Object({
  dataset_id: Type.String({ description: '数据集的 id（不是版本 id）' }),
})

export const getDatasetTool: EidonTool<typeof detailParams, DatasetDetailView> = {
  name: 'get_dataset',
  label: '读取数据集详情',
  description:
    '读一个数据集的详情与**版本清单**（id / 序号 / 状态 / 行数 / 时间，新版本在前）。' +
    `最多列 ${MAX_LISTED_VERSIONS} 个版本，超出用 omitted 表示。` +
    'DatasetVersion 是**不可变**的：刷新会生成新版本，所以"最近变了什么"看版本清单，' +
    '不要假设同一个 version_id 的数据会变。要字段结构用 get_dataset_profile。',
  parameters: detailParams,
  permission: 'auto',
  execute: async (_toolCallId, { dataset_id }) => {
    const [dataset, versions] = await Promise.all([
      datasetApi.get(dataset_id),
      datasetApi.listVersions(dataset_id),
    ])
    const view = summarizeDataset(dataset, versions)
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

const previewParams = Type.Object({
  version_id: Type.String({ description: 'DatasetVersion 的 id' }),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: MAX_PREVIEW_ROWS,
      description: `看几行，1–${MAX_PREVIEW_ROWS}，默认 ${MAX_PREVIEW_ROWS}`,
    }),
  ),
  offset: Type.Optional(Type.Number({ minimum: 0, description: '从第几行开始，默认 0' })),
})

export const previewDatasetRowsTool: EidonTool<typeof previewParams, RowsPreviewView> = {
  name: 'preview_dataset_rows',
  label: '预览数据行',
  description:
    '看一个版本的前几行**真实数据**（最多 ' +
    `${MAX_PREVIEW_ROWS} 行 × ${MAX_PREVIEW_COLUMNS} 列，每格截断到 ${MAX_CELL_CHARS} 字）。` +
    '用来确认编码、日期格式、脏数据长什么样。**不要**拿它当统计：算数用 run_readonly_sql，' +
    '看结构用 get_dataset_profile。',
  parameters: previewParams,
  permission: 'auto',
  execute: async (_toolCallId, { version_id, limit, offset }) => {
    const take = clamp(limit ?? MAX_PREVIEW_ROWS, 1, MAX_PREVIEW_ROWS)
    const from = Math.max(0, offset ?? 0)
    const preview = await fileIngestApi.previewVersionData(version_id, {
      limit: take,
      offset: from,
    })
    const view = summarizePreview(version_id, preview, from)
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

const sqlParams = Type.Object({
  sources: Type.Array(
    Type.Object({
      version_id: Type.String({ description: 'DatasetVersion 的 id' }),
      alias: Type.Optional(
        Type.String({
          description: 'SQL 里的表名（字母/下划线开头，仅字母数字下划线）。省略则按顺序为 v1、v2…',
        }),
      ),
    }),
    {
      minItems: 1,
      maxItems: MAX_SQL_SOURCES,
      description: `要查询的版本，1–${MAX_SQL_SOURCES} 个；SQL 里只能引用这些表`,
    },
  ),
  sql: Type.String({
    description:
      '单条只读 SQL（SELECT / WITH）。表名用 sources 里的别名；列名用 get_dataset_profile 返回的字段名。',
  }),
  limit: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: MAX_SQL_LIMIT,
      description: `行数上限，1–${MAX_SQL_LIMIT}，默认 ${MAX_SQL_LIMIT}`,
    }),
  ),
})

export const runReadonlySqlTool: EidonTool<typeof sqlParams, SqlResultView> = {
  name: 'run_readonly_sql',
  label: '只读查询',
  description:
    '对**你声明的数据集版本**跑一段只读 SQL，用来真正算数（分组、聚合、排序、取前 N）。' +
    `sources 里每个版本注册成一张表（别名默认 v1、v2…，也可以自己给），SQL 里只能引用这些表；` +
    `最多 ${MAX_SQL_SOURCES} 个来源。只接受单条只读语句（SELECT / WITH），后端会强制超时与行数上限。` +
    `请求上限最高 ${MAX_SQL_LIMIT} 行，返回给模型的最多 ${MAX_SQL_ROWS} 行（多的置 truncated）。` +
    '`status: invalid` 表示 SQL 没通过校验（issues 里是原因），不是"查到 0 行"——不要把它当成空结果。' +
    '结果里的 quality 不是装饰：有标记就说明结果不完整。列名先用 get_dataset_profile 确认，不要猜。',
  parameters: sqlParams,
  permission: 'auto',
  execute: async (_toolCallId, { sources, sql, limit }) => {
    const { ids, aliases } = validateSources(sources)
    const take = clamp(limit ?? MAX_SQL_LIMIT, 1, MAX_SQL_LIMIT)
    const run = await sqlApi.run(ids, sql, take, aliases)
    const view = summarizeSqlRun(run)
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

/** 数据面工具（登记在 `builtinTools.ts` 的 `data` 组）。 */
export const dataTools: EidonTool[] = [
  listDatasetsTool,
  getDatasetTool,
  previewDatasetRowsTool,
  runReadonlySqlTool,
]
