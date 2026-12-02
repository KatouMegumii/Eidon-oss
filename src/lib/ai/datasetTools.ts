/**
 * 数据集工具（写侧，2026-11-20 续 agent 工具面）。
 *
 * 这里放**新建**这一枚（`create_dataset`）：复合数据集（来源版本 + 只读 SQL，建完立刻
 * 跑出第一版）或从粘贴的表格文本导入 —— 两条都是应用里已有的路径。
 * 改数据集 / 改字段在 `datasetEditTools.ts`（一个要等任务终态、一个立刻返回，节奏不同）。
 *
 * 口径：
 * 1. **只包已有命令**，不发明能力。文件导入要弹系统文件框，不是模型能替用户选的，
 *    所以这里不做"从任意路径导入"；要导文件让用户用导入向导。
 * 2. **等结果再说成功**：建完的导入任务会**等一会儿**（有界，20 秒），拿到终态才报
 *    "好了 / 失败了 / 还在跑"；不等就报"建好了"是撒谎。
 * 3. **失败不留半成品**：复合集的第一版跑不起来就把刚建的空壳撤掉，粘贴导入失败同理。
 */
import { Type } from 'typebox'
import { datasetApi, type DatasetDetail } from '../datasetApi'
import { fileIngestApi } from '../fileIngestApi'
import { importJobApi, type ImportJob } from '../importJobApi'
import { importJobs } from '../importJobs'
import { modelApi } from '../modelApi'
import { queryClient } from '../queryClient'
import { queryScopes } from '../queryKeys'
import { currentView } from './currentView'
import type { EidonTool } from './tools'
import { describeCreateDataset, parseCreateDataset, type CreateDatasetInput } from './datasetEdit'

/** 建完等导入任务多久（毫秒）：够小表落地，又不会把一次工具调用拖成"看起来卡死"。 */
export const CREATE_WAIT_MS = 20_000
const POLL_MS = 300
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'interrupted'])

/** 入参 schema（解析与校验在 `datasetEdit` 的纯函数里，这里只负责把话说给模型听）。 */
const createParams = Type.Object({
  name: Type.String({ description: '新数据集的名字' }),
  source: Type.Optional(
    Type.String({
      description:
        '数据从哪来：sql（复合数据集，默认）/ paste（粘贴的表格文本导入）。' +
        '从已有数据加工出一条新数据用 sql；把一段表格文本存成数据集用 paste。',
    }),
  ),
  project_id: Type.Optional(
    Type.String({
      description: '建完挂到哪个项目；省略 = 当前项目（不在项目里就只建工作区数据集）。',
    }),
  ),
  sql: Type.Optional(
    Type.String({
      description:
        'source=sql 必填：单条只读 SELECT，表名就是来源别名（默认为 v1 / v2…，按 source_version_ids 顺序）。',
    }),
  ),
  source_version_ids: Type.Optional(
    Type.Array(Type.String(), {
      description: 'source=sql 必填：来源 DatasetVersion id（1–3 个，顺序 = SQL 里表名的顺序）。',
    }),
  ),
  source_aliases: Type.Optional(
    Type.Array(Type.String(), {
      description:
        'source=sql 可选：SQL 里要用的表名（与 source_version_ids 一一对应；省略 = v1、v2…）。',
    }),
  ),
  text: Type.Optional(
    Type.String({
      description: 'source=paste 必填：用 Tab / 逗号 / 分号分隔的表格文本（第一行通常是表头）。',
    }),
  ),
  delimiter: Type.Optional(
    Type.String({ description: 'source=paste 的分隔符：\\t（默认）/ , / ;' }),
  ),
  has_header: Type.Optional(
    Type.Boolean({ description: 'source=paste：第一行是不是表头（默认 true）。' }),
  ),
})

export interface DatasetCreateResult {
  dataset_id: string
  name: string
  project_id: string | null
  version_id: string | null
  /** 导入任务终态；还没跑完时是 running / pending。 */
  job_status: string
  /** 版本是否已就绪（ready 才能被图表 / SQL 用）。 */
  ready: boolean
  row_count: number | null
  /** 一句人话：到了哪一步、下一步该做什么。 */
  note: string
}

/** 有界地等一个导入任务；超时就把**当前**状态如实返回（不假装完成了）。 */
export async function waitForJob(jobId: string, timeoutMs = CREATE_WAIT_MS): Promise<ImportJob> {
  const deadline = Date.now() + timeoutMs
  let latest = await importJobApi.get(jobId)
  while (!TERMINAL.has(latest.status) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    latest = await importJobApi.get(jobId)
  }
  return latest
}

/** 建完把与数据集有关的缓存整片刷新（侧栏 / 概览 / 详情都跟着变）。 */
export function invalidateDataset(): void {
  void queryClient.invalidateQueries({ queryKey: queryScopes.workspaceDatasets })
  void queryClient.invalidateQueries({ queryKey: queryScopes.projectDatasets })
  void queryClient.invalidateQueries({ queryKey: queryScopes.workspaceModelSources })
  void queryClient.invalidateQueries({ queryKey: queryScopes.datasetDetail })
}

/** 把任务写进任务中心缓存（用户看得到它在跑，跟向导起的那条一致）。 */
function trackJob(job: ImportJob): void {
  try {
    importJobs().upsert(job)
  } catch {
    // 任务中心缓存还没建起来（比如测试环境）—— 这不是导入失败，忽略。
  }
}

