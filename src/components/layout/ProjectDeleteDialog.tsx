/**
 * 「删除项目」的二次确认（2026-11-17 从 `ProjectSidebarList` 抽出来）。
 *
 * 删除 = 整目录挪进工作区回收站，所以文案不再写"永久删除"，改成"可在设置里恢复"。
 * 抽成单独文件有两个原因：侧栏那个函数已经贴着 600 行棘轮；这张卡与
 * 「页面 / 对话」的删除确认是同一套口径，集中在一处更好对齐。
 */
import { ConfirmDialog } from '../modals/ConfirmDialog'
import { useToast } from '../notifications/useToast'
import type { Project } from '../../lib/projectApi'

export function ProjectDeleteDialog({
  project,
  onClose,
  onDelete,
}: {
  project: Project
  onClose: () => void
  onDelete: (id: string) => Promise<void>
}) {
  const { notify } = useToast()
  return (
    <ConfirmDialog
      title="删除项目"
      confirmLabel="移到回收站"
      message={
        <>
          确认删除项目 <strong>&quot;{project.name}&quot;</strong> 吗？
        </>
      }
      warning={
        <>
          项目会连同页面与对话一起移到回收站，可在「设置 → 工作区 → 回收站」恢复；
          <strong>清空回收站后不可恢复</strong>。
        </>
      }
      danger
      onClose={onClose}
      onConfirm={async () => {
        await onDelete(project.id)
        notify('success', '项目已移到回收站', '可在 设置 → 工作区 里恢复')
      }}
    />
  )
}
