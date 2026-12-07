import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Archive,
  ArchiveX,
  ArrowUpDown,
  Check,
  Clock,
  CirclePlus,
  Folder,
  FolderOpen,
  MessagesSquare,
  MoreHorizontal,
  Package,
  Pencil,
  Pin,
  PinOff,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { useProjectActions, useProjects } from '../../hooks/useProjects'
import { useSidebarPrefs } from '../../hooks/useSidebarPrefs'
import { useToast } from '../notifications/useToast'
import { useReorderDrag } from '../../lib/useReorderDrag'
import { applyStoredOrder, reorderSubset } from '../../lib/listReorder'
import {
  useLatestProjectPage,
  useProjectChildren,
  useWorkspaceNavActions,
} from '../../hooks/useWorkspaceNav'
import { SessionRow } from './SessionRow'
import { ProjectHeaderActions } from './ProjectHeaderActions'
import { queryKeys } from '../../lib/queryKeys'
import { workspaceApi } from '../../lib/workspaceApi'
import {
  ENTER_SPLIT_STATE,
  KEEP_SIDEBAR_STATE,
  ROUTES,
  browseArtifactsTarget,
  canvasPageInPath,
  newSessionIntent,
  pageEditorInPath,
  sessionIdInPath,
} from '../../lib/routeUtils'
import type { AgentSession } from '../../lib/agentSessionApi'
import { setChatColumnClosed, toggleChatColumn } from '../../lib/chatColumn'
import type { SidebarPrefs } from '../../lib/sidebarPrefsApi'
import { COMMANDS, registerCommand } from '../../lib/commands'
import { useCollapseAnim, useTreeFadeAnim } from '../../lib/anim'
import { type Project } from '../../lib/projectApi'

/**
 * 新建 / 改名 / 删除项目的三张卡都建在模态层（`DialogLayer`，Base UI Dialog）上：外壳首屏不该背
 * Base UI（`pnpm size` 预算），所以懒加载，第一次打开时再取（同 WorkspaceShell 里的 `Menu`）。
 */
/** 「更多」菜单懒加载：外壳首屏不背 Base UI（同 WorkspaceShell 的账户菜单）。 */
const Menu = lazy(() => import('../../components/controls/Menu').then((m) => ({ default: m.Menu })))
const CreateProjectModal = lazy(() =>
  import('../modals/CreateProjectModal').then((m) => ({ default: m.CreateProjectModal })),
)
const RenameProjectModal = lazy(() =>
  import('../modals/RenameProjectModal').then((m) => ({ default: m.RenameProjectModal })),
)
const ProjectDeleteDialog = lazy(() =>
  import('./ProjectDeleteDialog').then((m) => ({ default: m.ProjectDeleteDialog })),
)

/** 每个项目默认列几条对话（其余折起来，项目里的会话会一直长）。 */
const RECENT_SESSIONS = 5

/**
 * 项目子树的两种子项：**页面**与**对话**。
 *
 * 用户 2026-10-19 定了 B 方案（侧栏列"当前项目的对话"、首页列"全局最近"）：
 * 对话在项目的上下文里应该看得见，否则聊完就只剩浮窗里一个 `<select>`。
 */

/**
 * 项目的子树：项目下的页面。
 *
 * （分析原来也平铺在这里，2026-09-22 分析功能整体停用后只剩页面；
 * 等到新的设计落地，这里按新设计重做条目类型。）
 *
 * React 持有 `open`（唯一真相），容器由 useCollapseAnim（WAAPI）在收起与真实
 * 内容高度之间做过渡；动画结束后交回 CSS 静止态。`replay` 是整树展开时递增的
 * 计数器：展开的项目重放展开动画，收起的保持收起。
 */
