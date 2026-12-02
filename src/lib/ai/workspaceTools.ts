/**
 * 工作区工具（P7 · 拓展）：看项目里有哪些页面、新建一个页面并把你带过去。
 *
 * 这两个工具补上的是功能阶段留下的那个缺口 —— 用户定的形态是"首页只管发起，
 * agent 确定目标页面后**把用户带过去**"，但在没有它们之前，agent 只能改
 * **已经打开**的页面：从首页发起一个搭建任务时它无从下手。
 *
 * 三条口径：
 * 1. `list_pages` 只读（`auto`）；`create_page` 会改东西（`ask`），**先给干跑摘要**。
 * 2. 建完 / 打开时**真的跳过去**（走 `navBridge`）—— 在会话里跳成四栏（不离开对话，
 *    `pageRoute`），不在会话里才整屏进编辑器；跳不了就如实说，不假装。
 * 3. 跳过去之后页面编辑器是**异步挂载**的，所以这里会短暂等一下桥出现，
 *    并按实际情况告诉模型"现在可以改了"还是"页面还在加载"。
 */
import { Type } from 'typebox'
import { ROUTES, sessionIdInPath } from '../routeUtils'
import { pageApi, type CanvasPage } from '../pageApi'
import { pageLayoutApi } from '../pageLayoutApi'
import { projectApi } from '../projectApi'
import { findCachedPage, workspaceNav } from '../workspaceNav'
import { currentView } from './currentView'
import { getPageBridge } from '../bridges'
import { appNavigate, currentPathname } from '../bridges'
import type { EidonTool } from './tools'

/**
 * 页面打开在哪 —— 在会话里就**不离开对话**（四栏：对话 | 编辑器 | 产物栏），
 * 不在会话里才整屏进编辑器（用户 2026-11-16：从对话里打开 / 新建页面原先会整屏
 * 把人踢出对话；他要的是像点产物那一行那样，直接展开成四栏）。
 *
 * 判据只看地址：`/chat/:sid` 与四栏 `/chat/:sid/canvas/...` 都带着会话 id，
 * `/chat`（新会话）没有 —— 那段会话还没有 id，三栏的地址拼不出来。
 */
function pageRoute(projectId: string, pageId: string): string {
  const sessionId = sessionIdInPath(currentPathname())
  return sessionId
    ? ROUTES.chatCanvas(sessionId, projectId, pageId)
    : ROUTES.page(projectId, pageId)
}

export interface PageListView {
  project_id: string
  project_name: string
  page_count: number
  /** 上限之外还有多少（不静默截断）。 */
  omitted: number
  pages: Array<{ id: string; name: string; updated_at: string }>
}

/** 一次列多少页 —— 项目通常只有几页，给足；真多的话如实说略过了多少。 */
export const MAX_LISTED_PAGES = 50

const emptyParams = Type.Object({})

export const listPagesTool: EidonTool<typeof emptyParams, PageListView> = {
  name: 'list_pages',
  label: '看项目里的页面',
  description:
    '列出**当前项目**里的页面（id / 名字 / 更新时间）。' +
    '要改某个页面之前，先用它确认那个页面存在、叫什么；' +
    '如果用户还没指定页面，用它把候选念给用户听。',
  parameters: emptyParams,
  permission: 'auto',
  execute: async () => {
    const view = currentView()
    const projectId = view.project?.id
    if (!projectId) throw new Error('当前不在任何项目里（请先打开一个项目）')

    const all = await pageApi.list(projectId)
    const pages = all.slice(0, MAX_LISTED_PAGES)
    const summary: PageListView = {
      project_id: projectId,
      project_name: view.project?.name ?? '',
      page_count: all.length,
      omitted: Math.max(0, all.length - pages.length),
      pages: pages.map((p: CanvasPage) => ({
        id: p.id,
        name: p.name,
        updated_at: p.updated_at,
      })),
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(summary) }],
      details: summary,
    }
  },
}

const createParams = Type.Object({
  name: Type.Optional(
    Type.String({
      description: '页面名字。省略则由应用自动编号（"未命名页面 N"）。',
    }),
  ),
})

export interface CreatePageResult {
  page_id: string
  page_name: string
  project_id: string
  /** 是否真的把用户带过去了（没有导航出口时是 false）。 */
  navigated: boolean
  /** 页面编辑器是否已经挂载好 —— 只有它挂好了，下一步的改页面工具才用得上。 */
  editor_ready: boolean
}

/**
 * 等页面编辑器挂上桥。
 *
 * 新建页面之后 React 要渲染一帧才挂上编辑器，而模型可能**紧接着**就调
 * `apply_canvas_patch`。等一小会儿能让那条链稳；等不到就如实说"还在加载"，
 * 不要谎报"可以改了"。
 */
