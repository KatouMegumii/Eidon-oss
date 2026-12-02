/**
 * What the agent is looking at (P7 · context injection).
 *
 * Without this the model has no idea which project / page / dataset the user
 * means, so every question turns into "please give me a version_id". The view is
 * derived from the **route** (ids) plus the stores (names) — one source of truth,
 * no separate bookkeeping.
 *
 * Pure: the path parsing and the prompt block are testable without a router, a
 * store, or a DOM.
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core'

export type Surface =
  | 'home'
  | 'datasets'
  | 'dataset-detail'
  | 'project-overview'
  | 'page-editor'
  | 'chat'
  | 'chat-canvas'
  | 'tasks'
  | 'templates'
  | 'settings'
  | 'credentials'
  | 'unknown'

/** 画布上被选中的一枚组件 —— 只放模型算对齐 / 改位置要用的字段。 */
export interface SelectedNode {
  id: string
  name: string
  kind: string
  x: number
  y: number
  w: number
  h: number
  locked: boolean
  hidden: boolean
}

/**
 * 当前画布的选区（用户说「这几个 / 选中的」时指的就是它）。
 *
 * `total` 与 `nodes.length` 不一定相等：格式化时会截断，但总数要如实说。
 */
export interface CanvasSelection {
  nodes: SelectedNode[]
  total: number
  /** 这一页一共多少组件（`get_page_layout` 能看全）。 */
  pageNodeCount: number
  page: { width: number; height: number; layout: string }
  /** 「对齐参考」开关 —— 与用户看到的设置同一条，模型不该自己猜。 */
  alignTarget: 'selection' | 'canvas'
}

/** 当前版本可见字段的摘要（只在缓存里有的时候附带，不为了它多跑一次查询）。 */
export interface SchemaSummary {
  fields: Array<{ name: string; dtype: string }>
  total: number
}

export interface ViewContext {
  surface: Surface
  project?: { id: string; name: string | null }
  /** 普通对话页（`/chat/:sessionId`）：项目要从会话上补，路由里没有。 */
  session?: { id: string }
  page?: { id: string; name: string | null }
  dataset?: {
    id: string
    name: string | null
    versionId: string | null
    schema?: SchemaSummary
  }
  selection?: CanvasSelection
}

/** Name resolution supplied by the caller (stores live outside this module). */
export interface ViewLookup {
  projectName?: (id: string) => string | null | undefined
  pageName?: (id: string) => string | null | undefined
  datasetName?: (id: string) => string | null | undefined
  /** The version the user is actually looking at, if we can know it. */
  datasetVersionId?: (id: string) => string | null | undefined
}

const name = (fn: ((id: string) => string | null | undefined) | undefined, id: string) =>
  fn?.(id) ?? null

/**
 * Parse a pathname into the view. Ids come from the route; names from `lookup`.
 *
 * Unrecognised paths return `surface: 'unknown'` with no ids rather than
 * guessing — a wrong id is worse than no id, because the model will act on it.
 */
export function describeView(pathname: string, lookup: ViewLookup = {}): ViewContext {
  const path = pathname.replace(/\/+$/, '') || '/'

  if (path === '/') return { surface: 'home' }

  // 普通对话页：路由只有会话 id，**项目要从会话上补**（`currentView` 用
  // 会话 → 项目的那条源）。补不到就只是"在对话里"，不编一个项目。
  const chat = /^\/chat\/([^/]+)$/.exec(path)
  if (chat) {
    return { surface: 'chat', session: { id: decodeURIComponent(chat[1]) } }
  }

  // 四栏屏（对话 | 编辑器 | 产物栏）：用户就是在这里边看画布边聊的，
  // 所以它必须和整屏编辑器给出同一份 project / page —— 否则 agent 在这一屏
  // 连"你在哪一页"都不知道，只能靠反问。
  const split = /^\/chat\/([^/]+)\/canvas\/([^/]+)\/([^/]+)$/.exec(path)
  if (split) {
    const projectId = decodeURIComponent(split[2])
    const pageId = decodeURIComponent(split[3])
    return {
      surface: 'chat-canvas',
      project: { id: projectId, name: name(lookup.projectName, projectId) },
      page: { id: pageId, name: name(lookup.pageName, pageId) },
    }
  }

  const page = /^\/projects\/([^/]+)\/canvas\/([^/]+)$/.exec(path)
  if (page) {
    const projectId = decodeURIComponent(page[1])
    const pageId = decodeURIComponent(page[2])
    return {
      surface: 'page-editor',
      project: { id: projectId, name: name(lookup.projectName, projectId) },
      page: { id: pageId, name: name(lookup.pageName, pageId) },
    }
  }

  const project = /^\/projects\/([^/]+)$/.exec(path)
  if (project) {
    const projectId = decodeURIComponent(project[1])
    return {
      surface: 'project-overview',
      project: { id: projectId, name: name(lookup.projectName, projectId) },
    }
  }

  const dataset = /^\/datasets\/([^/]+)$/.exec(path)
  if (dataset) {
    const datasetId = decodeURIComponent(dataset[1])
    return {
      surface: 'dataset-detail',
      dataset: {
        id: datasetId,
        name: name(lookup.datasetName, datasetId),
        versionId: lookup.datasetVersionId?.(datasetId) ?? null,
      },
    }
  }

  if (path === '/datasets') return { surface: 'datasets' }
  if (path === '/tasks') return { surface: 'tasks' }
  if (path === '/templates') return { surface: 'templates' }
  if (path === '/credentials') return { surface: 'credentials' }
  if (path === '/settings' || path.startsWith('/settings/')) return { surface: 'settings' }

  return { surface: 'unknown' }
}

