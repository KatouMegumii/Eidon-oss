/**
 * 命令式桥（2026-10-22 合并：`navBridge` + `pageBridge`）。
 *
 * 共同点：**非组件代码**（agent 工具、store、transformContext）拿不到 React 的
 * `useNavigate` / 编辑器内部的 `commitEdit`，所以由**组件侧**在挂载时交出一个窄接口，
 * 非组件侧通过这里请求。没人登记时如实失败（返回 false / null），不假装成功。
 *
 * 两条桥各自只有一个槽位：`navigator`（一个壳）与 `pageBridge`（同一时刻只可能有一个页面
 * 被打开）。注销函数都校验"还是不是我当时登记的那个"，StrictMode 双挂载不会误清。
 */
import type { CanvasHandle } from '../contracts/canvas'
import { bridgesState } from './bridgesStore'

export type AppNavigator = (path: string) => void

/** 根组件挂载时登记。返回的注销函数调用两次也安全。 */
export function registerNavigator(fn: AppNavigator): () => void {
  bridgesState.navigator = fn
  return () => {
    if (bridgesState.navigator === fn) bridgesState.navigator = null
  }
}

/** 请求跳转。返回**是否真的有人接**（没人接就别告诉用户已经跳了）。 */
export function appNavigate(path: string): boolean {
  if (!bridgesState.navigator) return false
  bridgesState.navigator(path)
  return true
}

/**
 * 当前路径的**读取口**。
 *
 * 和 `navigate` 同一个道理：工具与 store 是**非组件代码**，拿不到 `useLocation()`；
 * 但它们要回答"用户现在看的是什么"（`currentView`）。所以由壳把 `location.pathname`
 * 交出来，而不是让 `lib` 直接去 import `router` —— 那是反向依赖（结构守卫会拦）。
 *
 * 没人登记时退回 `window.location`（jsdom / 非路由环境）；再不济返回空串。
 */
export type PathnameSource = () => string

/** 根组件挂载时登记。返回的注销函数调用两次也安全。 */
export function registerPathnameSource(fn: PathnameSource): () => void {
  bridgesState.pathnameSource = fn
  return () => {
    if (bridgesState.pathnameSource === fn) bridgesState.pathnameSource = null
  }
}

export function currentPathname(): string {
  if (bridgesState.pathnameSource) return bridgesState.pathnameSource()
  return typeof window === 'undefined' ? '' : window.location.pathname
}

/**
 * 会话 → 项目。
 *
 * 普通对话页的地址只有会话 id，而 agent 的工具（`list_pages` / `create_page`）
 * 要的是**项目 id**。这条映射在 `agentStore` 里（外壳的 `SessionProjectBridge` 已经
 * 在用它填 PageContext），但 `lib` 不能 import `store/agentStore`（会成环：
 * store → agent → currentView → store），所以由 app 层登记一条只读源。
 *
 * 没人登记时返回 `null`：宁可说"不知道在哪个项目"，也不要猜一个。
 */
export type SessionProjectSource = (sessionId: string) => string | null

/** 登记（`SessionProjectBridge` 挂载时调用）。返回的注销函数调用两次也安全。 */
export function registerSessionProjectSource(fn: SessionProjectSource): () => void {
  bridgesState.sessionProjectSource = fn
  return () => {
    if (bridgesState.sessionProjectSource === fn) bridgesState.sessionProjectSource = null
  }
}

export function sessionProjectOf(sessionId: string): string | null {
  return bridgesState.sessionProjectSource?.(sessionId) ?? null
}

/* ─────────────────────────────────────────────────────────────
   页面编辑器桥：agent 的写操作走编辑器的 `commitEdit`（可撤销、不与自动保存赛跑）
   ───────────────────────────────────────────────────────────── */

/**
 * 当前打开的页面编辑器。`CanvasHandle` 是跨产品窄面；这里只补页面身份。
 *
 * 方向是 agent → 桥 → 编辑器：编辑器不需要认识 AI store，AI 也不需要知道
 * 高亮 / 定位是怎么画的。
 */
export interface PageBridge extends CanvasHandle {
  pageId: string
  projectId: string
}

/** Register the open editor. Returns an unregister that is safe to call twice. */
export function registerPageBridge(next: PageBridge): () => void {
  bridgesState.bridge = next
  return () => {
    // StrictMode mounts twice; only clear if we are still the current one.
    if (bridgesState.bridge === next) bridgesState.bridge = null
  }
}

export function getPageBridge(): PageBridge | null {
  return bridgesState.bridge
}
