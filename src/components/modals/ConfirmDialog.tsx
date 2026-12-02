import { useState, type RefObject } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Modal } from './Modal'
import { Button } from '../controls/Button'

interface Props {
  title: string
  message: React.ReactNode
  /** 第二段警告；`ReactNode` 是为了让"无法恢复"那半句能加粗（调用方各自决定） */
  warning?: React.ReactNode
  confirmLabel?: string
  danger?: boolean
  /**
   * 可选的**第三个**键，摆在「取消」左边（次级样式）。
   *
   * 给"有件事必须选一下"的场合用：例如「还没保存」那张卡要同时给出
   * **保存 / 不保存 / 取消**，只有两枚键时用户要么被迫保存、要么没有退路。
   */
  extraAction?: { label: string; onClick: () => void }
  onClose: () => void
  onConfirm: () => Promise<void> | void
  /** portal 到哪里（见 `Modal` 的同名参数；取色盘挂产品根） */
  container?: RefObject<HTMLElement | null> | HTMLElement | null
}

/**
 * Generic second-confirmation dialog, styled to match the existing
 * delete/confirm modals (`.modal-confirm` + `.modal-form__actions`).
 */
export function ConfirmDialog({
  title,
  message,
  warning,
  confirmLabel = '确认',
  danger = false,
  extraAction,
  onClose,
  onConfirm,
  container,
}: Props) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handle = async () => {
    setLoading(true)
    setError(null)
    try {
      await onConfirm()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
      setLoading(false)
    }
  }

  return (
    <Modal title={title} icon={<AlertTriangle size={15} />} onClose={onClose} container={container}>
      <div className="modal-confirm">
        <p className="modal-confirm__message">{message}</p>
        {warning && <p className="modal-confirm__warning">{warning}</p>}
        {error && <p className="modal-form__error">{error}</p>}
        <div className="modal-form__actions">
          {extraAction && (
            <Button
              type="button"
              variant="secondary"
              onClick={extraAction.onClick}
              disabled={loading}
            >
              {extraAction.label}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
            取消
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={handle} disabled={loading}>
            {loading ? '处理中…' : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
