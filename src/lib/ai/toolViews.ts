/**
 * 工具结果的**类型收窄**（P7 · 前端打磨：工具卡片按类型渲染）。
 *
 * 为什么单独一层：`details` 在类型上是 `unknown`（它从 transcript 的 JSON 里来，
 * 而 JSON 里什么都可能有 —— 老会话、被截断的记录、将来换了形状的工具）。
 * 界面直接 `(details as ProfileSummary).fields` 是**假设**，一旦假设不成立就是白屏。
 * 所以这里每个收窄都真的查一遍形状，查不出来就返回 `null`，卡片退回原始 JSON。
 *
 * 纯函数、不碰 React —— 于是"形状判断对不对"可以单独测。
 */

export interface ProfileFieldView {
  name: string
  dtype: string
  nullRatio: number
  uniqueCount: number
  min: string | null
  max: string | null
  topValues: string[]
}

export interface ProfileView {
  versionId: string
  rowCount: number
  fieldCount: number
  truncated: boolean
  quality: string[]
  fields: ProfileFieldView[]
}

export interface LayoutNodeView {
  id: string
  kind: string
  name: string
  x: number
  y: number
  w: number
  h: number
  locked: boolean
  hidden: boolean
  text?: string
}

export interface LayoutView {
  pageName: string
  pageWidth: number
  pageHeight: number
  nodeCount: number
  truncated: boolean
  nodes: LayoutNodeView[]
}

export interface PatchChangeView {
  id: string
  kind: 'add' | 'update' | 'remove'
  label: string
}

