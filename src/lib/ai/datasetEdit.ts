/**
 * 数据集工具（写侧）的**纯逻辑**（2026-11-20 续 agent 工具面）。
 *
 * 与 `chartSpecOps` 同一条分工：这里只做"解析模型给的 JSON / 写一句人话"，
 * 工具本身（`datasetTools.ts` / `datasetEditTools.ts`）只负责调已有的 Tauri 命令。
 * 字段那一半（显示格式的整份合并）在 `datasetFieldEdit.ts`。
 *
 * 两条口径：
 * 1. **只包已有命令**：建数据集 = 复合数据集（SQL + 来源版本）或粘贴导入两条既有路径；
 *    改数据集 = 改名 / 归档 / 挂到项目。
 * 2. **做不到就说做不到**：取消归档、删除数据集都不在这里 —— 直接报错，不假装做过。
 */
/** 数据集 / 复合定义的名字上限（与后端 `MAX_MODEL_NAME` 同数）。 */
export const MAX_DATASET_NAME = 80
/** 一次最多声明几个来源版本（与 `run_readonly_sql` 的上限同数，够 JOIN 了）。 */
export const MAX_DATASET_SOURCES = 3
/** 粘贴导入的正文上限：再大就不该走"模型转述"，让用户自己导入。 */
export const MAX_PASTE_CHARS = 200_000
/** SQL 正文上限（防一串无意义的超长文本，不是 SQL 能力边界）。 */
export const MAX_DATASET_SQL_CHARS = 20_000

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function fail(message: string): never {
  throw new Error(message)
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '')

