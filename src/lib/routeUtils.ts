/**
 * Centralized project route helpers.
 *
 * Project routes live under `/projects/:projectId`. Anything else is a
 * global route. Keep path construction in one place so shells and pages
 * can't drift apart.
 *
 * Note: the standalone project-list page (`/projects`) was removed —
 * projects are entered from the sidebar file tree. `projects` is kept only
 * for legacy references and should not be navigated to.
 */
export const ROUTES = {
  home: '/',
  datasets: '/datasets',
  /** 数据集详情（从项目进来时带上来源项目，方便回去）。 */
  dataset: (datasetId: string, fromProjectId?: string) =>
    `/datasets/${datasetId}${fromProjectId ? `?fromProject=${fromProjectId}` : ''}`,
  tasks: '/tasks',
  templates: '/templates',
  settings: '/settings',
  /** 设置默认页（2026-11-17）：使用统计 + 连接与凭证。 */
  settingsStats: '/settings/stats',
  settingsUsage: '/settings/usage',
  settingsMemory: '/settings/memory',
  settingsWorkspace: '/settings/workspace',
  settingsShortcuts: '/settings/shortcuts',
  settingsShortcutsApp: '/settings/shortcuts/app',
  settingsShortcutsEditor: '/settings/shortcuts/editor',
  settingsShortcutsCanvas: '/settings/shortcuts/canvas',
  /**
   * 对话（用户 2026-10-19：会话不再弹窗，直接在主视区）。
   *
   * 一段会话一个地址 —— 刷新 / 后退 / 从侧栏点回去都对得上；
   * 不给 id 就是"新会话"。
   */
  chat: (sessionId?: string) => (sessionId ? `/chat/${sessionId}` : '/chat'),
  /**
   * 「对话 + 页面」三栏（用户 2026-11-06）：点右侧产物栏里的一行，**不离开对话**——
   * 对话收成左边那条 320 的竖栏，页面在对话与产物栏之间打开。
   *
   * 页面编辑器仍然是一条真路由（刷新 / 后退都对得上），只是它的父级多了一段会话 id。
   */
  chatCanvas: (sessionId: string, projectId: string, pageId: string) =>
    `/chat/${sessionId}/canvas/${projectId}/${pageId}`,
  project: (projectId: string) => `/projects/${projectId}`,
  /** 页面编辑器（EditorShell）——一条页面一个地址，刷新/后退都对得上。 */
  page: (projectId: string, pageId: string) => `/projects/${projectId}/canvas/${pageId}`,
} as const

/**
 * 「新会话」的导航意图（用户 2026-11-06）。
 *
 * `nonce` 每次点击都变 —— 对话页按它消费，所以**已经在新建会话页时再点一次**
 * 也会重新执行（换成新的一段、重新按项目取模型），而不是"地址没变，什么都不发生"。
 */
let freshSeq = 0
export function newSessionIntent(projectId?: string): {
  fresh: true
  nonce: number
  projectId?: string
} {
  freshSeq += 1
  return projectId ? { fresh: true, nonce: freshSeq, projectId } : { fresh: true, nonce: freshSeq }
}

/** Settings-family routes that show the settings sidebar (Figure 1). */
export function isSettingsRoute(pathname: string): boolean {
  return (
    pathname === ROUTES.settings ||
    pathname === ROUTES.settingsStats ||
    pathname === ROUTES.settingsUsage ||
    pathname === ROUTES.settingsWorkspace ||
    pathname === ROUTES.settingsMemory ||
    pathname.startsWith(ROUTES.settingsShortcuts)
  )
}

/**
 * 全宽（full-bleed）路由：内容横贯整窗口、贴边，不套 1440 宽栏与 24px 内边距
 * （`WorkspaceShell` 据此选 `page-frame--full` / `--wide`，顶栏 context/actions 的对齐也用它）。
 *
 * 为什么数据集**列表页**也在这里：列表外面那圈描边＋圆角去掉之后，剩下的就只是"离窗口 24px"
 * 这一截留白，看着像没对齐（用户："全宽贴边吧"）。详情页本来就是全宽，两页取同一档。
 */
