import { useEffect, useState } from 'react'
import { Button } from '../../components/controls/Button'
import { Input } from '../../components/controls/Input'
import { Modal } from '../../components/modals/Modal'

/** 数据集列表的行内改名：只有名称一个字段，回车保存。 */
export function DatasetsRenameDialog({
  name,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  name: string
  busy: boolean
  error: string | null
  onCancel: () => void
  onConfirm: (name: string) => void
}) {
  const [value, setValue] = useState(name)
  useEffect(() => setValue(name), [name])
  const trimmed = value.trim()
  const disabled = busy || !trimmed || trimmed === name

  return (
    <Modal title="重命名数据集" onClose={onCancel} closeOnEsc={!busy}>
      <Input
        variant="form"
        value={value}
        autoFocus
        aria-label="数据集名称"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !disabled) onConfirm(trimmed)
        }}
      />
      {error && <p className="modal-form__error">{error}</p>}
      <div className="modal-form__actions">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button variant="primary" onClick={() => onConfirm(trimmed)} disabled={disabled}>
          {busy ? '保存中…' : '保存'}
        </Button>
      </div>
    </Modal>
  )
}
