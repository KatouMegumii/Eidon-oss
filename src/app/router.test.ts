import { describe, it, expect } from 'vitest'
import { router } from './router'

/**
 * 外壳结构：**一条**共享外壳（`/` → AppShell）包住所有路由，页面编辑器也在里面。
 *
 * 这一条是用户 2026-09-23 点名要的（"侧边栏都被盖掉了"）：编辑器原来是另一套
 * `EditorShell`（自带顶栏 + 图标栏 + 「数据资产」面板），进来以后侧边栏就没了。
 * 现在编辑器是共享外壳里的一个全宽页——跟数据集详情页同一档。
 */
describe('router · 外壳结构', () => {
  it('只有一条顶层外壳路由，页面编辑器挂在它下面（不再自成外壳）', () => {
    const topLevel = router.routes.map((r) => r.path)
    expect(topLevel).toEqual(['/', '/projects/:projectId/canvas'])
    // 第二条只是"没有页面 id 时回概览"的跳转，不渲染任何外壳
    expect(router.routes[1].children ?? []).toHaveLength(0)
  })

  it('编辑器是 AppShell 的子路由，拿得到侧栏与共享顶栏', () => {
    const shell = router.routes[0]
    const projectRoute = shell.children?.find((r) => r.path === 'projects/:projectId')
    const paths = projectRoute?.children?.map((r) => r.path) ?? []
    expect(paths).toContain('canvas/:pageId')
  })
})
