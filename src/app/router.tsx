import { lazy } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { RouteError } from './RouteError'
import { CanvasIndexRedirect } from './CanvasIndexRedirect'
import { AgentEntry } from '../products/agent/entry'
import { agentProduct } from '../products/agent/manifest'
import { canvasProduct } from '../products/canvas/manifest'
/**
 * 产物栏要的那枚"我在哪个项目"的桥：**必须懒加载**。它读 agent 的 store，
 * 静态 import 会把整套 agent 运行时拖进首屏包（2026-11-05 那次 779 → 353 KB 就是这件事）。
 */
const SessionProjectBridge = lazy(() =>
  import('./SessionProjectBridge').then((m) => ({ default: m.SessionProjectBridge })),
)

/**
 * 页面按路由**懒加载**（2026-10-22 打包分块）：原来 11 个页面全是静态 import，
 * 首屏要把对话页、页面编辑器、导入向导全下载完才画第一帧（entry 1.98MB）。
 * 外壳（`AppShell`）仍然同步导入 —— 侧栏与顶栏不跟着抖；
 * 页面自己的加载态由 `AppShell` 里那一层 `<Suspense>` 接住。
 */
const HomePage = lazy(() => import('../features/home').then((m) => ({ default: m.HomePage })))
const DatasetsPage = lazy(() =>
  import('../features/datasets/index').then((m) => ({ default: m.DatasetsPage })),
)
const DatasetDetailPage = lazy(() =>
  import('../features/datasets/index').then((m) => ({ default: m.DatasetDetailPage })),
)
const TasksPage = lazy(() =>
  import('../features/tasks/index').then((m) => ({ default: m.TasksPage })),
)
const TemplatesPage = lazy(() =>
  import('../features/templates').then((m) => ({ default: m.TemplatesPage })),
)
const ProjectOverview = lazy(() =>
  import('../features/datasets/index').then((m) => ({ default: m.ProjectOverview })),
)
const PageEditorPage = lazy(() =>
  import('../products/canvas/index').then((m) => ({ default: m.PageEditorPage })),
)
const SettingsPage = lazy(() =>
  import('../features/settings/index').then((m) => ({ default: m.SettingsPage })),
)
const SettingsStatsPage = lazy(() =>
  import('../features/settings/index').then((m) => ({ default: m.SettingsStatsPage })),
)
const SettingsUsagePage = lazy(() =>
  import('../features/settings/index').then((m) => ({ default: m.SettingsUsagePage })),
)
const SettingsShortcutsPage = lazy(() =>
  import('../features/settings/index').then((m) => ({ default: m.SettingsShortcutsPage })),
)
const SettingsMemoryPage = lazy(() =>
  import('../features/settings/index').then((m) => ({ default: m.SettingsMemoryPage })),
)
const SettingsWorkspacePage = lazy(() =>
  import('../features/settings/index').then((m) => ({ default: m.SettingsWorkspacePage })),
)
const ConversationPage = lazy(() =>
  import('../products/agent/index').then((m) => ({ default: m.ConversationPage })),
)
/**
 * 「对话 + 页面」三栏（用户 2026-11-06）：点产物打开页面时对话留在左边。
 * 单独一个懒加载块 —— 它同时要 agent 与 canvas 两套产品，不该进任何一条正常路由。
 */
const ChatCanvasSplit = lazy(() =>
  import('./ChatCanvasSplit').then((m) => ({ default: m.ChatCanvasSplit })),
)

/**
 * Router — one shared workspace shell (AppShell) wraps **every** route so
 * navigating between global pages, project pages and the page editor keeps the
 * sidebar mounted (no flash, no re-fetch of the project list). AppShell
 * computes the context label from the current pathname.
 *
 * 页面编辑器（画布）就在 AppShell 里，跟数据集详情页一样是全宽页（侧边栏一直在、
 * 顶栏 context/actions 共用）——原来那套独立的 EditorShell 外壳已经收掉。
 */
export const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell agentEntry={<AgentEntry />} />,
    // 外壳自己抛错时由它接住（route 边界在 <Outlet/> 里面，够不着）。
    errorElement: <RouteError />,
    children: [
      { index: true, element: <HomePage /> },
      {
        path: 'datasets',
        children: [
          { index: true, element: <DatasetsPage /> },
          { path: ':datasetId', element: <DatasetDetailPage /> },
        ],
      },
      // 对话是**主视区里的一个页面**（用户 2026-10-19：不要弹窗）
      /* 对话页额外挂一枚"我在哪个项目"的桥：外壳右侧产物栏按它取页面
         （路由页本身有 200 行预算，这一行由 app 层来加）。 */
      {
        path: agentProduct.path,
        element: (
          <>
            <SessionProjectBridge />
            <ConversationPage />
          </>
        ),
      },
      {
        path: agentProduct.sessionPath,
        element: (
          <>
            <SessionProjectBridge />
            <ConversationPage />
          </>
        ),
      },
      /* 点产物里的页面：对话留着（收成左边的竖栏），页面在对话与产物栏中间打开。 */
      {
        path: `${agentProduct.sessionPath}/canvas/:projectId/:pageId`,
        element: <ChatCanvasSplit />,
      },
      { path: 'tasks', element: <TasksPage /> },
      { path: 'templates', element: <TemplatesPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'settings/stats', element: <SettingsStatsPage /> },
      { path: 'settings/usage', element: <SettingsUsagePage /> },
      { path: 'settings/workspace', element: <SettingsWorkspacePage /> },
      { path: 'settings/memory', element: <SettingsMemoryPage /> },
      // 「快捷键」是独立一个大项，下面按**作用域**分子项（用户 2026-10-10）
      { path: 'settings/shortcuts', element: <Navigate to="editor" replace /> },
      { path: 'settings/shortcuts/app', element: <SettingsShortcutsPage scope="app" /> },
      { path: 'settings/shortcuts/editor', element: <SettingsShortcutsPage scope="editor" /> },
      { path: 'settings/shortcuts/canvas', element: <SettingsShortcutsPage scope="canvas" /> },
      {
        path: 'projects/:projectId',
        children: [
          { index: true, element: <ProjectOverview /> },
          { path: 'overview', element: <Navigate to=".." replace /> },
          { path: canvasProduct.path, element: <PageEditorPage /> },
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
  /* `/projects/:pid/canvas`（没有页面 id）不猜"用户想去哪一页"，直接回项目概览。 */
  { path: '/projects/:projectId/canvas', element: <CanvasIndexRedirect /> },
])
