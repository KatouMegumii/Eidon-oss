/**
 * 数据集的**加工定义 + 生命周期**工具（2026-11-20 续 agent 工具面）。
 *
 * 补上"建完之后还能不能继续维护"这一段：
 * - `get_dataset_model`：读派生数据集背后的加工定义（SQL / 来源版本 / 输出投影）；
 * - `update_dataset_model`：改那段 SQL（定义本身，不立刻跑）；
 * - `refresh_dataset`：跑一次加工 / 重新导入源文件，产出**新版本**（版本不可变）；
 * - `delete_dataset`：永久删除（含版本与文件；项目引用一并解除），先给引用情况。
 *
 * 口径：
 * 1. **只包已有命令**（`list_models` / `save_model` / `run_model` / 导入流水线 / `delete_dataset`）；
 * 2. **等终态再回报**：加工与重新导入都是后台任务，没跑完就如实说"还在跑"；
 * 3. **说清做不到的**：粘贴 / MCP / 插件 来源的数据集没有可重放的来源，刷新直接拒绝，
 *    不让用户以为点了就会更新。
 */
import { Type } from 'typebox'
import { datasetApi } from '../datasetApi'
import { fileIngestApi } from '../fileIngestApi'
import { modelApi, type Model } from '../modelApi'
import { queryClient } from '../queryClient'
import { appNavigate, currentPathname } from '../bridges'
import { ROUTES } from '../routeUtils'
import { queryScopes } from '../queryKeys'
import type { EidonTool } from './tools'
import { invalidateDataset, waitForJob } from './datasetTools'

const readParams = Type.Object({
  dataset_id: Type.String({ description: '数据集 id' }),
})

export interface DatasetModelView {
  dataset_id: string
  model_count: number
  /** 最近改动的那个定义（没有定义时为 null）。 */
  current: {
    id: string
    name: string
    sql: string
    /** SQL 太长时只给前一部分（truncated=true）。 */
    truncated: boolean
    sources: Array<{ version_id: string; alias: string }>
    output_fields: number
    produced_version_id: string | null
    last_run: { status: string; error: string | null; at: string } | null
    updated_at: string
  } | null
  note: string
}

/** SQL 正文给模型看的长度上限（定义本身仍在后端，不在这里截断存储）。 */
export const MAX_MODEL_SQL_CHARS = 4000

function viewOf(model: Model): DatasetModelView['current'] {
  const sql = model.definition.sql ?? ''
  const aliases = model.source_aliases
  return {
    id: model.id,
    name: model.name,
    sql: sql.slice(0, MAX_MODEL_SQL_CHARS),
    truncated: sql.length > MAX_MODEL_SQL_CHARS,
    sources: model.source_version_ids.map((versionId, i) => ({
      version_id: versionId,
      alias: aliases[i] ?? `v${i + 1}`,
    })),
    output_fields: model.definition.output?.length ?? 0,
    produced_version_id: model.produced_version_id,
    last_run: model.last_run
      ? {
          status: model.last_run.status,
          error: model.last_run.error,
          at: model.last_run.at,
        }
      : null,
    updated_at: model.updated_at,
  }
}

const emptyModelView = (datasetId: string, note: string): DatasetModelView => ({
  dataset_id: datasetId,
  model_count: 0,
  current: null,
  note,
})

