import { Unlink } from 'lucide-react'
import { Modal } from '../../components/modals/Modal'
import { Button } from '../../components/controls/Button'
import type { DatasetSummary } from '../../lib/datasetApi'

/**
 * 取消引用的确认弹窗（2026-10-22，判据 7）。
 *
 * 一句话说清后果：**只移除本项目的引用，不删工作区数据集**。
 */
export function ProjectUnlinkDialog({
  dataset,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  dataset: DatasetSummary
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <Modal title="取消引用" icon={<Unlink size={15} />} onClose={() => !busy && onCancel()}>
      <div className="modal-confirm">
        <p className="modal-confirm__message">
          确认取消引用数据集 <strong>“{dataset.name}”</strong> 吗？
        </p>
        <p className="modal-confirm__warning">仅移除本项目引用，不会删除工作区数据集。</p>
        {error && <p className="modal-form__error">{error}</p>}
        <div className="modal-form__actions">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {busy ? '移除中…' : '确认'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
