/**
 * 本地**文件导入**工具（2026-11-20 续 agent 工具面）。
 *
 * 为什么是"路径"而不是文件选择框：导入向导弹系统对话框，那是用户点出来的；
 * agent 不能替用户挑文件。但用户只要把路径说出来（"把 /tmp/订单.xlsx 导进来"），
 * 就可以走既有命令：`import_file_metadata` / `xlsx_sheets` / `preview_import_file` /
 * `start_file_import`。所以这里分两枚：
 *
 * - `inspect_import_file`（只读）：文件多大、有哪些 sheet、列与类型、前几行 —— 先看清再导；
 * - `import_file_dataset`（写，需确认）：建数据集 → 开版本 → 起导入任务 → 等终态。
 *
 * 安全边界：只读这几条命令本身就有大小 / 行数 / 解析上限；导入任务与"从导入向导发起"
 * 走的是同一条流水线（进度、取消、原子提交都在后端）。
 */
import { Type } from 'typebox'
import { datasetApi, type DatasetDetail } from '../datasetApi'
import { fileIngestApi, type ImportConfig, type TablePreview } from '../fileIngestApi'
import type { ImportJob } from '../importJobApi'
import { importJobs } from '../importJobs'
import { currentView } from './currentView'
import type { EidonTool } from './tools'
import {
  CREATE_WAIT_MS,
  datasetCreateResult,
  invalidateDataset,
  waitForJob,
  type DatasetCreateResult,
} from './datasetTools'

/** 预览给模型看几列 / 几行。 */
export const MAX_FILE_PREVIEW_ROWS = 5
export const MAX_FILE_PREVIEW_COLUMNS = 40

const pathParam = Type.String({
  description: '本地文件的绝对路径（用户给的路径；支持 csv / tsv / xlsx 等）',
})

const inspectParams = Type.Object({
  path: pathParam,
  sheet_name: Type.Optional(Type.String({ description: 'xlsx 的 sheet 名；省略 = 第一个 sheet' })),
  header_row: Type.Optional(Type.Integer({ minimum: 1, description: '表头在第几行（默认 1）' })),
  delimiter: Type.Optional(Type.String({ description: 'csv/tsv 的分隔符；省略由后端推断' })),
  encoding: Type.Optional(Type.String({ description: '文本编码：utf-8 / gbk / gb18030' })),
})

export interface ImportFileView {
  path: string
  size_bytes: number
  modified_secs: number | null
  sheets: Array<{ name: string; row_count: number; col_count: number; merged_cells: number }>
  sheet: string | null
  total_rows: number
  columns: Array<{ name: string; dtype: string }>
  rows: string[][]
  warnings: string[]
  omitted_columns: number
}

function configOf(args: Record<string, unknown>): ImportConfig {
  return {
    sheet_name: typeof args['sheet_name'] === 'string' ? args['sheet_name'] : null,
    header_row: typeof args['header_row'] === 'number' ? args['header_row'] : 1,
    data_start_row: typeof args['header_row'] === 'number' ? (args['header_row'] as number) + 1 : 2,
    fields: [],
    delimiter: typeof args['delimiter'] === 'string' ? args['delimiter'] : null,
    encoding: typeof args['encoding'] === 'string' ? args['encoding'] : null,
    file_path: String(args['path']),
  }
}

function previewView(
  path: string,
  meta: { size_bytes: number; modified_secs: number | null },
  preview: TablePreview,
  sheets: ImportFileView['sheets'],
): ImportFileView {
  const columns = preview.schema.slice(0, MAX_FILE_PREVIEW_COLUMNS).map((f) => ({
    name: f.name,
    dtype: f.dtype,
  }))
  const rows = preview.rows
    .slice(0, MAX_FILE_PREVIEW_ROWS)
    .map((row) => columns.map((c) => String(row[c.name] ?? '').slice(0, 120)))
  return {
    path,
    size_bytes: meta.size_bytes,
    modified_secs: meta.modified_secs,
    sheets,
    sheet: preview.sheet,
    total_rows: preview.total_rows,
    columns,
    rows,
    warnings: preview.warnings,
    omitted_columns: Math.max(0, preview.schema.length - columns.length),
  }
}

