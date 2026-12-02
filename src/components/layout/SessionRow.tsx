/**
 * 侧栏里的一行**对话**（用户 2026-11-06）。
 *
 * 形态照 DSH：
 *   · 常态 = 标题 + 相对时间（置顶的再带一枚常驻 pin）；
 *   · hover = 时间收走，行首那格换成置顶 / 取消置顶，行末露出归档 + ⋯ 两枚按钮；
 *   · ⋯ 菜单 = 重命名 · 分叉会话 · 复制 Session ID · 在 Finder 中显示。
 *
 * 边界：它在 `components/layout` 下，**不许** import 产品的 store（`productBoundary.test.ts`），
 * 所以落库一律走 `lib/agentSessionApi`，写完重拉这个项目的会话缓存；"让我当前这段的标题
 * 也对一遍"用命令总线交给 agent 产品自己处理（`COMMANDS.sessionsChanged`）。
 *
 * 为什么单独一个文件：项目树那份（`ProjectSidebarList`）已经 700+ 行、且在行数棘轮里，
 * 会话行有自己的一套交互与菜单，堆进去只会更难拆。
 */
import { lazy, Suspense, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Archive,
  ArchiveRestore,
  Copy,
  FolderOpen,
  GitBranch,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react'
import { COMMANDS, runCommand } from '../../lib/commands'
import { agentSessionApi, newSessionId, type AgentSession } from '../../lib/agentSessionApi'
import { invokeErrorDetail } from '../../lib/invoke'
import { relativeTimeFromSeconds } from '../../lib/time'
import { ROUTES, newSessionIntent } from '../../lib/routeUtils'
import { useWorkspaceNavActions } from '../../hooks/useWorkspaceNav'
import { useToast } from '../notifications/useToast'

/** 菜单懒加载：外壳首屏不背 Base UI（同 `ProjectSidebarList` 里那两份）。 */
const Menu = lazy(() => import('../../components/controls/Menu').then((m) => ({ default: m.Menu })))
const RenameProjectModal = lazy(() =>
  import('../modals/RenameProjectModal').then((m) => ({ default: m.RenameProjectModal })),
)
const ConfirmDialog = lazy(() =>
  import('../modals/ConfirmDialog').then((m) => ({ default: m.ConfirmDialog })),
)

/** 拖动换顺序的手势（由外层列表的 `useReorderDrag` 给；不给 = 这一行不能拖）。 */
export interface SessionRowDrag {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void
  onPointerUp: () => void
  onPointerCancel: () => void
  /** 正在被拖的那一行（半透明 + 虚影在外面）。 */
  dragging: boolean
  /** 刚拖完的那一次 click 要吞掉（否则松手就打开了会话）。 */
  takeClickGuard: () => boolean
}

interface Props {
  session: AgentSession
  /** 地址里正指着这一段（`/chat/:id`）。 */
  active: boolean
  onOpen: () => void
  drag?: SessionRowDrag
}

export function SessionRow({ session, active, onOpen, drag }: Props) {
  const navigate = useNavigate()
  const nav = useWorkspaceNavActions()
  const { notify } = useToast()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const pinned = session.pinned
  /** 改完重拉这个项目的会话：置顶会换位置、归档会让这一行消失 —— 就地改缓存太容易漏。 */
  const refresh = async () => {
    if (session.project_id) await nav.reloadProjectSessions(session.project_id)
    runCommand(COMMANDS.sessionsChanged)
  }

  /**
   * 一个动作 = 写库 → 重拉 → （失败就**说出来**）。
   * 这些按钮都在菜单里，失败时菜单已经关了 —— 不报的话就是"点了没反应"。
   */
  const run = async (failure: string, action: () => Promise<unknown>) => {
    try {
      await action()
      await refresh()
    } catch (err) {
      notify('error', failure, invokeErrorDetail(err))
    }
  }

  const togglePin = () =>
    run(pinned ? '取消置顶失败' : '置顶失败', () => agentSessionApi.setPinned(session.id, !pinned))

  const toggleArchive = () =>
    run(session.archived ? '取消归档失败' : '归档失败', () =>
      agentSessionApi.setArchived(session.id, !session.archived),
    )

  const copyId = async () => {
    setAnchor(null)
    try {
      await navigator.clipboard?.writeText(session.id)
    } catch (err) {
      notify('error', '复制失败', invokeErrorDetail(err))
    }
  }

  const reveal = () => run('打开文件管理器失败', () => agentSessionApi.reveal(session.id))

  /** 删除：挪进回收站；删的正是当前这段就回到"新对话"，别停在已不存在的会话上。 */
  const remove = async () => {
    try {
      await agentSessionApi.remove(session.id)
      await refresh()
      if (active) navigate(ROUTES.chat(), { state: newSessionIntent() })
      notify('success', '对话已移到回收站', '可在 设置 → 工作区 里恢复')
    } catch (err) {
      notify('error', '删除对话失败', invokeErrorDetail(err))
    }
  }

  /** 分叉整段对话 → 打开新那段（切会话由对话页按地址做）。 */
  const fork = async () => {
    setAnchor(null)
    await run('分叉失败', async () => {
      const forked = await agentSessionApi.fork(session.id, newSessionId())
      if (forked) navigate(ROUTES.chat(forked.id))
    })
  }

  return (
    <>
      <div
        className={`ws-tree-page-row ws-tree-session-row${active ? ' ws-tree-page-row--active' : ''}`}
        data-pinned={pinned ? 'true' : undefined}
        data-reorder-id={session.id}
        data-dragging={drag?.dragging ? 'true' : undefined}
        onPointerDown={drag?.onPointerDown}
        onPointerMove={drag?.onPointerMove}
        onPointerUp={drag?.onPointerUp}
        onPointerCancel={drag?.onPointerCancel}
        /** 归档的用灰一档的标题色（CSS 在 `.ws-tree-session-row[data-archived]`）。 */
        data-archived={session.archived ? 'true' : undefined}
        data-menu-open={anchor ? 'true' : undefined}
        title={session.title}
      >
        {/* 行首那一格（项目行放文件夹图标的位置，用户 2026-11-06）：常态放着顶标记，
            hover 原位换成「置顶 / 取消置顶」按钮。两件东西叠在同一格里，谁出现都不改行宽；
            外层用等量负外边距塞进行首内边距，标题起点与时间右缘都不动。 */}
        <span className="ws-tree-session-pin">
          {pinned && (
            <span className="ws-tree-pinned" title="已置顶">
              {/* 与按钮里的 pin-off 同尺寸（14）：hover 换的是图标，不是大小。 */}
              <Pin size={14} />
            </span>
          )}
          <button
            type="button"
            className="ws-tree-row-btn"
            data-no-drag=""
            aria-label={pinned ? '取消置顶' : '置顶'}
            data-tooltip={pinned ? '取消置顶' : '置顶'}
            onClick={() => {
              setAnchor(null)
              void togglePin()
            }}
          >
            {pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
        </span>
        <button
          type="button"
          className="ws-tree-session-main"
          onClick={() => {
            // 刚拖完的那一次 click 要吞掉：否则松手就把会话打开了。
            if (drag?.takeClickGuard()) return
            onOpen()
          }}
        >
          <span className="ws-tree-page-label">{session.title}</span>
        </button>
        {/* 时间排在行末：它的右缘就是整行的右缘（hover 时让位给按钮）。 */}
        <span className="ws-tree-session-time">
          {relativeTimeFromSeconds(session.last_run_at ?? session.updated_at)}
        </span>
        <span className="ws-tree-session-actions">
          {/* 归档是**行内按钮**（用户 2026-11-06：从 ⋯ 菜单里挪出来，放在三点左边）：
              与 ⋯ 同一套 `.ws-tree-row-btn`（同宽、同 hover、行距 2px）。
              已归档的行（只有「显示已归档」时才看得见）换成取消归档。 */}
          <button
            type="button"
            className="ws-tree-row-btn"
            data-no-drag=""
            aria-label={session.archived ? '取消归档' : '归档会话'}
            data-tooltip={session.archived ? '取消归档' : '归档会话'}
            onClick={() => {
              setAnchor(null)
              void toggleArchive()
            }}
          >
            {session.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
          </button>
          <button
            type="button"
            className="ws-tree-row-btn"
            data-no-drag=""
            aria-label="对话操作"
            data-tooltip="对话操作"
            onClick={(e) => {
              e.stopPropagation()
              // **必须先把元素取出来**：状态更新函数在渲染阶段才跑，那时 React 已经把
              // `e.currentTarget` 置空 —— 直接写进 updater 会永远是 null，菜单打不开。
              // （项目行那份代码里踩过同一个坑，注释也在那儿。）
              const el = e.currentTarget
              setAnchor((prev) => (prev ? null : el))
            }}
          >
            <MoreHorizontal size={15} />
          </button>
        </span>
      </div>

      {anchor && (
        <Suspense fallback={null}>
          <Menu
            anchor={anchor}
            open
            onClose={() => setAnchor(null)}
            className="ws-proj-menu"
            ariaLabel="对话操作"
          >
            <button
              className="ws-proj-menu__item"
              role="menuitem"
              onClick={() => {
                setAnchor(null)
                setRenaming(true)
              }}
            >
              <Pencil size={14} />
              <span>重命名</span>
            </button>
            <button className="ws-proj-menu__item" role="menuitem" onClick={() => void fork()}>
              <GitBranch size={14} />
              <span>分叉会话</span>
            </button>
            <div className="ws-proj-menu__sep" role="separator" />
            <button className="ws-proj-menu__item" role="menuitem" onClick={() => void copyId()}>
              <Copy size={14} />
              <span>复制 Session ID</span>
            </button>
            <button className="ws-proj-menu__item" role="menuitem" onClick={() => void reveal()}>
              <FolderOpen size={14} />
              <span>在 Finder 中显示</span>
            </button>
            <div className="ws-proj-menu__sep" role="separator" />
            <button
              className="ws-proj-menu__item ws-proj-menu__item--danger"
              role="menuitem"
              onClick={() => {
                setAnchor(null)
                setDeleting(true)
              }}
            >
              <Trash2 size={14} />
              <span>删除</span>
            </button>
          </Menu>
        </Suspense>
      )}

      {renaming && (
        <Suspense fallback={null}>
          <RenameProjectModal
            noun="对话"
            currentName={session.title}
            onClose={() => setRenaming(false)}
            onRename={async (name) => {
              await agentSessionApi.rename(session.id, name)
              await refresh()
            }}
          />
        </Suspense>
      )}

      {deleting && (
        <Suspense fallback={null}>
          <ConfirmDialog
            title="删除对话"
            message={`将「${session.title}」移到回收站？`}
            warning="可在「设置 → 工作区 → 回收站」恢复；清空回收站后不可恢复。"
            confirmLabel="移到回收站"
            danger
            onClose={() => setDeleting(false)}
            onConfirm={remove}
          />
        </Suspense>
      )}
    </>
  )
}