async function waitForEditor(pageId: string, timeoutMs = 1500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (getPageBridge()?.pageId === pageId) return true
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

export const createPageTool: EidonTool<typeof createParams, CreatePageResult> = {
  name: 'create_page',
  label: '新建页面',
  description:
    '在**当前项目**里新建一个页面，并**打开它**（用户会被带到那个页面）。' +
    '当用户要"做一个看板/一页报表"而当前没有合适的页面时用它。' +
    '建好之后你就可以用 get_page_layout / apply_canvas_patch 在上面搭内容了。',
  parameters: createParams,
  permission: 'ask',
  preview: (args) => {
    const name = (args as { name?: string } | undefined)?.name
    return { text: name ? `新建页面「${name}」并打开` : '新建页面并打开' }
  },
  // 签名是 `(toolCallId, params)` —— 只接一个参数拿到的是**调用 id**，
  // 那会把页面起名叫 `call_00_...`（pi 的契约，见 AgentTool.execute）。
  execute: async (_toolCallId, params) => {
    const view = currentView()
    const projectId = view.project?.id
    if (!projectId) throw new Error('当前不在任何项目里（请先打开一个项目）')

    // 走写回缓存的那条：侧栏 / 概览立刻看得到这一页（原来靠侧栏"换路由就重拉"兜着）
    const page = await workspaceNav().createPage(projectId, params.name)
    const navigated = appNavigate(pageRoute(projectId, page.id))
    // 跳不了就别等编辑器 —— 它根本不会出现。
    const editorReady = navigated ? await waitForEditor(page.id) : false

    const result: CreatePageResult = {
      page_id: page.id,
      page_name: page.name,
      project_id: projectId,
      navigated,
      editor_ready: editorReady,
    }
    // 如实说清到了哪一步：没跳成、或者编辑器还没挂好，模型都该知道。
    const note = !navigated
      ? '（页面已创建，但没能自动打开，请让用户自己打开它）'
      : editorReady
        ? '（已打开，可以开始改它了）'
        : '（已打开，但编辑器还在加载，稍后再改）'
    return {
      content: [{ type: 'text', text: `${page.name}（页面 ${page.id}）${note}` }],
      details: result,
    }
  },
}

/* ── 项目与导航（P7 · 工具面第二批） ───────────────────────────────── */

export interface ProjectListView {
  total: number
  omitted: number
  projects: Array<{ id: string; name: string; description: string; updated_at: string }>
}

/** 一次列多少项目 —— 工作区一般不会到这个量级。 */
export const MAX_LISTED_PROJECTS = 50

export const listProjectsTool: EidonTool<typeof emptyParams, ProjectListView> = {
  name: 'list_projects',
  label: '查看项目',
  description:
    '列出工作区里的项目（id / 名字 / 描述 / 更新时间）。' +
    `最多 ${MAX_LISTED_PROJECTS} 个，超出用 omitted 表示。` +
    '不在任何项目里、或者用户说"去 XX 项目"时，先用它确认项目 id，再看页面。',
  parameters: emptyParams,
  permission: 'auto',
  execute: async () => {
    const all = await projectApi.list()
    const kept = all.slice(0, MAX_LISTED_PROJECTS)
    const view: ProjectListView = {
      total: all.length,
      omitted: Math.max(0, all.length - kept.length),
      projects: kept.map((project) => ({
        id: project.id,
        name: project.name,
        description: project.description,
        updated_at: project.updated_at,
      })),
    }
    return {
      content: [{ type: 'text', text: JSON.stringify(view) }],
      details: view,
    }
  },
}

const openPageParams = Type.Object({
  page_id: Type.String({ description: '要打开的页面 id（从 list_pages / read_page 拿）' }),
})

export interface OpenPageResult {
  page_id: string
  page_name: string
  project_id: string
  navigated: boolean
  /** 页面编辑器是否已经挂好 —— 挂好了下一步才能改它。 */
  editor_ready: boolean
}

export const openPageTool: EidonTool<typeof openPageParams, OpenPageResult> = {
  name: 'open_page',
  label: '打开页面',
  description:
    '把用户**带到**某个页面（会切走他当前的页面，所以只在"要给他看 / 要改这一页"时用）。' +
    '只读：不改页面内容。打开之后 apply_canvas_patch 才改得动它。' +
    '页面 id 从 list_pages / read_page 拿；不确定是哪一页就先问，不要一个个试。',
  parameters: openPageParams,
  permission: 'auto',
  execute: async (_toolCallId, { page_id }) => {
    // 先读一次：既确认页面存在，也拿到它真正的所属项目（不用让模型再猜 project_id）。
    const layout = await pageLayoutApi.get(page_id)
    const projectId = layout.page.project_id
    const navigated = appNavigate(pageRoute(projectId, page_id))
    const editorReady = navigated ? await waitForEditor(page_id) : false
    const result: OpenPageResult = {
      page_id,
      page_name: layout.page.name,
      project_id: projectId,
      navigated,
      editor_ready: editorReady,
    }
    const note = !navigated
      ? '（没能自动打开，请让用户自己点开它）'
      : editorReady
        ? '（已打开，可以开始改它了）'
        : '（已打开，但编辑器还在加载，稍后再改）'
    return {
      content: [{ type: 'text', text: `${layout.page.name}${note}` }],
      details: result,
    }
  },
}

/* ── 页面维护（改名 / 删除） ─────────────────────────────────────────── */

const renamePageParams = Type.Object({
  page_id: Type.String({ description: '页面 id' }),
  name: Type.String({ description: '新页面名（最多 60 字）' }),
})

export interface RenamePageResult {
  page_id: string
  project_id: string
  old_name: string
  name: string
}

export const renamePageTool: EidonTool<typeof renamePageParams, RenamePageResult> = {
  name: 'rename_page',
  label: '页面改名',
  description:
    '给一个页面改名（任意页，不需要它正开着）。侧栏 / 顶栏 / 产物栏会立刻跟着变。' +
    '注意：画布上**组件**的改名用 apply_canvas_patch，不是这个。',
  parameters: renamePageParams,
  permission: 'ask',
  preview: (args) => {
    const raw = (args ?? {}) as Record<string, unknown>
    const name = typeof raw['name'] === 'string' ? raw['name'].trim() : ''
    const pageId = typeof raw['page_id'] === 'string' ? raw['page_id'] : ''
    const old = findCachedPage(pageId)?.name ?? pageId
    return { text: `页面「${old}」改名为「${name}」` }
  },
  execute: async (_toolCallId, { page_id, name }) => {
    const trimmed = name.trim().slice(0, 60)
    if (!trimmed) throw new Error('页面名不能为空')
    const layout = await pageLayoutApi.get(page_id)
    const oldName = layout.page.name
    const page = await workspaceNav().renamePage(page_id, trimmed)
    const result: RenamePageResult = {
      page_id,
      project_id: page.project_id,
      old_name: oldName,
      name: page.name,
    }
    return {
      content: [{ type: 'text', text: `「${oldName}」已改名为「${page.name}」` }],
      details: result,
    }
  },
}

const deletePageParams = Type.Object({
  page_id: Type.String({ description: '要删除的页面 id' }),
})

export interface DeletePageResult {
  page_id: string
  project_id: string
  name: string
  /** 被删的页面是不是当时正开着（开着的会先把用户带走）。 */
  was_open: boolean
}

export const deletePageTool: EidonTool<typeof deletePageParams, DeletePageResult> = {
  name: 'delete_page',
  label: '删除页面',
  description:
    '删除一个页面：文件挪进工作区**回收站**（设置 → 工作区 → 回收站可恢复），不是彻底销毁。' +
    '如果这一页正开着，会先把用户带回项目概览 / 对话。删之前先用 list_pages / 页面名确认是哪一页。',
  parameters: deletePageParams,
  permission: 'ask',
  preview: (args) => {
    const raw = (args ?? {}) as Record<string, unknown>
    const pageId = typeof raw['page_id'] === 'string' ? raw['page_id'] : ''
    const name = findCachedPage(pageId)?.name ?? pageId
    return { text: `删除页面「${name}」（进回收站，可恢复）` }
  },
  execute: async (_toolCallId, { page_id }) => {
    const layout = await pageLayoutApi.get(page_id)
    const projectId = layout.page.project_id
    const wasOpen = getPageBridge()?.pageId === page_id
    await workspaceNav().removePage(page_id)
    if (wasOpen) {
      const sessionId = sessionIdInPath(currentPathname())
      appNavigate(sessionId ? ROUTES.chat(sessionId) : ROUTES.project(projectId))
    }
    const result: DeletePageResult = {
      page_id,
      project_id: projectId,
      name: layout.page.name,
      was_open: wasOpen,
    }
    return {
      content: [
        {
          type: 'text',
          text: `已删除「${layout.page.name}」（进回收站，可在设置 → 工作区恢复）`,
        },
      ],
      details: result,
    }
  },
}

export const workspaceTools = [
  listPagesTool,
  createPageTool,
  listProjectsTool,
  openPageTool,
  renamePageTool,
  deletePageTool,
]