/** 来源别名：与 Rust `is_safe_alias` 同一条白名单（别名就是 SQL 里的表名）。 */
export function isSafeAlias(alias: string): boolean {
  const a = alias.trim()
  if (!a || [...a].length > 64) return false
  if (/^[0-9]/.test(a)) return false
  return !/[\s"'`.,;()[\]\\/%$]/.test(a)
}

/** 粘贴正文的分隔符：只认 Tab / 逗号 / 分号（与导入向导同一档）。 */
const DELIMITERS = ['\t', ',', ';'] as const

/* ── 新建数据集 ───────────────────────────────────────────────────────── */

export interface CreateDatasetInput {
  name: string
  /** `sql` = 复合数据集（来源版本 + 加工 SQL）；`paste` = 粘贴一段表格数据导入。 */
  source: 'sql' | 'paste'
  /** 建完挂到哪个项目；null = 只建工作区数据集。 */
  projectId: string | null
  sql: string | null
  sourceVersionIds: string[]
  sourceAliases: string[]
  text: string | null
  delimiter: string
  hasHeader: boolean
}

/**
 * 解析 `create_dataset` 的入参。
 *
 * `source` 缺省是 `sql`：模型手里有 SQL 与来源版本时这是唯一确定的一条路；
 * 粘贴导入要求它明确说 `source: "paste"`，因为"把这段文本存成数据集"是另一个意图。
 */
export function parseCreateDataset(raw: unknown): CreateDatasetInput {
  if (!isRecord(raw)) fail('新建数据集的参数必须是一个对象')
  const name = asString(raw['name']).trim()
  if (!name) fail('数据集需要一个名字')
  if ([...name].length > MAX_DATASET_NAME) fail(`名字最多 ${MAX_DATASET_NAME} 个字`)

  const sourceRaw = raw['source']
  if (sourceRaw !== undefined && sourceRaw !== 'sql' && sourceRaw !== 'paste') {
    fail('source 只能是 sql / paste')
  }
  const source = (sourceRaw ?? 'sql') as 'sql' | 'paste'
  const projectRaw = raw['project_id']
  if (projectRaw !== undefined && projectRaw !== null && typeof projectRaw !== 'string') {
    fail('project_id 必须是字符串或 null')
  }
  const projectId = typeof projectRaw === 'string' && projectRaw.trim() ? projectRaw.trim() : null

  if (source === 'sql') {
    const sql = asString(raw['sql']).trim()
    if (!sql) fail('复合数据集需要给 sql（单条只读 SELECT）')
    if (sql.length > MAX_DATASET_SQL_CHARS) fail(`SQL 太长了（最多 ${MAX_DATASET_SQL_CHARS} 字）`)

    const rawVersions = raw['source_version_ids']
    if (!Array.isArray(rawVersions) || rawVersions.length === 0) {
      fail('复合数据集至少要声明一个来源版本（source_version_ids）')
    }
    if (rawVersions.length > MAX_DATASET_SOURCES) {
      fail(`来源版本最多 ${MAX_DATASET_SOURCES} 个`)
    }
    const versionIds: string[] = []
    for (const item of rawVersions) {
      if (typeof item !== 'string' || !item.trim()) fail('来源版本里有一项不是有效 id')
      const id = item.trim()
      if (versionIds.includes(id)) fail(`来源版本 ${id} 重复了（表名会撞车）`)
      versionIds.push(id)
    }

    const rawAliases = raw['source_aliases']
    if (rawAliases !== undefined && rawAliases !== null && !Array.isArray(rawAliases)) {
      fail('source_aliases 必须是字符串数组')
    }
    const aliases = (Array.isArray(rawAliases) ? rawAliases : []).map((a) => {
      if (typeof a !== 'string') fail('source_aliases 里有一项不是字符串')
      return a.trim()
    })
    if (aliases.length > 0) {
      if (aliases.length !== versionIds.length) {
        fail(`来源别名有 ${aliases.length} 个、来源版本有 ${versionIds.length} 个：必须一一对应`)
      }
      for (const alias of aliases) {
        if (!isSafeAlias(alias)) {
          fail(
            `来源别名「${alias}」不合法：不能有空格 / 引号 / 点号 / 括号 / 分号，不能以数字开头，最长 64 字`,
          )
        }
      }
      if (new Set(aliases.map((a) => a.toLowerCase())).size !== aliases.length) {
        fail('来源别名重复了')
      }
    }

    return {
      name,
      source,
      projectId,
      sql,
      sourceVersionIds: versionIds,
      sourceAliases: aliases,
      text: null,
      delimiter: '\t',
      hasHeader: true,
    }
  }

  const text = asString(raw['text'])
  if (!text.trim()) fail('粘贴导入需要给 text（一段用 Tab / 逗号分隔的表格文本）')
  if (text.length > MAX_PASTE_CHARS)
    fail(`文本太长了（最多 ${MAX_PASTE_CHARS} 字），请让用户自己导入`)
  const delimiterRaw = raw['delimiter']
  if (delimiterRaw !== undefined && typeof delimiterRaw !== 'string') {
    fail('delimiter 必须是字符串')
  }
  const delimiter = typeof delimiterRaw === 'string' ? delimiterRaw : '\t'
  if (!(DELIMITERS as readonly string[]).includes(delimiter)) {
    fail('delimiter 只能是 Tab（\\t）、逗号或分号')
  }
  const hasHeaderRaw = raw['has_header']
  if (hasHeaderRaw !== undefined && typeof hasHeaderRaw !== 'boolean') {
    fail('has_header 必须是布尔')
  }
  return {
    name,
    source,
    projectId,
    sql: null,
    sourceVersionIds: [],
    sourceAliases: [],
    text,
    delimiter,
    hasHeader: hasHeaderRaw !== false,
  }
}

export function describeCreateDataset(input: CreateDatasetInput): string {
  const where = input.projectId ? '当前项目' : '工作区'
  if (input.source === 'sql') {
    const preview = (input.sql ?? '').replace(/\s+/g, ' ').slice(0, 80)
    return `新建复合数据集「${input.name}」（挂到${where}）：${input.sourceVersionIds.length} 个来源版本，SQL「${preview}${(input.sql ?? '').length > 80 ? '…' : ''}」`
  }
  const lines = (input.text ?? '').split('\n').filter((l) => l.trim() !== '').length
  return `新建数据集「${input.name}」（挂到${where}）：从粘贴的 ${lines} 行文本导入（分隔符 ${
    input.delimiter === '\t' ? 'Tab' : input.delimiter
  }，${input.hasHeader ? '首行是表头' : '没有表头'}）`
}

/* ── 编辑数据集本身 ───────────────────────────────────────────────────── */

export interface DatasetUpdateInput {
  datasetId: string
  name: string | null
  /** 只有 `true`（归档）；取消归档没有对应命令。 */
  archive: boolean
  link: 'add' | 'remove' | null
  projectId: string | null
}

export function parseDatasetUpdate(raw: unknown): DatasetUpdateInput {
  if (!isRecord(raw)) fail('编辑数据集的参数必须是一个对象')
  const datasetId = asString(raw['dataset_id']).trim()
  if (!datasetId) fail('缺少 dataset_id')

  const nameRaw = raw['name']
  if (nameRaw !== undefined && nameRaw !== null && typeof nameRaw !== 'string') {
    fail('name 必须是字符串')
  }
  const name = typeof nameRaw === 'string' ? nameRaw.trim() : null
  if (name !== null) {
    if (!name) fail('新名字不能为空')
    if ([...name].length > MAX_DATASET_NAME) fail(`名字最多 ${MAX_DATASET_NAME} 个字`)
  }

  const archiveRaw = raw['archive']
  if (archiveRaw !== undefined && typeof archiveRaw !== 'boolean') fail('archive 必须是布尔')
  const archive = archiveRaw === true

  const linkRaw = raw['link']
  if (linkRaw !== undefined && linkRaw !== 'add' && linkRaw !== 'remove') {
    fail('link 只能是 add / remove')
  }
  const link = (linkRaw ?? null) as 'add' | 'remove' | null

  const projectRaw = raw['project_id']
  if (projectRaw !== undefined && projectRaw !== null && typeof projectRaw !== 'string') {
    fail('project_id 必须是字符串或 null')
  }
  const projectId = typeof projectRaw === 'string' && projectRaw.trim() ? projectRaw.trim() : null

  if (name === null && !archive && link === null) {
    fail('没有要改的项（可改：name / archive / link + project_id）')
  }
  return { datasetId, name, archive, link, projectId }
}

export function describeDatasetUpdate(input: DatasetUpdateInput): string {
  const parts: string[] = []
  if (input.name) parts.push(`改名为「${input.name}」`)
  if (input.archive) parts.push('归档（从列表里收起，数据还在）')
  if (input.link === 'add') parts.push(`挂到项目 ${input.projectId}`)
  if (input.link === 'remove') parts.push(`从项目 ${input.projectId} 移除引用`)
  return `改数据集 ${input.datasetId}：${parts.join('；')}`
}
