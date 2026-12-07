import { useCallback, useState } from 'react'
import { Ellipsis, FileText, Layers, Package, PanelRightClose, Settings2 } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useSidebarCollapseAnim } from '../../lib/anim'
import { useProjectPages, useWorkspaceNavActions } from '../../hooks/useWorkspaceNav'
import { useToast } from '../notifications/useToast'
import { ArtifactsHead } from './ArtifactsHead'
import { ArtifactsRowMenu } from './ArtifactsRowMenu'
import { ROUTES, sessionIdInPath } from '../../lib/routeUtils'
import { PANEL_WIDTH_DEFAULT, PANEL_WIDTH_MAX, PANEL_WIDTH_MIN } from '../../lib/shellLayout'
import { relativeTime } from '../../lib/time'
import { pageApi, type CanvasPage } from '../../lib/pageApi'
import { Splitter } from '../controls/Splitter'
import { Tabs } from '../controls/Tabs'
import {
  playChatSplitCollapse,
  registerArtifactsSlot,
  setArtifactsTab,
  useArtifactsNav,
  type ArtifactsPanelName,
} from '../../lib/artifactsNav'

/**
 * 右侧「产物」栏（用户 2026-11-06："右边给我加一栏，用来展示组件/产物那些的"）。
 *
 * 口径来自已经评审过的外壳提案：
 * **产物 = 页面**，数据集不算产物。一行 = 页面名 + 最近更新时间，点了进页面编辑器。
 *
 * 与左侧栏同一条边界规矩：栏间那条 1px 缝由 `<Splitter/>` 自己画，这一栏不画 border；
 * 宽度上下限和左侧栏共用 `lib/shellLayout` 里的同一组值。
 */
/** 栏头那枚类型图标（与底部页签同一套图标，切页签跟着换）。 */
function TabIcon({ className, ...rest }: { className?: string; size?: number }) {
  const { tab, pageOpen } = useArtifactsNav()
  const current = pageOpen ? tab : 'artifacts'
  if (current === 'layers') return <Layers className={className} {...rest} aria-hidden="true" />
  if (current === 'component')
    return <Settings2 className={className} {...rest} aria-hidden="true" />
  return <Package className={className} {...rest} aria-hidden="true" />
}

