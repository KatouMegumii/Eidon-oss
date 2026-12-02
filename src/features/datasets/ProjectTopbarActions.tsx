import { DatabasePlus, FilePlus2 } from 'lucide-react'
import { ProjectExportAction } from './ProjectExportAction'
import type { Project } from '../../lib/projectApi'

/**
 * 项目概览注入顶栏的两个动作（2026-10-22，判据 7）。
 *
 * 纯图标 + hover 提示；顺序 = 引用数据集 / 新建页面。新建页面是个菜单（`aria-haspopup`），
 * 位置由页面算好（顶栏按钮和空态按钮共用同一个入口）。
 */
export function ProjectTopbarActions({
  menuOpen,
  project,
  onReference,
  onOpenPageMenu,
}: {
  menuOpen: boolean
  project: Project | undefined
  onReference: () => void
  onOpenPageMenu: (e: React.MouseEvent<HTMLElement>) => void
}) {
  return (
    <>
      <button
        className="topbar-icon-btn"
        data-tooltip="引用数据集"
        aria-label="引用数据集"
        onClick={onReference}
      >
        <DatabasePlus size={16} />
      </button>
      <button
        className="topbar-icon-btn"
        data-tooltip="新建页面"
        aria-label="新建页面"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={onOpenPageMenu}
      >
        <FilePlus2 size={16} />
      </button>
      <ProjectExportAction project={project} />
    </>
  )
}
