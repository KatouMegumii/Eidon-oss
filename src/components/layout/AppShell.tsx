import { Suspense, useEffect, useRef, type ReactNode } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { WorkspaceShell } from './WorkspaceShell'
import { PageActionsProvider } from './PageActions'
import { PageContextProvider } from './PageContext'
import { useProjects } from '../../hooks/useProjects'
import { useDatasetStore } from '../../store/datasetStore'
import { resolvePageContext } from '../../lib/contextModel'
import { rememberAppRoute } from '../../lib/lastAppRoute'
import { PageSkeleton } from '../states/PageSkeleton'
import { projectIdInPath, routeIdentity, skeletonVariantForRoute } from '../../lib/routeUtils'
import { ErrorBoundary } from '../states/ErrorBoundary'

/**
 * AppShell — one shared workspace shell for every non-editor route.
 *
 * The branded splash lockup lives in the static `index.html` `#boot-splash`
 * (shown from first paint). We don't render a separate React splash: once the
 * first workspace load settles we fade the boot splash straight into the app.
 * Because a desktop load can resolve in well under a second, we hold it for a
 * minimum so the brand is actually readable.
 */
/**
 * 外壳组装点。具体功能（AI 浮层、设置导航）由 `app` 层通过 props 注入，
 * 这里只做"放在哪"——`shell` 不认识 features（结构守卫会拦）。
 */
export function AppShell({ agentEntry }: { agentEntry?: ReactNode }) {
  const location = useLocation()
  // 项目列表由外壳的这一处保证会拉（每条路由都在它下面）；侧栏同读一份，共用一次请求
  const { projects, loading } = useProjects()
  // 标题用名字：详情页写回 store，外壳只读（不订阅 query、不发请求）
  const detailName = useDatasetStore((state) => state.detailName)

  // 记住"进设置之前在哪一页"：设置里的「返回应用」按它回去，而不是死跳首页
  // （首页是故意留空的，死跳那里等于白屏 —— 2026-10-21 用户报的 bug）。
  useEffect(() => {
    rememberAppRoute(`${location.pathname}${location.search}`)
  }, [location.pathname, location.search])

  // Fade out the static boot splash once the workspace load settles.
  const MIN_SPLASH_MS = 1300
  const seenLoading = useRef(false)
  const splashStart = useRef(Date.now())
  useEffect(() => {
    if (loading) {
      seenLoading.current = true
      return
    }
    if (!seenLoading.current) return
    const splash = document.getElementById('boot-splash')
    if (!splash) return
    const hold = Math.max(0, MIN_SPLASH_MS - (Date.now() - splashStart.current))
    const t = setTimeout(() => {
      splash.classList.add('boot-splash--leaving')
      // Remove it once the 0.35s fade has finished.
      setTimeout(() => splash.remove(), 400)
    }, hold)
    return () => clearTimeout(t)
  }, [loading])

  // Context Model — resolve the current route's parent/current context.
  //
  // 项目 id 从**地址**取，不从 `useParams` 取：这一层是根布局路由，
  // `useParams` 只带着它自己那一条 match（`{}`），子路由的 `:projectId` 看不见。
  // 所以项目页的父级一直显示的是 id 而不是项目名 —— 顺手在这里改成名字。
  const projectId = projectIdInPath(location.pathname) ?? undefined
  const project = projectId ? projects.find((p) => p.id === projectId) : null
  const ctx = resolvePageContext(location.pathname, {
    projectName: project?.name,
    // Dataset detail pages resolve their current label from the loaded
    // detail (design doc §3.2: 数据集 / 订单数据).
    datasetName: detailName ?? undefined,
  })

  return (
    <PageActionsProvider>
      <PageContextProvider>
        <WorkspaceShell
          contextParent={ctx.parent}
          contextCurrent={ctx.current}
          agentEntry={agentEntry}
        >
          {/* 路由是懒加载的：切页时只有**内容区**显示加载态，侧栏与顶栏不跟着闪
              （2026-10-22 打包分块：首屏只下载当前这一页）。
              key 用 `routeIdentity`：**换页不算换路由** —— 否则整棵路由子树重挂，
              对话栏的滚动 / 展开状态全丢、四栏的入场动画还会重播一遍
              （用户 2026-11-16："左边的对话会抖动"）。`resetKey` 仍跟完整 pathname，
              出错时换一页能自动放掉错误。 */}
          <ErrorBoundary
            scope="route"
            context={location.pathname}
            key={routeIdentity(location.pathname)}
            resetKey={location.pathname}
          >
            <Suspense
              fallback={
                <PageSkeleton label="加载中" variant={skeletonVariantForRoute(location.pathname)} />
              }
            >
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </WorkspaceShell>
      </PageContextProvider>
    </PageActionsProvider>
  )
}