export interface PatchView {
  lines: string[]
  skippedLocked: string[]
  changedCount: number
  /**
   * 逐条改动 —— 界面按它渲染**可点**的行（点了在画布上定位到那个组件）。
   * `lines` 是"新增 1 · 移动 2"那种合计，定位不到具体哪一个，所以两者都要。
   */
  changes: PatchChangeView[]
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const bool = (v: unknown): boolean => v === true

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

/** `get_dataset_profile` 的结果。 */
export function asProfileView(details: unknown): ProfileView | null {
  if (!isRecord(details)) return null
  if (!Array.isArray(details['fields'])) return null

  return {
    versionId: str(details['version_id']),
    rowCount: num(details['row_count']),
    fieldCount: num(details['field_count']),
    truncated: bool(details['truncated']),
    quality: arr(details['quality']).filter((q): q is string => typeof q === 'string'),
    fields: arr(details['fields'])
      .filter(isRecord)
      .map((f) => ({
        name: str(f['name']),
        dtype: str(f['dtype']),
        nullRatio: num(f['null_ratio']),
        uniqueCount: num(f['unique_count']),
        min: typeof f['min'] === 'string' ? f['min'] : null,
        max: typeof f['max'] === 'string' ? f['max'] : null,
        topValues: arr(f['top_values']).filter((v): v is string => typeof v === 'string'),
      })),
  }
}

/** `get_page_layout` 的结果。 */
export function asLayoutView(details: unknown): LayoutView | null {
  if (!isRecord(details)) return null
  if (!Array.isArray(details['nodes'])) return null
  const page = isRecord(details['page']) ? details['page'] : {}

  return {
    pageName: str(page['name']),
    pageWidth: num(page['width']),
    pageHeight: num(page['height']),
    nodeCount: num(details['node_count']),
    truncated: bool(details['truncated']),
    nodes: arr(details['nodes'])
      .filter(isRecord)
      .map((n) => ({
        id: str(n['id']),
        kind: str(n['kind']),
        name: str(n['name']),
        x: num(n['x']),
        y: num(n['y']),
        w: num(n['w']),
        h: num(n['h']),
        locked: bool(n['locked']),
        hidden: bool(n['hidden']),
        text: typeof n['text'] === 'string' ? n['text'] : undefined,
      })),
  }
}

/** `apply_canvas_patch` 的结果。`lines` 就是给人看的人话，直接用。 */
export function asPatchView(details: unknown): PatchView | null {
  if (!isRecord(details)) return null
  // 认形状看**渲染器真正要用的那两样**：能点的逐条改动，或退而求其次的合计行。
  // 两样都没有就不是我们认识的结果（老记录 / 换了形状），交给调用方退回原文。
  if (!Array.isArray(details['lines']) && !Array.isArray(details['changes'])) return null

  const kinds = new Set(['add', 'update', 'remove'])
  return {
    lines: arr(details['lines']).filter((l): l is string => typeof l === 'string'),
    skippedLocked: arr(details['skipped_locked']).filter((l): l is string => typeof l === 'string'),
    changedCount: arr(details['changes']).length,
    changes: arr(details['changes'])
      .filter(isRecord)
      .map((c) => ({
        id: str(c['id']),
        kind: (kinds.has(str(c['kind'])) ? str(c['kind']) : 'update') as PatchChangeView['kind'],
        label: str(c['label']),
      }))
      // 没有 id 的条目定位不了，留着只会是个点不动的行
      .filter((c) => c.id.length > 0),
  }
}

/** `list_datasets` 的结果：卡片收起来时那一行"多少个数据集"。 */
export interface DatasetListView {
  total: number
  omitted: number
  datasets: Array<{
    name: string
    source: string
    rowCount: number | null
    version: string | null
    projects: string[]
  }>
}

export function asDatasetListView(details: unknown): DatasetListView | null {
  if (!isRecord(details) || !Array.isArray(details['datasets'])) return null
  if (typeof details['total'] !== 'number') return null

  return {
    total: details['total'],
    omitted: num(details['omitted']),
    datasets: arr(details['datasets'])
      .filter(isRecord)
      .map((d) => ({
        name: str(d['name']),
        source: str(d['source_kind']),
        rowCount: typeof d['row_count'] === 'number' ? d['row_count'] : null,
        version: typeof d['latest_version_num'] === 'number' ? `v${d['latest_version_num']}` : null,
        projects: arr(d['projects']).filter((p): p is string => typeof p === 'string'),
      }))
      .filter((d) => d.name.length > 0),
  }
}

/** `preview_dataset_rows` / `run_readonly_sql` 的结果：列 + 行（都是字符串）。 */
export interface RowsResultView {
  columns: string[]
  rows: string[][]
  truncated: boolean
  /** 状态 / 质量 / 行数 / 耗时 —— 按重要性排好，界面直接一行说完。 */
  notes: string[]
}

export function asRowsResultView(details: unknown): RowsResultView | null {
  if (!isRecord(details) || !Array.isArray(details['columns']) || !Array.isArray(details['rows'])) {
    return null
  }
  const columns = arr(details['columns'])
    .filter(isRecord)
    .map((c) => str(c['name']))
    .filter((name) => name.length > 0)
  // 校验失败的 SQL 没有列，但那正是最该看清的情况（issues 说明原因）——不能退回原文。
  if (columns.length === 0 && str(details['status']) !== 'invalid') return null

  const rows = arr(details['rows'])
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) => row.map((cell) => (typeof cell === 'string' ? cell : String(cell ?? ''))))

  return {
    columns,
    rows,
    truncated: bool(details['truncated']),
    notes: rowsNotes(details, rows.length),
  }
}

/** 表格结果的提示行：校验失败最重要，其次质量标记，最后是行数与耗时。 */
function rowsNotes(details: Record<string, unknown>, rowCount: number): string[] {
  const notes: string[] = []
  const issues = arr(details['issues']).filter(isRecord)
  if (str(details['status']) === 'invalid' || issues.length > 0) {
    for (const issue of issues) {
      const message = str(issue['message'])
      if (message) notes.push(message)
    }
    if (notes.length === 0) notes.push('SQL 没通过校验')
  }
  for (const note of arr(details['quality'])) {
    if (typeof note === 'string') notes.push(note)
  }
  if (typeof details['row_count'] === 'number') notes.push(`共 ${details['row_count']} 行`)
  else if (typeof details['total_rows'] === 'number') notes.push(`共 ${details['total_rows']} 行`)
  if (typeof details['elapsed_ms'] === 'number') notes.push(`用时 ${details['elapsed_ms']}ms`)
  if (bool(details['truncated'])) notes.push(`只显示前 ${rowCount} 行`)
  return notes
}

