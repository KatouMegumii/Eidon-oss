import { useState } from 'react'
import { Modal } from './Modal'
import { Button } from '../controls/Button'
import { Input } from '../../components/controls/Input'

interface Props {
  onClose: () => void
  onCreate: (name: string, description: string) => Promise<unknown>
}

export function CreateProjectModal({ onClose, onCreate }: Props) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setError('项目名称不能为空')
      return
    }
    setLoading(true)
    setError(null)
    try {
      await onCreate(name.trim(), description.trim())
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建失败')
      setLoading(false)
    }
  }

  return (
    <Modal title="新建项目" onClose={onClose}>
      <form onSubmit={handleSubmit} className="modal-form">
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="project-name">
            项目名称
          </label>
          <Input
            variant="form"
            id="project-name"

            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例：2024 年度销售分析"
            autoFocus
            maxLength={120}
          />
        </div>
        <div className="modal-form__field">
          <label className="modal-form__label" htmlFor="project-desc">
            描述（可选）
          </label>
          <Input
            variant="form"
            id="project-desc"

            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="简要说明项目用途"
            maxLength={300}
          />
        </div>
        {error && <p className="modal-form__error">{error}</p>}
        <div className="modal-form__actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
            取消
          </Button>
          <Button type="submit" variant="primary" disabled={loading || !name.trim()}>
            {loading ? '创建中…' : '创建项目'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
