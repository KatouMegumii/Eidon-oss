import type { ReactNode } from 'react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { registerNavigator, registerPathnameSource } from '../../lib/bridges'
import { useRouteEnterAnim, useSidebarCollapseAnim } from '../../lib/anim'
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Database,
  LayoutTemplate,
  ListTodo,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  CirclePlus,
  RefreshCw,
  Settings,
  Square,
  X,
} from 'lucide-react'
import {
  ROUTES,
  contextInset,
  edgeInset,
  isChatCanvasRoute,
  isFullBleedRoute,
  isSettingsRoute,
  newSessionIntent,
  projectIdInPath,
} from '../../lib/routeUtils'
import { chatGrowFor } from '../../lib/shellLayout'
import { useActiveImportJobCount } from '../../hooks/useImportJobs'
import { useLocalProfile } from '../../hooks/useLocalProfile'
import { ProfileAvatar } from '../ProfileAvatar'
import { useConnectorBoot } from '../../lib/connectorRegistry'
import { BootStatus } from '../states/BootStatus'
import { EidonMark } from '../icons/EidonMark'
import { ProjectSidebarList } from './ProjectSidebarList'
import { SettingsSidebar } from './SettingsSidebar'
import { NotificationBridge } from '../notifications/NotificationBridge'
import { usePageProjectValue, useTopbarHidden } from './usePageContext'
import { COMMANDS, registerCommand, runCommand, unregisterCommand } from '../../lib/commands'
import * as platform from '../../lib/platform'
import { useIsFullscreen } from '../../lib/useIsFullscreen'
import { useWindowDragHandler } from '../../lib/useWindowDrag'
import { useFourColumnFrame } from './useFourColumnFrame'
import { useWindowCaption } from '../../lib/useWindowCaption'
import { useSidebarAnimWindow } from '../../hooks/useSidebarAnimWindow'
import { settingsContentWidthFor } from '../../lib/settingsLayout'
import { rafThrottle } from '../../lib/rafThrottle'
import { Badge } from '../controls/Badge'
import { Splitter } from '../controls/Splitter'
import {
  PANEL_WIDTH_DEFAULT as SIDEBAR_WIDTH_DEFAULT,
  PANEL_WIDTH_MAX as SIDEBAR_WIDTH_MAX,
  PANEL_WIDTH_MIN as SIDEBAR_WIDTH_MIN,
} from '../../lib/shellLayout'
import { ArtifactsPane } from './ArtifactsPane'
import { WorkspaceTopbar } from './WorkspaceTopbar'
import { ShellChromeProvider } from './shellChrome'
import { TopbarChromePinned } from './TopbarChromePinned'
import { useArtifactsPanel } from './useArtifactsPanel'
import { useEditorSidebarCollapse } from './useEditorSidebarCollapse'

/**
 * 账户菜单是外壳里唯一的 `Menu`：静态引入会把 Base UI（整套浮层底层）拖进首屏包（+94 KB，
 * 超 `pnpm size` 预算）。所以懒加载，第一次点开时再取；其余菜单都在懒加载的页面里。
 */
const Menu = lazy(() => import('../controls/Menu').then((m) => ({ default: m.Menu })))

/**
 * WorkspaceShell — the shared Sidebar-first workspace layout (spec:
 * 侧栏优先工作台). One fixed sidebar (brand + global nav + collapsible
 * project file tree + footer) + a slim context topbar + a scrollable content
 * frame.
 *
 * Projects are NOT a global nav item anymore — they live in the sidebar
 * project tree (ProjectSidebarList) below the global nav. WorkspaceShell is
 * rendered once by AppShell for **every** route — the page editor included:
 * 页面编辑器（画布）跟数据集详情页一样是这一条外壳里的全宽页（侧边栏一直在、
 * 顶栏 context/actions 共用），不再有"另一套编辑器外壳"（2026-09-23 收掉）。
 *
 * On macOS the topbar doubles as the unified window toolbar (design doc
 * §7–8): traffic-light padding on the left, then nav (sidebar toggle /
 * back / forward), the context title, and a flexible drag region.
 */

interface SidebarItem {
  to: string
  end?: boolean
  icon: typeof Database
  label: string
  disabled?: boolean
}

/**
 * 资源组（用户 2026-11-05：侧栏只留项目与对话）。
 *
 * 这三样没有项目维度，也没别处可去，但不该和项目抢同一段纵向空间 ——
 * 收成项目树下的一行图标，hover 出名字（`data-tooltip`）。
 * 「主页」入口一并去掉：它现在是个空壳，留着只是多一个点不出东西的导航。
 */