export function datasetCreateResult(
  dataset: DatasetDetail,
  job: ImportJob,
  projectId: string | null,
): DatasetCreateResult {
  const ready = job.status === 'completed' && dataset.latest_status === 'ready'
  const note =
    job.status === 'completed'
      ? ready
        ? `已就绪（${dataset.latest_row_count ?? 0} 行），可以直接画图表或跑 SQL 了`
        : '导入任务完成了，但版本还没 ready，稍等一下再用'
      : job.status === 'failed'
        ? `导入失败：${job.error_message ?? '原因见任务中心'}`
        : `导入任务还在 ${job.status}（任务中心可见），版本就绪后再用`
  return {
    dataset_id: dataset.id,
    name: dataset.name,
    project_id: projectId,
    version_id: dataset.latest_version_id,
    job_status: job.status,
    ready,
    row_count: dataset.latest_row_count,
    note,
  }
}

export const createDatasetTool: EidonTool<typeof createParams, DatasetCreateResult> = {
  name: 'create_dataset',
  label: '新建数据集',
  description:
    '新建一个数据集。两种来源：' +
    '**sql**（默认）—— 声明 1–3 个来源版本 + 一段只读 SELECT，建出一个复合数据集并**立刻物化第一版**；' +
    '**paste** —— 把用户给的表格文本（Tab / 逗号分隔）导入成一份新数据集。' +
    '建完会等导入任务一会儿（最多约 20 秒）再回报状态；没跑完就如实说"还在跑"，' +
    '之后用 get_dataset 看版本。要导本地文件请让用户用导入向导（要弹系统文件框）。',
  parameters: createParams,
  permission: 'ask',
  preview: (args) => {
    try {
      const input = parseCreateDataset(args ?? {})
      // 与 execute 同一条解析：省略 project_id = 当前项目（预览要说的是真的会落到的那个项目）
      const projectId = input.projectId ?? currentView().project?.id ?? null
      return { text: describeCreateDataset({ ...input, projectId }) }
    } catch (err) {
      return { text: err instanceof Error ? err.message : '（无法预览这次改动）' }
    }
  },
  execute: async (_toolCallId, params) => {
    const input: CreateDatasetInput = parseCreateDataset(params ?? {})
    const projectId = input.projectId ?? currentView().project?.id ?? null

    if (input.source === 'sql') {
      // 1) 建数据集 + 定义（一个动作，后端保证不留半成品）。
      const created = await modelApi.createComposite({
        name: input.name,
        project_id: projectId,
        sql: input.sql ?? '',
        source_version_ids: input.sourceVersionIds,
        source_aliases: input.sourceAliases,
      })
      invalidateDataset()
      // 2) 跑出第一版。失败就把刚建的空壳撤掉，不留"有定义没数据"的数据集。
      let job: ImportJob
      try {
        const run = await modelApi.run(created.model.id)
        job = run.job
      } catch (err) {
        await datasetApi.deleteDatasetWithoutVersions(created.dataset.id).catch(() => {})
        invalidateDataset()
        // 这条错误是给模型读的「下一步怎么办」；底层原因已经拼进正文，
        // 不再挂 cause（tsconfig 的 lib 没到 ES2022）。
        // eslint-disable-next-line preserve-caught-error
        throw new Error(
          `复合数据集「${input.name}」的第一次物化没跑起来：${
            err instanceof Error ? err.message : String(err)
          }（已撤掉这份空数据集）`,
        )
      }
      trackJob(job)
      const finished = await waitForJob(job.id)
      trackJob(finished)
      const dataset = await datasetApi.get(created.dataset.id)
      invalidateDataset()
      const result = datasetCreateResult(dataset, finished, projectId)
      return {
        content: [
          {
            type: 'text',
            text: `「${dataset.name}」（数据集 ${dataset.id}，版本 ${result.version_id ?? '—'}）：${result.note}`,
          },
        ],
        details: result,
      }
    }

    // 粘贴导入：建数据集 → 开版本 → 起导入任务 → 等终态。
    const dataset = projectId
      ? await datasetApi.create(projectId, input.name, 'manual')
      : await datasetApi.createWorkspace(input.name, 'manual')
    invalidateDataset()
    const version = await datasetApi.createVersion(dataset.id, projectId ?? '')
    let job: ImportJob
    try {
      job = await fileIngestApi.startPasteImport(
        dataset.id,
        version.id,
        input.text ?? '',
        input.delimiter,
        {
          header_row: 1,
          data_start_row: input.hasHeader ? 2 : 1,
          fields: [],
          delimiter: input.delimiter,
          paste_text: input.text,
          file_path: null,
        },
      )
    } catch (err) {
      await datasetApi.deleteCreatingVersion(version.id).catch(() => {})
      await datasetApi.deleteDatasetWithoutVersions(dataset.id).catch(() => {})
      invalidateDataset()
      throw err
    }
    trackJob(job)
    const finished = await waitForJob(job.id)
    trackJob(finished)
    const detail = await datasetApi.get(dataset.id)
    invalidateDataset()
    const result = datasetCreateResult(detail, finished, projectId)
    return {
      content: [
        {
          type: 'text',
          text: `「${detail.name}」（数据集 ${detail.id}，版本 ${result.version_id ?? '—'}）：${result.note}`,
        },
      ],
      details: result,
    }
  },
}

export const datasetTools = [createDatasetTool]
