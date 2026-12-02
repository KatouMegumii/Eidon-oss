import { useEffect } from 'react'
import { RouterProvider } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from '../context/ThemeContext'
import { router } from './router'
import { WorkspaceHealthProbe } from './WorkspaceHealthProbe'
import { subscribeImportJobEvents } from '../lib/importJobs'
import { subscribeWorkspaceEvents } from '../lib/workspaceEvents'
import { installScrollReveal } from '../lib/scrollReveal'
import { ToastProvider } from '../components/notifications/ToastProvider'
import { ErrorBoundary } from '../components/states/ErrorBoundary'
import { TooltipLayer } from '../components/controls/Tooltip'
import { queryClient } from '../lib/queryClient'
import '../styles/index.css'

/**
 * Root app — QueryClientProvider + ThemeProvider + ToastProvider + RouterProvider.
 *
 * ⚠️ `QueryClientProvider` **必须在这一层**：任何读 query 的页面（数据集列表/详情、
 * 项目概览）都靠它。测试里各文件自己用 `renderWithQuery.testkit` 包了一层，
 * 所以"漏挂 provider"在单测里**测不出来** —— 真机上是整页白屏 + `No QueryClient set`
 * （2026-11-03 用户截图报的）。回归用例见 `App.test.tsx` 的"读 query 的路由不能白屏"。
 * The single Tauri event subscription lives here (AppInner).
 * Cross-page task notifications are wired by NotificationBridge, which
 * WorkspaceShell renders inside the router.
 * 对话不再是浮窗：它是 `/chat` 这个路由页（见 `ConversationPage`），
 * 应用级快捷键那层由 `WorkspaceShell` 渲染（在 Router 内，才能 `useNavigate`）。
 */
function AppInner() {
  // 导入任务的进度 / 终态事件写回任务列表缓存（全站一处）
  useEffect(() => subscribeImportJobEvents(queryClient), [])

  // 工作区里的页面文件被外部改过（新增 / 删除 / 改名）：刷新产物列表
  useEffect(() => subscribeWorkspaceEvents(queryClient), [])

  // 滚动即显滚动条（谁被滚，谁那条拇指就显出来）：全站一处，见 `lib/scrollReveal.ts`
  useEffect(() => installScrollReveal(), [])

  return (
    <>
      <WorkspaceHealthProbe />
      <RouterProvider router={router} />
      {/* 全站的 `data-tooltip` 悬停说明（挂 body，见 `controls/Tooltip.tsx`） */}
      <TooltipLayer />
    </>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>
          {/* 最外层兜底：正常情况下路由级边界先接住；这一层只兜"外壳自己挂了"。 */}
          <ErrorBoundary scope="app">
            <AppInner />
          </ErrorBoundary>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
