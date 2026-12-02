import { lazy, Suspense, useState } from 'react'
import { FolderOpen, Pencil, Trash2 } from 'lucide-react'
import type { CanvasPage } from '../../lib/pageApi'

/**
 * 「产物」行末那枚 ⋯ 打开的菜单，以及它带出来的两张卡（用户 2026-11-09）。
 *
 * 长相与左侧栏**同一份**：面板类 `.ws-proj-menu`、行 `.ws-proj-menu__item`、
 * 危险项 `.ws-proj-menu__item--danger`（红字，hover 红底红字）—— 样式不在这里另写一份。
 *
 * 三件事的落点归调用方（那一栏知道路由、知道缓存怎么刷）：
 * - 重命名 → `onRename(page, name)`（落库走 `pageApi.rename`，再由 `renamePage` 写回缓存）；
 * - 在 Finder 中显示 → `onReveal(page)`（页面没有自己的文件，显示的是共享的 SQLite）；
 * - 删除 → 本组件负责**问一次**（`ConfirmDialog` danger），确认后交 `onDelete(page)`。
 *
 * 为什么单独一个文件：`ArtifactsPane` 已经贴着"新文件 400 行"的上限，而这一坨
 * （菜单 + 改名卡 + 删除确认卡）是自成一体的、可以整体搬走的一块。
 */

/* 菜单与两张卡都懒加载：外壳首屏不背 Base UI / 弹窗（与侧栏那几份同一个口径）。 */
const Menu = lazy(() => import('../controls/Menu').then((m) => ({ default: m.Menu })))
const RenameProjectModal = lazy(() =>
  import('../modals/RenameProjectModal').then((m) => ({ default: m.RenameProjectModal })),
)
const ConfirmDialog = lazy(() =>
  import('../modals/ConfirmDialog').then((m) => ({ default: m.ConfirmDialog })),
)

export function ArtifactsRowMenu({
  page,
  anchor,
  onClose,
  onRename,
  onReveal,
  onDelete,
}: {
  /** 哪一行开着菜单（`null` = 关着）。 */
  page: CanvasPage | null
  /** 那枚 ⋯（定位锚点）。 */
  anchor: HTMLElement | null
  onClose: () => void
  onRename: (page: CanvasPage, name: string) => Promise<void>
  onReveal: (page: CanvasPage) => void
  onDelete: (page: CanvasPage) => Promise<void>
}) {
  const [renaming, setRenaming] = useState<CanvasPage | null>(null)
  const [deleting, setDeleting] = useState<CanvasPage | null>(null)
  const open = page !== null && anchor !== null

  return (
    <>
      {open && (
        <Suspense fallback={null}>
          <Menu
            anchor={anchor}
            open
            onClose={onClose}
            className="ws-proj-menu"
            ariaLabel="页面操作"
          >
            <button
              className="ws-proj-menu__item"
              role="menuitem"
              onClick={() => {
                onClose()
                setRenaming(page)
              }}
            >
              <Pencil size={14} />
              <span>重命名</span>
            </button>
            <button
              className="ws-proj-menu__item"
              role="menuitem"
              onClick={() => {
                onClose()
                onReveal(page)
              }}
            >
              <FolderOpen size={14} />
              <span>在 Finder 中显示</span>
            </button>
            <div className="ws-proj-menu__sep" role="separator" />
            {/* 危险档：红字，hover 红底红字（与项目菜单 / 用户菜单同一条配方）。 */}
            <button
              className="ws-proj-menu__item ws-proj-menu__item--danger"
              role="menuitem"
              onClick={() => {
                onClose()
                setDeleting(page)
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
            noun="页面"
            currentName={renaming.name}
            onClose={() => setRenaming(null)}
            onRename={async (name) => {
              await onRename(renaming, name)
              setRenaming(null)
            }}
          />
        </Suspense>
      )}

      {deleting && (
        <Suspense fallback={null}>
          <ConfirmDialog
            title="删除页面"
            message={`将「${deleting.name}」移到回收站？`}
            warning="可在「设置 → 工作区 → 回收站」恢复；清空回收站后不可恢复。"
            confirmLabel="移到回收站"
            danger
            onClose={() => setDeleting(null)}
            onConfirm={() => onDelete(deleting)}
          />
        </Suspense>
      )}
    </>
  )
}