const SURFACE_LABEL: Record<Surface, string> = {
  home: '首页',
  datasets: '数据集列表',
  'dataset-detail': '数据集详情',
  'project-overview': '项目概览',
  'page-editor': '页面编辑器（画布）',
  chat: '对话',
  'chat-canvas': '对话 · 页面编辑器（分屏）',
  tasks: '任务中心',
  templates: '模板',
  settings: '设置',
  credentials: '凭证管理',
  unknown: '未知界面',
}

/** `「名字」` or a bare id when the name is not loaded yet. */
const labelled = (label: string | null) => (label ? `「${label}」` : '(未命名)')

/** 一次最多把多少枚选中组件说给模型（够对齐一屏里的东西，又不至于吃完预算）。 */
export const MAX_VIEW_SELECTED_NODES = 20
/** 字段摘要最多列多少个字段（其余让模型用 `get_dataset_profile` 取）。 */
export const MAX_VIEW_SCHEMA_FIELDS = 40

const ALIGN_TARGET_LABEL: Record<CanvasSelection['alignTarget'], string> = {
  selection: '选区包围盒（只选中 1 枚时按整个画布）',
  canvas: '整个画布',
}

const LAYOUT_LABEL: Record<string, string> = { free: '自由画布', grid: '网格布局' }

/**
 * 选区那一块。
 *
 * 这是"把选中的这几个对齐"能一句话说完的地方：模型拿到 id 与矩形，
 * 就不用反问"是哪几个"，也不用猜对齐到哪儿（参考位跟用户看到的开关走）。
 */
function formatSelection(selection: CanvasSelection): string[] {
  const shown = selection.nodes.slice(0, MAX_VIEW_SELECTED_NODES)
  const lines = [
    `- 画布上选中的组件（共 ${selection.total} 个；用户说「这几个 / 选中的」时指的就是它们）：`,
  ]
  for (const node of shown) {
    const flags = [node.locked ? '锁定' : '', node.hidden ? '不可见' : ''].filter(Boolean)
    lines.push(
      `  - 「${node.name}」 id=${node.id} ${node.kind} @${node.x},${node.y} ${node.w}×${node.h}` +
        (flags.length > 0 ? `（${flags.join('、')}）` : ''),
    )
  }
  if (selection.total > shown.length) {
    lines.push(`  - 另有 ${selection.total - shown.length} 个未列出（用 get_page_layout 看全）`)
  }
  const page = selection.page
  lines.push(
    `- 页面 ${page.width}×${page.height}（${LAYOUT_LABEL[page.layout] ?? page.layout}），` +
      `共 ${selection.pageNodeCount} 个组件；没选中的组件用 get_page_layout 读。`,
  )
  lines.push(`- 对齐参考：${ALIGN_TARGET_LABEL[selection.alignTarget]}`)
  return lines
}

/** 字段那一行：名字 + dtype，一行说完（不带空值率等统计 —— 那是 profile 的事）。 */
function formatSchema(schema: SchemaSummary): string {
  if (schema.total === 0) return '- 当前版本的可见字段：0 个（字段可能都被隐藏了）'
  const shown = schema.fields.slice(0, MAX_VIEW_SCHEMA_FIELDS)
  const suffix = schema.total > shown.length ? `，只列前 ${shown.length} 个` : ''
  return (
    `- 当前版本的可见字段（${schema.total} 个${suffix}）：` +
    shown.map((f) => `${f.name} ${f.dtype}`).join('、')
  )
}

/**
 * Render the view as a prompt block.
 *
 * Deliberately states the ids: the model needs them to call tools, and the whole
 * point of this block is that the user should not have to paste them. Returns
 * `null` when there is nothing worth saying (home / unknown), so we do not spend
 * tokens on "you are on the home page".
 */
export function formatViewContext(view: ViewContext): string | null {
  if (view.surface === 'home' || view.surface === 'unknown') return null

  const lines: string[] = [`- 界面：${SURFACE_LABEL[view.surface]}`]
  if (view.project) {
    lines.push(`- 当前项目：${labelled(view.project.name)}`)
    lines.push(`- project_id: ${view.project.id}`)
  }
  if (view.page) {
    lines.push(`- 当前页面：${labelled(view.page.name)}`)
    lines.push(`- page_id: ${view.page.id}`)
  }
  if (view.selection) lines.push(...formatSelection(view.selection))
  if (view.dataset) {
    lines.push(`- 当前数据集：${labelled(view.dataset.name)}`)
    lines.push(`- dataset_id: ${view.dataset.id}`)
    if (view.dataset.versionId) {
      lines.push(`- 正在查看的版本（用户说"这个数据集"时指的是它）：${view.dataset.versionId}`)
    } else {
      lines.push('- 版本 id 未知：需要时先用工具查，或问用户')
    }
    if (view.dataset.schema) lines.push(formatSchema(view.dataset.schema))
  }
  return lines.join('\n')
}

/** Section header; also the delimiter used to keep injection idempotent. */
export const VIEW_SECTION = '## 当前界面（应用自动附带）'

/**
 * Put the view block into the leading system message.
 *
 * Runs inside `pi`'s `transformContext`, which is called before every provider
 * request and whose result is **per-request** — the real transcript is not
 * touched, so the block cannot pile up turn after turn. The delimiter split is
 * belt-and-braces for the same reason.
 */
export function withViewContext(messages: AgentMessage[], block: string | null): AgentMessage[] {
  if (!block) return messages
  const index = messages.findIndex((message) => message.role === 'system')
  if (index < 0) return messages

  const message = messages[index]
  const base =
    typeof message.content === 'string' ? message.content.split(VIEW_SECTION)[0].trimEnd() : ''
  const next = [...messages]
  next[index] = { ...message, content: `${base}\n\n${VIEW_SECTION}\n${block}` } as AgentMessage
  return next
}