const RESOURCE_ITEMS: SidebarItem[] = [
  { to: ROUTES.datasets, icon: Database, label: '数据集' },
  { to: ROUTES.tasks, icon: ListTodo, label: '任务中心' },
  { to: ROUTES.templates, icon: LayoutTemplate, label: '模板' },
]

const SIDEBAR_COLLAPSED_KEY = 'ws.sidebarCollapsed.v1'
/* 侧栏的宽度档（默认 / 最小 / 最大）来自 `lib/shellLayout` —— 与右侧产物栏共用一组值
   （用户 2026-11-06："产物栏的最宽、最窄跟左边侧边栏一致"）。窄于默认 = 拖到底就收起。 */
/** How far past the left edge the pointer must move before we treat the
 * drag as a "collapse" gesture. Small values feel snappy; large values
 * prevent accidental collapses. */
const SIDEBAR_COLLAPSE_THRESHOLD = 40

/** Windows application menus (design doc §12) — File / Edit / View / Help.
 * Menu items invoke the shared command registry so the SAME handler runs
 * from a menu, a sidebar button, or a keyboard shortcut. */
interface WindowsMenuItem {
  label: string
  run: () => void
  shortcut?: string
  disabled?: boolean
}
interface WindowsMenu {
  label: string
  items: (WindowsMenuItem | 'divider')[]
}

const WINDOWS_MENUS: WindowsMenu[] = [
  {
    label: '文件',
    items: [
      { label: '新建项目', run: () => runCommand(COMMANDS.createProject), shortcut: 'Ctrl+N' },
      { label: '新建数据集', run: () => runCommand(COMMANDS.createDataset) },
      { label: '新建页面', run: () => runCommand(COMMANDS.createPage), disabled: true },
      'divider',
      { label: '导入', run: () => runCommand(COMMANDS.createDataset) },
      { label: '导出', run: () => runCommand(COMMANDS.export), disabled: true },
    ],
  },
  {
    label: '编辑',
    items: [
      { label: '撤销', run: () => document.execCommand('undo'), shortcut: 'Ctrl+Z' },
      { label: '重做', run: () => document.execCommand('redo'), shortcut: 'Ctrl+Y' },
      'divider',
      { label: '剪切', run: () => document.execCommand('cut'), shortcut: 'Ctrl+X' },
      { label: '复制', run: () => document.execCommand('copy'), shortcut: 'Ctrl+C' },
      { label: '粘贴', run: () => document.execCommand('paste'), shortcut: 'Ctrl+V' },
    ],
  },
  {
    label: '视图',
    items: [
      {
        label: '显示/隐藏侧边栏',
        run: () => runCommand(COMMANDS.toggleSidebar),
        shortcut: 'Ctrl+B',
      },
      { label: '刷新', run: () => runCommand(COMMANDS.refresh), shortcut: 'Ctrl+R' },
      { label: '全屏', run: () => runCommand(COMMANDS.export), disabled: true },
    ],
  },
  {
    label: '帮助',
    items: [{ label: '关于 Eidon', run: () => {}, disabled: true }],
  },
]

/**
 * 资源组那一行图标（低频入口）。
 *
 * 抽成子组件不是因为"文件太长"，而是 `functionSize` 那条守卫：`WorkspaceShell` 是
 * 已登记的巨函数，只许变小 —— 往里继续加 JSX 会让它变长。拆出来既守住规则，也让
 * "资源组"这个独立的一块有自己的名字。
 */