export function ArtifactsPane({
  open,
  width,
  onWidthChange,
  onClose,
  projectId,
}: {
  /** 收起时不渲染（连分隔条一起），主区自动占满。 */
  open: boolean
  width: number
  onWidthChange: (next: number) => void
  onClose: () => void
  /** 当前所在项目的 id；没有项目（数据集、设置这些页）时是 null。 */
  projectId: string | null
}) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { pages } = useProjectPages(projectId ?? undefined)
  /**
   * 底部 navigator（用户 2026-11-09）：页面打开时多一条 `产物 / 图层 / 组件`。
   * 后两块的内容由画布产品 **portal** 进来（同一份面板，不是第二份实现），
   * 这一栏只提供落点；状态在 `lib/artifactsNav`。
   */
  const list = pages ?? []
  const nav = useArtifactsNav()
  /* 「N 个页面」+ 搜索 / 新建页面 / 更多那一行（用户 2026-11-09："产物这里，也跟图层一样"）。
     搜索是这一栏的本地状态：只过滤这份列表，不写库、不进 query 缓存。 */
  const [query, setQuery] = useState('')
  const [creatingPage, setCreatingPage] = useState(false)
  const { createPage, renamePage, removePage } = useWorkspaceNavActions()
  /**
   * 行末那枚 ⋯ 的菜单（用户 2026-11-09："action bar 的删除不要了，放在三个点的打开的下拉菜单里"）。
   * 菜单、改名卡、删除确认卡都是单例：同一时刻只可能有一行开着它们。
   */
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null)
  const { notify } = useToast()
  const q = query.trim().toLowerCase()
  // 页面列表就那么几行，过滤不必 memo（`list` 是 `pages ?? []`，每帧都是新数组，
  // 塞进 useMemo 反而会让依赖每帧变化、白算）。
  const shown = q ? list.filter((page) => page.name.toLowerCase().includes(q)) : list
  /** 槽位的 ref 回调：挂上就登记，卸载就注销（`null` 表示这块不在屏幕上）。 */
  const slotRef = useCallback(
    (panel: ArtifactsPanelName) => (el: HTMLDivElement | null) => registerArtifactsSlot(panel, el),
    [],
  )
  const showNavigator = nav.pageOpen
  /** 栏头的图标 / 标题按当前页签给（未打开页面时永远是「产物」）。 */
  const tab = nav.pageOpen ? nav.tab : 'artifacts'
  const title = tab === 'layers' ? '图层' : tab === 'component' ? '属性' : '页面'
  /**
   * 计数**不在栏头**（用户 2026-11-09）：两个页签都把它写进面板自己那一行
   * （图层「N 个图层」、产物「N 个页面」+ 三枚按钮），栏头只留名字与收起键 ——
   * 栏头再给一份就是两个入口。
   */
  /**
   * 正在一段会话里（`/chat/:id`，含三栏那条 `/chat/:id/canvas/...`）：
   * 点产物的页面**不离开对话** —— 对话收成左边那条 320 的竖栏，页面在中间打开
   * （用户 2026-11-06："当点产物的时候，对话页面往收缩到320"）。
   *
   * 不在会话里（数据集 / 设置 / 项目概览）就照旧整屏进页面编辑器；
   * 新建会话（`/chat` 无 id）也一样 —— 那段会话还没有 id，三栏的地址拼不出来。
   */
  const sessionId = sessionIdInPath(pathname)
  /**
   * 地址里正打开着哪一页（`/projects/:pid/canvas/:pageId` 与
   * `/chat/:sid/canvas/:pid/:pageId` 都以它结尾）：列表要标出"就是这一页"
   * （用户 2026-11-09："现在不展示选中哪个"）。
   */
  const activePageId = (() => {
    const at = pathname.lastIndexOf('/canvas/')
    if (at < 0) return null
    const rest = pathname.slice(at + '/canvas/'.length).split('/')
    return rest[rest.length - 1] || null
  })()
  /** 那一行点出来的地址：在会话里就三栏打开（不离开对话），否则整屏进编辑器。 */
  const pagePath = (page: { project_id: string; id: string }) =>
    sessionId
      ? ROUTES.chatCanvas(sessionId, page.project_id, page.id)
      : ROUTES.page(page.project_id, page.id)
  /**
   * 点一行：**再点一下开着的那一页 = 关掉它**（用户 2026-11-10："产物这里也加入再点一下取消选中
   * （页面同步关闭）"，与图层树"再点一次取消选中"同一个手势）。
   * 关的落点跟删除那一页时一致：会话里退回那段对话（四栏回到只有对话），否则回项目概览。
   */
  const clickPage = (page: CanvasPage) => {
    /* 只有**编辑器真的在显示**时，"再点一下"才是关掉它（`nav.pageOpen` 由 `PageEditorPage` 上报）。
       对话展开成整屏时编辑区只是让位 —— 那一行这时也不亮，点它应该是**把编辑区收回来**：
       地址不变（同一个 page），`location.key` 仍会变，四栏那条 effect 于是把对话收回 320，
       编辑区带着 180ms 的展开动画回来。 */
    const closing = page.id === activePageId && nav.pageOpen
    if (!closing) {
      navigate(pagePath(page))
      return
    }
    /* 关掉 = 离开这条路由，四栏那一屏整个卸载：**先让编辑区收起（180ms）再跳**，
       否则屏幕上就是"啪"一下没了（用户 2026-11-10："点击产物取消选中的时候也没有动画"）。
       句柄由四栏那一屏登记（`lib/artifactsNav`），没挂载时立即 resolve。 */
    const target = sessionId ? ROUTES.chat(sessionId) : ROUTES.project(page.project_id)
    void playChatSplitCollapse().then(() => navigate(target))
  }
  /**
   * 新建空白页面 → 直接进它（与项目概览那条同一个口径：名字交给后端按「未命名页面 N」编号）。
   * 从这一栏建页面的好处是"没有页面"时也有入口，不用先退回项目概览。
   */
  const createBlankPage = async () => {
    if (!projectId || creatingPage) return
    setCreatingPage(true)
    try {
      navigate(pagePath(await createPage(projectId)))
    } catch (err) {
      notify('error', '新建页面失败', err instanceof Error ? err.message : '操作失败')
    } finally {
      setCreatingPage(false)
    }
  }
  /**
   * 删掉一行 → 列表立刻少一条（`removePage` 会把缓存里那一张也摘掉）。
   * 如果删的正是**开着的这一页**，得把编辑器带走：在会话里退回那段对话，否则回项目概览 ——
   * 留在原地会对着一个已经不存在的页面继续编辑，下一次保存就是一串错误。
   */
  const deletePage = async (page: CanvasPage) => {
    await removePage(page.id)
    if (activePageId !== page.id) return
    navigate(sessionId ? ROUTES.chat(sessionId) : ROUTES.project(page.project_id))
  }

  /** 「在 Finder 中显示」：页面落在共享的 SQLite 里，显示的就是那个库文件（与会话那一条同源）。 */
  const revealPage = async (page: CanvasPage) => {
    try {
      await pageApi.reveal(page.id)
    } catch (err) {
      notify('error', '打开文件管理器失败', err instanceof Error ? err.message : '操作失败')
    }
  }

  /**
   * 收起 / 展开**和左侧栏同一套动画**（用户 2026-11-06："跟左侧 apply 一样的动画"）：
   * 外层 aside 的宽度走 WAAPI（180ms、同一条缓动、`prefers-reduced-motion` 直接归零），
   * 内层按固定宽排版、由 aside 的 `overflow: hidden` 从左边裁 —— 收 / 放都是"盖 / 露"，
   * 内容不会在动画中途重排。
   */
  const ref = useSidebarCollapseAnim(open, width)

  return (
    <>
      {open && (
        <Splitter
          axis="col"
          value={width}
          onChange={onWidthChange}
          min={PANEL_WIDTH_MIN}
          homeValue={PANEL_WIDTH_DEFAULT}
          step={16}
          ariaValueMax={PANEL_WIDTH_MAX}
          label="调整页面栏宽度"
          title="拖动调整页面栏宽度"
        />
      )}
      <aside className="ws-artifacts" ref={ref} aria-hidden={!open}>
        {/* 固定宽的内层：宽度变了也不重排，只有外层在被裁。 */}
        <div className="ws-artifacts__inner" style={{ width }}>
          {/* 这一栏的头**不是新画一套**：直接挂 `.ws-topbar`（同高、同内边距、同一条底线、
            同底色），标题与按钮也走同一档字号 / 同一颗 32px 图标钮 ——
            "线对不齐、字号不一样、图标盒子不一样"这类事在结构上就不会再发生。 */}
          <header className="ws-topbar ws-artifacts__head">
            {/* 栏头跟着页签走（用户 2026-11-09：切到「图层」之后，这里的图标与字也变成图层）。 */}
            <TabIcon size={15} className="ws-artifacts__title-icon" aria-hidden="true" />
            <span className="ws-artifacts__title">{title}</span>
            {/* 计数与工具**不在栏头**（用户 2026-11-09）：两个页签都跟左侧栏「项目」那一行一样，
               长在面板自己那一行里（图层 = `LayerHead`、产物 = `ArtifactsHead`），
               栏头只留这一栏的名字与收起键 —— 一个入口。 */}
            {/* 收起键在这一栏自己的右上角 action 位（用户 2026-11-06），图标 `panel-right-open`，
              常态没有选中态 —— 它是个动作，不是状态标记。 */}
            <button
              type="button"
              className="topbar-icon-btn ws-artifacts__close"
              data-tooltip="收起页面栏"
              aria-label="收起页面栏"
              onClick={onClose}
            >
              <PanelRightClose size={15} />
            </button>
          </header>

          {nav.pageOpen && nav.tab !== 'artifacts' ? (
            /* 图层 / 组件：画布把同一份面板 portal 到这里（容器带 `dash`，样式仍在画布作用域）。 */
            <div className="ws-artifacts__panel dash" ref={slotRef(nav.tab)} />
          ) : (
            <>
              {/* 这一栏自己的那一行（用户 2026-11-09："也跟图层一样"）：
                  「N 个页面」+ 搜索 / 新建页面 / 更多。 */}
              <ArtifactsHead
                count={list.length}
                query={query}
                onQuery={setQuery}
                onNewPage={() => void createBlankPage()}
                creating={creatingPage}
              />
              {shown.length === 0 ? (
                /* 这一栏**只在项目里存在**（`useArtifactsPanel` 的 `available`）：没有"不在项目里"这一态。 */
                <p className="ws-artifacts__empty">{q ? '没有匹配的页面' : '这个项目还没有页面'}</p>
              ) : (
                <ul className="ws-artifacts__list">
                  {shown.map((page) => {
                    /* 亮着 = **地址指向它、而且编辑器真的在显示**（用户 2026-11-10：
                       "如果会话那边把编辑器缩起来了，也同步取消选中"）。对话整屏时编辑器只是
                       让位（`PageEditorPage` 的 `active=false` → `pageOpen=false`），那一行就不该再亮。 */
                    const active = page.id === activePageId && nav.pageOpen
                    return (
                      /* 一行的形状与侧栏那些行**同一套**（用户 2026-11-09："字体、icon 大小、边距
                         也跟左侧边栏拉齐"）：行自己在按钮里（标题可点打开），
                         右边是时间（hover 让位）+ 行末那枚 ⋯（宽 0 → 展开，`.ws-tree-row-btn`）。 */
                      <li key={page.id}>
                        <div
                          className={`ws-artifacts__row${active ? ' ws-artifacts__row--active' : ''}`}
                          /* 行上**不挂悬浮提示框**（用户 2026-11-10："我说不要 hover 条的意思是，
                             不要那个悬浮提示框"）：名字就在行里，提示框只会压住下面那一行。 */
                          data-active={active ? 'true' : undefined}
                          /* 菜单开着时这一行保持 hover 外观（菜单 portal 到 body，
                             鼠标一进菜单就 hover 不到了 —— 与侧栏那两行同一条）。 */
                          data-menu-open={menu?.id === page.id ? 'true' : undefined}
                        >
                          <button
                            type="button"
                            className="ws-artifacts__main"
                            aria-pressed={active}
                            onClick={() => clickPage(page)}
                          >
                            {/* 图标占 `--control-h-sm`（24）的槽 —— 与左侧栏 / 图层那一份同一列，
                                名字才落在同一条竖线上（用户 2026-11-09："间距明显不一样"）。 */}
                            <span className="ws-artifacts__icon">
                              <FileText size={15} aria-hidden="true" />
                            </span>
                            <span className="ws-artifacts__name">{page.name}</span>
                          </button>
                          {/* 时间靠右（= 侧栏那句「18 天前」同一档），hover 时让位给 ⋯ */}
                          <span className="ws-artifacts__meta">
                            {relativeTime(page.updated_at)}
                          </span>
                          {/* 行末那枚 ⋯：与侧栏同一枚 `.ws-tree-row-btn`（宽 0 → hover 展开），
                              点开的是侧栏那份菜单的样式（重命名 / 在 Finder 中显示 / 删除）。 */}
                          <button
                            type="button"
                            className="ws-tree-row-btn"
                            aria-label="页面操作"
                            aria-haspopup="menu"
                            data-tooltip="页面操作"
                            onClick={(e) => {
                              e.stopPropagation()
                              // **先把元素取出来**：状态更新函数在渲染阶段才跑，
                              // 那时 React 已经把 `e.currentTarget` 置空（侧栏踩过同一个坑）。
                              const el = e.currentTarget
                              setMenu((prev) =>
                                prev?.id === page.id ? null : { id: page.id, anchor: el },
                              )
                            }}
                          >
                            <Ellipsis size={15} />
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          )}

          {/* 行末 ⋯ 的菜单 + 改名 / 删除两张卡（自成一体的那一块，见 `ArtifactsRowMenu`）。 */}
          <ArtifactsRowMenu
            page={list.find((p) => p.id === menu?.id) ?? null}
            anchor={menu?.anchor ?? null}
            onClose={() => setMenu(null)}
            onRename={async (page, name) => {
              await renamePage(page.id, name)
            }}
            onReveal={(page) => void revealPage(page)}
            onDelete={(page) => deletePage(page)}
          />

          {/* 底部导航：与编辑器状态栏同高（34px）、同一条上边线。页面没打开时整条不画。 */}
          {showNavigator && (
            <Tabs
              className="ws-artifacts__nav"
              itemClassName="ws-artifacts__tab"
              ariaLabel="页面导航"
              /* 只有文字，不带图标（用户 2026-11-09："这些 icon 不要了"）。 */
              items={[
                { id: 'artifacts' as const, label: '页面' },
                { id: 'layers' as const, label: '图层' },
                { id: 'component' as const, label: '属性' },
              ]}
              value={nav.tab}
              onChange={(id) => setArtifactsTab(id)}
            />
          )}
        </div>
      </aside>
    </>
  )
}