export function isFullBleedRoute(pathname: string): boolean {
  if (pathname === ROUTES.datasets || /^\/datasets\/[^/]+$/.test(pathname)) return true
  // 对话页也是全宽：它是一整份对话（DSH 那样），不该被套进 1440 宽栏 ——
  // 套进去就会有"一块面板贴在页面里"的框感（用户 2026-10-19 点名"没融入"）。
  if (pathname === '/chat' || /^\/chat\/[^/]+$/.test(pathname)) return true
  // 「对话 + 页面」三栏同理：中间那块是画布工作台，本来就贴边。
  if (isChatCanvasRoute(pathname)) return true
  // 页面编辑器（画布）也是全宽：它跟数据预览一样是"面板骨架"占满整列，
  // 不套 1440 宽栏；顶栏 context/actions 按同一条内容缘对齐。
  return isPageEditorRoute(pathname)
}

/**
 * 「对话 + 页面 + 产物」三栏 —— 从一个会话里点开产物页面。
 *
 * 它不是页面编辑器路由（`isPageEditorRoute`）：那条路由是"整屏画布"，这条是
 * "左边一竖栏对话 + 中间画布"。但两侧栏自动收起这条规矩跟编辑器一样（画布要宽度），
 * 由 `WorkspaceShell` 把两者并起来看。
 */
export function isChatCanvasRoute(pathname: string): boolean {
  return /^\/chat\/[^/]+\/canvas\/[^/]+\/[^/]+$/.test(pathname)
}

/**
 * 地址里的会话 id：`/chat/:sid` 与四栏 `/chat/:sid/canvas/...` 都算，`/chat`（新会话）不算。
 *
 * agent 的 `open_page` / `create_page` 用它决定页面开在哪 —— 在会话里就开成四栏
 * （不离开对话），不在会话里才整屏进编辑器。原先两条都写死整屏地址，于是从对话里
 * 让助手打开 / 新建页面会把人从对话里踢出去（用户 2026-11-16）。
 */
export function sessionIdInPath(pathname: string): string | null {
  return /^\/chat\/([^/]+)(?:\/|$)/.exec(pathname)?.[1] ?? null
}

/**
 * 路由**身份**：换页不算换路由（用户 2026-11-16："页面的切换，为啥会重新弹一次动画，
 * 直接中间渐变切换页面不就好了吗？"）。
 *
 * 换页 = 同一块编辑区里换一张页面：`/projects/:pid/canvas/:pageId` 与四栏
 * `/chat/:sid/canvas/:pid/:pageId` 都只把 **页面 id** 换掉。这时
 *
 * - 整帧淡入**不重播**（否则对话栏 / 产物栏 / 栏头跟着闪一下）；
 * - 路由子树也**不重挂**（`AppShell` 的出错边界按这个 key 建，换页保留编辑器与对话的
 *   滚动 / 草稿 / 展开状态）—— 曾经按 pathname 建，换一页对话栏就被重挂、展开动画
 *   再来一遍（"左边的对话会抖动"）。
 *
 * 所以 key 只认到"哪个编辑器"（整屏 = 项目、四栏 = **项目**；那一屏里的页面 / 会话都自己跟地址走）；其余路由
 * （含进出编辑器 / 换会话）就是 pathname 本身。中间那块画布自己有一条 160ms 的
 * 就绪淡入（`CanvasWorkbench` 的 `stageEnter`）。
 *
 * 四栏那一屏**不认会话 id**（用户 2026-11-16："打开一个页面时切换会话，不应该把页面也关掉"）：
 * 换会话只是换左边那条对话，页面与画布不该重挂、更不该重新读一遍。
 */
export function routeIdentity(pathname: string): string {
  const page = /^\/projects\/([^/]+)\/canvas\/[^/]+$/.exec(pathname)
  if (page) return `/projects/${page[1]}/canvas`
  const split = /^\/chat\/[^/]+\/canvas\/([^/]+)\/[^/]+$/.exec(pathname)
  if (split) return `/chat/canvas/${split[1]}`
  return pathname
}

/**
 * 四栏那一屏（`/chat/:sid/canvas/:pid/:pageId`）里开着的那一页。
 *
 * 点侧栏换会话时用它把**同一个项目 / 页面**带过去（用户 2026-11-16：只换对话内容，
 * 不要把页面关掉）。不在那一屏就返回 `null`。
 */
export function canvasPageInPath(pathname: string): { projectId: string; pageId: string } | null {
  const hit = /^\/chat\/[^/]+\/canvas\/([^/]+)\/([^/]+)$/.exec(pathname)
  return hit ? { projectId: hit[1], pageId: hit[2] } : null
}

/**
 * 整屏页面编辑器（`/projects/:pid/canvas/:pageId`）里开着的那一页。
 *
 * 与 `canvasPageInPath` 分开：那个只认四栏。「画板 + 产物栏」这一屏点侧栏的会话时，
 * 用这里把**同一页**带进四栏、对话栏按窄的展开（用户 2026-11-19："这个布局下，
 * 如果点击会话，应该是展开窄的，而不是宽的"）。
 */