function SidebarResources() {
  return (
    <nav className="ws-sidebar__resources" aria-label="工作台">
      <div className="ws-sidebar__resource-tiles">
        {RESOURCE_ITEMS.map((item) => (
          <NavLink
            key={item.label}
            to={item.to}
            className={({ isActive }) =>
              `ws-sidebar__resource${isActive ? ' ws-sidebar__resource--active' : ''}`
            }
          >
            <span className="ws-sidebar__resource-icon" aria-hidden="true">
              <item.icon size={16} />
            </span>
            <span>{item.label}</span>
            {item.label === '任务中心' && <TaskBadge />}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}

/** Live badge next to the 任务中心 nav item: count of running/pending jobs. */
function TaskBadge() {
  const activeCount = useActiveImportJobCount()
  if (activeCount === 0) return null
  return (
    <Badge size="xs" tone="solid" className="task-center__badge">
      {activeCount}
    </Badge>
  )
}

export function WorkspaceShell({
  contextParent,
  contextCurrent,
  agentEntry,
  children,
}: {
  /** Weak parent segment, e.g. "数据集" or the project name (null for root pages). */
  contextParent: string | null
  /** Strong current segment, e.g. "数据集" or the dataset name. */
  contextCurrent: string
  /**
   * 应用级浮层入口（AI 助手），由 `app` 层组装后注入。
   * 外壳不认识任何具体功能 —— 它只负责把这块放在内容区上面（G3）。
   */
  agentEntry?: ReactNode
  children: ReactNode
}) {
  // Platform re-evaluated every render (detectMac on the live userAgent)
  // so tests can flip navigator.userAgent and re-render — module-level
  // `platform.isMac` is cached at import time and untestable.
  const isMac = platform.detectMac(typeof navigator !== 'undefined' ? navigator.userAgent : '')
  // 侧栏只读本机资料（OS-05）：Eidon 不登录，这里没有"未登录"这一态；读到之前画占位。
  const { profile } = useLocalProfile()
  // 连接器的启动恢复（`restoreOnBoot`）：内部版 = 读连接状态 + 按节奏静默续期。
  useConnectorBoot()
  const location = useLocation()
  /* 整帧淡入的 key 与开关：换页 / 进出四栏 / 换会话都不重播（见 `useFourColumnFrame`）。 */
  const frame = useFourColumnFrame(location.pathname)
  const pageFrameRef = useRouteEnterAnim<HTMLDivElement>([frame.key], { enabled: frame.fade })
  // 数据集**列表页与详情页**：全宽（full-bleed）——内容横贯整窗口 + 贴边，消除四周留白。
  // 列表页原来是宽栏（1440 + 24px 内边距），列表外面又套着一个圆角矩形；圆角去掉之后
  // 那圈留白就只剩"列表离窗口边缘 24px"这一件事，看着像没对齐——用户："全宽贴边吧"。
  const isFullBleed = isFullBleedRoute(location.pathname)
  // 新建对话是"发起面"：页面自己把顶栏关掉（标题「新建对话」没有动作）。
  // 关掉的只是**画出来的那一条**，拖拽带照留（见下面的 ghost）。
  const topbarHidden = useTopbarHidden()
  const navigate = useNavigate()
  /**
   * 把 `navigate` 交给**非组件代码**（P7 · 拓展）。
   *
   * `create_page` 工具建完页面要"把用户带过去"，但工具不是组件、拿不到 `useNavigate`
   * （而 AI 浮窗挂在 `RouterProvider` 外面，所以它也不行）。这里登记一次，
   * 工具通过 `appNavigate` 请求跳转 —— 没人登记时它会**如实返回 false**。
   */
  useEffect(() => registerNavigator(navigate), [navigate])

  /**
   * 把"当前路径怎么读"交给非组件代码（`currentView` 要回答"用户在看什么"）。
   * 用 ref 存最新值：effect 只登记一次，路径变化时读到的仍是新值 ——
   * 否则 `lib` 只能去 import `router`，那是反向依赖。
   */
  const pathnameRef = useRef(location.pathname)
  pathnameRef.current = location.pathname
  useEffect(() => registerPathnameSource(() => pathnameRef.current), [])

  // Settings-route family: swap the workspace sidebar for the settings nav (footer stays).
  const settingsMode = isSettingsRoute(location.pathname)
  // Footer user-block popover (设置 / 检查更新, design Figure 2).
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const userMenuRef = useRef<HTMLDivElement>(null)

  // Track browser-history reachability so Back / Forward can grey out when
  // there's nothing to navigate to. React Router v6 doesn't expose this
  // directly, so we watch window.history.state.idx (set by history's
  // memory router adapter) and window.history.length as a fallback.
  const [historyState, setHistoryState] = useState({ canBack: false, canForward: false })
  useEffect(() => {
    const update = () => {
      // history.state may be null on the initial load or synthetic routes.
      const hs = (window.history.state ?? {}) as { idx?: number }
      const idx = typeof hs.idx === 'number' ? hs.idx : 0
      const len = window.history.length
      setHistoryState({
        canBack: idx > 0,
        canForward: idx < len - 1,
      })
    }
    update()
    // popstate fires on browser back/forward; router.push writes new state
    // but doesn't fire popstate, so also re-check whenever the route
    // changes (via the location dependency in the calling scope).
    window.addEventListener('popstate', update)
    return () => window.removeEventListener('popstate', update)
  }, [location.pathname, location.search, location.hash])

  // Sidebar collapsed state — persisted so restart preserves the user's
  // last choice. When collapsed, the sidebar column is unmounted from the
  // layout entirely and the main area (including the topbar) takes the
  // full window width — the topbar's chrome (traffic-light pad + nav)
  // stays in place, only the sidebar contents disappear (design brief:
  // "Sidebar 消失以后 Main 接管了 Sidebar 原来的空间").
  const [userSidebarCollapsed, setUserSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true'
    } catch {
      return false
    }
  })
  /**
   * 页面编辑器（画布）里侧栏**自动收起**（用户 2026-10-10）。
   *
   * `editorSidebarExpanded` 只在"正在编辑器里"这一段时间有效：用户在里面手动展开就不再替他收，
   * 但**不写进 localStorage** —— 离开编辑器（或下次启动）回到用户自己的偏好，而不是
   * "上次在画布上，所以现在也是收起的"。规则本身抽在 `shouldHideSidebar` 里，有单测。
   */
  const {
    editorMode,
    setExpanded: setEditorSidebarExpanded,
    collapsed: sidebarCollapsed,
  } = useEditorSidebarCollapse(location, userSidebarCollapsed)
  // Which Windows app menu is currently open (design doc §12).
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(userSidebarCollapsed))
    } catch {
      /* storage unavailable — silent */
    }
  }, [userSidebarCollapsed])

  // Sidebar width — user-draggable via a splitter on its right edge.
  // Starts at DEFAULT on every mount; dragging RIGHT expands, dragging
  // LEFT past the collapse threshold triggers a collapse. Width is not
  // persisted — every expand resets to the default.
  const [sidebarWidth, setSidebarWidth] = useState<number>(SIDEBAR_WIDTH_DEFAULT)

  // 「侧栏正在收起 / 展开」的时间窗口：窗口里 context / actions 的 inset 才走补间，
  // 结束时跟着**真实动画**收（细节见 `hooks/useSidebarAnimWindow`）。
  const {
    animating: sidebarAnimating,
    begin: beginSidebarAnim,
    finish: finishSidebarAnim,
  } = useSidebarAnimWindow()

  // Toggle the sidebar AND reset its width to the default in the same
  // batched React update — so the collapse-anim hook sees the default
  // width on the flip and the expand animation plays 0→280 (not 0→300
  // if the user had dragged wider before). Doing this in a separate
  // effect would race the hook (the flip and the width reset would be
  // two consecutive renders, and the hook's WAAPI would already have
  // started with the stale width).
  // `useCallback` 是为了让"注册命令"那个 effect 能安全地把它列进依赖（否则 lint 会要它、
  // 而每次渲染换身份又会让命令反复重注册）。身份只在"进/出编辑器"时变一次。
  const toggleSidebar = useCallback(() => {
    // 必须与状态翻转同一批更新：晚一帧开窗口，补间就不会从旧值起步了。
    beginSidebarAnim()
    if (editorMode) {
      // 编辑器里：这一档只影响"在编辑器里这段时间"，用户的持久化偏好不动
      setEditorSidebarExpanded((prev) => {
        if (!prev) setSidebarWidth(SIDEBAR_WIDTH_DEFAULT)
        return !prev
      })
      return
    }
    setUserSidebarCollapsed((prev) => {
      // Reset width whenever we EXPAND (prev === true → about to open).
      if (prev) setSidebarWidth(SIDEBAR_WIDTH_DEFAULT)
      return !prev
    })
  }, [editorMode, setEditorSidebarExpanded, beginSidebarAnim])

  /** 拖分割条拖过头 → 收起。走同一条规则：编辑器里只动"这一档"。 */
  const collapseSidebar = () => {
    if (editorMode) setEditorSidebarExpanded(false)
    else setUserSidebarCollapsed(true)
  }

  // Register shared nav commands (Phase 4). WorkspaceShell owns the sidebar
  // toggle: it flips the whole sidebar column (not the project tree — that
  // is a separate concern owned by ProjectSidebarList's own header).
  useEffect(() => {
    registerCommand({
      id: COMMANDS.toggleSidebar,
      label: '显示/隐藏侧边栏',
      run: () => toggleSidebar(),
    })
    registerCommand({
      id: COMMANDS.back,
      label: '后退',
      run: () => navigate(-1),
    })
    registerCommand({
      id: COMMANDS.forward,
      label: '前进',
      run: () => navigate(1),
    })
    return () => {
      unregisterCommand(COMMANDS.toggleSidebar)
      unregisterCommand(COMMANDS.back)
      unregisterCommand(COMMANDS.forward)
    }
  }, [navigate, toggleSidebar])

  // Fullscreen hides the macOS traffic lights, so CSS collapses the reserved traffic-light
  // slot to width:0 and chrome slides left. Windows: always false.
  const fullscreen = useIsFullscreen()

  // Sidebar collapse animation — WAAPI-driven (see anim.ts for the
  // reason WKWebView needs Hybrid instead of plain CSS transitions).
  const sidebarRef = useSidebarCollapseAnim(!sidebarCollapsed, sidebarWidth, {
    // 窗口在**这次动画真的结束**时关掉（原来靠一只独立的 180ms 计时器：
    // 两边任一改动时长/被取消，inset 就会在补间中途被切断、跳一下）。
    onFinish: finishSidebarAnim,
  })

  // Manual window-drag handler — bypasses the Tauri built-in
  // `data-tauri-drag-region` attribute's focus quirk (drag only worked
  // after the window had been defocused).
  const onDragMouseDown = useWindowDragHandler()

  // Windows-only custom caption buttons (─ □ ×). macOS uses native
  // traffic lights via the overlay title bar, so this hook returns
  // no-op handlers there (but state stays 0-cost).
  const caption = useWindowCaption()

  // 侧栏分隔条 —— 手势/命中区/整窗锁都在 `<Splitter/>` 里，这里只保留**外壳特有**的两条语义：
  // 宽度不能比默认更窄（拖过阈值 = 收起侧栏）、宽度不持久化（每次挂载回默认）。
  // 阈值按"离按下点挪了多少"算，与原实现一致（不是按当前宽度算）。
  const splitStartWidth = useRef(SIDEBAR_WIDTH_DEFAULT)
  const onSidebarWidthChange = (next: number) => {
    if (next - splitStartWidth.current < -SIDEBAR_COLLAPSE_THRESHOLD) {
      collapseSidebar()
      return
    }
    setSidebarWidth(Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, next)))
  }

  // Dynamically align the context label (and, symmetrically, the actions
  // slot) with the CURRENT page-frame's content column.
  // .page-frame--wide has max-width: 1440 + margin auto + padding-left
  // sp-6 (24px), so on wide viewports the visible content starts far
  // from .ws-main's left edge. We COMPUTE that on-screen x instead of
  // measuring the DOM, and the value updates on resize/sidebar state; the
  // label and actions track it instantly (no CSS transition), while the
  // sidebar itself animates its width via WAAPI.
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1920,
  )
  useEffect(() => {
    // 每个 resize 事件都 setState = 整壳重渲染；压成每帧最多一次。
    const onResize = rafThrottle(() => setViewportWidth(window.innerWidth))
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      onResize.cancel()
    }
  }, [])

  /* 当前项目：路由里带了就用路由（`/projects/:id[/canvas/:pageId]`、`/chat/:sid/canvas/:pid/:pageId`）；
     对话页由页面自己通过 `usePageProject` 报上来（会话 → 项目那层映射在外壳里拿不到）。 */
  const routeProjectId = projectIdInPath(location.pathname)
  const pageProjectId = usePageProjectValue()
  const artifactsProjectId = routeProjectId ?? pageProjectId
  /* 产物 = 当前项目的页面：不在项目里整栏（连同顶栏开关）都不存在（用户 2026-11-09）。 */
  const artifacts = useArtifactsPanel(artifactsProjectId, viewportWidth)
  const { shown: artifactsShown, px: artifactsPx } = artifacts

  const sidebarPx = sidebarCollapsed ? 0 : sidebarWidth
  const topbarPadLeft = 12 // .ws-topbar { padding: 0 var(--sp-3) }
  const topbarOriginX = sidebarPx + topbarPadLeft
  // page-frame--wide: max-width 1440, margin: 0 auto, padding-left sp-6 (24)
  // 全宽(full-bleed)页面：内容贴边，contentEdge = sidebar 右缘（无 1440 偏移、无 frame padding）。
  const FRAME_MAX = 1440
  const FRAME_PAD = isFullBleed ? 0 : 24
  const mainWidth = Math.max(0, viewportWidth - sidebarPx - artifactsPx)
  const frameLeftInMain = !isFullBleed && mainWidth > FRAME_MAX ? (mainWidth - FRAME_MAX) / 2 : 0
  // 设置页「外观 / 快捷键」用更窄的居中内容列（720/800px）：context 与 actions 对齐该列的
  // 左右边界，而不是 1440 帧边界。凭证管理全宽、数据集详情全宽，不参与。
  const settingsContentWidth = settingsContentWidthFor(location.pathname)
  const frameContentBox = Math.max(0, Math.min(mainWidth, FRAME_MAX) - FRAME_PAD * 2)
  const settingsCenterOffset =
    settingsContentWidth > 0 && frameContentBox > settingsContentWidth
      ? (frameContentBox - settingsContentWidth) / 2
      : 0
  const contentEdge = sidebarPx + frameLeftInMain + FRAME_PAD + settingsCenterOffset
  // Chrome-clear minimum when the sidebar is collapsed: the pinned
  // chrome sits inside the topbar and would visually overlap the label.
  // Push context past chrome's right edge + 20px so all left-side groups
  // (traffic lights on mac / chrome / context) share the same rhythm.
  //   macOS: chrome starts at 88 (or 12 in fullscreen), width ≈ 94
  //   Windows: chrome starts at sp-3 (12), width ≈ 94
  const CHROME_WIDTH = 116 // 3 × 32 + 2 × 2 间距 + 两侧 8 = 116（实测 pinned chrome 的宽度）
  const chromeStart = isMac ? (fullscreen ? 12 : 88) : 12
  const chromeClear = sidebarCollapsed ? chromeStart + CHROME_WIDTH + 20 - topbarOriginX : 0
  // Target padding = distance from topbar content origin to content edge.
  const alignTarget = Math.max(0, contentEdge - topbarOriginX)
  // 全宽页面（内容贴边）这两个值都会算成 0：context 会贴到窗口左边（看着比别的页面的 context
  // 更靠左），动作区贴到窗口右边（按钮提示顶到圆角）。两边一起兜底 `EDGE_MIN_INSET`(12px)，
  // 也就是宽栏页面 context 默认所在的那一档 —— 见 `lib/routeUtils.ts`。
  const contextPad = contextInset(alignTarget, chromeClear)
  const actionsRightInset = edgeInset(alignTarget)
  /* 四栏那一屏的栏头要用的两样东西（左缘让位 / 产物栏开关），见 `shellChrome.ts`。 */
  const shellChrome = {
    topbarPadLeft: contextPad,
    /* 让出的宽度含栏间那 1px 缝（见 `chatGrowFor`）。 */
    chatGrowWidth: isChatCanvasRoute(location.pathname)
      ? chatGrowFor(sidebarCollapsed, sidebarWidth)
      : 0,
    sidebarAnimating,
    artifactsOpen: artifactsShown,
    toggleArtifacts: artifacts.toggle,
  }
  return (
    <div
      className="ws"
      data-platform={isMac ? 'mac' : 'win'}
      data-sidebar-collapsed={sidebarCollapsed}
      data-sidebar-animating={sidebarAnimating || artifacts.animating}
      data-fullscreen={fullscreen}
    >
      {/* 应用级入口（⌘I + 模型/会话初始化）：由 `app` 层注入（见 AppShell / router），
          外壳自己不认识 AI 这个功能。 */}
      {agentEntry}
      {/* Windows App Chrome (design doc §11–12): native frame stays above
          (system caption buttons ─ □ ×). This row is the in-webview
          chrome — sidebar toggle + back/forward + application menus on
          the left, flexible drag region in the middle. macOS instead
          uses the pinned chrome on .ws (see below) — no app chrome row. */}
      {!isMac && (
        <header className="ws-appchrome" onMouseDown={onDragMouseDown}>
          <div className="ws-appchrome__left">
            <button
              className="topbar-icon-btn"
              data-tooltip={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
              aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
              onClick={() => runCommand(COMMANDS.toggleSidebar)}
            >
              {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
            <button
              className="topbar-icon-btn"
              data-tooltip="后退"
              aria-label="后退"
              disabled={!historyState.canBack}
              onClick={() => runCommand(COMMANDS.back)}
            >
              <ArrowLeft size={15} />
            </button>
            <button
              className="topbar-icon-btn"
              data-tooltip="前进"
              aria-label="前进"
              disabled={!historyState.canForward}
              onClick={() => runCommand(COMMANDS.forward)}
            >
              <ArrowRight size={15} />
            </button>
            <span className="ws-appchrome__divider" />
            {WINDOWS_MENUS.map((menu) => (
              <div key={menu.label} className="ws-appchrome__menu">
                <button
                  className="ws-appchrome__menu-btn"
                  onClick={() => setOpenMenu(openMenu === menu.label ? null : menu.label)}
                >
                  {menu.label}
                </button>
                {openMenu === menu.label && (
                  <div className="ws-appchrome__menu-pop">
                    {menu.items.map((item) =>
                      item === 'divider' ? (
                        <div key="divider" className="ws-appchrome__menu-sep" />
                      ) : (
                        <button
                          key={item.label}
                          className="ws-appchrome__menu-item"
                          disabled={item.disabled}
                          onClick={() => {
                            setOpenMenu(null)
                            item.run()
                          }}
                        >
                          {item.label}
                          {item.shortcut && (
                            <span className="ws-appchrome__menu-shortcut">{item.shortcut}</span>
                          )}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          {/* Flexible drag region — spans the rest of the chrome row. */}
          <div className="ws-appchrome__drag" onMouseDown={onDragMouseDown} />
          {/* Custom caption buttons (─ □ ×) — Windows only. */}
          <div className="ws-appchrome__caption">
            <button
              className="ws-caption-btn"
              title="最小化"
              aria-label="最小化"
              onClick={caption.minimize}
            >
              <Minus size={14} />
            </button>
            <button
              className="ws-caption-btn"
              title={caption.maximized ? '还原' : '最大化'}
              aria-label={caption.maximized ? '还原' : '最大化'}
              onClick={caption.toggleMax}
            >
              {caption.maximized ? <Copy size={12} /> : <Square size={12} />}
            </button>
            <button
              className="ws-caption-btn ws-caption-btn--close"
              title="关闭"
              aria-label="关闭"
              onClick={caption.close}
            >
              <X size={14} />
            </button>
          </div>
        </header>
      )}

      <div className="ws-body">
        {/* Sidebar spans the full window height (macOS traffic lights float over its
          top, so it reads as one column). Stays MOUNTED across collapse toggles — CSS
          animates its width to 0 so it reads as a slide; contents clipped by overflow. */}
        <aside className="ws-sidebar" aria-hidden={sidebarCollapsed} ref={sidebarRef}>
          {/* Stage — absolutely positioned wrapper at the sidebar's fixed width so
            children never reflow while the outer aside shrinks (that's
            what caused the "squeeze + context jitter"). The aside's own
            overflow:hidden clips this stage from the right as its width
            animates to 0 — visually a clean cover motion. */}
          <div className="ws-sidebar__stage" style={{ width: sidebarWidth }}>
            {/* Titlebar pad — a top gutter equal to the toolbar height so the
              sidebar's first nav item aligns with the toolbar baseline.
              Chrome no longer lives here (it's pinned in the topbar at a
              fixed x so a single button set covers both expanded and
              collapsed states — no "two sets crossing each other" during
              the collapse animation). This pad just reserves vertical
              space; on macOS the native traffic lights float over its
              left half via the overlay title bar.
              macOS only: Windows has the .ws-appchrome row above the whole
              body instead (see render top), so the sidebar needs no
              internal pad there. Applies in settings mode too. */}
            {isMac && (
              <div
                className="ws-sidebar__titlebar-pad"
                aria-hidden="true"
                onMouseDown={onDragMouseDown}
              />
            )}
            {/* Settings-route family shows the settings navigation sidebar
              instead of the workspace nav (design Figure 1). */}
            {settingsMode ? (
              <SettingsSidebar />
            ) : (
              <>
                {/* Eidon brand lockup — rounded-rect badge (like the active sidebar
              row), content left-aligned. The E mark sits on its own rounded-rect
              accent tile; "Eidon 见微" are baseline-aligned. Non-interactive. */}
                <div className="ws-sidebar__brand" aria-hidden="true">
                  <span className="ws-sidebar__brand-icon">
                    <EidonMark size={16} />
                  </span>
                  <span className="ws-sidebar__brand-words">
                    <span className="ws-sidebar__brand-word">Eidon</span>
                    <span className="ws-sidebar__brand-word-cn">见微</span>
                  </span>
                </div>
                {/* 导航区：那条**分割线**是 `.ws-sidebar__nav` 的 border-top。
                    新会话要在「分割线与主页之间」，所以它得在 nav **里面**、
                    主页之前 —— 放外面就跑到分割线上面去了（用户 2026-10-19 第三次校准）。 */}
                <nav className="ws-sidebar__nav" aria-label="主导航">
                  <button
                    type="button"
                    className="ws-sidebar__new-chat"
                    onClick={() => {
                      // 只导航 + 带"新会话"意图：清空由对话页自己按这个意图做（顺序确定）。
                      navigate(ROUTES.chat(), { state: newSessionIntent() })
                    }}
                  >
                    <CirclePlus size={16} strokeWidth={1.7} aria-hidden="true" />
                    新会话
                  </button>
                </nav>

                {/* Collapsible project file tree — under the global nav, above footer. */}
                <ProjectSidebarList />
                <SidebarResources />
              </>
            )}

            {/* Footer user block — only in normal workspace mode; the settings
              sidebar is self-sufficient (凭证管理 lives in 服务配置) so this
              account popover would be redundant there. */}
            {!settingsMode && (
              <div className="ws-sidebar__footer">
                {/* Startup stage (流光). Sits above the user block so a slow boot
                   reads as "loading X" instead of a blank sidebar. */}
                <BootStatus className="ws-sidebar__boot" />
                {/* Single user block → expands the footer popover (设置 /
                  检查更新). The whole block is the trigger. */}
                <div className="ws-sidebar__footer-user" ref={userMenuRef}>
                  <button
                    className="ws-sidebar__user"
                    onClick={() => setUserMenuOpen((v) => !v)}
                    aria-haspopup="menu"
                    aria-expanded={userMenuOpen}
                    title="账户与设置"
                  >
                    <ProfileAvatar name={profile?.name ?? ''} className="ws-sidebar__avatar" />
                    <span className="ws-sidebar__username">{profile?.name ?? '—'}</span>
                    <Settings size={16} className="ws-sidebar__user-gear" aria-hidden="true" />
                  </button>

                  {/* 往上开、与整块账户区同宽（点外面 / Esc 关在 `Menu` 里） */}
                  {userMenuOpen && (
                    <Suspense fallback={null}>
                      <Menu
                        anchor={userMenuRef}
                        open={userMenuOpen}
                        onClose={() => setUserMenuOpen(false)}
                        className="ws-sidebar__user-menu"
                        style={{ width: 'var(--anchor-width)' }}
                        side="above"
                      >
                        <button
                          className="ws-sidebar__user-menu-item"
                          role="menuitem"
                          onClick={() => {
                            setUserMenuOpen(false)
                            navigate(ROUTES.settingsStats)
                          }}
                        >
                          <Settings size={15} aria-hidden="true" />
                          <span>设置</span>
                        </button>
                        <button
                          className="ws-sidebar__user-menu-item"
                          role="menuitem"
                          onClick={() => setUserMenuOpen(false)}
                        >
                          <RefreshCw size={15} aria-hidden="true" />
                          <span>检查更新</span>
                        </button>
                      </Menu>
                    </Suspense>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
        {/* 侧栏边界 —— 与页内栏间边界**同一个原语**（2026-11-03 收口）：
            在流里占 1px、自己画那条缝，所以 `.ws-sidebar` 不再画 border-right。
            收起时不渲染（否则 0 宽区域还能抓到）。 */}
        {!sidebarCollapsed && (
          <Splitter
            axis="col"
            invert
            value={sidebarWidth}
            onChange={onSidebarWidthChange}
            onDraggingChange={(on) => {
              if (on) splitStartWidth.current = sidebarWidth
            }}
            min={SIDEBAR_WIDTH_MIN}
            homeValue={SIDEBAR_WIDTH_DEFAULT}
            step={16}
            label="调整侧栏宽度"
            title="拖动调整侧栏宽度（拖到底会收起）"
          />
        )}

        <div className="ws-main">
          {/* Unified toolbar for the main column (design brief). On macOS this
            row is the whole app's window toolbar — nav chrome (sidebar
            toggle + back/forward) on the left, context title next, then
            the flexible drag region, then actions. When the sidebar is
            collapsed a traffic-light pad is prepended so native macOS
            controls don't collide with the toggle button. */}
          <WorkspaceTopbar
            /* 四栏那一屏（对话 + 页面 + 产物）：顶栏让给三栏各自的栏头，这一行整条不画。 */
            mode={isChatCanvasRoute(location.pathname) ? 'none' : topbarHidden ? 'ghost' : 'full'}
            onDrag={onDragMouseDown}
            contextPad={contextPad}
            contextParent={contextParent}
            contextCurrent={contextCurrent}
            actionsRight={actionsRightInset}
            artifactsOpen={artifactsShown}
            artifactsAvailable={artifacts.available && !artifacts.previewing}
            onToggleArtifacts={artifacts.toggle}
          />

          <div className="ws-content">
            {/* Route pages: the frame stays mounted; the fade replays on real route
              changes, not page switches (`routeIdentity`). */}
            <div
              className={`page-frame ${isFullBleed ? 'page-frame--full' : 'page-frame--wide'}`}
              ref={pageFrameRef}
            >
              <ShellChromeProvider value={shellChrome}>{children}</ShellChromeProvider>
            </div>
          </div>
        </div>

        {/* 右侧「产物」栏（用户 2026-11-06）。栏间那条缝由 `<Splitter/>` 自己画，
            所以不渲染时主区直接占满、不留空。 */}
        <ArtifactsPane
          open={artifactsShown}
          width={artifacts.width}
          onWidthChange={artifacts.setWidth}
          onClose={artifacts.close}
          projectId={artifactsProjectId}
        />
      </div>
      {/* .ws-body */}

      {/* Cross-page task notifications (any route). */}
      <NotificationBridge />

      {/* Pinned topbar chrome (macOS) — position:absolute on .ws so it stays
          at a FIXED on-screen x regardless of sidebar width. Windows has
          its own .ws-appchrome row above (see top of this render).
          In settings mode this chrome is redundant (the settings nav offers
          返回应用 + its own navigation), so it's hidden there — normal
          workspace routes keep it. */}
      {isMac && !settingsMode && (
        <TopbarChromePinned
          collapsed={sidebarCollapsed}
          canBack={historyState.canBack}
          canForward={historyState.canForward}
          onDrag={onDragMouseDown}
        />
      )}
    </div>
  )
}