function ProjectChildren({
  projectId,
  open,
  replay = 0,
  onOpenSession,
  query,
  filter,
  prefs,
  savePrefs,
}: {
  projectId: string
  open: boolean
  replay?: number
  onOpenSession: (sessionId: string) => void
  /** 搜索词（空 = 不过滤）。 */
  query: string
  /** 会话筛选：归档语义（隐藏 / 全部 / 只看已归档）。 */
  filter: 'active' | 'all' | 'archived'
  /** 侧栏偏好：排序方式与会话顺序都从这里读。 */
  prefs: SidebarPrefs
  savePrefs: (next: SidebarPrefs) => void
}) {
  /**
   * 项目下的真实页面与对话：只拉展开的项目（收起的不请求）。
   *
   * 原来侧栏依赖 `location.pathname`，每换一次路由就把展开的项目全部重拉一遍 —— 因为概览、画布、
   * AI 工具改了页面，侧栏只能靠重拉才看得到。现在大家写回同一份 query 缓存，侧栏直接跟着变。
   */
  const { sessions } = useProjectChildren(projectId, open)
  /**
   * 树里只留对话（用户 2026-11-05）：页面归「产物」，侧栏不再重复列一遍。
   * 搜索时按标题过滤 —— 过滤发生在子树里，项目分组不动。
   */
  const q = query.trim().toLowerCase()
  /**
   * 先排**完整**会话序列（含归档项），再按筛选 / 搜索裁显示：
   * 顺序落库的是完整序列，归档项只是暂时看不见，取消归档要回原位（口径照 DSH）。
   *
   * - 手动排序：用 `prefs.session_order[projectId]`；没列到的按当前时间补在后面。
   * - 最近更新：按"最近一次使用"降序（`last_run_at`，没有就用 `updated_at`）。
   * - 两种模式都先置顶（`sort` 稳定，所以段内顺序保持不变）。
   */
  const recentKey = (sn: AgentSession) => sn.last_run_at ?? sn.updated_at
  const baseOrder =
    prefs.order_by === 'manual'
      ? applyStoredOrder(sessions, prefs.session_order[projectId] ?? [])
      : [...sessions].sort((a, b) => recentKey(b) - recentKey(a))
  const ordered = baseOrder.sort((a, b) => (a.pinned ? 0 : 1) - (b.pinned ? 0 : 1))

  const byStatus =
    filter === 'archived'
      ? ordered.filter((sn) => sn.archived)
      : filter === 'all'
        ? ordered
        : ordered.filter((sn) => !sn.archived)
  const matched = q ? byStatus.filter((sn) => sn.title.toLowerCase().includes(q)) : byStatus
  const ref = useCollapseAnim(open, replay)
  /** 对话默认只列最近几条，其余折起来（会话会一直长，DSH 也这么收）。 */
  const [showAll, setShowAll] = useState(false)
  /**
   * 当前打开的会话：会话行也要有**选中态**（用户 2026-10-20："会话甚至没有
   * 选中的样式"）。
   *
   * ⚠️ 判据是**路由**（`/chat/:id`），不是 store 里的 `sessionId`。
   * store 里那份是"上次打开过的会话"，离开对话页之后它仍然留着 —— 拿它当选中态，
   * 就会出现"人在首页 / 设置页，侧栏某条对话却亮着"（用户 2026-10-22：
   * "为什么返回的时候那个会话会被选中"）。页面行用的是 `NavLink` 的 `isActive`，
   * 同一个口径：**看得见哪一页，才亮哪一行**。
   */
  const { pathname } = useLocation()
  const activeSessionId = /^\/chat\/([^/?#]+)/.exec(pathname)?.[1] ?? null

  // 搜索时全部摊开（不让"最近 5 条"把命中项藏起来）
  const shown = showAll || q ? matched : matched.slice(0, RECENT_SESSIONS)
  const hidden = matched.length - shown.length

  /**
   * 会话拖动（用户 2026-11-06："会话也需要拖动"）。
   *
   * 拖一下 = 改**完整序列**（归档项保住槽位）并**切到手动排序** —— 与 DSH 一致：
   * "拖拽置顶行或普通行都修改同一条完整序列并选择手动模式"。
   * 搜索态不接手势（行不完整，拖出来的顺序没有意义）。
   */
  const reorder = useReorderDrag({
    enabled: !q,
    ids: shown.map((sn) => sn.id),
    groupOf: (id) => (shown.find((sn) => sn.id === id)?.pinned ? 0 : 1),
    onTap: (id) => onOpenSession(id),
    onDrop: (nextShown) => {
      const full = reorderSubset(
        ordered.map((sn) => sn.id),
        nextShown,
      )
      savePrefs({
        ...prefs,
        order_by: 'manual',
        session_order: { ...prefs.session_order, [projectId]: full },
      })
    },
  })

  return (
    <div className="ws-tree-pages" data-open={open} ref={ref}>
      <div className="ws-tree-pages__inner" ref={reorder.containerRef}>
        {reorder.drag && (
          <span className="ws-tree-drop" style={{ top: reorder.drag.lineY }} aria-hidden="true" />
        )}
        {matched.length === 0 && (
          <p className="ws-sidebar__empty">{q ? '没有匹配的会话' : '暂无对话'}</p>
        )}

        {shown.map((session) => (
          <SessionRow
            key={session.id}
            session={session}
            active={session.id === activeSessionId}
            onOpen={() => onOpenSession(session.id)}
            drag={{
              onPointerDown: (e: React.PointerEvent<HTMLElement>) =>
                reorder.onRowPointerDown(e, session.id),
              onPointerMove: reorder.onRowPointerMove,
              onPointerUp: reorder.onRowPointerUp,
              onPointerCancel: reorder.onRowPointerCancel,
              dragging: reorder.draggingId === session.id,
              takeClickGuard: reorder.takeClickGuard,
            }}
          />
        ))}
        {hidden > 0 && (
          <button type="button" className="ws-tree-more-row" onClick={() => setShowAll(true)}>
            展开其余 {hidden} 个对话
          </button>
        )}
      </div>
    </div>
  )
}

/** Per-project action menu — CSS entrance animation (popover-enter). */

/**
 * Project file tree — a collapsible section under the global nav (mockup:
 * macos_blue_sidebar_from_mockup.html).
 *
 * Information architecture:
 *   Level 1 = project row (the project itself IS the overview entry)
 *   Level 2 = only the project's PAGES (real page routes, as they exist)
 *
 * No 概览 / 数据 items under a project: the project row navigates to the
 * overview, project data preview lives in the overview drawer, and full
 * dataset management happens at the global 数据集 page.
 *
 * The project row carries two separate interactions that never bleed into
 * each other:
 *   - row click      → navigate to the project overview
 *   - chevron click  → expand / collapse the page tree only
 * (the chevron stops propagation, so a chevron click never navigates).
 *
 * Active vs expanded are distinct: on a project overview the project row
 * gets the overview-active state; on a page route the page row is the single
 * active item and the project only provides the expanded context
 * (auto-expanded on route change).
 */
export function ProjectSidebarList() {
  const location = useLocation()
  const navigate = useNavigate()
  // 工作区身份：只在「项目」标题行最左边留一枚图标（用户 2026-11-17：
  // 单独一行太占地方）。hover 说明当前工作区名，点一下进「设置 → 工作区」。
  const workspace = useQuery({
    queryKey: queryKeys.workspaceCurrent(),
    queryFn: workspaceApi.current,
  })
  const workspaceName = workspace.data?.name

  /**
   * 在某个项目里开一段新对话（用户 2026-11-06）。
   *
   * 走**命令总线**（`COMMANDS.newSession`，由 agent 产品注册）—— 外壳不许 import 产品的 store
   * （`productBoundary.test.ts` 钉住）。所以这里只负责"开一段新的 + 去对话页"，
   * **对话归属哪个项目**要等会话归属那一刀（工作区主线）接上。
   */
  const startNewChat = (projectId: string) => {
    // 归属这个项目；模型由对话页取"该项目上一段会话的模型"（没有则默认）。
    navigate(ROUTES.chat(), { state: newSessionIntent(projectId) })
  }
  const nav = useWorkspaceNavActions()
  const { projects, loading } = useProjects()
  const { createProject, renameProject, deleteProject } = useProjectActions()
  /**
   * 侧栏偏好：折叠 / 置顶 / 手动顺序（用户 2026-11-06："落库持久，每次打开都能记住"）。
   *
   * 以前折叠存在 localStorage（重装 / 清缓存就丢）、置顶只在内存里（重启就没了）——
   * 现在三样都进 SQLite 的 `app_settings`（`sidebar_prefs_*`），随库走。
   * `ready` 之前不按空偏好渲染，免得"先全展开、再唰一下收起"。
   */
  const { notify } = useToast()
  const prefsError = useCallback(
    (title: string, detail?: string) => notify('error', title, detail),
    [notify],
  )
  const { prefs, ready: prefsReady, save: savePrefs } = useSidebarPrefs(prefsError)
  const collapsedIds = useMemo(() => new Set(prefs.collapsed_projects), [prefs.collapsed_projects])
  const pinnedIds = useMemo(() => new Set(prefs.pinned_projects), [prefs.pinned_projects])
  const [showCreate, setShowCreate] = useState(false)
  /**
   * 「更多」菜单（用户 2026-11-05；2026-11-06 对齐 DSH）：
   * - 排序方式 = **会话**的排序（最近更新 / 手动排序），落库并记住；
   *   项目顺序不归它管 —— 项目始终可以拖（同级重排）。
   * - 筛选会话 = 隐藏已归档（默认）/ 全部对话（显示已归档）/ 仅显示已归档。
   */
  const orderBy = prefs.order_by
  const setOrderBy = (next: 'updated' | 'manual') => savePrefs({ ...prefs, order_by: next })
  const [filterMode, setFilterMode] = useState<'active' | 'all' | 'archived'>('active')
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null)
  /** 搜索态：整行换成输入框（用户 2026-11-05）。 */
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus()
  }, [searchOpen])
  const closeSearch = useCallback(() => {
    setSearchOpen(false)
    setQuery('')
  }, [])

  /**
   * 点搜索框**外面任何地方**都要关掉（用户 2026-11-05）—— 不能只靠 × 和 Esc。
   * 用 `pointerdown` 而不是 `click`：拖拽/选词起手也算"离开"，手感跟原生搜索框一致。
   */
  useEffect(() => {
    if (!searchOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const el = headerRef.current
      if (el && !el.contains(e.target as Node)) closeSearch()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [searchOpen, closeSearch])
  const [menuFor, setMenuFor] = useState<Project | null>(null)
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const [renameTarget, setRenameTarget] = useState<Project | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  // Bumped on every whole-tree EXPAND: open pages replay their expand
  // animation while closed pages stay closed (no churn, no forced expand).
  // Collapse bumps nothing — the list is display:none, pages keep their
  // state, so their close animation would never be seen anyway.
  // 整树不再"一键展开"（用户 2026-11-05），replay 没有递增入口了；保留 0 让子树动画代码不动。
  const treeVersion = 0

  // Register the CreateProject command (Phase 2) — its modal lives here.
  // Note: COMMANDS.toggleSidebar is owned by WorkspaceShell (it toggles the
  // whole sidebar, not the project tree). The internal 项目 header still
  // handles project-tree collapse via its own onClick.
  useEffect(() => {
    registerCommand({
      id: COMMANDS.createProject,
      label: '新建项目',
      run: () => setShowCreate(true),
    })
  }, [])

  // Whole-tree collapse/expand. The project list stays MOUNTED, its opacity
  // is animated by useTreeFadeAnim (WAAPI fade), and pointer-events/visibility
  // are gated in CSS so a hidden list still occupies its flex space (three-
  // section layout stays stable) but doesn't intercept clicks. Level-2 pages
  // never remount: on expand, open pages replay their expand animation (via
  // treeVersion) and closed pages stay closed — no "expand everything, then
  // collapse" churn and no forced state drift.
  const listFadeRef = useTreeFadeAnim(true)

  // Projects are loaded once by AppShell; this component only renders the
  // tree and never triggers its own fetch (avoids duplicate loads that
  // flash the list on route changes).

  const activeProjectId = location.pathname.startsWith('/projects/')
    ? location.pathname.split('/')[2]
    : null

  // The current route's project stays expanded so the user always sees the
  // page context — never collapse the tree the user is inside.
  //
  // **每次进入这个项目只展开一次**（而不是每次偏好变化都展开）：偏好是异步读回来的，
  // 挂载那一帧还是空的，不跟着重跑就出现"库里记着收起、当前项目却没展开"；
  // 但若每次都跑，用户手动收起当前项目会被立刻弹回来（2026-11-06）。
  const autoExpandedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!activeProjectId) {
      autoExpandedFor.current = null
      return
    }
    if (!prefsReady) return
    // 先认领这次进入（不管要不要展开）：认领之后用户手动收起的就**不再**被弹开。
    if (autoExpandedFor.current === activeProjectId) return
    autoExpandedFor.current = activeProjectId
    if (!collapsedIds.has(activeProjectId)) return
    savePrefs({
      ...prefs,
      collapsed_projects: prefs.collapsed_projects.filter((id) => id !== activeProjectId),
    })
  }, [activeProjectId, prefsReady, collapsedIds, prefs, savePrefs])

  /**
   * 菜单只该"贴着那颗按钮"活很短的一刻。下面三种情况一律关掉
   * （用户 2026-11-06 报"失焦没消失、跑到偏移的位置"）：
   *   ① 换了路由；② 侧栏/页面滚动（锚点跟着走，菜单却留在旧坐标）；
   *   ③ 窗口尺寸变化。
   * 这些情况下 `AnchoredLayer` 手里的锚点可能已经被重新渲染换掉了，
   * 与其让它按旧 rect 重算，不如直接收起来 —— 桌面菜单都是这个行为。
   */
  useEffect(() => {
    if (!menuFor) return
    const close = () => {
      setMenuFor(null)
      setMenuAnchor(null)
    }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [menuFor])

  useEffect(() => {
    setMenuFor(null)
    setMenuAnchor(null)
  }, [location.pathname])

  /** 展开 / 收起一个项目的会话（立刻写回偏好：下次打开还是这个样子）。 */
  const toggleProject = (id: string) => {
    const next = collapsedIds.has(id)
      ? prefs.collapsed_projects.filter((x) => x !== id)
      : [...prefs.collapsed_projects, id]
    savePrefs({ ...prefs, collapsed_projects: next })
  }

  /**
   * 打开项目操作菜单：**只记锚点按钮**，位置交给 `Menu`（`AnchoredLayer`）算 ——
   * 它按锚点下沿展开、放不下自动翻面。原来手写 `left/top` 会飘到侧栏外面
   * （2026-11-06 用户报的偏移）。
   */
  const openProjectMenu = (e: React.MouseEvent, project: Project) => {
    e.preventDefault()
    e.stopPropagation()
    const el = e.currentTarget as HTMLElement
    setMenuFor(project)
    setMenuAnchor((prev) => (prev ? null : el))
  }

  const togglePin = (project: Project) => {
    const next = pinnedIds.has(project.id)
      ? prefs.pinned_projects.filter((x) => x !== project.id)
      : [...prefs.pinned_projects, project.id]
    savePrefs({ ...prefs, pinned_projects: next })
    setMenuFor(null)
  }

  /** 这个项目最近更新的一页（菜单打开才拉；「浏览产物」用它）。 */
  const latestMenuPage = useLatestProjectPage(menuFor?.id)

  /** 打开最近更新的一页（画板 + 产物栏）；落点规矩在 `lib/routeUtils` 的 `browseArtifactsTarget`。 */
  const browseArtifacts = (project: Project) => {
    setMenuFor(null)
    setMenuAnchor(null)
    if (!latestMenuPage) return
    const to = browseArtifactsTarget(
      location.pathname,
      project.id,
      latestMenuPage.id,
      (sessionId) => nav.findSession(sessionId)?.project_id,
    )
    if (to.path === location.pathname) return
    navigate(to.path, to.keepSidebar ? { state: KEEP_SIDEBAR_STATE } : undefined)
  }

  /**
   * 项目顺序 = **始终手动**（DSH 的「拖拽 Workspace 仅重排同级项目」，没有模式开关）：
   * 用户拖出来的顺序在前，没列到的（刚建的 / 别人加的）按后端顺序接在后面。
   * 置顶的仍浮到最前；`sort` 是稳定的，所以同一组内保持手动顺序。
   */
  const sorted = useMemo(
    () =>
      applyStoredOrder(projects, prefs.project_order).sort(
        (a, b) => (pinnedIds.has(a.id) ? 0 : 1) - (pinnedIds.has(b.id) ? 0 : 1),
      ),
    [projects, prefs.project_order, pinnedIds],
  )

  /** 偏好读回来之前先不画行：否则会"先全展开、再唰一下收起"。 */
  const visibleProjects = prefsReady ? sorted : []

  /**
   * 项目拖动换顺序（用户 2026-11-06："不需要向上向下的按钮，直接拖"）。
   *
   * 项目**任何时候都能拖**（顺序不归"排序方式"管 —— 那一项管的是会话）；
   * 搜索态不接手势（行不完整，拖出来的顺序没有意义）。
   * 置顶的只在置顶段内换位置（`groupOf`），否则松手会被"置顶优先"排回去，看着像没反应。
   */
  const reorder = useReorderDrag({
    enabled: !query.trim() && prefsReady,
    ids: sorted.map((p) => p.id),
    groupOf: (id) => (pinnedIds.has(id) ? 0 : 1),
    onDrop: (next) => savePrefs({ ...prefs, project_order: next }),
    // 没拖 = 点一下：展开 / 收起（不靠 click，见 `useReorderDrag.onTap`）
    onTap: (id) => toggleProject(id),
  })

  return (
    <div className="ws-sidebar__projects">
      {/* 标题行不是按钮（用户 2026-11-05）：整树不需要收起，所以这里没有 hover 底色、
          没有 chevron，也不抢键盘焦点 —— 三个动作按钮各自是独立按钮。 */}
      <div className="ws-sidebar__project-header" data-searching={searchOpen} ref={headerRef}>
        <div className="ws-sidebar__project-headline">
          {/* 标题就是当前工作区名（用户 2026-11-17）：这一栏既是身份，也是项目树的入口。 */}
          <span className="ws-sidebar__project-title">{workspaceName ?? '项目'}</span>
          <ProjectHeaderActions
            onSearch={() => setSearchOpen(true)}
            onCreate={() => setShowCreate(true)}
            moreAnchor={moreAnchor}
            onToggleMore={(anchor) => setMoreAnchor((prev) => (prev ? null : anchor))}
          />
        </div>

        {/* 「更多」：排序 / 筛选。选项是**单选**，生效的那一项右边打勾。 */}
        {moreAnchor && (
          <Suspense fallback={null}>
            <Menu
              anchor={moreAnchor}
              open
              onClose={() => setMoreAnchor(null)}
              className="ws-proj-menu"
              ariaLabel="列表选项"
            >
              <p className="ws-proj-menu__group">排序方式</p>
              <button
                className="ws-proj-menu__item"
                role="menuitemradio"
                aria-checked={orderBy === 'manual'}
                onClick={() => {
                  setOrderBy('manual')
                  setMoreAnchor(null)
                }}
              >
                <ArrowUpDown size={14} />
                <span>手动排序</span>
                {orderBy === 'manual' && <Check size={14} className="ws-proj-menu__check" />}
              </button>
              <button
                className="ws-proj-menu__item"
                role="menuitemradio"
                aria-checked={orderBy === 'updated'}
                onClick={() => {
                  setOrderBy('updated')
                  setMoreAnchor(null)
                }}
              >
                <Clock size={14} />
                <span>最近更新</span>
                {orderBy === 'updated' && <Check size={14} className="ws-proj-menu__check" />}
              </button>

              <div className="ws-proj-menu__sep" role="separator" />

              <p className="ws-proj-menu__group">筛选会话</p>
              {(
                [
                  { id: 'active', label: '隐藏已归档', icon: <ArchiveX size={14} /> },
                  {
                    id: 'all',
                    label: '全部对话（显示已归档）',
                    icon: <MessagesSquare size={14} />,
                  },
                  { id: 'archived', label: '仅显示已归档', icon: <Archive size={14} /> },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  className="ws-proj-menu__item"
                  role="menuitemradio"
                  aria-checked={filterMode === opt.id}
                  onClick={() => {
                    setFilterMode(opt.id)
                    setMoreAnchor(null)
                  }}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                  {filterMode === opt.id && <Check size={14} className="ws-proj-menu__check" />}
                </button>
              ))}
            </Menu>
          </Suspense>
        )}

        {/* 搜索态：与标题行**同一格**叠着，只做透明度 + 横向缩放（不换行、不撑高）。 */}
        <div className="ws-sidebar__search">
          <Search size={13} className="ws-sidebar__search-icon" aria-hidden="true" />
          <input
            ref={searchRef}
            className="ws-sidebar__search-input"
            placeholder="搜索会话名称"
            aria-label="搜索会话名称"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') closeSearch()
            }}
          />
          <button
            className="ws-sidebar__search-clear"
            aria-label="关闭搜索"
            title="关闭搜索"
            onClick={closeSearch}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Project list — always mounted; opacity fade via useTreeFadeAnim.
          When collapsed, CSS hides it from clicks (visibility+pointer-events)
          but it keeps its flex space so the three-section layout is stable.
          Level-2 pages never remount, so they keep their state and only
          animate when they truly need to. */}
      <div
        className="ws-sidebar__project-list"
        ref={(el) => {
          listFadeRef.current = el as HTMLDivElement | null
          reorder.containerRef.current = el
        }}
      >
        {/* 拖动时的插入位横线（同组内），跟着指针走的那条 */}
        {reorder.drag && (
          <span className="ws-tree-drop" style={{ top: reorder.drag.lineY }} aria-hidden="true" />
        )}
        {/* Only show 加载中 when there is nothing to render yet — a
              refresh with existing data must not flash the empty state. */}
        {loading && projects.length === 0 && <p className="ws-sidebar__empty">加载中…</p>}
        {!loading && prefsReady && sorted.length === 0 && (
          <p className="ws-sidebar__empty">暂无项目，点 + 创建</p>
        )}
        {visibleProjects.map((p) => {
          const open = !collapsedIds.has(p.id)
          // **只有停在这一行才亮**：进到它下面的页面（如页面编辑器 `/canvas/:pageId`）时，
          // 亮的只有那一页，项目行不再跟着亮（否则一棵树里亮两行）。
          // 原先这里用的是"路径前缀命中项目 id"，与上面注释写的意图（页面路由下页面行是唯一
          // 选中项）正好相反——用户实机点名："只要显示树里最后一级的选中状态就好了"。
          const pinned = pinnedIds.has(p.id)
          return (
            <div key={p.id} className="ws-tree-project">
              {/* 整行 = 收起 / 展开（用户 2026-11-06）：项目主页要迁到工作区，这一行不再是链接，
                所以也没有"选中行"；行内两个按钮各自 stopPropagation，不触发收起。 */}
              <div
                className="ws-tree-project-row"
                role="button"
                tabIndex={0}
                data-reorder-id={p.id}
                data-dragging={reorder.draggingId === p.id || undefined}
                aria-expanded={open}
                onPointerDown={(e) => reorder.onRowPointerDown(e, p.id)}
                onPointerMove={reorder.onRowPointerMove}
                onPointerUp={reorder.onRowPointerUp}
                onPointerCancel={reorder.onRowPointerCancel}
                /* 菜单开着时这一行要保持高亮：鼠标移进菜单后行就 hover 不到了
                 （菜单 portal 在 body 上），不标一下会"亮一下又灭掉"。 */
                data-menu-open={menuFor?.id === p.id}
                title={p.name}
                onClick={() => {
                  // 刚拖完的那一次 click 要吞掉，否则松手就把项目收起 / 展开了。
                  if (reorder.takeClickGuard()) return
                  toggleProject(p.id)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    toggleProject(p.id)
                  }
                }}
              >
                <span className="ws-tree-folder" aria-hidden="true">
                  {open ? <FolderOpen size={15} /> : <Folder size={15} />}
                </span>
                <span className="ws-project-name">{p.name}</span>
                {pinned && (
                  <span className="ws-tree-pinned" title="已置顶">
                    <Pin size={12} />
                  </span>
                )}
                <span className="ws-tree-row-actions">
                  <button
                    className="ws-tree-row-btn"
                    data-no-drag=""
                    aria-label="新对话"
                    title="新对话"
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      startNewChat(p.id)
                    }}
                  >
                    <CirclePlus size={15} />
                  </button>
                  <button
                    className="ws-tree-row-btn"
                    data-no-drag=""
                    aria-label="项目操作"
                    title="项目操作"
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      openProjectMenu(e, p)
                    }}
                  >
                    <MoreHorizontal size={15} />
                  </button>
                </span>
              </div>

              <ProjectChildren
                projectId={p.id}
                open={open}
                replay={treeVersion}
                query={query}
                filter={filterMode}
                prefs={prefs}
                savePrefs={savePrefs}
                onOpenSession={(id) => {
                  /* 从侧栏点一段对话 = 导航到那个会话页。
                     **同一个项目里换会话**：页面留着、只换对话内容（用户 2026-11-16："打开一个页面
                     时切会话，不应该把页面也关掉"）。
                     **换到别的项目的会话**：那一页属于旧项目，要跟着关掉（用户 2026-11-17：
                     "当我换项目的时候，怎么还是只切对话？"）。 */
                  const splitPage = canvasPageInPath(location.pathname)
                  /* 「画板 + 产物栏」那一屏（整屏编辑器）也算"开着一页"：点会话时把这一页带进
                     四栏、对话栏按**窄**的展开（用户 2026-11-19："应该是展开窄的，而不是宽的"）。 */
                  const page = splitPage ?? pageEditorInPath(location.pathname)
                  /* **再点一下当前这段会话**（用户 2026-11-19）：
                     四栏里（图二）= 收起 / 恢复对话栏，地址不动；只有对话时（图一）= 什么都不做
                     —— 两条路都不导航，所以这里直接 return。
                     换一段会话照旧按窄布局打开，收起不跟着过去。 */
                  if (splitPage && sessionIdInPath(location.pathname) === id) {
                    toggleChatColumn()
                    return
                  }
                  const target =
                    page && page.projectId === p.id
                      ? ROUTES.chatCanvas(id, page.projectId, page.pageId)
                      : ROUTES.chat(id)
                  /* 已经在这一段上（图一：只有对话时再点同一个会话）= 连历史都不该多一条。 */
                  if (target === location.pathname) return
                  setChatColumnClosed(false)
                  /* 从「画板 + 产物栏」进四栏：对话栏**从左边滑进来**（0 → 320），
                     别再演"整宽 → 320"——那一趟会让对话先铺满再收窄（用户 2026-11-19）。 */
                  navigate(target, !splitPage && page ? { state: ENTER_SPLIT_STATE } : undefined)
                }}
              />
            </div>
          )
        })}
      </div>

      {menuFor && menuAnchor && (
        <Suspense fallback={null}>
          <Menu
            anchor={menuAnchor}
            open
            onClose={() => {
              setMenuFor(null)
              setMenuAnchor(null)
            }}
            className="ws-project-menu"
            ariaLabel="项目操作"
          >
            <button
              className="ws-project-menu__item"
              role="menuitem"
              onClick={() => {
                togglePin(menuFor)
                setMenuAnchor(null)
              }}
            >
              {pinnedIds.has(menuFor.id) ? <PinOff size={14} /> : <Pin size={14} />}
              <span>{pinnedIds.has(menuFor.id) ? '取消置顶' : '置顶'}</span>
            </button>
            <button
              className="ws-project-menu__item"
              role="menuitem"
              onClick={() => {
                setRenameTarget(menuFor)
                setMenuFor(null)
                setMenuAnchor(null)
              }}
            >
              <Pencil size={14} />
              <span>重命名</span>
            </button>
            {/* 「浏览产物」：整屏打开这个项目最近更新的一页（画板 + 产物栏）。一页都没有时灰着。 */}
            <button
              className="ws-project-menu__item"
              role="menuitem"
              disabled={!latestMenuPage}
              title={latestMenuPage ? '打开最近更新的一页' : '这个项目还没有页面'}
              onClick={() => browseArtifacts(menuFor)}
            >
              <Package size={14} />
              <span>浏览页面</span>
            </button>
            <button
              className="ws-project-menu__item ws-project-menu__item--danger"
              role="menuitem"
              onClick={() => {
                setDeleteTarget(menuFor)
                setMenuFor(null)
                setMenuAnchor(null)
              }}
            >
              <Trash2 size={14} />
              <span>删除</span>
            </button>
          </Menu>
        </Suspense>
      )}

      <Suspense fallback={null}>
        {showCreate && (
          <CreateProjectModal onClose={() => setShowCreate(false)} onCreate={createProject} />
        )}

        {renameTarget && (
          <RenameProjectModal
            currentName={renameTarget.name}
            onClose={() => setRenameTarget(null)}
            onRename={(name) => renameProject(renameTarget.id, name)}
          />
        )}

        {/* 删项目 = 共享的 `ConfirmDialog`（danger 档）。原来这里有一个
          `modals/DeleteProjectDialog.tsx`，是 ConfirmDialog 的逐行复制（48 行，只有文案不同）；
          删掉它，用同一张卡。 */}
        {deleteTarget && (
          <ProjectDeleteDialog
            project={deleteTarget}
            onClose={() => setDeleteTarget(null)}
            onDelete={deleteProject}
          />
        )}
      </Suspense>
    </div>
  )
}