export function pageEditorInPath(pathname: string): { projectId: string; pageId: string } | null {
  const hit = /^\/projects\/([^/]+)\/canvas\/([^/]+)$/.exec(pathname)
  return hit ? { projectId: hit[1], pageId: hit[2] } : null
}

/**
 * 页面外框**淡入**的 key（与路由子树重挂分开）：`/chat/:sid` 与
 * `/chat/:sid/canvas/:pid/:pageId` 视为同一帧 —— 点页面进 / 出四栏时，
 * 对话栏的宽度动画 + 栏头切换已经在演，再叠一层整帧 `opacity 0 → 1`
 * 就是用户 2026-11-16 说的"闪一下"（只有点页面才会：按钮不换路由）。
 *
 * 路由子树仍然按 `routeIdentity` 重挂（进 / 出四栏要换整棵子树），
 * 这里只影响 `WorkspaceShell` 的 `.page-frame` 淡入。
 */
export function chatFrameIdentity(pathname: string): string {
  const chat = /^\/chat\/([^/]+)(?:\/canvas\/[^/]+\/[^/]+)?$/.exec(pathname)
  return chat ? `/chat/${chat[1]}` : routeIdentity(pathname)
}

/**
 * 地址里带着的项目 id：`/projects/:id/...` 或「对话 + 页面」那条三栏路由。
 *
 * 外壳要看"右侧产物栏列哪个项目的页面"，页面自己要看顶栏的父级 —— 两处同一口径，
 * 不再各写一条正则。
 */
