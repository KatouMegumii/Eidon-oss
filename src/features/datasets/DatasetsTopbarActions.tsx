import { Archive, Trash2, X } from 'lucide-react'
import { ImportSourceMenu } from '../import/index'
import type { ImportSource } from '../../lib/importSources'

/**
 * 数据集列表页注入顶栏的那组动作（2026-10-22，判据 7）。
 *
 * 两种形态互斥：
 * - 常态 = 「新建数据集」的来源菜单；
 * - 选中态 = `已选中 n 项` + 取消选择 / 归档 / 删除（图标按钮 + 配了 hover 提示）。
 *   只有删除用 danger 色，其余跟「新建数据集」同一档。
 */
export function DatasetsTopbarActions({
  selectionMode,
  selectedCount,
  busy,
  onClear,
  onArchive,
  onDelete,
  onPickSource,
}: {
  selectionMode: boolean
  selectedCount: number
  busy: boolean
  onClear: () => void
  onArchive: () => void
  onDelete: () => void
  onPickSource: (source: ImportSource) => void
}) {
  if (!selectionMode) return <ImportSourceMenu onSelect={onPickSource} />

  return (
    <div className="topbar-selection" role="toolbar" aria-label="已选数据集操作">
      <span className="topbar-selection__count">已选中 {selectedCount} 项</span>
      <button
        className="topbar-icon-btn"
        data-tooltip="取消选择"
        aria-label="取消选择"
        onClick={onClear}
      >
        <X size={16} />
      </button>
      <button
        className="topbar-icon-btn"
        data-tooltip="归档"
        aria-label="归档"
        disabled={busy}
        onClick={onArchive}
      >
        <Archive size={16} />
      </button>
      <button
        className="topbar-icon-btn topbar-icon-btn--danger"
        data-tooltip="删除"
        aria-label="删除"
        disabled={busy}
        onClick={onDelete}
      >
        <Trash2 size={16} />
      </button>
    </div>
  )
}
