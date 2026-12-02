import { Modal } from '../../components/modals/Modal'
import { Button } from '../../components/controls/Button'

/**
 * 归档 / 删除的确认弹窗（2026-10-22，判据 7：页面只接线）。
 *
 * 两个动作共用一张卡：文案说清"会发生什么"（归档保留数据与引用、删除不可恢复、会解除几处引用）。
 */
export function DatasetsConfirmDialog({
  kind,
  count,
  refCount,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  kind: 'archive' | 'delete'
  count: number
  refCount: number
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Modal
      title={kind === 'archive' ? '归档数据集' : '删除数据集'}
      onClose={onCancel}
      closeOnEsc={!busy}
    >
      {kind === 'archive' ? (
        <p className="modal-form__hint">
          归档 {count} 个数据集：数据与引用保留，仅从列表隐藏。可随时取消归档。
        </p>
      ) : (
        <p className="modal-form__hint">
          删除 {count} 个数据集：此操作不可恢复。
          {refCount > 0 && (
            <span className="modal-form__warn">
              {' '}
              其中 {refCount} 处项目引用将在删除后自动解除。
            </span>
          )}
        </p>
      )}
      {error && <p className="modal-form__error">{error}</p>}
      <div className="modal-form__actions">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button
          variant={kind === 'delete' ? 'danger' : 'primary'}
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? '处理中…' : kind === 'archive' ? '归档' : '删除'}
        </Button>
      </div>
    </Modal>
  )
}