export const inspectImportFileTool: EidonTool<typeof inspectParams, ImportFileView> = {
  name: 'inspect_import_file',
  label: '查看待导入文件',
  description:
    '**先看清**一个本地文件再决定要不要导：大小 / 修改时间、xlsx 有哪些 sheet、列名与类型、' +
    `前 ${MAX_FILE_PREVIEW_ROWS} 行、解析警告。只读，不建数据集、不导入。` +
    '要真导入用 import_file_dataset（会二次确认）。',
  parameters: inspectParams,
  permission: 'auto',
  execute: async (_toolCallId, args) => {
    const raw = (args ?? {}) as Record<string, unknown>
    const path = String(raw['path'] ?? '').trim()
    if (!path) throw new Error('缺少文件路径')
    const meta = await fileIngestApi.fileMetadata(path)
    if (!meta) throw new Error(`读不到这个文件：${path}`)
    // xlsx 才有 sheet 列表；对 csv 调会报错，这里只是"有就顺手给"。
    const sheets = await fileIngestApi.xlsxSheets(path).catch(() => [])
    const preview = await fileIngestApi.previewFile(path, configOf(raw))
    const view = previewView(
      path,
      meta,
      preview,
      sheets.map((s) => ({
        name: s.name,
        row_count: s.row_count,
        col_count: s.col_count,
        merged_cells: s.merged_cells,
      })),
    )
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

const importParams = Type.Object({
  path: pathParam,
  name: Type.Optional(Type.String({ description: '数据集名字；省略用文件名（不含扩展名）' })),
  project_id: Type.Optional(
    Type.String({ description: '挂到哪个项目；省略 = 当前项目（不在项目里则只建工作区数据集）' }),
  ),
  sheet_name: Type.Optional(Type.String({ description: 'xlsx 的 sheet 名；省略 = 第一个' })),
  header_row: Type.Optional(Type.Integer({ minimum: 1, description: '表头在第几行（默认 1）' })),
  delimiter: Type.Optional(Type.String({ description: 'csv/tsv 的分隔符；省略由后端推断' })),
  encoding: Type.Optional(Type.String({ description: '文本编码：utf-8 / gbk / gb18030' })),
})

export interface ImportFileResult extends DatasetCreateResult {
  path: string
  sheet: string | null
}

/** 文件名（去扩展名）当默认数据集名。 */
export function datasetNameFromPath(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? ''
  // 去掉最后一个扩展名（`.csv` 这种"只有扩展名"的文件名会去掉之后留空 → 走兜底）
  return base.replace(/\.[^.]+$/, '').trim() || '导入的数据'
}

export const importFileDatasetTool: EidonTool<typeof importParams, ImportFileResult> = {
  name: 'import_file_dataset',
  label: '导入文件建数据集',
  description:
    '把用户给的一个**本地文件路径**导入成新数据集（csv / tsv / xlsx 等），并等导入任务一会儿再回报。' +
    '导入前建议先用 inspect_import_file 看清列与 sheet。' +
    '要导"粘贴的文本"用 create_dataset 的 paste；要导任意路径不经过用户同意是不做的 —— ' +
    '路径必须是用户明确给出的。',
  parameters: importParams,
  permission: 'ask',
  preview: (args) => {
    const raw = (args ?? {}) as Record<string, unknown>
    const path = String(raw['path'] ?? '')
    const name =
      typeof raw['name'] === 'string' && raw['name'].trim()
        ? raw['name'].trim()
        : datasetNameFromPath(path)
    const sheet = typeof raw['sheet_name'] === 'string' ? `，sheet「${raw['sheet_name']}」` : ''
    return { text: `从 ${path} 导入数据集「${name}」${sheet}` }
  },
  execute: async (_toolCallId, args) => {
    const raw = (args ?? {}) as Record<string, unknown>
    const path = String(raw['path'] ?? '').trim()
    if (!path) throw new Error('缺少文件路径')
    const meta = await fileIngestApi.fileMetadata(path)
    if (!meta) throw new Error(`读不到这个文件：${path}`)
    const name =
      typeof raw['name'] === 'string' && raw['name'].trim()
        ? raw['name'].trim()
        : datasetNameFromPath(path)
    const projectId =
      (typeof raw['project_id'] === 'string' && raw['project_id'].trim()) ||
      currentView().project?.id ||
      null
    const config = configOf(raw)

    const dataset = projectId
      ? await datasetApi.create(projectId, name, 'file')
      : await datasetApi.createWorkspace(name, 'file')
    invalidateDataset()
    const version = await datasetApi.createVersion(dataset.id, projectId ?? '')
    let job: ImportJob
    try {
      job = await fileIngestApi.startFileImport(dataset.id, version.id, path, config)
    } catch (err) {
      await datasetApi.deleteCreatingVersion(version.id).catch(() => {})
      await datasetApi.deleteDatasetWithoutVersions(dataset.id).catch(() => {})
      invalidateDataset()
      throw err
    }
    try {
      importJobs().upsert(job)
    } catch {
      // 任务中心缓存还没建好（测试环境）——不影响导入本身。
    }
    const finished = await waitForJob(job.id, CREATE_WAIT_MS)
    try {
      importJobs().upsert(finished)
    } catch {
      /* 同上 */
    }
    const detail: DatasetDetail = await datasetApi.get(dataset.id)
    invalidateDataset()
    const base = datasetCreateResult(detail, finished, projectId)
    const result: ImportFileResult = { ...base, path, sheet: config.sheet_name ?? null }
    return {
      content: [
        {
          type: 'text',
          text: `「${detail.name}」（数据集 ${detail.id}，版本 ${base.version_id ?? '—'}）：${base.note}`,
        },
      ],
      details: result,
    }
  },
}

export const importTools = [inspectImportFileTool, importFileDatasetTool]