/** `list_projects` 的结果。 */
export interface ProjectListView {
  total: number
  omitted: number
  projects: Array<{ name: string; description: string; updatedAt: string }>
}

export function asProjectListView(details: unknown): ProjectListView | null {
  if (!isRecord(details) || !Array.isArray(details['projects'])) return null
  if (typeof details['total'] !== 'number') return null

  return {
    total: details['total'],
    omitted: num(details['omitted']),
    projects: arr(details['projects'])
      .filter(isRecord)
      .map((p) => ({
        name: str(p['name']),
        description: str(p['description']),
        updatedAt: str(p['updated_at']),
      }))
      .filter((p) => p.name.length > 0),
  }
}

/** `get_dataset` 的结果：数据集名 + 版本清单。 */
export interface DatasetDetailView {
  name: string
  versionCount: number
  versions: Array<{
    version: string
    status: string
    rows: number | null
    createdAt: string
  }>
}

export function asDatasetDetailView(details: unknown): DatasetDetailView | null {
  if (!isRecord(details) || !isRecord(details['dataset'])) return null
  if (!Array.isArray(details['versions'])) return null
  const name = str((details['dataset'] as Record<string, unknown>)['name'])
  if (name.length === 0) return null

  return {
    name,
    versionCount: num(details['version_count']),
    versions: arr(details['versions'])
      .filter(isRecord)
      .map((v) => ({
        version: typeof v['version_num'] === 'number' ? `v${v['version_num']}` : str(v['id']),
        status: str(v['status']),
        rows: typeof v['row_count'] === 'number' ? v['row_count'] : null,
        createdAt: str(v['created_at']),
      })),
  }
}

/** 百分比显示：0.1234 → `12.3%`。 */
export function formatRatio(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`
}

const TODO_STATUSES = new Set(['pending', 'in_progress', 'completed'])

/** `todo_write` 的结果：那张清单（状态 + 内容），界面按顺序画勾。 */
export interface TodoView {
  todos: Array<{ content: string; status: 'pending' | 'in_progress' | 'completed' }>
  total: number
  completed: number
}

export function asTodoView(details: unknown): TodoView | null {
  if (!isRecord(details) || !Array.isArray(details['todos'])) return null
  const todos = arr(details['todos'])
    .filter(isRecord)
    .map((todo) => {
      const status = str(todo['status'])
      return {
        content: str(todo['content']).trim(),
        status: (TODO_STATUSES.has(status)
          ? status
          : 'pending') as TodoView['todos'][number]['status'],
      }
    })
    // 没有内容的行画出来只是一条空线。
    .filter((todo) => todo.content.length > 0)
  if (todos.length === 0) return null
  return {
    todos,
    total: todos.length,
    completed: todos.filter((todo) => todo.status === 'completed').length,
  }
}

/** `ask_user_question` 的结果：问过什么、用户选了什么（回答过的卡片要能回看）。 */
export interface AskAnswersView {
  items: Array<{ question: string; selected: string[]; custom: string | null }>
}

export function asAskAnswersView(details: unknown): AskAnswersView | null {
  if (!isRecord(details) || !Array.isArray(details['answers'])) return null
  const questions = arr(details['questions']).filter(isRecord)
  const byId = new Map(questions.map((question) => [str(question['id']), question]))
  const items = arr(details['answers'])
    .filter(isRecord)
    .map((answer) => {
      const question = byId.get(str(answer['questionId']))
      const custom = typeof answer['custom'] === 'string' ? answer['custom'] : null
      return {
        question: question ? str(question['question']) : '',
        selected: arr(answer['selected']).filter(
          (value): value is string => typeof value === 'string',
        ),
        custom: custom !== null && custom.length > 0 ? custom : null,
      }
    })
    .filter((item) => item.question.length > 0)
  return items.length > 0 ? { items } : null
}
