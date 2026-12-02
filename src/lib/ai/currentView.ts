/**
 * Read the current view from the app's real state.
 *
 * Thin and impure on purpose: everything worth testing lives in `context.ts`.
 * The agent window renders **outside** the router (it has to stay mounted on
 * every route), so `useLocation()` is not available to it — the shell hands its
 * `location.pathname` to `navBridge` instead. Reading `router` directly from
 * here would be a `lib → router` reverse dependency (see `src/structure.test.ts`).
 */
import { useAiContextStore } from '../../store/aiContextStore'
import type { DatasetField, DatasetSummary } from '../datasetApi'
import type { PageLayout } from '../pageLayoutApi'
import type { Project } from '../projectApi'
import { queryClient } from '../queryClient'
import { queryKeys } from '../queryKeys'
import { findCachedPage } from '../workspaceNav'
import { getPageBridge, sessionProjectOf } from '../bridges'
import { nodeLabel } from '../pageEditor/nodes'
import { describeView, type CanvasSelection, type SchemaSummary, type ViewContext } from './context'
import { currentPathname } from '../bridges'

/**
 * 当前画布的选区。
 *
 * 只在**这一页真的开着**的时候有意义（桥上有 pageId）；路由被换掉、编辑器卸载、
 * 或者桥还指着上一页，都当作"没有选区"——宁可少说，也不要把别的页的选中说成这一页的。
 * 读失败（页面还在加载）同样只是没有选区，不能因此让整轮请求失败。
 */
function canvasSelection(pageId: string | undefined): CanvasSelection | undefined {
  if (!pageId) return undefined
  const bridge = getPageBridge()
  if (!bridge || bridge.pageId !== pageId) return undefined

  let layout: PageLayout
  try {
    layout = bridge.getLayout()
  } catch {
    return undefined
  }

  const byId = new Map(layout.nodes.map((node) => [node.id, node]))
  const nodes = bridge.getSelection().flatMap((id) => {
    const node = byId.get(id)
    return node
      ? [
          {
            id: node.id,
            name: nodeLabel(node),
            kind: node.kind,
            x: node.x,
            y: node.y,
            w: node.w,
            h: node.h,
            locked: node.locked,
            hidden: node.hidden,
          },
        ]
      : []
  })
  if (nodes.length === 0) return undefined

  return {
    nodes,
    total: nodes.length,
    pageNodeCount: layout.nodes.length,
    page: { width: layout.page.width, height: layout.page.height, layout: layout.page.layout },
    alignTarget: bridge.getAlignTarget(),
  }
}

/**
 * 当前版本的字段摘要 —— **只读缓存，不为了它多跑一次查询**。
 *
 * 数据集详情一打开，字段栏（`FieldsPane`）就把这份缓存拉热了；缓存没有时宁可
 * 让模型去调 `get_dataset_profile`，也不要在 `transformContext` 里等一次 IPC。
 * 只列可见字段：隐藏字段不该被拿去写分析。
 */
function datasetSchema(versionId: string | null): SchemaSummary | undefined {
  if (!versionId) return undefined
  const fields = queryClient.getQueryData<DatasetField[]>(queryKeys.versionFields(versionId))
  if (!fields) return undefined

  const visible = [...fields]
    .sort((a, b) => a.ordinal - b.ordinal)
    .filter((field) => field.visible !== false)
  return {
    fields: visible.map((field) => ({ name: field.name, dtype: field.dtype })),
    total: visible.length,
  }
}

/** Describe what the user is looking at right now. */
export function currentView(): ViewContext {
  const projects = queryClient.getQueryData<Project[]>(queryKeys.projects()) ?? []
  const focused = useAiContextStore.getState().focused

  const view = describeView(currentPathname(), {
    projectName: (id) => projects.find((p) => p.id === id)?.name,
    pageName: (id) => findCachedPage(id)?.name,
    // 数据集名/版本只从**列表缓存**取（`DatasetSummary` 自带 `latest_version_id`）：
    // 这样 AI 工具不再依赖"详情是否已加载"，也就不用把 store 的 detail 拖进来。
    datasetName: (id) =>
      (queryClient.getQueryData<DatasetSummary[]>(queryKeys.workspaceDatasets()) ?? []).find(
        (d) => d.id === id,
      )?.name,
    datasetVersionId: (id) => {
      // The page's live selection wins; `latest_version_id` is only a fallback
      // for surfaces that have no version picker (e.g. the datasets list).
      if (focused?.datasetId === id) return focused.versionId
      const summary = (
        queryClient.getQueryData<DatasetSummary[]>(queryKeys.workspaceDatasets()) ?? []
      ).find((d) => d.id === id)
      return summary?.latest_version_id ?? null
    },
  })

  // 普通对话页：路由里没有项目，从会话上补（工具要的正是项目 id）。
  // 补不到就留空 —— `list_pages` 会如实说"不在任何项目里"，而不是猜一个。
  if (view.surface === 'chat' && view.session) {
    const projectId = sessionProjectOf(view.session.id)
    if (projectId) {
      view.project = {
        id: projectId,
        name: projects.find((project) => project.id === projectId)?.name ?? null,
      }
    }
  }

  view.selection = canvasSelection(view.page?.id)
  if (view.dataset) view.dataset.schema = datasetSchema(view.dataset.versionId)
  return view
}

/**
 * 当前的项目 id —— 路由里有就用路由的；普通对话页从会话上补。
 *
 * 给输入框这类高频调用的地方用：`currentView()` 还要读画布选区与缓存，
 * 每敲一个键跑一遍是浪费；这里只要"在哪个项目里"。
 */
export function currentProjectId(): string | null {
  const view = describeView(currentPathname())
  if (view.project) return view.project.id
  if (view.surface === 'chat' && view.session) return sessionProjectOf(view.session.id)
  return null
}
