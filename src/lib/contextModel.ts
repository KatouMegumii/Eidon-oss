import { ROUTES } from './routeUtils'

/**
 * Shared Context Model (desktop shell refactor, Phase 2).
 *
 * Every route resolves to a single context:
 *
 *   { parent: "Test1", current: "销售分析", actions: [...] }
 *
 * One source of truth for the title shown in the macOS unified toolbar and
 * the Windows page context header — both platforms consume the SAME model,
 * only the placement differs (design doc §14–15).
 *
 * Rules (design doc §3):
 *   - Single-level pages (no meaningful parent) → current only: "数据集"
 *   - Parent/current pages → "Parent / Current": "Test1 / 概览", "数据集 / 订单数据"
 *   - The current title is NEVER repeated below the context title.
 */

export interface PageContext {
  /** Weak parent segment — "数据集", project name, or null for root pages. */
  parent: string | null
  /** Strong current segment — the page's own name. */
  current: string
}

/**
 * 全局路由的 context（路径 → 标题）。
 *
 * 设置里有**分组的子页**（快捷键 / Eidon｜代码编辑器｜页面编辑器），
 * 父级就用侧栏那一组的分组名 —— 顶栏与侧栏说的是同一件事，不再退回成一条 `/settings/...` 路径。
 */
const GLOBAL_CONTEXTS: Record<string, PageContext> = {
  [ROUTES.datasets]: { parent: null, current: '数据集' },
  [ROUTES.tasks]: { parent: null, current: '任务中心' },
  [ROUTES.templates]: { parent: null, current: '模板' },
  [ROUTES.settings]: { parent: null, current: '外观' },
  [ROUTES.settingsStats]: { parent: null, current: '统计与凭证' },
  [ROUTES.settingsWorkspace]: { parent: null, current: '工作区' },
  [ROUTES.settingsMemory]: { parent: null, current: '记忆' },
  [ROUTES.settingsShortcuts]: { parent: null, current: '快捷键' },
  [ROUTES.settingsShortcutsApp]: { parent: '快捷键', current: 'Eidon' },
  [ROUTES.settingsShortcutsEditor]: { parent: '快捷键', current: '代码编辑器' },
  [ROUTES.settingsShortcutsCanvas]: { parent: '快捷键', current: '页面编辑器' },
  [ROUTES.credentials]: { parent: null, current: '凭证管理' },
}

/**
 * Resolve a pathname to its shared context. Pure function — no store, no
 * side effects, unit-testable.
 *
 * Examples:
 *   "/"                     → { parent: null, current: "首页" }
 *   "/datasets"             → { parent: null, current: "数据集" }
 *   "/datasets/:id"         → { parent: "数据集", current: <datasetName> }
 *   "/projects/p1"          → { parent: <projectName>, current: "概览" }
 *   "/projects/p1/data"     → { parent: <projectName>, current: "数据" }
 *   "/projects/p1/canvas/pg1" → { parent: <projectName>, current: "页面" }
 */
export function resolvePageContext(
  pathname: string,
  labels: { projectName?: string; datasetName?: string } = {},
): PageContext {
  // 全局页面（设置里那几个子页也在这里，免得 context 退回成一条路径）。
  const global = GLOBAL_CONTEXTS[pathname]
  if (global) return global

  // Home.
  if (pathname === ROUTES.home) {
    return { parent: null, current: '首页' }
  }

  // Dataset detail — parent is the 数据集 list page.
  const datasetMatch = pathname.match(/^\/datasets\/([^/]+)/)
  if (datasetMatch) {
    return {
      parent: '数据集',
      current: labels.datasetName ?? '数据集详情',
    }
  }

  // 对话里点开产物页面（三栏）：父级还是项目，当前是那张页面。
  // 页面编辑器会把 current 换成可点改名的 chip（`CanvasTopbar`）。
  const chatCanvasMatch = pathname.match(/^\/chat\/[^/]+\/canvas\/([^/]+)\/[^/]+/)
  if (chatCanvasMatch) {
    return {
      parent: labels.projectName ?? chatCanvasMatch[1],
      current: '页面',
    }
  }

  // Project routes — parent is the project name, current is the page.
  const projectMatch = pathname.match(/^\/projects\/([^/]+)(?:\/([^/]+))?/)
  if (projectMatch) {
    const projectName = labels.projectName ?? projectMatch[1]
    const page = projectMatch[2]
    if (!page || page === 'overview') {
      return { parent: projectName, current: '概览' }
    }
    if (page === 'data') {
      return { parent: projectName, current: '数据' }
    }
    // 页面编辑器：父级是项目，当前是那张页面的名字
    // （编辑器用 `usePageContextNode` 把它换成可点击改名的 chip）。
    if (page === 'canvas') {
      return { parent: projectName, current: '页面' }
    }
    // 分析是项目级对象：列表与编辑器都归到「分析」，编辑器再把标题覆盖成那张分析的名字。
    if (page === 'analyses') {
      return { parent: projectName, current: '分析' }
    }
    return { parent: projectName, current: page }
  }

  // Unknown — fall back to the path itself.
  return { parent: null, current: pathname }
}
