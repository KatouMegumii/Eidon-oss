import { Modal } from '../../components/modals/Modal'
import { Button } from '../../components/controls/Button'
import { DatasetUsageModal } from './components/DatasetUsageModal'
import type { DatasetDetail, DatasetSourceDetail } from '../../lib/datasetApi'
import type { DatasetUsage } from '../../lib/datasetApi'

/**
 * 数据集详情页的三个浮层（2026-10-22，判据 7：渲染进子组件）。
 *
 * - 「使用情况」= 血缘检查器（`DatasetUsageModal`）；
 * - 删除确认（说明"会解除几处项目引用"）；
 * - 重命名确认（第二次确认，名字输入在顶栏）。
 *
 * 都只在打开时挂载：`Detail` 为空时一律不渲染（页面那边已经保证 `detail` 不是 null）。
 */
export function DatasetDetailDialogs({
  detail,
  usage,
  sourceDetail,
  showUsage,
  onCloseUsage,
  onOpenProject,
  confirmingDelete,
  deleting,
  onCancelDelete,
  onConfirmDelete,
  confirmingRename,
  onCancelRename,
  onConfirmRename,
}: {
  detail: DatasetDetail
  usage: DatasetUsage | null
  sourceDetail: DatasetSourceDetail | null
  showUsage: boolean
  onCloseUsage: () => void
  onOpenProject: (projectId: string) => void
  confirmingDelete: boolean
  deleting: boolean
  onCancelDelete: () => void
  onConfirmDelete: () => void
  confirmingRename: string | null
  onCancelRename: () => void
  onConfirmRename: () => void
}) {
  return (
    <>
      {/* 使用情况：血缘检查器 */}
      {showUsage && usage && (
        <DatasetUsageModal
          detail={detail}
          usage={usage}
          sourceDetail={sourceDetail}
          onClose={onCloseUsage}
          onOpenProject={onOpenProject}
        />
      )}

      {confirmingDelete && (
        <Modal title="删除数据集" onClose={onCancelDelete}>
          <p className="modal-form__hint">
            删除「{detail.name}」：此操作不可恢复。
            {usage && usage.reference_count > 0 && (
              <span className="modal-form__warn">
                {' '}
                该数据集正被 {usage.reference_count} 个项目引用（
                {usage.referenced_by_project_names.join('、')}），删除后将自动解除引用。
              </span>
            )}
          </p>
          <div className="modal-form__actions">
            <Button variant="secondary" onClick={onCancelDelete} disabled={deleting}>
              取消
            </Button>
            <Button variant="danger" onClick={onConfirmDelete} disabled={deleting}>
              {deleting ? '删除中…' : '删除'}
            </Button>
          </div>
        </Modal>
      )}

      {confirmingRename != null && (
        <Modal title="确认重命名" onClose={onCancelRename}>
          <p className="modal-form__hint">
            将「{detail.name}」重命名为「{confirmingRename}」？
          </p>
          <div className="modal-form__actions">
            <Button variant="secondary" onClick={onCancelRename}>
              取消
            </Button>
            <Button variant="primary" onClick={onConfirmRename}>
              确定
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