export const getDatasetModelTool: EidonTool<typeof readParams, DatasetModelView> = {
  name: 'get_dataset_model',
  label: '读取数据集加工定义',
  description:
    '读一个**派生（复合）数据集**背后的加工定义：SQL 正文、它引用的来源版本与表名、输出投影数、' +
    '上次运行状态。普通导入（文件 / 粘贴 / MCP / 插件来源）的数据集没有定义，会如实返回空与说明。' +
    '改定义用 update_dataset_model，跑出新版本用 refresh_dataset。',
  parameters: readParams,
  permission: 'auto',
  execute: async (_toolCallId, { dataset_id }) => {
    const models = await modelApi.listForDataset(dataset_id)
    if (models.length === 0) {
      const view = emptyModelView(dataset_id, '这个数据集不是加工出来的（普通导入），没有加工定义')
      return {
        content: [{ type: 'text', text: view.note }],
        details: view,
      }
    }
    const view: DatasetModelView = {
      dataset_id,
      model_count: models.length,
      current: viewOf(models[0]!),
      note:
        models.length > 1
          ? `有 ${models.length} 个定义，给的是最近改动的那个`
          : '这是它唯一的加工定义',
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

const updateParams = Type.Object({
  dataset_id: Type.String({ description: '数据集 id' }),
  sql: Type.String({
    description:
      '新的加工 SQL（单条只读 SELECT）。表名 = 来源别名（默认 v1、v2…，按来源版本顺序）。',
  }),
  model_id: Type.Optional(Type.String({ description: '改哪个定义；省略 = 最近改动的那个' })),
  name: Type.Optional(Type.String({ description: '定义的名字；省略保持原值' })),
})

export interface DatasetModelUpdateResult {
  dataset_id: string
  model_id: string
  name: string
  /** 定义改完**还没有**产出新版本 —— 要不要现在跑一次（refresh_dataset）。 */
  note: string
}

export const updateDatasetModelTool: EidonTool<typeof updateParams, DatasetModelUpdateResult> = {
  name: 'update_dataset_model',
  label: '修改数据集加工定义',
  description:
    '改一个派生数据集的加工 SQL（定义本身，**不会自动产出新版本**）。' +
    '改完要刷新数据用 refresh_dataset。来源版本与表名沿用原定义；' +
    '普通导入的数据集没有定义，会拒绝 —— 要基于它加工，用 create_dataset 建一个新的复合数据集。' +
    'SQL 由后端只读守卫把关（单条 SELECT、不能写文件 / 网络）。',
  parameters: updateParams,
  permission: 'ask',
  preview: (args) => {
    const raw = (args ?? {}) as Record<string, unknown>
    const sql = typeof raw['sql'] === 'string' ? raw['sql'].replace(/\s+/g, ' ') : ''
    const name = typeof raw['name'] === 'string' && raw['name'].trim() ? raw['name'].trim() : ''
    return {
      text: `改数据集 ${String(raw['dataset_id'] ?? '')} 的加工定义${name ? `「${name}」` : ''}：SQL「${sql.slice(0, 80)}${sql.length > 80 ? '…' : ''}」（改完不会自动刷新数据）`,
    }
  },
  execute: async (_toolCallId, params) => {
    const sql = params.sql.trim()
    if (!sql) throw new Error('加工 SQL 不能为空')
    const models = await modelApi.listForDataset(params.dataset_id)
    if (models.length === 0) {
      throw new Error('这个数据集没有加工定义（普通导入）；要加工请用 create_dataset 建复合数据集')
    }
    const target =
      (params.model_id ? models.find((m) => m.id === params.model_id) : models[0]) ?? null
    if (!target) throw new Error(`找不到定义 ${params.model_id}`)
    const saved = await modelApi.save({
      id: target.id,
      dataset_id: params.dataset_id,
      name: (params.name ?? target.name).trim() || target.name,
      definition: { ...target.definition, kind: 'sql', sql },
      source_version_ids: target.source_version_ids,
      source_aliases: target.source_aliases,
      output: target.definition.output ?? null,
    })
    void queryClient.invalidateQueries({ queryKey: queryScopes.datasetDetail })
    const result: DatasetModelUpdateResult = {
      dataset_id: params.dataset_id,
      model_id: saved.id,
      name: saved.name,
      note: '定义已保存；数据还是旧版本，用 refresh_dataset 跑出新版本',
    }
    return {
      content: [
        {
          type: 'text',
          text: `已改「${saved.name}」（定义 ${saved.id}）的加工定义；${result.note}`,
        },
      ],
      details: result,
    }
  },
}

const refreshParams = Type.Object({
  dataset_id: Type.String({ description: '数据集 id' }),
})

export interface DatasetRefreshResult {
  dataset_id: string
  name: string
  kind: 'derived' | 'file'
  version_id: string | null
  job_status: string
  ready: boolean
  row_count: number | null
  note: string
}

const jobNote = (status: string, ready: boolean, rows: number | null): string => {
  if (status === 'completed') {
    return ready ? `已刷新（${rows ?? 0} 行）` : '任务完成了，但新版本还没 ready'
  }
  if (status === 'failed') return '刷新失败，原因见任务中心'
  return `任务还在 ${status}（任务中心可见）`
}

export const refreshDatasetTool: EidonTool<typeof refreshParams, DatasetRefreshResult> = {
  name: 'refresh_dataset',
  label: '刷新数据集',
  description:
    '给数据集产出**新版本**（版本不可变，刷新 = 新版本）。' +
    '派生数据集：重跑它的加工定义（先 update_dataset_model 改 SQL）；' +
    '文件数据集：按当初的来源文件与导入配置重新导入。' +
    '粘贴 / MCP / 插件 来源没有可重放的来源，会直接拒绝。会等任务一会儿再回报状态。',
  parameters: refreshParams,
  permission: 'ask',
  preview: () => ({ text: '给这个数据集跑一次刷新（产出新版本；不会覆盖旧版本）' }),
  execute: async (_toolCallId, { dataset_id }) => {
    const dataset = await datasetApi.get(dataset_id)
    if (dataset.source_kind === 'derived') {
      const models = await modelApi.listForDataset(dataset_id)
      const model = models[0]
      if (!model) throw new Error('这个派生数据集没有加工定义，无法重跑')
      const run = await modelApi.run(model.id)
      const finished = await waitForJob(run.job.id)
      const detail = await datasetApi.get(dataset_id)
      invalidateDataset()
      const result: DatasetRefreshResult = {
        dataset_id,
        name: detail.name,
        kind: 'derived',
        version_id:
          finished.status === 'completed'
            ? (detail.latest_version_id ?? run.version_id)
            : run.version_id,
        job_status: finished.status,
        ready: detail.latest_status === 'ready' && finished.status === 'completed',
        row_count: detail.latest_row_count,
        note: jobNote(finished.status, detail.latest_status === 'ready', detail.latest_row_count),
      }
      return {
        content: [{ type: 'text', text: `「${detail.name}」：${result.note}` }],
        details: result,
      }
    }

    if (dataset.source_kind !== 'file') {
      throw new Error(
        `这个数据集的来源是 ${dataset.source_kind}，没有可重放的来源文件 / 查询，无法自动刷新`,
      )
    }
    const source = await datasetApi.getSourceDetail(dataset_id)
    const path = source?.file_path?.trim()
    if (!path) throw new Error('找不到这个数据集当初导入的文件路径，无法重新导入')
    const config = await fileIngestApi.getImportConfig(dataset_id).catch(() => null)
    const version = await datasetApi.createVersion(dataset_id, '')
    let job
    try {
      job = await fileIngestApi.startFileImport(dataset_id, version.id, path, config)
    } catch (err) {
      await datasetApi.deleteCreatingVersion(version.id).catch(() => {})
      throw err
    }
    const finished = await waitForJob(job.id)
    const detail = await datasetApi.get(dataset_id)
    invalidateDataset()
    const result: DatasetRefreshResult = {
      dataset_id,
      name: detail.name,
      kind: 'file',
      version_id:
        finished.status === 'completed' ? (detail.latest_version_id ?? version.id) : version.id,
      job_status: finished.status,
      ready: detail.latest_status === 'ready' && finished.status === 'completed',
      row_count: detail.latest_row_count,
      note: jobNote(finished.status, detail.latest_status === 'ready', detail.latest_row_count),
    }
    return {
      content: [{ type: 'text', text: `「${detail.name}」：${result.note}` }],
      details: result,
    }
  },
}

const deleteParams = Type.Object({
  dataset_id: Type.String({ description: '要删除的数据集 id' }),
})

export interface DatasetDeleteResult {
  dataset_id: string
  name: string
  deleted: true
  /** 删除前查到的引用情况（删完链接会一起消失）。 */
  references: number
  projects: string[]
  versions: number
}

export const deleteDatasetTool: EidonTool<typeof deleteParams, DatasetDeleteResult> = {
  name: 'delete_dataset',
  label: '删除数据集',
  description:
    '**永久删除**一个数据集：行、链接、全部版本与 parquet 文件都会删掉，不可恢复。' +
    '删除前会用 dataset_usage 查引用并在确认卡里说清；想保留数据只是从列表收起，用 update_dataset 的 archive。',
  parameters: deleteParams,
  permission: 'ask',
  preview: (args) => {
    const raw = (args ?? {}) as Record<string, unknown>
    return {
      text: `永久删除数据集 ${String(raw['dataset_id'] ?? '')}：全部版本与文件一起删掉，项目引用一并解除，不可恢复`,
    }
  },
  execute: async (_toolCallId, { dataset_id }) => {
    const dataset = await datasetApi.get(dataset_id)
    const usage = await datasetApi.usage(dataset_id)
    await datasetApi.remove(dataset_id)
    invalidateDataset()
    // 正停在它的详情页 / 页面里引用它：把用户带回数据集列表（不留在必然报错的页上）
    if (currentPathname().startsWith(`/datasets/${dataset_id}`)) {
      appNavigate(ROUTES.datasets)
    }
    void queryClient.invalidateQueries({ queryKey: queryScopes.projectDatasets })
    const result: DatasetDeleteResult = {
      dataset_id,
      name: dataset.name,
      deleted: true,
      references: usage.reference_count,
      projects: usage.referenced_by_project_names,
      versions: usage.version_count,
    }
    return {
      content: [
        {
          type: 'text',
          text: `已删除「${dataset.name}」（${usage.version_count} 个版本；解除 ${usage.reference_count} 处项目引用）`,
        },
      ],
      details: result,
    }
  },
}

export const datasetModelTools = [
  getDatasetModelTool,
  updateDatasetModelTool,
  refreshDatasetTool,
  deleteDatasetTool,
]
