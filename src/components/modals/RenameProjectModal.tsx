import { useState } from 'react'
import { Modal } from './Modal'
import { Button } from '../controls/Button'
import { Input } from '../../components/controls/Input'

interface Props {
  currentName: string
  onClose: () => void
  onRename: (name: string) => Promise<unknown>
  /**
   * 改的是什么东西（标题与占位文案跟着变）。
   * 2026-11-06 起项目行和**对话行**共用这张卡 —— 两处表单逐字节相同，只有名词不同。
   */
  noun?: string
}

export function RenameProjectModal({ currentName, onClose, onRename, noun = '项目' }: Props) {
  const [name, setName] = useState(currentName)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setError(`${noun}名称不能为空`)
      return
    }
    setLoading(true)
    setError(null)
    try {
      await onRename(name.trim())
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '重命名失败')
      setLoading(false)
    }
  }

  return (
    <Modal title={`重命名${noun}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="modal-form">
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="rename-input">
            新名称
          </label>
          <Input
            variant="form"
            id="rename-input"

            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            maxLength={120}
          />
        </div>
        {error && <p className="modal-form__error">{error}</p>}
        <div className="modal-form__actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
            取消
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={loading || !name.trim() || name.trim() === currentName}
          >
            {loading ? '保存中…' : '保存'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