export function projectIdInPath(pathname: string): string | null {
  return (
    /^\/projects\/([^/?#]+)/.exec(pathname)?.[1] ??
    /^\/chat\/[^/]+\/canvas\/([^/?#]+)/.exec(pathname)?.[1] ??
    null
  )
}

/**
 * 页面编辑器（画布）那一页 —— `项目 / 页面` 两个 id 都在才算。
 *
 * 单独拎出来是因为它除了"全宽"还有一条自己的规矩：**进去时侧栏自动收起**
 * （用户 2026-10-10：「打开页面编辑的时候，这个侧边栏自动收起」——画布要宽度）。
 */
export function isPageEditorRoute(pathname: string): boolean {
  return /^\/projects\/[^/]+\/canvas\/[^/]+$/.test(pathname)
}

/**
 * 「浏览产物」进整屏页面编辑器时**别收侧栏**（用户 2026-11-19："一直留着"）。
 *
 * 放在路由 state 里而不是模块级标记：意图跟着这一次导航走，换页 / 换项目自然带着，
 * 刷新或从别处进编辑器就没有它（那时照旧收）。存的是一个字符串，不存函数（state 要能序列化）。
 */
export const KEEP_SIDEBAR_STATE = { editorSidebar: 'keep' } as const

/** 这一次导航是不是"进编辑器别收侧栏"。 */
export function keepsSidebarInEditor(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as { editorSidebar?: unknown }).editorSidebar === 'keep'
  )
}

/**
 * 从整屏页面编辑器点侧栏的会话，进四栏时**对话栏从左边滑进来**（用户 2026-11-19）。
 *
 * 四栏的入场动画是"对话整宽 → 320"——那只对"从对话页进来"成立（那时候对话本来就是整宽的）。
 * 从「画板 + 产物栏」进来时画面里根本没有对话栏，再按"整宽 → 320"演一遍，
 * 用户看到的就是"先展开一个宽对话、再收窄"（2026-11-19 报的原话）。所以这里带一条意图，
 * 让那一次入场改成 0 → 320（从左边展开）。
 */
export const ENTER_SPLIT_STATE = { splitEnter: 'slide' } as const

/** 这一次进四栏是不是"从整屏编辑器来的"（对话栏 0 → 320）。 */
export function splitSlidesIn(state: unknown): boolean {
  return (
    typeof state === 'object' &&
    state !== null &&
    (state as { splitEnter?: unknown }).splitEnter === 'slide'
  )
}

/**
 * 「浏览产物」点下去该去哪（用户 2026-11-19）。
 *
 * - **有会话开着、且就是这个项目的** → 留在四栏里换页（`/chat/:sid/canvas/:pid/:pageId`）：
 *   从对话页过来就是四栏那条入场（编辑区展开、对话收窄），已经在四栏就是换页。
 *   别整屏覆盖 —— 那样对话栏整个没了。
 * - **跨项目 / 没开会话** → 整屏编辑器（那一屏不带对话），并带"别收侧栏"的意图。
 *
 * 会话归属由调用方查（侧栏读会话列表缓存，不为此另发请求）。
 */
export function browseArtifactsTarget(
  pathname: string,
  projectId: string,
  pageId: string,
  projectOfSession: (sessionId: string) => string | null | undefined,
): { path: string; keepSidebar: boolean } {
  const session = sessionIdInPath(pathname)
  if (session !== null && projectOfSession(session) === projectId) {
    return { path: ROUTES.chatCanvas(session, projectId, pageId), keepSidebar: false }
  }
  return { path: ROUTES.page(projectId, pageId), keepSidebar: true }
}

/**
 * 侧栏这一帧到底收不收起来。
 *
 * - `userCollapsed`：用户自己的偏好（持久化在 localStorage）。
 * - `inPageEditor`：正在页面编辑器里 → **自动收起**。
 * - `editorExpanded`：用户在编辑器里手动展开过 → 那就不再替他收（不跟用户对着干）。
 *
 * 关键：编辑器这一档**不写回偏好**。用户退出编辑器、或者下次启动，回到的是他自己原来的选择，
 * 而不是"上次在画布上所以现在也是收起的"。抽成纯函数是为了不挂整条外壳就能钉住这条规则。
 */
export function shouldHideSidebar(
  userCollapsed: boolean,
  inPageEditor: boolean,
  editorExpanded: boolean,
): boolean {
  return userCollapsed || (inPageEditor && !editorExpanded)
}

/**
 * 内容列两侧的**总**内边距下限（顶栏 context 左 / 动作区右）。
 *
 * 注意 `.ws-topbar` 自己已经有 `--sp-3`（12）的基础内边距，所以
 * `edgeInset` / `contextInset` 返回的是**附加**值：
 * - 全宽页面（内容贴边）：附加 0 → 总 12（就是这个下限）；
 * - 宽栏页面：附加 12（对齐 24 的 frame 内边距）→ 总 24。
 *
 * 2026-11-16：这里原来把 0 也兜底成 12，于是全宽页面的 context 实际落到了 24 ——
 * 对话页外壳顶栏（24）与四栏对话栏头（12）在"点页面进 / 出四栏"时差 12px，
 * 用户看到的就是标题往里跳一下（"只有点页面才有，用栏头按钮没有"）。
 */
export const EDGE_MIN_INSET = 12

/** **附加**内边距：全宽页面是 0，宽栏页面对齐 frame 的 24 时是 12。 */
export function edgeInset(rawInset: number): number {
  return Math.max(0, Math.round(rawInset))
}

/**
 * 顶栏 context 的**附加**左内边距（在 `.ws-topbar` 自己的 12 之外）。
 * `chromeClear` 是侧栏收起时让开窗口红绿灯所需的附加量，比对齐值大时以它为准。
 */
export function contextInset(alignTarget: number, chromeClear = 0): number {
  return Math.max(edgeInset(alignTarget), Math.round(chromeClear))
}

/**
 * 路由骨架的形状（2026-11-03）。
 *
 * 路由切片是懒加载的：切页时先落的是 `Suspense` fallback，而那是**所有页面共用**的一张骨架。
 * 之前它只有一套"标题 + 几行"，所以点数据集、点画布都先闪一眼完全不像的东西
 * （用户："不管刚开 app，还是后续切换路由，都能看到对的框架"）。
 *
 * 这里按**目标页的形状**给：工作台（三带三栏）/ 数据集列表（表格）/ 数据集详情（三栏）/
 * 打开一段会话（对话读历史的骨架，2026-11-04）/ 其余（列表）。
 * 新增页面时忘了归类 = 退回 `list`，所以 `skeletons.test.tsx` 会钉住现有这几类。
 * 新建对话（`/chat`，没有 id）不读历史，落地是发起面，不归 `conversation`。
 */
export function skeletonVariantForRoute(
  pathname: string,
): 'list' | 'table' | 'detail' | 'workbench' | 'conversation' {
  if (isPageEditorRoute(pathname)) return 'workbench'
  // 三栏那条路由中间也是画布工作台（左边那条对话是后加载的壳，不占骨架）。
  if (isChatCanvasRoute(pathname)) return 'workbench'
  if (/^\/chat\/[^/]+$/.test(pathname)) return 'conversation'
  if (pathname === ROUTES.datasets) return 'table'
  if (/^\/datasets\/[^/]+$/.test(pathname)) return 'detail'
  return 'list'
}
