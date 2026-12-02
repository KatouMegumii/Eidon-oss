/**
 * 「项目」标题行右边那排动作（2026-11-17 从 `ProjectSidebarList` 抽出来）。
 *
 * 四个按钮：搜索 / 新建项目 / 工作区设置 / 更多。抽出来的原因很具体 ——
 * 侧栏那个函数的行数已经贴着 600 行棘轮，而这一排是自成一体的动作簇。
 *
 * 工作区设置（硬盘图标）自己也在这里：hover 显示「工作区设置」，点一下进
 * 「设置 → 工作区」（切换 / 重命名 / 回收站都在那儿）。
 */
import { useNavigate } from 'react-router-dom'
import { HardDrive, Search } from 'lucide-react'
import { ROUTES } from '../../lib/routeUtils'

export function ProjectHeaderActions({
  onSearch,
  onCreate,
  moreAnchor,
  onToggleMore,
}: {
  onSearch: () => void
  onCreate: () => void
  /** 更多菜单的锚点（开着时不是 `null`，用来标 `aria-expanded`）。 */
  moreAnchor: HTMLElement | null
  onToggleMore: (anchor: HTMLElement) => void
}) {
  const navigate = useNavigate()
  return (
    <span className="ws-sidebar__project-actions">
      <button
        className="ws-ctrl-btn"
        data-tooltip="搜索"
        aria-label="搜索"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onSearch()
        }}
      >
        <Search size={14} />
      </button>
      <button
        className="ws-ctrl-btn"
        data-tooltip="新建项目"
        aria-label="新建项目"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onCreate()
        }}
      >
        {/* 用户给的图标：文件夹 + 加号（2026-11-05） */}
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M10 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v2.5" />
          <path d="M15 18.5 L22 18.5" />
          <path d="M18.5 15 L18.5 22" />
        </svg>
      </button>
      <button
        className="ws-ctrl-btn"
        data-tooltip="工作区设置"
        aria-label="工作区设置"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          navigate(ROUTES.settingsWorkspace)
        }}
      >
        <HardDrive size={14} />
      </button>
      <button
        className="ws-ctrl-btn"
        data-tooltip="更多"
        aria-label="更多"
        aria-haspopup="menu"
        aria-expanded={moreAnchor !== null}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          // 必须**先**取出来：状态更新函数在渲染阶段才跑，那时 React 已把
          // `e.currentTarget` 置空，写进函数里会永远是 null（菜单打不开）。
          onToggleMore(e.currentTarget)
        }}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="5" cy="12" r="1" />
          <circle cx="12" cy="12" r="1" />
          <circle cx="19" cy="12" r="1" />
        </svg>
      </button>
    </span>
  )
}
